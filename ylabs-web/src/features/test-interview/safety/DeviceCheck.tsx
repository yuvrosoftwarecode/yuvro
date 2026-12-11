// TEST MOCK INTERVIEW: pre-interview check (Technical Safety doc, sections 2 and 7).
// Browser support, microphone (level, room noise), camera and face, plus the earphones tip.
// The Start button waits for: a supported browser, the microphone allowed, the learner's own voice heard
// after the prompt, the camera running and the face visible (unless face detection can't run here).
import { useEffect, useRef, useState } from "react";
import { useFaceState, startFaceWatch, preloadFaceDetector } from "@/features/test-interview/safety/faceWatch";
import { logSafety } from "@/features/test-interview/safety";

type Mark = "wait" | "ok" | "warn" | "fail";

export function browserSupport(): { ok: boolean; missing: string[] } {
  const w = typeof window !== "undefined" ? (window as any) : {};
  const missing: string[] = [];
  if (!navigator.mediaDevices?.getUserMedia) missing.push("microphone/camera access");
  if (!w.AudioWorkletNode) missing.push("audio processing");
  if (!w.WebSocket) missing.push("live connection");
  if (!w.WebAssembly) missing.push("face detection");
  return { ok: missing.length === 0, missing };
}

// Measured on the RAW microphone (no noise suppression / auto gain), so music, TV and voices around the
// learner are not hidden from the check.
const ROOM_MS = 3000;            // stay quiet this long while the room is measured
const ROOM_NOISY_RMS = 0.006;    // steady background above this (about -44 dBFS): noisy
const ROOM_VOICES_P90 = 0.012;   // loud moments above this ...
const ROOM_VOICES_RATIO = 3;     // ... and much louder than the quiet moments: voices or music
const VOICE_OVER_ROOM = 4;       // the learner's voice must be this many times the room level
const VOICE_MIN_RMS = 0.015;
const VOICE_NEED_MS = 800;       // this much voice after the prompt = "we can hear you"
const PROMPT = "I am ready for my interview.";
const VOICE_GIVE_UP_MS = 20000;  // still not heard after this: Start is allowed anyway, with a warning

export function DeviceCheck(p: {
  mic: boolean;
  cam: boolean;
  camLive: boolean;
  camBlocked: boolean;
  video: () => HTMLVideoElement | null;
  onReadyChange: (ready: boolean) => void;
}) {
  const support = useRef(browserSupport()).current;
  const face = useFaceState();
  const [micMark, setMicMark] = useState<Mark>("wait");
  const [micNote, setMicNote] = useState("Checking your microphone…");
  const [level, setLevel] = useState(0);
  const [room, setRoom] = useState<"measuring" | "quiet" | "noisy" | "voices">("measuring");
  const [heard, setHeard] = useState(false);
  const [voiceUnsure, setVoiceUnsure] = useState(false); // not heard clearly in time: allowed, with a warning
  const [attempt, setAttempt] = useState(0); // "Check again" re-runs the microphone and room check

  useEffect(() => {
    preloadFaceDetector();
  }, []);

  // Face detection on the lobby preview while the camera runs.
  useEffect(() => {
    if (!p.cam || !p.camLive) return;
    return startFaceWatch(p.video);
  }, [p.cam, p.camLive]);

  // Microphone: permission, live level, room (first 3 s, stay quiet), then the learner reads a short
  // sentence: their voice must be clearly louder than the room (a song or TV in the room doesn't pass).
  useEffect(() => {
    setRoom("measuring");
    setHeard(false);
    setVoiceUnsure(false);
    if (!p.mic) {
      setMicMark("fail");
      setMicNote("Microphone is off. Turn it on to answer by voice.");
      setLevel(0);
      return;
    }
    let raf = 0;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let alive = true;
    let wake: (() => void) | null = null;
    let started = 0;
    const samples: number[] = [];
    let roomDone = false;
    let floor = 0;
    let voiceMs = 0;
    let voicePeak = 0;
    let done = false;
    let lastT = 0;
    setMicMark("wait");
    setMicNote("Checking your microphone…");
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      .then((s) => {
        if (!alive) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        ctx = new AudioContext();
        // Opened without a click (refresh, direct link, rejoin): browsers start audio paused.
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
          // Browsers keep it paused until the first click or key press on the page.
          wake = () => {
            if (ctx?.state === "suspended") ctx.resume().catch(() => {});
          };
          window.addEventListener("pointerdown", wake, { once: true });
          window.addEventListener("keydown", wake, { once: true });
        }
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        ctx.createMediaStreamSource(s).connect(an);
        const buf = new Float32Array(an.fftSize);
        setMicMark("ok");
        setMicNote("Stay quiet for 3 seconds while we listen to the room…");
        started = performance.now();
        lastT = started;
        let paused = false;
        const tick = () => {
          if (ctx && ctx.state !== "running") {
            // Audio still paused by the browser (no click yet): the check waits instead of measuring silence.
            if (!paused) setMicNote("Click anywhere on the page to start the microphone check.");
            paused = true;
            started = performance.now();
            lastT = started;
            raf = requestAnimationFrame(tick);
            return;
          }
          if (paused) {
            paused = false;
            setMicNote("Stay quiet for 3 seconds while we listen to the room…");
          }
          an.getFloatTimeDomainData(buf);
          let sum = 0;
          for (const x of buf) sum += x * x;
          const rms = Math.sqrt(sum / buf.length);
          const now = performance.now();
          const dt = now - lastT;
          lastT = now;
          setLevel(Math.min(1, rms * 8));
          if (!roomDone) {
            if (now - started < ROOM_MS) samples.push(rms);
            else {
              roomDone = true;
              const sorted = samples.slice().sort((a, b) => a - b);
              const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] || 0;
              floor = at(0.5);
              const p10 = at(0.1);
              const p90 = at(0.9);
              const voices = p90 > ROOM_VOICES_P90 && p90 > p10 * ROOM_VOICES_RATIO;
              const noisy = !voices && floor > ROOM_NOISY_RMS;
              setRoom(voices ? "voices" : noisy ? "noisy" : "quiet");
              logSafety("mic_check_room", { floorRms: +floor.toFixed(4), p10: +p10.toFixed(4), p90: +p90.toFixed(4), voices, noisy });
              floor = Math.max(floor, p90 * 0.6); // the voice must beat the room's loud moments too
              setMicNote(`Now say: "${PROMPT}"`);
            }
          } else if (!done) {
            const need = Math.max(floor * VOICE_OVER_ROOM, VOICE_MIN_RMS);
            if (rms > need) {
              voiceMs += dt;
              voicePeak = Math.max(voicePeak, rms);
            } else {
              voiceMs = Math.max(0, voiceMs - dt / 2); // short knocks or coughs fade away; a sentence adds up
            }
            if (voiceMs >= VOICE_NEED_MS) {
              done = true;
              setHeard(true);
              logSafety("mic_check_voice_heard", { voicePeak: +voicePeak.toFixed(4), roomRms: +floor.toFixed(4) });
              try {
                sessionStorage.setItem("ti_voice_level", JSON.stringify({ voice: voicePeak, room: floor }));
              } catch {}
            } else if (now - started > ROOM_MS + VOICE_GIVE_UP_MS) {
              done = true;
              setVoiceUnsure(true);
              setMicNote("We couldn't hear you clearly. You can start, but move closer to the mic or turn off music or TV for better results.");
              logSafety("mic_check_voice_unclear", { voicePeak: +voicePeak.toFixed(4), roomRms: +floor.toFixed(4), need: +Math.max(floor * VOICE_OVER_ROOM, VOICE_MIN_RMS).toFixed(4) });
            } else if (now - started > ROOM_MS + 8000 && voiceMs < 100) {
              setMicNote(`We can't hear you clearly yet. Move closer, turn off music or TV, then say: "${PROMPT}"`);
            }
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch((err) => {
        setMicMark("fail");
        setMicNote("Microphone is blocked. Allow it in your browser's address bar, then reload.");
        logSafety("mic_check_blocked", { error: String(err?.name || err) });
      });
    return () => {
      alive = false;
      if (wake) {
        window.removeEventListener("pointerdown", wake);
        window.removeEventListener("keydown", wake);
      }
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close();
    };
  }, [p.mic, attempt]);

  const camMark: Mark = !p.cam ? "fail" : p.camBlocked ? "fail" : p.camLive ? "ok" : "wait";
  const camNote = !p.cam
    ? "Camera is off. Turn it on: the interview needs to see you."
    : p.camBlocked
      ? "Camera is blocked. Allow it in your browser's address bar, then reload."
      : p.camLive
        ? "Camera is working."
        : "Starting your camera…";
  const faceMark: Mark =
    camMark !== "ok"
      ? "wait"
      : face.detector === "unavailable"
        ? "warn"
        : face.face === "visible"
          ? face.faces > 1
            ? "warn" // more than one person: always a warning
            : "ok"
          : face.face === "missing"
            ? "warn"
            : "wait";
  const faceNote =
    camMark !== "ok"
      ? "Waiting for the camera."
      : face.detector === "unavailable"
        ? "Face check unavailable on this device; you can still start."
        : face.face === "visible"
          ? face.faces > 1
            ? "We can see more than one face. Please make sure you're alone."
            : "We can see you."
          : face.face === "missing"
            ? "We can't see your face. Move into view and check the lighting."
            : "Looking for your face…";

  // A second person is a warning (shown here and said by Alex in the interview), not a blocker.
  const faceOk = face.face === "visible" || face.detector === "unavailable";
  const ready = support.ok && micMark === "ok" && (heard || voiceUnsure) && camMark === "ok" && faceOk;
  useEffect(() => {
    p.onReadyChange(ready);
  }, [ready]);

  const rows: Array<{ label: string; mark: Mark; note: string; extra?: React.ReactNode }> = [
    {
      label: "Browser",
      mark: support.ok ? "ok" : "fail",
      note: support.ok
        ? "Your browser supports the interview."
        : `Missing: ${support.missing.join(", ")}. Please use the latest Chrome, Edge, Firefox or Safari.`,
    },
    {
      label: "Microphone",
      mark: micMark === "ok" ? (heard ? "ok" : voiceUnsure ? "warn" : "wait") : micMark,
      note: micMark === "ok" ? (heard ? "We can hear you." : micNote) : micNote,
      extra:
        micMark === "ok" ? (
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1B1340]/10">
            <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
        ) : null,
    },
    {
      label: "Room",
      mark: room === "noisy" || room === "voices" ? "warn" : room === "quiet" ? "ok" : "wait",
      note:
        room === "voices"
          ? "We can hear voices or music around you. Turn off music or TV, or move to a quieter place."
          : room === "noisy"
            ? "It sounds noisy. A quieter spot or earphones will help."
            : room === "quiet"
              ? "Quiet enough."
              : "Measuring background noise… stay quiet for 3 seconds.",
      extra:
        room !== "measuring" ? (
          <button type="button" onClick={() => setAttempt((a) => a + 1)} className="mt-1 text-xs font-medium text-[#4F6BED] hover:underline">
            Check again
          </button>
        ) : null,
    },
    { label: "Camera", mark: camMark, note: camNote },
    { label: "Face", mark: faceMark, note: faceNote },
  ];
  const dot: Record<Mark, string> = {
    ok: "bg-emerald-500",
    warn: "bg-amber-500",
    fail: "bg-[#E87565]",
    wait: "bg-[#1B1340]/25 animate-pulse",
  };

  return (
    <div className="mt-4 rounded-xl border border-[#1B1340]/15 bg-white p-4">
      <div className="text-[11px] font-medium uppercase tracking-wide text-[#1B1340]/60">Before you start</div>
      <ul className="mt-2 space-y-2">
        {rows.map((r) => (
          <li key={r.label} className="flex items-start gap-3 text-sm">
            <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dot[r.mark]}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <span className="font-medium">{r.label}: </span>
              <span className="text-[#1B1340]/75">{r.note}</span>
              {r.extra}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 rounded-lg bg-[#1B1340]/5 px-3 py-2 text-xs text-[#1B1340]/80">
        For the best experience, use earphones.
      </p>
    </div>
  );
}

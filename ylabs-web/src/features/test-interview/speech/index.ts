// TEST MOCK INTERVIEW ONLY: speech-to-text for the test page (Sarvam realtime + network resilience,
// listening during Alex, voice-service-down handling) and the per-answer input-quality note.
// Unchanged building blocks are shared with the real interview (services/realtimeStt, services/stt/*).
// TEST MOCK INTERVIEW ONLY (copied 2026-11-26 from services/realtimeSttResilient.ts). The real interview keeps using services/realtimeSttResilient.ts.
/**
 * TEST mock interview only: speech-to-text with the Network Resilience Layer.
 * The real mock interview keeps using realtimeStt.ts (unchanged).
 *
 * Listening is IDENTICAL to realtimeStt.ts: same mic capture, resampling, voice detection (60 ms start,
 * 400 ms pre-roll, 700 ms segment pause, 15 s max segment), same mute/guard, same 3 s answer rule on
 * the page (it waits until every committed segment has its final transcript).
 * What is different is only what happens to the audio after it is captured:
 *   stt/audioBuffer.ts        numbered chunks, kept until transcribed, bounded (no unlimited growth)
 *   stt/sttTransport.ts       WebSocket protocol 2, heartbeat, slow vs lost, endless backoff+jitter reconnect
 *   stt/transcriptTracker.ts  one final per segment, late/duplicate transcripts ignored, pending count
 * After a reconnect a NEW Sarvam session is used (Sarvam can't resume one): every unfinished segment
 * is sent again from its start, then the segment still being spoken.
 */
import { useEffect, useState } from "react";
import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import { Resampler, getSttWsUrl, TARGET_RATE, SEGMENT_SILENCE_MS, RESUME_GUARD_MS } from "@/services/realtimeStt";
import { AudioBuffer } from "@/services/stt/audioBuffer";
import { SttTransport, type ConnState } from "@/services/stt/sttTransport";
import { TranscriptTracker } from "@/services/stt/transcriptTracker";
import { NoiseGuard, NOISE_GUARD_ON } from "@/services/stt/noiseGuard";
import { logSafety } from "@/features/test-interview/safety";
import { lipActivity, lipCheckState, getFaceState, type LipActivity } from "@/features/test-interview/safety/faceWatch";

/**
 * Errors that reconnecting can never fix (the speech service account, not the network): credits used up,
 * wrong or disabled API key. Then we stop retrying, never treat it as a lost connection (no timer pause,
 * no 10-minute end), and ask the learner to type. The technical reason goes to the console and safety log.
 */
export function voiceServiceDownReason(message: unknown): string {
  const m = String(message || "").toLowerCase();
  // Not temporary limits ("quota exceeded for requests per minute", rate limits): those recover by themselves.
  if (/per (second|minute|hour)|rate.?limit|too many requests|\b429\b/.test(m)) return "";
  if (/credit|insufficient[_ ](balance|funds|quota)|payment required|\b402\b/.test(m)) return "speech service credits used up";
  if (/invalid (api )?key|(api[_ ]?key|subscription[_ ]key) (is )?(invalid|missing|not set)|unauthori[sz]ed|forbidden|\bhttp 40[13]\b/.test(m)) return "speech service key rejected";
  return "";
}

export { ANSWER_SILENCE_MS } from "@/services/realtimeStt";

const env = import.meta.env as Record<string, string | undefined>;
const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

const PREROLL_MS = 400;
const AUTO_GAIN = String(env.VITE_STT_AUTO_GAIN ?? "true").toLowerCase() !== "false";
/**
 * Noisy room: sound that keeps the mic "hearing" but produces no new words for this long is CHECKED
 * (long-answer fix, 2026-11-15): the open segment is closed and transcribed. If its transcript has new
 * words the learner is still speaking and the answer stays open; only if it has none is the remaining
 * sound treated as background noise. Missing live text alone never ends an answer. 0 turns this off.
 */
const NO_WORDS_MS = num(env.VITE_STT_NO_WORDS_MS, 4000);
/** An open segment shorter than this is not worth a check (nothing to transcribe yet). */
const CHECK_MIN_AUDIO_MS = 500;
/** When listening pauses (Alex's turn), an open segment at least this long is committed, not discarded. */
const TAIL_MIN_AUDIO_MS = 250;
const wordsOf = (t: string) => (String(t || "").toLowerCase().match(/[a-z0-9']+/g) || []).join(" ");
const FRAME_MS = 20;
const START_MS = 60;
const MAX_SEGMENT_MS = 15000;
/** Unfinished audio kept while offline (memory: 90 s of 16 kHz PCM16 is about 2.9 MB). */
const MAX_PENDING_AUDIO_MS = num(env.VITE_STT_MAX_PENDING_AUDIO_MS, 90000);
/** A segment fails only after waiting this long WHILE CONNECTED (time offline never counts). */
const TRANSCRIPT_TIMEOUT_MS = 20000;
const TRANSCRIPT_TIMEOUT_SLOW_MS = 35000;
const RECEIVED_SHOW_MS = 1500;
const RECOVERED_SHOW_MS = 4000;
const FIRST_CONNECT_WAIT_MS = 4000;
const debugChunks = () => {
  try {
    return localStorage.getItem("vitarkaSttDebug") === "1" && vitarkaDebug();
  } catch {
    return false;
  }
};

export type SttContext = {
  sessionId?: string;
  interviewId?: string;
  role?: string;
  question?: string;
  keywords?: string[];
  turnId?: string;
};

let ids = "";
const vitarkaDebug = () => {
  try {
    return localStorage.getItem("vitarkaDebug") === "1";
  } catch {
    return false;
  }
};
// Quiet by default; localStorage.vitarkaDebug = "1" shows the detailed speech-to-text log.
const log = (...a: unknown[]) => {
  if (vitarkaDebug()) console.info(`[Vitarka STT${ids}]`, ...a);
};
const warn = (...a: unknown[]) => {
  if (vitarkaDebug()) console.warn(`[Vitarka STT${ids}]`, ...a);
};

function tokenExpiresInMs(token: string): number {
  try {
    let part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    while (part.length % 4) part += "=";
    const exp = Number(JSON.parse(atob(part)).exp);
    return exp ? exp * 1000 - Date.now() : Infinity;
  } catch {
    return Infinity;
  }
}

async function freshAccessToken(force = false): Promise<string> {
  let token = localStorage.getItem("access") || "";
  if (force || !token || tokenExpiresInMs(token) < 60000) {
    try {
      await yhubApiAuthUtil.get("/mock-interviews/quota/");
    } catch {}
    token = localStorage.getItem("access") || "";
    log("login token renewed before connecting");
  }
  return token;
}

function floatTo16(f: Float32Array): Int16Array {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

// ── Status shown on the test screen ───────────────────────────────────────
export type ConnectionView = "connected" | "slow" | "lost" | "reconnecting" | "recovered" | "offline-queue-full" | "service-down";
export type SttStatus = {
  state: "idle" | "connecting" | "connected" | "listening" | "hearing" | "transcribing" | "received" | "reconnecting" | "error";
  message?: string;
  model?: string;
  pending?: number;
  /** Network resilience view for the connection banner. */
  conn?: ConnectionView;
  attempt?: number;
  pendingAudioSec?: number;
  /** Part of the answer was lost (connection): ask the learner to say it again. */
  needsRepeat?: boolean;
  /** Background sounds keep being picked up (noise guard): suggest a headset / quieter place. */
  noisy?: boolean;
  backgroundVoice?: boolean;
};
let status: SttStatus = { state: "idle" };
const statusSubs = new Set<(s: SttStatus) => void>();
function publish(next: SttStatus) {
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  status = next;
  statusSubs.forEach((fn) => fn(next));
}
export function useRealtimeSttStatus(): SttStatus {
  const [s, setS] = useState<SttStatus>(status);
  useEffect(() => {
    statusSubs.add(setS);
    setS(status);
    return () => {
      statusSubs.delete(setS);
    };
  }, []);
  return s;
}

const WORKLET_SOURCE = `
class YuvroSttCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.size = (options && options.processorOptions && options.processorOptions.frame) || 480;
    this.buf = new Float32Array(this.size); this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.size) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("yuvro-stt-capture", YuvroSttCapture);
`;

type Listener = (msg: any) => void;

/** TEST: base URL for the speech socket with the own-voice check switched on. SttTransport adds its own
 * parameters with "&" when the URL already has a query (see sttTransport.ts). */
function voiceCheckUrl(base: string): string {
  return `${base}${base.includes("?") ? "&" : "?"}voice_check=1`;
}

class ResilientSttLink {
  model = "";
  rate = TARGET_RATE;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private resampler: Resampler | null = null;
  private listener: Listener | null = null;
  private enabled = false;
  muted = false;
  private guardUntil = 0;
  private context: SttContext = {};
  private connectedSession = "";
  private lastError = "";
  private lastErrorAt = 0;
  /** Set when the speech service itself refuses us (credits/key): voice input stays off for this page. */
  serviceDown = "";
  private recoveredAt = 0;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private opening: Promise<void> | null = null;
  private overflowReported = false;
  private needsRepeatAt = 0;
  private answerHasText = false;
  transcribeLatencyMs = 0;

  // voice detection (identical to realtimeStt.ts)
  private floor = 0.004;
  speaking = false;
  lastSpeechAt = 0;
  lastFinalAt = 0;
  failedSegments = 0;
  private aboveMs = 0;
  private silentMs = 0;
  private segMs = 0;
  // Words evidence from the transcripts (used to tell background noise from the learner's speech).
  lastTextChangeAt = 0;
  lastSpeechStartAt = 0;
  private partialsSeen = false;
  private lastPartial = new Map<number, string>();
  // Long-answer fix: open-segment check, confirmed background noise, segments kept when listening paused.
  private checkSeg: number | null = null;
  private checkPartial = "";
  private noiseConfirmed = false;
  private tailSegs = new Set<number>();
  private livePartials = 0;
  private checks = 0;
  private checksWithWords = 0;
  private wordsAfterSubmit = 0;
  /** Background-noise guard: decides when speech starts (see stt/noiseGuard.ts). */
  readonly guard = new NoiseGuard();
  private preroll: Int16Array[] = [];
  private prerollMs = 0;
  private packet: Int16Array[] = [];
  private packetLen = 0;

  readonly buffer = new AudioBuffer(TARGET_RATE, MAX_PENDING_AUDIO_MS);
  readonly tracker = new TranscriptTracker();
  readonly transport = new SttTransport({
    // TEST: own-voice check switched on for this connection (see voiceCheckUrl).
    url: () => voiceCheckUrl(getSttWsUrl()),
    sessionId: () => this.waitForSession(),
    token: (force) => freshAccessToken(!!force),
    onReady: (msg, isReconnect) => this.onReady(msg, isReconnect),
    onMessage: (msg) => this.onServerMessage(msg),
    onState: (s) => this.onConnState(s),
    onError: (m) => this.setError(m),
    log,
    warn,
  });

  /** Segments of the CURRENT answer still waiting for their transcript (kept-on-pause segments excluded). */
  get pending() {
    let n = this.tracker.pending;
    for (const id of this.tailSegs) if (this.tracker.isOpen(id)) n--;
    return n;
  }

  ensure(): Promise<void> {
    if (this.serviceDown) return Promise.resolve(); // never reconnect into the same refusal
    if (this.ctx && this.transport.state !== "idle") return Promise.resolve();
    if (!this.opening) {
      this.opening = this.open().finally(() => {
        this.opening = null;
      });
    }
    return this.opening;
  }

  private async open() {
    publish({ state: "connecting" });
    // Learn the provider's sample rate from the first session if it comes quickly; listening starts
    // either way (offline audio is buffered and sent when the connection comes up).
    await this.transport.start(FIRST_CONNECT_WAIT_MS);
    if (!this.ctx) await this.openMic();
    if (this.ctx && this.ctx.state === "suspended") await this.ctx.resume();
    this.startTicker();
    this.refreshStatus();
  }

  private async openMic() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      // autoGainControl stays on by default (a quiet mic must still be heard); VITE_STT_AUTO_GAIN=false turns it off.
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: AUTO_GAIN },
    });
    const deviceRate = this.stream.getAudioTracks()[0]?.getSettings?.().sampleRate;
    let ctx: AudioContext;
    let source: MediaStreamAudioSourceNode;
    let mode: string;
    try {
      ctx = new AudioContext({ sampleRate: this.rate });
      source = ctx.createMediaStreamSource(this.stream);
      mode = `browser resampling to ${this.rate} Hz`;
    } catch {
      ctx = new AudioContext();
      source = ctx.createMediaStreamSource(this.stream);
      mode = `capture at ${ctx.sampleRate} Hz + low-pass resampling to ${this.rate} Hz`;
    }
    this.resampler = new Resampler(ctx.sampleRate, this.rate);
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: "application/javascript" }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const node = new AudioWorkletNode(ctx, "yuvro-stt-capture", {
      processorOptions: { frame: Math.round((ctx.sampleRate * FRAME_MS) / 1000) },
    });
    node.port.onmessage = (e) => this.onFrame(e.data as Float32Array);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    this.ctx = ctx;
    this.node = node;
    log(`mic open: device ${deviceRate || "?"} Hz, context ${ctx.sampleRate} Hz, ${mode}, sending PCM16 mono ${this.rate} Hz`);
  }

  private async waitForSession(timeoutMs = 10000): Promise<string> {
    const until = Date.now() + timeoutMs;
    while (!this.context.sessionId && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    return this.context.sessionId || "";
  }

  // ── new server session: replay what has not been transcribed yet ──
  private onReady(msg: any, isReconnect: boolean) {
    this.refusals = 0;
    this.model = [msg.provider, msg.model].filter(Boolean).join(" ") || "";
    const rate = Number(msg.sample_rate) > 0 ? Number(msg.sample_rate) : this.rate;
    if (rate !== this.rate) {
      this.rate = rate;
      this.buffer.setRate(rate);
      if (this.ctx) this.resampler = new Resampler(this.ctx.sampleRate, rate);
    }
    this.connectedSession = this.context.sessionId || "";
    if (isReconnect) this.recoveredAt = Date.now();
    log(`connected: model ${this.model}, session ${this.connectedSession}, protocol ${msg.proto || 1}`);
    this.sendContext();
    let segments = 0;
    let chunks = 0;
    for (const seg of this.buffer.committedSegments()) {
      if (!this.tracker.isOpen(seg.id)) continue;
      for (const c of seg.chunks) this.transport.sendChunk(c.segment, c.seq, c.pcm);
      this.transport.sendJson({ type: "commit", segment: seg.id });
      seg.replays++;
      seg.waitedMs = 0;
      segments++;
      chunks += seg.chunks.length;
    }
    const open = this.buffer.openSegment();
    if (open) {
      for (const c of open.chunks) this.transport.sendChunk(c.segment, c.seq, c.pcm);
      chunks += open.chunks.length;
    }
    if (segments || chunks) {
      this.transport.sendJson({ type: "replay", segments, chunks });
      log(`replayed ${segments} unfinished segment(s) and ${chunks} chunk(s) into the new session`);
      this.listener?.({ type: "replayed" });
    }
    this.refreshStatus();
  }

  private onConnState(s: ConnState) {
    if (s === "lost") warn(`connection lost; ${this.pending} segment(s) and ${(this.buffer.pendingAudioMs() / 1000).toFixed(1)} s of audio kept for replay`);
    this.refreshStatus();
  }

  private setError(message: string) {
    this.lastError = message;
    this.lastErrorAt = Date.now();
    warn(message);
    this.refreshStatus();
  }

  // ── Own-voice check (TEST): lip check (camera) + voice match (voice service) per segment ──────────────
  private refusals = 0; // login / session refusals in a row from the voice service
  /** TEST: last time speech was heard that wasn't the learner (another voice, mouth still, Alex said "background"). */
  otherVoiceAt = 0;

  /** TEST (visual note only, never a spoken prompt): "Background noise detected" WHILE background speech plays:
   * right now speech has been heard for over 3 s while the learner's mouth stayed still (camera on), or another
   * voice was confirmed in the last 20 s. Reads state only. */
  backgroundSpeech(): boolean {
    const now = Date.now();
    if (now - this.otherVoiceAt < 20000) return true;
    return this.speaking && now - this.lastSpeechStartAt > 3000 && lipActivity(now - 3000, now).state === "still";
  }
  private voiceBySeg = new Map<number, any>();
  private segSpan = new Map<number, [number, number]>();
  private decided = new Map<number, { text: string; drop: boolean; epoch: number; key: string; listener: Listener | null }>();
  private voiceLog: any[] = [];
  private answerEpoch = 0;

  /** Keep or drop a segment's words: only the learner's own speech counts. */
  private ownVoice(segment: number): { drop: boolean; lip: LipActivity; voice: any; reason: string } {
    const span = this.segSpan.get(segment);
    const lip: LipActivity = span ? lipActivity(span[0], span[1]) : { state: "unknown", spread: 0, faceSeen: 0, samples: 0 };
    const voice = this.voiceBySeg.get(segment) || null;
    const v = voice?.verdict || "none";
    let drop = false;
    let reason = "";
    // The voice decides; a still mouth only tips an uncertain voice (a hand over the mouth or quiet speech can
    // look "still", so it never drops words on its own).
    if (lip.state !== "moving" && v === "other") {
      drop = true;
      reason = "the voice did not match the learner's voice";
    } else if (lip.state === "still" && v === "unsure" && typeof voice?.score === "number" && voice.score < 0.46) {
      drop = true;
      reason = "the voice was unclear and the learner's mouth was not moving";
    }
    return { drop, lip, voice, reason };
  }

  /** Applies the own-voice decision to a final (text emptied when dropped); logs it for the answer. */
  private gateFinal(segment: number, msg: any): any {
    const text = String(msg.text || "").trim();
    if (!text || msg.failed) return msg;
    const d = this.ownVoice(segment);
    const prev = this.decided.get(segment);
    this.decided.set(segment, { text, drop: d.drop, epoch: this.answerEpoch, key: `s${segment}`, listener: this.listener });
    if (this.decided.size > 60) this.decided.delete(this.decided.keys().next().value as number);
    this.noteVoice(segment, text, d, prev ? "updated" : "final");
    if (d.drop || d.voice?.verdict === "other") this.otherVoiceAt = Date.now(); // confirmed another voice only
    // Enrol the learner's voice from segments where their lips were moving (or no camera and nothing says otherwise).
    const noCamera = getFaceState().camera !== "ok" || lipCheckState() === "unavailable";
    if (!d.drop && (d.lip.state === "moving" || (d.lip.state === "unknown" && noCamera && !d.voice?.profile))) {
      this.transport.sendJson({ type: "voice_enroll", segment });
    }
    if (d.drop) {
      warn(`segment ${segment}: not counted (${d.reason})`);
      logSafety("other_voice", { segment, reason: d.reason, words: text.split(/\s+/).length, voice: d.voice?.verdict, score: d.voice?.score, lip: d.lip.state });
      try {
        window.dispatchEvent(new CustomEvent("vitarka:other-voice", { detail: { segment, reason: d.reason } }));
      } catch {
        /* no window (tests) */
      }
      return { ...msg, text: "" };
    }
    return msg;
  }

  private noteVoice(segment: number, text: string, d: { drop: boolean; lip: LipActivity; voice: any; reason: string }, when: string) {
    const entry = {
      segment,
      words: text.split(/\s+/).length,
      action: d.drop ? "dropped" : d.voice?.verdict === "other" ? "flagged" : "kept",
      reason: d.reason,
      voice: d.voice?.verdict || "none",
      score: d.voice?.score ?? null,
      lip: d.lip.state,
      spread: d.lip.spread,
      ...(d.drop || d.voice?.verdict === "other" ? { text: text.slice(0, 200) } : {}),
      when,
    };
    this.voiceLog = [...this.voiceLog.filter((e) => e.segment !== segment), entry].slice(-40);
  }

  /** The voice verdict can arrive after the transcript: re-decide while the answer is still open. */
  private onVoiceVerdict(msg: any) {
    const segment = Number(msg.segment);
    this.voiceBySeg.set(segment, msg);
    if (this.voiceBySeg.size > 60) this.voiceBySeg.delete(this.voiceBySeg.keys().next().value as number);
    const prev = this.decided.get(segment);
    // Only while the same answer is open and the same recognizer that got the transcript is still listening.
    if (!prev || prev.epoch !== this.answerEpoch || !prev.listener || prev.listener !== this.listener) return;
    const d = this.ownVoice(segment);
    if (d.drop === prev.drop) {
      this.noteVoice(segment, prev.text, d, "voice");
      return;
    }
    this.decided.set(segment, { ...prev, drop: d.drop });
    this.noteVoice(segment, prev.text, d, "voice");
    log(`segment ${segment}: voice check ${d.drop ? "drops" : "restores"} its words (${msg.verdict}, score ${msg.score})`);
    if (d.drop) {
      logSafety("other_voice", { segment, reason: d.reason, voice: msg.verdict, score: msg.score, lip: d.lip.state, late: true });
      try {
        window.dispatchEvent(new CustomEvent("vitarka:other-voice", { detail: { segment, reason: d.reason } }));
      } catch {
        /* no window */
      }
    }
    this.listener?.({ type: "final", segment, key: prev.key, text: d.drop ? "" : prev.text, pending: this.pending });
  }

  /** Called once when an answer is sent: what the own-voice check did in this answer. */
  takeVoiceLog(): any[] {
    const out = this.voiceLog;
    this.voiceLog = [];
    this.answerEpoch += 1;
    return out;
  }

  private onServerMessage(msg: any) {
    const segment = typeof msg.segment === "number" ? msg.segment : null;
    let gated: any = null;
    if (msg.type === "voice") {
      if (segment !== null) this.onVoiceVerdict(msg);
      return;
    }
    if (msg.type === "ack") {
      this.buffer.ack(msg.chunk);
      if (debugChunks()) log(`ack chunk ${msg.chunk} (delay ${this.transport.ackDelayMs} ms, unacked ${this.buffer.unackedChunks()})`);
      return;
    }
    if (msg.type === "committed") {
      if (segment !== null) {
        const seg = this.buffer.get(segment);
        log(`segment ${segment} committed as seq ${msg.seq}${msg.duplicate ? " (duplicate commit ignored by server)" : ""} (pending ${this.pending})`);
        if (seg && debugChunks()) log(`segment ${segment}: chunks ${seg.chunks[0]?.seq}-${seg.chunks[seg.chunks.length - 1]?.seq}, ${Math.round(seg.audioMs)} ms audio`);
      }
    } else if (msg.type === "commit_skipped") {
      if (segment !== null) {
        this.tracker.skipped(segment);
        this.buffer.release(segment);
        this.tailSegs.delete(segment);
        if (segment === this.checkSeg) this.endCheck(false, "too little audio to transcribe");
      }
    } else if (msg.type === "partial") {
      if (segment === null || !this.tracker.acceptPartial(segment)) return;
      const partialText = String(msg.text || "").trim();
      if (partialText) {
        this.partialsSeen = true;
        if (msg.live) this.livePartials += 1;
        if (partialText !== this.lastPartial.get(segment)) {
          this.lastPartial.set(segment, partialText);
          this.lastTextChangeAt = Date.now();
          this.noiseConfirmed = false;
          if (debugChunks()) log(`partial segment ${segment}${msg.live ? " (live, segment still open)" : ""}: ${partialText.length} chars`);
          if (this.lastPartial.size > 20) this.lastPartial.delete(this.lastPartial.keys().next().value as number);
        }
      }
    } else if (msg.type === "final") {
      if (segment === null) return;
      if (!this.tracker.acceptFinal(segment)) {
        warn(`segment ${segment}: ${this.tracker.isOpen(segment) ? "" : "duplicate or late "}transcript ignored`);
        return;
      }
      if (this.tailSegs.has(segment)) {
        // Segment kept when listening paused: never part of an answer, never blocks the next one.
        this.tailSegs.delete(segment);
        this.buffer.release(segment);
        this.lastPartial.delete(segment);
        const n = wordsOf(String(msg.text || "")).split(" ").filter(Boolean).length;
        if (n) {
          this.wordsAfterSubmit += 1;
          warn(`segment ${segment}: ${n} word(s) were spoken after the answer was sent (not part of the answer)`);
        } else log(`segment ${segment} (kept on pause): no words`);
        this.refreshStatus();
        return;
      }
      const seg = this.buffer.release(segment);
      if (seg) {
        this.segSpan.set(segment, [seg.startedAt, seg.committedAt || Date.now()]);
        if (this.segSpan.size > 60) this.segSpan.delete(this.segSpan.keys().next().value as number);
      }
      this.lastFinalAt = Date.now();
      gated = this.gateFinal(segment, msg); // another voice: its words never count as the learner's
      const finalText = String(gated.text || "").trim();
      if (finalText) {
        this.answerHasText = true;
        // Only NEW words restart the "no new words" clock (a final that repeats the live text doesn't).
        if (finalText !== this.lastPartial.get(segment)) {
          this.lastTextChangeAt = Date.now();
          this.noiseConfirmed = false;
        }
      }
      if (segment === this.checkSeg) {
        const fresh = !msg.failed && !!wordsOf(finalText) && wordsOf(finalText) !== wordsOf(this.checkPartial);
        if (fresh) this.lastTextChangeAt = Date.now();
        this.endCheck(fresh, msg.failed ? "transcription failed" : "");
      }
      this.lastPartial.delete(segment);
      if (NOISE_GUARD_ON && !msg.failed) this.guard.final(segment, String(gated.text || ""), Date.now());
      if (seg) this.transcribeLatencyMs = Date.now() - seg.committedAt;
      if (msg.failed) {
        this.failedSegments += 1;
        warn(`segment ${segment} could not be transcribed`);
      }
      log(
        `final segment ${segment}: ${String(msg.text || "").length} chars, ${this.transcribeLatencyMs} ms after commit${seg?.replays ? `, after ${seg.replays} replay(s)` : ""} (pending ${this.pending})`
      );
      this.tracker.prune(segment - 50);
    } else if (msg.type === "error") {
      // e.g. Sarvam closed its session: the server closes the socket next and we reconnect + replay.
      // Unless the service refused us for a reason a reconnect can't fix (credits, key): stop here.
      // A login / session refusal that repeats even with a fresh token can't be fixed by reconnecting (e.g. a
      // broken connection address): stop after 3 in a row with a clear reason instead of "reconnecting" forever.
      if (msg.code === "not_authenticated" || msg.code === "session_not_owned") this.refusals += 1;
      const down = voiceServiceDownReason(msg.message) ||
        (this.refusals >= 3 ? "the voice service refused this interview's login (please refresh the page)" : "");
      if (down && !this.serviceDown) {
        this.serviceDown = down;
        console.warn(`[Vitarka] voice input switched off: ${down} (${String(msg.message || "").slice(0, 200)})`); // always shown
        logSafety("voice_service_down", { reason: down, code: msg.code, message: String(msg.message || "").slice(0, 200) });
        this.transport.stop();
      }
    }
    this.refreshStatus();
    if (segment !== null && this.tailSegs.has(segment)) return; // kept-on-pause segment: not part of any answer
    const out = gated || msg;
    this.listener?.({ ...out, key: segment !== null ? `s${segment}` : undefined });
  }

  private startTicker() {
    if (this.ticker) return;
    this.ticker = setInterval(() => {
      this.verifyOpenSegment();
      const up = this.transport.isUp();
      const slow = this.transport.state === "slow";
      for (const seg of this.buffer.committedSegments()) {
        if (!this.tracker.isOpen(seg.id)) continue;
        if (!up) continue; // time offline never counts: the audio stays for replay
        seg.waitedMs += 500;
        if (seg.waitedMs > (slow ? TRANSCRIPT_TIMEOUT_SLOW_MS : TRANSCRIPT_TIMEOUT_MS)) {
          this.tracker.fail(seg.id);
          this.buffer.release(seg.id);
          if (seg.id === this.checkSeg) this.endCheck(false, "no transcript");
          if (this.tailSegs.delete(seg.id)) {
            warn(`segment ${seg.id} (kept on pause): no transcript after ${Math.round(seg.waitedMs / 1000)} s`);
            continue;
          }
          this.partLost(`segment ${seg.id}: no transcript after ${Math.round(seg.waitedMs / 1000)} s connected`);
        }
      }
      if (this.buffer.overflowed && !this.overflowReported) {
        this.overflowReported = true;
        this.partLost(`offline audio limit reached (${MAX_PENDING_AUDIO_MS / 1000} s): new speech is not being captured until the connection is back`, true);
      }
      if (!this.buffer.overflowed) this.overflowReported = false;
      // Every lost part has failed and nothing of this answer was transcribed: there is no half answer
      // to protect, so the repeated answer may be submitted normally.
      if (this.failedSegments && !this.answerHasText && !this.pending && !this.buffer.pendingAudioMs() && !this.buffer.overflowed) {
        this.failedSegments = 0;
      }
      this.refreshStatus();
    }, 500);
  }

  /**
   * Part of the answer could not be captured/transcribed. The learner is always told to repeat it.
   * If any other part of this answer is (or will be) transcribed, auto-submit is blocked (never send
   * half an answer; the text stays on screen and Send submits it). If nothing else exists, the
   * repeated answer simply becomes the answer.
   */
  private partLost(why: string, force = false) {
    this.needsRepeatAt = Date.now();
    // Block auto-submit if any other part of this answer is (or will be) transcribed.
    const block = force || this.answerHasText || this.pending > 0 || this.buffer.pendingAudioMs() > 0;
    if (block) this.failedSegments += 1;
    warn(`${why}; learner asked to repeat${block ? " (auto-submit blocked)" : ""}`);
  }

  resetAnswer() {
    this.failedSegments = 0;
    this.answerHasText = false;
    this.needsRepeatAt = 0;
  }

  connectionView(): ConnectionView {
    if (this.serviceDown) return "service-down";
    if (this.buffer.overflowed) return "offline-queue-full";
    const s = this.transport.state;
    if (s === "lost") return "lost";
    if (s === "reconnecting" || s === "connecting") return this.transport.reconnects || this.transport.disconnectedAt ? "reconnecting" : "connected";
    if (s === "slow") return "slow";
    if (Date.now() - this.recoveredAt < RECOVERED_SHOW_MS) return "recovered";
    return "connected";
  }

  private refreshStatus() {
    const conn = this.connectionView();
    const extra = {
      conn,
      attempt: conn === "reconnecting" || conn === "lost" ? (this.transport as any).attempt || 0 : undefined,
      pendingAudioSec: Math.round(this.buffer.pendingAudioMs() / 100) / 10,
      needsRepeat: !!this.needsRepeatAt && Date.now() - this.needsRepeatAt < 20000 && !this.speaking ? true : undefined,
      noisy:
        NOISE_GUARD_ON && this.enabled && !this.muted && (this.guard.noisy(Date.now()) || this.answerState().backgroundNoise)
          ? true
          : undefined,
      // TEST: background speech (another voice / mouth still): shown in the warning note only, no spoken prompts.
      backgroundVoice: NOISE_GUARD_ON && this.enabled && !this.muted && this.backgroundSpeech() ? true : undefined,
    };
    if (this.serviceDown) return publish({ state: "error", message: this.serviceDown, conn: "service-down" });
    const up = this.transport.isUp();
    if (!up && this.transport.state !== "idle" && (this.transport.disconnectedAt || this.transport.reconnects)) {
      return publish({ state: "reconnecting", pending: this.pending, message: this.recentError(), ...extra });
    }
    if (this.lastError && Date.now() - this.lastErrorAt < 8000 && !this.speaking)
      return publish({ state: "error", message: this.lastError, pending: this.pending, ...extra });
    if (!up) return publish({ state: this.ctx ? "connecting" : "idle", ...extra });
    const base = { model: this.model, pending: this.pending, ...extra };
    if (!this.enabled || this.muted) return publish({ state: this.pending ? "transcribing" : "connected", ...base });
    if (this.speaking) return publish({ state: "hearing", ...base });
    if (this.pending) return publish({ state: "transcribing", ...base });
    if (Date.now() - this.lastFinalAt < RECEIVED_SHOW_MS) return publish({ state: "received", ...base });
    return publish({ state: "listening", ...base });
  }

  private recentError(): string | undefined {
    return this.lastError && Date.now() - this.lastErrorAt < 30000 ? this.lastError : undefined;
  }

  private sendContext() {
    const c = this.context;
    if (c.role || c.question || c.keywords?.length)
      this.transport.sendJson({ type: "context", role: c.role, question: c.question, keywords: c.keywords || [], turn_id: c.turnId });
  }

  setContext(c: SttContext) {
    const given = Object.fromEntries(
      Object.entries(c).filter(([, v]) => v !== undefined && v !== null && v !== "")
    ) as SttContext;
    if (given.sessionId !== undefined) given.sessionId = String(given.sessionId);
    const sessionChanged = given.sessionId !== undefined && given.sessionId !== this.context.sessionId;
    this.context = { ...this.context, ...given };
    ids = ` interview=${this.context.interviewId || "?"} session=${this.context.sessionId || "?"} turn=${this.context.turnId || "?"}`;
    if (given.sessionId) log(`interview session ${given.sessionId}`);
    if (sessionChanged && this.connectedSession && this.connectedSession !== this.context.sessionId) {
      this.transport.restart("interview session changed");
    }
    this.sendContext();
  }

  setMuted(muted: boolean) {
    if (muted === this.muted) return;
    this.muted = muted;
    if (muted) {
      // Long-answer fix: never silently drop what the learner was saying. An open segment with real
      // audio is committed and transcribed; its words are not added to any answer (the answer was already
      // sent) but are logged, so lost speech is visible. Only a tiny fragment is discarded.
      this.flush();
      const open = this.buffer.openSegment();
      if (open && open.audioMs >= TAIL_MIN_AUDIO_MS) {
        this.tailSegs.add(open.id);
        this.commit("listening paused for Alex's turn: kept and transcribed, not discarded");
      } else if (this.buffer.hasOpen() || this.packetLen) {
        this.transport.sendJson({ type: "clear" });
        log(`open segment discarded on pause (${Math.round(open?.audioMs || 0)} ms of audio, below ${TAIL_MIN_AUDIO_MS} ms)`);
      }
      this.buffer.clearOpen();
      this.resetVoiceDetection();
      this.noiseConfirmed = false;
    } else {
      this.resetVoiceDetection();
      this.noiseConfirmed = false;
      this.guardUntil = Date.now() + RESUME_GUARD_MS;
      log(`listening again (guard ${RESUME_GUARD_MS} ms)`);
    }
    this.refreshStatus();
  }

  enable(listener: Listener) {
    this.listener = listener;
    this.resetVoiceDetection();
    this.enabled = true;
    this.refreshStatus();
  }

  disable(listener: Listener) {
    if (this.listener !== listener) return;
    this.listener = null;
    this.enabled = false;
    if (this.buffer.hasOpen() || this.packetLen) {
      this.transport.sendJson({ type: "clear" });
      log(`microphone off: open segment discarded (${Math.round(this.buffer.openSegment()?.audioMs || 0)} ms of audio)`);
    }
    this.buffer.clearOpen();
    this.resetVoiceDetection();
    this.refreshStatus();
  }

  private resetVoiceDetection() {
    this.speaking = false;
    this.aboveMs = 0;
    this.silentMs = 0;
    this.segMs = 0;
    this.preroll = [];
    this.prerollMs = 0;
    this.packet = [];
    this.packetLen = 0;
    this.guard.resetDetection();
  }

  private trimPreroll(limitMs: number) {
    while (this.prerollMs > limitMs && this.preroll.length > 1) {
      this.prerollMs -= (this.preroll.shift()!.length / this.rate) * 1000;
    }
  }

  private beginSpeech(note = "") {
    this.speaking = true;
    this.silentMs = 0;
    this.segMs = 0;
    this.lastSpeechAt = Date.now();
    this.lastSpeechStartAt = this.lastSpeechAt;
    this.noiseConfirmed = false; // new speech after a real pause is always listened to again
    for (const p of this.preroll) this.queue(p);
    this.preroll = [];
    this.prerollMs = 0;
    log(`speech started${note}`);
    this.needsRepeatAt = 0;
    this.refreshStatus();
  }

  // ── voice detection: same as realtimeStt.ts once speech has started; the START decision goes
  //    through the background-noise guard (stt/noiseGuard.ts) unless VITE_STT_NOISE_GUARD=false ──
  private onFrame(raw: Float32Array) {
    if (!this.enabled || this.muted || !this.resampler) return;
    const f = this.resampler.process(raw);
    if (!f.length) return;
    const ms = (f.length / this.rate) * 1000;
    let sum = 0;
    for (let i = 0; i < f.length; i++) sum += f[i] * f[i];
    const rms = Math.sqrt(sum / f.length);
    const pcm = floatTo16(f);
    const startThreshold = Math.max(0.012, this.floor * 3.5);
    const keepThreshold = Math.max(0.008, this.floor * 2.2);

    if (!this.speaking && Date.now() < this.guardUntil) {
      this.preroll.push(pcm);
      this.prerollMs += ms;
      while (this.prerollMs > PREROLL_MS && this.preroll.length > 1) {
        this.prerollMs -= (this.preroll.shift()!.length / this.rate) * 1000;
      }
      return;
    }

    if (!this.speaking) {
      if (!NOISE_GUARD_ON || this.guard.learnFloor(rms > startThreshold)) {
        this.floor = Math.max(0.002, this.floor * 0.97 + Math.min(rms, 0.05) * 0.03); // learn room noise
      }
      this.preroll.push(pcm);
      this.prerollMs += ms;
      if (NOISE_GUARD_ON) {
        this.trimPreroll(this.guard.prerollKeepMs());
        const decision = this.guard.frame(rms, ms, startThreshold, Date.now());
        if (decision !== "none") {
          this.trimPreroll(this.guard.startPrerollMs(decision));
          this.beginSpeech(decision === "weak-start" ? " (quiet but sustained)" : "");
        }
        return;
      }
      this.trimPreroll(PREROLL_MS);
      if (rms > startThreshold) {
        this.aboveMs += ms;
        if (this.aboveMs >= START_MS) this.beginSpeech();
      } else {
        this.aboveMs = 0;
      }
      return;
    }

    // In a noisy room only sound near the learner's own level counts as their voice (noise guard).
    const voiced = NOISE_GUARD_ON ? this.guard.speechFrame(rms, ms, keepThreshold) : rms >= keepThreshold;
    this.queue(pcm);
    this.segMs += ms;
    if (voiced) {
      this.silentMs = 0;
      this.lastSpeechAt = Date.now();
    } else {
      this.silentMs += ms;
    }
    if (this.silentMs >= SEGMENT_SILENCE_MS) {
      this.commit("pause");
      this.speaking = false;
      this.aboveMs = 0;
      this.refreshStatus();
    } else if (this.segMs >= MAX_SEGMENT_MS) {
      this.commit("max length");
      this.segMs = 0;
    }
  }

  private queue(p: Int16Array) {
    this.packet.push(p);
    this.packetLen += p.length;
    if (this.packetLen >= Math.round(this.rate / 10)) this.flush();
  }

  private flush() {
    if (!this.packetLen) return;
    const out = new Int16Array(this.packetLen);
    let offset = 0;
    for (const p of this.packet) {
      out.set(p, offset);
      offset += p.length;
    }
    this.packet = [];
    this.packetLen = 0;
    const chunk = this.buffer.add(out, Date.now());
    if (!chunk) return; // offline limit reached: reported by the ticker (blocks auto-submit)
    const sent = this.transport.sendChunk(chunk.segment, chunk.seq, chunk.pcm);
    if (debugChunks()) log(`chunk ${chunk.seq} (segment ${chunk.segment}) ${sent ? "sent" : "buffered (offline)"} at ${chunk.at}`);
  }

  private commit(reason: string) {
    this.flush();
    const seg = this.buffer.commitOpen(Date.now());
    if (!seg) return;
    this.tracker.committed(seg.id);
    if (NOISE_GUARD_ON) this.guard.committed(seg.id);
    const sent = this.transport.sendJson({ type: "commit", segment: seg.id });
    log(`segment ${seg.id} committed (${reason}, ${Math.round(seg.audioMs)} ms audio, chunks ${seg.chunks[0].seq}-${seg.chunks[seg.chunks.length - 1].seq})${sent ? "" : " - offline, kept for replay"}`);
  }

  /**
   * Sound but no new words since speech (re)started or the text last changed, for NO_WORDS_MS. On its
   * own this proves nothing (live text can lag, or the provider may not send it): it only starts a check.
   */
  private stalled(now: number): boolean {
    return (
      NOISE_GUARD_ON &&
      NO_WORDS_MS > 0 &&
      this.speaking &&
      this.transport.state === "connected" &&
      now - Math.max(this.lastTextChangeAt, this.lastSpeechStartAt) >= NO_WORDS_MS
    );
  }

  /**
   * Long-answer fix. The check: close the open segment so it is transcribed (listening continues in a new
   * segment; nothing is discarded). Until its transcript arrives the learner counts as speaking. New words
   * in it -> the learner is still answering, the answer stays open. No new words -> the remaining sound is
   * background noise (noiseConfirmed) until new words, or new speech after a real pause, appear.
   * Called by the ticker and before the answer state is read.
   */
  verifyOpenSegment() {
    const now = Date.now();
    if (this.checkSeg !== null || this.noiseConfirmed || this.muted || !this.enabled || !this.stalled(now)) return;
    const open = this.buffer.openSegment();
    if (!open || open.audioMs < CHECK_MIN_AUDIO_MS) return;
    this.checkSeg = open.id;
    this.checkPartial = this.lastPartial.get(open.id) || "";
    this.checks += 1;
    log(
      `check: sound for ${Math.round((now - Math.max(this.lastTextChangeAt, this.lastSpeechStartAt)) / 1000)} s without new words` +
        ` (live text for this segment: ${this.checkPartial ? "yes" : "none"}); closing segment ${open.id} to transcribe it`
    );
    this.commit("check: no new words");
    this.segMs = 0;
  }

  private endCheck(freshWords: boolean, problem: string) {
    const seg = this.checkSeg;
    this.checkSeg = null;
    this.checkPartial = "";
    if (freshWords) {
      this.checksWithWords += 1;
      log(`check of segment ${seg}: new words - the learner is still speaking, answer stays open`);
    } else if (problem && problem !== "too little audio to transcribe") {
      warn(`check of segment ${seg}: ${problem} - not treated as noise (the failed part blocks auto-submit)`);
    } else {
      this.noiseConfirmed = true;
      log(`check of segment ${seg}: no new words${problem ? ` (${problem})` : ""} - remaining sound treated as background noise`);
    }
  }

  /**
   * What the answer-completion logic and the silence check-ins see.
   * Normally the microphone's own view (speaking / time of last voice). Missing live text NEVER overrides
   * it by itself: while a check is running the learner counts as speaking, and only after a check found
   * no new words (noiseConfirmed) does continuing sound stop counting as the learner speaking.
   */
  answerState() {
    const now = Date.now();
    const checking = this.checkSeg !== null;
    if (!checking && this.noiseConfirmed && this.stalled(now)) {
      const lastWordsAt = Math.max(this.lastTextChangeAt, this.lastSpeechStartAt);
      return { speaking: false, lastSpeechAt: Math.min(this.lastSpeechAt, lastWordsAt), backgroundNoise: true, checking };
    }
    return { speaking: this.speaking, lastSpeechAt: this.lastSpeechAt, backgroundNoise: false, checking };
  }

  health() {
    const t = this.transport;
    return {
      conn: this.connectionView(),
      transport: t.state,
      disconnectedMs: t.disconnectedAt ? Date.now() - t.disconnectedAt : 0,
      rttMs: t.rttMs,
      ackDelayMs: t.ackDelayMs,
      pendingAudioMs: Math.round(this.buffer.pendingAudioMs()),
      queuedChunks: this.buffer.chunkCount(),
      unackedChunks: this.buffer.unackedChunks(),
      pendingSegments: this.pending,
      transcribeLatencyMs: this.transcribeLatencyMs,
      reconnects: t.reconnects,
      duplicatesIgnored: this.tracker.duplicates,
      lateIgnored: this.tracker.lateIgnored,
      overflowed: this.buffer.overflowed,
      noise: { ...this.guard.stats(Date.now()), liveTranscripts: this.partialsSeen, backgroundNoise: this.answerState().backgroundNoise },
      longAnswer: {
        livePartials: this.livePartials,
        openSegmentMs: Math.round(this.buffer.openSegment()?.audioMs || 0),
        checking: this.checkSeg !== null,
        noiseConfirmed: this.noiseConfirmed,
        checks: this.checks,
        checksWithWords: this.checksWithWords,
        keptOnPausePending: this.tailSegs.size,
        wordsAfterSubmit: this.wordsAfterSubmit,
      },
    };
  }

  shutdown() {
    this.enabled = false;
    this.muted = false;
    this.listener = null;
    this.transport.stop();
    try {
      this.node?.disconnect();
    } catch {}
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.node = null;
    this.stream = null;
    this.ctx = null;
    this.resampler = null;
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.buffer.reset();
    this.tracker.reset();
    this.resetVoiceDetection();
    this.guard.resetAll();
    this.lastTextChangeAt = 0;
    this.lastSpeechStartAt = 0;
    this.partialsSeen = false;
    this.lastPartial.clear();
    this.checkSeg = null;
    this.noiseConfirmed = false;
    this.tailSegs.clear();
    publish({ state: "idle" });
  }
}

const link = new ResilientSttLink();

export function setRealtimeSttContext(c: SttContext) {
  link.setContext(c);
}

export function setRealtimeSttMuted(muted: boolean) {
  link.setMuted(muted);
}

export function getRealtimeSttState() {
  link.verifyOpenSegment();
  const a = link.answerState();
  return {
    speaking: a.speaking,
    /** A segment of the answer is still being spoken (not closed / not sent for transcription yet). */
    openSegment: !!link.buffer.openSegment(),
    /** An open-segment check is running (its transcript decides whether the learner is still speaking). */
    checking: a.checking,
    /** A check found no new words: the remaining sound is background noise. */
    noiseConfirmed: a.backgroundNoise,
    pending: link.pending,
    lastSpeechAt: a.lastSpeechAt,
    failedSegments: link.failedSegments,
    lastFinalAt: link.lastFinalAt,
  };
}

/** Network health for the page (timer pause, watchdog hold) and diagnostics. */
export function getSttNetworkHealth() {
  return link.health();
}

export function resetRealtimeSttAnswer() {
  link.resetAnswer();
}

export function closeRealtimeStt() {
  link.shutdown();
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => link.shutdown());
  (window as any).vitarkaStt = { health: () => link.health() };
}

// ── Drop-in replacement for the browser's SpeechRecognition (same as realtimeStt.ts) ──
export class RealtimeSttRecognition {
  continuous = true;
  interimResults = true;
  lang = "en-US";
  maxAlternatives = 1;
  onstart: (() => void) | null = null;
  onresult: ((ev: any) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  onend: (() => void) | null = null;

  private results: any[] = [];
  private indexByKey = new Map<string, number>();
  private active = false;
  private ended = false;
  private readonly handler: Listener = (msg) => this.onMessage(msg);

  start() {
    if (this.active || this.ended) return;
    this.active = true;
    link
      .ensure()
      .then(() => {
        if (!this.active) return;
        link.enable(this.handler);
        this.onstart?.();
      })
      .catch((e) => {
        if (!this.active) return;
        this.onerror?.({ error: "network", message: String(e?.message || e) });
        this.finish();
      });
  }

  stop() {
    this.abort();
  }

  abort() {
    if (!this.active) return;
    this.active = false;
    link.disable(this.handler);
    setTimeout(() => this.fireEnd(), 0);
  }

  private finish() {
    this.active = false;
    link.disable(this.handler);
    this.fireEnd();
  }

  private fireEnd() {
    if (this.ended) return;
    this.ended = true;
    this.onend?.();
  }

  private onMessage(msg: any) {
    if (!this.active) return;
    if ((msg.type === "partial" || msg.type === "final") && msg.key) {
      // Keyed by the client's segment id, which survives reconnects: a replayed segment's new
      // transcript replaces its old partial text instead of being added twice.
      const text = String(msg.text || "").trim();
      let idx = this.indexByKey.get(msg.key);
      if (idx === undefined) {
        if (!text && msg.type === "partial") return;
        idx = this.results.length;
        this.indexByKey.set(msg.key, idx);
      }
      this.results[idx] = { 0: { transcript: text, confidence: 1 }, length: 1, isFinal: msg.type === "final" };
      this.onresult?.({ resultIndex: idx, results: this.results });
      return;
    }
    if (msg.type === "error") {
      this.onerror?.({ error: msg.code === "no_api_key" ? "service-not-allowed" : "network", message: msg.message });
    }
  }
}

// ── Network state helpers for the page ──────────────────────────────────────
/** True while the connection is down: hold silence check-ins and idle prompts. */
export function sttNetworkDown(): boolean {
  const h = getSttNetworkHealth();
  return h.conn === "lost" || h.conn === "reconnecting" || h.conn === "offline-queue-full";
}
/** True after 5 s without a connection: the interview timer pauses. */
export function sttNetworkPaused(): boolean {
  return sttNetworkDown() && getSttNetworkHealth().disconnectedMs > 5000;
}

// ── Input quality note sent with each answer (was speech/evidence.ts) ──
// TEST MOCK INTERVIEW ONLY (copied 2026-11-26 from services/answerEvidence.ts). The real interview keeps using services/answerEvidence.ts.
/**
 * Mock interview: a small note about HOW each answer was captured, sent with the answer and stored as
 * evidence for the post-interview evaluation (so a poor transcript is not judged as poor knowledge).
 * It only reads values the page already has; it does not change listening, sending or timing.
 */

export type InputQuality = {
  mode: "voice" | "typed";
  reconnects: number;
  noisy: boolean;
  stt_failure: boolean;
  connection_lost: boolean;
};

let sttFailureSinceLastAnswer = false;
let reconnectsAtLastAnswer = 0;

/** Part of the current answer could not be transcribed (the learner was asked to repeat it). */
export function noteSttFailure() {
  sttFailureSinceLastAnswer = true;
}

/** TEST: the interview said the last reply was background speech (Alex asked to pause it): show the warning. */
export function noteBackgroundSpeech() {
  try {
    link.otherVoiceAt = Date.now();
  } catch {
    /* ignore */
  }
}

/** TEST: what the own-voice check did in this answer (dropped / flagged lines), sent with the answer. */
export function collectVoiceChecks(): any[] {
  try {
    return link.takeVoiceLog();
  } catch {
    return [];
  }
}

/** Called once when an answer is sent. */
export function collectInputQuality(spoken: boolean): InputQuality {
  let reconnects = 0;
  let noisy = false;
  let connectionLost = false;
  try {
    const h = getSttNetworkHealth() as any;
    const total = Number(h?.reconnects) || 0;
    reconnects = Math.max(0, total - reconnectsAtLastAnswer);
    reconnectsAtLastAnswer = total;
    noisy = !!(h?.noise?.backgroundNoise || (h?.noise?.ignoredSounds20s ?? 0) >= 3);
    connectionLost = h?.conn === "lost" || h?.conn === "reconnecting" || h?.conn === "offline-queue-full";
  } catch {
    /* evidence only: never affects the answer */
  }
  const quality: InputQuality = {
    mode: spoken ? "voice" : "typed",
    reconnects,
    noisy,
    stt_failure: sttFailureSinceLastAnswer,
    connection_lost: connectionLost,
  };
  sttFailureSinceLastAnswer = false;
  return quality;
}

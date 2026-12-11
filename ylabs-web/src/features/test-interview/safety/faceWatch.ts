// TEST MOCK INTERVIEW: face and camera watcher (Technical Safety doc, section 7).
// Google's MediaPipe face detector runs on the learner's device (WebAssembly, CPU); no image leaves the
// browser. It is loaded from the jsDelivr CDN at a pinned version so no build dependency is added.
// If the detector can't load, face checks are skipped (camera checks still work) and this is logged.
import { useEffect, useState } from "react";
import { SAFETY } from "@/features/test-interview/safety";
import { logSafety } from "@/features/test-interview/safety";

const VISION_VERSION = "1.2.3";
const VISION_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";

export type CameraState = "unknown" | "ok" | "off" | "blocked";
export type FaceState = {
  camera: CameraState;
  /** "unknown" until the detector is ready or while the camera isn't running. */
  face: "unknown" | "visible" | "missing";
  faces: number;
  /** When the face was last seen missing continuously (ms epoch), else null. */
  missingSince: number | null;
  detector: "idle" | "loading" | "ready" | "unavailable";
};

let state: FaceState = { camera: "unknown", face: "unknown", faces: 0, missingSince: null, detector: "idle" };
const subs = new Set<(s: FaceState) => void>();
function publish(patch: Partial<FaceState>) {
  const next = { ...state, ...patch };
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  subs.forEach((fn) => fn(state));
}
export function getFaceState(): FaceState {
  return state;
}
export function useFaceState(): FaceState {
  const [s, set] = useState(state);
  useEffect(() => {
    subs.add(set);
    set(state);
    return () => {
      subs.delete(set);
    };
  }, []);
  return s;
}

/** Called by the page when the camera is turned on/off, blocked or fails. */
export function setCameraState(camera: CameraState, reason?: string) {
  if (camera === state.camera) return;
  logSafety("camera_state", { camera, ...(reason ? { reason } : {}) });
  publish({ camera, ...(camera === "ok" ? {} : { face: "unknown", faces: 0, missingSince: null }) });
}

let detectorPromise: Promise<any> | null = null;
function loadDetector(): Promise<any> {
  if (detectorPromise) return detectorPromise;
  publish({ detector: "loading" });
  let timedOut = false;
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => {
      timedOut = true;
      reject(new Error("face detector took longer than 10 s to load"));
    }, 10000)
  );
  detectorPromise = Promise.race([timeout, (async () => {
    const vision: any = await import(/* @vite-ignore */ `${VISION_BASE}/vision_bundle.mjs`);
    const fileset = await vision.FilesetResolver.forVisionTasks(`${VISION_BASE}/wasm`);
    const detector = await vision.FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
      runningMode: "VIDEO",
      minDetectionConfidence: 0.5,
    });
    if (timedOut) throw new Error("face detector loaded after the 10 s limit: ignored"); // stays "unavailable"
    publish({ detector: "ready" });
    logSafety("face_detector_ready", { version: VISION_VERSION });
    return detector;
  })()]).catch((err) => {
    publish({ detector: "unavailable" });
    logSafety("face_detector_unavailable", { error: String(err?.message || err).slice(0, 160) });
    detectorPromise = null;
    throw err;
  });
  return detectorPromise;
}

/** Start load early (lobby), so it is ready when the interview starts. */
export function preloadFaceDetector() {
  loadDetector().catch(() => {});
}

/**
 * Watch the given video element: counts faces every SAFETY.faceCheckEveryMs while the camera is "ok".
 * Returns a stop function.
 */
export function startFaceWatch(getVideo: () => HTMLVideoElement | null): () => void {
  let stopped = false;
  let detector: any = null;
  let lastTs = 0;
  let loggedMissing = false;
  let lastFaces = -1;
  loadDetector()
    .then((d) => {
      detector = d;
    })
    .catch(() => {});
  const timer = setInterval(() => {
    if (stopped || !detector || state.camera !== "ok") return;
    const v = getVideo();
    if (!v || v.readyState < 2 || !v.videoWidth) return;
    let faces = 0;
    try {
      const ts = Math.max(performance.now(), lastTs + 1);
      lastTs = ts;
      faces = detector.detectForVideo(v, ts)?.detections?.length || 0;
    } catch {
      return;
    }
    const now = Date.now();
    if (faces > 0) {
      if (state.missingSince && loggedMissing) logSafety("face_back", { missingMs: now - state.missingSince });
      loggedMissing = false;
      if (faces > 1 && lastFaces <= 1) logSafety("multiple_faces", { faces });
      lastFaces = faces;
      publish({ face: "visible", faces, missingSince: null });
    } else {
      const since = state.missingSince ?? now;
      if (!loggedMissing && now - since >= SAFETY.faceMissingMs) {
        loggedMissing = true;
        logSafety("face_missing", { forMs: now - since });
      }
      lastFaces = 0;
      publish({ face: "missing", faces: 0, missingSince: since });
    }
  }, SAFETY.faceCheckEveryMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/** The face/camera problem that should pause the interview right now, if any. */
export function facePause(s: FaceState = state): "camera" | "face" | null {
  if (s.camera === "off" || s.camera === "blocked") return "camera";
  if (s.camera === "ok" && s.face === "missing" && s.missingSince && Date.now() - s.missingSince >= SAFETY.faceMissingMs)
    return "face";
  return null;
}

// ── Lip check: was the learner's mouth moving while speech was heard? ─────────────────────────────────────
// TEST MOCK INTERVIEW: MediaPipe's face landmarker (same pinned package, on the device) gives a "jawOpen"
// value (0 closed .. 1 wide open) about 8 times a second. Talking makes it move; someone else talking in the
// room does not. Samples are kept for 3 minutes; lipActivity() reads the time span of one speech segment.
const LANDMARK_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const LIP_EVERY_MS = 125;
const LIP_KEEP_MS = 180_000;
/** Mouth movement (spread of jawOpen, 90th minus 10th percentile) that counts as talking. */
export const LIP_MOVING_SPREAD = 0.05;
type LipSample = { t: number; v: number }; // v = jawOpen, or -1 when no face was found
const lipSamples: LipSample[] = [];
let landmarkerPromise: Promise<any> | null = null;
let lipState: "idle" | "loading" | "ready" | "unavailable" = "idle";

function loadLandmarker(): Promise<any> {
  if (landmarkerPromise) return landmarkerPromise;
  lipState = "loading";
  landmarkerPromise = (async () => {
    const vision: any = await import(/* @vite-ignore */ `${VISION_BASE}/vision_bundle.mjs`);
    const fileset = await vision.FilesetResolver.forVisionTasks(`${VISION_BASE}/wasm`);
    const lm = await vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: LANDMARK_MODEL_URL, delegate: "CPU" },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: true,
    });
    lipState = "ready";
    logSafety("lip_check_ready", { version: VISION_VERSION });
    return lm;
  })().catch((err) => {
    lipState = "unavailable";
    logSafety("lip_check_unavailable", { error: String(err?.message || err).slice(0, 160) });
    landmarkerPromise = null;
    throw err;
  });
  return landmarkerPromise;
}

export function lipCheckState() {
  return lipState;
}

/** Samples the mouth while the camera is on. Returns a stop function. */
export function startLipWatch(getVideo: () => HTMLVideoElement | null): () => void {
  let stopped = false;
  let lm: any = null;
  let lastTs = 0;
  loadLandmarker()
    .then((x) => {
      lm = x;
    })
    .catch(() => {});
  const timer = setInterval(() => {
    if (stopped || !lm || state.camera !== "ok") return;
    const v = getVideo();
    if (!v || v.readyState < 2 || !v.videoWidth) return;
    let jaw = -1;
    try {
      const ts = Math.max(performance.now(), lastTs + 1);
      lastTs = ts;
      const res = lm.detectForVideo(v, ts);
      const cats: any[] = res?.faceBlendshapes?.[0]?.categories || [];
      const c = cats.find((x) => x.categoryName === "jawOpen");
      if (c) jaw = Number(c.score) || 0;
    } catch {
      return;
    }
    const now = Date.now();
    lipSamples.push({ t: now, v: jaw });
    while (lipSamples.length && now - lipSamples[0].t > LIP_KEEP_MS) lipSamples.shift();
  }, LIP_EVERY_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

export type LipActivity = { state: "moving" | "still" | "unknown"; spread: number; faceSeen: number; samples: number };

/** Mouth movement between t0 and t1 (ms epoch, a speech segment's time span). */
export function lipActivity(t0: number, t1: number): LipActivity {
  const inSpan = lipSamples.filter((s) => s.t >= t0 - 200 && s.t <= t1 + 200);
  const seen = inSpan.filter((s) => s.v >= 0).map((s) => s.v);
  const faceSeen = inSpan.length ? seen.length / inSpan.length : 0;
  if (lipState !== "ready" || state.camera !== "ok" || inSpan.length < 5 || faceSeen < 0.6 || seen.length < 4)
    return { state: "unknown", spread: 0, faceSeen, samples: inSpan.length };
  const sorted = [...seen].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
  const spread = q(0.9) - q(0.1);
  return { state: spread >= LIP_MOVING_SPREAD ? "moving" : "still", spread: Math.round(spread * 1000) / 1000, faceSeen, samples: inSpan.length };
}

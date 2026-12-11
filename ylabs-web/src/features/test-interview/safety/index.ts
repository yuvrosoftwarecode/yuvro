// TEST MOCK INTERVIEW ONLY: Technical Safety settings, event log and fast-lane rules.

// TEST MOCK INTERVIEW: every Technical Safety number in one place (Technical Safety doc, section 10).
// Each value can be overridden with a VITE_TI_* variable in ylabs-web/.env.local, so the team can tune
// them from the logs without code changes.
const env = import.meta.env as Record<string, string | undefined>;
const num = (v: string | undefined, d: number) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? x : d;
};

export const SAFETY = {
  /** Fast lane: wait after a short request before acting (instead of the 3 s answer pause). */
  fastLaneWaitMs: num(env.VITE_TI_FAST_LANE_WAIT_MS, 1000),
  /** Fast lane: a whole utterance of at most this many words can be a request. */
  fastLaneMaxWords: num(env.VITE_TI_FAST_LANE_MAX_WORDS, 6),
  /** Interrupting Alex: continuous voice needed before Alex lowers his voice. */
  interruptMinVoiceMs: num(env.VITE_TI_INTERRUPT_MIN_VOICE_MS, 500),
  /** Interrupting Alex: real words (not Alex's own, not "hmm/okay") needed before he stops. */
  interruptMinWords: num(env.VITE_TI_INTERRUPT_MIN_WORDS, 2),
  /** Alex's volume while a possible interruption is being confirmed (0-1). */
  interruptDuckVolume: num(env.VITE_TI_INTERRUPT_DUCK_VOLUME, 0.35),
  /** Background-only sound (no new words) before Alex asks "Shall I go to the next question?". */
  backgroundSafetyNetMs: num(env.VITE_TI_BACKGROUND_SAFETY_NET_MS, 10000),
  /** Background noise must last this long before Alex mentions it. */
  noiseWarnAfterMs: num(env.VITE_TI_NOISE_WARN_AFTER_MS, 8000),
  /** Noise still there this long after the first warning: Alex offers a minute (timer pauses). */
  noiseTakeMinuteAfterMs: num(env.VITE_TI_NOISE_TAKE_MINUTE_AFTER_MS, 30000),
  /** Face not visible this long before Alex says so. */
  faceMissingMs: num(env.VITE_TI_FACE_MISSING_MS, 5000),
  /** Face detection runs this often. */
  faceCheckEveryMs: num(env.VITE_TI_FACE_CHECK_EVERY_MS, 500),
  /** The same kind of local line (camera, face, noise) is never repeated sooner than this. */
  localLineCooldownMs: num(env.VITE_TI_LOCAL_LINE_COOLDOWN_MS, 45000),
  /** Speaking while Alex thinks: longest wait for the learner's words to finish before Alex goes on.
   *  It ends as soon as the words are transcribed (usually under 1.5 s); this is only the cap. */
  lateWordsHoldMs: num(env.VITE_TI_LATE_WORDS_HOLD_MS, 2500),
  /** Rejoin window after a drop, refresh or browser crash. */
  rejoinWindowMs: num(env.VITE_TI_REJOIN_WINDOW_MS, 10 * 60 * 1000),
  /** How often the page tells the server it is still there (for rejoin). */
  heartbeatMs: num(env.VITE_TI_HEARTBEAT_MS, 15000),
} as const;

// TEST MOCK INTERVIEW: Technical Safety event log. Every interruption, fast-lane request, face/camera
// change, noise warning, reconnection decision and rejoin is recorded here, sent to the server with the
// next answer (stored in the interview's state as safety_log) and kept in window.vitarkaSafety.history().
export type SafetyEvent = { t: number; type: string; detail?: Record<string, unknown> };

const outbox: SafetyEvent[] = [];
const history: SafetyEvent[] = [];
const debug = () => {
  try {
    return localStorage.getItem("vitarkaDebug") === "1";
  } catch {
    return false;
  }
};

export function logSafety(type: string, detail?: Record<string, unknown>) {
  const e: SafetyEvent = { t: Date.now(), type, ...(detail ? { detail } : {}) };
  outbox.push(e);
  history.push(e);
  if (outbox.length > 200) outbox.shift();
  if (history.length > 500) history.shift();
  if (debug()) console.info("[Vitarka safety]", type, detail ?? "");
}

/** Events not yet sent to the server (emptied by this call). */
export function takeSafetyEvents(): SafetyEvent[] {
  return outbox.splice(0, outbox.length);
}

/** Put events back if sending them failed. */
export function returnSafetyEvents(events: SafetyEvent[]) {
  outbox.unshift(...events);
}

if (typeof window !== "undefined") {
  (window as any).vitarkaSafety = { history: () => history.slice() };
}

// TEST MOCK INTERVIEW: fast lane for short requests (Technical Safety doc, section 3).
// The live transcript is checked while the learner speaks. A short utterance that is clearly one of these
// requests is acted on after about 1 s of quiet instead of the normal 3 s answer pause.

export type FastLaneKind = "repeat" | "hint" | "rephrase" | "skip" | "done";
export type FastLaneMatch = { kind: FastLaneKind; words: number };

const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const REQUESTS: Array<[FastLaneKind, RegExp]> = [
  ["repeat", /^(sorry |please |can you |could you |would you |pardon )*(repeat( that| it| the question| please)*|say (that|it) again|pardon|come again|once more|one more time|(i )?(didn'?t|did not|couldn'?t) (hear|catch) (that|it|you|the question))( please)?$/],
  ["hint", /^(can i |could i |may i )?(get |have )?(a |any |some )?(hint|clue)s?( please)?$|^give me (a |some )?(hint|clue)s?( please)?$/],
  ["rephrase", /^(can you |could you |please )*(rephrase( that| it| the question)?|say it (in )?(simpler|other|different) (words|way)|(i )?(didn'?t|don'?t|do not|did not) (understand|get) (the |that |this )?(question|it|that)?)( please)?$/],
  ["skip", /^(can we |let'?s |please |i want to |i'?d like to )*(skip( this| it| this one| the question)?|next question|pass)( please)?$/],
];

// "Done / that's it / move on / next" AFTER an answer: submits the answer straight away.
const DONE_TAIL = /(?:^|\s)(that'?s it|that'?s all|i'?m done|i am done|i'?m finished|done|move on|let'?s move on|next)$/;

const POLITE = new Set(["sorry", "please", "could", "can", "would", "you", "kindly", "sir", "madam", "alex", "just"]);

export function classifyFastLane(text: string): FastLaneMatch | null {
  const t = norm(text);
  if (!t) return null;
  const words = t.split(" ").length;
  // Politeness words don't make a request longer ("sorry, could you repeat the question please").
  const counted = t.split(" ").filter((w) => !POLITE.has(w)).length;
  if (counted <= SAFETY.fastLaneMaxWords) {
    for (const [kind, re] of REQUESTS) if (re.test(t)) return { kind, words };
  }
  const tail = t.match(DONE_TAIL);
  if (tail) {
    const tailWords = tail[1].split(" ").length;
    // Only after real answer content: "next" alone is a skip request, not "done".
    if (words - tailWords >= 2) return { kind: "done", words };
  }
  return null;
}

// Listening sounds that never interrupt Alex ("hmm", "okay", "yeah", "right").
const LISTENING = /^(h+m+|m+|uh+|um+|ah+|oh+|ok(ay)?|yeah|yes|yep|ya|right|sure|got it|i see|alright|all right|fine|cool|nice)( (h+m+|ok(ay)?|yeah|right|sure))*$/;
export function isListeningSound(text: string): boolean {
  return LISTENING.test(norm(text));
}

/** Real words in a transcript, ignoring fillers. */
export function realWords(text: string): string[] {
  return norm(text)
    .split(" ")
    .filter((w) => w && !/^(h+m+|m+|uh+|um+|ah+|er+|eh+)$/.test(w));
}

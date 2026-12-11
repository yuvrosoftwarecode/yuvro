// TEST MOCK INTERVIEW (2026-11-26): copy of mock-interview.$slug.tsx. Uses /api/test-mock-interviews/ (backend test_ai_interview).
// Changes are tried here first and copied to the real page only after confirmation.
import { type Report } from "@/components/InterviewReport";
import {
  readInterviewReport,
} from "@/services/testMockInterviewService";
import { Button } from "@/components/ui/button";
import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  ArrowLeft,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Clock,
  PhoneOff,
  MessageSquare,
  Code2,
  RotateCcw,
  CheckCircle2,
  Sparkles,
  Play,
  X,
} from "lucide-react";
import CodeMirror from "@uiw/react-codemirror";
import { vscodeDark } from "@uiw/codemirror-theme-vscode";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { sql } from "@codemirror/lang-sql";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import YuvroLogo from "@/assets/YuvroLogo.png";
import { type Category, type Interview } from "@/lib/mockInterviews";
import {
  fetchMockInterviewBySlugOrId,
  startBackendInterview,
  submitBackendAnswer,
  generateBackendReport,
  fetchMockInterviewQuota,
  type CandidateMockInterviewQuota,
  polishDictation,
  sendCodingEvent,
  type CodingEventPayload,
  fetchResumeState,
  sendHeartbeat,
  fetchQuestionBank,
  fetchLatestReportSession,
  type ResumeState,
} from "@/services/testMockInterviewService";
// Mock interview: speech-to-text via OpenAI gpt-live-transcribe through the Yuvro backend
// Alex's voice: Sarvam AI text-to-speech (browser voice as fallback)
import { speakWithSarvam, spokenWordCount, type SarvamSpeech } from "@/features/test-interview/speech/tts";

/** TEST: Alex's line, shown in step with his voice (words appear as he says them, not before). A new line waits
 * briefly for its voice to start; with no voice for it (browser voice, page notes) the whole line shows. */
function SpokenText({ text }: { text: string }) {
  const [, setTick] = useState(0);
  const changedAtRef = useRef({ text: "", at: 0 });
  if (changedAtRef.current.text !== text) changedAtRef.current = { text, at: Date.now() };
  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % 1000000), 120);
    return () => clearInterval(id);
  }, []);
  if (!text) return null;
  const n = spokenWordCount(text);
  if (n === null) {
    // Voice not registered (yet): hold the line for a moment so it doesn't flash up before the voice starts.
    return Date.now() - changedAtRef.current.at < 700 ? null : <>{text}</>;
  }
  return <>{text.replace(/\s+/g, " ").trim().split(" ").slice(0, n).join(" ")}</>;
}
import { deliverAnswer, newAnswerId } from "@/services/testMockInterviewService";
import { answerWait, noteAnswerWait, lastAnswerWait } from "@/services/testAnswerWait";
import {
  RealtimeSttRecognition,
  closeRealtimeStt,
  getRealtimeSttState,
  resetRealtimeSttAnswer,
  setRealtimeSttContext,
  setRealtimeSttMuted,
  useRealtimeSttStatus,
  sttNetworkDown,
  sttNetworkPaused,
  collectInputQuality,
  collectVoiceChecks,
  noteBackgroundSpeech,
  noteSttFailure,
} from "@/features/test-interview/speech"; // TEST: test-only copy of the speech layer
import { cleanSpokenAnswer } from "@/services/transcriptCleaner";
// TEST: Technical Safety features (settings, event log, fast lane, face/camera, pre-interview check)
import {
  SAFETY,
  logSafety,
  takeSafetyEvents,
  returnSafetyEvents,
  classifyFastLane,
  isListeningSound,
  realWords,
  type FastLaneKind,
} from "@/features/test-interview/safety";
import { setCameraState, startFaceWatch, startLipWatch, facePause, getFaceState } from "@/features/test-interview/safety/faceWatch";
import { DeviceCheck } from "@/features/test-interview/safety/DeviceCheck";
import { TopicReport } from "@/features/test-interview/report/TopicReport";

// TEST: Alex's fixed Technical Safety lines (spoken between answers only, never over the learner).
const SAFETY_LINES = {
  camera: "I can't access your camera. Please check that it's on and allowed in your browser.",
  face: "I can't see your face right now. Please move into view or check your camera.",
  multipleFaces: "I can see more than one person on camera. Please make sure you're alone for the interview.",
  noise: "I can hear a TV or other voices in the background. Could you turn it down or move somewhere quieter?",
  noiseMinute: "It sounds noisy there. Do you want to take a minute?",
  safetyNet: "Shall I go to the next question?",
  hint: "I can't give hints in this practice, but I can say the question in simpler words if that helps.",
  takeYourTime: "Okay, take your time.",
  continue: "Alright, let's continue.",
};
// Listen while Alex thinks (late words join the answer) and while he speaks (interruptions).
const LISTEN_DURING_ALEX =
  String((import.meta.env as Record<string, string | undefined>).VITE_TI_LISTEN_DURING_ALEX ?? "true").toLowerCase() !== "false";
import { BuyMockInterviewsModal } from "@/components/interview/BuyMockInterviewsModal";
import { codeExecutorService } from "@/services/codeExecutorService";
import { ExecutionOutputView } from "@/components/ExecutionOutputView";

/** Mock interview: true while the learner is speaking or a committed segment is still being transcribed. */
function sttBusy(): boolean {
  const s = getRealtimeSttState();
  // While the connection is down the learner may well be answering: hold silence/idle check-ins.
  return s.speaking || s.pending > 0 || sttNetworkDown();
}

// TEST: review panel for the generated and checked questions of one interview (answer keys included,
// shown by the server only after the interview has ended).
/** TEST: "View report": finds the latest finished attempt with scored topics, then shows its report. */
function SavedReport(p: { interviewId: string; sessionId?: string; interviewName: string; onPractiseAgain: () => void; onBack: () => void }) {
  const [sid, setSid] = useState<string | null | undefined>(p.sessionId);
  useEffect(() => {
    if (p.sessionId) return;
    let alive = true;
    fetchLatestReportSession(p.interviewId)
      .then((s) => alive && setSid(s))
      .catch(() => alive && setSid(null));
    return () => {
      alive = false;
    };
  }, [p.interviewId, p.sessionId]);
  const none = (
    <div className="mx-auto max-w-xl px-6 py-16 text-center">
      <h1 className="text-xl font-medium">No report yet</h1>
      <p className="mt-3 text-sm text-muted-foreground">Finish an interview with technical topics to see your report here.</p>
      <Button className="mt-6" onClick={p.onPractiseAgain}>Start interview</Button>
    </div>
  );
  if (sid === undefined) return <div className="px-6 py-16 text-center text-sm text-muted-foreground">Loading your report…</div>;
  if (!sid) return none;
  return (
    <TopicReport
      interviewId={p.interviewId}
      sessionId={sid}
      interviewName={p.interviewName}
      log={[]}
      onPractiseAgain={p.onPractiseAgain}
      onBack={p.onBack}
      fallback={none}
    />
  );
}

function GeneratedQuestions({ interviewId, sessionId }: { interviewId: string; sessionId: string }) {
  const [data, setData] = useState<any | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (triesLeft: number) =>
      fetchQuestionBank(interviewId, sessionId)
        .then((d) => {
          if (!alive) return;
          setData(d);
          // The end may still be saving when this screen opens: ask again a few times.
          if (triesLeft > 0 && d?.bank?.topics_hidden) timer = setTimeout(() => load(triesLeft - 1), 3000);
        })
        .catch(() => alive && setError("Could not load the generated questions."));
    load(5);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [interviewId, sessionId]);
  if (error) return <p className="mt-8 text-sm text-muted-foreground">{error}</p>;
  if (!data) return <p className="mt-8 text-sm text-muted-foreground">Loading generated questions…</p>;
  const bank = data.bank || {};
  if (!bank.status) return null; // this interview has no blueprint
  const asked: Record<string, any> = {};
  (data.asked || []).forEach((a: any) => (asked[a.name] = a));
  const order: string[] = bank.order || Object.keys(bank.topics || {});
  if (bank.topics_hidden)
    return <p className="mt-8 text-sm text-muted-foreground">Generated questions are shown once the interview has ended.</p>;
  const qText = (q: any) =>
    q ? (
      <div className="mt-2 rounded-md border bg-background px-3 py-2">
        <div className="text-xs font-semibold text-muted-foreground">
          {q.id} · {q.kind} {q.target ? `· ${q.target}` : ""}
        </div>
        <div className="mt-0.5">{q.text}</div>
        {(q.key?.must_have || []).concat(q.key?.depth || []).length ? (
          <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
            {(q.key?.must_have || []).concat(q.key?.depth || []).map((k: any, i: number) => (
              <li key={i}>
                <b>{k.criterion}</b> {k.point}
                {k.alternatives?.length ? ` (also: ${k.alternatives.join("; ")})` : ""} · <i>{k.concept}</i>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    ) : null;
  return (
    <div className="mt-10">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Generated questions (test review)</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Level <b>{bank.level}</b> · {bank.stack?.language}, {bank.stack?.framework} · status {bank.status}
        {bank.seconds ? ` in ${bank.seconds} s` : ""} · approved {bank.summary?.approved ?? "?"} of {bank.summary?.topics ?? order.length}
        {bank.summary?.calls ? ` · ${bank.summary.calls} AI calls` : ""}
        {data.end_reason ? ` · ended: ${data.end_reason}` : ""}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Models: generator {bank.models?.generator}, checker part 1 {bank.models?.checker_part1}, checker part 2 {bank.models?.checker_part2} · question format {bank.code || "old (restart the voice service)"}
        {bank.history?.interviews ? ` · retake: ${bank.history.interviews} earlier interview(s) taken into account` : " · first attempt"}
      </p>
      <div className="mt-3 flex flex-col gap-3">
        {order.map((name) => {
          const t = (bank.topics || {})[name] || {};
          const set = t.set || {};
          const a = asked[name];
          return (
            <details key={name} className="rounded-lg border px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium">
                {name} <span className="text-xs text-muted-foreground">({t.type || "?"})</span> ·{" "}
                <span className={t.approved ? "text-emerald-600" : "text-amber-600"}>
                  {t.error ? "failed" : t.approved ? "approved" : t.usable ? "not approved (used anyway)" : "not ready"}
                </span>
                <span className="text-xs text-muted-foreground">
                  {" "}
                  · attempts {t.attempts ?? 0} · {a ? a.status : "—"}
                  {t.ms ? ` · ${Math.round(t.ms / 1000)} s` : ""}
                </span>
              </summary>
              {t.error ? <p className="mt-2 text-xs text-red-600">{t.error}</p> : null}
              {t.criteria ? (
                <ul className="mt-2 list-disc pl-5 text-xs">
                  {["c1", "c2", "c3", "c4"].map((k) => (
                    <li key={k}>
                      <b>{k.toUpperCase()}</b> {t.criteria[k]}
                    </li>
                  ))}
                </ul>
              ) : null}
              {t.inputs?.domain ? <p className="mt-1 text-xs text-muted-foreground">Domain: {t.inputs.domain}</p> : null}
              {t.points?.length ? <p className="mt-1 text-xs text-muted-foreground">Abilities picked from the pool: {t.points.join(", ")}</p> : null}
              {qText(set.core)}
              {qText(Array.isArray(set.easier) ? null : set.easier)}
              {(set.follow_ups || []).map((q: any, i: number) => <div key={`f${i}`}>{qText(q)}</div>)}
              {qText(set.stretch)}
              {(set.questions || []).map((q: any, i: number) => <div key={`q${i}`}>{qText(q)}</div>)}
              {(Array.isArray(set.easier) ? set.easier : []).map((q: any, i: number) => <div key={`e${i}`}>{qText(q)}</div>)}
              {t.check ? (
                <div className="mt-2 text-xs text-muted-foreground">
                  Checker part 1: {t.check.part1?.pass ? "pass" : "fail"}
                  {t.check.part1?.dropped_follow_ups?.length ? ` (weak follow-ups removed from the pool: ${t.check.part1.dropped_follow_ups.join(", ")})` : ""}
                  {(t.check.part1?.failed || []).map((f: any, i: number) => (
                    <div key={i}>
                      · check {f.check} ({f.where}): {f.why}
                    </div>
                  ))}
                  <div>
                    Checker part 2: {t.check.part2?.pass ? "pass" : "fail"}
                    {(t.check.part2?.results || []).map((r: any, i: number) => (
                      <span key={i}>
                        {" "}
                        · {r.id}: strong {r.strong_pct}% / weak {r.weak_pct}%{r.issue ? ` (${r.issue})` : ""}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
              {a?.asked?.length ? (
                <p className="mt-2 text-xs">
                  Asked: {a.asked.map((x: any) => `${x.qid}${x.target ? ` [${x.target}]` : ""} (${(x.outcomes || []).join(", ")})`).join(" → ")}
                  {a.asked.filter((x: any) => x.marks && Object.keys(x.marks).length).map((x: any, i: number) => (
                    <span key={i} className="block text-muted-foreground">
                      · marks after {x.qid}: {Object.entries(x.marks).map(([c, m]) => `${c} ${m}`).join(", ")}
                      {x.misconception ? ` · said: "${x.misconception}"` : ""}
                    </span>
                  ))}
                </p>
              ) : null}
            </details>
          );
        })}
      </div>
    </div>
  );
}

const REPEAT_LEADS = ["Sure.", "Of course.", "Sure, here it is again.", "No problem."];
const NOT_A_QUESTION_LINE = /repeat the question|take your time|welcome back|give me a moment|say ready when|almost ready|are you still there|whenever you're ready/i;

/** The question part of an interviewer line: from the last sentence before its final question onwards. */
function questionOnly(text: string): string {
  const parts = (text || "").match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((p) => p.trim()).filter(Boolean) || [];
  let last = -1;
  for (let i = parts.length - 1; i >= 0; i--) if (parts[i].endsWith("?")) { last = i; break; }
  if (last < 0) return text;
  let first = last;
  while (first > 0 && parts[first - 1].endsWith("?")) first--; // two linked questions stay together
  // A setup sentence right before the question ("Imagine a page that ...") is part of it; greetings are not.
  if (first > 0 && !/^(thanks|thank you|okay|ok|got it|alright|great|sure|no problem|let's|let us|now|i see)\b/i.test(parts[first - 1]) && parts[first - 1].split(/\s+/).length >= 6) first--;
  return parts.slice(first, last + 1).join(" ");
}

/** Mock interview: transcription keywords = interview skills + technical words in Alex's question. */
function buildSttKeywords(iv: Interview, question: string): string[] {
  const out: string[] = [];
  const add = (w?: string) => {
    const t = (w || "").replace(/[<>\r\n]/g, " ").replace(/\s+/g, " ").trim();
    if (t && t.length <= 50 && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  [...(iv.requiredSkills || []), ...(iv.optionalSkills || [])].forEach(add);
  // e.g. PostgreSQL, MongoDB, useEffect, $match, JSONB, SQL
  (question.match(/\$[a-zA-Z]+|\b[A-Za-z]*[a-z][A-Z][A-Za-z0-9]*\b|\b[A-Z]{2,}[A-Za-z0-9]*\b/g) || []).forEach(add);
  return out.slice(0, 30);
}

const LANGS = {
  javascript: {
    label: "JavaScript",
    ext: "js",
    ext_fn: () => javascript({ typescript: true }),
    starter: "function solve(input) {\n  // write your solution\n}\n",
  },
  python: {
    label: "Python",
    ext: "py",
    ext_fn: () => python(),
    starter: "def solve(data):\n    # write your solution\n    pass\n",
  },
  java: {
    label: "Java",
    ext: "java",
    ext_fn: () => java(),
    starter: "public class Solution {\n  // write your solution\n}\n",
  },
  cpp: {
    label: "C++",
    ext: "cpp",
    ext_fn: () => cpp(),
    starter: "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    return 0;\n}\n",
  },
  sql: {
    label: "SQL",
    ext: "sql",
    ext_fn: () => sql(),
    starter: "SELECT *\nFROM users;\n",
  },
};

let lockedVoice: SpeechSynthesisVoice | null = null;

function resolveConsistentVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  if (lockedVoice) return lockedVoice;

  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const choice =
    voices.find(
      (v) =>
        v.lang.startsWith("en") &&
        (v.name.includes("Google US English") ||
          v.name.includes("Google") ||
          v.name.includes("Natural") ||
          v.name.includes("Samantha") ||
          v.name.includes("Victoria") ||
          v.name.includes("Karen"))
    ) ||
    voices.find(
      (v) =>
        v.lang.startsWith("en") &&
        !v.name.includes("Fred") &&
        !v.name.includes("Zarvox") &&
        !v.name.includes("Bells")
    ) ||
    voices.find((v) => v.lang.startsWith("en")) ||
    voices[0];

  if (choice) {
    lockedVoice = choice;
  }
  return lockedVoice;
}

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  try {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => {
      resolveConsistentVoice();
    };
  } catch {}
}

export function isCodingQuestion(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();

  const explicitPhrases = [
    "write code",
    "write a code",
    "write some code",
    "write the code",
    "write out the code",
    "write a function",
    "write the function",
    "write a program",
    "write a script",
    "write an algorithm",
    "write a query",
    "write an sql query",
    "write a sql query",
    "write a class",
    "write a method",
    "write a solution",
    "write your solution",
    "write the solution",
    "code editor",
    "in the editor",
    "open the editor",
    "open the code editor",
    "in the code editor",
    "using the code editor",
    "code a function",
    "code an algorithm",
    "code a solution",
    "code this up",
    "code this out",
    "code this in",
    "code it in",
    "code it up",
    "code this solution",
    "implement a function",
    "implement the function",
    "implement a method",
    "implement a class",
    "implement an algorithm",
    "implement a solution",
    "implement binary search",
    "implement quicksort",
    "implement mergesort",
    "implement a linked list",
    "implement a stack",
    "implement a queue",
    "implement a hash map",
    "implement a tree",
    "implement a graph",
    "implement debounce",
    "implement throttle",
    "implement an lru",
    "implement a decorator",
    "implement a generator",
    "solve this in code",
    "solve this using code",
    "solve this in the editor",
    "show me in code",
    "provide the code",
    "share the code",
    "show me how you'd write",
    "show me how you would write",
    "how you'd write",
    "how you would write",
    "write a simple one",
    "write a simple function",
    "returns their sum",
    "takes two numbers",
  ];

  if (explicitPhrases.some((phrase) => lower.includes(phrase))) {
    return true;
  }

  const patterns = [
    /\b(write|create|develop|draft)\s+(a|an|the|me\s+a)?\s*[\w\s-]{0,25}?\s*(function|script|program|algorithm|method|query|decorator|generator|class|subroutine)\b/i,
    /\bimplement\s+(a|an|the)?\s*[\w\s-]{0,30}?\s*(in code|using code|in python|in javascript|in java|in c\+\+|in sql)\b/i,
    /\b(can|could|would)\s+you\s+(write|code|implement)\s+(a|an|the|this)?\s*[\w\s-]{0,25}?\s*(function|solution|algorithm|class|script|program|code)\b/i,
    /\b(code|program)\s+(a|an|the)\s+[\w\s-]{0,25}?\s*(solution|function|algorithm|class|method)\b/i,
  ];

  return patterns.some((rx) => rx.test(lower));
}

const SPEECH_FILLERS = new Set(["uh", "um", "umm", "uhh", "hmm", "hm", "ah", "oh", "er", "erm", "mm", "mhm"]);

/** True when the text is only filler sounds / noise ("um", "hmm"). */
export function isFillerOnly(text: string): boolean {
  const words = (text || "").toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter(Boolean);
  return words.length === 0 || words.every((w) => SPEECH_FILLERS.has(w));
}

export function normalizeSpeech(text: string): string {
  return (text || "").toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * True when recognised text is (mostly) Alex's own words picked up by the microphone,
 * even if slightly misheard: 80%+ of its words appear in what Alex is saying.
 */
export function isLikelyEcho(heard: string, aiText: string): boolean {
  const h = normalizeSpeech(heard);
  const a = normalizeSpeech(aiText);
  if (!h || !a) return false;
  if (a.includes(h)) return true;
  const aiWords = new Set(a.split(" "));
  const words = h.split(" ").filter((w) => w.length > 2);
  if (words.length === 0) return false;
  // 80%: a real answer naturally reuses some words of the question ("years", "experience"); an echo is
  // almost entirely Alex's words.
  return words.filter((w) => aiWords.has(w)).length / words.length >= 0.8;
}

/**
 * The candidate wants to end the WHOLE interview (not skip a question). Includes common
 * speech-to-text mishearings ("entering the test"). The backend still asks for confirmation.
 */
export function isEndCommand(text: string): boolean {
  const t = normalizeSpeech(text);
  if (!t || t.split(" ").length > 14) return false;
  if (/\b(question|this one)\b/.test(t)) return false; // "skip / stop this question" is not an end
  if (/\b(dont|do not|not|never)\b(\s+\w+){0,3}\s+(end|stop|quit|close|finish|exit)\b/.test(t)) return false;
  return (
    /\b(end|stop|quit|close|finish|exit|terminate|wrap up)\s+(the|this|my)?\s*(test|interview|session|assessment)\b/.test(t) ||
    // Mishearings of "end the test" count only as the whole sentence ("please and the test"), so an answer
    // like "I wrote the loop and the test passed" is not taken as an end request.
    /^(please |can you |could you |lets |let us )?(entering|ending|end of|and) the (test|interview)( please| now)?$/.test(t) ||
    /\b(i want to (end|quit|stop)|can we (end|stop)( here| now)?|lets (end|stop) here|im done with the (test|interview)|i am done with the (test|interview)|thats all for today|i have to go|i need to leave)\b/.test(t)
  );
}

/** "I'm done" / "finished" / "that's my answer" while coding. */
export function isDoneSpeech(text: string): boolean {
  const t = (text || "").toLowerCase().replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.split(" ").length > 12) return false;
  if (/\b(not|isn't|isnt|almost|nearly)\b.*\b(done|finished|complete)/.test(t)) return false;
  // Whole-utterance "done" ("okay I'm done", "finished", "done with the code") or an explicit hand-over.
  // "once the loop is done we return" must NOT count.
  if (/^(ok|okay|so|yeah|alright|right|yes)?\s*(i'?m|i am|i'?ve|i have|we'?re|we are)?\s*(done|finished|completed)(\s+(now|here|with (it|this|that|the code|coding|my code)))?$/.test(t)) return true;
  return /\b(i'?m done|i am done|i have finished|i'?ve finished|that'?s my (final )?(answer|solution|code)|that is my (final )?(answer|solution|code)|this is my (final )?(answer|solution|code)|you can (check|review) (it|my code))\b/.test(t);
}

/** "next question" / "skip" / "move on" / "let's move on". */
export function isMoveOnSpeech(text: string): boolean {
  const t = (text || "").toLowerCase().trim();
  if (t.split(/\s+/).length > 10) return false; // long messages are explanations ("we skip duplicates...")
  return /\b(next question|skip (this|it|this one|the question)|^skip$|move on|moving on|go to the next|next one|let'?s move)\b/.test(t);
}

export function isYesReply(text: string): boolean {
  const t = (text || "").toLowerCase().trim();
  return t.split(/\s+/).length <= 8 && /^(yes|yeah|yep|yup|sure|ok|okay|please|go ahead|submit|do it|haan)\b/.test(t);
}

export function isNoReply(text: string): boolean {
  const t = (text || "").toLowerCase().trim();
  return t.split(/\s+/).length <= 8 && /^(no|nope|nah|don'?t|do not|not now|skip it|just move on)\b/.test(t);
}

/** Languages the interview Run button can execute (SQL / MongoDB have no database here). */
export const RUNNABLE_LANGS = ["python", "javascript", "java", "cpp"];

/** True for database questions (SQL / MongoDB), where Run is hidden. */
export function isQueryQuestion(text: string): boolean {
  return /\b(sql|mongo(db)?|aggregation pipeline|select statement)\b/i.test(text || "");
}

function canonicalJson(value: any): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Compares program output with the expected value, ignoring JSON formatting / key order. */
export function outputsMatch(actual: string, expected: string): boolean {
  const a = (actual ?? "").toString().trim();
  const e = (expected ?? "").toString().trim();
  if (a === e) return true;
  try {
    return canonicalJson(JSON.parse(a)) === canonicalJson(JSON.parse(e));
  } catch {
    try {
      // expected is JSON (e.g. "\"abc\"") and the program printed the raw string
      return JSON.parse(e) === a;
    } catch {
      return false;
    }
  }
}

/** Picks the candidate's main function: one named in the question, else "solve", else the last defined. */
function pickFunctionName(names: string[], questionText: string): string | null {
  if (!names.length) return null;
  const mentioned = names.filter((n) => new RegExp(`\\b${n}\\b`).test(questionText || ""));
  if (mentioned.length) return mentioned[0];
  if (names.includes("solve")) return "solve";
  return names[names.length - 1];
}

/**
 * Wraps the candidate's function so the runner can call it: reads the test input (a JSON array of
 * arguments) from stdin, calls the function and prints the result as JSON. Plain scripts (no
 * function) and Java / C++ run as written.
 */
export function buildRunnableProgram(code: string, lang: string, questionText: string): string {
  if (lang === "python") {
    const names = Array.from(code.matchAll(/^def\s+([A-Za-z_]\w*)\s*\(/gm)).map((m) => m[1]);
    const fn = pickFunctionName(names, questionText);
    if (!fn) return code;
    return `${code}

# --- interview Run harness ---
import sys as _hs, json as _hj
_raw = _hs.stdin.read()
try:
    _args = _hj.loads(_raw) if _raw.strip() else []
except Exception:
    _args = [_raw.strip()]
if not isinstance(_args, list):
    _args = [_args]
_res = ${fn}(*_args)
print(_res if isinstance(_res, str) else _hj.dumps(_res, sort_keys=True))
`;
  }
  if (lang === "javascript") {
    const names = [
      ...Array.from(code.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)).map((m) => m[1]),
      ...Array.from(
        code.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g)
      ).map((m) => m[1]),
    ];
    const fn = pickFunctionName(names, questionText);
    if (!fn) return code;
    return `${code}

// --- interview Run harness ---
;(async () => {
  const _raw = require("fs").readFileSync(0, "utf8");
  let _args;
  try { _args = _raw.trim() ? JSON.parse(_raw) : []; } catch (e) { _args = [_raw.trim()]; }
  if (!Array.isArray(_args)) _args = [_args];
  const _res = await ${fn}(..._args);
  console.log(typeof _res === "string" ? _res : JSON.stringify(_res));
})();
`;
  }
  return code;
}

/** Appends the current editor code to a spoken message so the interviewer sees both. */
export function withCodeSnapshot(
  spoken: string,
  lang: string,
  codeByLang: Record<string, string>
): string {
  const starter = (LANGS as any)[lang]?.starter ?? "";
  const code = (codeByLang[lang] ?? "").trim();
  if (!code || code === String(starter).trim()) return spoken;
  return `${spoken}\n\n\`\`\`${lang}\n${code}\n\`\`\``;
}

/**
 * True when a code-mode utterance is dictated code ("def solve data colon", "match status equals paid"),
 * false for conversation ("can you solve this problem", "end the test", "give me a hint").
 * Conversation is sent to the interviewer and never typed into the editor.
 */
export function looksLikeDictatedCode(text: string): boolean {
  const lower = (text || "").toLowerCase().trim();
  if (!lower) return false;
  const conversational = [
    "can you", "could you", "would you", "will you", "please", "i ", "i'm", "im ", "i am", "i'll", "i will",
    "i think", "i don't", "i dont", "what", "how", "why", "when", "should", "is it", "is this", "do you",
    "hint", "help", "repeat", "end ", "end the", "stop", "wait", "give me", "hold on", "sorry", "okay", "ok ",
    "yes", "no ", "let me", "let's", "lets", "so ", "actually", "solve", "explain", "next", "skip", "done",
    "finished", "thank", "hello", "hi ", "entering",
  ];
  if (conversational.some((p) => lower === p.trim() || lower.startsWith(p))) return false;
  if (/[=(){}[\]:;$<>]|==|=>|->/.test(lower)) return true;
  const codeWords = new Set([
    "def", "return", "function", "const", "let", "var", "print", "import", "from", "for", "while", "if",
    "else", "elif", "class", "in", "range", "len", "equals", "equal", "plus", "minus", "times", "colon",
    "semicolon", "bracket", "brace", "brackets", "braces", "parenthesis", "paren", "parentheses", "comma",
    "dot", "dollar", "match", "group", "project", "sum", "select", "where", "join", "insert", "update",
    "true", "false", "none", "null", "underscore", "quote", "arrow", "lambda", "async", "await", "append",
    "dict", "list", "int", "str", "string", "new", "line", "indent", "tab", "open", "close", "curly",
    "square", "id", "count", "sort", "limit", "lookup", "unwind", "aggregate", "find", "and", "or", "not",
  ]);
  const words = lower.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  const hits = words.filter((w) => codeWords.has(w.replace(/[^a-z_]/g, ""))).length;
  return hits / words.length >= 0.35;
}

export function isUserSignalingCodeIntent(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();

  const phrases = [
    "i will write",
    "i'll write",
    "i am going to write",
    "let me write",
    "will write the code",
    "will write a function",
    "will write the function",
    "will write function",
    "will write a code",
    "let me code",
    "i will code",
    "i'll code",
    "i will type",
    "let me type",
    "in the editor",
    "write the code now",
    "write code now",
    "writing the code",
    "writing code",
    "writing a function",
    "writing function",
    "code it now",
    "code it",
    "open the editor",
    "open code editor",
  ];

  if (phrases.some((p) => lower.includes(p))) {
    return true;
  }

  const patterns = [
    /\b(i\s+will|i'll|let\s+me|going\s+to)\s+(write|code|type|implement|draft)\b/i,
    /\bwrite\s+(?:the\s+|a\s+)?(?:code|function|program|script|solution)\s+now\b/i,
  ];

  return patterns.some((rx) => rx.test(lower));
}

export function detectDefaultLang(title: string): keyof typeof LANGS {
  const t = (title || "").toLowerCase();
  if (t.includes("python") || t.includes("django") || t.includes("flask") || t.includes("fastapi")) return "python";
  if (t.includes("node") || t.includes("javascript") || t.includes("js") || t.includes("react") || t.includes("typescript") || t.includes("ts") || t.includes("frontend") || t.includes("web")) return "javascript";
  if (t.includes("c++") || t.includes("cpp")) return "cpp";
  if (t.includes("sql") || t.includes("database") || t.includes("postgres") || t.includes("mysql")) return "sql";
  if (t.includes("java") && !t.includes("javascript")) return "java";
  return "python";
}

export function detectLangFromContext(
  questionText: string,
  interviewTitle: string
): keyof typeof LANGS {
  const q = (questionText || "").toLowerCase();

  if (q.includes("python") || q.includes("django") || q.includes("flask") || q.includes("fastapi")) {
    return "python";
  }
  if (
    q.includes("javascript") ||
    q.includes("typescript") ||
    q.includes("node.js") ||
    q.includes("nodejs") ||
    q.includes("react")
  ) {
    return "javascript";
  }
  if (q.includes("sql") || q.includes("database") || q.includes("postgres") || q.includes("mysql") || q.includes("query")) {
    return "sql";
  }
  if (q.includes("c++") || q.includes("cpp")) {
    return "cpp";
  }
  if (q.includes("java") && !q.includes("javascript")) {
    return "java";
  }

  return detectDefaultLang(interviewTitle);
}

export function formatSpokenQuery(transcript: string, lang: string): string {
  if (!transcript) return "";
  let text = transcript.trim();

  // 1. Spoken Punctuation, Brackets, and Operators
  text = text
    .replace(/\bsemi\s*colon\b/gi, ";")
    .replace(/\b(?:bracket\s+start|bracket\s+open|open\s+bracket|start\s+bracket|open\s+parenthesis|left\s+parenthesis)\b/gi, "(")
    .replace(/\b(?:bracket\s+close|bracket\s+end|close\s+bracket|end\s+bracket|closed\s+bracket|close\s+parenthesis|right\s+parenthesis)\b/gi, ")")
    .replace(/\s*(?:full\s+stop)\s*/gi, ".")
    .replace(/\s+dot\s+/gi, ".")
    .replace(/\b(?:under\s*score|under\s*line)\b/gi, "_")
    .replace(/\b(?:star|asterisk)\b/gi, "*")
    .replace(/\b(?:greater than or equal to|greater than or equals)\b/gi, ">=")
    .replace(/\b(?:less than or equal to|less than or equals)\b/gi, "<=")
    .replace(/\b(?:not equal to|not equals|not equal)\b/gi, "!=")
    .replace(/\b(?:is\s+equal\s+to|is\s+equals\s+to|is\s+equal|is\s+equals|equal\s+to|equals\s+to|is\s+=|equals|equal)\b/gi, "=")
    .replace(/\b(?:greater than)\b/gi, ">")
    .replace(/\b(?:less than)\b/gi, "<")
    .replace(/\b(?:single quote|quotes?)\s+(\w+)\s+(?:single quote|quotes?)\b/gi, "'$1'");

  // 2. Normalize underscores in identifiers: "product _ id" or "total _ quantity _ sold" -> "product_id", "total_quantity_sold"
  text = text.replace(/\s*_\s*/g, "_");

  // 3. Clean up spurious Web Speech pause periods
  text = text
    .replace(/,\s*\./g, ",")
    .replace(/\b(SELECT|FROM|JOIN|LEFT JOIN|RIGHT JOIN|INNER JOIN|WHERE|GROUP BY|ORDER BY|HAVING|LIMIT)\s*\.\s*/gi, "$1 ")
    .replace(/\.\s*(DESC|ASC|FROM|JOIN|WHERE|GROUP BY|ORDER BY|LIMIT|ON|AS)\b/gi, " $1 ")
    .replace(/;\s*\./g, ";")
    .replace(/\.\s*$/g, "");

  // Remove periods between table and alias (e.g., "order_items. OI" -> "order_items oi")
  text = text.replace(/([a-zA-Z0-9_]+)\.\s+([a-zA-Z0-9_]+)\b/g, "$1 $2");

  // 4. Dot navigation for column selection (e.g. "oi . product_id" -> "oi.product_id")
  text = text.replace(/([a-zA-Z0-9_]+)\s*\.\s*([a-zA-Z0-9_]+)/g, (m, a, b) => `${a.toLowerCase()}.${b.toLowerCase()}`);

  // 5. Common phonetic speech-to-text corrections for SQL
  text = text
    .replace(/\b(?:some|sum)\s*\(/gi, "SUM(")
    .replace(/\b(?:count)\s*\(/gi, "COUNT(")
    .replace(/\b(?:avg|average)\s*\(/gi, "AVG(")
    .replace(/\b(?:max)\s*\(/gi, "MAX(")
    .replace(/\b(?:min)\s*\(/gi, "MIN(")
    .replace(/\b(?:orders?)\s+0\b/gi, "orders o")
    .replace(/\border\s*by\b/gi, "ORDER BY")
    .replace(/\bgroupby\b/gi, "GROUP BY");

  // Lowercase identifiers like "OI." or "O."
  text = text.replace(/\b([A-Z]{1,2})\.([a-z])/g, (m, a, b) => `${a.toLowerCase()}.${b}`);

  if (lang === "sql") {
    // Multi-word SQL clauses
    const multiWordKeywords: [RegExp, string][] = [
      [/inner\s+join/gi, "INNER JOIN"],
      [/left\s+(?:outer\s+)?join/gi, "LEFT JOIN"],
      [/right\s+(?:outer\s+)?join/gi, "RIGHT JOIN"],
      [/full\s+(?:outer\s+)?join/gi, "FULL OUTER JOIN"],
      [/cross\s+join/gi, "CROSS JOIN"],
      [/group\s*by/gi, "GROUP BY"],
      [/order\s*by/gi, "ORDER BY"],
      [/insert\s+into/gi, "INSERT INTO"],
      [/delete\s+from/gi, "DELETE FROM"],
      [/is\s+not\s+null/gi, "IS NOT NULL"],
      [/is\s+null/gi, "IS NULL"],
      [/not\s+in/gi, "NOT IN"],
      [/not\s+like/gi, "NOT LIKE"],
      [/not\s+between/gi, "NOT BETWEEN"],
      [/primary\s+key/gi, "PRIMARY KEY"],
      [/foreign\s+key/gi, "FOREIGN KEY"],
    ];

    for (const [pattern, repl] of multiWordKeywords) {
      text = text.replace(pattern, repl);
    }

    // Single-word SQL keywords
    const singleKeywords = [
      "select",
      "distinct",
      "from",
      "where",
      "having",
      "limit",
      "offset",
      "join",
      "on",
      "as",
      "and",
      "or",
      "not",
      "in",
      "between",
      "like",
      "union",
      "all",
      "update",
      "set",
      "values",
      "desc",
      "asc",
      "count",
      "sum",
      "avg",
      "max",
      "min",
      "case",
      "when",
      "then",
      "else",
      "end",
      "coalesce",
      "nullif",
    ];

    for (const kw of singleKeywords) {
      const rx = new RegExp(`\\b${kw}\\b`, "gi");
      text = text.replace(rx, kw.toUpperCase());
    }

    // Punctuation spacing cleanups
    text = text
      .replace(/\s+,/g, ",")
      .replace(/,\s*/g, ", ")
      .replace(/\s+;/g, ";")
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")")
      .replace(/\s*=\s*/g, " = ")
      .replace(/\b(COUNT|SUM|AVG|MAX|MIN)\s+\(/g, "$1(");

    // Add clean clause line breaks for readable SQL formatting
    text = text
      .replace(/\s+(FROM\b)/g, "\n$1")
      .replace(/\s+((?:LEFT |RIGHT |INNER |CROSS |FULL OUTER )?JOIN\b)/g, "\n$1")
      .replace(/\s+(WHERE\b)/g, "\n$1")
      .replace(/\s+(GROUP BY\b)/g, "\n$1")
      .replace(/\s+(HAVING\b)/g, "\n$1")
      .replace(/\s+(ORDER BY\b)/g, "\n$1")
      .replace(/\s+(LIMIT\b)/g, "\n$1")
      .replace(/\s+(OFFSET\b)/g, "\n$1")
      .replace(/\s+(SET\b)/g, "\n$1")
      .replace(/\s+(VALUES\b)/g, "\n$1");
  }

  return text;
}

export const Route = createFileRoute("/test-mock-interview/$slug")({
  validateSearch: (search: Record<string, unknown>): { report: boolean; session?: string } => ({
    report: search.report === true || search.report === "true",
    // TEST: a specific attempt's report (from "Copy link"); the server only serves it to its owner.
    session: typeof search.session === "string" && /^[0-9a-f-]{20,40}$/i.test(search.session) ? search.session : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Vitarka Interview | Yuvro" },
      { name: "description", content: "Live AI mock interview with Vitarka." },
    ],
  }),
  loader: async ({ params }): Promise<Interview> => {
    const i = await fetchMockInterviewBySlugOrId(params.slug);
    if (!i) throw notFound();
    return i;
  },
  component: InterviewScreen,
});

const BANK: Record<Category, { text: string; skill: string }[]> = {
  Backend: [
    { text: "Walk me through how you'd design a REST endpoint to create an order. What validations and status codes would you return?", skill: "API design" },
    { text: "How do you handle database transactions when an operation touches multiple tables?", skill: "Data consistency" },
    { text: "A service's p99 latency doubled after a deploy. How do you investigate?", skill: "Debugging" },
    { text: "Explain how you'd add caching to a read-heavy endpoint and keep it fresh.", skill: "Caching" },
    { text: "How do you secure an API that is called by both mobile apps and other services?", skill: "Security" },
  ],
  Frontend: [
    { text: "Explain what triggers a re-render in React and how you'd prevent unnecessary ones.", skill: "Rendering" },
    { text: "How would you structure state for a large form with dependent fields?", skill: "State management" },
    { text: "A page feels slow on low-end phones. What do you measure first?", skill: "Performance" },
    { text: "How do you make a custom dropdown accessible?", skill: "Accessibility" },
    { text: "Describe how you'd handle loading and error states for data fetching.", skill: "UX patterns" },
  ],
  Data: [
    { text: "Explain the difference between INNER, LEFT and FULL joins with an example.", skill: "SQL" },
    { text: "When would you use a window function instead of GROUP BY?", skill: "Analytics" },
    { text: "A query on a 50M-row table is slow. How do you optimize it?", skill: "Indexing" },
    { text: "How would you model data for a reporting warehouse?", skill: "Data modelling" },
    { text: "How do you ensure data quality in a daily pipeline?", skill: "Pipelines" },
  ],
  "DevOps & Cloud": [
    { text: "Describe a CI/CD pipeline you'd set up for a containerized service.", skill: "CI/CD" },
    { text: "A pod keeps restarting in Kubernetes. How do you diagnose it?", skill: "Kubernetes" },
    { text: "How would you design a VPC for a public web app with a private database?", skill: "Networking" },
    { text: "What metrics and alerts would you set up for a new service?", skill: "Observability" },
    { text: "How do you reduce cloud cost without hurting reliability?", skill: "Cost" },
  ],
  "System Design": [
    { text: "Design a URL shortener. Start with requirements and capacity estimates.", skill: "Requirements" },
    { text: "How would you scale the write path to 10k requests per second?", skill: "Scalability" },
    { text: "Which database would you choose and why? What's your schema?", skill: "Storage" },
    { text: "How do you handle failure of a single region?", skill: "Reliability" },
    { text: "What trade-offs did you make, and what would you revisit?", skill: "Trade-offs" },
  ],
  "AI/ML": [
    { text: "How do you choose an evaluation metric for an imbalanced classification problem?", skill: "Evaluation" },
    { text: "Explain how a retrieval-augmented generation system works end to end.", skill: "RAG" },
    { text: "Your model performs well offline but poorly in production. Why might that be?", skill: "MLOps" },
    { text: "How would you detect and reduce hallucinations in an LLM app?", skill: "Guardrails" },
    { text: "How do you version data and models?", skill: "Reproducibility" },
  ],
  Security: [
    { text: "Explain SQL injection and how you prevent it.", skill: "OWASP" },
    { text: "How does a JWT work and what are its risks?", skill: "Auth" },
    { text: "Walk me through threat modelling a login feature.", skill: "Threat modelling" },
    { text: "How do you store user passwords safely?", skill: "Crypto" },
    { text: "What's the difference between CSRF and XSS?", skill: "Web security" },
  ],
  Behavioural: [
    { text: "Tell me about yourself and why you're interested in this role.", skill: "Introduction" },
    { text: "Describe a time you disagreed with a teammate. How did you resolve it?", skill: "Collaboration" },
    { text: "Tell me about a project you're proud of. What was your role?", skill: "Ownership" },
    { text: "Describe a failure and what you learned from it.", skill: "Growth" },
    { text: "Where do you see yourself in three years?", skill: "Goals" },
  ],
};

const FOLLOWUPS = [
  "Good. Can you give a concrete example from a project?",
  "What trade-offs would you consider there?",
  "How would that change at 10x the scale?",
  "Interesting — what could go wrong with that approach?",
];

function fmt(s: number) {
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function InterviewScreen() {
  const iv = Route.useLoaderData();
  const navigate = useNavigate();
  const { report: showReport, session: reportSession } = Route.useSearch();
  const [, setSavedReport] = useState<Report | null>(() => readInterviewReport(`${iv.slug}`));
  const [quota, setQuota] = useState<CandidateMockInterviewQuota | null>(null);
  const [isBuyModalOpen, setIsBuyModalOpen] = useState(false);
  const [buyModalNote, setBuyModalNote] = useState<string | null>(null);


  useEffect(() => {
    // Purge any legacy client-side storage keys for mock interviews
    try {
      localStorage.removeItem("yuvro-mock-interviews-enrolled");
      localStorage.removeItem("yuvro_real_mock_interviews_enrolled");
      localStorage.removeItem(`yuvro-test-mock-interview-report:${iv.slug}`);
      localStorage.removeItem(`yuvro-test-mock-interview-history:${iv.slug}`);
      sessionStorage.removeItem(`yuvro-test-mock-interview-report:${iv.slug}`);
      sessionStorage.removeItem(`yuvro-test-mock-interview-history:${iv.slug}`);
    } catch {}
  }, [iv.slug]);

  useEffect(() => {
    fetchMockInterviewQuota().then((q) => {
      if (q) setQuota(q);
    });
  }, []);



  const questions = useMemo(() => {
    const introItem = {
      text: `Hello! I'm your AI interviewer today for the ${iv.name} role. To get started, could you please introduce yourself and share a brief overview of your background and technical experience?`,
      skill: "Introduction",
    };

    let baseQuestions: { text: string; skill: string }[] = [];

    if (iv.predefinedTree && Array.isArray(iv.predefinedTree) && iv.predefinedTree.length > 0) {
      baseQuestions = iv.predefinedTree.map((node: any, k: number) => ({
        text: node.text || node.question || `Question ${k + 1}`,
        skill: `${iv.name} · Topic ${k + 1}`,
      }));
    } else {
      const nameLower = (iv.name || "").toLowerCase();
      const slugLower = (iv.slug || "").toLowerCase();
      if (nameLower.includes("mongodb") || slugLower.includes("mongodb") || nameLower.includes("mongo")) {
        baseQuestions = [
          { text: "Can you explain the key architectural differences between MongoDB and traditional relational databases, specifically regarding schema design and horizontal scaling?", skill: "MongoDB Architecture & NoSQL" },
          { text: "When modeling one-to-many relationships in MongoDB, how do you decide whether to embed documents or reference them with ObjectIDs?", skill: "Document Schema Design" },
          { text: "How does the MongoDB Aggregation Pipeline work, and can you walk through a pipeline using $match, $group, and $project stages?", skill: "Aggregation Framework" },
          { text: "What indexing strategies does MongoDB support (e.g. compound, multikey, TTL), and how do you use explain plans to optimize a slow query?", skill: "Indexing & Query Optimization" },
          { text: "Can you explain how replication and replica sets work in MongoDB to ensure high availability and automatic failover?", skill: "Replication & High Availability" },
        ];
      } else if (iv.category && BANK[iv.category] && BANK[iv.category].length > 0) {
        baseQuestions = BANK[iv.category];
      } else {
        baseQuestions = BANK.Backend;
      }
    }

    return [introItem, ...baseQuestions];
  }, [iv]);

  const [phase, setPhase] = useState<"lobby" | "live" | "done">("lobby");
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [log, setLog] = useState<{ who: "ai" | "me"; text: string; local?: string; repeat?: string; hidden?: boolean }[]>([]);
  const [isStarting, setIsStarting] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  // Mirrors isThinking synchronously so a second message can't slip through before React re-renders.
  const isThinkingRef = useRef(false);
  const pendingSubmitsRef = useRef<string[]>([]);
  // Mock interview: safe answer retries. The answer being delivered (kept until Vitarka confirms it).
  const failedAnswerRef = useRef<{ text: string; answerId: string } | null>(null);
  const [answerDelivery, setAnswerDelivery] = useState<null | { state: "retrying" | "failed"; attempt?: number }>(null);
  const answerDeliveryRef = useRef(answerDelivery);
  answerDeliveryRef.current = answerDelivery;
  // TEST: Technical Safety state
  const speakingNowRef = useRef(false);
  speakingNowRef.current = speaking;
  const pendingLocalPromptRef = useRef<null | "safety_net" | "noise_minute">(null);
  const lateWordsRef = useRef<string[]>([]);
  /** TEST: technical terms of the current topic (question bank), passed to speech-to-text. */
  const topicTermsRef = useRef<string[]>([]);
  /** Words being said right now while Alex thinks (not final yet) and when they were first heard. */
  const lateInterimRef = useRef("");
  const lateHeardAtRef = useRef(0);
  const interruptedRef = useRef<null | { line: string }>(null);
  const localSaidAtRef = useRef<Record<string, number>>({});
  const noisePauseRef = useRef(false);
  const stopAlexRef = useRef<() => void>(() => {});
  const duckAlexRef = useRef<(on: boolean) => void>(() => {});
  // Mock interview: per-turn timing printed in the console when Alex's voice starts.
  const turnTimingRef = useRef<null | {
    speechEnd: number;
    submitAt: number;
    sayAt?: number;
    responseAt?: number;
    voiceAt?: number;
    voice?: string;
    server?: Record<string, number>;
  }>(null);
  /** Called when Alex's voice starts and when the reply arrives; prints once both happened. */
  const logTurnTiming = (voice?: string) => {
    const t = turnTimingRef.current;
    if (!t) return;
    if (voice && !t.voiceAt) {
      t.voiceAt = Date.now();
      t.voice = voice;
    }
    if (!t.voiceAt || !t.responseAt) return;
    turnTimingRef.current = null;
    const s = t.server || {};
    const sec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
    const parts: string[] = [];
    if (t.speechEnd) parts.push(`wait ${sec(t.submitAt - t.speechEnd)}${lastAnswerWait ? ` (${lastAnswerWait.rule})` : ""}`);
    if (s.scoring_ms !== undefined) parts.push(`scoring ${sec(s.scoring_ms)}`);
    if (t.sayAt && t.sayAt < t.responseAt) {
      // Early voice: Alex started speaking as soon as his line was written.
      const toLine = t.sayAt - t.submitAt - (s.scoring_ms || 0);
      parts.push(`Alex until his line ${sec(Math.max(0, toLine))} (full reply ${s.alex_ms !== undefined ? sec(s.alex_ms) : "?"})`);
      parts.push(`voice ${sec(t.voiceAt - t.sayAt)}${t.voice === "Sarvam voice" ? "" : ` (${t.voice})`}`);
    } else {
      if (s.alex_ms !== undefined) parts.push(`Alex ${sec(s.alex_ms)}`);
      if (s.server_total_ms !== undefined) {
        const other = s.server_total_ms - (s.scoring_ms || 0) - (s.alex_ms || 0);
        if (other >= 100) parts.push(`saving ${sec(other)}`);
        parts.push(`network ${sec(t.responseAt - t.submitAt - s.server_total_ms)}`);
      }
      parts.push(`voice ${sec(t.voiceAt - t.responseAt)}${t.voice === "Sarvam voice" ? "" : ` (${t.voice})`}`);
    }
    const total = t.speechEnd ? t.voiceAt - t.speechEnd : t.voiceAt - t.submitAt;
    console.info(`[Vitarka timing] ${sec(total)} total = ${parts.join(" + ")}${t.speechEnd ? "" : " (typed answer, from Send)"}`);
  };
  // Mock interview: Alex's voice started early from his streamed line (kept only if the final reply matches).
  const earlySpeechRef = useRef<{ handle: SarvamSpeech; text: string; matched: boolean } | null>(null);
  // TEST: read through a function so TypeScript doesn't narrow the ref to null after an earlier reset.
  const readEarlySpeech = () => earlySpeechRef.current;
  useEffect(() => {
    isThinkingRef.current = isThinking;
  }, [isThinking]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [, setBackendReportData] = useState<any | null>(null);
  const [questionType, setQuestionType] = useState<string>("behavioral");
  // How long the candidate may stay silent before we ask the backend for a check-in.
  const [silenceTimeoutSec, setSilenceTimeoutSec] = useState<number>(15);
  // Visible tests for the editor's Run button (sent with each coding question).
  const [sampleTests, setSampleTests] = useState<{ input: string; expected_output: string }[]>([]);
  // Hints used on the current coding question (max 3, counted by the backend).
  const [hintsUsed, setHintsUsed] = useState(0);
  // LiveRoom registers a getter for code that was written but never submitted (auto-submitted at the end).
  const pendingCodeRef = useRef<() => string | null>(() => null);

  useEffect(() => {
    if (phase === "live" && log.length === 0 && questions.length > 0) {
      setLog([{ who: "ai", text: questions[0].text }]);
    }
  }, [phase, questions, log.length]);

  const [left, setLeft] = useState((iv.minutes || 30) * 60);
  const endRef = useRef<HTMLDivElement>(null);
  const isEndingRef = useRef(false);
  // Evidence only: why the interview ended (End button unless something else ended it first).
  const endReasonRef = useRef("ended_by_learner");
  /** Stops Alex's early voice (the one started before his full reply arrived), if any. */
  const stopEarlyVoice = () => {
    const early = earlySpeechRef.current;
    earlySpeechRef.current = null;
    if (early) {
      try {
        early.handle.stop();
      } catch {}
      setSpeaking(false);
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {}
  };
  // Leaving the page: never leave a voice playing.
  useEffect(() => () => stopEarlyVoice(), []);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);

  // End the interview only after the last AI message (farewell / time-up line) has finished
  // speaking. Closing the screen cancels speech, so a fixed timer cut Alex off mid-sentence.
  const [endAfterSpeech, setEndAfterSpeech] = useState(false);
  const sawFarewellSpeechRef = useRef(false);
  const requestEndAfterSpeech = () => {
    sawFarewellSpeechRef.current = false;
    setEndAfterSpeech(true);
  };

  const handleEndInterview = async () => {
    if (isEndingRef.current) return;
    isEndingRef.current = true;
    stopEarlyVoice(); // Alex's early voice (started from a reply still in flight) must not outlive the interview
    failedAnswerRef.current = null; // a failed answer is never re-sent after the interview ended
    pendingSubmitsRef.current = [];
    setAnswerDelivery(null);
    setPhase("done");
    setIsGeneratingReport(true);

    const backendId = iv.backendId || (iv.slug.length > 20 ? iv.slug : null);
    if (sessionId && backendId) {
      try {
        // Code written but never submitted still counts: send it with the finish signal.
        let unsubmittedCode: string | null = null;
        try {
          unsubmittedCode = pendingCodeRef.current();
        } catch {
          unsubmittedCode = null;
        }
        await submitBackendAnswer(backendId, {
          interview_session_id: sessionId,
          user_answer: unsubmittedCode || "",
          status: "finish",
          end_reason: endReasonRef.current,
        });
      } catch (e) {
        console.warn("Could not notify backend of interview finish:", e);
      }
    }

    // TEST: scoring and the report are switched off; the backend only marks the attempt completed.
    if (submissionId) {
      try {
        await generateBackendReport(submissionId);
      } catch (e) {
        console.warn("Could not generate backend report:", e);
      } finally {
        setIsGeneratingReport(false);
      }
    } else {
      setIsGeneratingReport(false);
    }
  };

  const offlineSinceRef = useRef(0);
  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => {
      // TEST: offline longer than the rejoin window (10 min): the interview ends as a partial interview.
      if (sttNetworkPaused()) {
        if (!offlineSinceRef.current) offlineSinceRef.current = Date.now();
        if (Date.now() - offlineSinceRef.current > SAFETY.rejoinWindowMs && !isEndingRef.current) {
          logSafety("connection_lost_timeout", { offlineMs: Date.now() - offlineSinceRef.current });
          endReasonRef.current = "connection_lost_timeout";
          handleEndInterview();
        }
      } else offlineSinceRef.current = 0;
      // Mock interview: the clock pauses while the connection has been down for more than 5 s.
      if (sttNetworkPaused() || answerDeliveryRef.current) return;
      // TEST: also paused while the camera is off/blocked or the face is missing, and after Alex offered
      // a minute because of noise (until the noise stops or the learner answers).
      if (facePause() || noisePauseRef.current) return;
      setLeft((v) => (v <= 1 ? (handleTimeUp(), 0) : v - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [phase, sessionId, submissionId]);

  // Time is up: say a short closing line, let it finish, then close (unsubmitted code is still sent).
  const timeUpRef = useRef(false);
  const handleTimeUp = () => {
    if (timeUpRef.current || isEndingRef.current) return;
    timeUpRef.current = true;
    endReasonRef.current = "time_up";
    setLog((l) => [...l, { who: "ai", text: "We're out of time. Thank you for your answers today!" }]);
    requestEndAfterSpeech();
  };

  useEffect(() => {
    if (!endAfterSpeech) return;
    if (speaking) {
      sawFarewellSpeechRef.current = true;
      return;
    }
    if (sawFarewellSpeechRef.current) {
      handleEndInterview();
    }
  }, [endAfterSpeech, speaking]);

  useEffect(() => {
    if (!endAfterSpeech) return;
    // Safety net if speech never starts or never reports its end.
    const hasSpeech = typeof window !== "undefined" && "speechSynthesis" in window;
    const t = setTimeout(() => handleEndInterview(), hasSpeech ? 12000 : 1500);
    return () => clearTimeout(t);
  }, [endAfterSpeech]);

  const lastAiMessage = useMemo(() => {
    for (let i = log.length - 1; i >= 0; i--) {
      if (log[i].who === "ai") return log[i].text;
    }
    return "";
  }, [log]);

  // Mock interview: transcription context = this interview session, role, Alex's current question,
  // technical keywords (updated with every question) and the turn number for the logs.
  useEffect(() => {
    setRealtimeSttContext({
      sessionId: sessionId || undefined,
      role: iv.name,
      question: lastAiMessage,
      keywords: [...topicTermsRef.current, ...buildSttKeywords(iv, lastAiMessage)].slice(0, 30),
      turnId: String(log.filter((l) => l.who === "ai").length),
      interviewId: iv.backendId || iv.slug,
    });
  }, [lastAiMessage, iv.name, sessionId]);

  // AI voice speech synthesis with acoustic isolation & persistent consistent voice
  useEffect(() => {
    if (phase !== "live" || !lastAiMessage) return;
    setSpeaking(true);
    setRealtimeSttMuted(true); // speech-to-text pauses (stays connected) while Alex speaks
    let cancelled = false;
    let failsafeTimer: NodeJS.Timeout | null = null;
    let voicesTimer: NodeJS.Timeout | null = null;
    let sarvam: SarvamSpeech | null = null;
    // TEST: set when the learner interrupts Alex: no browser-voice fallback may replay the line.
    let stoppedByLearner = false;

    // Same end handling for both voices: listen again right away (short guard in speech-to-text).
    let ended = false;
    const finishSpeaking = () => {
      if (ended) return;
      ended = true;
      if (failsafeTimer) clearTimeout(failsafeTimer);
      try {
        sarvam?.stop(); // a stalled line (failsafe) releases its text so the whole line shows
      } catch {}
      if (!cancelled) setRealtimeSttMuted(false);
      setTimeout(() => {
        if (!cancelled) setSpeaking(false);
      }, 250);
    };

    const playSpeech = () => {
      if (cancelled || stoppedByLearner) return;
      try {
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(lastAiMessage);
          utterance.rate = 1.0;
          utterance.pitch = 1.0;

          const voice = resolveConsistentVoice();
          if (voice) {
            utterance.voice = voice;
            utterance.lang = voice.lang || "en-US";
          }

          const handleSpeechEnd = () => {
            finishSpeaking();
          };

          utterance.onend = handleSpeechEnd;
          utterance.onerror = handleSpeechEnd;

          failsafeTimer = setTimeout(handleSpeechEnd, 30000);
          window.speechSynthesis.speak(utterance);
        } else {
          setSpeaking(false);
        }
      } catch {
        setSpeaking(false);
      }
    };

    // Browser voice (fallback). If voices haven't loaded yet on first speech, wait for them.
    const playBrowserVoice = () => {
      if (cancelled) return;
      if (typeof window !== "undefined" && "speechSynthesis" in window && !lockedVoice) {
        const current = window.speechSynthesis.getVoices();
        if (!current || current.length === 0) {
          let fired = false;
          const onVoicesReady = () => {
            if (fired) return;
            fired = true;
            window.speechSynthesis.onvoiceschanged = null;
            resolveConsistentVoice();
            playSpeech();
          };
          window.speechSynthesis.onvoiceschanged = onVoicesReady;
          voicesTimer = setTimeout(onVoicesReady, 150);
          return;
        }
      }
      playSpeech();
    };

    // Sarvam voice first. On failure (or no audio within a few seconds) the browser voice speaks instead.
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    const pre = earlySpeechRef.current;
    let earlyGuard: ReturnType<typeof setTimeout> | null = null;
    let speech: SarvamSpeech;
    if (pre && pre.matched && pre.text.trim() === String(lastAiMessage).trim()) {
      // Alex's voice already started from his streamed line: keep it (no second request to Sarvam).
      earlySpeechRef.current = null;
      speech = pre.handle;
      if (!speech.hasStarted()) {
        const handle: SarvamSpeech = speech;
        earlyGuard = setTimeout(() => {
          if (cancelled || handle.hasStarted()) return;
          handle.stop();
          if (failsafeTimer) clearTimeout(failsafeTimer);
          logTurnTiming("browser voice fallback");
          playBrowserVoice();
        }, 4000);
      }
    } else {
      if (pre) {
        pre.handle.stop();
        earlySpeechRef.current = null;
      }
      speech = speakWithSarvam(lastAiMessage, () => logTurnTiming("Sarvam voice"));
    }
    sarvam = speech;
    // TEST: interruption controls for this line (stop now / lower the voice while it is being checked).
    stopAlexRef.current = () => {
      if (ended) return;
      stoppedByLearner = true;
      ended = true;
      try {
        sarvam?.stop();
      } catch {}
      try {
        window.speechSynthesis?.cancel();
      } catch {}
      if (failsafeTimer) clearTimeout(failsafeTimer);
      setRealtimeSttMuted(false);
      setSpeaking(false);
    };
    duckAlexRef.current = (on: boolean) => sarvam?.setVolume(on ? SAFETY.interruptDuckVolume : 1);
    // Failsafe if playback stalls without an end event: generous estimate of the line's duration.
    failsafeTimer = setTimeout(finishSpeaking, 20000 + lastAiMessage.length * 120);
    speech.done.then(finishSpeaking).catch((err) => {
      if (cancelled || stoppedByLearner) return;
      if (earlyGuard) clearTimeout(earlyGuard);
      if (localStorage.getItem("vitarkaDebug") === "1") console.warn("[Vitarka TTS] Sarvam voice unavailable, using browser voice:", err?.message || err);
      logTurnTiming("browser voice fallback");
      if (failsafeTimer) clearTimeout(failsafeTimer);
      playBrowserVoice();
    });

    return () => {
      cancelled = true;
      sarvam?.stop();
      if (earlyGuard) clearTimeout(earlyGuard);
      if (voicesTimer) clearTimeout(voicesTimer);
      try {
        if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.onvoiceschanged = null;
      } catch {}
      if (failsafeTimer) clearTimeout(failsafeTimer);
      try {
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
        }
      } catch {}
      setSpeaking(false);
    };
  }, [lastAiMessage, phase]);

  useEffect(() => {
    const el = endRef.current?.parentElement;
    el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [log]);

  const handleStart = async () => {
    if (quota && quota.available_interviews <= 0) {
      setBuyModalNote("You have 0 mock interviews remaining. Please choose a pack to start your interview.");
      setIsBuyModalOpen(true);
      return;
    }

    setIsStarting(true);
    const backendId = iv.backendId || (iv.slug.length > 20 ? iv.slug : null);

    if (backendId) {
      try {
        const res = await startBackendInterview(backendId, {
          duration: iv.minutes || 30,
        });

        if (res) {
          if (res.available_interviews !== undefined && quota) {
            setQuota({ ...quota, available_interviews: res.available_interviews });
          } else if (quota) {
            setQuota({
              ...quota,
              available_interviews: Math.max(0, quota.available_interviews - 1),
              used_interviews: quota.used_interviews + 1,
            });
          }

          const sessId = res.interview_session_id || res.chat_session_id || res.submission_id;
          if (res.submission_id) setSubmissionId(res.submission_id);
          if (sessId) setSessionId(sessId);

          const firstQ =
            res.first_question ||
            questions[0]?.text ||
            `Hello! I'm your AI interviewer today for the ${iv.name} role. To get started, could you please introduce yourself and share a brief overview of your background and technical experience?`;
          if (firstQ) {
            setLog([{ who: "ai", text: firstQ }]);
            setQuestionType(res.first_question_type || "behavioral");
          }
          setPhase("live");
          setIsStarting(false);
          return;
        }
      } catch (err: any) {
        console.error("Failed to start backend interview:", err);
        const errData = err?.response?.data || err?.data || err;
        const isQuotaErr =
          err?.status === 402 ||
          err?.response?.status === 402 ||
          errData?.code === "INSUFFICIENT_MOCK_INTERVIEWS" ||
          (typeof err?.message === "string" && err.message.includes("0 mock interviews"));

        if (isQuotaErr) {
          setIsStarting(false);
          setBuyModalNote("You have 0 mock interviews remaining. Please choose a pack to continue.");
          setIsBuyModalOpen(true);
          return;
        }
      }
    }

    // Fallback if not a backend interview or network call failed
    const firstQ =
      questions[0]?.text ||
      `Hello! I'm your AI interviewer today for the ${iv.name} role. To get started, could you please introduce yourself and share a brief overview of your background and technical experience?`;
    setLog([{ who: "ai", text: firstQ }]);
    setQuestionType("behavioral");
    setPhase("live");
    setIsStarting(false);
  };

  const submit = async (override?: string, opts?: { resend?: boolean }) => {
    let text = (typeof override === "string" ? override : draft).trim();
    if (!text) return;
    // TEST: the learner's reply to one of Alex's fixed yes/no prompts (safety net, noise).
    const localPrompt = pendingLocalPromptRef.current;
    if (localPrompt && !opts?.resend && !isThinkingRef.current) {
      pendingLocalPromptRef.current = null;
      noisePauseRef.current = false;
      const yes = isYesReply(text);
      const no = !yes && isNoReply(text);
      if (yes || no) logSafety("local_prompt_reply", { prompt: localPrompt, reply: yes ? "yes" : "no" });
      if (no) {
        setDraft("");
        setLog((l) => [...l, { who: "me", text: cleanSpokenAnswer(text) }]);
        addLocalAiMessage(localPrompt === "safety_net" ? SAFETY_LINES.takeYourTime : SAFETY_LINES.continue, "prompt_reply");
        return;
      }
      if (yes) text = localPrompt === "safety_net" ? "Yes, please move on to the next question." : "Yes, give me a minute, please.";
    }
    noisePauseRef.current = false;
    if (isThinkingRef.current) {
      // A request is still running: keep the message and send it right after (never drop it).
      pendingSubmitsRef.current.push(text);
      setDraft("");
      return;
    }
    if (!opts?.resend && failedAnswerRef.current) {
      // The previous answer hasn't reached Vitarka yet: send it first, then this one (order kept).
      pendingSubmitsRef.current.push(text);
      setDraft("");
      void submitLatestRef.current(failedAnswerRef.current.text, { resend: true });
      return;
    }

    // The learner sees the clean answer (fillers / accidental repeats removed, same rules as the backend);
    // the raw text is what is sent, and the backend keeps it alongside the clean version.
    const shown = cleanSpokenAnswer(text);
    const next = opts?.resend ? answers : [...answers, shown];
    if (!opts?.resend) {
      setAnswers(next);
      setDraft("");
      setLog((l) => [...l, { who: "me", text: shown }]);
    }

    const backendId = iv.backendId || (iv.slug.length > 20 ? iv.slug : null);

    if (sessionId && backendId) {
      isThinkingRef.current = true;
      setIsThinking(true);
      try {
        {
          const st = getRealtimeSttState();
          const spoken = st.lastSpeechAt && Date.now() - st.lastSpeechAt < 15000;
          turnTimingRef.current = { speechEnd: spoken ? st.lastSpeechAt : 0, submitAt: Date.now() };
        }
        // Mock interview: one-time answer id + automatic safe retries (see testAnswerDelivery.ts).
        const answerId = opts?.resend && failedAnswerRef.current ? failedAnswerRef.current.answerId : newAnswerId();
        failedAnswerRef.current = { text, answerId };
        setAnswerDelivery(null);
        earlySpeechRef.current?.handle.stop();
        earlySpeechRef.current = null;
        // TEST: Technical Safety events since the last answer, and whether this answer interrupted Alex.
        lateWordsRef.current = [];
        const safetyEvents = takeSafetyEvents();
        const interrupted = interruptedRef.current;
        interruptedRef.current = null;
        const delivery = await deliverAnswer(
          backendId,
          {
            interview_session_id: sessionId,
            user_answer: text,
            status: "normal",
            input_quality: collectInputQuality(!!turnTimingRef.current?.speechEnd), // evidence only
            // TEST: lines not counted / flagged by the own-voice check (a re-sent answer carries the same list)
            voice_checks: opts?.resend ? lastVoiceChecksRef.current : (lastVoiceChecksRef.current = collectVoiceChecks()),
            safety_events: safetyEvents,
            ...(interrupted ? { interrupted: true, interrupted_line: interrupted.line } : {}),
          },
          answerId,
          (attempt, reason) => setAnswerDelivery({ state: "retrying", attempt: reason === "processing" ? undefined : attempt }),
          (line) => {
            // Alex's spoken line is ready (the rest of his reply is still being written): start his voice.
            if (earlySpeechRef.current || isEndingRef.current) return; // interview ended: stay silent
            if (turnTimingRef.current) turnTimingRef.current.sayAt = Date.now();
            const handle = speakWithSarvam(line, () => {
              lateInterimRef.current = ""; // Alex's voice has started: interruption rules decide from here
              setSpeaking(true);
              logTurnTiming("Sarvam voice");
            });
            handle.done.catch(() => {});
            earlySpeechRef.current = { handle, text: line, matched: false };
          }
        );
        let nextRes: any = null;
        if (isEndingRef.current) stopEarlyVoice(); // ended while Alex was replying
        const early = earlySpeechRef.current;
        if (delivery.ok) {
          failedAnswerRef.current = null;
          setAnswerDelivery(null);
          nextRes = delivery.res;
          if (early && nextRes?.question && String(nextRes.question).trim() === early.text.trim()) {
            early.matched = true;
          } else if (early) {
            // Final reply differs (e.g. end-of-interview confirmation): stop and speak the final reply.
            if (early.handle.hasStarted()) setSpeaking(false);
            early.handle.stop();
            earlySpeechRef.current = null;
            if (turnTimingRef.current) turnTimingRef.current.sayAt = undefined;
          }
          if (turnTimingRef.current) {
            turnTimingRef.current.responseAt = Date.now();
            turnTimingRef.current.server = (delivery.res as any)?.timings;
            if (early?.matched && early.handle.hasStarted()) logTurnTiming();
          }
        } else {
          if (early) {
            if (early.handle.hasStarted()) setSpeaking(false);
            early.handle.stop();
            earlySpeechRef.current = null;
          }
          setAnswerDelivery({ state: "failed" });
          returnSafetyEvents(safetyEvents);
          if (lateWordsRef.current.length && failedAnswerRef.current) {
            // Words said while this answer was failing belong to it: they are re-sent together.
            const extra = lateWordsRef.current.join(" ").replace(/\s+/g, " ").trim();
            failedAnswerRef.current = { ...failedAnswerRef.current, text: `${failedAnswerRef.current.text} ${extra}`.trim() };
            lateWordsRef.current = [];
            logSafety("late_words_kept_with_failed_answer", { words: realWords(extra).length });
          }
        }

        // TEST: mic open while Alex thinks. Words said after this answer was sent join the same answer:
        // the server undoes Alex's last turn and answers the full text. If the learner is still talking when
        // the reply arrives, wait (at most SAFETY.lateWordsHoldMs) for their words before Alex goes on.
        if (delivery.ok && nextRes?.question && !nextRes.is_finished && !isEndingRef.current) {
          const holdUntil = Date.now() + SAFETY.lateWordsHoldMs;
          while (Date.now() < holdUntil && (lateInterimRef.current || (getRealtimeSttState().pending > 0 && lateHeardAtRef.current > 0))) {
            await new Promise((r) => setTimeout(r, 150));
          }
          if (lateInterimRef.current && !lateWordsRef.current.length) lateWordsRef.current.push(lateInterimRef.current);
        }
        lateInterimRef.current = "";
        lateHeardAtRef.current = 0;
        if (delivery.ok && nextRes?.question && !nextRes.is_finished && lateWordsRef.current.length && !isEndingRef.current) {
          const playing = readEarlySpeech();
          {
            // Alex's early voice may already be playing: the learner's words come first, so stop it.
            if (playing) {
              if (playing.handle.hasStarted()) setSpeaking(false);
              playing.handle.stop();
              earlySpeechRef.current = null;
            }
            const extra = lateWordsRef.current.join(" ").replace(/\s+/g, " ").trim();
            lateWordsRef.current = [];
            logSafety("late_words_joined", { words: realWords(extra).length });
            setLog((l) => {
              const copy = l.slice();
              for (let i = copy.length - 1; i >= 0; i--) {
                if (copy[i].who === "me") {
                  copy[i] = { ...copy[i], text: `${copy[i].text} ${cleanSpokenAnswer(extra)}`.trim() };
                  break;
                }
              }
              return copy;
            });
            const cont = await deliverAnswer(
              backendId,
              { interview_session_id: sessionId, user_answer: extra, status: "continuation", safety_events: takeSafetyEvents() },
              newAnswerId(),
              (attempt, reason) => setAnswerDelivery({ state: "retrying", attempt: reason === "processing" ? undefined : attempt })
            );
            setAnswerDelivery(null);
            if (cont.ok && (cont.res as any)?.question) nextRes = cont.res;
            else logSafety("late_words_continuation_failed");
          }
        }
        lateWordsRef.current = [];

        if (nextRes?.silence_timeout_seconds) {
          setSilenceTimeoutSec(nextRes.silence_timeout_seconds);
        }
        if (nextRes && nextRes.question) {
          if (nextRes.sample_tests && nextRes.sample_tests.length) {
            setSampleTests(nextRes.sample_tests);
          } else if (nextRes.question_type && nextRes.question_type !== "coding") {
            setSampleTests([]);
          }
          if (typeof nextRes.hints_used === "number") setHintsUsed(nextRes.hints_used);
          if (Array.isArray(nextRes.stt_terms) && nextRes.stt_terms.length) topicTermsRef.current = nextRes.stt_terms.map(String);
          setLog((l) => {
            const copy = [...l];
            let mi = -1;
            for (let i = copy.length - 1; i >= 0; i--) if (copy[i].who === "me") { mi = i; break; }
            // TEST: background speech / an unclear fragment is not shown as the learner's answer; misheard technical
            // terms and the name come back corrected from the server.
            if (mi >= 0 && nextRes.hide_last_answer) {
              copy.splice(mi, 1);
              noteBackgroundSpeech(); // the "Background noise detected" note shows now, not only later
            }
            else if (mi >= 0 && typeof nextRes.answer_text === "string" && nextRes.answer_text.trim()) copy[mi] = { ...copy[mi], text: nextRes.answer_text };
            return [...copy, { who: "ai", text: nextRes.question, repeat: nextRes.repeat_text || undefined, hidden: !!nextRes.hide_last_answer }];
          });
          setIdx((i) => i + 1);
          setQuestionType(nextRes.question_type || (isCodingQuestion(nextRes.question) ? "coding" : "technical"));
          if (nextRes.is_finished) {
            // Close only after the farewell has finished speaking (no more cut-off goodbyes).
            if (!timeUpRef.current) endReasonRef.current = "ended_by_learner_voice";
            requestEndAfterSpeech();
          }
          return;
        }
      } catch (err) {
        console.error("Error submitting answer to backend dynamic engine:", err);
      } finally {
        setIsThinking(false);
      }
      return;
    }

    // Fallback to local questions
    if (idx === 0) {
      const nextQ = questions[1]?.text || "Can you explain your approach to writing scalable, maintainable code?";
      const transitionText = `Thank you for introducing yourself! Let's start with our first technical question:\n\n${nextQ}`;
      setLog((l) => [...l, { who: "ai", text: transitionText }]);
      setFollowUp(null);
      setIdx(1);
      setQuestionType(isCodingQuestion(nextQ) ? "coding" : "technical");
      return;
    }

    if (!followUp && next.length % 2 === 1 && idx < questions.length - 1) {
      const f = FOLLOWUPS[idx % FOLLOWUPS.length];
      setLog((l) => [...l, { who: "ai", text: f }]);
      setFollowUp(f);
      setQuestionType(isCodingQuestion(f) ? "coding" : "technical");
      return;
    }
    if (idx < questions.length - 1) {
      const nextQ = questions[idx + 1].text;
      setLog((l) => [...l, { who: "ai", text: nextQ }]);
      setFollowUp(null);
      setIdx(idx + 1);
      setQuestionType(isCodingQuestion(nextQ) ? "coding" : "technical");
    } else {
      await handleEndInterview();
    }
  };

  // Candidate has been silent for silenceTimeoutSec: let the backend decide how to react
  // (gentle check-in, offer to move on, or stay quiet while a "give me a minute" wait is running).
  const sendSilence = async () => {
    const backendId = iv.backendId || (iv.slug.length > 20 ? iv.slug : null);
    if (!sessionId || !backendId || isThinkingRef.current || isEndingRef.current) return;
    if (failedAnswerRef.current || answerDeliveryRef.current) return; // an answer is still on its way
    try {
      const res = await submitBackendAnswer(backendId, {
        interview_session_id: sessionId,
        user_answer: "",
        status: "silence",
      });
      if (!res) return;
      if (res.silence_timeout_seconds) setSilenceTimeoutSec(res.silence_timeout_seconds);
      if (res.question) {
        setLog((l) => [...l, { who: "ai", text: res.question, repeat: res.repeat_text || undefined }]);
        if (res.question_type) setQuestionType(res.question_type);
      }
      if (res.is_finished) {
        requestEndAfterSpeech();
      }
    } catch (err) {
      console.warn("Silence check failed:", err);
    }
  };

  const submitLatestRef = useRef(submit);
  submitLatestRef.current = submit;
  useEffect(() => {
    if (isThinking || pendingSubmitsRef.current.length === 0 || failedAnswerRef.current) return;
    const next = pendingSubmitsRef.current.shift();
    if (next) setTimeout(() => submitLatestRef.current(next), 0);
  }, [isThinking]);

  // Live coding coaching: idle check-ins and Run results go to the interviewer (not scored).
  const handleCodingEvent = async (payload: CodingEventPayload) => {
    const backendId = iv.backendId || (iv.slug.length > 20 ? iv.slug : null);
    if (!sessionId || !backendId || isThinkingRef.current || isEndingRef.current) return;
    isThinkingRef.current = true;
    setIsThinking(true);
    try {
      const res = await sendCodingEvent(backendId, sessionId, payload);
      if (typeof res?.hints_used === "number") setHintsUsed(res.hints_used);
      if (res?.question) {
        setLog((l) => [...l, { who: "ai", text: res.question }]);
      }
    } finally {
      setIsThinking(false);
    }
  };

  // Fixed interviewer lines generated on the page (submit reminders); spoken like any AI message.
  const addLocalAiMessage = (text: string, kind?: string) => {
    if (text) setLog((l) => [...l, { who: "ai", text, local: kind || "page" }]);
  };

  // TEST: a fixed Alex line, only between answers (never over the learner, never while Alex speaks or
  // thinks, never while an answer is on its way), at most once per kind per cooldown.
  const trySayLocal = (kind: string, text: string, opts?: { ignoreCooldown?: boolean }): boolean => {
    if (phase !== "live" || isEndingRef.current) return false;
    const last = localSaidAtRef.current[kind] || 0;
    if (!opts?.ignoreCooldown && Date.now() - last < SAFETY.localLineCooldownMs) return false;
    if (speakingNowRef.current || isThinkingRef.current || failedAnswerRef.current || answerDeliveryRef.current) return false;
    if (sttBusy() || getRealtimeSttState().speaking) return false;
    localSaidAtRef.current[kind] = Date.now();
    logSafety("alex_local_line", { kind });
    addLocalAiMessage(text, kind);
    return true;
  };
  const trySayLocalRef = useRef(trySayLocal);
  trySayLocalRef.current = trySayLocal;
  // TEST (own-voice check): words from another voice are not counted; if nothing of the learner's own is left,
  // Alex asks them to answer in their own words (not counted, not in the transcript).
  const draftNowRef = useRef("");
  const lastVoiceChecksRef = useRef<any[]>([]);
  draftNowRef.current = draft;
  useEffect(() => {
    const onOther = () => {
      window.setTimeout(() => {
        if (!draftNowRef.current.trim() && !getRealtimeSttState().speaking)
          trySayLocalRef.current("other_voice", "I think I heard another voice. Could you answer in your own words, please?");
      }, 1500);
    };
    window.addEventListener("vitarka:other-voice", onOther);
    return () => window.removeEventListener("vitarka:other-voice", onOther);
  }, []);
  const lastBackendQuestionRef = useRef<() => string>(() => "");

  // TEST: the last question Alex asked (fixed page lines excluded): repeated by the fast lane.
  // TEST: an answer that couldn't be sent is re-sent automatically every 5 s once the browser is online
  // (same answer id: it is processed once). The Retry button stays for impatient learners.
  useEffect(() => {
    if (answerDelivery?.state !== "failed") return;
    const resend = () => {
      if (isEndingRef.current || !failedAnswerRef.current || isThinkingRef.current || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
      logSafety("answer_auto_resend");
      void submitLatestRef.current(failedAnswerRef.current.text, { resend: true });
    };
    const t = setInterval(resend, 5000);
    window.addEventListener("online", resend);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", resend);
    };
  }, [answerDelivery?.state]);

  // TEST: "repeat" says only the question (not the acknowledgement or the "let's move to ..." part).
  const lastBackendQuestion = () => {
    for (let i = log.length - 1; i >= 0; i--) {
      const e = log[i];
      if (e.who !== "ai" || e.local) continue;
      if (!e.repeat && NOT_A_QUESTION_LINE.test(e.text)) continue; // check-ins, wait and pause lines: repeat the real question
      return e.repeat || questionOnly(e.text);
    }
    return "";
  };

  lastBackendQuestionRef.current = lastBackendQuestion;

  // TEST: fast lane requests answered on the page (repeat, hint). Others are sent to Alex at once.
  const handleFastLane = (kind: FastLaneKind, text: string): boolean => {
    if (kind !== "repeat" && kind !== "hint") return false;
    logSafety("fast_lane", { kind });
    setLog((l) => [...l, { who: "me", text: cleanSpokenAnswer(text) }]);
    if (kind === "repeat") {
      const q = lastBackendQuestion();
      const lead = REPEAT_LEADS[Math.floor(Math.random() * REPEAT_LEADS.length)];
      addLocalAiMessage(q ? `${lead} ${q}` : "Sure, could you tell me what you'd like me to repeat?", "repeat");
    } else {
      addLocalAiMessage(SAFETY_LINES.hint, "hint");
    }
    return true;
  };

  // TEST: words said after the answer was sent but before Alex started speaking join that answer.
  const handleLateWords = (text: string, final = true) => {
    if (!isThinkingRef.current) return;
    if (!final) {
      lateInterimRef.current = text.trim();
      if (text.trim() && !lateHeardAtRef.current) lateHeardAtRef.current = Date.now();
      return;
    }
    lateInterimRef.current = "";
    if (text.trim()) lateWordsRef.current.push(text.trim());
  };

  // TEST: the learner interrupted Alex (real words, not his own, not a listening sound).
  const handleInterrupt = (heard: string): boolean => {
    if (!speakingNowRef.current) return false;
    const line = lastAiMessage;
    logSafety("alex_interrupted", { words: realWords(heard).length, thinking: isThinkingRef.current });
    if (isThinkingRef.current) {
      // Alex's early voice was playing before his reply arrived: stop it; the words join the last answer.
      lateWordsRef.current.push(heard.trim());
      earlySpeechRef.current?.handle.stop();
      earlySpeechRef.current = null;
      setRealtimeSttMuted(false);
      setSpeaking(false);
    } else {
      interruptedRef.current = { line };
      stopAlexRef.current();
    }
    return true;
  };
  // TEST: lower Alex's voice while a possible interruption is checked (early voice or current line).
  const handleDuck = (on: boolean) => {
    if (on) logSafety("alex_voice_lowered");
    if (isThinkingRef.current) earlySpeechRef.current?.handle.setVolume(on ? SAFETY.interruptDuckVolume : 1);
    else duckAlexRef.current(on);
  };

  // TEST: ~10 s of only background sound with nothing said: offer to move on.
  const handleSafetyNet = (): boolean => {
    if (pendingLocalPromptRef.current) return false;
    if (!trySayLocal("safety_net", SAFETY_LINES.safetyNet, { ignoreCooldown: true })) return false;
    pendingLocalPromptRef.current = "safety_net";
    return true;
  };

  // TEST: face/camera and background-noise monitor (lines between answers, timer pause above).
  const sttStatusForSafety = useRealtimeSttStatus();
  const noisyNowRef = useRef(false);
  noisyNowRef.current = !!sttStatusForSafety.noisy;
  useEffect(() => {
    if (phase !== "live") return;
    let netDownSince = 0;
    let multiSince = 0;
    let multiSaid = false;
    let multiGoneSince = 0;
    let multiSaidAt = 0;
    let faceEpisode: null | { kind: "camera" | "face"; said: boolean; since: number } = null;
    let noisySince = 0;
    let noiseWarnedAt = 0;
    let minuteOffered = false;
    const t = setInterval(() => {
      const now = Date.now();
      // Connection back after more than 5 s: if the learner hasn't been answering since it dropped,
      // Alex repeats his question (an answer in progress just continues; a failed answer is re-sent).
      if (sttNetworkDown()) {
        if (!netDownSince) netDownSince = now;
      } else if (netDownSince) {
        const downMs = now - netDownSince;
        const answeredSince = getRealtimeSttState().lastSpeechAt > netDownSince;
        netDownSince = 0;
        logSafety("connection_back", { downMs, answeredSince });
        const q = lastBackendQuestionRef.current();
        if (downMs > 5000 && !answeredSince && q)
          trySayLocalRef.current("reconnected", `We're back. Let me repeat the question: ${q}`, { ignoreCooldown: true });
      }
      // More than one person on camera for 2 s: Alex says so (again each time it happens after clearing).
      if (getFaceState().faces > 1) {
        multiGoneSince = 0;
        if (!multiSince) multiSince = now;
        if (!multiSaid && now - multiSince >= 2000 && now - multiSaidAt >= 20000 &&
            trySayLocalRef.current("multiple_faces", SAFETY_LINES.multipleFaces, { ignoreCooldown: true })) {
          multiSaid = true;
          multiSaidAt = now;
        }
      } else if (multiSince) {
        // Cleared only after 2 s without a second face (one missed detection is not "gone").
        if (!multiGoneSince) multiGoneSince = now;
        if (now - multiGoneSince >= 2000) {
          if (multiSaid) logSafety("multiple_faces_cleared", { ms: now - multiSince });
          multiSince = 0;
          multiSaid = false;
          multiGoneSince = 0;
        }
      }
      const fp = facePause();
      if (fp) {
        if (!faceEpisode || faceEpisode.kind !== fp) faceEpisode = { kind: fp, said: false, since: now };
        if (!faceEpisode.said && trySayLocalRef.current(fp, fp === "camera" ? SAFETY_LINES.camera : SAFETY_LINES.face, { ignoreCooldown: true }))
          faceEpisode.said = true;
      } else if (faceEpisode) {
        logSafety("face_camera_ok", { after: faceEpisode.kind, ms: now - faceEpisode.since });
        faceEpisode = null;
      }
      // Noise is judged only while the learner's turn is open (Alex's own voice must not count).
      const learnerTurn = !speakingNowRef.current && !isThinkingRef.current;
      if (noisyNowRef.current && learnerTurn) {
        if (!noisySince) noisySince = now;
        if (!noiseWarnedAt && now - noisySince >= SAFETY.noiseWarnAfterMs) {
          if (trySayLocalRef.current("noise", SAFETY_LINES.noise)) noiseWarnedAt = now;
        } else if (noiseWarnedAt && !minuteOffered && now - noiseWarnedAt >= SAFETY.noiseTakeMinuteAfterMs) {
          if (trySayLocalRef.current("noise_minute", SAFETY_LINES.noiseMinute)) {
            minuteOffered = true;
            pendingLocalPromptRef.current = "noise_minute";
            noisePauseRef.current = true;
            logSafety("timer_paused", { reason: "noise" });
          }
        }
      } else if (!noisyNowRef.current && noisySince) {
        if (noiseWarnedAt) logSafety("noise_cleared", { ms: now - noisySince });
        noisySince = 0;
        noiseWarnedAt = 0;
        minuteOffered = false;
        noisePauseRef.current = false;
      }
    }, 500);
    return () => clearInterval(t);
  }, [phase]);

  // TEST: rejoin within 10 minutes (refresh, browser crash, long drop). The server keeps the interview.
  const [resume, setResume] = useState<ResumeState | null>(null);
  const totalSecondsRef = useRef((iv.minutes || 30) * 60);
  const leftNowRef = useRef(left);
  leftNowRef.current = left;
  useEffect(() => {
    const backendId = iv.backendId || (iv.slug.length > 20 ? iv.slug : null);
    if (phase !== "lobby" || !backendId) return;
    let alive = true;
    fetchResumeState(backendId).then((r) => {
      if (alive) setResume(r?.resumable ? r : null);
    });
    return () => {
      alive = false;
    };
  }, [phase, iv.backendId, iv.slug]);
  const handleResume = () => {
    if (!resume?.interview_session_id) return;
    setSessionId(resume.interview_session_id);
    if (resume.submission_id !== undefined) setSubmissionId(String(resume.submission_id));
    const total = (resume.duration_minutes || iv.minutes || 30) * 60;
    totalSecondsRef.current = total;
    setLeft(Math.max(30, total - (resume.elapsed_seconds || 0)));
    const restored = (resume.log || []).map((m) => ({ who: m.who, text: m.text }));
    let lastQ = "";
    for (let i = restored.length - 1; i >= 0; i--) if (restored[i].who === "ai") { lastQ = restored[i].text; break; }
    setLog([
      ...restored,
      { who: "ai", text: lastQ ? `Welcome back. Let's continue. ${lastQ}` : "Welcome back. Let's continue.", local: "rejoin" },
    ]);
    setQuestionType(resume.question_type || "behavioral");
    logSafety("rejoined", { secondsAway: resume.seconds_since_seen ?? null });
    setResume(null);
    setPhase("live");
  };
  useEffect(() => {
    const backendId = iv.backendId || (iv.slug.length > 20 ? iv.slug : null);
    if (phase !== "live" || !sessionId || !backendId) return;
    const beat = () =>
      sendHeartbeat(backendId, {
        interview_session_id: sessionId,
        elapsed_seconds: Math.max(0, totalSecondsRef.current - leftNowRef.current),
      });
    beat();
    const t = setInterval(beat, SAFETY.heartbeatMs);
    return () => clearInterval(t);
  }, [phase, sessionId]);

  const q = questions[idx] || questions[0];

  if (showReport) {
    // TEST: "View report" from the interview list: the latest finished attempt's report.
    return (
      <Shell title={`Test · ${iv.name}`}>
        <SavedReport
          interviewId={iv.backendId || iv.slug}
          sessionId={reportSession}
          interviewName={iv.name}
          onPractiseAgain={() => navigate({ to: "/test-mock-interview/$slug", params: { slug: iv.slug }, search: { report: false } })}
          onBack={() => navigate({ to: "/test-mock-interviews" })}
        />
      </Shell>
    );
  }

  if (phase === "lobby") {
    return (
      <>
        <Lobby
          iv={iv}
          mic={mic}
          cam={cam}
          setMic={setMic}
          setCam={setCam}
          onStart={handleStart}
          isStarting={isStarting}
          resume={resume}
          onResume={handleResume}
          availableInterviews={quota ? quota.available_interviews : 3}
          onOpenBuyModal={() => {
            setBuyModalNote(null);
            setIsBuyModalOpen(true);
          }}
        />
        <BuyMockInterviewsModal
          open={isBuyModalOpen}
          onOpenChange={setIsBuyModalOpen}
          quota={quota}
          initialNote={buyModalNote}
          onSuccess={(updated) => {
            setQuota(updated);
          }}
        />
      </>
    );
  }

  if (phase === "done") {
    // TEST: scoring and the report are switched off (they come back in later phases).
    const practiseAgain = () => {
      isEndingRef.current = false;
      setIsGeneratingReport(false);
      setPhase("lobby");
      setIdx(0);
      setAnswers([]);
      setLog([]);
      setFollowUp(null);
      setSessionId(null);
      setSubmissionId(null);
      setBackendReportData(null);
      setSavedReport(null);
      setQuestionType("behavioral");
      setLeft((iv.minutes || 30) * 60);
    };
    const hasBackend = !!sessionId && !!(iv.backendId || iv.slug.length > 20);
    const conversation = (
      <>
        <h2 className="mt-10 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Conversation</h2>
        <div className="mt-3 flex flex-col gap-3">
          {log.length === 0 ? (
            <p className="text-sm text-muted-foreground">No conversation recorded.</p>
          ) : (
            log.map((m, k) => (
              <div
                key={k}
                className={`rounded-lg border px-4 py-3 text-sm leading-relaxed ${m.who === "ai" ? "bg-muted/40" : "bg-background"}`}
              >
                <div className="mb-1 text-xs font-semibold text-muted-foreground">{m.who === "ai" ? "Alex" : "You"}</div>
                <div className="whitespace-pre-wrap">{m.text}</div>
              </div>
            ))
          )}
        </div>
      </>
    );
    // Interviews without scored topics (no blueprint): the simple end screen.
    const simpleEnd = (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="text-2xl font-semibold">Session complete</h1>
        <p className="mt-2 text-sm text-muted-foreground">This interview has no technical topics to score.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={practiseAgain} disabled={isGeneratingReport}>Practise again</Button>
          <Button variant="outline" onClick={() => navigate({ to: "/test-mock-interviews" })}>
            Back to test interviews
          </Button>
        </div>
        {conversation}
      </div>
    );
    return (
      <Shell title={`Test · ${iv.name}`}>
        {hasBackend ? (
          <>
            <TopicReport
              interviewId={iv.backendId || iv.slug}
              sessionId={sessionId as string}
              interviewName={iv.name}
              log={log}
              onPractiseAgain={practiseAgain}
              onBack={() => navigate({ to: "/test-mock-interviews" })}
              fallback={simpleEnd}
            />
            {/* TEST only: the generated questions and checker results, for review */}
            <div className="mx-auto max-w-[1240px] px-6 pb-12">
              <GeneratedQuestions interviewId={iv.backendId || iv.slug} sessionId={sessionId as string} />
            </div>
          </>
        ) : (
          simpleEnd
        )}
      </Shell>
    );
  }

  return (
    <LiveRoom
      title={iv.name}
      left={left}
      log={log}
      speaking={speaking}
      isThinking={isThinking}
      questionType={questionType}
      mic={mic}
      setMic={setMic}
      cam={cam}
      setCam={setCam}
      draft={draft}
      setDraft={setDraft}
      submit={submit}
      onSilence={sendSilence}
      silenceTimeoutSec={silenceTimeoutSec}
      onCodingEvent={handleCodingEvent}
      sampleTests={sampleTests}
      hintsUsed={hintsUsed}
      onLocalAiMessage={addLocalAiMessage}
      onFastLane={handleFastLane}
      onLateWords={handleLateWords}
      onInterrupt={handleInterrupt}
      onDuck={handleDuck}
      onSafetyNet={handleSafetyNet}
      answerDelivery={answerDelivery}
      onRetryAnswer={() => {
        if (failedAnswerRef.current) void submit(failedAnswerRef.current.text, { resend: true });
      }}
      pendingCodeRef={pendingCodeRef}
      onEnd={handleEndInterview}
      progress={`Question ${idx + 1} of ${questions.length} · ${q.skill}`}
      endRef={endRef}
    />
  );
}

function LiveRoom(p: {
  title: string;
  left: number;
  log: { who: "ai" | "me"; text: string }[];
  speaking: boolean;
  isThinking?: boolean;
  questionType?: string;
  mic: boolean;
  setMic: (v: boolean) => void;
  cam: boolean;
  setCam: (v: boolean) => void;
  draft: string;
  setDraft: (v: string | ((prev: string) => string)) => void;
  submit: (override?: string) => void;
  onSilence?: () => void;
  silenceTimeoutSec?: number;
  onCodingEvent?: (payload: CodingEventPayload) => void | Promise<void>;
  sampleTests?: { input: string; expected_output: string }[];
  hintsUsed?: number;
  onLocalAiMessage?: (text: string) => void;
  // TEST: Technical Safety hooks (see InterviewScreen)
  onFastLane?: (kind: FastLaneKind, text: string) => boolean;
  onLateWords?: (text: string, final?: boolean) => void;
  onInterrupt?: (heard: string) => boolean;
  onDuck?: (on: boolean) => void;
  onSafetyNet?: () => boolean;
  answerDelivery?: null | { state: "retrying" | "failed"; attempt?: number };
  onRetryAnswer?: () => void;
  pendingCodeRef?: React.MutableRefObject<() => string | null>;
  onEnd: () => void;
  progress: string;
  endRef: React.RefObject<HTMLDivElement | null>;
}) {
  const streamRef = useRef<MediaStream | null>(null);
  const [chat, setChat] = useState(true);
  const [camErr, setCamErr] = useState(false);
  const [codeMode, setCodeMode] = useState(false);
  const [lang, setLang] = useState<keyof typeof LANGS>(() => detectDefaultLang(p.title));
  const [code, setCode] = useState<Record<string, string>>({});
  const [micLevel, setMicLevel] = useState(0);
  const sttStatus = useRealtimeSttStatus();
  // Mock interview: release the mic and the transcription connection when the mic is off or on leaving.
  useEffect(() => {
    if (!p.mic) closeRealtimeStt();
  }, [p.mic]);
  useEffect(() => () => closeRealtimeStt(), []);

  // The code editor is for typing only: speech is never written into it. While the editor is open,
  // speech goes to the interviewer as conversation (sent together with the current code).
  const dictateToEditor = false;
  const [editorDictationStatus, setEditorDictationStatus] = useState<"idle" | "listening" | "captured">("idle");
  const [dictatedVoiceSnippet, setDictatedVoiceSnippet] = useState("");
  const editorBaseBeforeVoiceRef = useRef<string | null>(null);

  const [isPolishing, setIsPolishing] = useState(false);
  const [autoPolish] = useState(true);
  const autoPolishRef = useRef(autoPolish);
  useEffect(() => {
    autoPolishRef.current = autoPolish;
  }, [autoPolish]);

  const codeModeRef = useRef(codeMode);
  useEffect(() => {
    codeModeRef.current = codeMode;
  }, [codeMode]);

  const dictateToEditorRef = useRef(dictateToEditor);
  useEffect(() => {
    dictateToEditorRef.current = dictateToEditor;
  }, [dictateToEditor]);

  const langRef = useRef(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const codeRef = useRef(code);
  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  const autoOpenedForRef = useRef<string>("");
  const wasAutoOpenedRef = useRef<boolean>(false);

  const [liveSpokenText, setLiveSpokenText] = useState("");
  const [sttAnswerError, setSttAnswerError] = useState("");
  const [isSilentCountdown, setIsSilentCountdown] = useState(false);
  const spokenAccumulatorRef = useRef("");
  const silenceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isMountedRef = useRef(true);

  const recRef = useRef<any>(null);
  const aiSpeakingCooldownRef = useRef(0);
  const lastAiTextRef = useRef("");
  // Last moment the candidate did anything (spoke, typed, edited code) or the AI finished speaking.
  const lastActivityRef = useRef(Date.now());
  const markActivity = () => {
    lastActivityRef.current = Date.now();
  };
  const routeCodeModeSpeechRef = useRef<(spoken: string) => void>(() => {});
  // Submit tracking for the current coding problem.
  const lastSubmittedCodeRef = useRef<string | null>(null);
  const lastRunRef = useRef<null | { code: string; allPassed: boolean; failKey: string; summary: any }>(null);
  const remindersShownRef = useRef({ pass: false, final: false });
  const pendingMoveOnRef = useRef<string | null>(null);
  // Returns true when a code-mode message was handled here (done -> auto-submit, move on -> ask first).
  const handleCodeModeMessageRef = useRef<(text: string) => boolean>(() => false);
  const isListeningRef = useRef(false);

  const submitRef = useRef(p.submit);
  useEffect(() => {
    submitRef.current = p.submit;
  }, [p.submit]);

  const micRef = useRef(p.mic);
  useEffect(() => {
    micRef.current = p.mic;
  }, [p.mic]);

  const thinkingRef = useRef(p.isThinking);
  useEffect(() => {
    thinkingRef.current = p.isThinking;
  }, [p.isThinking]);

  const liveProps = useRef(p);
  liveProps.current = p;
  const speakingRef = useRef(p.speaking);
  useEffect(() => {
    speakingRef.current = p.speaking;
  }, [p.speaking]);
  // Mock interview: an answer is still being delivered -> hold silence and coding idle check-ins.
  const answerDeliveryLiveRef = useRef(p.answerDelivery);
  answerDeliveryLiveRef.current = p.answerDelivery;
  // TEST: final words heard while Alex speaks (possible interruption)
  const bargeFinalRef = useRef("");
  const alexTurnOpenRef = useRef(false);
  const interruptedNowRef = useRef(false);
  const liveSpokenTextRef = useRef("");
  liveSpokenTextRef.current = liveSpokenText;

  // TEST: lower Alex's voice after ~0.5 s of the learner's voice while he speaks; back to normal after
  // 1.5 s of quiet if it was a false alarm (cough, chair, his own echo).
  useEffect(() => {
    if (!p.speaking || !LISTEN_DURING_ALEX) return;
    let voiceSince = 0;
    let quietSince = 0;
    let ducked = false;
    const t = setInterval(() => {
      const st = getRealtimeSttState();
      const now = Date.now();
      if (st.speaking) {
        quietSince = 0;
        if (!voiceSince) voiceSince = now;
        if (!ducked && now - voiceSince >= SAFETY.interruptMinVoiceMs) {
          ducked = true;
          p.onDuck?.(true);
        }
      } else {
        voiceSince = 0;
        if (ducked) {
          if (!quietSince) quietSince = now;
          if (now - quietSince >= 1500) {
            ducked = false;
            p.onDuck?.(false);
            logSafety("interrupt_false_alarm");
          }
        }
      }
    }, 100);
    return () => {
      clearInterval(t);
      if (ducked) p.onDuck?.(false);
    };
  }, [p.speaking]);

  // TEST: 10-second safety net. Only background sound (no new words) and nothing said for this
  // question: Alex asks once whether to move on.
  const safetyNetAskedForRef = useRef("");
  useEffect(() => {
    let bgSince = 0;
    const t = setInterval(() => {
      if (p.speaking || p.isThinking || codeModeRef.current || answerDeliveryLiveRef.current || !p.mic) {
        bgSince = 0;
        return;
      }
      const st = getRealtimeSttState();
      const saidSomething = !!(spokenAccumulatorRef.current.trim() || liveSpokenTextRef.current.trim());
      if (st.noiseConfirmed && !saidSomething) {
        if (!bgSince) bgSince = Date.now();
        const q = lastAiTextRef.current;
        if (Date.now() - bgSince >= SAFETY.backgroundSafetyNetMs && safetyNetAskedForRef.current !== q) {
          if (p.onSafetyNet?.()) {
            safetyNetAskedForRef.current = q;
            logSafety("safety_net_asked", { backgroundMs: Date.now() - bgSince });
          }
        }
      } else bgSince = 0;
    }, 500);
    return () => clearInterval(t);
  }, [p.speaking, p.isThinking, p.mic]);

  // Audio level monitoring
  useEffect(() => {
    if (!p.mic || !navigator.mediaDevices?.getUserMedia) {
      setMicLevel(0);
      return;
    }
    let raf = 0,
      stream: MediaStream | null = null,
      ctx: AudioContext | null = null,
      alive = true;
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((s) => {
        if (!alive) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        ctx.createMediaStreamSource(s).connect(an);
        const buf = new Uint8Array(an.fftSize);
        const tick = () => {
          an.getByteTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) {
            const x = (v - 128) / 128;
            sum += x * x;
          }
          setMicLevel(Math.sqrt(sum / buf.length) * 3);
          raf = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch(() => setMicLevel(0));
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close();
    };
  }, [p.mic]);

  // Answer completion (shared by speech results and by an interruption of Alex, after which the learner
  // may already have stopped talking). TEST: fast lane included.
  const scheduleAnswerCompletion = (fullSpoken: string) => {
          setLiveSpokenText(fullSpoken);
          setIsSilentCountdown(true);

          // Mock interview: answer completion. A 700 ms pause only ends an audio SEGMENT; the answer
          // ends after a wait without speech (2 s short / 2.5 s longer / 3 s if it sounds unfinished, see
          // testAnswerWait.ts) AND once every committed segment has its final transcript. A failed
          // segment blocks auto-submit (no silently shortened answers).
          if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
          // TEST: fast lane. A short request ("repeat that", "skip", "...that's it") acts after ~1 s.
          const fast = classifyFastLane(fullSpoken);
          const wait = fast ? { ms: SAFETY.fastLaneWaitMs, rule: "fixed" as const } : answerWait(fullSpoken);
          // TEST safety cap: once the words stop changing, the answer is sent at most this long after the
          // normal wait, even if speech-to-text still reports sound / an open segment / a pending transcript.
          const wordsAt = Date.now();
          const capMs = wait.ms + 6000;
          let blockedBy = "";
          const noteBlock = (why: string) => {
            if (why !== blockedBy) console.info(`[Vitarka] answer waiting: ${why}`);
            blockedBy = why;
          };
          const finishAnswer = () => {
            if (!isMountedRef.current) return;
            const st = getRealtimeSttState();
            const quietMs = Date.now() - st.lastSpeechAt;
            const overdue = Date.now() - wordsAt > capMs;
            if (overdue && blockedBy) {
              console.warn(`[Vitarka] answer sent by the safety cap (was waiting: ${blockedBy})`);
              logSafety("answer_cap_submit", { waiting: blockedBy });
            }
            if (!overdue && (st.speaking || quietMs < wait.ms)) {
              if (st.speaking) noteBlock("sound still heard");
              silenceTimerRef.current = setTimeout(finishAnswer, st.speaking ? 300 : wait.ms - quietMs);
              return;
            }
            if (!overdue && (st.pending > 0 || st.checking)) {
              noteBlock(st.checking ? "checking the last sound" : `${st.pending} transcript(s) pending`);
              silenceTimerRef.current = setTimeout(finishAnswer, 200);
              return;
            }
            // Long-answer fix: never send while part of the answer is still being spoken (an open segment),
            // unless a check already showed that the remaining sound is background noise.
            if (!overdue && st.openSegment && !st.noiseConfirmed) {
              noteBlock("a segment is still open");
              if (localStorage.getItem("vitarkaDebug") === "1") console.info("[Vitarka STT] answer not sent yet: a segment is still open");
              silenceTimerRef.current = setTimeout(finishAnswer, 300);
              return;
            }
            if (st.failedSegments > 0) {
              if (localStorage.getItem("vitarkaDebug") === "1") console.warn("[Vitarka STT] not auto-submitting: part of the answer could not be transcribed");
              noteSttFailure(); // evidence only
              resetRealtimeSttAnswer();
              setIsSilentCountdown(false);
              setSttAnswerError("Part of your answer couldn't be transcribed. Say it again, or press Send to submit what's shown.");
              return;
            }
            const textToSubmit =
              spokenAccumulatorRef.current.trim() || fullSpoken.trim();
            spokenAccumulatorRef.current = "";
            setLiveSpokenText("");
            setIsSilentCountdown(false);
            if (
              textToSubmit &&
              !thinkingRef.current &&
              !speakingRef.current &&
              Date.now() >= aiSpeakingCooldownRef.current
            ) {
              if (localStorage.getItem("vitarkaDebug") === "1")
                console.info(
                  "[Vitarka STT] submitting answer:", textToSubmit.length, "chars;",
                  `quiet ${quietMs} ms, background noise ${st.noiseConfirmed ? "confirmed" : "no"}, open segment ${st.openSegment ? "yes (noise, kept and transcribed on pause)" : "no"}`
                );
              resetRealtimeSttAnswer();
              noteAnswerWait(wait);
              const fl = classifyFastLane(textToSubmit);
              if (fl) logSafety("fast_lane_detected", { kind: fl.kind, words: fl.words });
              if (fl && p.onFastLane?.(fl.kind, textToSubmit)) return; // answered on the page (repeat, hint)
              submitRef.current(textToSubmit);
            } else if (textToSubmit) {
              console.warn("[Vitarka] answer not sent: Alex is still speaking or thinking", {
                thinking: thinkingRef.current,
                speaking: speakingRef.current,
              });
            }
          };
          // Count the wait from the end of speech, not from when a (possibly slow) transcript arrived.
          silenceTimerRef.current = setTimeout(
            finishAnswer,
            Math.max(150, wait.ms - (Date.now() - getRealtimeSttState().lastSpeechAt))
          );
  };
  const scheduleAnswerCompletionRef = useRef(scheduleAnswerCompletion);
  scheduleAnswerCompletionRef.current = scheduleAnswerCompletion;

  const stopListening = useCallback(() => {
    if (recRef.current) {
      try {
        recRef.current.abort();
      } catch {}
      recRef.current = null;
    }
    isListeningRef.current = false;
  }, []);

  const startListening = useCallback(() => {
    const alexBusy = p.speaking || speakingRef.current || p.isThinking || thinkingRef.current;
    if (!p.mic || (alexBusy && !LISTEN_DURING_ALEX) || !isMountedRef.current) {
      return;
    }
    if (Date.now() < aiSpeakingCooldownRef.current) {
      const waitMs = Math.max(50, aiSpeakingCooldownRef.current - Date.now());
      setTimeout(() => {
        if (isMountedRef.current && p.mic && !speakingRef.current && !thinkingRef.current) {
          startListening();
        }
      }, waitMs);
      return;
    }

    // Mock interview: OpenAI realtime transcription (same interface as the browser's SpeechRecognition).
    const SpeechRec = RealtimeSttRecognition;

    // TEST fix: one listener at a time. Listening during Alex calls this from several effects; replacing a
    // listener that is still starting aborted it, its "end" started another, which aborted the next...
    // a loop that cleared the learner's audio every 300 ms (heard, never transcribed, never sent).
    if (recRef.current) return;

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        if (recRef.current !== rec) return;
        isListeningRef.current = true;
      };

      rec.onresult = (ev: any) => {
        if (recRef.current !== rec) return; // an old listener: ignore
        // Refs only: this handler lives as long as the recognition session, which (with listening during
        // Alex) usually starts while Alex is speaking, so the `p` captured here would stay "speaking".
        const alexSpeaking = speakingRef.current;
        const alexThinking = thinkingRef.current;
        if (alexSpeaking || alexThinking || Date.now() < aiSpeakingCooldownRef.current) {
          if (!LISTEN_DURING_ALEX || codeModeRef.current) return;
          // TEST: Technical Safety. While Alex speaks: a real interruption stops him. While he thinks:
          // late words join the answer just sent. Alex's own voice and listening sounds never count.
          let fin = "";
          let inter = "";
          for (let i = ev.resultIndex; i < ev.results.length; ++i) {
            const item = ev.results[i];
            const t = item[0]?.transcript || "";
            if (item.isFinal) fin += " " + t;
            else inter += " " + t;
          }
          const alexLine = lastAiTextRef.current || "";
          if (alexSpeaking) {
            if (alexThinking) liveProps.current.onLateWords?.("", false); // early voice playing: clear the hold
            if (fin.trim()) bargeFinalRef.current = `${bargeFinalRef.current} ${fin}`.trim();
            const heard = `${bargeFinalRef.current} ${inter}`.trim();
            if (!heard || isLikelyEcho(heard, alexLine) || isListeningSound(heard)) return;
            const own = new Set(realWords(alexLine));
            const fresh = realWords(heard).filter((w) => !own.has(w));
            if (fresh.length >= SAFETY.interruptMinWords && liveProps.current.onInterrupt?.(heard)) {
              // Keep what was already said (final words); the rest arrives as the answer continues.
              spokenAccumulatorRef.current = alexThinking ? "" : bargeFinalRef.current;
              bargeFinalRef.current = "";
              interruptedNowRef.current = !alexThinking;
              markActivity();
              if (!alexThinking && heard) scheduleAnswerCompletionRef.current(heard);
            }
            return;
          }
          if (alexThinking) {
            // Words still being said (interim) hold Alex's reply until they are final.
            const live = inter.trim();
            const liveOk = live && !isLikelyEcho(live, alexLine) && !isFillerOnly(live) && !isListeningSound(live) && realWords(live).length >= 1;
            liveProps.current.onLateWords?.(liveOk ? live : "", false);
            if (fin.trim()) {
              if (isLikelyEcho(fin, alexLine) || isFillerOnly(fin) || isListeningSound(fin)) return;
              if (realWords(fin).length >= 1) liveProps.current.onLateWords?.(fin.trim(), true);
            }
          }
          return;
        }

        markActivity(); // keeps the silence check-in from firing while the candidate is talking
        setSttAnswerError("");
        let newFinal = "";
        let interim = "";

        for (let i = ev.resultIndex; i < ev.results.length; ++i) {
          const item = ev.results[i];
          const text = item[0]?.transcript || "";
          if (item.isFinal) {
            newFinal += " " + text;
          } else {
            interim += " " + text;
          }
        }

        if (newFinal.trim()) {
          spokenAccumulatorRef.current = (
            spokenAccumulatorRef.current +
            " " +
            newFinal.trim()
          ).trim();
        }

        const fullSpoken = (
          spokenAccumulatorRef.current +
          " " +
          interim.trim()
        ).trim();

        const inEditorDictation = codeModeRef.current && dictateToEditorRef.current;

        // FIX 2: "please end the test" at any point (also while the code editor is open) is sent to
        // Alex right away, instead of waiting or being typed into the editor.
        if (isEndCommand(fullSpoken)) {
          if (inEditorDictation && editorBaseBeforeVoiceRef.current !== null) {
            // Undo any of these words already typed into the editor.
            const currentLang = langRef.current;
            const base = editorBaseBeforeVoiceRef.current;
            setCode((c) => ({ ...c, [currentLang]: base || LANGS[currentLang].starter }));
            editorBaseBeforeVoiceRef.current = null;
          }
          if (!newFinal.trim()) return; // wait for the final words before sending
          if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
          spokenAccumulatorRef.current = "";
          setLiveSpokenText("");
          setIsSilentCountdown(false);
          setDictatedVoiceSnippet("");
          setEditorDictationStatus("idle");
          // Sent in a clear form, so the backend also catches mishearings like "please and the test".
          submitRef.current("Please end the test.");
          return;
        }

        // Require at least 2 words or 6 characters to prevent background clicks/noise from triggering.
        // FIX 1: a single recognised word ("yes", "no", "eight") is also accepted once it is final,
        // unless it is only a filler sound ("um", "hmm"). Editor dictation keeps the original rule.
        const words = fullSpoken.split(/\s+/).filter(Boolean);
        const singleFinalWord =
          !inEditorDictation && !!spokenAccumulatorRef.current.trim() && !isFillerOnly(spokenAccumulatorRef.current);
        if (words.length >= 2 || fullSpoken.length >= 6 || singleFinalWord) {
          // If Code Editor is active and Dictation to Editor is turned on, populate editor in real-time
          if (codeModeRef.current && dictateToEditorRef.current) {
            const currentLang = langRef.current;
            const currentCode = codeRef.current[currentLang] ?? LANGS[currentLang].starter;
            const isUntouchedStarter =
              !codeRef.current[currentLang] || currentCode.trim() === LANGS[currentLang].starter.trim();

            if (editorBaseBeforeVoiceRef.current === null) {
              editorBaseBeforeVoiceRef.current = isUntouchedStarter ? "" : currentCode.trim();
            }

            const formattedVoice = formatSpokenQuery(fullSpoken, currentLang);
            const newEditorContent = editorBaseBeforeVoiceRef.current
              ? `${editorBaseBeforeVoiceRef.current}\n${formattedVoice}`
              : formattedVoice;

            setCode((c) => ({ ...c, [currentLang]: newEditorContent }));
            setEditorDictationStatus("listening");
            setDictatedVoiceSnippet(fullSpoken);

            // In Code Editor mode: Silence does NOT auto-submit!
            // It commits the current spoken buffer to the editor after 2s of silence so the candidate can edit typos.
            if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
            const commitDictation = () => {
              if (!isMountedRef.current) return;
              // Mock interview: never commit while the learner still talks or a segment is being transcribed.
              if (sttBusy()) {
                silenceTimerRef.current = setTimeout(commitDictation, 300);
                return;
              }
              spokenAccumulatorRef.current = "";
              editorBaseBeforeVoiceRef.current = null;
              setEditorDictationStatus("captured");
              setDictatedVoiceSnippet("");

              // Auto-Polish on silence after 2 seconds if enabled
              if (
                autoPolishRef.current &&
                newEditorContent &&
                newEditorContent.trim() !== LANGS[currentLang].starter.trim()
              ) {
                triggerPolishRef.current(newEditorContent);
              }
            };
            silenceTimerRef.current = setTimeout(commitDictation, 2000);
            return;
          }

          scheduleAnswerCompletionRef.current(fullSpoken);
        } else if (fullSpoken) {
          if (codeModeRef.current && dictateToEditorRef.current) {
            setDictatedVoiceSnippet(fullSpoken);
          } else {
            setLiveSpokenText(fullSpoken);
          }
        }
      };

      rec.onerror = (err: any) => {
        if (err.error === "no-speech") return;
        if (err.error === "not-allowed" || err.error === "service-not-allowed") {
          isListeningRef.current = false;
        }
      };

      rec.onend = () => {
        if (recRef.current !== rec) return; // stopped on purpose (stopListening): no restart from here
        recRef.current = null;
        isListeningRef.current = false;
        const alexIdle = () => LISTEN_DURING_ALEX || (!speakingRef.current && !thinkingRef.current);
        if (isMountedRef.current && micRef.current && alexIdle()) {
          setTimeout(() => {
            if (isMountedRef.current && micRef.current && alexIdle()) {
              startListening();
            }
          }, 300);
        }
      };

      recRef.current = rec; // set before start(): a synchronous end must see itself as current
      rec.start();
    } catch (e) {
      console.warn("Could not start speech recognition:", e);
      recRef.current = null;
      isListeningRef.current = false;
    }
  }, [p.mic, p.speaking, p.isThinking]);

  // Speech recognition lifecycle (test interview):
  // - Mic off -> stop listening and clear buffers.
  // - Alex speaking or thinking -> keep the speech-to-text session but MUTE it (no audio sent) and clear buffers.
  // - Alex done -> unmute immediately (short guard inside speech-to-text); no restart, no extra cooldown.
  useEffect(() => {
    isMountedRef.current = true;
    if (!p.mic || p.speaking || p.isThinking) {
      if (!p.mic) stopListening();
      else if (LISTEN_DURING_ALEX) {
        // TEST: keep listening while Alex thinks (late words) and speaks (interruptions).
        setRealtimeSttMuted(false);
        if (!isListeningRef.current) startListening();
      } else setRealtimeSttMuted(true);
      alexTurnOpenRef.current = true;
      bargeFinalRef.current = "";
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      spokenAccumulatorRef.current = "";
      editorBaseBeforeVoiceRef.current = null;
      setLiveSpokenText("");
      setIsSilentCountdown(false);
      setDictatedVoiceSnippet("");
      if (p.speaking || p.isThinking) {
        setEditorDictationStatus("idle");
        resetRealtimeSttAnswer();
        setSttAnswerError("");
      }
    } else {
      // TEST: Alex's turn ended normally: start the learner's answer clean (no leftovers from his own
      // voice picked up while listening). After an interruption the learner's words are kept.
      if (alexTurnOpenRef.current && !interruptedNowRef.current) {
        resetRealtimeSttAnswer();
        // Listening stayed on during Alex: close whatever was picked up during his turn (kept, transcribed,
        // not part of the answer) and restart voice detection, exactly like the real interview's unmute.
        setRealtimeSttMuted(true);
      }
      alexTurnOpenRef.current = false;
      interruptedNowRef.current = false;
      aiSpeakingCooldownRef.current = 0; // the speaker-tail guard is handled by speech-to-text (RESUME_GUARD_MS)
      setRealtimeSttMuted(false); // no-op if Alex's speech end already unmuted
      if (!isListeningRef.current) startListening(); // first start, or after the session ended
    }
  }, [p.mic, p.speaking, p.isThinking, startListening, stopListening]);

  const videoRef = (el: HTMLVideoElement | null) => {
    if (el && streamRef.current && el.srcObject !== streamRef.current) {
      el.srcObject = streamRef.current;
    }
  };

  useEffect(() => {
    let stream: MediaStream | null = null;
    if (!p.cam) setCameraState("off", "live_toggle"); // TEST: Alex asks to turn it back on (between answers)
    if (p.cam && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ video: true })
        .then((s) => {
          stream = s;
          streamRef.current = s;
          setCamErr(false);
          setCameraState("ok", "live");
          s.getVideoTracks().forEach((track) => track.addEventListener("ended", () => setCameraState("off", "track_ended")));
          document.querySelectorAll<HTMLVideoElement>("video[data-self]").forEach((v) => {
            v.srcObject = s;
          });
        })
        .catch((err) => {
          setCamErr(true);
          setCameraState("blocked", String(err?.name || "live_error"));
        });
    }
    return () => {
      stream?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [p.cam]);

  // TEST: face detection on the learner's own video while the camera is on.
  useEffect(() => {
    if (!p.cam) return;
    const selfVideo = () => {
      const vids = Array.from(document.querySelectorAll<HTMLVideoElement>("video[data-self]"));
      return vids.find((v) => v.videoWidth > 0 && v.readyState >= 2) || vids[0] || null;
    };
    const stopFace = startFaceWatch(selfVideo);
    const stopLips = startLipWatch(selfVideo); // TEST: lip check (was the learner's mouth moving while speech was heard?)
    return () => {
      stopFace();
      stopLips();
    };
  }, [p.cam]);

  const lastAi = p.log.map((m) => m.who).lastIndexOf("ai");
  const lastAiText = lastAi >= 0 ? p.log[lastAi].text : "";
  lastAiTextRef.current = lastAiText;

  // Automatically open the code editor whenever a question asks to write code
  useEffect(() => {
    if (!lastAiText) return;
    if (autoOpenedForRef.current === lastAiText) return;

    autoOpenedForRef.current = lastAiText;
    const isCoding = p.questionType === "coding" || isCodingQuestion(lastAiText);

    if (isCoding) {
      wasAutoOpenedRef.current = true;
      const appropriateLang = detectLangFromContext(lastAiText, p.title);
      setLang(appropriateLang);
      setCodeMode(true);
    } else if (wasAutoOpenedRef.current) {
      wasAutoOpenedRef.current = false;
      setCodeMode(false);
    }
  }, [lastAiText, p.questionType, p.title]);

  const currentQuestionView = (compact: boolean) => (
    <div
      className={`${compact ? "flex-1 min-h-0" : "max-h-[340px]"} space-y-3 overflow-y-auto pr-2 [scrollbar-width:none]`}
    >
      <div className="space-y-2">
        <div className="text-xs font-medium text-[#f59e42]">Vitarka AI</div>
        <p
          className={`${compact ? "text-sm" : "text-[16px] md:text-lg"} leading-relaxed text-foreground`}
        >
          {lastAiText ? <SpokenText text={lastAiText} /> : "Connecting to interviewer..."}
          {p.speaking && (
            <span className="ml-0.5 inline-block h-4 w-2 translate-y-0.5 animate-pulse bg-[#f59e42]" />
          )}
        </p>
      </div>
      <div ref={p.endRef} />
    </div>
  );

  const camera = (
    <div className="relative aspect-video overflow-hidden rounded-xl border bg-card shadow-2xl">
      {p.cam && !camErr ? (
        <video
          data-self
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="h-full w-full -scale-x-100 object-cover"
        />
      ) : (
        <div className="grid h-full place-items-center text-sm text-muted-foreground">
          {camErr ? "Camera unavailable" : "Camera off"}
        </div>
      )}
      <div className="absolute bottom-3 right-3 flex h-7 items-end gap-[3px] rounded-md bg-background/70 px-1.5 py-1">
        {[6, 10, 8, 14].map((h, k) => (
          <span
            key={k}
            className={`w-[3px] rounded-sm ${p.mic ? "bg-primary" : "bg-muted-foreground"}`}
            style={{ height: p.mic ? h : 4 }}
          />
        ))}
      </div>
    </div>
  );

  const current = code[lang] ?? LANGS[lang].starter;

  // Typing (answer box or code editor) counts as activity for the silence check.
  useEffect(() => {
    markActivity();
  }, [p.draft, code]);

  // A new AI message / AI finishing speaking restarts the silence clock.
  useEffect(() => {
    markActivity();
  }, [p.speaking, p.isThinking, lastAiText]);

  // Silence watchdog: after silenceTimeoutSec without speech or typing (30s minimum while coding,
  // where the candidate may be thinking), ask the backend to react. The backend handles
  // "give me a minute" waits and escalation.
  useEffect(() => {
    if (!p.onSilence) return;
    const t = setInterval(() => {
      if (p.speaking || p.isThinking || isPolishing || liveSpokenText || dictatedVoiceSnippet || sttBusy() || answerDeliveryLiveRef.current) return;
      if (codeModeRef.current && p.onCodingEvent) return; // coding idle check-ins take over in the editor
      const base = p.silenceTimeoutSec || 15;
      const limitMs = (codeModeRef.current ? Math.max(base, 30) : base) * 1000;
      if (Date.now() - lastActivityRef.current >= limitMs) {
        markActivity();
        p.onSilence?.();
      }
    }, 1000);
    return () => clearInterval(t);
  }, [p.onSilence, p.silenceTimeoutSec, p.speaking, p.isThinking, isPolishing, liveSpokenText, dictatedVoiceSnippet]);

  // ── Live coding coaching ──
  // Idle check-ins while the editor is open: 15s, then 15s, then 20s without typing or speaking.
  // At most 3 per pause; writing new code starts a fresh pause. The backend caps hints at 3 per question.
  const CODING_IDLE_SCHEDULE_SEC = [15, 15, 20];
  const idleStreakRef = useRef(0);
  const lastCodeRef = useRef<string>("");
  const [isRunning, setIsRunning] = useState(false);
  const [runView, setRunView] = useState<null | {
    output: string;
    executionOutput: string;
    executionMetrics: any;
    testResults: any;
  }>(null);

  useEffect(() => {
    const c = code[lang] ?? "";
    if (c !== lastCodeRef.current) {
      lastCodeRef.current = c;
      idleStreakRef.current = 0; // new code -> fresh pause
    }
  }, [code, lang]);

  useEffect(() => {
    if (codeMode) {
      idleStreakRef.current = 0;
      markActivity();
    } else {
      setRunView(null);
    }
  }, [codeMode]);

  // A new coding question (new sample tests or the editor reopening) starts fresh submit tracking.
  useEffect(() => {
    lastSubmittedCodeRef.current = null;
    lastRunRef.current = null;
    remindersShownRef.current = { pass: false, final: false };
    pendingMoveOnRef.current = null;
  }, [p.sampleTests, codeMode]);

  // Code written for this problem that hasn't been submitted (null for empty / starter / already submitted).
  const getUnsubmittedCode = (): string | null => {
    const currentLang = langRef.current;
    const src = codeRef.current[currentLang] ?? LANGS[currentLang].starter;
    if (!src.trim() || src.trim() === LANGS[currentLang].starter.trim()) return null;
    if (lastSubmittedCodeRef.current !== null && src === lastSubmittedCodeRef.current) return null;
    return src;
  };

  // Case 5: let the parent auto-submit unsubmitted code when the interview ends.
  if (p.pendingCodeRef) {
    p.pendingCodeRef.current = () => {
      if (!codeModeRef.current) return null;
      const src = getUnsubmittedCode();
      return src ? `\`\`\`${langRef.current}\n${src}\n\`\`\`` : null;
    };
  }

  const submitCurrentCode = (message: string) => {
    const currentLang = langRef.current;
    const src = codeRef.current[currentLang] ?? LANGS[currentLang].starter;
    lastSubmittedCodeRef.current = src;
    pendingMoveOnRef.current = null;
    submitRef.current(`${message}\n\n\`\`\`${currentLang}\n${src}\n\`\`\``);
  };

  handleCodeModeMessageRef.current = (text: string) => {
    const unsubmitted = getUnsubmittedCode();
    if (pendingMoveOnRef.current) {
      const original = pendingMoveOnRef.current;
      if (isYesReply(text)) {
        submitCurrentCode("Yes, please submit my code and let's move on.");
        return true;
      }
      if (isNoReply(text)) {
        pendingMoveOnRef.current = null;
        submitRef.current(`${original} (I don't want to submit my code; let's move on.)`);
        return true;
      }
      pendingMoveOnRef.current = null; // something else: treat as a normal message
    }
    if (unsubmitted && isDoneSpeech(text)) {
      // Case 1: "I'm done" without clicking Submit -> submit the editor code for them.
      submitCurrentCode(text);
      return true;
    }
    if (unsubmitted && isMoveOnSpeech(text)) {
      // Case 3: moving on with unsubmitted code -> ask first.
      pendingMoveOnRef.current = text;
      p.onLocalAiMessage?.("You haven't submitted your code yet. Shall I submit what you have before we move on?");
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (!codeMode || !p.onCodingEvent) return;
    const t = setInterval(() => {
      if (p.speaking || p.isThinking || isPolishing || isRunning || liveSpokenText || dictatedVoiceSnippet || sttBusy() || answerDeliveryLiveRef.current) return;
      if (pendingMoveOnRef.current) return; // waiting for "submit before moving on?" answer
      const idleMs = Date.now() - lastActivityRef.current;
      const currentLang = langRef.current;
      const src = codeRef.current[currentLang] ?? LANGS[currentLang].starter;
      const unsubmitted = getUnsubmittedCode();
      const lastRun = lastRunRef.current && lastRunRef.current.code === src ? lastRunRef.current : null;

      // Case 2: tests pass but not submitted -> one reminder after 15s, never hints.
      if (unsubmitted && lastRun?.allPassed) {
        if (!remindersShownRef.current.pass && idleMs >= 15000) {
          remindersShownRef.current.pass = true;
          markActivity();
          p.onLocalAiMessage?.("Your tests pass. Click Submit code to share your solution.");
        }
        return;
      }

      // Case 4: all 3 hints used, code written, 60s of silence -> one final reminder.
      if ((p.hintsUsed ?? 0) >= 3) {
        if (unsubmitted && !remindersShownRef.current.final && idleMs >= 60000) {
          remindersShownRef.current.final = true;
          markActivity();
          p.onLocalAiMessage?.(
            lastRun && !lastRun.allPassed
              ? "You can keep working on it, or submit what you have. Partial solutions still count, and we'll go through it together."
              : "Whenever you're ready, click Submit code, or tell me if you'd like to move on."
          );
        }
        return;
      }

      const n = idleStreakRef.current;
      if (n >= CODING_IDLE_SCHEDULE_SEC.length) return;
      const waitSec = CODING_IDLE_SCHEDULE_SEC[n];
      if (idleMs >= waitSec * 1000) {
        idleStreakRef.current = n + 1;
        markActivity();
        p.onCodingEvent?.({
          event_type: "idle",
          code: src,
          language: currentLang,
          idle_seconds: waitSec,
          idle_count: n + 1,
          last_run: lastRun && !lastRun.allPassed ? lastRun.summary : undefined,
        });
      }
    }, 1000);
    return () => clearInterval(t);
  }, [codeMode, p.onCodingEvent, p.hintsUsed, p.speaking, p.isThinking, isPolishing, isRunning, liveSpokenText, dictatedVoiceSnippet]);

  // Run button: hidden for SQL / MongoDB answers (no database in the interview).
  const canRun = RUNNABLE_LANGS.includes(lang as string) && !isQueryQuestion(lastAiText);

  const handleRun = async () => {
    if (isRunning || !canRun) return;
    markActivity();
    idleStreakRef.current = 0;
    setIsRunning(true);
    const source = code[lang] ?? LANGS[lang].starter;
    const usesTests = lang === "python" || lang === "javascript";
    const tests = usesTests ? p.sampleTests || [] : [];
    const program = buildRunnableProgram(source, lang as string, lastAiText);
    let runSummary: NonNullable<CodingEventPayload["run"]>;
    try {
      const res = await codeExecutorService.executeCode({
        code: program,
        language: lang as string,
        test_cases: tests.length ? tests : [{ input: "", expected_output: "" }],
      });
      const raw = res.test_results?.results || [];
      const results = tests.length
        ? raw.map((r: any, i: number) => ({
            ...r,
            input: tests[i]?.input ?? r.input,
            expected_output: tests[i]?.expected_output ?? r.expected_output,
            passed: !r.error && outputsMatch(r.actual_output, tests[i]?.expected_output ?? ""),
          }))
        : [];
      const passed = results.filter((r: any) => r.passed).length;
      const consoleText = (raw[0]?.console_output || raw[0]?.actual_output || res.output || "").toString();
      setRunView({
        output: res.error_message ? `${res.error_message}` : consoleText,
        executionOutput: res.error_message ? res.error_message : tests.length ? "" : consoleText,
        executionMetrics: { execution_time: res.execution_time, memory_usage: res.memory_usage, status: res.status },
        testResults: results.length ? { passed, total: results.length, results } : null,
      });
      const firstFail = results.find((r: any) => !r.passed);
      runSummary = {
        status: res.status,
        error: res.error_message || raw.find((r: any) => r.error)?.error || "",
        output: consoleText.slice(0, 1500),
        passed,
        total: results.length,
        failures: firstFail
          ? [{ input: firstFail.input, expected: firstFail.expected_output, actual: firstFail.actual_output || "" }]
          : [],
      };
    } catch (err: any) {
      const message = err?.details?.status === "tle" ? "Time Limit Exceeded" : err?.message || "Could not run the code.";
      setRunView({ output: message, executionOutput: message, executionMetrics: null, testResults: null });
      runSummary = { status: "error", error: message, passed: 0, total: tests.length };
    } finally {
      setIsRunning(false);
    }
    markActivity();
    const allPassed = !runSummary.error && runSummary.total > 0 && runSummary.passed === runSummary.total;
    const failKey = runSummary.error
      ? `error:${String(runSummary.error).slice(0, 120)}`
      : runSummary.failures && runSummary.failures.length
      ? `test:${runSummary.failures[0].input}`
      : "";
    const repeatFailure = !allPassed && !!failKey && !!lastRunRef.current && lastRunRef.current.failKey === failKey;
    lastRunRef.current = { code: source, allPassed, failKey, summary: runSummary };
    p.onCodingEvent?.({
      event_type: "run",
      code: source,
      language: lang as string,
      run: runSummary,
      repeat_failure: repeatFailure,
    });
  };

  const handleResetCode = () => {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    spokenAccumulatorRef.current = "";
    editorBaseBeforeVoiceRef.current = null;
    setEditorDictationStatus("idle");
    setDictatedVoiceSnippet("");
    setCode((c) => ({ ...c, [lang]: LANGS[lang].starter }));
  };

  // Send spoken conversation to the interviewer, together with the code written so far.
  const sendSpeechToInterviewer = useCallback((spoken: string) => {
    if (!spoken.trim()) return;
    setEditorDictationStatus("idle");
    if (handleCodeModeMessageRef.current(spoken.trim())) return;
    submitRef.current(withCodeSnapshot(spoken.trim(), langRef.current, codeRef.current));
  }, []);

  // Polish dictated code. `baseCode` is the editor content before this dictation, so a
  // transcript the backend classifies as conversation can be taken back out of the editor.
  const triggerPolishQuery = useCallback(async (textToPolish?: string, baseCode?: string, spoken?: string) => {
    const currentTargetLang = langRef.current;
    const targetCode =
      textToPolish ??
      (codeRef.current[currentTargetLang] ?? LANGS[currentTargetLang].starter);
    if (
      !targetCode ||
      !targetCode.trim() ||
      targetCode.trim() === LANGS[currentTargetLang].starter.trim()
    ) {
      return;
    }
    setIsPolishing(true);
    let sentAsSpeech = false;
    try {
      const result = await polishDictation(spoken ?? targetCode, currentTargetLang);
      if ((result.isSpeech || result.endIntent) && spoken !== undefined) {
        if (baseCode !== undefined) {
          setCode((c) => ({ ...c, [currentTargetLang]: baseCode || LANGS[currentTargetLang].starter }));
        }
        sentAsSpeech = true;
        sendSpeechToInterviewer(result.speechText || spoken || targetCode);
      } else if (result.code && !result.isSpeech) {
        const merged = spoken !== undefined && baseCode ? `${baseCode}\n${result.code}` : result.code;
        setCode((c) => ({ ...c, [currentTargetLang]: merged }));
      }
    } catch (err) {
      console.warn("Failed to polish query:", err);
    } finally {
      setIsPolishing(false);
      if (!sentAsSpeech) setEditorDictationStatus("captured");
    }
  }, [sendSpeechToInterviewer]);

  // Decide where a finished code-mode utterance goes: editor (dictated code) or interviewer (conversation).
  routeCodeModeSpeechRef.current = (spoken: string) => {
    const currentLang = langRef.current;
    if (!looksLikeDictatedCode(spoken)) {
      sendSpeechToInterviewer(spoken);
      return;
    }
    const currentCode = codeRef.current[currentLang] ?? LANGS[currentLang].starter;
    const isUntouchedStarter =
      !codeRef.current[currentLang] || currentCode.trim() === LANGS[currentLang].starter.trim();
    const baseCode = isUntouchedStarter ? "" : currentCode.trim();
    const formatted = formatSpokenQuery(spoken, currentLang);
    const newContent = baseCode ? `${baseCode}\n${formatted}` : formatted;
    setCode((c) => ({ ...c, [currentLang]: newContent }));
    setEditorDictationStatus("captured");
    if (autoPolishRef.current) {
      triggerPolishRef.current(newContent, baseCode, spoken);
    }
  };

  const triggerPolishRef = useRef(triggerPolishQuery);
  useEffect(() => {
    triggerPolishRef.current = triggerPolishQuery;
  }, [triggerPolishQuery]);

  const submitCode = () => {
    lastSubmittedCodeRef.current = current;
    pendingMoveOnRef.current = null;
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    spokenAccumulatorRef.current = "";
    editorBaseBeforeVoiceRef.current = null;
    setLiveSpokenText("");
    setIsSilentCountdown(false);
    setEditorDictationStatus("idle");
    setDictatedVoiceSnippet("");
    p.submit(`\`\`\`${lang}\n${current}\n\`\`\``);
  };

  const handleManualSubmit = () => {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    const textToSend = p.draft.trim() || liveSpokenText.trim();
    spokenAccumulatorRef.current = "";
    setLiveSpokenText("");
    setIsSilentCountdown(false);
    p.setDraft("");
    if (textToSend) {
      if (codeMode && handleCodeModeMessageRef.current(textToSend)) return;
      p.submit(codeMode ? withCodeSnapshot(textToSend, lang as string, code) : textToSend);
    }
  };

  const userTalking = !p.speaking && !p.isThinking && p.mic && (micLevel > 0.04 || !!liveSpokenText);
  const sttStatusText =
    (sttStatus.conn === "service-down" ? "Voice input isn't available right now. Please type your answer below." : "") ||
    sttAnswerError ||
    {
      // TEST: plain words for learners (no provider / model names; those stay in the debug log).
      idle: "Your microphone starts when the interview begins",
      connecting: "Getting the microphone ready...",
      connected: "Paused while Vitarka speaks",
      listening: "Listening",
      hearing: "Hearing you...",
      transcribing: "Catching what you said...",
      received: "Got it",
      reconnecting: "Connection lost, reconnecting... your answer is saved",
      error: "Voice input had a problem. You can keep talking or type your answer.",
    }[sttStatus.state];
  // Mock interview: connection indicator (network resilience layer), top-right of the header.
  const connView = sttStatus.conn;
  const timerPaused = sttNetworkPaused();
  const connPillInfo =
    connView === "service-down"
      ? {
          // The speech service refused us (credits / key), not a network problem: no "reconnecting".
          text: "Voice input unavailable",
          detail: "Please type your answers",
          cls: "border-amber-500/50 bg-amber-500/15 text-amber-200",
          dot: "bg-amber-400",
        }
      : connView === "lost" || connView === "reconnecting"
      ? {
          text: `Connection lost${connView === "reconnecting" ? " · reconnecting" : ""}${timerPaused ? " · timer paused" : ""}`,
          detail: `Keep talking - your answer is saved${sttStatus.pendingAudioSec ? ` (${sttStatus.pendingAudioSec}s)` : ""}`,
          cls: "border-red-500/50 bg-red-500/15 text-red-200",
          dot: "bg-red-400 animate-pulse",
        }
      : connView === "offline-queue-full"
      ? {
          text: "Connection lost · please pause",
          detail: "You'll be asked to repeat the missing part",
          cls: "border-red-500/50 bg-red-500/15 text-red-200",
          dot: "bg-red-400 animate-pulse",
        }
      : connView === "slow"
      ? {
          text: "Slow connection",
          detail: "Keep going - your answer is being saved",
          cls: "border-amber-500/50 bg-amber-500/15 text-amber-200",
          dot: "bg-amber-400",
        }
      : connView === "recovered"
      ? { text: "Connection restored", detail: "", cls: "border-emerald-500/50 bg-emerald-500/15 text-emerald-200", dot: "bg-emerald-400" }
      : (sttStatus.noisy || sttStatus.backgroundVoice) && p.mic && !p.speaking && !p.isThinking
      ? {
          // Background-noise guard: sounds around the learner keep reaching the mic.
          text: "Background noise detected",
          detail: "A headset or a quieter spot will help",
          cls: "border-amber-500/50 bg-amber-500/15 text-amber-200",
          dot: "bg-amber-400",
        }
      : null;
  const deliveryInfo =
    p.answerDelivery?.state === "retrying"
      ? {
          text: p.answerDelivery.attempt ? `Couldn't reach Vitarka · retrying (${p.answerDelivery.attempt})` : "Vitarka is still working on your answer",
          detail: "Your answer is saved and will be sent",
          cls: "border-amber-500/50 bg-amber-500/15 text-amber-200",
          dot: "bg-amber-400 animate-pulse",
          retry: false,
        }
      : p.answerDelivery?.state === "failed"
      ? {
          text: "Couldn't send your answer",
          detail: "Your answer is saved. Check your connection, then retry.",
          cls: "border-red-500/50 bg-red-500/15 text-red-200",
          dot: "bg-red-400",
          retry: true,
        }
      : null;
  const pillInfo = deliveryInfo || (connPillInfo ? { ...connPillInfo, retry: false } : null);
  const connPill = pillInfo ? (
    <div role="status" aria-live="polite" className="pointer-events-none fixed right-4 top-2.5 z-50 flex items-center gap-2 whitespace-nowrap rounded-xl bg-[#0b0f17]/80 p-1.5 shadow-lg backdrop-blur">
      <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${pillInfo.cls}`}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${pillInfo.dot}`} />
        {pillInfo.text}
      </span>
      {pillInfo.detail ? <span className="text-[11px] leading-tight text-[#c3c8d4]">{pillInfo.detail}</span> : null}
      {pillInfo.retry && p.onRetryAnswer ? (
        <button
          type="button"
          onClick={p.onRetryAnswer}
          className="pointer-events-auto mt-1 rounded-md border border-red-400/50 bg-red-500/20 px-3 py-0.5 text-xs font-semibold text-red-100 hover:bg-red-500/30"
        >
          Retry sending
        </button>
      ) : null}
    </div>
  ) : (
    <span />
  );
  // In the answer panel: only the "please say it again" notice.
  const repeatBanner =
    sttStatus.needsRepeat && !sttAnswerError
      ? { text: "Part of your answer couldn't be captured because of the connection. Please say it again.", cls: "text-red-400" }
      : null;
  const connBannerEl = repeatBanner ? (
    <div className={`mt-0.5 text-[11px] font-medium ${repeatBanner.cls}`}>{repeatBanner.text}</div>
  ) : null;
  const sttStatusClass = `mt-0.5 text-[10px] ${
    sttAnswerError || sttStatus.state === "error"
      ? "text-red-400"
      : sttStatus.state === "reconnecting"
      ? "text-amber-400"
      : "text-[#6b7280]"
  }`;
  const orb = p.speaking
    ? "bg-[radial-gradient(circle_at_35%_30%,#ffd08a,#f59e42_55%,#b8661c)]"
    : p.isThinking
    ? "bg-[radial-gradient(circle_at_35%_30%,#ffd08a,#f59e42_55%,#b8661c)] animate-pulse"
    : userTalking
    ? "bg-[radial-gradient(circle_at_35%_30%,#ffd08a,#f59e42_55%,#b8661c)]"
    : "bg-[radial-gradient(circle_at_35%_30%,#a9bcff,#6b8cf5_55%,#3a55c4)]";

  if (codeMode) {
    return (
      <div className="fixed inset-0 flex flex-col overflow-hidden bg-[#0b0f17] text-[#e6e8ee]">
        <div className="relative flex h-12 shrink-0 items-center justify-between border-b border-white/5 bg-[#0b0f17] px-3">
          <div className="flex items-center gap-3">
            <Link to="/test-mock-interviews" className="flex items-center rounded-md bg-white px-2 py-1">
              <img src={YuvroLogo} alt="Yuvro" className="h-5 w-auto" />
            </Link>
            <span className="text-sm font-semibold text-white">{p.title}</span>
          </div>
          <span className="absolute left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#111622] px-2.5 py-1 font-mono text-xs text-white">
            <Clock className="h-3.5 w-3.5" /> {fmt(p.left)}
          </span>
          {connPill}
        </div>

        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel defaultSize="38%" minSize="25%" maxSize="55%">
            <div
              className="relative flex h-full flex-col overflow-hidden bg-[#0e1322]"
              style={{
                backgroundImage:
                  "radial-gradient(60% 40% at 0% 100%, rgba(120,60,40,0.22), transparent 70%), radial-gradient(50% 35% at 100% 15%, rgba(60,70,120,0.18), transparent 70%)",
              }}
            >
              <div className="flex items-center justify-between px-3 pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8b93a7]">
                  Conversation
                </div>
                {p.cam && (
                  <div className="relative h-14 w-20 overflow-hidden rounded-md border border-white/10 bg-[#070a10]">
                    {!camErr ? (
                      <video
                        data-self
                        ref={videoRef}
                        autoPlay
                        muted
                        playsInline
                        className="h-full w-full -scale-x-100 object-cover"
                      />
                    ) : (
                      <div className="grid h-full place-items-center text-[9px] text-[#6b7285]">
                        Camera off
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 [scrollbar-width:none]">
                <div className="text-xs font-medium text-[#f59e42]">Vitarka AI</div>
                <p className="mt-1.5 text-[15px] leading-relaxed text-white">
                  <SpokenText text={lastAiText} />
                  {p.speaking && (
                    <span className="ml-0.5 inline-block h-4 w-2 translate-y-0.5 animate-pulse bg-[#f59e42]" />
                  )}
                </p>
                <div ref={p.endRef} />
              </div>
              <div className="space-y-2 p-2.5">
                <div
                  className={`flex items-center gap-4 rounded-xl border px-4 py-3.5 transition-colors ${
                    userTalking ? "border-[#f59e42]/30 bg-[#1f150a]" : "border-white/5 bg-[#121827]"
                  }`}
                >
                  <span
                    className={`h-8 w-8 shrink-0 rounded-full transition-transform ${orb}`}
                    style={{
                      transform: userTalking ? `scale(${1 + Math.min(0.25, micLevel)})` : undefined,
                      boxShadow: userTalking ? "0 0 18px rgba(245,158,66,0.5)" : undefined,
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white">
                      {p.speaking
                        ? "Vitarka AI is speaking"
                        : p.isThinking
                        ? "Vitarka AI is thinking..."
                        : isSilentCountdown
                        ? "Submitting answer..."
                        : userTalking
                        ? (dictateToEditor ? "Speaking into editor..." : "You're speaking")
                        : p.mic
                        ? (dictateToEditor ? "Speak query or type in editor" : "Listening to you")
                        : "Mic is off"}
                    </div>
                    <div className="text-xs text-[#8b93a7]">
                      {p.speaking
                        ? "Listen to the full question first"
                        : p.isThinking
                        ? "Formulating the next question based on your response..."
                        : isSilentCountdown
                        ? "Pause detected — auto-submitting in 3 seconds..."
                        : userTalking
                        ? (dictateToEditor ? "Dictating directly into the split-screen editor." : "Go on, Vitarka is listening.")
                        : p.mic
                        ? (dictateToEditor ? "Speak your query aloud — it will appear in the editor where you can fix typos." : "Take your time. Speak or type your answer.")
                        : "Turn on your mic or type your answer."}
                    </div>
                    {connBannerEl}
                    <div className={sttStatusClass}>{sttStatusText}</div>
                  </div>
                  <div className="flex h-7 items-center gap-[3px]">
                    {Array.from({ length: 22 }).map((_, k) => {
                      const h = p.speaking
                        ? 6 + ((k * 7) % 18)
                        : p.isThinking
                        ? 4 + ((k * 5) % 12)
                        : isSilentCountdown
                        ? 3 + ((k * 3) % 8)
                        : userTalking
                        ? Math.max(
                            3,
                            Math.min(
                              26,
                              micLevel * 90 * (0.5 + Math.abs(Math.sin(k * 1.7 + Date.now() / 120)))
                            )
                          )
                        : 2;
                      return (
                        <span
                          key={k}
                          className={`w-[2px] rounded-full ${
                            p.speaking
                              ? "animate-pulse bg-[#f59e42]"
                              : p.isThinking
                              ? "animate-pulse bg-[#f59e42]/80"
                              : isSilentCountdown
                              ? "animate-pulse bg-[#6b8cf5]/80"
                              : userTalking
                              ? "bg-[#f59e42]"
                              : "bg-[#6b8cf5]/70"
                          }`}
                          style={{ height: h, animationDelay: `${k * 60}ms` }}
                        />
                      );
                    })}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={p.draft}
                    onChange={(e) => p.setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleManualSubmit();
                    }}
                    placeholder={p.isThinking ? "Vitarka AI is thinking..." : "Type your answer, or just speak"}
                    disabled={p.isThinking}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-white/5 bg-[#121827] px-3 text-sm text-white outline-none placeholder:text-[#6b7285] focus:border-[#6b8cf5]/50 disabled:opacity-50"
                  />
                  <button
                    onClick={handleManualSubmit}
                    disabled={(!p.draft.trim() && !liveSpokenText.trim()) || p.isThinking}
                    className="flex items-center gap-1.5 h-9 rounded-lg bg-[#6b8cf5] px-3.5 text-sm font-semibold text-white hover:bg-[#7d9bff] disabled:opacity-50"
                  >
                    {p.isThinking ? (
                      <>
                        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                        <span>Sending...</span>
                      </>
                    ) : (
                      "Send"
                    )}
                  </button>
                </div>
              </div>
            </div>
          </ResizablePanel>
          <ResizableHandle className="bg-white/5" />
          <ResizablePanel defaultSize="62%" minSize="40%">
            <div className="flex h-full min-w-0 flex-col bg-[#1e1e1e]">
              <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-black/40 bg-[#181818] px-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-sm text-[#a0a6b4] shrink-0">
                    Solution.{LANGS[lang].ext}
                  </span>
                  {isPolishing ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-purple-500/20 border border-purple-500/40 px-2.5 py-0.5 text-xs text-purple-300 animate-pulse truncate max-w-[240px]">
                      <Sparkles className="h-3 w-3 shrink-0 animate-spin text-purple-300" />
                      <span className="truncate">AI Polishing query...</span>
                    </span>
                  ) : editorDictationStatus === "listening" ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-xs text-amber-300 animate-pulse truncate max-w-[220px]">
                      <Mic className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {dictatedVoiceSnippet ? `Heard: "${dictatedVoiceSnippet}"` : "Listening..."}
                      </span>
                    </span>
                  ) : editorDictationStatus === "captured" ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-xs text-emerald-300 truncate max-w-[240px]">
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      <span className="truncate">Captured — edit typos or submit</span>
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetCode}
                    title="Reset code to starter template"
                    className="flex items-center gap-1 h-8 rounded-md border border-white/10 bg-[#252525] px-2 text-xs text-[#a0a6b4] hover:text-white hover:bg-[#303030]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset</span>
                  </button>
                  <select
                    value={lang}
                    onChange={(e) => setLang(e.target.value as keyof typeof LANGS)}
                    className="h-8 w-[100px] rounded-md border border-white/10 bg-[#1e1e1e] px-2 text-sm text-white outline-none"
                  >
                    {Object.entries(LANGS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                  {canRun && (
                    <button
                      onClick={handleRun}
                      disabled={isRunning || p.isThinking}
                      title="Run your code against the sample tests (does not submit)"
                      className="flex items-center gap-1.5 h-8 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      {isRunning ? (
                        <span className="h-3 w-3 animate-spin rounded-full border-2 border-emerald-300 border-t-transparent" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      <span>{isRunning ? "Running..." : "Run"}</span>
                    </button>
                  )}
                  <button
                    onClick={submitCode}
                    disabled={p.isThinking}
                    title="Submit your code or query (Ctrl+Enter)"
                    className="flex items-center gap-1.5 h-8 rounded-md bg-[#6b8cf5] px-3 text-sm font-semibold text-white hover:bg-[#7d9bff] disabled:opacity-50"
                  >
                    {p.isThinking ? (
                      <>
                        <span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                        <span>Submitting...</span>
                      </>
                    ) : (
                      "Submit code"
                    )}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between border-b border-white/5 bg-[#141414] px-3 py-1.5 text-[11px] text-[#8b93a7]">
                <div className="flex items-center gap-1.5 truncate">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#6b8cf5]" />
                  <span className="truncate">
                    Type your code here. Talk to Vitarka anytime: your speech goes to the interviewer, not into the editor.
                  </span>
                </div>
                <div className="hidden sm:inline-flex items-center gap-1 font-mono text-[10px] text-[#6b7285] shrink-0 ml-2">
                  <kbd className="rounded border border-white/10 bg-[#222] px-1 py-0.5 text-white/70">Ctrl</kbd>
                  <span>+</span>
                  <kbd className="rounded border border-white/10 bg-[#222] px-1 py-0.5 text-white/70">Enter</kbd>
                  <span>to submit</span>
                </div>
              </div>
              <div
                className="min-h-0 flex-1 overflow-auto"
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    submitCode();
                  } else if (e.altKey && (e.key === "p" || e.key === "P")) {
                    e.preventDefault();
                    triggerPolishQuery();
                  }
                }}
              >
                <CodeMirror
                  value={current}
                  onChange={(v) => setCode((c) => ({ ...c, [lang]: v }))}
                  theme={vscodeDark}
                  extensions={[LANGS[lang].ext_fn()]}
                  height="100%"
                  className="h-full text-sm [&_.cm-editor]:h-full [&_.cm-gutters]:!bg-[#1e1e1e] [&_.cm-gutters]:!border-0"
                  basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: false }}
                />
              </div>
              {(runView || isRunning) && (
                <div className="max-h-[40%] shrink-0 overflow-y-auto border-t border-white/10 bg-[#141414] p-3 text-[#c9d1d9]">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#8b93a7]">
                    <span>Run result {p.sampleTests && p.sampleTests.length && (lang === "python" || lang === "javascript") ? "· sample tests" : ""}</span>
                    {!isRunning && (
                      <button onClick={() => setRunView(null)} title="Close" className="rounded p-0.5 hover:bg-white/10">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {isRunning ? (
                    <div className="text-xs text-[#8b93a7]">Running your code...</div>
                  ) : runView ? (
                    <ExecutionOutputView
                      output={runView.output}
                      executionMetrics={runView.executionMetrics}
                      testResults={runView.testResults}
                      executionOutput={runView.executionOutput}
                    />
                  ) : null}
                </div>
              )}
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>

        <div className="flex h-[74px] shrink-0 items-center justify-center bg-[#0b0f17]">
          <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0e1320] p-1.5">
            {[
              {
                l: p.mic ? "Mute" : "Unmute",
                f: () => p.setMic(!p.mic),
                i: p.mic ? (
                  <Mic className="h-4 w-4" />
                ) : (
                  <MicOff className="h-4 w-4 text-[#e06c6c]" />
                ),
              },
              {
                l: p.cam ? "Turn camera off" : "Turn camera on",
                f: () => p.setCam(!p.cam),
                i: p.cam ? (
                  <Video className="h-4 w-4" />
                ) : (
                  <VideoOff className="h-4 w-4 text-[#e06c6c]" />
                ),
              },
              {
                l: "Type answer",
                f: () => setChat(!chat),
                i: <MessageSquare className="h-4 w-4" />,
              },
              {
                l: "Close code editor",
                f: () => {
                  wasAutoOpenedRef.current = false;
                  setCodeMode(false);
                },
                i: <Code2 className="h-4 w-4" />,
              },
            ].map((b) => (
              <button
                key={b.l}
                onClick={b.f}
                aria-label={b.l}
                title={b.l}
                className="grid h-10 w-11 place-items-center rounded-lg border border-white/5 bg-[#1a2030] text-white hover:bg-[#232a3d]"
              >
                {b.i}
              </button>
            ))}
            <button
              onClick={p.onEnd}
              aria-label="End interview"
              className="grid h-10 w-11 place-items-center rounded-lg bg-[#c94b4b] text-white hover:bg-[#d65a5a]"
            >
              <PhoneOff className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="dark">
      <div
        className="fixed inset-0 flex flex-col overflow-hidden bg-[#0e1322] text-foreground"
        style={{
          backgroundImage:
            "radial-gradient(60% 40% at 0% 100%, rgba(120,60,40,0.22), transparent 70%), radial-gradient(50% 35% at 100% 15%, rgba(60,70,120,0.18), transparent 70%)",
        }}
      >
        <div className="relative z-10 flex h-12 shrink-0 items-center justify-between border-b border-white/5 px-3">
          <div className="flex items-center gap-3">
            <Link to="/test-mock-interviews" className="flex items-center rounded-md bg-white px-2 py-1">
              <img src={YuvroLogo} alt="Yuvro" className="h-5 w-auto" />
            </Link>
            <span className="text-sm font-semibold text-white">{p.title}</span>
          </div>
          <span className="absolute left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#111622] px-2.5 py-1 font-mono text-xs text-white">
            <Clock className="h-3.5 w-3.5" /> {fmt(p.left)}
          </span>
          {connPill}
        </div>

        <div className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 items-center gap-10 px-6 pb-40 lg:grid-cols-2">
          {currentQuestionView(false)}
          {camera}
        </div>
        <VoiceTerrain speaking={p.speaking} listening={p.mic && !p.speaking} />

        {/* answer box */}
        {chat && (
          <div className="absolute bottom-24 left-1/2 z-20 w-[min(560px,92vw)] -translate-x-1/2 space-y-2">
            <div
              className={`flex items-center gap-4 rounded-xl border px-4 py-3.5 transition-colors ${
                userTalking ? "border-[#f59e42]/30 bg-[#1f150a]" : "border-white/5 bg-[#121827]"
              }`}
            >
              <span
                className={`h-8 w-8 shrink-0 rounded-full transition-transform ${orb}`}
                style={{
                  transform: userTalking ? `scale(${1 + Math.min(0.25, micLevel)})` : undefined,
                  boxShadow: userTalking ? "0 0 18px rgba(245,158,66,0.5)" : undefined,
                }}
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-white">
                  {p.speaking
                    ? "Vitarka AI is speaking"
                    : p.isThinking
                    ? "Vitarka AI is thinking..."
                    : isSilentCountdown
                    ? "Submitting answer..."
                    : userTalking
                    ? "You're speaking"
                    : p.mic
                    ? "Listening to you"
                    : "Mic is off"}
                </div>
                <div className="text-xs text-[#8b93a7]">
                  {p.speaking
                    ? "Listen to the full question first"
                    : p.isThinking
                    ? "Formulating the next question based on your response..."
                    : isSilentCountdown
                    ? "Pause detected — auto-submitting in 3 seconds..."
                    : userTalking
                    ? "Go on, Vitarka is listening."
                    : p.mic
                    ? "Take your time. Speak or type your answer."
                    : "Turn on your mic or type your answer."}
                </div>
                {connBannerEl}
                <div className={sttStatusClass}>{sttStatusText}</div>
              </div>
              <div className="flex h-7 items-center gap-[3px]">
                {Array.from({ length: 22 }).map((_, k) => {
                  const h = p.speaking
                    ? 6 + ((k * 7) % 18)
                    : p.isThinking
                    ? 4 + ((k * 5) % 12)
                    : isSilentCountdown
                    ? 3 + ((k * 3) % 8)
                    : userTalking
                    ? Math.max(
                        3,
                        Math.min(
                          26,
                          micLevel * 90 * (0.5 + Math.abs(Math.sin(k * 1.7 + Date.now() / 120)))
                        )
                      )
                    : 2;
                  return (
                    <span
                      key={k}
                      className={`w-[2px] rounded-full ${
                        p.speaking
                          ? "animate-pulse bg-[#f59e42]"
                          : p.isThinking
                          ? "animate-pulse bg-[#f59e42]/80"
                          : isSilentCountdown
                          ? "animate-pulse bg-[#6b8cf5]/80"
                          : userTalking
                          ? "bg-[#f59e42]"
                          : "bg-[#6b8cf5]/70"
                      }`}
                      style={{ height: h, animationDelay: `${k * 60}ms` }}
                    />
                  );
                })}
              </div>
            </div>
            <div className="flex gap-1.5">
              <input
                autoFocus
                value={p.draft}
                onChange={(e) => p.setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleManualSubmit();
                }}
                placeholder={p.isThinking ? "Vitarka AI is thinking..." : "Type your answer, or just speak"}
                disabled={p.isThinking}
                className="h-9 min-w-0 flex-1 rounded-lg border border-white/5 bg-[#121827] px-3 text-sm text-white outline-none placeholder:text-[#6b7285] focus:border-[#6b8cf5]/50 disabled:opacity-50"
              />
              <button
                onClick={handleManualSubmit}
                disabled={(!p.draft.trim() && !liveSpokenText.trim()) || p.isThinking}
                className="flex items-center gap-1.5 h-9 rounded-lg bg-[#6b8cf5] px-3.5 text-sm font-semibold text-white hover:bg-[#7d9bff] disabled:opacity-50"
              >
                {p.isThinking ? (
                  <>
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    <span>Sending...</span>
                  </>
                ) : (
                  "Send"
                )}
              </button>
            </div>
          </div>
        )}

        {/* controls */}
        <div className="absolute bottom-5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-xl border bg-card/90 p-1.5 backdrop-blur">
          <CtrlBtn
            label={p.mic ? "Mute" : "Unmute"}
            on={p.mic}
            onClick={() => p.setMic(!p.mic)}
          >
            {p.mic ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          </CtrlBtn>
          <CtrlBtn
            label={p.cam ? "Turn camera off" : "Turn camera on"}
            on={p.cam}
            onClick={() => p.setCam(!p.cam)}
          >
            {p.cam ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
          </CtrlBtn>
          <CtrlBtn label="Type answer" on={!chat} onClick={() => setChat(!chat)}>
            <MessageSquare className="h-4 w-4" />
          </CtrlBtn>
          <CtrlBtn
            label={codeMode ? "Close code editor" : "Open code editor"}
            on={!codeMode}
            onClick={() => {
              wasAutoOpenedRef.current = false;
              setCodeMode(!codeMode);
            }}
          >
            <Code2 className="h-4 w-4" />
          </CtrlBtn>
          <button
            onClick={p.onEnd}
            aria-label="End interview"
            className="grid h-9 w-11 place-items-center rounded-lg bg-destructive text-destructive-foreground hover:opacity-90"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function CtrlBtn({
  on,
  onClick,
  label,
  children,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`grid h-9 w-11 place-items-center rounded-lg border transition-colors ${
        on ? "bg-muted/40 text-foreground hover:bg-muted" : "bg-muted text-muted-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function Shell({
  title,
  right,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-border bg-background px-4">
        <div className="flex items-center gap-3">
          <Link to="/test-mock-interviews" className="rounded-md p-1.5 hover:bg-muted">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="text-sm font-semibold">Vitarka · {title}</div>
        </div>
        {right}
      </header>
      {children}
    </div>
  );
}

/** Perspective dot-matrix landscape that ripples with the conversation. */
function VoiceTerrain({ speaking, listening }: { speaking: boolean; listening: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = useRef({ speaking, listening, energy: 0 });
  state.current.speaking = speaking;
  state.current.listening = listening;

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const css = getComputedStyle(c);
    const primary = "#F97316"; // Yuvro brand orange
    const fg = css.getPropertyValue("--foreground").trim() || "white";
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let t = 0;
    const resize = () => {
      const d = window.devicePixelRatio || 1;
      c.width = c.offsetWidth * d;
      c.height = c.offsetHeight * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    const ROWS = 22,
      COLS = 72;
    const draw = () => {
      const s = state.current;
      const target = s.speaking ? 1 : s.listening ? 0.35 : 0.12;
      s.energy += (target - s.energy) * 0.05;
      const w = c.offsetWidth,
        h = c.offsetHeight;
      ctx.clearRect(0, 0, w, h);
      for (let r = 0; r < ROWS; r++) {
        const z = r / (ROWS - 1);
        const persp = 0.25 + z * 0.75;
        const baseY = h * 0.25 + Math.pow(z, 1.6) * h * 0.75;
        for (let i = 0; i < COLS; i++) {
          const u = i / (COLS - 1) - 0.5;
          const x = w / 2 + u * w * (0.7 + persp * 1.1);
          const d = Math.hypot(u * 2.2, (1 - z) * 1.4);
          const wave = Math.sin(d * 9 - t * 3) * Math.exp(-d * 1.6);
          const lift =
            wave * 46 * s.energy * persp + Math.sin(u * 6 + t * 0.6 + r) * 3 * persp;
          const glow = Math.max(0, wave) * s.energy;
          ctx.globalAlpha = (0.08 + z * 0.35) * (0.6 + glow * 1.4);
          ctx.fillStyle = glow > 0.25 ? primary : fg;
          ctx.beginPath();
          ctx.arc(x, baseY - lift, 0.6 + persp * 1.3 + glow * 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      t += reduce ? 0 : 0.016;
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[42vh] w-full"
      style={{
        maskImage: "linear-gradient(to top, black 55%, transparent)",
        WebkitMaskImage: "linear-gradient(to top, black 55%, transparent)",
      }}
    />
  );
}

const FUEL = [
  "One mock interview teaches more than three hours of passive videos.",
  "Your future production bug is practising on you today. Be kind to it.",
  "Interviewers remember clear thinking more than perfect answers.",
  'Saying "I\'m not sure, but here\'s how I\'d find out" is a great answer.',
];

const FEATURES = [
  { icon: "🎙️", title: "AI voice interviewer", body: "It speaks, listens and reacts to your voice in real time.", cls: "bg-[#86E0A8]" },
  { icon: "🎯", title: "Feels like the real thing", body: "Same pace and pressure as a live panel, minus the sweaty palms.", cls: "bg-[#E87565]" },
  { icon: "🔁", title: "Smart follow-ups", body: 'Say "HashMap" and it will ask what happens on a collision.', cls: "bg-[#7B9CF2]" },
  { icon: "📝", title: "Detailed feedback", body: "Get a clear report: what you nailed and exactly what to improve.", cls: "bg-[#F0D45C]" },
];

function Lobby({
  iv,
  mic,
  cam,
  setMic,
  setCam,
  onStart,
  isStarting,
  availableInterviews = 3,
  onOpenBuyModal,
  resume,
  onResume,
}: {
  iv: { name: string; icon?: string; minutes?: number };
  mic: boolean;
  cam: boolean;
  setMic: (v: boolean) => void;
  setCam: (v: boolean) => void;
  onStart: () => void;
  isStarting?: boolean;
  availableInterviews?: number;
  onOpenBuyModal?: () => void;
  resume?: ResumeState | null;
  onResume?: () => void;
}) {
  const words = (iv.name || "Technical Interview")
    .replace(/\s+(Engineer|Developer|Interview|\(Automatic\))$/gi, "")
    .split(" ");
  const [first, rest] = [words[0] || "Technical", words.slice(1).join(" ")];
  const [fuel, setFuel] = useState(0);
  const vid = useRef<HTMLVideoElement>(null);
  const [live, setLive] = useState(false);
  const [camBlocked, setCamBlocked] = useState(false);
  const [checksReady, setChecksReady] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setFuel((f) => (f + 1) % FUEL.length), 4000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!cam) {
      setLive(false);
      setCameraState("off", "lobby_toggle");
      return;
    }
    let stream: MediaStream | null = null;
    setCamBlocked(false);
    navigator.mediaDevices
      ?.getUserMedia({ video: true })
      .then((s) => {
        stream = s;
        if (vid.current) {
          vid.current.srcObject = s;
          setLive(true);
          setCameraState("ok", "lobby");
        }
      })
      .catch((err) => {
        setLive(false);
        setCamBlocked(true);
        setCameraState("blocked", String(err?.name || "lobby_error"));
      });
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, [cam]);

  const isBlocked = availableInterviews <= 0;

  return (
    <div className="min-h-screen bg-white font-sans text-[#1B1340]">
      <div className="flex items-center justify-between px-6 pt-4">
        <Link
          to="/test-mock-interviews"
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm text-[#1B1340]/70 hover:bg-[#1B1340]/5"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[#1B1340]/70">
            Available:{" "}
            <strong className={availableInterviews > 0 ? "font-semibold text-emerald-600" : "font-semibold text-amber-600"}>
              {availableInterviews}
            </strong>
          </span>
          <button
            type="button"
            onClick={onOpenBuyModal}
            className="rounded-md border border-[#1B1340]/20 px-2 py-0.5 text-xs font-medium text-[#1B1340] hover:bg-[#1B1340]/5"
          >
            Buy
          </button>
        </div>
      </div>
      <div className="mx-auto mt-2 max-w-6xl px-6">
        <div className="flex items-center justify-center gap-4 rounded-2xl px-5 py-3 text-center">
          <span className="text-4xl leading-none">😊</span>
          <div>
            <div className="text-lg font-semibold md:text-xl">
              All the best, buddy! You've got this.
            </div>
            <div className="text-sm text-[#1B1340]/60">
              Take a breath — this is practice, so every answer helps you grow.
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto mt-8 grid max-w-6xl gap-8 px-6 pb-12 md:grid-cols-2">
        <div>
          <h1 className="font-bold leading-[1] tracking-tight">
            <span className="inline-block -rotate-2 rounded-lg bg-[#F97316] px-3 pb-1 text-4xl text-white md:text-5xl">
              {first}
            </span>
            {rest && <span className="mt-1 block text-4xl md:text-5xl">{rest}</span>}
          </h1>
          <p className="mt-4 max-w-md text-sm text-[#1B1340]/70">
            Your first round is a friendly chat, not an exam. Talk it out like you would with a teammate.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            {FEATURES.map((f) => (
              <div
                key={f.title}
                className={`rounded-xl p-4 text-white transition-transform hover:-translate-y-0.5 ${f.cls}`}
              >
                <div className="text-base font-semibold">{f.title}</div>
                <div className="mt-1 text-sm leading-snug text-white/85">{f.body}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl border border-dashed border-[#1B1340]/25 bg-white p-4">
            <div className="text-[11px] font-medium uppercase tracking-wide text-[#1B1340]/60">
              Learner fuel
            </div>
            <div key={fuel} className="mt-1 text-sm font-medium">
              {FUEL[fuel]}
            </div>
          </div>
        </div>
        <div>
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-[#1B1340]">
            <video
              ref={vid}
              autoPlay
              muted
              playsInline
              className={`h-full w-full scale-x-[-1] object-cover ${live ? "" : "hidden"}`}
            />
            {!live && (
              <div className="absolute inset-0 grid place-items-center text-center">
                <div>
                  <div className="text-5xl">🙂</div>
                  <p className="mt-4 text-sm text-white/80">
                    {cam ? "Waiting for camera…" : "Camera is off. Turn it on to practise eye contact."}
                  </p>
                </div>
              </div>
            )}
            <span className="absolute bottom-4 left-4 rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white">
              You
            </span>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <LobbyToggle
              on={mic}
              onClick={() => setMic(!mic)}
              icon={mic ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              label={mic ? "Mic on" : "Mic off"}
            />
            <LobbyToggle
              on={cam}
              onClick={() => setCam(!cam)}
              icon={cam ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              label={cam ? "Camera on" : "Camera off"}
            />
            {isBlocked ? (
              <button
                onClick={onOpenBuyModal}
                className="ml-auto flex items-center justify-center gap-2 rounded-md bg-amber-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-700 min-w-[140px]"
              >
                Buy interviews to start
              </button>
            ) : (
              <button
                onClick={onStart}
                disabled={isStarting || !checksReady}
                title={checksReady ? undefined : "Finish the checks below first"}
                className="ml-auto flex items-center justify-center gap-2 rounded-md bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed min-w-[140px]"
              >
                {isStarting ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    <span>Connecting...</span>
                  </>
                ) : (
                  "Start interview"
                )}
              </button>
            )}
          </div>
          {resume?.resumable && (
            <div className="mt-4 rounded-xl border border-emerald-600/30 bg-emerald-50 p-4">
              <div className="text-sm font-semibold text-emerald-900">You have an unfinished interview</div>
              <p className="mt-1 text-sm text-emerald-900/80">
                You left {Math.max(1, Math.round((resume.seconds_since_seen || 0) / 60))} minute(s) ago. Resume within 10
                minutes to continue at the same question; your remaining time was kept.
              </p>
              <button
                onClick={onResume}
                disabled={!checksReady}
                title={checksReady ? undefined : "Finish the checks below first"}
                className="mt-3 rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Resume interview
              </button>
            </div>
          )}
          <DeviceCheck
            mic={mic}
            cam={cam}
            camLive={live}
            camBlocked={camBlocked}
            video={() => vid.current}
            onReadyChange={setChecksReady}
          />
          <p className="mt-3 text-xs text-[#1B1340]/60">
            Tip: sit near a window, look at the lens, and smile once before you start. Speak or type — pause any time.
          </p>
        </div>
      </div>
    </div>
  );
}

function LobbyToggle({
  on,
  onClick,
  icon,
  label,
}: {
  on: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-full border border-[#1B1340]/20 bg-white px-4 py-1.5 text-sm font-medium hover:bg-[#1B1340]/5"
    >
      {icon} {label}{" "}
      <span
        className={`h-2 w-2 rounded-full ${on ? "bg-emerald-500" : "bg-[#E87565]"}`}
      />
    </button>
  );
}

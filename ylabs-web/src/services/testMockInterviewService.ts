// TEST MOCK INTERVIEW: copy of mockInterviewService.ts (2026-11-26) calling /test-mock-interviews/ (backend test_views.py + test_ai_interview).
import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import type { Report } from "@/components/InterviewReport";
import { type Category, type Diff, type Interview } from "@/lib/mockInterviews";

export interface BackendQuestionNode {
  id: string;
  text: string;
  level: number;
  follow_ups?: BackendQuestionNode[];
}

export interface BackendMockInterview {
  id: string;
  title: string;
  description: string;
  instructions: string;
  max_duration: number;
  interview_mode: string;
  products?: string[];
  required_skills: string[];
  optional_skills: string[];
  publish_status: string;
  participants_count: number;
  user_progress?: {
    completed_count: number;
    is_master: boolean;
  } | null;
  my_submissions?: any[];
  predefined_tree: BackendQuestionNode[];
  created_at?: string;
  updated_at?: string;
}

export interface StartInterviewResponse {
  submission_id: string;
  interview_session_id?: string;
  chat_session_id?: string;
  status: string;
  first_question: string;
  first_question_id?: string;
  first_question_type?: string;
  interview_type?: string;
  interview_mode?: string;
  num_questions?: number;
  available_interviews?: number;
  progress?: {
    completed_count: number;
    is_master: boolean;
  };
}

export interface CandidateMockInterviewQuota {
  free_interviews: number;
  purchased_interviews: number;
  used_interviews: number;
  available_interviews: number;
  total_granted: number;
}

export interface NextQuestionResponse {
  question: string;
  is_finished: boolean;
  question_id?: string;
  question_kind?: string;
  question_type?: string;
  /** TEST: the question alone (no acknowledgement / transition): what "repeat" says. */
  repeat_text?: string;
  competency_targets?: string[];
  rationale?: string;
  /** Seconds of candidate silence before the client sends status "silence" (15 normally, 60 after a wait request). */
  silence_timeout_seconds?: number;
  /** Set when the candidate asked us to wait ("give me a minute"). */
  wait_seconds?: number;
  /** Silence arrived inside the wait window: stay quiet, nothing to speak. */
  waiting?: boolean;
  /** The reply is an "are you still there?" check, not a new question. */
  presence_check?: boolean;
  /** Coding questions: visible tests for the Run button (input = JSON array of arguments). */
  sample_tests?: { input: string; expected_output: string }[];
  /** Reply to an idle/Run event while coding (not a new question). */
  coding_event?: boolean;
  hints_used?: number;
}

export interface CodingEventPayload {
  event_type: "idle" | "run";
  code: string;
  language: string;
  idle_seconds?: number;
  idle_count?: number;
  /** Idle events: the last Run result for the current code, so hints can focus on a failing test. */
  last_run?: CodingEventPayload["run"];
  /** Run events: the same test failed again (Alex offers a hint instead of asking again). */
  repeat_failure?: boolean;
  run?: {
    status: string;
    error?: string;
    output?: string;
    passed: number;
    total: number;
    failures?: { input: string; expected: string; actual: string }[];
  };
}

/** Live coding coaching: tell the interviewer the candidate is idle or ran their code (not scored). */
export async function sendCodingEvent(
  interviewId: string,
  sessionId: string,
  payload: CodingEventPayload
): Promise<NextQuestionResponse | null> {
  try {
    return await yhubApiAuthUtil.post<NextQuestionResponse>(`/test-mock-interviews/${interviewId}/get_next_question/`, {
      source: "student",
      interview_session_id: sessionId,
      user_answer: "",
      status: "coding_event",
      ...payload,
    });
  } catch (err) {
    console.warn("Coding event failed:", err);
    return null;
  }
}

export function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

export function mapBackendToInterview(item: BackendMockInterview): Interview {
  const titleLower = (item.title || "").toLowerCase();
  const descLower = (item.description || "").toLowerCase();
  const skills = (item.required_skills || []).map((s) => s.toLowerCase()).join(" ");
  const allText = `${titleLower} ${descLower} ${skills}`;

  // Determine Category dynamically based on backend skills / text
  let category: Category = "Backend";
  if (titleLower.includes("node") || titleLower.includes("express")) {
    category = "Backend";
  } else if (titleLower.includes("python") && !titleLower.includes("machine learning")) {
    category = "Backend";
  } else if (
    titleLower.includes("llm") ||
    titleLower.includes("agent") ||
    titleLower.includes("ai engineer") ||
    titleLower.includes("artificial intelligence") ||
    titleLower.includes("machine learning") ||
    titleLower.includes("deep learning") ||
    skills.includes("machine learning") ||
    skills.includes("deep learning") ||
    skills.includes("model evaluation") ||
    /\b(ai engineer|ml engineer|data scientist)\b/i.test(allText)
  ) {
    category = "AI/ML";
  } else if (
    allText.includes("frontend") ||
    allText.includes("react") ||
    allText.includes("css") ||
    allText.includes("html") ||
    allText.includes("javascript") ||
    allText.includes("ui")
  ) {
    category = "Frontend";
  } else if (
    allText.includes("system design") ||
    allText.includes("hld") ||
    allText.includes("lld") ||
    allText.includes("scalable systems")
  ) {
    category = "System Design";
  } else if (
    allText.includes("data") ||
    allText.includes("sql") ||
    allText.includes("database") ||
    allText.includes("postgres") ||
    allText.includes("mongodb") ||
    allText.includes("nosql")
  ) {
    category = "Data";
  } else if (
    allText.includes("devops") ||
    allText.includes("kubernetes") ||
    allText.includes("docker") ||
    allText.includes("cloud") ||
    allText.includes("aws")
  ) {
    category = "DevOps & Cloud";
  } else if (allText.includes("security") || allText.includes("owasp") || allText.includes("auth")) {
    category = "Security";
  } else if (allText.includes("behavioural") || allText.includes("hr")) {
    category = "Behavioural";
  }

  // Determine Icon & Color
  let icon = "💻";
  let color = "primary";
  if (titleLower.includes("node")) {
    icon = "https://cdn.jsdelivr.net/gh/devicons/devicon/icons/nodejs/nodejs-original.svg";
    color = "emerald";
  } else if (titleLower.includes("python")) {
    icon = "🐍";
    color = "info";
  } else if (titleLower.includes("mongodb") || titleLower.includes("mongo")) {
    icon = "🍃";
    color = "success";
  } else if (titleLower.includes("react")) {
    icon = "https://cdn.jsdelivr.net/gh/devicons/devicon/icons/react/react-original.svg";
    color = "info";
  } else if (titleLower.includes("mysql")) {
    icon = "https://cdn.jsdelivr.net/gh/devicons/devicon/icons/mysql/mysql-original.svg";
    color = "primary";
  } else if (titleLower.includes("postgres")) {
    icon = "https://cdn.jsdelivr.net/gh/devicons/devicon/icons/postgresql/postgresql-original.svg";
    color = "primary";
  } else if (
    titleLower.includes("html") ||
    titleLower.includes("javascript") ||
    titleLower.includes("css")
  ) {
    icon = "https://cdn.jsdelivr.net/gh/devicons/devicon/icons/javascript/javascript-original.svg";
    color = "warning";
  } else if (titleLower.includes("llm") || titleLower.includes("agent")) {
    icon = "🧠";
    color = "info";
  } else if (category === "AI/ML" || titleLower.includes("machine learning")) {
    icon = "🤖";
    color = "info";
  } else if (category === "Frontend" || titleLower.includes("frontend")) {
    icon = "⚛️";
    color = "info";
  } else if (category === "System Design") {
    icon = "🏛️";
    color = "primary";
  } else if (category === "DevOps & Cloud") {
    icon = "☸️";
    color = "info";
  } else if (category === "Data") {
    icon = "🗄️";
    color = "primary";
  } else if (titleLower.includes("java")) {
    icon = "☕";
    color = "warning";
  }

  // Determine Difficulty dynamically from backend max_duration
  let difficulty: Diff = "Intermediate";
  if (item.max_duration <= 30) difficulty = "Beginner";
  else if (item.max_duration >= 50) difficulty = "Advanced";

  // Determine Role dynamically
  let role: "Fresher" | "SDE I" | "SDE II" | "Senior" = "SDE I";
  if (difficulty === "Beginner") role = "Fresher";
  else if (difficulty === "Advanced") role = item.max_duration >= 60 ? "Senior" : "SDE II";

  const completedAttempts =
    item.user_progress?.completed_count ??
    (item.my_submissions
      ? item.my_submissions.filter((s: any) => s.status === "completed").length
      : 0);

  const qCount =
    item.predefined_tree && item.predefined_tree.length > 0
      ? item.predefined_tree.length
      : Math.max(5, Math.round(item.max_duration / 5));

  return {
    slug: item.id,
    name: item.title,
    icon,
    color,
    description: item.description,
    category,
    difficulty,
    role,
    questions: qCount,
    minutes: item.max_duration || 30,
    completed: completedAttempts,
    featured: item.publish_status === "active",
    backendId: item.id,
    predefinedTree: item.predefined_tree,
    requiredSkills: item.required_skills || [],
    optionalSkills: item.optional_skills || [],
    instructions: item.instructions || "",
    interviewMode: item.interview_mode || "automatic",
    products: item.products || [],
    mySubmissions: item.my_submissions || [],
    userProgress: item.user_progress || null,
  };
}

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const CACHE_TTL_MS = 10000;
const inFlightInterviews = new Map<string, Promise<Interview[]>>();
const interviewCache = new Map<string, CacheEntry<Interview[]>>();

const inFlightSubmissions = new Map<string, Promise<any[]>>();
const submissionCache = new Map<string, CacheEntry<any[]>>();

export async function fetchBackendMockInterviews(
  product: string = "ylabs",
  forceRefresh = false
): Promise<Interview[]> {
  const cacheKey = (product || "all").toLowerCase().trim();
  const now = Date.now();

  if (!forceRefresh) {
    const cached = interviewCache.get(cacheKey);
    if (cached && now - cached.timestamp < CACHE_TTL_MS) {
      return cached.data;
    }
    const inFlight = inFlightInterviews.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }
  }

  const promise = (async () => {
    try {
      const url = product
        ? `/test-mock-interviews/?product=${encodeURIComponent(product)}`
        : "/test-mock-interviews/";
      const res = await yhubApiAuthUtil.get<any>(url);
      const rawList: BackendMockInterview[] = Array.isArray(res)
        ? res
        : res?.results && Array.isArray(res.results)
        ? res.results
        : [];

      // Filter: strictly display only mock interviews that have the specified product (e.g. ylabs)
      const filteredList = product
        ? rawList.filter((item) => {
            const products = Array.isArray(item.products)
              ? item.products.map((p) => String(p).toLowerCase().trim())
              : [];
            // TEST: "ylabs_test" = interviews that exist only for the test version (e.g. blueprint interviews)
            return products.includes(product.toLowerCase().trim()) || products.includes("ylabs_test");
          })
        : rawList;

      const mapped = filteredList.map(mapBackendToInterview);

      interviewCache.set(cacheKey, { data: mapped, timestamp: Date.now() });
      return mapped;
    } catch (err) {
      console.error("Failed to load real mock interviews from backend:", err);
      return [];
    } finally {
      inFlightInterviews.delete(cacheKey);
    }
  })();

  inFlightInterviews.set(cacheKey, promise);
  return promise;
}

export async function fetchMockInterviewBySlugOrId(slugOrId: string): Promise<Interview | null> {
  try {
    const raw = await yhubApiAuthUtil.get<BackendMockInterview>(`/test-mock-interviews/${slugOrId}/`);
    if (raw && raw.id) {
      return mapBackendToInterview(raw);
    }
  } catch {
    try {
      const all = await fetchBackendMockInterviews("ylabs");
      const match = all.find(
        (i) => i.slug === slugOrId || i.backendId === slugOrId || slugifyTitle(i.name) === slugOrId
      );
      if (match) return match;
    } catch {}
  }

  return null;
}

export async function fetchUserInterviewSubmissions(
  product: string = "ylabs",
  forceRefresh = false
): Promise<any[]> {
  const cacheKey = (product || "all").toLowerCase().trim();
  const now = Date.now();

  if (!forceRefresh) {
    const cached = submissionCache.get(cacheKey);
    if (cached && now - cached.timestamp < CACHE_TTL_MS) {
      return cached.data;
    }
    const inFlight = inFlightSubmissions.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }
  }

  const promise = (async () => {
    try {
      const url = product
        ? `/test-mock-interviews/my_interviews/?product=${encodeURIComponent(product)}`
        : "/test-mock-interviews/my_interviews/";
      const res = await yhubApiAuthUtil.get<any[]>(url);
      const data = Array.isArray(res) ? res : [];
      submissionCache.set(cacheKey, { data, timestamp: Date.now() });
      return data;
    } catch {
      return [];
    } finally {
      inFlightSubmissions.delete(cacheKey);
    }
  })();

  inFlightSubmissions.set(cacheKey, promise);
  return promise;
}

export async function startBackendInterview(
  interviewId: string,
  options?: { experience_level?: string; duration?: number }
): Promise<StartInterviewResponse | null> {
  try {
    const payload = {
      source: "student",
      experience_level: options?.experience_level || "Beginner",
      selected_duration: options?.duration || 30,
      force: true,
    };
    const res = await yhubApiAuthUtil.post<StartInterviewResponse>(
      `/test-mock-interviews/${interviewId}/start_interview/`,
      payload
    );
    return res;
  } catch (err: any) {
    console.error("Failed to start backend interview:", err);
    throw err;
  }
}

export async function submitBackendAnswer(
  interviewId: string,
  payload: {
    interview_session_id: string;
    user_answer: string;
    status?: string;
    /** Why the interview ended (evidence for the post-interview evaluation). */
    end_reason?: string;
  }
): Promise<NextQuestionResponse | null> {
  try {
    const res = await yhubApiAuthUtil.post<NextQuestionResponse>(
      `/test-mock-interviews/${interviewId}/get_next_question/`,
      {
        source: "student",
        ...payload,
      }
    );
    return res;
  } catch (err) {
    console.error("Failed to submit answer to backend dynamic engine:", err);
    return null;
  }
}

export async function generateBackendReport(submissionId: string): Promise<any | null> {
  try {
    const res = await yhubApiAuthUtil.post<any>(
      `/test-mock-interview-submissions/${submissionId}/generate_report/`,
      { source: "student" }
    );
    return res;
  } catch (err) {
    try {
      const res = await yhubApiAuthUtil.post<any>(
        `/test-mock-interview-submissions/${submissionId}/generate_report/`,
        {}
      );
      return res;
    } catch {
      console.error("Failed to generate backend interview report:", err);
      return null;
    }
  }
}

export async function fetchMockInterviewQuota(): Promise<CandidateMockInterviewQuota> {
  try {
    const res = await yhubApiAuthUtil.get<CandidateMockInterviewQuota>("/test-mock-interviews/quota/");
    if (res && typeof res.available_interviews === "number") {
      return res;
    }
  } catch (err) {
    console.warn("Could not fetch mock interview quota from server:", err);
  }
  return {
    free_interviews: 3,
    purchased_interviews: 0,
    used_interviews: 0,
    available_interviews: 3,
    total_granted: 3,
  };
}

export interface DictationResult {
  /** Clean code to put in the editor ("" when the transcript was conversation). */
  code: string;
  /** The transcript was conversation (a question, "end the test", "give me a hint"...), not dictated code. */
  isSpeech: boolean;
  /** The candidate asked to end the interview. */
  endIntent: boolean;
  /** The original spoken text, to send to the interviewer when isSpeech is true. */
  speechText: string;
}

/**
 * Turns dictated code into clean code, and tells conversation apart from code.
 * Conversation must never be written into the editor; send speechText to the interview instead.
 */
export async function polishDictation(text: string, language: string = "python"): Promise<DictationResult> {
  const empty: DictationResult = { code: "", isSpeech: false, endIntent: false, speechText: "" };
  if (!text || !text.trim()) return empty;
  try {
    const res = await yhubApiAuthUtil.post<{
      polished_code?: string;
      is_speech?: boolean;
      end_intent?: boolean;
      speech_text?: string;
    }>("/test-mock-interviews/polish_query/", { text, language });
    return {
      code: (res?.polished_code || "").trim(),
      isSpeech: !!res?.is_speech,
      endIntent: !!res?.end_intent,
      speechText: res?.speech_text || (res?.is_speech ? text : ""),
    };
  } catch (err) {
    console.warn("Could not polish dictation with backend AI:", err);
    // Keep what the candidate dictated; never invent code.
    return { ...empty, code: text };
  }
}


// ── TEST (Technical Safety): rejoin within 10 minutes ────────────────────────────────────────────
export type ResumeState = {
  resumable: boolean;
  submission_id?: number | string;
  interview_session_id?: string;
  elapsed_seconds?: number;
  duration_minutes?: number;
  seconds_since_seen?: number;
  log?: { who: "ai" | "me"; text: string }[];
  question_type?: string;
};

/** An unfinished test interview seen within the last 10 minutes (older ones are ended by the server). */
export async function fetchResumeState(interviewId: string): Promise<ResumeState> {
  try {
    const res = await yhubApiAuthUtil.get<ResumeState>(`/test-mock-interviews/${interviewId}/resume_state/`);
    return res && typeof res === "object" ? res : { resumable: false };
  } catch {
    return { resumable: false };
  }
}

/** The page is still open: the server keeps last_seen_at and the time used (never throws). */
export async function sendHeartbeat(interviewId: string, body: { interview_session_id: string; elapsed_seconds: number }) {
  try {
    await yhubApiAuthUtil.post(`/test-mock-interviews/${interviewId}/heartbeat/`, body);
  } catch {
    /* next heartbeat retries */
  }
}

// ── Answer delivery (was services/testMockAnswerDelivery.ts) ──
// TEST MOCK INTERVIEW: copy of testAnswerDelivery.ts (2026-11-26) posting answers to /test-mock-interviews/.
/**
 * TEST mock interview only: sends an answer to Alex reliably.
 *
 * Every answer carries a one-time answer_id. The backend processes each answer_id once
 * (mockinterviews/test_stt/answer_turns.py), so retrying is always safe:
 *   - network error / timeout (30 s) / 5xx: retried after 1, 2, 4, 4, 4 s with the same answer_id;
 *   - 202 "processing" (a previous attempt is still running): asked again every 2 s (up to 2 min);
 *   - a reply that got lost on the way back is returned again by the server (no second scoring).
 * With `onSay`, the reply is streamed (same single request): Alex's spoken line arrives as soon as it
 * is written, so his voice can start while the rest of the reply is still being finished.
 * The real mock interview does not import this file.
 */

const RETRY_DELAYS_MS = [1000, 2000, 4000, 4000, 4000];
const REQUEST_TIMEOUT_MS = 30000;
const PROCESSING_POLL_MS = 2000;
const PROCESSING_MAX_MS = 120000;

const vitarkaDebug = () => {
  try {
    return localStorage.getItem("vitarkaDebug") === "1";
  } catch {
    return false;
  }
};
const log = (...a: unknown[]) => {
  if (vitarkaDebug()) console.info("[Vitarka answer]", ...a);
};
const warn = (...a: unknown[]) => {
  if (vitarkaDebug()) console.warn("[Vitarka answer]", ...a);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function newAnswerId(): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "")
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `ans${rand}`.slice(0, 40);
}

export type DeliveryResult =
  | { ok: true; res: NextQuestionResponse & { replayed?: boolean } }
  | { ok: false; error: string };

type HttpError = Error & { status: number };
const httpError = (message: string, status: number): HttpError => Object.assign(new Error(message), { status });

function apiBase(): string {
  const env = import.meta.env as Record<string, string | undefined>;
  return (env.VITE_YHUB_BACKEND_API_BASE_URL || env.VITE_BACKEND_API_BASE_URL || "http://localhost:8003/api").replace(/\/$/, "");
}

/** POST with a streamed reply (lines of JSON). Returns the final result's data. */
async function postStreamed(url: string, body: object, signal: AbortSignal, onSay: (text: string) => void, renewed = false): Promise<any> {
  const token = localStorage.getItem("access") || "";
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${url}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw httpError("Network error occurred", 0);
  }
  if (res.status === 401 && !renewed) {
    try {
      await yhubApiAuthUtil.get("/mock-interviews/quota/"); // renews the login token the app's usual way
    } catch {}
    return postStreamed(url, body, signal, onSay, true);
  }
  if (!res.ok || !res.body) throw httpError(`HTTP ${res.status}`, res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw httpError("Network error occurred", 0); // connection dropped mid-reply: retry (same answer id)
    }
    if (chunk.done) break;
    buffered += decoder.decode(chunk.value, { stream: true });
    let nl: number;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      if (!line) continue;
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type === "say" && typeof event.text === "string") {
        try {
          onSay(event.text);
        } catch {}
      } else if (event.type === "result") {
        if (event.status >= 200 && event.status < 300) return event.data;
        throw httpError(event.data?.error || `HTTP ${event.status}`, event.status);
      }
    }
  }
  throw httpError("Reply ended early", 0);
}

export async function deliverAnswer(
  interviewId: string,
  payload: { interview_session_id: string; user_answer: string; status?: string; input_quality?: object; [key: string]: unknown },
  answerId: string,
  onRetrying?: (attempt: number, reason: string) => void,
  onSay?: (text: string) => void
): Promise<DeliveryResult> {
  let attempt = 0;
  let processingSince = 0;
  const started = Date.now();
  for (;;) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const url = `/test-mock-interviews/${interviewId}/get_next_question/`;
      const body = { source: "student", answer_id: answerId, ...payload };
      const res = onSay
        ? await postStreamed(url, { ...body, stream: true }, ctrl.signal, onSay)
        : await yhubApiAuthUtil.post<any>(url, body, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res && res.status === "processing" && res.answer_id === answerId && !res.question) {
        if (!processingSince) processingSince = Date.now();
        if (Date.now() - processingSince > PROCESSING_MAX_MS) return { ok: false, error: "The server is taking too long" };
        onRetrying?.(attempt, "processing");
        await sleep(PROCESSING_POLL_MS);
        continue;
      }
      if (attempt || processingSince) {
        log(`answer ${answerId} delivered after ${attempt} retr${attempt === 1 ? "y" : "ies"}${res?.replayed ? " (server had already processed it: stored reply returned)" : ""} in ${Date.now() - started} ms`);
      }
      return { ok: true, res };
    } catch (e: any) {
      clearTimeout(timer);
      const status = typeof e?.status === "number" ? e.status : 0;
      const retryable = status === 0 || status >= 500 || status === 408 || status === 429;
      const reason = status ? `HTTP ${status}` : ctrl.signal.aborted ? "timed out" : "network error";
      if (!retryable) {
        warn(`answer ${answerId} rejected (${reason}): ${e?.message || ""}`);
        return { ok: false, error: e?.message || reason };
      }
      if (attempt >= RETRY_DELAYS_MS.length) {
        warn(`answer ${answerId} could not be delivered after ${attempt} retries (${reason})`);
        return { ok: false, error: reason };
      }
      const delay = RETRY_DELAYS_MS[attempt];
      attempt++;
      warn(`answer ${answerId} not delivered (${reason}); retry ${attempt} in ${delay} ms with the same answer id`);
      onRetrying?.(attempt, reason);
      await sleep(delay);
    }
  }
}

// ── Local report storage (was lib/testMockInterviewReports.ts) ──
// TEST MOCK INTERVIEW: copy of mockInterviewReports.ts (2026-11-26) with separate local-storage keys.

const key = (slug: string) => `yuvro-test-mock-interview-report:${slug}`;
const historyKey = (slug: string) => `yuvro-test-mock-interview-history:${slug}`;

/**
 * Purges all mock interview reports and histories from browser storage.
 * Reports, transcripts, and scores must NEVER be stored in client-side storage
 * and must come strictly from the backend API.
 */
export function purgeMockInterviewStorage(slug?: string) {
  try {
    if (slug) {
      localStorage.removeItem(key(slug));
      localStorage.removeItem(historyKey(slug));
      sessionStorage.removeItem(key(slug));
      sessionStorage.removeItem(historyKey(slug));
    }
    localStorage.removeItem("yuvro-mock-interviews-enrolled");
    localStorage.removeItem("yuvro_real_mock_interviews_enrolled");
  } catch {}
}

export function readInterviewReport(slug: string): Report | null {
  purgeMockInterviewStorage(slug);
  return null;
}

/** TEST review page: the generated and checked questions of one interview (with answer keys). */
/** TEST: the learner's latest finished attempt with scored topics ("View report"); null if none. */
export async function fetchLatestReportSession(interviewId: string): Promise<string | null> {
  const res = await yhubApiAuthUtil.get<any>(`/test-mock-interviews/${interviewId}/latest_report_session/`);
  return res?.interview_session_id || null;
}

/** TEST: the learner's report for the topic part. status: running | scoring | ready | no_topics. */
export async function fetchTopicReport(interviewId: string, sessionId: string): Promise<any> {
  return yhubApiAuthUtil.get<any>(
    `/test-mock-interviews/${interviewId}/topic_report/?interview_session_id=${encodeURIComponent(sessionId)}`
  );
}

export async function fetchQuestionBank(interviewId: string, sessionId: string): Promise<any> {
  const res = await yhubApiAuthUtil.get<any>(
    `/test-mock-interviews/${interviewId}/question_bank/?interview_session_id=${encodeURIComponent(sessionId)}`
  );
  return res;
}

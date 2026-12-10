import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import { creditEvents } from "@/context/creditEvents";
import type { SDNode, SDEdge } from "@/components/sysdesign/DesignCanvas";
import type { ApiEndpoint } from "@/components/sysdesign/ApiDesigner";
import type {
  AISession,
  DesignView,
  MentorMode,
  Plan,
  PlanSection,
  PlanStep,
  StepCheck,
  StudioApi,
} from "./SystemDesignStudio";

export interface BoardSnapshot {
  nodes: SDNode[];
  edges: SDEdge[];
  seq: string;
  schema: string;
  apis: ApiEndpoint[];
  notes: Partial<Record<DesignView, string>>;
}

export interface BackendAgent {
  id: string;
  name: string;
  provider?: string;
  model_name?: string;
}

export interface ChatHistorySession {
  id: string;
  title?: string;
  created_at?: string;
  message_count?: number;
  mode?: string;
  metadata?: { mode?: string };
  extra_params?: { mode?: string };
}

export interface ChatTranscriptMessage {
  id: string;
  message_type: "user" | "assistant" | "system";
  content: string;
  created_at?: string;
}

const PLAN_JSON_KEY = ".yuvro-developer/plan/plan.json";
const PLAN_MD_KEY = ".yuvro-developer/plan/plan.md";

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function getApiBaseUrl(): string {
  return (
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_YHUB_BACKEND_API_BASE_URL) ||
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_BASE_URL) ||
    "/api"
  );
}

/** Serialize Plan → `.yuvro-developer/plan/plan.md` + `versions/vN.md` + `plan.json` (one plan per problem). */
export function serializePlanToFiles(plan: Plan | null): Record<string, string> {
  if (!plan) return {};

  const renderVersionMd = (versionNum: number): string => {
    const v = plan.versions.find((ver) => ver.version === versionNum) ?? plan.versions[plan.versions.length - 1];
    if (!v) return "";
    if (v.markdownOverride !== undefined) return v.markdownOverride;
    const lines: string[] = [
      `# Implementation Plan: ${plan.name}`,
      `Created: ${plan.createdAt} · Mode: Yuvro AI Mentor Plan`,
      "",
    ];
    v.sections.forEach((section, i) => {
      lines.push(`## ${i + 1} · ${section.title}`);
      section.steps.forEach((step) => {
        const done =
          (step.checks.length > 0 && step.checks.every((c) => c.passed)) ||
          (step.checks.length === 0 && Boolean(step.selfMarkedDone));
        lines.push(`- [${done ? "x" : " "}] ${step.number} ${step.title}`);
        if (step.checks.length) {
          lines.push(`  > done when: ${step.checks.map((c) => c.label).join(", ")}`);
        }
        if (step.notes.trim()) {
          step.notes
            .trim()
            .split("\n")
            .forEach((n, idx) =>
              lines.push(`  > ${idx === 0 ? "my thinking: " : ""}${n.replace(/^-\s*/, "")}`)
            );
        }
      });
      lines.push("");
    });
    return lines.join("\n");
  };

  const files: Record<string, string> = {
    [PLAN_MD_KEY]: renderVersionMd(plan.currentVersion),
    [PLAN_JSON_KEY]: JSON.stringify(plan),
  };

  for (const v of plan.versions) {
    files[`.yuvro-developer/plan/versions/v${v.version}.md`] = renderVersionMd(v.version);
  }

  return files;
}

/** Load a saved Plan from the persisted `plans` file dictionary (returns null if none). */
export function loadPlanFromFiles(plans?: Record<string, string> | null): Plan | null {
  if (!plans || typeof plans !== "object") return null;
  const rawJson = plans[PLAN_JSON_KEY];
  if (!rawJson || !rawJson.trim()) return null;
  try {
    const parsed = JSON.parse(rawJson) as Plan;
    if (!parsed || !Array.isArray(parsed.versions) || parsed.versions.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// ===== Real Board Check Evaluator =====

const COMPONENT_SYNONYMS: Array<[RegExp, RegExp]> = [
  [/\b(web\s*client|client|browser|frontend|user\s*app)\b/i, /\b(web\s*client|client|browser|frontend|user|actor|mobile)\b/i],
  [/\b(mobile\s*app|mobile|ios|android)\b/i, /\b(mobile|ios|android|app)\b/i],
  [/\b(load\s*balancer|balancer|lb|alb|nlb|reverse\s*proxy)\b/i, /\b(load\s*balancer|balancer|lb|alb|nlb|nginx|haproxy|reverse\s*proxy)\b/i],
  [/\b(api\s*gateway|gateway)\b/i, /\b(api\s*gateway|gateway|kong|apigee)\b/i],
  [/\b(cache|redis|memcached|in-memory)\b/i, /\b(cache|redis|memcached|elasticache|in-memory)\b/i],
  [/\b(database|db|postgres|postgresql|mysql|sql|storage|datastore|data\s*store)\b/i, /\b(database|db|postgres|postgresql|mysql|sql|mongo|dynamo|cassandra|datastore|storage)\b/i],
  [/\b(queue|kafka|sqs|rabbitmq|message\s*broker|event\s*bus)\b/i, /\b(queue|kafka|sqs|rabbitmq|mq|broker|event)\b/i],
  [/\b(cdn|cloudfront|edge)\b/i, /\b(cdn|cloudfront|akamai|fastly|edge)\b/i],
  [/\b(worker|consumer|background)\b/i, /\b(worker|consumer|job|processor)\b/i],
  [/\b(s3|object\s*storage|blob)\b/i, /\b(s3|object\s*storage|blob|gcs)\b/i],
];

function nodeMatchesTerm(node: SDNode, term: string): boolean {
  const cleanTerm = term.trim().toLowerCase();
  if (!cleanTerm) return false;
  const nodeText = `${node.label} ${node.kind} ${node.tag ?? ""}`.toLowerCase();
  if (nodeText.includes(cleanTerm)) return true;

  for (const [termRe, nodeRe] of COMPONENT_SYNONYMS) {
    if (termRe.test(cleanTerm) && nodeRe.test(nodeText)) {
      return true;
    }
  }

  // Token overlap fallback (e.g. "URL Service" matches "Shortener Service" or "URL Shortener")
  const tokens = cleanTerm.split(/\s+/).filter((t) => t.length > 2 && !["node", "the", "and", "for", "with"].includes(t));
  return tokens.length > 0 && tokens.every((tok) => nodeText.includes(tok));
}

function parseDbmlTables(schema: string): Array<{ name: string; body: string; refs: string[] }> {
  const tables: Array<{ name: string; body: string; refs: string[] }> = [];
  const tableRe = /Table\s+["'`]?([a-zA-Z0-9_]+)["'`]?\s*(?:as\s+[a-zA-Z0-9_]+\s*)?\{([^}]*)\}/gi;
  let m: RegExpExecArray | null;
  while ((m = tableRe.exec(schema)) !== null) {
    const name = m[1].toLowerCase();
    const body = m[2];
    const refs: string[] = [];
    const inlineRefRe = /ref:\s*[<>-]\s*([a-zA-Z0-9_.]+)/gi;
    let rm: RegExpExecArray | null;
    while ((rm = inlineRefRe.exec(body)) !== null) {
      refs.push(rm[1].toLowerCase());
    }
    tables.push({ name, body: body.toLowerCase(), refs });
  }
  // Standalone Ref lines
  const standaloneRefRe = /Ref:\s*([a-zA-Z0-9_.]+)\s*[<>-]\s*([a-zA-Z0-9_.]+)/gi;
  let srm: RegExpExecArray | null;
  while ((srm = standaloneRefRe.exec(schema)) !== null) {
    const leftTable = srm[1].split(".")[0].toLowerCase();
    const right = srm[2].toLowerCase();
    const tbl = tables.find((t) => t.name === leftTable);
    if (tbl) tbl.refs.push(right);
  }
  return tables;
}

export function evaluateCheckAgainstBoard(
  label: string,
  view: DesignView,
  board: BoardSnapshot
): boolean {
  const l = label.trim();
  const lower = l.toLowerCase();

  // 1. Edge / connection arrow checks ("Web Client → Load Balancer", "A -> B")
  const arrowMatch = l.match(/^(.+?)\s*(?:→|->|=>)\s*(.+)$/);
  if (arrowMatch && view === "hld") {
    const leftTerm = arrowMatch[1].replace(/\b(on board|connected)\b/gi, "").trim();
    const rightTerm = arrowMatch[2].replace(/\b(on board|connected)\b/gi, "").trim();
    const byId = new Map(board.nodes.map((n) => [n.id, n]));
    return board.edges.some((edge) => {
      const fromNode = byId.get(edge.from);
      const toNode = byId.get(edge.to);
      if (!fromNode || !toNode) return false;
      return nodeMatchesTerm(fromNode, leftTerm) && nodeMatchesTerm(toNode, rightTerm);
    });
  }

  if (view === "hld") {
    if (board.nodes.length === 0) return false;

    // Labelled paths / edges check
    if (/\blabel(l?ed|s)?\b/i.test(lower) && /\b(path|edge|connection|read|write|flow)s?\b/i.test(lower)) {
      const labeled = board.edges.filter((e) => Boolean(e.label && e.label.trim().length > 0));
      if (/\bread\b/i.test(lower) && /\bwrite\b/i.test(lower)) {
        return labeled.length >= 2;
      }
      return labeled.length >= 1;
    }

    // "Connect X to Y" or "X connected to Y"
    const connectMatch = l.match(/connect\s+(.+?)\s+(?:to|and|with)\s+(.+)/i);
    if (connectMatch) {
      const aTerm = connectMatch[1].trim();
      const bTerm = connectMatch[2].trim();
      const byId = new Map(board.nodes.map((n) => [n.id, n]));
      return board.edges.some((edge) => {
        const fromNode = byId.get(edge.from);
        const toNode = byId.get(edge.to);
        if (!fromNode || !toNode) return false;
        return (
          (nodeMatchesTerm(fromNode, aTerm) && nodeMatchesTerm(toNode, bTerm)) ||
          (nodeMatchesTerm(fromNode, bTerm) && nodeMatchesTerm(toNode, aTerm))
        );
      });
    }

    // Node presence checks ("Web Client on board", "Cache node on read path", etc.)
    const cleanedTerm = l
      .replace(/\b(on\s+board|on\s+the\s+board|on\s+read\s+path|on\s+write\s+path|added|present|node)\b/gi, "")
      .trim();
    const matchedNodes = board.nodes.filter((n) => nodeMatchesTerm(n, cleanedTerm));
    if (matchedNodes.length === 0) return false;

    if (/\bon\s+(?:read|write)\s+path\b/i.test(lower)) {
      return matchedNodes.some((n) => board.edges.some((e) => e.from === n.id || e.to === n.id));
    }
    return true;
  }

  if (view === "schema") {
    const schemaText = board.schema.trim();
    if (!schemaText) return false;
    const tables = parseDbmlTables(schemaText);
    if (tables.length === 0) return false;

    const words = lower.match(/[a-z][a-z0-9_]{2,}/g) || [];
    const ignored = new Set(["table", "tables", "with", "unique", "primary", "key", "keys", "references", "reference", "index", "indexed", "column", "columns", "for", "and", "the", "store"]);

    // Foreign key / reference check: "X table references Y"
    const refMatch = lower.match(/\b([a-z0-9_]+)\s+table\s+references?\s+([a-z0-9_]+)\b/);
    if (refMatch) {
      const src = refMatch[1];
      const tgt = refMatch[2];
      const srcTable = tables.find((t) => t.name === src || t.name.startsWith(src.replace(/s$/, "")));
      if (!srcTable) return false;
      const tgtStem = tgt.replace(/s$/, "");
      return (
        srcTable.refs.some((r) => r.includes(tgt) || r.includes(tgtStem)) ||
        srcTable.body.includes(`ref:`) && (srcTable.body.includes(tgt) || srcTable.body.includes(tgtStem))
      );
    }

    // Check specific table name if "<name> table"
    const tblMatch = lower.match(/\b([a-z0-9_]+)\s+table\b/);
    if (tblMatch) {
      const tblName = tblMatch[1];
      const table = tables.find((t) => t.name === tblName || t.name.startsWith(tblName.replace(/s$/, "")));
      if (!table) return false;
      if (/\bunique\b/.test(lower) && !table.body.includes("unique")) return false;
      if (/\bpk|primary\b/.test(lower) && !table.body.includes("pk")) return false;

      const extraCols = words.filter((w) => w !== tblName && !ignored.has(w));
      return extraCols.every((col) => table.body.includes(col));
    }

    const lowerSchema = schemaText.toLowerCase();
    const meaningful = words.filter((w) => !ignored.has(w));
    return meaningful.length > 0
      ? meaningful.some((w) => lowerSchema.includes(w))
      : tables.length > 0;
  }

  if (view === "sequence") {
    const seqText = board.seq.trim();
    if (!seqText) return false;
    const lowerSeq = seqText.toLowerCase();
    const hasArrows = /(->>|-->>|->|-->)/.test(seqText);
    if (!hasArrows) return false;

    if (/\balt\b/.test(lower)) {
      if (!/\balt\b/.test(lowerSeq)) return false;
      if (/\bhit\b/.test(lower) && /\bmiss\b/.test(lower)) {
        return /\bhit\b/.test(lowerSeq) && /\bmiss\b/.test(lowerSeq);
      }
      return true;
    }

    const tokens = (lower.match(/[a-z][a-z0-9_]{2,}/g) || []).filter(
      (w) => !["draw", "show", "with", "and", "the", "for", "block", "flow", "diagram", "sequence"].includes(w)
    );
    return tokens.length === 0 ? hasArrows : tokens.some((t) => lowerSeq.includes(t));
  }

  if (view === "api") {
    if (board.apis.length === 0) return false;
    const methodMatch = l.match(/\b(GET|POST|PUT|PATCH|DELETE)\b/i);
    const statusMatch = l.match(/\b([2345]\d{2})\b/);
    const pathMatch = l.match(/\/[a-zA-Z0-9_/{}-]+/);

    return board.apis.some((ep) => {
      if (methodMatch && ep.method.toUpperCase() !== methodMatch[1].toUpperCase()) return false;
      if (statusMatch && !(ep.status || "").includes(statusMatch[1])) return false;
      if (pathMatch) {
        const expectedSegs = pathMatch[0].toLowerCase().split("/").filter(Boolean);
        const epPath = (ep.path || "").toLowerCase();
        if (!expectedSegs.some((seg) => !seg.startsWith("{") && epPath.includes(seg))) {
          return false;
        }
      }
      const tokens = (lower.match(/[a-z]{3,}/g) || []).filter(
        (w) => !["get", "post", "put", "patch", "delete", "endpoint", "returns", "return", "with", "the", "and", "api"].includes(w)
      );
      if (!methodMatch && !pathMatch && tokens.length > 0) {
        const hay = `${ep.method} ${ep.path} ${ep.summary || ""} ${ep.request || ""} ${ep.response || ""}`.toLowerCase();
        return tokens.some((t) => hay.includes(t));
      }
      return true;
    });
  }

  return false;
}

// ===== AI Gateway Streaming Helper =====

export function buildSystemDesignContext(problemName: string, activeTab: DesignView, board: BoardSnapshot): string {
  const tabNames: Record<DesignView, string> = {
    hld: "High Level Architecture (HLD)",
    schema: "Database Schema (DBML)",
    sequence: "Sequence Diagram (Mermaid)",
    api: "REST APIs",
  };

  return `System Design Studio — Problem: ${problemName}
Active View: ${tabNames[activeTab]}

[CURRENT BOARD STATE ACROSS ALL 4 VIEWS]
1. HLD Nodes & Edges (${board.nodes.length} nodes, ${board.edges.length} connections):
${board.nodes.length > 0 ? JSON.stringify({ nodes: board.nodes, edges: board.edges }, null, 2) : "(Empty HLD board)"}

2. Database Schema (DBML):
\`\`\`dbml
${board.schema || "(No DBML tables yet)"}
\`\`\`

3. Sequence Diagram (Mermaid):
\`\`\`mermaid
${board.seq || "(No sequence diagram yet)"}
\`\`\`

4. REST API Endpoints (${board.apis.length}):
${board.apis.length > 0 ? JSON.stringify(board.apis, null, 2) : "(No REST API endpoints yet)"}

5. Learner Notes (Approach / Assumptions / Trade-offs):
${JSON.stringify(board.notes, null, 2)}`.trim();
}

export interface RunAIRequestOptions {
  prompt: string;
  pageContent: string;
  mode: "ask" | "plan" | "agent" | "bugfix";
  title: string;
  agent: BackendAgent | null;
  byok: boolean;
  sessionId?: string | null;
  onToken?: (accumulatedText: string) => void;
}

export async function runAIRequest(opts: RunAIRequestOptions): Promise<{
  sessionId: string | null;
  content: string;
  durationSec: number;
  creditsUsed?: number;
}> {
  const token = yhubApiAuthUtil.getAuthToken();
  if (!token) {
    throw new Error("Please log in to use AI Mentor.");
  }

  const startedAt = Date.now();
  let sid = opts.sessionId || null;

  if (!sid && opts.agent?.id) {
    try {
      const created = await yhubApiAuthUtil.post<{ id: string }>("/sessions/", {
        ai_agent: opts.agent.id,
        page: "learn",
        title: opts.title,
        page_content: opts.pageContent,
        mode: opts.mode,
      });
      if (created?.id) sid = created.id;
    } catch {
      // Fallback to quick_chat if session creation fails
    }
  }

  const baseUrl = getApiBaseUrl();
  const endpoint = sid && !sid.startsWith("local-")
    ? `${baseUrl}/sessions/${sid}/send_message/`
    : `${baseUrl}/chat/quick_chat/`;

  const body = {
    message: opts.prompt,
    temperature: 0.7,
    max_tokens: 4096,
    page_content: opts.pageContent,
    stream: true,
    ai_agent_id: opts.agent?.id ?? null,
    use_byok: opts.byok,
    ...(opts.byok && opts.agent?.provider ? { byok_provider: opts.agent.provider } : {}),
  };

  const doFetch = (authToken: string) =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(body),
    });

  let response = await doFetch(token);
  if (response.status === 401) {
    const refreshed = await yhubApiAuthUtil.forceRefreshToken().catch(() => false);
    const nextToken = refreshed ? yhubApiAuthUtil.getAuthToken() : null;
    if (nextToken) {
      response = await doFetch(nextToken);
    }
  }

  if (response.status === 402) {
    let errPayload: Record<string, unknown> = {};
    try {
      errPayload = await response.json();
    } catch { }
    const message =
      (typeof errPayload.message === "string" && errPayload.message) ||
      (typeof errPayload.detail === "string" && errPayload.detail) ||
      "Insufficient AI credits.";
    creditEvents.emitInsufficient({
      available: typeof errPayload.available === "number" ? errPayload.available : undefined,
      required: typeof errPayload.required === "number" ? errPayload.required : undefined,
      message,
    });
    throw new Error(message);
  }

  if (!response.ok || !response.body) {
    let detail = `AI request failed (${response.status})`;
    try {
      const errJson = await response.json();
      detail = errJson.message || errJson.error || errJson.detail || detail;
    } catch { }
    throw new Error(detail);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let fullContent = "";
  let creditsUsed: number | undefined;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const raw = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);
      if (!raw.startsWith("data:")) continue;
      const dataStr = raw.replace(/^data:\s*/, "").trim();
      if (dataStr === "[DONE]") continue;
      try {
        const data = JSON.parse(dataStr);
        const delta = data.chunk || data.delta || data.text || data.content || "";
        if (delta) {
          fullContent += delta;
          opts.onToken?.(fullContent);
        }
        if (data.done && typeof data.credits_used === "number") {
          creditsUsed = data.credits_used;
        }
        if (data.error_code === "insufficient_credits") {
          creditEvents.emitInsufficient({
            available: typeof data.available === "number" ? data.available : undefined,
            required: typeof data.required === "number" ? data.required : undefined,
            message: typeof data.error === "string" ? data.error : "Insufficient AI credits.",
          });
          throw new Error(typeof data.error === "string" ? data.error : "Insufficient AI credits.");
        }
        if (data.error && !fullContent) {
          throw new Error(typeof data.error === "string" ? data.error : JSON.stringify(data.error));
        }
      } catch (parseErr) {
        if (parseErr instanceof Error && parseErr.message !== "Unexpected end of JSON input") {
          // Ignore malformed chunk JSON unless it was an explicit thrown error
          if (parseErr.message.includes("credits") || parseErr.message.includes("AI request")) {
            throw parseErr;
          }
        }
      }
    }
  }

  if (!opts.byok && (creditsUsed === undefined || creditsUsed > 0)) {
    creditEvents.emitRefresh();
  }

  return {
    sessionId: sid,
    content: fullContent.trim(),
    durationSec: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
    creditsUsed,
  };
}

// ===== Plan Response Parser =====

const VIEW_ALIASES: Array<{ view: DesignView; title: string; patterns: RegExp[] }> = [
  { view: "hld", title: "Architecture", patterns: [/architecture|hld|high.?level/i] },
  { view: "schema", title: "Database Schema", patterns: [/database|schema|dbml|data\s*model/i] },
  { view: "sequence", title: "Sequence Diagram", patterns: [/sequence|mermaid|flow/i] },
  { view: "api", title: "REST API", patterns: [/rest\s*api|api|endpoint|contract/i] },
];

function resolveSectionMeta(rawHeading: string, idx: number): { view: DesignView; title: string } {
  for (const alias of VIEW_ALIASES) {
    if (alias.patterns.some((p) => p.test(rawHeading))) {
      return { view: alias.view, title: alias.title };
    }
  }
  const fallback = VIEW_ALIASES[idx % VIEW_ALIASES.length];
  return { view: fallback.view, title: fallback.title };
}

export function parsePlanSectionsFromAI(rawResponse: string, board: BoardSnapshot): PlanSection[] {
  // 1. Try JSON extraction first
  const jsonMatch = rawResponse.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonCandidate = jsonMatch ? jsonMatch[1].trim() : rawResponse.trim();
  try {
    const start = jsonCandidate.search(/[{\[]/);
    const end = Math.max(jsonCandidate.lastIndexOf("}"), jsonCandidate.lastIndexOf("]"));
    if (start !== -1 && end > start) {
      const parsed = JSON.parse(jsonCandidate.slice(start, end + 1));
      const rawSections = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.sections)
          ? parsed.sections
          : null;
      if (rawSections && rawSections.length > 0) {
        return rawSections.map((sec: any, sIdx: number) => {
          const meta = resolveSectionMeta(String(sec.view || sec.title || ""), sIdx);
          const stepsRaw = Array.isArray(sec.steps) ? sec.steps : [];
          return {
            id: String(sec.id || `s${sIdx + 1}`),
            view: (["hld", "schema", "sequence", "api"].includes(sec.view) ? sec.view : meta.view) as DesignView,
            title: String(sec.title || meta.title),
            steps: stepsRaw.map((st: any, stIdx: number) => {
              const num = String(st.number || `${sIdx + 1}.${stIdx + 1}`);
              const rawChecks: string[] = Array.isArray(st.checks)
                ? st.checks.map((c: any) => (typeof c === "string" ? c : String(c?.label || ""))).filter(Boolean)
                : [];
              return {
                id: String(st.id || num),
                number: num,
                title: String(st.title || `Step ${num}`),
                whatToDo: String(st.whatToDo || st.description || st.title || ""),
                checks: rawChecks.map((label, cIdx) => ({
                  id: `${num}-c${cIdx + 1}`,
                  label,
                  passed: evaluateCheckAgainstBoard(label, meta.view, board),
                })),
                notes: "",
                sessions: [],
              };
            }),
          };
        });
      }
    }
  } catch {
    // Fall through to Markdown parser
  }

  // 2. Fallback Markdown parser
  const lines = rawResponse.split("\n");
  const sectionsOut: PlanSection[] = [];
  let currentSec: PlanSection | null = null;
  let currentStep: PlanStep | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const hMatch = /^#{1,3}\s+(?:\d+[.)·\s-]*)?(.+)$/.exec(line);
    if (hMatch && !/implementation\s+plan/i.test(hMatch[1])) {
      const meta = resolveSectionMeta(hMatch[1], sectionsOut.length);
      currentSec = {
        id: `s${sectionsOut.length + 1}`,
        view: meta.view,
        title: meta.title,
        steps: [],
      };
      sectionsOut.push(currentSec);
      currentStep = null;
      continue;
    }

    const stepMatch = /^(?:[-*]\s*(?:\[[ xX]\]\s*)?)?(\d+\.\d+|\d+)[\).:\s-]+(.+)$/.exec(line);
    if (stepMatch) {
      if (!currentSec) {
        const meta = resolveSectionMeta("Architecture", 0);
        currentSec = { id: "s1", view: meta.view, title: meta.title, steps: [] };
        sectionsOut.push(currentSec);
      }
      const num = stepMatch[1].includes(".") ? stepMatch[1] : `${sectionsOut.length}.${currentSec.steps.length + 1}`;
      currentStep = {
        id: num,
        number: num,
        title: stepMatch[2].replace(/\*\*/g, "").trim(),
        whatToDo: stepMatch[2].replace(/\*\*/g, "").trim(),
        checks: [],
        notes: "",
        sessions: [],
      };
      currentSec.steps.push(currentStep);
      continue;
    }

    if (currentStep && /^>?\s*(?:done\s*when|checks?)[:\s]/i.test(line)) {
      const items = line
        .replace(/^>?\s*(?:done\s*when|checks?)[:\s]*/i, "")
        .split(/[,;|]/)
        .map((x) => x.trim())
        .filter(Boolean);
      items.forEach((label) => {
        currentStep!.checks.push({
          id: `${currentStep!.id}-c${currentStep!.checks.length + 1}`,
          label,
          passed: evaluateCheckAgainstBoard(label, currentSec!.view, board),
        });
      });
    }
  }

  return sectionsOut.filter((s) => s.steps.length > 0);
}

// ===== StudioApi Factory =====

export interface CreateStudioApiParams {
  problemName: string;
  getBoard: () => BoardSnapshot;
  getPlan: () => Plan | null;
  getActiveTab: () => DesignView;
  getSelectedAgent: () => BackendAgent | null;
  getByokEnabled: () => boolean;
  getPlanPromptHint: () => string | null;
  applyAgentResponse: (raw: string, targetView: DesignView) => boolean;
  persistPlanFiles: (plan: Plan | null, files: Record<string, string>) => Promise<void> | void;
}

export function createRealStudioApi(params: CreateStudioApiParams): StudioApi {
  return {
    async generatePlan(): Promise<PlanSection[]> {
      const board = params.getBoard();
      const customGuidance = params.getPlanPromptHint();
      const agent = params.getSelectedAgent();
      const byok = params.getByokEnabled();

      const prompt = `Create a structured learner implementation plan for "${params.problemName}".${
        customGuidance ? `\nLearner instructions: ${customGuidance}` : ""
      }

Return ONLY a valid JSON object with a "sections" array grouped into these 4 views in order:
1. "hld" ("Architecture")
2. "schema" ("Database Schema")
3. "sequence" ("Sequence Diagram")
4. "api" ("REST API")

Each section must have: { "id": "s1", "view": "hld", "title": "Architecture", "steps": [...] }.
Each step must have:
- "number": e.g. "1.1"
- "title": concise actionable title
- "whatToDo": 1-2 sentences telling the learner what to build
- "checks": 1-3 short verifiable "Done when" check strings (for HLD, use node/connection checks like "Web Client on board", "Web Client → Load Balancer", "Read and write paths labelled"; for Schema, table/column/ref checks; for Sequence, alt/message flow checks; for API, HTTP method/path/status checks).`;

      const res = await runAIRequest({
        prompt,
        pageContent: `${buildSystemDesignContext(params.problemName, params.getActiveTab(), board)}\n\n[MODE: PLAN]`,
        mode: "plan",
        title: `Plan: ${params.problemName}`,
        agent,
        byok,
      });

      return parsePlanSectionsFromAI(res.content, board);
    },

    async checkStep(stepId: string): Promise<StepCheck[]> {
      const plan = params.getPlan();
      if (!plan) return [];
      const version =
        plan.versions.find((v) => v.version === plan.currentVersion) ??
        plan.versions[plan.versions.length - 1];
      if (!version) return [];

      let targetView: DesignView = "hld";
      let targetStep: PlanStep | undefined;
      for (const sec of version.sections) {
        const found = sec.steps.find((s) => s.id === stepId);
        if (found) {
          targetView = sec.view;
          targetStep = found;
          break;
        }
      }
      if (!targetStep) return [];

      const board = params.getBoard();
      return targetStep.checks.map((c) => ({
        ...c,
        passed: evaluateCheckAgainstBoard(c.label, targetView, board),
      }));
    },

    async runAgentOnStep(stepId: string): Promise<AISession> {
      const plan = params.getPlan();
      const version = plan
        ? plan.versions.find((v) => v.version === plan.currentVersion) ??
          plan.versions[plan.versions.length - 1]
        : null;

      let targetView: DesignView = params.getActiveTab();
      let targetStep: PlanStep | undefined;
      if (version) {
        for (const sec of version.sections) {
          const found = sec.steps.find((s) => s.id === stepId);
          if (found) {
            targetView = sec.view;
            targetStep = found;
            break;
          }
        }
      }

      const targetFile =
        targetView === "hld"
          ? "high_level_design.json"
          : targetView === "schema"
            ? "db_schema.dbml"
            : targetView === "sequence"
              ? "sequence_diagram.mmd"
              : "rest_api.json";

      const beforeBoard = params.getBoard();
      const beforeSig = JSON.stringify({
        nodes: beforeBoard.nodes,
        edges: beforeBoard.edges,
        seq: beforeBoard.seq,
        schema: beforeBoard.schema,
        apis: beforeBoard.apis,
      });

      const agent = params.getSelectedAgent();
      const byok = params.getByokEnabled();
      const stepDesc = targetStep
        ? `Step ${targetStep.number}: ${targetStep.title}\nWhat to do: ${targetStep.whatToDo}\nChecks: ${targetStep.checks.map((c) => c.label).join(", ")}`
        : `Step ${stepId}`;

      const prompt = `Implement ${stepDesc} in ${targetFile} while preserving existing valid work on the board. Return a fenced code block labeled with the target filename (${targetFile}).`;

      const res = await runAIRequest({
        prompt,
        pageContent: `${buildSystemDesignContext(params.problemName, targetView, beforeBoard)}\n\nTarget Design File: ${targetFile}\n\n[MODE: AGENT]`,
        mode: "agent",
        title: targetStep ? `Step ${targetStep.number}: ${targetStep.title}` : `Agent Step ${stepId}`,
        agent,
        byok,
      });

      params.applyAgentResponse(res.content, targetView);

      const afterBoard = params.getBoard();
      const afterSig = JSON.stringify({
        nodes: afterBoard.nodes,
        edges: afterBoard.edges,
        seq: afterBoard.seq,
        schema: afterBoard.schema,
        apis: afterBoard.apis,
      });

      return {
        id: res.sessionId || `local-${crypto.randomUUID()}`,
        type: "Agent",
        time: nowTime(),
        durationSec: res.durationSec,
        model: agent?.name || "AI Mentor",
        boardChanged: afterSig !== beforeSig,
      };
    },

    async getHint(stepId: string): Promise<{ session: AISession; hint: string }> {
      const plan = params.getPlan();
      const version = plan
        ? plan.versions.find((v) => v.version === plan.currentVersion) ??
          plan.versions[plan.versions.length - 1]
        : null;

      let targetView: DesignView = params.getActiveTab();
      let targetStep: PlanStep | undefined;
      if (version) {
        for (const sec of version.sections) {
          const found = sec.steps.find((s) => s.id === stepId);
          if (found) {
            targetView = sec.view;
            targetStep = found;
            break;
          }
        }
      }

      const board = params.getBoard();
      const agent = params.getSelectedAgent();
      const byok = params.getByokEnabled();
      const failingChecks = targetStep?.checks.filter((c) => !c.passed).map((c) => c.label) ?? [];

      const prompt = `Give a short 1-2 sentence Socratic hint (without giving away the full answer) for "${targetStep?.title || stepId}".${
        failingChecks.length ? ` Still missing on the board: ${failingChecks.join("; ")}.` : ""
      }`;

      const res = await runAIRequest({
        prompt,
        pageContent: `${buildSystemDesignContext(params.problemName, targetView, board)}\n\n[MODE: ASK]`,
        mode: "ask",
        title: targetStep ? `Hint ${targetStep.number}: ${targetStep.title}` : `Hint ${stepId}`,
        agent,
        byok,
      });

      return {
        session: {
          id: res.sessionId || `local-${crypto.randomUUID()}`,
          type: "Hint",
          time: nowTime(),
          durationSec: res.durationSec,
          model: agent?.name || "AI Mentor",
          boardChanged: false,
        },
        hint: res.content || "Check the missing requirements against your current board.",
      };
    },

    async savePlan(plan: Plan | null): Promise<void> {
      const files = serializePlanToFiles(plan);
      await params.persistPlanFiles(plan, files);
    },
  };
}

export type DesignView = "hld" | "schema" | "sequence" | "api";
export type StepStatus = "not-started" | "in-progress" | "needs-fix" | "done";

export interface StepCheck {
  id: string;
  label: string;
  passed: boolean;
}

export interface AISession {
  id: string;
  type: "Agent" | "Hint" | "Ask";
  time: string;
  durationSec: number;
  model: string;
  boardChanged: boolean;
}

export interface PlanStep {
  id: string;
  number: string;
  title: string;
  whatToDo: string;
  checks: StepCheck[];
  notes: string;
  sessions: AISession[];
  selfMarkedDone?: boolean;
}

export interface PlanSection {
  id: string;
  view: DesignView;
  title: string;
  steps: PlanStep[];
}

export interface PlanVersion {
  version: number;
  createdAt: string;
  label?: string;
  sections: PlanSection[];
  markdownOverride?: string;
}

export interface Plan {
  id: string;
  name: string;
  fileName: string;
  filePath: string;
  createdAt: string;
  versions: PlanVersion[];
  currentVersion: number;
}

export interface BoardNode {
  id: string;
  kind: string;
  label: string;
  icon: string;
  tag?: string;
  x: number;
  y: number;
}

export interface BoardEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface BoardApiEndpoint {
  id: string;
  method: string;
  path: string;
  summary?: string;
  request?: string;
  status?: string;
  response?: string;
}

export interface BoardSnapshot {
  nodes: BoardNode[];
  edges: BoardEdge[];
  seq: string;
  schema: string;
  apis: BoardApiEndpoint[];
  notes: Partial<Record<DesignView, string>>;
}

export const PLAN_JSON_KEY = ".yuvro-developer/plan/plan.json";
export const PLAN_MD_KEY = ".yuvro-developer/plan/plan.md";

/** A step is Done ONLY when all its board checks pass (or it has no checks and was self-marked). */
export function getStepStatus(step: PlanStep): StepStatus {
  if (step.checks.length > 0 && step.checks.every((c) => c.passed)) return "done";
  if (step.checks.length === 0 && step.selfMarkedDone) return "done";
  const agentRanWithoutChange = step.sessions.some((s) => s.type === "Agent" && !s.boardChanged);
  if (agentRanWithoutChange) return "needs-fix";
  if (step.checks.some((c) => c.passed) || step.notes.trim().length > 0) return "in-progress";
  return "not-started";
}

export function currentVersion(plan: Plan): PlanVersion {
  return plan.versions.find((v) => v.version === plan.currentVersion) ?? plan.versions[plan.versions.length - 1];
}

export function allSteps(sections: PlanSection[]): PlanStep[] {
  return sections.flatMap((s) => s.steps);
}

export function sameSections(a: PlanSection[], b: PlanSection[]): boolean {
  const sig = (s: PlanSection[]) => JSON.stringify(s.map((x) => [x.view, x.steps.map((st) => st.title.trim().toLowerCase())]));
  return sig(a) === sig(b);
}

export function planToMarkdown(plan: Plan, version: PlanVersion): string {
  if (version.markdownOverride !== undefined) return version.markdownOverride;
  const lines: string[] = [];
  lines.push(`# Implementation Plan: ${plan.name}`);
  lines.push(`Created: ${plan.createdAt} · Mode: Yuvro AI Mentor Plan`);
  lines.push("");
  version.sections.forEach((section, i) => {
    lines.push(`## ${i + 1} · ${section.title}`);
    section.steps.forEach((step) => {
      const done = getStepStatus(step) === "done";
      lines.push(`- [${done ? "x" : " "}] ${step.number} ${step.title}`);
      if (step.checks.length) lines.push(`  > done when: ${step.checks.map((c) => c.label).join(", ")}`);
      if (step.notes.trim()) {
        step.notes
          .trim()
          .split("\n")
          .forEach((n, idx) => lines.push(`  > ${idx === 0 ? "my thinking: " : ""}${n.replace(/^-\s*/, "")}`));
      }
    });
    lines.push("");
  });
  lines.push("## Open questions");
  lines.push("- ");
  return lines.join("\n");
}

/** Serialize Plan → `.yuvro-developer/plan/plan.md` + `versions/vN.md` + `plan.json` (one plan per problem). */
export function serializePlanToFiles(plan: Plan | null): Record<string, string> {
  if (!plan) return {};

  const files: Record<string, string> = {
    [PLAN_MD_KEY]: planToMarkdown(plan, currentVersion(plan)),
    [PLAN_JSON_KEY]: JSON.stringify(plan),
  };

  for (const v of plan.versions) {
    files[`.yuvro-developer/plan/versions/v${v.version}.md`] = planToMarkdown(plan, v);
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
  [/\b([a-z]+\s+service)\b/i, /\b(microservice|service)\b/i],
];

function nodeMatchesTerm(node: BoardNode, term: string): boolean {
  const cleanTerm = term.trim().toLowerCase();
  if (!cleanTerm) return false;
  const nodeText = `${node.label} ${node.kind} ${node.tag ?? ""}`.toLowerCase();
  if (nodeText.includes(cleanTerm)) return true;

  for (const [termRe, nodeRe] of COMPONENT_SYNONYMS) {
    if (termRe.test(cleanTerm) && nodeRe.test(nodeText)) {
      return true;
    }
  }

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

    if (/\blabel(l?ed|s)?\b/i.test(lower) && /\b(path|edge|connection|read|write|flow)s?\b/i.test(lower)) {
      const labeled = board.edges.filter((e) => Boolean(e.label && e.label.trim().length > 0));
      if (/\bread\b/i.test(lower) && /\bwrite\b/i.test(lower)) {
        return labeled.length >= 2;
      }
      return labeled.length >= 1;
    }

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

    const refMatch = lower.match(/\b([a-z0-9_]+)\s+table\s+references?\s+([a-z0-9_]+)\b/);
    if (refMatch) {
      const src = refMatch[1];
      const tgt = refMatch[2];
      const srcTable = tables.find((t) => t.name === src || t.name.startsWith(src.replace(/s$/, "")));
      if (!srcTable) return false;
      const tgtStem = tgt.replace(/s$/, "");
      return (
        srcTable.refs.some((r) => r.includes(tgt) || r.includes(tgtStem)) ||
        (srcTable.body.includes("ref:") && (srcTable.body.includes(tgt) || srcTable.body.includes(tgtStem)))
      );
    }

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
        const literalSegs = expectedSegs.filter((seg) => !seg.startsWith("{") && !seg.startsWith(":"));
        const epPath = (ep.path || "").toLowerCase();
        if (literalSegs.length > 0) {
          if (!literalSegs.some((seg) => epPath.includes(seg))) {
            return false;
          }
        } else if (!/(\{[^}]+\}|:[a-z0-9_]+)/i.test(epPath) && epPath !== pathMatch[0].toLowerCase()) {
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

  return parseMarkdownPlanToSections(rawResponse, board);
}

/** Parse Markdown plan (sections + `- [ ] 1.2 Title` + `> done when:` + `> my thinking:`) into PlanSection[]. */
export function parseMarkdownPlanToSections(markdown: string, board?: BoardSnapshot): PlanSection[] {
  const lines = markdown.split("\n");
  const sectionsOut: PlanSection[] = [];
  let currentSec: PlanSection | null = null;
  let currentStep: PlanStep | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const hMatch = /^#{1,3}\s+(?:\d+[.)·\s-]*)?(.+)$/.exec(line);
    if (hMatch) {
      if (/^(implementation\s+plan:|open\s+questions)/i.test(hMatch[1]) || line.startsWith("# ")) {
        if (line.startsWith("# ")) continue;
        if (/^open\s+questions/i.test(hMatch[1])) break;
      }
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

    const stepMatch = /^(?:[-*]\s*(?:\[([ xX])\]\s*)?)?(\d+\.\d+|\d+)[\).:\s-]+(.+)$/.exec(line);
    if (stepMatch) {
      if (!currentSec) {
        const meta = resolveSectionMeta("Architecture", 0);
        currentSec = { id: "s1", view: meta.view, title: meta.title, steps: [] };
        sectionsOut.push(currentSec);
      }
      const checked = stepMatch[1]?.toLowerCase() === "x";
      const num = stepMatch[2].includes(".") ? stepMatch[2] : `${sectionsOut.length}.${currentSec.steps.length + 1}`;
      const title = stepMatch[3].replace(/\*\*/g, "").trim();
      currentStep = {
        id: num,
        number: num,
        title,
        whatToDo: title,
        checks: [],
        notes: "",
        sessions: [],
        ...(checked ? { selfMarkedDone: true } : {}),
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
          passed: board ? evaluateCheckAgainstBoard(label, currentSec!.view, board) : false,
        });
      });
      continue;
    }

    if (currentStep && /^>/.test(line)) {
      const thought = line.replace(/^>\s*/, "").replace(/^my\s+thinking:\s*/i, "").trim();
      if (thought) {
        currentStep.notes = currentStep.notes ? `${currentStep.notes}\n${thought}` : thought;
      }
    }
  }

  return sectionsOut.filter((s) => s.steps.length > 0);
}

import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import { creditEvents } from "@/context/creditEvents";
import type { SDNode, SDEdge } from "@/components/sysdesign/DesignCanvas";
import type { ApiEndpoint } from "@/components/sysdesign/ApiDesigner";
import type { MentorMode, StudioApi } from "./SystemDesignStudio";
import {
  evaluateCheckAgainstBoard,
  loadPlanFromFiles,
  parsePlanSectionsFromAI,
  serializePlanToFiles,
  type BoardSnapshot,
  type DesignView,
  type Plan,
  type PlanSection,
  type PlanStep,
  type StepCheck,
  type AISession,
} from "./planLogic";

export {
  evaluateCheckAgainstBoard,
  loadPlanFromFiles,
  parsePlanSectionsFromAI,
  serializePlanToFiles,
  type BoardSnapshot,
};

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
  const endpoint =
    sid && !sid.startsWith("local-")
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

// ===== StudioApi Factory =====

export interface CreateStudioApiParams {
  problemName: string;
  getBoard: () => {
    nodes: SDNode[];
    edges: SDEdge[];
    seq: string;
    schema: string;
    apis: ApiEndpoint[];
    notes: Partial<Record<DesignView, string>>;
  };
  getPlan: () => Plan | null;
  getActiveTab: () => DesignView;
  getSelectedAgent: () => BackendAgent | null;
  getByokEnabled: () => boolean;
  getPlanPromptHint: () => string | null;
  applyAgentResponse: (raw: string, targetView: DesignView) => boolean;
  persistPlanFiles: (plan: Plan | null, files: Record<string, string>) => Promise<void> | void;
}

export function createRealStudioApi(params: CreateStudioApiParams): StudioApi {
  const getCustomPromptOverride = (): string => {
    try {
      const val = typeof window !== "undefined" ? localStorage.getItem("yuvro_custom_system_prompt") || "" : "";
      return val.trim() ? `\n\n[USER CUSTOM PROMPT OVERRIDE]:\n${val.trim()}` : "";
    } catch {
      return "";
    }
  };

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
        pageContent: `${buildSystemDesignContext(params.problemName, params.getActiveTab(), board)}\n\n[MODE: PLAN]${getCustomPromptOverride()}`,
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
        pageContent: `${buildSystemDesignContext(params.problemName, targetView, beforeBoard)}\n\nTarget Design File: ${targetFile}\n\n[MODE: AGENT]${getCustomPromptOverride()}`,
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
        pageContent: `${buildSystemDesignContext(params.problemName, targetView, board)}\n\n[MODE: ASK]${getCustomPromptOverride()}`,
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

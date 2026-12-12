import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

// Mock browser globals required by RestApiAuthUtil and vibeEvaluationService before importing
const memoryStorage = new Map<string, string>();
const mockLocalStorage = {
  getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
  setItem: (k: string, v: string) => {
    memoryStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memoryStorage.delete(k);
  },
  clear: () => {
    memoryStorage.clear();
  },
  key: (i: number) => Array.from(memoryStorage.keys())[i] ?? null,
  get length() {
    return memoryStorage.size;
  },
};

(globalThis as any).localStorage = mockLocalStorage;
(globalThis as any).window = {
  location: { pathname: "/student/vitarka-ide", search: "", href: "" },
};

const { vibeEvaluationService, isSessionActiveBuild } = await import(
  "../../services/vibeEvaluationService.ts"
);
type VibeSession = import("../../services/vibeEvaluationService.ts").VibeSession;

describe("Vibe Coding Evaluation Service & Lifecycle", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    memoryStorage.clear();
    memoryStorage.set("access", "test-jwt-token");
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("1. isSessionActiveBuild returns true only for STARTED and legacy active states", () => {
    const base = { id: "s1", project_key: "proj-1" } as VibeSession;
    assert.equal(isSessionActiveBuild({ ...base, status: "STARTED" }), true);
    assert.equal(isSessionActiveBuild({ ...base, status: "active" }), true);
    assert.equal(isSessionActiveBuild({ ...base, status: "ENDING" }), false);
    assert.equal(isSessionActiveBuild({ ...base, status: "EXPLAIN_BACK" }), false);
    assert.equal(isSessionActiveBuild({ ...base, status: "SCORING" }), false);
    assert.equal(isSessionActiveBuild({ ...base, status: "COMPLETED" }), false);
    assert.equal(isSessionActiveBuild(null), false);
  });

  it("2. recordEvent queues offline on network error and flushes with client_event_id when online", async () => {
    let failNetwork = true;
    const sentBodies: any[] = [];

    globalThis.fetch = (async (_url: any, init: any) => {
      if (failNetwork) {
        throw new Error("Network disconnected");
      }
      sentBodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ recorded: 1 }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    await vibeEvaluationService.recordEvent("sess-1", "code_modified", { file: "app.py" }, "build", "proj-1");
    assert.equal(vibeEvaluationService.getPendingEventsCount("sess-1"), 1);
    const persistedRaw = mockLocalStorage.getItem("yuvro_vibe_pending_events_sess-1");
    assert.ok(persistedRaw && persistedRaw.includes("proj-1"));

    failNetwork = false;
    const flushed = await vibeEvaluationService.flushPendingEvents("sess-1");
    assert.equal(flushed, 1);
    assert.equal(vibeEvaluationService.getPendingEventsCount("sess-1"), 0);
    assert.equal(mockLocalStorage.getItem("yuvro_vibe_pending_events_sess-1"), null);
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].events[0].event_type, "code_modified");
    assert.equal(sentBodies[0].events[0].project_key, "proj-1");
    assert.ok(sentBodies[0].events[0].metadata.client_event_id);
  });

  it("3. flushPendingEvents preserves unsent queue on 403/404/500 and clears only on explicit 409 development_tracking_stopped", async () => {
    let outboxChanges = 0;
    const unsubscribe = vibeEvaluationService.onOutboxChange(() => {
      outboxChanges += 1;
    });

    for (const status of [403, 404, 500]) {
      globalThis.fetch = (async () => {
        return new Response(JSON.stringify({ detail: `Error ${status}` }), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;

      await vibeEvaluationService.recordEvent(`sess-err-${status}`, "code_modified", { file: "app.py" });
      assert.equal(
        vibeEvaluationService.getPendingEventsCount(`sess-err-${status}`),
        1,
        `Expected HTTP ${status} to preserve unsent event in localStorage outbox`
      );
      const boxStatus = vibeEvaluationService.getOutboxStatus(`sess-err-${status}`);
      assert.equal(boxStatus.pendingCount, 1);
      assert.equal(boxStatus.lastStatus, status);
    }

    // 409 without development_tracking_stopped must NOT silently clear queue
    globalThis.fetch = (async () => {
      return new Response(JSON.stringify({ message: "Conflict without stop marker" }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    await vibeEvaluationService.recordEvent("sess-409-generic", "code_modified", { file: "app.py" });
    assert.equal(vibeEvaluationService.getPendingEventsCount("sess-409-generic"), 1);

    // Explicit 409 with error: "development_tracking_stopped" reconciles backend-accepted IDs
    // and moves unaccepted late events into unreconciled state (never silently discarded)
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({
          error: "development_tracking_stopped",
          message: "Development tracking stopped.",
          accepted_client_event_ids: ["cid-already-saved"],
        }),
        {
          status: 409,
          headers: { "Content-Type": "application/json" },
        }
      );
    }) as typeof fetch;

    await vibeEvaluationService.recordEvent("sess-frozen", "code_modified", {
      client_event_id: "cid-already-saved",
      file: "app.py",
    });
    await vibeEvaluationService.recordEvent("sess-frozen", "code_modified", {
      client_event_id: "cid-late-unsaved",
      file: "late.py",
    });
    assert.equal(vibeEvaluationService.getPendingEventsCount("sess-frozen"), 0);
    assert.equal(vibeEvaluationService.getUnreconciledEventsCount("sess-frozen"), 1);
    assert.equal(vibeEvaluationService.getOutboxStatus("sess-frozen").unreconciledCount, 1);
    assert.ok(outboxChanges > 0, "Expected outbox status listener to be notified");
    unsubscribe();
  });

  it("4. authorizeGateway handles allowed, 403 ai_disabled, and 429 token_budget_exceeded", async () => {
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({ allowed: true, tokens_used: 1200, token_budget: 50000, tokens_remaining: 48800 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
    const ok = await vibeEvaluationService.authorizeGateway("sess-2");
    assert.equal(ok.allowed, true);
    assert.equal(ok.tokens_remaining, 48800);

    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({ error: "ai_disabled", message: "AI locked during Explain-Back" }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
    const denied = await vibeEvaluationService.authorizeGateway("sess-2");
    assert.equal(denied.allowed, false);
    assert.equal(denied.reason, "AI locked during Explain-Back");

    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({ error: "token_budget_exceeded", message: "Budget exhausted" }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
    const capped = await vibeEvaluationService.authorizeGateway("sess-2");
    assert.equal(capped.allowed, false);
    assert.equal(capped.reason, "Budget exhausted");
  });

  it("5. endEvaluation flushes queued events before calling /end/ and triggers immediate scoring", async () => {
    const calls: string[] = [];
    let callCount = 0;

    // First call fails so event stays queued in localStorage
    globalThis.fetch = (async (url: any) => {
      callCount += 1;
      const u = String(url);
      calls.push(u);
      if (callCount === 1) {
        throw new Error("Temporary offline");
      }
      if (u.endsWith("/events/")) {
        return new Response(JSON.stringify({ recorded: 1 }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (u.endsWith("/end/")) {
        return new Response(
          JSON.stringify({
            session: { id: "sess-3", status: "COMPLETED", scoring_status: "COMPLETED" },
            report: {
              id: "rep-3",
              overall_score: 88,
              scoring_method: "ai_judge",
              blind_ai_use_risk: "Not Assessed",
              explain_back_status: "Not Assessed",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    }) as typeof fetch;

    await vibeEvaluationService.recordEvent("sess-3", "test_passed", { passed: true }, "build", "proj-3");
    assert.equal(vibeEvaluationService.getPendingEventsCount("sess-3"), 1);

    const ended = await vibeEvaluationService.endEvaluation("sess-3", { "app.py": "print(1)" });
    assert.equal(ended.session.status, "COMPLETED");
    assert.equal(ended.report?.overall_score, 88);
    assert.equal(ended.report?.explain_back_status, "Not Assessed");
    assert.equal(ended.report?.blind_ai_use_risk, "Not Assessed");
    assert.equal(vibeEvaluationService.getPendingEventsCount("sess-3"), 0);

    // Events flush happened before /end/
    const flushEventsIdx = calls.findIndex((c, idx) => idx > 0 && c.endsWith("/events/"));
    const endIdx = calls.findIndex((c) => c.endsWith("/end/"));
    assert.ok(flushEventsIdx > 0 && endIdx > flushEventsIdx);

    // If /events/ fails transiently, endEvaluation reconciles pending_events inside /end/
    let endPayload: any = null;
    globalThis.fetch = (async (url: any, init?: any) => {
      const u = String(url);
      if (u.endsWith("/events/")) {
        return new Response(JSON.stringify({ message: "Gateway timeout" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (u.endsWith("/end/")) {
        endPayload = JSON.parse(String(init?.body || "{}"));
        return new Response(
          JSON.stringify({
            session: { id: "sess-reconcile", status: "COMPLETED", scoring_status: "COMPLETED" },
            report: { id: "rep-rec", overall_score: 80, scoring_method: "ai_judge" },
            reconciled_client_event_ids: ["cid-last-mile"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    }) as typeof fetch;

    await vibeEvaluationService.recordEvent(
      "sess-reconcile",
      "final_review",
      { client_event_id: "cid-last-mile" },
      "build",
      "proj-rec",
    );
    assert.equal(vibeEvaluationService.getPendingEventsCount("sess-reconcile"), 1);
    await vibeEvaluationService.endEvaluation("sess-reconcile", { "app.py": "print(2)" });
    assert.equal(endPayload.pending_events?.length, 1);
    assert.equal(endPayload.pending_events[0].metadata.client_event_id, "cid-last-mile");
    assert.equal(vibeEvaluationService.getPendingEventsCount("sess-reconcile"), 0);
  });

  it("6. getActiveSession and getProjectReports return historical attempt reports per project", async () => {
    const mockReports = [
      { id: "rep-2", attempt_number: 2, overall_score: 91, project_key: "proj-alpha", project_name: "Alpha API" },
      { id: "rep-1", attempt_number: 1, overall_score: 74, project_key: "proj-alpha", project_name: "Alpha API" },
    ];

    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      if (u.includes("/vibe-evaluation/active/")) {
        return new Response(
          JSON.stringify({
            session: { id: "sess-a2", project_key: "proj-alpha", attempt_number: 2, status: "COMPLETED" },
            project_reports: mockReports,
            latest_project_report: mockReports[0],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/vibe-evaluation/project-reports/")) {
        assert.ok(u.includes("project_id=uuid-proj-a"));
        assert.ok(u.includes("project_key=proj-alpha"));
        return new Response(
          JSON.stringify({
            project: { vitarka_project_id: "uuid-proj-a", project_key: "proj-alpha", name: "Alpha API", framework: "flask" },
            attempts_count: 2,
            latest_report: mockReports[0],
            reports: mockReports,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    }) as typeof fetch;

    const activeRes = await vibeEvaluationService.getActiveSession("proj-alpha");
    assert.equal(activeRes.project_reports.length, 2);
    assert.equal(activeRes.latest_project_report?.overall_score, 91);
    assert.equal(activeRes.session?.attempt_number, 2);

    const historyRes = await vibeEvaluationService.getProjectReports({
      projectId: "uuid-proj-a",
      projectKey: "proj-alpha",
    });
    assert.equal(historyRes.attempts_count, 2);
    assert.equal(historyRes.latest_report?.id, "rep-2");
    assert.equal(historyRes.reports[1].attempt_number, 1);
  });

  it("7. retryScoring recovers failed scoring and optional Explain-Back keeps report score intact", async () => {
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      if (u.endsWith("/retry-scoring/")) {
        return new Response(
          JSON.stringify({
            session: { id: "sess-r1", status: "COMPLETED", scoring_status: "COMPLETED" },
            report: { id: "rep-r1", overall_score: 84, scoring_method: "ai_judge" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.endsWith("/start-explain-back/")) {
        return new Response(
          JSON.stringify({
            phase: "explain_back",
            status: "COMPLETED",
            ai_disabled: true,
            started_at: "2026-12-12T00:00:00Z",
            deadline_at: "2026-12-12T00:08:00Z",
            duration_seconds: 480,
            questions: [],
            modification_task: { id: "m1", target_file: "app.py", title: "Guard", instructions: "Add check" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.endsWith("/submit-explain-back/")) {
        return new Response(
          JSON.stringify({
            explain_back: { id: "eb-1", attempt_number: 1, ai_was_disabled: true, duration_seconds: 95, modification_diff: "" },
            report: { id: "rep-r1", overall_score: 84, scoring_method: "ai_judge" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    }) as typeof fetch;

    const retried = await vibeEvaluationService.retryScoring("sess-r1");
    assert.equal(retried.session.status, "COMPLETED");
    assert.equal(retried.report?.overall_score, 84);

    const ebBundle = await vibeEvaluationService.startExplainBack("sess-r1", { "app.py": "pass" });
    assert.equal(ebBundle.status, "COMPLETED");
    assert.equal(ebBundle.phase, "explain_back");
    assert.equal(ebBundle.ai_disabled, true);

    const submitted = await vibeEvaluationService.submitExplainBack("sess-r1", {
      questions: [],
      answers: [],
      modification_task: ebBundle.modification_task,
      files: { "app.py": "pass" },
    });
    assert.equal(submitted.explain_back?.id, "eb-1");
    assert.equal(submitted.report?.overall_score, 84);
  });
});

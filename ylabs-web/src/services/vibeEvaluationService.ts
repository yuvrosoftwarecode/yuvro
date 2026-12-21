import restApiAuthUtil from "../utils/RestApiAuthUtil.ts";

export type VibeLifecycleStatus =
  | "STARTED"
  | "active"
  | "ENDING"
  | "EXPLAIN_BACK"
  | "SCORING"
  | "COMPLETED";

export type VibeBehaviouralEventType =
  | "prompt_submitted"
  | "plan_generated"
  | "plan_viewed"
  | "plan_accepted"
  | "plan_modified"
  | "plan_rejected"
  | "follow_up_question"
  | "alternative_requested"
  | "code_generated"
  | "code_modified"
  | "error_encountered"
  | "debugging_requested"
  | "test_executed"
  | "test_failed"
  | "test_passed"
  | "final_review"
  | "submission_completed";

export interface VibeChallengeSummary {
  challenge_key: string;
  title: string;
  description: string;
  framework: string;
  difficulty: string;
  token_budget: number;
  explain_back_seconds: number;
  has_starter_files: boolean;
}

export interface VibeCriterionScore {
  label: string;
  score: number;
  max_score: number;
  rationale: string;
  evidence: string[];
}

export interface VibeCostEfficiencyDetails {
  classification: "Efficient" | "Typical" | "Wasteful";
  total_tokens: number;
  prompt_tokens: number;
  completion_tokens: number;
  token_budget: number;
  budget_utilization_pct: number;
  over_budget: boolean;
  duplicate_prompts: number;
  no_op_regenerations: number;
  oversized_small_fixes: number;
  review_prompts_protected: number;
  test_prompts_protected: number;
  interaction_count: number;
  reasons: string[];
}

export interface VibeFeedbackDetails {
  important_engineering_decisions?: string[];
  debugging_observations?: string[];
  recommendations?: string[];
}

export interface VibeEvaluationReport {
  id: string;
  session_id?: string;
  vitarka_project_id?: string | null;
  project_key?: string;
  project_name?: string;
  attempt_number?: number;
  overall_score: number;
  criteria_scores: Record<string, VibeCriterionScore>;
  strengths: string[];
  areas_for_improvement: string[];
  evidence: Array<{ criterion: string; label: string; detail: string }>;
  blind_ai_use_risk: "Low" | "Medium" | "High" | "Not Assessed";
  blind_ai_use_reason: string;
  cost_efficiency: "Efficient" | "Typical" | "Wasteful";
  cost_efficiency_details: VibeCostEfficiencyDetails;
  explain_back_status?: string;
  feedback_details?: VibeFeedbackDetails;
  scoring_method?: "ai_judge" | "deterministic_fallback";
  judge_failure_reason?: string;
  scoring_job_id?: string | null;
  evidence_checksum?: string;
  judge_model: string;
  judge_provider: string;
  summary: string;
  blinded_packet_hash: string;
  created_at: string;
}

export interface VibeSession {
  id: string;
  vitarka_project_id?: string | null;
  project_key: string;
  project_name?: string;
  attempt_number?: number;
  challenge_key: string | null;
  challenge_title: string | null;
  phase: "build" | "explain_back" | "submitted";
  status: VibeLifecycleStatus;
  scoring_status?: "PENDING" | "IN_PROGRESS" | "FAILED" | "COMPLETED";
  scoring_attempts?: number;
  scoring_error?: string;
  scoring_last_attempt_at?: string | null;
  scoring_job?: {
    id: string;
    status: "PENDING" | "IN_PROGRESS" | "FAILED" | "COMPLETED";
    attempt_count: number;
    max_retries: number;
    worker_id: string;
    heartbeat_at?: string | null;
    lease_expires_at?: string | null;
    evidence_version?: string;
    evidence_checksum?: string;
    last_error?: string;
  } | null;
  token_budget: number;
  tokens_used: number;
  tokens_remaining: number;
  prompt_tokens_used: number;
  completion_tokens_used: number;
  plan_status: "pending" | "viewed" | "accepted" | "modified" | "rejected";
  original_plan: string;
  modified_plan: string;
  plan_versions: Array<{
    version: number;
    source: string;
    timestamp: string;
    content: string;
    reason?: string;
  }>;
  plan_modification_reason: string;
  planted_state: {
    injected?: Record<
      string,
      {
        turn_index?: number;
        mode?: string;
        status?: string;
      }
    >;
  };
  test_runs: Array<{
    event_type: string;
    passed: boolean;
    summary: string;
    timestamp: string;
  }>;
  engineering_decisions: Array<{
    title: string;
    decision: string;
    rationale: string;
    alternatives_considered?: string;
    timestamp: string;
  }>;
  self_review_notes: Record<string, any>;
  cost_efficiency_snapshot?: VibeCostEfficiencyDetails;
  started_at?: string | null;
  ending_at?: string | null;
  explain_back_started_at: string | null;
  explain_back_deadline_at: string | null;
  scoring_started_at?: string | null;
  completed_at: string | null;
  created_at?: string;
  elapsed_seconds?: number;
  events_count: number;
  interactions_count: number;
  explain_back?: {
    id: string;
    vitarka_project_id?: string | null;
    project_key?: string;
    attempt_number?: number;
    auto_submitted?: boolean;
    duration_seconds: number;
    ai_was_disabled: boolean;
    modification_diff: string;
  } | null;
  report?: VibeEvaluationReport | null;
}

export interface EndEvaluationResult {
  session: VibeSession;
  report?: VibeEvaluationReport;
  already_completed?: boolean;
  status?: VibeLifecycleStatus;
  scoring_status?: "PENDING" | "IN_PROGRESS" | "FAILED" | "COMPLETED";
  scoring_attempts?: number;
  max_scoring_retries?: number;
  can_retry?: boolean;
  can_fallback?: boolean;
  scoring_error?: string;
  job_id?: string;
  evidence_checksum?: string;
  reconciled_client_event_ids?: string[];
  error?: string;
  message?: string;
}

export interface VibeExplainBackBundle {
  session?: VibeSession;
  phase: string;
  status?: VibeLifecycleStatus;
  ai_disabled: boolean;
  started_at: string | null;
  deadline_at: string | null;
  duration_seconds: number;
  questions: Array<{
    id: string;
    prompt: string;
    focus: string;
    target_file?: string;
  }>;
  modification_task: {
    id: string;
    target_file: string;
    title: string;
    instructions: string;
    expected_keywords?: string[];
  };
}

export interface QueuedVibeEvent {
  session_id: string;
  project_key?: string;
  event_type: VibeBehaviouralEventType;
  metadata: Record<string, any> & { client_event_id: string };
  phase?: string;
  client_timestamp: string;
}

const PENDING_EVENTS_PREFIX = "yuvro_vibe_pending_events_";
const UNRECONCILED_EVENTS_PREFIX = "yuvro_vibe_unreconciled_events_";
const pendingEventsFallbackMemory = new Map<string, QueuedVibeEvent[]>();
const unreconciledEventsFallbackMemory = new Map<string, QueuedVibeEvent[]>();

const makeEventId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export function isSessionActiveBuild(session: VibeSession | null | undefined): boolean {
  if (!session) return false;
  return session.status === "STARTED" || session.status === "active";
}

function readQueuedEvents(sessionId: string): QueuedVibeEvent[] {
  if (!sessionId) return [];
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(`${PENDING_EVENTS_PREFIX}${sessionId}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      // Fallback to in-memory copy if storage read fails
    }
  }
  return pendingEventsFallbackMemory.get(sessionId) || [];
}

function writeQueuedEvents(sessionId: string, events: QueuedVibeEvent[]): void {
  if (!sessionId) return;
  const bounded = events.slice(-200);
  if (bounded.length === 0) {
    pendingEventsFallbackMemory.delete(sessionId);
  } else {
    pendingEventsFallbackMemory.set(sessionId, bounded);
  }
  if (typeof localStorage !== "undefined") {
    try {
      if (bounded.length === 0) {
        localStorage.removeItem(`${PENDING_EVENTS_PREFIX}${sessionId}`);
      } else {
        localStorage.setItem(`${PENDING_EVENTS_PREFIX}${sessionId}`, JSON.stringify(bounded));
      }
    } catch {
      // Ignore storage quota issues while keeping in-memory copy
    }
  }
}

const flushingSessions = new Set<string>();
const outboxStatusMap = new Map<string, { lastError?: string; lastStatus?: number }>();
const outboxListeners = new Set<(sessionId: string) => void>();

function notifyOutboxListeners(sessionId: string): void {
  outboxListeners.forEach((cb) => {
    try {
      cb(sessionId);
    } catch {}
  });
}

function writeQueuedEventsAndNotify(sessionId: string, events: QueuedVibeEvent[]): void {
  writeQueuedEvents(sessionId, events);
  notifyOutboxListeners(sessionId);
}

function readUnreconciledEvents(sessionId: string): QueuedVibeEvent[] {
  if (!sessionId) return [];
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(`${UNRECONCILED_EVENTS_PREFIX}${sessionId}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      // Fallback to in-memory copy
    }
  }
  return unreconciledEventsFallbackMemory.get(sessionId) || [];
}

function writeUnreconciledEvents(sessionId: string, events: QueuedVibeEvent[]): void {
  if (!sessionId) return;
  const bounded = events.slice(-200);
  if (bounded.length === 0) {
    unreconciledEventsFallbackMemory.delete(sessionId);
  } else {
    unreconciledEventsFallbackMemory.set(sessionId, bounded);
  }
  if (typeof localStorage !== "undefined") {
    try {
      if (bounded.length === 0) {
        localStorage.removeItem(`${UNRECONCILED_EVENTS_PREFIX}${sessionId}`);
      } else {
        localStorage.setItem(`${UNRECONCILED_EVENTS_PREFIX}${sessionId}`, JSON.stringify(bounded));
      }
    } catch {
      // Ignore storage quota issues while keeping in-memory copy
    }
  }
}

function reconcileConfirmedIds(sessionId: string, confirmedIds: string[]): void {
  if (!sessionId || !confirmedIds.length) return;
  const confirmedSet = new Set(confirmedIds.map((id) => String(id)));
  const current = readQueuedEvents(sessionId);
  const remaining = current.filter((e) => !confirmedSet.has(e.metadata.client_event_id));
  if (remaining.length !== current.length) {
    writeQueuedEventsAndNotify(sessionId, remaining);
  }
}

export const vibeEvaluationService = {
  async listChallenges(): Promise<VibeChallengeSummary[]> {
    const res = await restApiAuthUtil.get<{ challenges: VibeChallengeSummary[] }>(
      "/lab/vibe-evaluation/challenges/",
    );
    return res?.challenges || [];
  },

  async getActiveSession(
    projectKey?: string,
    projectId?: string,
  ): Promise<{
    session: VibeSession | null;
    explain_back_bundle: VibeExplainBackBundle | null;
    project_reports: VibeEvaluationReport[];
    latest_project_report: VibeEvaluationReport | null;
    active_other_project_key: string | null;
  }> {
    const params = new URLSearchParams();
    if (projectId) params.set("project_id", projectId);
    if (projectKey) params.set("project_key", projectKey);
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await restApiAuthUtil.get<{
      session: VibeSession | null;
      explain_back_bundle?: VibeExplainBackBundle | null;
      project_reports?: VibeEvaluationReport[];
      latest_project_report?: VibeEvaluationReport | null;
      active_other_project_key?: string | null;
    }>(`/lab/vibe-evaluation/active/${qs}`);
    return {
      session: res?.session || null,
      explain_back_bundle: res?.explain_back_bundle || null,
      project_reports: Array.isArray(res?.project_reports) ? res.project_reports : [],
      latest_project_report: res?.latest_project_report || null,
      active_other_project_key: res?.active_other_project_key || null,
    };
  },

  async getProjectReports(query: {
    projectId?: string;
    projectKey?: string;
  }): Promise<{
    project: {
      vitarka_project_id: string | null;
      project_key: string;
      name: string;
      framework: string;
    };
    attempts_count: number;
    latest_report: VibeEvaluationReport | null;
    reports: VibeEvaluationReport[];
  }> {
    const params = new URLSearchParams();
    if (query.projectId) params.set("project_id", query.projectId);
    if (query.projectKey) params.set("project_key", query.projectKey);
    return restApiAuthUtil.get(`/lab/vibe-evaluation/project-reports/?${params.toString()}`);
  },

  async startSession(payload: {
    project_key: string;
    project_id?: string;
    project_name?: string;
    framework?: string;
    challenge_key?: string;
    files?: Record<string, string>;
  }): Promise<{
    session: VibeSession;
    resumed: boolean;
    baseline_plan: string;
  }> {
    return restApiAuthUtil.post("/lab/vibe-evaluation/start/", {
      challenge_key: "vitarka-custom-v1",
      ...payload,
    });
  },

  async recordEvent(
    sessionId: string,
    eventType: VibeBehaviouralEventType,
    metadata: Record<string, any> = {},
    phase?: string,
    projectKey?: string,
  ): Promise<void> {
    const resolvedProjectKey =
      projectKey || (typeof metadata.project_key === "string" ? metadata.project_key : undefined);
    const item: QueuedVibeEvent = {
      session_id: sessionId,
      ...(resolvedProjectKey ? { project_key: resolvedProjectKey } : {}),
      event_type: eventType,
      metadata: {
        ...metadata,
        ...(resolvedProjectKey ? { project_key: resolvedProjectKey } : {}),
        client_event_id: metadata.client_event_id || makeEventId(),
      },
      phase,
      client_timestamp: new Date().toISOString(),
    };
    const existing = readQueuedEvents(sessionId);
    // Avoid duplicating an explicit client_event_id locally before sending
    const deduped = existing.some((e) => e.metadata.client_event_id === item.metadata.client_event_id)
      ? existing
      : [...existing, item];
    writeQueuedEventsAndNotify(sessionId, deduped);
    await this.flushPendingEvents(sessionId);
  },

  async flushPendingEvents(sessionId: string): Promise<number> {
    if (!sessionId || flushingSessions.has(sessionId)) return 0;
    const queue = readQueuedEvents(sessionId).filter((e) => !e.session_id || e.session_id === sessionId);
    if (queue.length === 0) return 0;

    flushingSessions.add(sessionId);
    try {
      const res = await restApiAuthUtil.post<{
        recorded?: number;
        accepted_client_event_ids?: string[];
      }>(`/lab/vibe-evaluation/${sessionId}/events/`, {
        events: queue,
      });
      // Remove ONLY events confirmed persisted on backend
      const confirmedIds = Array.isArray(res?.accepted_client_event_ids)
        ? res.accepted_client_event_ids.map((id) => String(id))
        : queue.map((e) => e.metadata.client_event_id);
      const confirmedSet = new Set(confirmedIds);
      const current = readQueuedEvents(sessionId);
      const remaining = current.filter((e) => !confirmedSet.has(e.metadata.client_event_id));
      if (remaining.length === 0) {
        outboxStatusMap.delete(sessionId);
      }
      writeQueuedEventsAndNotify(sessionId, remaining);
      return confirmedIds.length;
    } catch (err: any) {
      const status = err?.status || err?.response?.status;
      const errData = err?.details || err?.response?.data || err?.data || {};
      const errCode = String(errData?.error || "");
      // When backend explicitly confirms development tracking is frozen (409),
      // reconcile IDs already accepted on backend and surface any remaining
      // late events as unreconciled instead of silently discarding them.
      if (status === 409 && errCode === "development_tracking_stopped") {
        const acceptedOnBackend = new Set(
          Array.isArray(errData?.accepted_client_event_ids)
            ? errData.accepted_client_event_ids.map((id: any) => String(id))
            : [],
        );
        const current = readQueuedEvents(sessionId);
        const lateRejected = current.filter((e) => !acceptedOnBackend.has(e.metadata.client_event_id));
        if (lateRejected.length > 0) {
          const prevUnreconciled = readUnreconciledEvents(sessionId);
          const seenUnrec = new Set(prevUnreconciled.map((e) => e.metadata.client_event_id));
          const mergedUnrec = [
            ...prevUnreconciled,
            ...lateRejected.filter((e) => !seenUnrec.has(e.metadata.client_event_id)),
          ];
          writeUnreconciledEvents(sessionId, mergedUnrec);
          outboxStatusMap.set(sessionId, {
            lastStatus: 409,
            lastError: "Tracking froze before late offline events could be uploaded.",
          });
        } else {
          outboxStatusMap.delete(sessionId);
        }
        writeQueuedEventsAndNotify(sessionId, []);
      } else {
        // Never discard unsent events on 401/403 auth errors, 404 transient errors, or 5xx/network failures.
        outboxStatusMap.set(sessionId, {
          lastStatus: typeof status === "number" ? status : undefined,
          lastError: String(errData?.message || err?.message || "Pending upload retry"),
        });
        notifyOutboxListeners(sessionId);
      }
      return 0;
    } finally {
      flushingSessions.delete(sessionId);
    }
  },

  getPendingEventsCount(sessionId: string): number {
    return readQueuedEvents(sessionId).length;
  },

  getUnreconciledEventsCount(sessionId: string): number {
    return readUnreconciledEvents(sessionId).length;
  },

  getOutboxStatus(sessionId: string): {
    pendingCount: number;
    unreconciledCount: number;
    lastStatus?: number;
    lastError?: string;
  } {
    const info = outboxStatusMap.get(sessionId);
    return {
      pendingCount: readQueuedEvents(sessionId).length,
      unreconciledCount: readUnreconciledEvents(sessionId).length,
      lastStatus: info?.lastStatus,
      lastError: info?.lastError,
    };
  },

  onOutboxChange(cb: (sessionId: string) => void): () => void {
    outboxListeners.add(cb);
    return () => {
      outboxListeners.delete(cb);
    };
  },

  async recordPlanAction(
    sessionId: string,
    action: "generated" | "viewed" | "accepted" | "modified" | "rejected",
    modifiedPlan?: string,
    reason?: string,
  ): Promise<VibeSession> {
    const res = await restApiAuthUtil.post<{ session: VibeSession }>(
      `/lab/vibe-evaluation/${sessionId}/plan-action/`,
      {
        action,
        ...(modifiedPlan !== undefined ? { modified_plan: modifiedPlan } : {}),
        ...(reason !== undefined ? { reason } : {}),
      },
    );
    return res.session;
  },

  async recordDecision(
    sessionId: string,
    payload: {
      title: string;
      decision: string;
      rationale?: string;
      alternatives_considered?: string;
    },
  ) {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/decision/`, payload);
  },

  async authorizeGateway(sessionId: string): Promise<{
    allowed: boolean;
    reason?: string;
    tokens_used?: number;
    token_budget?: number;
    tokens_remaining?: number;
  }> {
    try {
      const res = await restApiAuthUtil.post<{
        allowed: boolean;
        tokens_used: number;
        token_budget: number;
        tokens_remaining: number;
      }>(`/lab/vibe-evaluation/${sessionId}/ai-gateway/`, {
        action: "authorize",
      });
      return res;
    } catch (err: any) {
      const data = err?.response?.data || err?.data || err?.details || {};
      const statusCode = err?.status || err?.response?.status;
      if (statusCode === 403) {
        return {
          allowed: false,
          reason: data?.message || err?.message || "AI assistance is disabled during Explain-Back and after evaluation ends.",
        };
      }
      if (statusCode === 429) {
        return {
          allowed: false,
          reason: data?.message || err?.message || "Session token budget reached.",
        };
      }
      throw err;
    }
  },

  async recordAIGatewayInteraction(
    sessionId: string,
    payload: {
      action?: "record" | "proxy";
      prompt: string;
      response?: string;
      mode?: string;
      provider?: string;
      model_name?: string;
      is_byok?: boolean;
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      response_time_ms?: number;
      context_chars?: number;
    },
  ): Promise<{
    injected_note: string;
    planted_challenge_key: string;
    tokens_used: number;
    token_budget: number;
    tokens_remaining: number;
  }> {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/ai-gateway/`, payload);
  },

  async recordPlantedAction(
    sessionId: string,
    plantedChallengeKey: string,
    action: "accepted" | "rejected" | "questioned" | "fixed",
  ): Promise<{ planted_state: VibeSession["planted_state"] }> {
    return restApiAuthUtil.post<{ planted_state: VibeSession["planted_state"] }>(
      `/lab/vibe-evaluation/${sessionId}/planted-action/`,
      {
        planted_challenge_key: plantedChallengeKey,
        action,
      },
    );
  },

  async endEvaluation(
    sessionId: string,
    files: Record<string, string>,
    options?: { selfReviewNotes?: Record<string, any>; allowFallback?: boolean },
  ): Promise<EndEvaluationResult> {
    await this.flushPendingEvents(sessionId);
    const remaining = readQueuedEvents(sessionId).filter((e) => !e.session_id || e.session_id === sessionId);
    const res = await restApiAuthUtil.post<EndEvaluationResult>(
      `/lab/vibe-evaluation/${sessionId}/end/`,
      {
        files,
        ...(remaining.length > 0 ? { pending_events: remaining } : {}),
        ...(options?.selfReviewNotes ? { self_review_notes: options.selfReviewNotes } : {}),
        ...(options?.allowFallback ? { allow_fallback: true } : {}),
      },
    );
    if (Array.isArray(res?.reconciled_client_event_ids) && res.reconciled_client_event_ids.length > 0) {
      reconcileConfirmedIds(sessionId, res.reconciled_client_event_ids);
      if (readQueuedEvents(sessionId).length === 0) {
        outboxStatusMap.delete(sessionId);
        notifyOutboxListeners(sessionId);
      }
    }
    return res;
  },

  async retryScoring(
    sessionId: string,
    options?: { files?: Record<string, string>; allowFallback?: boolean },
  ): Promise<EndEvaluationResult> {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/retry-scoring/`, {
      ...(options?.files ? { files: options.files } : {}),
      ...(options?.allowFallback ? { allow_fallback: true } : {}),
    });
  },

  async startExplainBack(
    sessionId: string,
    files?: Record<string, string>,
  ): Promise<VibeExplainBackBundle> {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/start-explain-back/`, {
      ...(files ? { files } : {}),
    });
  },

  async submitExplainBack(
    sessionId: string,
    payload: {
      questions: VibeExplainBackBundle["questions"];
      answers: Array<{ id: string; prompt: string; answer: string }>;
      modification_task: VibeExplainBackBundle["modification_task"];
      files: Record<string, string>;
      auto_submitted?: boolean;
    },
  ): Promise<{ explain_back: VibeSession["explain_back"]; report: VibeEvaluationReport | null }> {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/submit-explain-back/`, payload);
  },

  async completeSession(
    sessionId: string,
    files: Record<string, string>,
    selfReviewNotes: Record<string, any> = {},
    allowFallback = false,
  ): Promise<{ session: VibeSession; report: VibeEvaluationReport; already_completed?: boolean }> {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/complete/`, {
      files,
      self_review_notes: selfReviewNotes,
      ...(allowFallback ? { allow_fallback: true } : {}),
    });
  },

  async getReport(sessionId: string): Promise<VibeEvaluationReport> {
    const res = await restApiAuthUtil.get<{ report: VibeEvaluationReport }>(
      `/lab/vibe-evaluation/${sessionId}/report/`,
    );
    return res.report;
  },
};

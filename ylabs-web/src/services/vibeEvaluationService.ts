import restApiAuthUtil from "@/utils/RestApiAuthUtil";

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

export interface VibeEvaluationReport {
  id: string;
  overall_score: number;
  criteria_scores: Record<string, VibeCriterionScore>;
  strengths: string[];
  areas_for_improvement: string[];
  evidence: Array<{ criterion: string; label: string; detail: string }>;
  blind_ai_use_risk: "Low" | "Medium" | "High";
  blind_ai_use_reason: string;
  cost_efficiency: "Efficient" | "Typical" | "Wasteful";
  cost_efficiency_details: VibeCostEfficiencyDetails;
  judge_model: string;
  judge_provider: string;
  summary: string;
  blinded_packet_hash: string;
  created_at: string;
}

export interface VibeSession {
  id: string;
  project_key: string;
  challenge_key: string | null;
  challenge_title: string | null;
  phase: "build" | "explain_back" | "submitted";
  status: string;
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
  explain_back_started_at: string | null;
  explain_back_deadline_at: string | null;
  completed_at: string | null;
  events_count: number;
  interactions_count: number;
  report?: VibeEvaluationReport | null;
}

export interface VibeExplainBackBundle {
  phase: string;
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

export const vibeEvaluationService = {
  async listChallenges(): Promise<VibeChallengeSummary[]> {
    const res = await restApiAuthUtil.get<{ challenges: VibeChallengeSummary[] }>(
      "/lab/vibe-evaluation/challenges/",
    );
    return res?.challenges || [];
  },

  async getActiveSession(projectKey: string): Promise<VibeSession | null> {
    const res = await restApiAuthUtil.get<{ session: VibeSession | null }>(
      `/lab/vibe-evaluation/active/?project_key=${encodeURIComponent(projectKey)}`,
    );
    return res?.session || null;
  },

  async startSession(payload: {
    project_key: string;
    challenge_key: string;
    files?: Record<string, string>;
    force_new?: boolean;
  }): Promise<{
    session: VibeSession;
    resumed: boolean;
    baseline_plan: string;
    starter_files: Record<string, string>;
  }> {
    return restApiAuthUtil.post("/lab/vibe-evaluation/start/", payload);
  },

  async recordEvent(
    sessionId: string,
    eventType: VibeBehaviouralEventType,
    metadata: Record<string, any> = {},
    phase?: string,
  ): Promise<void> {
    await restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/events/`, {
      event_type: eventType,
      metadata,
      ...(phase ? { phase } : {}),
    });
  },

  async recordPlanAction(
    sessionId: string,
    action: "viewed" | "accepted" | "modified" | "rejected",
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

  async startExplainBack(
    sessionId: string,
    files: Record<string, string>,
  ): Promise<VibeExplainBackBundle> {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/start-explain-back/`, {
      files,
    });
  },

  async submitExplainBack(
    sessionId: string,
    payload: {
      questions: VibeExplainBackBundle["questions"];
      answers: Array<{ id: string; prompt: string; answer: string }>;
      modification_task: VibeExplainBackBundle["modification_task"];
      files: Record<string, string>;
    },
  ) {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/submit-explain-back/`, payload);
  },

  async completeSession(
    sessionId: string,
    files: Record<string, string>,
    selfReviewNotes: Record<string, any>,
  ): Promise<{ session: VibeSession; report: VibeEvaluationReport }> {
    return restApiAuthUtil.post(`/lab/vibe-evaluation/${sessionId}/complete/`, {
      files,
      self_review_notes: selfReviewNotes,
    });
  },

  async getReport(sessionId: string): Promise<VibeEvaluationReport> {
    const res = await restApiAuthUtil.get<{ report: VibeEvaluationReport }>(
      `/lab/vibe-evaluation/${sessionId}/report/`,
    );
    return res.report;
  },
};

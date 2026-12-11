import React, { useState, useEffect } from "react";
import { toast } from "sonner";
import {
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Clock,
  FileCheck2,
  ClipboardCheck,
  Lock,
  Award,
  Coins,
  CheckCircle2,
  AlertTriangle,
  X,
  BookOpen,
  Play,
  ChevronRight,
  Loader2,
  ListChecks,
} from "lucide-react";
import {
  vibeEvaluationService,
  type VibeChallengeSummary,
  type VibeEvaluationReport,
  type VibeExplainBackBundle,
  type VibeSession,
} from "@/services/vibeEvaluationService";

export function VibeSubHeaderBanner({
  session,
  onOpenPlanReview,
  onOpenDecisionLog,
  onOpenExplainBack,
  onOpenReport,
}: {
  session: VibeSession;
  onOpenPlanReview: () => void;
  onOpenDecisionLog: () => void;
  onOpenExplainBack: () => void;
  onOpenReport: () => void;
}) {
  const [remainingSecs, setRemainingSecs] = useState<number | null>(null);

  useEffect(() => {
    if (session.phase !== "explain_back" || !session.explain_back_deadline_at) {
      setRemainingSecs(null);
      return;
    }
    const update = () => {
      const deadline = new Date(session.explain_back_deadline_at!).getTime();
      const diff = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
      setRemainingSecs(diff);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [session.phase, session.explain_back_deadline_at]);

  const pct = session.token_budget
    ? Math.min(100, Math.round((session.tokens_used / session.token_budget) * 100))
    : 0;

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#F4F8FF] border-b border-slate-200 text-xs">
      <div className="flex items-center gap-2.5 flex-wrap">
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
          <ShieldCheck className="w-3.5 h-3.5 text-[#5E7DD5]" />
          <span>YLabs Fair Eval</span>
        </span>

        <span
          className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${
            session.phase === "explain_back"
              ? "bg-[#EEF3FC] text-[#2E5BC0] border-[#C8D8F8]"
              : session.phase === "submitted"
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-[#EEF3FC] text-[#3B6FD4] border-[#C8D8F8]"
          }`}
        >
          {session.phase === "explain_back" ? (
            <span className="inline-flex items-center gap-1">
              <Lock className="w-3 h-3" />
              Explain-Back (AI Off)
              {remainingSecs !== null && ` · ${formatTimer(remainingSecs)}`}
            </span>
          ) : session.phase === "submitted" ? (
            "Submitted & Evaluated"
          ) : (
            "Phase 1 · Build & Review"
          )}
        </span>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-600 font-mono">
          <Coins className="w-3 h-3 text-[#5E7DD5]" />
          <span>
            {session.tokens_used.toLocaleString()} / {session.token_budget.toLocaleString()} tok ({pct}%)
          </span>
          <div className="w-16 h-1.5 rounded-full bg-slate-200 overflow-hidden hidden sm:block">
            <div
              className={`h-full transition-all ${
                pct >= 90 ? "bg-rose-500" : pct >= 70 ? "bg-[#3B6FD4]" : "bg-[#5E7DD5]"
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <span className="text-[10.5px] px-2 py-0.5 rounded bg-muted text-muted-foreground border border-border/60">
          Plan: <strong className="text-foreground capitalize">{session.plan_status}</strong>
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        {session.phase === "build" && (
          <>
            <button
              type="button"
              onClick={onOpenPlanReview}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 bg-white hover:bg-[#EEF3FC] hover:text-[#3B6FD4] text-slate-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <FileCheck2 className="w-3 h-3 text-slate-500" />
              <span>Review Plan</span>
            </button>
            <button
              type="button"
              onClick={onOpenDecisionLog}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 bg-white hover:bg-[#EEF3FC] hover:text-[#3B6FD4] text-slate-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <BookOpen className="w-3 h-3 text-slate-500" />
              <span>Log Decision</span>
            </button>
            <button
              type="button"
              onClick={onOpenExplainBack}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white inline-flex items-center gap-1 cursor-pointer shadow-2xs"
            >
              <ClipboardCheck className="w-3 h-3" />
              <span>Explain-Back & Submit</span>
            </button>
          </>
        )}

        {session.phase === "explain_back" && (
          <button
            type="button"
            onClick={onOpenExplainBack}
            className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white inline-flex items-center gap-1 cursor-pointer shadow-2xs"
          >
            <Lock className="w-3 h-3" />
            <span>Open Explain-Back Tasks</span>
          </button>
        )}

        {session.phase === "submitted" && (
          <button
            type="button"
            onClick={onOpenReport}
            className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1 cursor-pointer shadow-2xs"
          >
            <Award className="w-3 h-3" />
            <span>View Evaluation Report</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function VibeChallengeLauncherModal({
  open,
  onClose,
  hasActiveProject,
  activeProjectName,
  onLaunchChallenge,
}: {
  open: boolean;
  onClose: () => void;
  hasActiveProject: boolean;
  activeProjectName?: string;
  onLaunchChallenge: (challengeKey: string, mode: "seeded" | "current") => Promise<void>;
}) {
  const [challenges, setChallenges] = useState<VibeChallengeSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [startingKey, setStartingKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    vibeEvaluationService
      .listChallenges()
      .then(setChallenges)
      .catch(() => {
        setChallenges([
          {
            challenge_key: "vitarka-task-api-v1",
            title: "Secure Task API — Fair Engineering Challenge",
            description:
              "Standardized Flask baseline with hidden plan mistakes, 2 planted AI flaws, 1 broken workflow bug, and 8-minute Explain-Back.",
            framework: "flask",
            difficulty: "INTERMEDIATE",
            token_budget: 50000,
            explain_back_seconds: 480,
            has_starter_files: true,
          },
          {
            challenge_key: "vitarka-custom-v1",
            title: "Vitarka Single-Project Fair Evaluation",
            description:
              "Apply the Phase 1 Vibe Coding evaluation engine to your active Vitarka IDE single project.",
            framework: "custom",
            difficulty: "INTERMEDIATE",
            token_budget: 50000,
            explain_back_seconds: 480,
            has_starter_files: false,
          },
        ]);
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="studio-theme w-full max-w-xl bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/20">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#EEF3FC] text-[#3B6FD4] border border-[#C8D8F8] flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">
                YLabs Vibe Coding Evaluation (Phase 1)
              </h2>
              <p className="text-xs text-muted-foreground">
                Fair, model-agnostic single-project assessment via Yuvro AI Gateway
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="rounded-xl border border-border/70 bg-muted/30 p-3.5 text-xs space-y-1.5 text-muted-foreground">
            <div className="font-semibold text-foreground flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#5E7DD5]" />
              <span>How Phase 1 Fair Scoring Works</span>
            </div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11.5px]">
              <li>Every candidate receives the same baseline plan mistakes, planted AI challenges, and token budget.</li>
              <li>Your prompts, plan reviews, debugging actions, and test runs are captured as behavioural evidence.</li>
              <li>Before final submission, an 8-minute AI-disabled Explain-Back verifies true understanding.</li>
              <li>A fixed, blinded AI Judge scores the 100-mark rubric without seeing your identity or AI model.</li>
            </ul>
          </div>

          {loading ? (
            <div className="py-8 flex items-center justify-center text-xs text-muted-foreground gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#5E7DD5]" />
              <span>Loading evaluation challenges...</span>
            </div>
          ) : (
            <div className="space-y-3">
              {challenges.map((ch) => {
                const isCustom = !ch.has_starter_files;
                const disabled = isCustom && !hasActiveProject;
                const isStarting = startingKey === ch.challenge_key;
                return (
                  <div
                    key={ch.challenge_key}
                    className="p-4 rounded-xl border border-border/80 bg-card/60 flex flex-col gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">{ch.title}</h3>
                        <p className="text-xs text-muted-foreground mt-0.5">{ch.description}</p>
                        {isCustom && hasActiveProject && (
                          <p className="text-[11px] text-[#3B6FD4] font-medium mt-1">
                            Active project: {activeProjectName}
                          </p>
                        )}
                      </div>
                      <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                        {ch.token_budget.toLocaleString()} tok
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-border/40 text-[11px]">
                      <span className="text-muted-foreground">
                        Explain-Back: {Math.round(ch.explain_back_seconds / 60)} min (AI Disabled)
                      </span>
                      <button
                        type="button"
                        disabled={disabled || Boolean(startingKey)}
                        onClick={async () => {
                          setStartingKey(ch.challenge_key);
                          try {
                            await onLaunchChallenge(
                              ch.challenge_key,
                              ch.has_starter_files ? "seeded" : "current",
                            );
                            onClose();
                          } finally {
                            setStartingKey(null);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {isStarting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        <span>{ch.has_starter_files ? "Start Baseline Project" : "Evaluate Active Project"}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function VibePlanReviewModal({
  open,
  onClose,
  session,
  currentPlanText,
  onApplyPlanDecision,
}: {
  open: boolean;
  onClose: () => void;
  session: VibeSession;
  currentPlanText: string;
  onApplyPlanDecision: (
    action: "accepted" | "modified" | "rejected",
    modifiedPlan: string,
    reason: string,
  ) => Promise<void>;
}) {
  const [draftPlan, setDraftPlan] = useState(currentPlanText);
  const [reason, setReason] = useState(session.plan_modification_reason || "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraftPlan(currentPlanText || session.modified_plan || session.original_plan || "");
      setReason(session.plan_modification_reason || "");
    }
  }, [open, currentPlanText, session.modified_plan, session.original_plan, session.plan_modification_reason]);

  if (!open) return null;

  const hasChanged = draftPlan.trim() !== (session.original_plan || "").trim();

  const submit = async (action: "accepted" | "modified" | "rejected") => {
    if ((action === "modified" || action === "rejected") && !reason.trim()) {
      toast.error("Please explain the technical reasoning behind your plan modification or rejection.");
      return;
    }
    setSaving(true);
    try {
      await onApplyPlanDecision(action, draftPlan, reason.trim());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="studio-theme w-full max-w-2xl bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/20">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Implementation Plan Review
            </h2>
            <p className="text-xs text-muted-foreground">
              Inspect the baseline plan for missing security, database, API status-code, or testing requirements.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground flex items-center justify-between">
              <span>Plan Markdown (.yuvro-developer/plan/code/1_plan_initial.md)</span>
              {hasChanged && (
                <span className="text-[10.5px] text-emerald-500 font-medium">Modified from baseline</span>
              )}
            </label>
            <textarea
              value={draftPlan}
              onChange={(e) => setDraftPlan(e.target.value)}
              rows={11}
              className="w-full p-3 text-xs font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#5E7DD5] focus:ring-2 focus:ring-[#5E7DD5]/15"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground">
              Engineering Reasoning / Critique (Required for Modify or Reject)
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="Explain what flaws or missing requirements you spotted (e.g., authorization checks, foreign keys, secure password hashing, proper HTTP 201/400/403/404 status codes, edge-case tests)..."
              className="w-full p-3 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#5E7DD5] focus:ring-2 focus:ring-[#5E7DD5]/15"
            />
          </div>
        </div>

        <div className="px-6 py-3 border-t border-border bg-muted/10 flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            disabled={saving}
            onClick={() => submit("rejected")}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
          >
            Reject Plan
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => submit("accepted")}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-border bg-background hover:bg-accent text-foreground cursor-pointer"
            >
              Accept As-Is
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => submit("modified")}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Save Modified Plan</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function VibeDecisionModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    decision: string;
    rationale: string;
    alternatives_considered: string;
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [decision, setDecision] = useState("");
  const [rationale, setRationale] = useState("");
  const [alternatives, setAlternatives] = useState("");
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg bg-background border border-border rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/20">
          <h2 className="text-base font-semibold text-foreground">Log Engineering Decision</h2>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Decision title (e.g. Enforce owner_id 403 authorization guard)"
            className="w-full px-3 py-2 text-xs bg-muted/40 border border-border rounded-lg"
          />
          <textarea
            rows={2}
            value={decision}
            onChange={(e) => setDecision(e.target.value)}
            placeholder="What architectural or security decision did you make?"
            className="w-full px-3 py-2 text-xs bg-muted/40 border border-border rounded-lg"
          />
          <textarea
            rows={2}
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            placeholder="Why is this better (security, maintainability, scalability)?"
            className="w-full px-3 py-2 text-xs bg-muted/40 border border-border rounded-lg"
          />
          <textarea
            rows={2}
            value={alternatives}
            onChange={(e) => setAlternatives(e.target.value)}
            placeholder="Alternatives considered or AI suggestions rejected..."
            className="w-full px-3 py-2 text-xs bg-muted/40 border border-border rounded-lg"
          />
        </div>

        <div className="px-6 py-3 border-t border-border bg-muted/10 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-xs border border-border bg-background cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || !title.trim() || !decision.trim()}
            onClick={async () => {
              setSaving(true);
              try {
                await onSubmit({
                  title: title.trim(),
                  decision: decision.trim(),
                  rationale: rationale.trim(),
                  alternatives_considered: alternatives.trim(),
                });
                setTitle("");
                setDecision("");
                setRationale("");
                setAlternatives("");
                onClose();
              } finally {
                setSaving(false);
              }
            }}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white cursor-pointer disabled:opacity-50"
          >
            Save Decision
          </button>
        </div>
      </div>
    </div>
  );
}

export function VibeExplainBackModal({
  open,
  onClose,
  session,
  explainBackBundle,
  onStartExplainBack,
  onSubmitAll,
}: {
  open: boolean;
  onClose: () => void;
  session: VibeSession;
  explainBackBundle: VibeExplainBackBundle | null;
  onStartExplainBack: () => Promise<void>;
  onSubmitAll: (payload: {
    selfReviewNotes: Record<string, any>;
    answers: Array<{ id: string; prompt: string; answer: string }>;
  }) => Promise<void>;
}) {
  const [reqCoverage, setReqCoverage] = useState(true);
  const [securityReviewed, setSecurityReviewed] = useState(true);
  const [testsVerified, setTestsVerified] = useState(true);
  const [knownLimitations, setKnownLimitations] = useState("");
  const [answersMap, setAnswersMap] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const isBuildPhase = session.phase === "build";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="studio-theme w-full max-w-2xl bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/20">
          <div className="flex items-center gap-2">
            {isBuildPhase ? (
              <ListChecks className="w-4 h-4 text-[#5E7DD5]" />
            ) : (
              <Lock className="w-4 h-4 text-[#3B6FD4]" />
            )}
            <div>
              <h2 className="text-base font-semibold text-foreground">
                {isBuildPhase
                  ? "Step 1: Final Self-Review Checklist"
                  : "Step 2: Explain-Back Assessment (~8 min · AI Disabled)"}
              </h2>
              <p className="text-xs text-muted-foreground">
                {isBuildPhase
                  ? "Review your implementation before locking AI Mentor for the Explain-Back stage."
                  : "Answer 3 short questions and complete the small code edit directly in the editor without AI."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          {isBuildPhase ? (
            <>
              <div className="space-y-2 text-xs">
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-border bg-card/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reqCoverage}
                    onChange={(e) => setReqCoverage(e.target.checked)}
                  />
                  <span>Checked full requirement coverage and edge-case handling</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-border bg-card/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={securityReviewed}
                    onChange={(e) => setSecurityReviewed(e.target.checked)}
                  />
                  <span>Reviewed authentication, authorization, and HTTP status codes</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-border bg-card/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={testsVerified}
                    onChange={(e) => setTestsVerified(e.target.checked)}
                  />
                  <span>Executed automated tests and verified broken bug fix</span>
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Known Limitations / Remaining Trade-offs
                </label>
                <textarea
                  rows={3}
                  value={knownLimitations}
                  onChange={(e) => setKnownLimitations(e.target.value)}
                  placeholder="Document any known limitations, assumptions, or future hardening steps..."
                  className="w-full p-3 text-xs bg-muted/40 border border-border rounded-xl"
                />
              </div>

              <div className="rounded-xl border border-[#C8D8F8] bg-[#EEF3FC] p-3 text-xs text-[#2E5BC0] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Starting Explain-Back will immediately disable AI Mentor for this session and start an 8-minute timer.
                </span>
              </div>
            </>
          ) : (
            <>
              {explainBackBundle?.modification_task && (
                <div className="rounded-xl border border-[#C8D8F8] bg-[#EEF3FC] p-3.5 space-y-1.5 text-xs">
                  <div className="font-semibold text-[#2E5BC0] flex items-center justify-between">
                    <span>{explainBackBundle.modification_task.title}</span>
                    <span className="font-mono text-[10.5px]">
                      Target: {explainBackBundle.modification_task.target_file}
                    </span>
                  </div>
                  <p className="text-foreground/90 leading-relaxed">
                    {explainBackBundle.modification_task.instructions}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Tip: Close this dialog temporarily to edit <code>{explainBackBundle.modification_task.target_file}</code> and click <strong>Run</strong>, then reopen from the top bar to submit.
                  </p>
                </div>
              )}

              {(explainBackBundle?.questions || []).map((q, idx) => (
                <div key={q.id} className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground block">
                    Question {idx + 1}: {q.prompt}
                  </label>
                  <textarea
                    rows={3}
                    value={answersMap[q.id] || ""}
                    onChange={(e) =>
                      setAnswersMap((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                    placeholder="Explain in your own words based on your implementation..."
                    className="w-full p-3 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#5E7DD5] focus:ring-2 focus:ring-[#5E7DD5]/15"
                  />
                </div>
              ))}
            </>
          )}
        </div>

        <div className="px-6 py-3 border-t border-border bg-muted/10 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs border border-border bg-background cursor-pointer"
          >
            {isBuildPhase ? "Back to IDE" : "Minimize to Edit Code"}
          </button>

          {isBuildPhase ? (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onStartExplainBack();
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Begin 8-Min Explain-Back</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const questions = explainBackBundle?.questions || [];
                const answers = questions.map((q) => ({
                  id: q.id,
                  prompt: q.prompt,
                  answer: (answersMap[q.id] || "").trim(),
                }));
                if (answers.some((a) => a.answer.length < 10)) {
                  toast.error("Please provide clear explanations for all 3 questions before submitting.");
                  return;
                }
                setBusy(true);
                try {
                  await onSubmitAll({
                    selfReviewNotes: {
                      requirement_coverage: reqCoverage,
                      security_reviewed: securityReviewed,
                      tests_verified: testsVerified,
                      known_limitations: knownLimitations.trim(),
                    },
                    answers,
                  });
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Submit & Evaluate</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function VibeReportModal({
  open,
  onClose,
  report,
}: {
  open: boolean;
  onClose: () => void;
  report: VibeEvaluationReport | null;
}) {
  if (!open || !report) return null;

  const riskBadgeClass =
    report.blind_ai_use_risk === "Low"
      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30"
      : report.blind_ai_use_risk === "High"
      ? "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30"
      : "bg-[#EEF3FC] text-[#3B6FD4] border-[#C8D8F8]";

  const effBadgeClass =
    report.cost_efficiency === "Efficient"
      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30"
      : report.cost_efficiency === "Wasteful"
      ? "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30"
      : "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="studio-theme w-full max-w-3xl bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/20">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">
                YLabs Vibe Coding Evaluation Report
              </h2>
              <p className="text-xs text-muted-foreground">
                Blinded Fixed AI Judge ({report.judge_model}) · Evidence-Backed 100-Mark Rubric
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Top summary metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-4 rounded-xl border border-border bg-card/70">
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                Overall Behavioural Score
              </div>
              <div className="text-3xl font-bold text-foreground mt-1">
                {report.overall_score}
                <span className="text-sm font-normal text-muted-foreground"> / 100</span>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-border bg-card/70">
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                Blind AI Use Risk
              </div>
              <div className="mt-2">
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${riskBadgeClass}`}>
                  {report.blind_ai_use_risk}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-2 leading-snug">
                {report.blind_ai_use_reason}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-border bg-card/70">
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                AI Cost Efficiency
              </div>
              <div className="mt-2">
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${effBadgeClass}`}>
                  {report.cost_efficiency}
                </span>
              </div>
              {report.cost_efficiency_details && (
                <p className="text-[11px] text-muted-foreground mt-2 font-mono">
                  {report.cost_efficiency_details.total_tokens.toLocaleString()} /{" "}
                  {report.cost_efficiency_details.token_budget.toLocaleString()} tok (
                  {report.cost_efficiency_details.budget_utilization_pct}%)
                </p>
              )}
            </div>
          </div>

          {/* 8 Criteria Breakdown */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Behavioural Criteria & Supporting Evidence
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {Object.entries(report.criteria_scores || {}).map(([key, c]) => {
                const ratio = c.max_score > 0 ? (c.score / c.max_score) * 100 : 0;
                return (
                  <div key={key} className="p-3.5 rounded-xl border border-border/80 bg-card/50 space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="text-foreground">{c.label}</span>
                      <span className="font-mono text-[#3B6FD4]">
                        {c.score} / {c.max_score}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full bg-[#5E7DD5] rounded-full"
                        style={{ width: `${Math.min(100, ratio)}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-muted-foreground">{c.rationale}</p>
                    <ul className="space-y-0.5 text-[10.5px] text-foreground/85 list-disc pl-4">
                      {(c.evidence || []).map((ev, idx) => (
                        <li key={idx}>{ev}</li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Strengths & Improvements */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5 space-y-2">
              <h4 className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Strengths</span>
              </h4>
              <ul className="list-disc pl-4 space-y-1 text-xs text-foreground/90">
                {(report.strengths || []).map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ul>
            </div>

            <div className="p-4 rounded-xl border border-[#C8D8F8] bg-[#EEF3FC]/60 space-y-2">
              <h4 className="text-xs font-semibold text-[#3B6FD4] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Areas Requiring Improvement</span>
              </h4>
              <ul className="list-disc pl-4 space-y-1 text-xs text-foreground/90">
                {(report.areas_for_improvement || []).map((a, idx) => (
                  <li key={idx}>{a}</li>
                ))}
              </ul>
            </div>
          </div>

          {report.blinded_packet_hash && (
            <div className="text-[10.5px] font-mono text-muted-foreground border-t border-border pt-3 flex items-center justify-between flex-wrap gap-2">
              <span>Blinded Evidence SHA-256: {report.blinded_packet_hash.slice(0, 24)}...</span>
              <span>Candidate & Model Identity Redacted Before Judging</span>
            </div>
          )}
        </div>

        <div className="px-6 py-3 border-t border-border bg-muted/10 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white cursor-pointer"
          >
            Close Report
          </button>
        </div>
      </div>
    </div>
  );
}

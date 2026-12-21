import React, { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import {
  ShieldCheck,
  ShieldAlert,
  Clock,
  Lock,
  Award,
  Coins,
  CheckCircle2,
  AlertTriangle,
  X,
  Loader2,
  Play,
  Square,
  Lightbulb,
  Bug,
  GitBranch,
  RotateCcw,
  History,
} from "lucide-react";
import {
  isSessionActiveBuild,
  type VibeEvaluationReport,
  type VibeExplainBackBundle,
  type VibeSession,
} from "@/services/vibeEvaluationService";

function formatDuration(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function VibeHeaderControls({
  session,
  report,
  projectReportsCount = 0,
  pendingEventsCount = 0,
  unreconciledEventsCount = 0,
  hasActiveProject,
  isStarting,
  isEnding,
  isScoring,
  onStartEvaluation,
  onRequestEndEvaluation,
  onRetryScoring,
  onFlushPendingEvents,
  onOpenExplainBack,
  onOpenReport,
}: {
  session: VibeSession | null;
  report: VibeEvaluationReport | null;
  projectReportsCount?: number;
  pendingEventsCount?: number;
  unreconciledEventsCount?: number;
  hasActiveProject: boolean;
  isStarting: boolean;
  isEnding: boolean;
  isScoring: boolean;
  onStartEvaluation: () => void;
  onRequestEndEvaluation: () => void;
  onRetryScoring?: () => void;
  onFlushPendingEvents?: () => void;
  onOpenExplainBack: () => void;
  onOpenReport: () => void;
}) {
  const [elapsedSecs, setElapsedSecs] = useState<number>(session?.elapsed_seconds || 0);
  const [ebRemainingSecs, setEbRemainingSecs] = useState<number | null>(null);

  useEffect(() => {
    if (!session || !isSessionActiveBuild(session)) return;
    const anchorIso = session.started_at || session.created_at;
    if (!anchorIso) return;
    const startMs = new Date(anchorIso).getTime();
    const tick = () => {
      setElapsedSecs(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [session?.id, session?.status, session?.started_at, session?.created_at]);

  useEffect(() => {
    const isEbActive = session?.phase === "explain_back" || session?.status === "EXPLAIN_BACK";
    if (!session || !isEbActive || !session.explain_back_deadline_at) {
      setEbRemainingSecs(null);
      return;
    }
    const deadlineMs = new Date(session.explain_back_deadline_at).getTime();
    const tick = () => {
      setEbRemainingSecs(Math.max(0, Math.floor((deadlineMs - Date.now()) / 1000)));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [session?.id, session?.status, session?.phase, session?.explain_back_deadline_at]);

  if (!session && !report) {
    return (
      <button
        type="button"
        onClick={onStartEvaluation}
        disabled={isStarting}
        className="h-7 px-2.5 rounded-md text-xs border border-[#5E7DD5] bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer disabled:opacity-60"
        title={
          hasActiveProject
            ? "Start Vibe Coding Evaluation for the active project"
            : "Create or open a project first to start evaluation"
        }
      >
        {isStarting ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Play className="h-3 w-3 fill-current" />
        )}
        <span>{isStarting ? "Starting…" : "Start Evaluation"}</span>
      </button>
    );
  }

  if (session && isSessionActiveBuild(session)) {
    return (
      <div className="inline-flex items-center gap-1.5">
        <div
          className="h-7 px-2.5 rounded-md border border-[#C8D8F8] bg-[#EEF3FC] text-[#2E5BC0] inline-flex items-center gap-2 text-[11px] font-medium"
          title="Background evaluation tracking is active for this project attempt"
        >
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
          <span className="font-semibold whitespace-nowrap">
            Vibe Evaluation Active
            {session.attempt_number && session.attempt_number > 1
              ? ` · #${session.attempt_number}`
              : ""}
          </span>
          <span className="hidden lg:inline-flex items-center gap-1 font-mono text-slate-600 border-l border-[#C8D8F8] pl-2">
            <Clock className="h-3 w-3 text-[#5E7DD5]" />
            {formatDuration(elapsedSecs)}
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-slate-600 border-l border-[#C8D8F8] pl-2">
            <Coins className="h-3 w-3 text-[#5E7DD5]" />
            {session.tokens_used.toLocaleString()} / {session.token_budget.toLocaleString()}
          </span>
        </div>

        {pendingEventsCount > 0 && (
          <button
            type="button"
            onClick={onFlushPendingEvents}
            className="h-7 px-2 rounded-md text-[11px] border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 inline-flex items-center gap-1 font-medium cursor-pointer"
            title="Some behavioural events are queued locally waiting to sync. Click to retry upload."
          >
            <span>{pendingEventsCount} unsent</span>
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
        )}

        <button
          type="button"
          onClick={onRequestEndEvaluation}
          disabled={isEnding}
          className="h-7 px-2.5 rounded-md text-xs border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer disabled:opacity-60"
          title="End development tracking and generate your evaluation score"
        >
          {isEnding ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Square className="h-2.5 w-2.5 fill-current" />
          )}
          <span>{isEnding ? "Ending…" : "End Evaluation"}</span>
        </button>
      </div>
    );
  }

  if (session && (session.phase === "explain_back" || session.status === "EXPLAIN_BACK")) {
    return (
      <div className="inline-flex items-center gap-1.5">
        {report && (
          <button
            type="button"
            onClick={onOpenReport}
            className="h-7 px-2.5 rounded-md text-xs border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 inline-flex items-center gap-1 font-semibold transition-colors cursor-pointer"
            title="View project evaluation score"
          >
            <Award className="h-3.5 w-3.5" />
            <span>{Math.round(report.overall_score)}/100</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenExplainBack}
          className="h-7 px-2.5 rounded-md text-xs border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer"
          title="AI assistance is disabled during optional Explain-Back"
        >
          <Lock className="h-3 w-3" />
          <span>
            Explain-Back (AI Off)
            {ebRemainingSecs !== null ? ` · ${formatDuration(ebRemainingSecs)}` : ""}
          </span>
        </button>
      </div>
    );
  }

  if (session?.status === "SCORING" || session?.status === "ENDING" || isScoring) {
    const outboxBadge = (pendingEventsCount > 0 || unreconciledEventsCount > 0) && (
      <span
        className="h-7 px-2 rounded-md text-[11px] border border-amber-300 bg-amber-50 text-amber-800 inline-flex items-center gap-1 font-medium"
        title="Some local events were not reconciled with the backend before tracking froze."
      >
        <span>{pendingEventsCount + unreconciledEventsCount} unreconciled</span>
      </span>
    );
    if (session?.scoring_status === "FAILED" && !isScoring && onRetryScoring) {
      return (
        <div className="inline-flex items-center gap-1.5">
          {outboxBadge}
          <button
            type="button"
            onClick={onRetryScoring}
            className="h-7 px-2.5 rounded-md text-xs border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer"
            title={session.scoring_error || "AI Judge temporarily unavailable. Click to retry scoring."}
          >
            <RotateCcw className="h-3 w-3" />
            <span>Scoring Failed · Retry</span>
          </button>
        </div>
      );
    }
    return (
      <div className="inline-flex items-center gap-1.5">
        {outboxBadge}
        <div className="h-7 px-2.5 rounded-md text-xs border border-[#C8D8F8] bg-[#EEF3FC] text-[#3B6FD4] inline-flex items-center gap-1.5 font-medium">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Generating Score…</span>
        </div>
      </div>
    );
  }

  if ((session && session.status === "COMPLETED") || (!session && report)) {
    const attemptNum = report?.attempt_number || session?.attempt_number || 1;
    const totalAttempts = Math.max(projectReportsCount, report ? 1 : 0);
    return (
      <div className="inline-flex items-center gap-1.5">
        {(pendingEventsCount > 0 || unreconciledEventsCount > 0) && (
          <span
            className="h-7 px-2 rounded-md text-[11px] border border-amber-300 bg-amber-50 text-amber-800 inline-flex items-center gap-1 font-medium"
            title="Some local events were recorded offline or after tracking froze and remain flagged locally."
          >
            <span>{pendingEventsCount + unreconciledEventsCount} unreconciled</span>
          </span>
        )}
        <button
          type="button"
          onClick={onOpenReport}
          className="h-7 px-2.5 rounded-md text-xs border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer"
          title="View project evaluation score and historical attempts"
        >
          <Award className="h-3.5 w-3.5" />
          <span>
            {report
              ? `Score ${Math.round(report.overall_score)}/100 · Attempt #${attemptNum}${
                  totalAttempts > 1 ? ` (${totalAttempts})` : ""
                }`
              : "View Eval Report"}
          </span>
        </button>

        <button
          type="button"
          onClick={onStartEvaluation}
          disabled={isStarting}
          className="h-7 px-2.5 rounded-md text-xs border border-[#C8D8F8] bg-[#EEF3FC] hover:bg-[#DFEAFA] text-[#2E5BC0] inline-flex items-center gap-1 font-medium transition-colors cursor-pointer disabled:opacity-60"
          title="Start a new evaluation attempt on this project"
        >
          {isStarting ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <RotateCcw className="h-3 w-3" />
          )}
          <span className="hidden sm:inline">{isStarting ? "Starting…" : "Re-evaluate"}</span>
        </button>
      </div>
    );
  }

  return null;
}

export function VibeEndConfirmDialog({
  open,
  isEnding,
  onContinue,
  onConfirmEnd,
}: {
  open: boolean;
  isEnding: boolean;
  onContinue: () => void;
  onConfirmEnd: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="studio-theme w-full max-w-md bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold text-slate-900">End Vibe Coding Evaluation?</h2>
          </div>
          <button
            type="button"
            onClick={onContinue}
            disabled={isEnding}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-3 text-xs text-slate-600 leading-relaxed">
          <p>
            Ending the evaluation will freeze development tracking, save your final project
            snapshot, and immediately evaluate your work using the Fixed AI Judge.
          </p>
          <p>
            Once your 100-mark evaluation report is ready, you can optionally take an 8-minute
            Explain-Back verification without altering your primary score.
          </p>
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50/50 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isEnding}
            onClick={onContinue}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer disabled:opacity-50"
          >
            Continue Evaluation
          </button>
          <button
            type="button"
            disabled={isEnding}
            onClick={onConfirmEnd}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isEnding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{isEnding ? "Generating Score…" : "End Evaluation"}</span>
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
  onSubmitExplainBack,
}: {
  open: boolean;
  onClose: () => void;
  session: VibeSession;
  explainBackBundle: VibeExplainBackBundle | null;
  onSubmitExplainBack: (payload: {
    answers: Array<{ id: string; prompt: string; answer: string }>;
    autoSubmitted: boolean;
  }) => Promise<void>;
}) {
  const [answersMap, setAnswersMap] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [remainingSecs, setRemainingSecs] = useState<number | null>(null);
  const autoSubmittedRef = useRef<boolean>(false);
  const answersMapRef = useRef<Record<string, string>>({});
  answersMapRef.current = answersMap;

  useEffect(() => {
    autoSubmittedRef.current = false;
  }, [session.id]);

  useEffect(() => {
    const isEbActive = session.phase === "explain_back" || session.status === "EXPLAIN_BACK";
    if (!isEbActive || !session.explain_back_deadline_at) {
      setRemainingSecs(null);
      return;
    }
    const deadlineMs = new Date(session.explain_back_deadline_at).getTime();

    const tick = () => {
      const diff = Math.max(0, Math.floor((deadlineMs - Date.now()) / 1000));
      setRemainingSecs(diff);

      if (diff === 0 && !autoSubmittedRef.current && explainBackBundle) {
        autoSubmittedRef.current = true;
        const questions = explainBackBundle.questions || [];
        const answers = questions.map((q) => ({
          id: q.id,
          prompt: q.prompt,
          answer: (answersMapRef.current[q.id] || "").trim(),
        }));
        setBusy(true);
        toast.info("Explain-Back timer expired. Submitting your assessment automatically...");
        onSubmitExplainBack({ answers, autoSubmitted: true }).finally(() => setBusy(false));
      }
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [session.status, session.phase, session.explain_back_deadline_at, explainBackBundle, onSubmitExplainBack]);

  if (!open) return null;

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="studio-theme w-full max-w-2xl bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Optional Explain-Back Assessment (AI Disabled)
              </h2>
              <p className="text-xs text-slate-500">
                Recorded separately against this project attempt · your primary 100-mark score remains unchanged.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {remainingSecs !== null && (
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-mono font-semibold border ${
                  remainingSecs <= 60
                    ? "bg-rose-50 text-rose-700 border-rose-200"
                    : "bg-amber-50 text-amber-800 border-amber-200"
                }`}
              >
                {formatTimer(remainingSecs)}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          {explainBackBundle?.modification_task && (
            <div className="rounded-xl border border-[#C8D8F8] bg-[#EEF3FC] p-3.5 space-y-1.5 text-xs">
              <div className="font-semibold text-[#2E5BC0] flex items-center justify-between gap-2">
                <span>{explainBackBundle.modification_task.title}</span>
                <span className="font-mono text-[10.5px] shrink-0">
                  Target: {explainBackBundle.modification_task.target_file}
                </span>
              </div>
              <p className="text-slate-800 leading-relaxed">
                {explainBackBundle.modification_task.instructions}
              </p>
              <p className="text-[11px] text-slate-600">
                Tip: Click <strong>Minimize to Edit Code</strong> to update{" "}
                <code>{explainBackBundle.modification_task.target_file}</code> and click <strong>Run</strong>,
                then reopen Explain-Back from the header to submit.
              </p>
            </div>
          )}

          {(explainBackBundle?.questions || []).map((q, idx) => (
            <div key={q.id} className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-900 block">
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
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50/50 flex items-center justify-between">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
          >
            Minimize to Edit Code
          </button>

          <button
            type="button"
            disabled={busy || !explainBackBundle}
            onClick={async () => {
              if (!explainBackBundle) return;
              const questions = explainBackBundle.questions || [];
              const answers = questions.map((q) => ({
                id: q.id,
                prompt: q.prompt,
                answer: (answersMap[q.id] || "").trim(),
              }));
              if (answers.some((a) => a.answer.length < 10)) {
                toast.error("Please provide clear explanations for all 3 questions before submitting.");
                return;
              }
              autoSubmittedRef.current = true;
              setBusy(true);
              try {
                await onSubmitExplainBack({ answers, autoSubmitted: false });
              } catch {
                autoSubmittedRef.current = false;
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{busy ? "Saving…" : "Submit Optional Explain-Back"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function VibeReportModal({
  open,
  onClose,
  report,
  session = null,
  projectReports = [],
  onSelectReport,
  onStartOptionalExplainBack,
  isStartingExplainBack = false,
}: {
  open: boolean;
  onClose: () => void;
  report: VibeEvaluationReport | null;
  session?: VibeSession | null;
  projectReports?: VibeEvaluationReport[];
  onSelectReport?: (selected: VibeEvaluationReport) => void;
  onStartOptionalExplainBack?: () => void;
  isStartingExplainBack?: boolean;
}) {
  if (!open || !report) return null;

  const riskBadgeClass =
    report.blind_ai_use_risk === "Low"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : report.blind_ai_use_risk === "High"
      ? "bg-rose-50 text-rose-700 border-rose-200"
      : report.blind_ai_use_risk === "Not Assessed"
      ? "bg-slate-100 text-slate-700 border-slate-300"
      : "bg-[#EEF3FC] text-[#3B6FD4] border-[#C8D8F8]";

  const isFallbackReport =
    report.scoring_method === "deterministic_fallback" ||
    report.judge_model === "deterministic-rubric-v1";
  const matchesCurrentSession = Boolean(
    session && (!report.session_id || report.session_id === session.id),
  );
  const completedExplainBack = matchesCurrentSession ? session?.explain_back : null;
  const explainBackStatusLabel = completedExplainBack
    ? completedExplainBack.auto_submitted
      ? "Completed (Auto-Submitted · Separate)"
      : "Completed (Optional · Separate)"
    : report.explain_back_status || "Not Assessed";
  const canStartOptionalExplainBack = Boolean(
    onStartOptionalExplainBack &&
      matchesCurrentSession &&
      session?.status === "COMPLETED" &&
      !completedExplainBack,
  );

  const effBadgeClass =
    report.cost_efficiency === "Efficient"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : report.cost_efficiency === "Wasteful"
      ? "bg-rose-50 text-rose-700 border-rose-200"
      : "bg-sky-50 text-sky-700 border-sky-200";

  const feedback = report.feedback_details || {};

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="studio-theme w-full max-w-3xl bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/60">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Project Vibe Coding Evaluation Report
              </h2>
              <p className="text-xs text-slate-500">
                {report.project_name || report.project_key
                  ? `${report.project_name || report.project_key} · `
                  : ""}
                Attempt #{report.attempt_number || 1} ·{" "}
                {isFallbackReport
                  ? `Deterministic Rubric Fallback (${report.judge_model})`
                  : `Fixed Blinded AI Judge (${report.judge_model})`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Historical Attempt Switcher */}
          {projectReports.length > 1 && onSelectReport && (
            <div className="p-3 rounded-xl border border-[#C8D8F8] bg-[#EEF3FC]/60 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2E5BC0] mr-1">
                <History className="w-3.5 h-3.5" />
                Project Attempts ({projectReports.length}):
              </span>
              {projectReports.map((item) => {
                const isSelected = item.id === report.id;
                const labelDate = item.created_at
                  ? new Date(item.created_at).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })
                  : "";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectReport(item)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[#5E7DD5] border-[#5E7DD5] text-white"
                        : "bg-white border-slate-200 text-slate-700 hover:border-[#5E7DD5] hover:text-[#3B6FD4]"
                    }`}
                  >
                    Attempt #{item.attempt_number || 1} · {Math.round(item.overall_score)}/100
                    {labelDate ? ` (${labelDate})` : ""}
                  </button>
                );
              })}
            </div>
          )}

          {/* Top summary metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                Overall Score
              </div>
              <div className="text-3xl font-bold text-slate-900 mt-1">
                {report.overall_score}
                <span className="text-sm font-normal text-slate-500"> / 100</span>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                Blind AI Use Risk
              </div>
              <div className="mt-2">
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${riskBadgeClass}`}>
                  {report.blind_ai_use_risk}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 mt-2 leading-snug">
                {report.blind_ai_use_reason}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                AI Cost Efficiency
              </div>
              <div className="mt-2">
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${effBadgeClass}`}>
                  {report.cost_efficiency}
                </span>
              </div>
              {report.cost_efficiency_details && (
                <p className="text-[11px] text-slate-600 mt-2 font-mono">
                  {report.cost_efficiency_details.total_tokens.toLocaleString()} /{" "}
                  {report.cost_efficiency_details.token_budget.toLocaleString()} tok (
                  {report.cost_efficiency_details.budget_utilization_pct}%)
                </p>
              )}
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                Explain-Back (Optional)
              </div>
              <div className="mt-2">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border border-[#C8D8F8] bg-[#EEF3FC] text-[#2E5BC0]">
                  <ShieldCheck className="w-3 h-3" />
                  {explainBackStatusLabel}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 mt-2 leading-snug">
                {completedExplainBack
                  ? "Recorded separately without modifying the 100-mark score."
                  : "Optional verification; does not affect the 100-mark rubric score."}
              </p>
              {canStartOptionalExplainBack && (
                <button
                  type="button"
                  disabled={isStartingExplainBack}
                  onClick={onStartOptionalExplainBack}
                  className="mt-2 w-full px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-[#5E7DD5] text-[#3B6FD4] bg-white hover:bg-[#EEF3FC] transition-colors cursor-pointer disabled:opacity-60"
                >
                  {isStartingExplainBack ? "Preparing…" : "Take Optional Explain-Back (8 min)"}
                </button>
              )}
            </div>
          </div>

          {isFallbackReport && (
            <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <div>
                <span className="font-semibold">Scoring Method Notice: </span>
                Scored using the deterministic rubric fallback because the Fixed AI Judge was unavailable
                {report.judge_failure_reason ? ` (${report.judge_failure_reason})` : ""}.
              </div>
            </div>
          )}

          {/* 8 Criteria Breakdown */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Criterion-Wise Breakdown & Supporting Evidence
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {Object.entries(report.criteria_scores || {}).map(([key, c]) => {
                const ratio = c.max_score > 0 ? (c.score / c.max_score) * 100 : 0;
                return (
                  <div key={key} className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="text-slate-900">{c.label}</span>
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
                    <p className="text-[11px] text-slate-600">{c.rationale}</p>
                    <ul className="space-y-0.5 text-[10.5px] text-slate-700 list-disc pl-4">
                      {(c.evidence || []).map((ev, idx) => (
                        <li key={idx}>{ev}</li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Strengths & Areas for Improvement */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/50 space-y-2">
              <h4 className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Strengths</span>
              </h4>
              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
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
              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                {(report.areas_for_improvement || []).map((a, idx) => (
                  <li key={idx}>{a}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Engineering Decisions, Debugging Observations & Recommendations */}
          {(feedback.important_engineering_decisions?.length ||
            feedback.debugging_observations?.length ||
            feedback.recommendations?.length) && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-[#5E7DD5]" />
                  <span>Engineering Decisions</span>
                </h4>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-700">
                  {(feedback.important_engineering_decisions || ["No explicit decisions recorded."]).map(
                    (item, idx) => (
                      <li key={idx}>{item}</li>
                    ),
                  )}
                </ul>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Bug className="w-3.5 h-3.5 text-[#5E7DD5]" />
                  <span>Debugging Observations</span>
                </h4>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-700">
                  {(feedback.debugging_observations || ["No debugging observations recorded."]).map(
                    (item, idx) => (
                      <li key={idx}>{item}</li>
                    ),
                  )}
                </ul>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Lightbulb className="w-3.5 h-3.5 text-[#5E7DD5]" />
                  <span>Recommendations</span>
                </h4>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-700">
                  {(feedback.recommendations || ["Keep validating edge cases and security boundaries."]).map(
                    (item, idx) => (
                      <li key={idx}>{item}</li>
                    ),
                  )}
                </ul>
              </div>
            </div>
          )}

          {report.blinded_packet_hash && (
            <div className="text-[10.5px] font-mono text-slate-500 border-t border-slate-200 pt-3 flex items-center justify-between flex-wrap gap-2">
              <span>Blinded Evidence SHA-256: {report.blinded_packet_hash.slice(0, 24)}...</span>
              <span>Candidate & Model Identity Redacted Before Judging</span>
            </div>
          )}
        </div>

        <div className="px-6 py-3 border-t border-slate-200 bg-slate-50/50 flex justify-end">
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

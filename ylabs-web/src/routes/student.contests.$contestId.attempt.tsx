import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Loader2,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import ProctoringGate, {
  type ProctoringData,
} from "@/components/evaluation/ProctoringGate";
import {
  VitarkaCodeEditor,
  type EditorDisplayMode,
} from "@/components/discussion/VitarkaCodeEditor";
import codeExecutorService, {
  type ExecutionResult,
} from "@/services/codeExecutorService";
import {
  contestService,
  extractContestApiError,
  type StartContestQuestion,
} from "@/services/contestService";

export const Route = createFileRoute("/student/contests/$contestId/attempt")({
  component: ContestAttemptPage,
});

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(
      2,
      "0",
    )}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function ContestAttemptPage() {
  const { contestId } = Route.useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [contestTitle, setContestTitle] = useState("Contest Attempt");
  const [questions, setQuestions] = useState<StartContestQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [remainingSeconds, setRemainingSeconds] = useState<number>(3600);

  const [enableProctoring, setEnableProctoring] = useState(false);
  const [gatePassed, setGatePassed] = useState(false);
  const [tabSwitchThreshold, setTabSwitchThreshold] = useState(3);
  const [violationThreshold, setViolationThreshold] = useState(5);
  const [violationCount, setViolationCount] = useState(0);
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const proctoringDataRef = useRef<ProctoringData | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorDisplayMode>("normal");
  const [runningTests, setRunningTests] = useState(false);
  const [testResultsMap, setTestResultsMap] = useState<
    Record<string, ExecutionResult>
  >({});

  const timeSpentRef = useRef<Record<string, number>>({});
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const submittedRef = useRef(false);

  // Stop streams on unmount
  useEffect(() => {
    return () => {
      const pd = proctoringDataRef.current;
      pd?.cameraStream?.getTracks().forEach((t) => t.stop());
      pd?.screenStream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    contestService
      .startContest(contestId)
      .then((data) => {
        if (!active) return;
        const order: Record<string, number> = {
          mcq_single: 1,
          mcq_multiple: 1,
          coding: 2,
          descriptive: 3,
        };
        const sorted = [...(data.questions || [])].sort(
          (a, b) => (order[a.type] || 99) - (order[b.type] || 99),
        );
        setQuestions(sorted);
        setContestTitle(data.contest_title || "Contest Attempt");
        setAnswers(data.answers || {});
        setRemainingSeconds(
          data.remaining_seconds ?? (data.duration || 60) * 60,
        );
        setEnableProctoring(Boolean(data.enable_proctoring));
        setTabSwitchThreshold(data.tab_switch_threshold ?? 3);
        setViolationThreshold(data.violation_threshold ?? 5);
        setViolationCount(data.violation_count ?? 0);
        setTabSwitchCount(data.tab_switch_count ?? 0);
        if (!data.enable_proctoring) {
          setGatePassed(true);
        }
      })
      .catch((err) => {
        toast.error(extractContestApiError(err, "Unable to enter contest"));
        navigate({
          to: "/student/contests/$contestId",
          params: { contestId },
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [contestId, navigate]);

  const handleFinalSubmit = useCallback(
    async (autoReason?: string) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);
      setConfirmOpen(false);
      try {
        await contestService.submitContest(
          contestId,
          answersRef.current,
          timeSpentRef.current,
        );
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
        toast.success(
          autoReason
            ? `Contest auto-submitted: ${autoReason}`
            : "Contest submitted successfully!",
        );
        navigate({
          to: "/student/contests/$contestId/analytics",
          params: { contestId },
        });
      } catch (err: any) {
        submittedRef.current = false;
        toast.error(extractContestApiError(err, "Failed to submit contest"));
      } finally {
        setSubmitting(false);
      }
    },
    [contestId, navigate],
  );

  // Countdown + per-question time tracking
  useEffect(() => {
    if (loading || !gatePassed || questions.length === 0) return;
    const interval = setInterval(() => {
      const q = questions[currentIndex];
      if (q) {
        timeSpentRef.current[q.id] = (timeSpentRef.current[q.id] || 0) + 1;
      }
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleFinalSubmit("Time expired");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [loading, gatePassed, questions, currentIndex, handleFinalSubmit]);

  // Periodic auto-save every 20 seconds
  useEffect(() => {
    if (loading || !gatePassed || questions.length === 0) return;
    const timer = setInterval(() => {
      contestService
        .saveContestProgress(contestId, answersRef.current)
        .catch(() => {});
    }, 20000);
    return () => clearInterval(timer);
  }, [contestId, loading, gatePassed, questions.length]);

  // Proctoring event listeners when active
  useEffect(() => {
    if (!enableProctoring || !gatePassed || submittedRef.current) return;
    const currentQ = questions[currentIndex];

    const recordViolation = async (activityType: string) => {
      try {
        const res = await contestService.logContestActivity(
          contestId,
          activityType,
          { question_id: currentQ?.id },
        );
        const vCount = res?.violation_count ?? violationCount + 1;
        const tCount =
          res?.tab_switch_count ??
          (activityType === "tab_switched" ? tabSwitchCount + 1 : tabSwitchCount);
        setViolationCount(vCount);
        setTabSwitchCount(tCount);

        if (tCount >= tabSwitchThreshold) {
          handleFinalSubmit("Tab switch limit exceeded");
        } else if (vCount >= violationThreshold) {
          handleFinalSubmit("Proctoring violation limit exceeded");
        } else {
          toast.warning(
            `Proctoring warning: ${activityType.replace(/_/g, " ")} (${vCount}/${violationThreshold})`,
          );
        }
      } catch {}
    };

    const onVisibilityChange = () => {
      if (document.hidden) recordViolation("tab_switched");
    };
    const onBlur = () => {
      recordViolation("window_blur");
    };
    const onCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      recordViolation("copy_detected");
    };
    const onPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      recordViolation("paste_detected");
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onBlur);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, [
    enableProctoring,
    gatePassed,
    contestId,
    questions,
    currentIndex,
    tabSwitchThreshold,
    violationThreshold,
    violationCount,
    tabSwitchCount,
    handleFinalSubmit,
  ]);

  const currentQuestion = questions[currentIndex];

  const isQuestionAnswered = (qId: string) => {
    const val = answers[qId];
    if (val === undefined || val === null || val === "") return false;
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === "object") return Boolean(val.code && val.code.trim());
    return true;
  };

  const answeredCount = useMemo(
    () => questions.filter((q) => isQuestionAnswered(q.id)).length,
    [questions, answers],
  );

  const setAnswer = (qId: string, val: any) => {
    setAnswers((prev) => ({ ...prev, [qId]: val }));
  };

  const toggleMark = (qId: string) => {
    setMarked((prev) => {
      const next = new Set(prev);
      if (next.has(qId)) next.delete(qId);
      else next.add(qId);
      return next;
    });
  };

  const handleRunTestCases = async () => {
    if (!currentQuestion) return;
    const val = answers[currentQuestion.id] || {};
    const code = typeof val === "object" ? val.code || "" : String(val || "");
    const language = typeof val === "object" ? val.language || "python" : "python";
    if (!code.trim()) {
      toast.error("Write some code before running tests.");
      return;
    }

    setRunningTests(true);
    try {
      const res = await codeExecutorService.executeCode({
        code,
        language,
        test_cases: currentQuestion.test_cases || [],
        test_cases_custom: [],
      });
      setTestResultsMap((prev) => ({ ...prev, [currentQuestion.id]: res }));
      setAnswer(currentQuestion.id, {
        code,
        language,
        passed_count: res.test_cases_passed ?? res.test_results?.passed ?? 0,
        total_count:
          res.total_test_cases ??
          res.test_results?.total ??
          (currentQuestion.test_cases?.length || 0),
      });
      if (res.status === "completed") {
        toast.success(
          `Executed: ${res.test_cases_passed ?? 0}/${res.total_test_cases ?? 0} test cases passed`,
        );
      } else {
        toast.error(res.error_message || res.reason || "Execution error");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to execute code");
    } finally {
      setRunningTests(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-[#f7931e]" />
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background gap-3 p-6">
        <AlertTriangle className="h-10 w-10 text-[#f7931e]" />
        <h2 className="text-lg font-semibold">No questions configured</h2>
        <p className="text-xs text-muted-foreground">
          This contest does not have questions assigned yet.
        </p>
        <button
          type="button"
          onClick={() =>
            navigate({ to: "/student/contests/$contestId", params: { contestId } })
          }
          className="px-4 py-2 rounded-md border border-border text-xs font-medium hover:bg-muted/40"
        >
          Back to Contest
        </button>
      </div>
    );
  }

  if (enableProctoring && !gatePassed) {
    return (
      <ProctoringGate
        onReady={(data) => {
          proctoringDataRef.current = data;
          setGatePassed(true);
          contestService
            .logContestActivity(
              contestId,
              "passport_photo_captured",
              {},
              data.photoBlob,
              data.screenshotBlob,
            )
            .catch(() => {});
        }}
        onCancel={() =>
          navigate({ to: "/student/contests/$contestId", params: { contestId } })
        }
      />
    );
  }

  const codingVal =
    currentQuestion?.type === "coding"
      ? typeof answers[currentQuestion.id] === "object"
        ? answers[currentQuestion.id]
        : { code: "", language: "python" }
      : null;

  const execRes = currentQuestion ? testResultsMap[currentQuestion.id] : undefined;

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      {/* Confirm Submit Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold">Submit Contest?</h3>
            <p className="text-xs text-muted-foreground">
              You have answered{" "}
              <strong className="text-foreground">
                {answeredCount} of {questions.length}
              </strong>{" "}
              questions. Once submitted, you cannot edit your answers.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="px-3.5 py-1.5 rounded-md border border-border text-xs font-medium"
              >
                Continue Attempt
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFinalSubmit()}
                className="px-4 py-1.5 rounded-md bg-[#f7931e] text-white text-xs font-semibold hover:bg-[#e07d0d] disabled:opacity-60"
              >
                {submitting ? "Submitting..." : "Confirm Submit"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Workspace Header */}
      <header className="sticky top-0 z-30 h-14 border-b border-border bg-card px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-semibold text-sm truncate">{contestTitle}</span>
          <span className="hidden sm:inline-flex text-xs text-muted-foreground">
            Question {currentIndex + 1} / {questions.length}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {enableProctoring && (
            <span className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[11px]">
              {violationCount > 0 ? (
                <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              )}
              Proctoring ({violationCount}/{violationThreshold})
            </span>
          )}

          <div
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-mono font-semibold ${
              remainingSeconds <= 300
                ? "border-rose-500/40 bg-rose-500/10 text-rose-600"
                : "border-border bg-muted/40 text-foreground"
            }`}
          >
            <Clock className="h-3.5 w-3.5 text-[#f7931e]" />
            {formatTimer(remainingSeconds)}
          </div>

          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#f7931e] hover:bg-[#e07d0d] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors"
          >
            <Send className="h-3.5 w-3.5" />
            Submit
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 mx-auto w-full max-w-[1400px] p-4 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_270px] gap-4 items-start">
        {/* Active Question Card */}
        <div className="rounded-xl border border-border bg-card p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span className="uppercase font-semibold text-[#f7931e]">
                  {currentQuestion.type.replace("_", " ")}
                </span>
                <span>·</span>
                <span className="capitalize">{currentQuestion.difficulty}</span>
                {currentQuestion.topic && (
                  <>
                    <span>·</span>
                    <span>{currentQuestion.topic}</span>
                  </>
                )}
              </div>
              <h2 className="text-lg font-semibold text-foreground">
                {currentQuestion.title}
              </h2>
            </div>

            <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-medium">
              {currentQuestion.marks} marks
            </span>
          </div>

          {currentQuestion.content && (
            <div className="text-sm text-foreground/90 whitespace-pre-wrap leading-relaxed">
              {currentQuestion.content}
            </div>
          )}

          {/* Question Input by Type */}
          {(currentQuestion.type === "mcq_single" ||
            currentQuestion.type === "mcq_multiple") && (
            <div className="space-y-2.5">
              {(currentQuestion.mcq_options || []).map((opt, idx) => {
                const isMulti = currentQuestion.type === "mcq_multiple";
                const currentVal = answers[currentQuestion.id];
                const selectedArray: string[] = Array.isArray(currentVal)
                  ? currentVal.map(String)
                  : [];
                const isSelected = isMulti
                  ? selectedArray.includes(opt.text)
                  : String(currentVal ?? "") === opt.text;

                return (
                  <label
                    key={idx}
                    className={`flex items-start gap-3 rounded-lg border p-3.5 text-sm cursor-pointer transition-colors ${
                      isSelected
                        ? "border-[#f7931e] bg-[#f7931e]/10"
                        : "border-border hover:bg-muted/30"
                    }`}
                  >
                    <input
                      type={isMulti ? "checkbox" : "radio"}
                      name={`q-${currentQuestion.id}`}
                      checked={isSelected}
                      onChange={() => {
                        if (isMulti) {
                          const next = isSelected
                            ? selectedArray.filter((x) => x !== opt.text)
                            : [...selectedArray, opt.text];
                          setAnswer(currentQuestion.id, next);
                        } else {
                          setAnswer(currentQuestion.id, opt.text);
                        }
                      }}
                      className="mt-1 accent-[#f7931e]"
                    />
                    <span className="flex-1">{opt.text}</span>
                  </label>
                );
              })}
            </div>
          )}

          {currentQuestion.type === "descriptive" && (
            <textarea
              rows={9}
              value={String(answers[currentQuestion.id] ?? "")}
              onChange={(e) => setAnswer(currentQuestion.id, e.target.value)}
              placeholder="Write your detailed answer here..."
              className="w-full rounded-lg border border-border bg-background p-4 text-sm focus:outline-none focus:ring-1 focus:ring-[#f7931e]"
            />
          )}

          {currentQuestion.type === "coding" && codingVal && (
            <div className="space-y-4">
              {currentQuestion.test_cases && currentQuestion.test_cases.length > 0 && (
                <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-foreground">
                    Sample Test Cases ({currentQuestion.test_cases.length})
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {currentQuestion.test_cases.map((tc, i) => (
                      <div
                        key={i}
                        className="rounded border border-border/60 bg-card p-2.5 text-[11px] font-mono space-y-1"
                      >
                        {tc.input && (
                          <div>
                            <span className="text-muted-foreground">Input: </span>
                            {tc.input}
                          </div>
                        )}
                        {tc.expected_output && (
                          <div>
                            <span className="text-muted-foreground">Expected: </span>
                            {tc.expected_output}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-border overflow-hidden">
                <VitarkaCodeEditor
                  code={codingVal.code || ""}
                  onChange={(code) =>
                    setAnswer(currentQuestion.id, { ...codingVal, code })
                  }
                  language={codingVal.language || "python"}
                  onLanguageChange={(language) =>
                    setAnswer(currentQuestion.id, { ...codingVal, language })
                  }
                  displayMode={editorMode}
                  onDisplayModeChange={setEditorMode}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={runningTests}
                  onClick={handleRunTestCases}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
                >
                  {runningTests ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  Run & Check Test Cases
                </button>
                {execRes && (
                  <span className="text-xs font-medium">
                    Passed {execRes.test_cases_passed ?? 0}/
                    {execRes.total_test_cases ?? 0} test cases
                  </span>
                )}
              </div>

              {execRes?.test_results?.results &&
                execRes.test_results.results.length > 0 && (
                  <div className="space-y-1.5">
                    {execRes.test_results.results.map((r, idx) => (
                      <div
                        key={idx}
                        className={`rounded-md border px-3 py-2 text-xs flex items-center justify-between ${
                          r.passed
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          {r.passed ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          Test Case {idx + 1}
                        </span>
                        <span className="font-mono text-[11px]">
                          {r.passed
                            ? "Passed"
                            : r.error_message || r.error || `Got: ${r.actual_output}`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}

          {/* Footer Navigation */}
          <div className="pt-4 border-t border-border/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleMark(currentQuestion.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                  marked.has(currentQuestion.id)
                    ? "border-[#f7931e] bg-[#f7931e]/10 text-[#f7931e]"
                    : "border-border hover:bg-muted/40"
                }`}
              >
                <Flag className="h-3.5 w-3.5" />
                {marked.has(currentQuestion.id) ? "Marked" : "Mark for Review"}
              </button>
              <button
                type="button"
                onClick={() =>
                  setAnswers((prev) => {
                    const next = { ...prev };
                    delete next[currentQuestion.id];
                    return next;
                  })
                }
                className="px-3 py-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground"
              >
                Clear
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted/40 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </button>
              {currentIndex < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-md bg-[#f7931e] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-[#e07d0d]"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md bg-[#f7931e] text-white px-3.5 py-1.5 text-xs font-semibold hover:bg-[#e07d0d]"
                >
                  Review & Submit
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Question Navigator Sidebar */}
        <aside className="rounded-xl border border-border bg-card p-4 space-y-4">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>Question Navigator</span>
            <span className="text-muted-foreground">
              {answeredCount}/{questions.length}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const isCurr = idx === currentIndex;
              const isAns = isQuestionAnswered(q.id);
              const isMark = marked.has(q.id);
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  className={`h-9 rounded-md border text-xs font-mono font-medium transition-colors ${
                    isCurr
                      ? "border-[#f7931e] bg-[#f7931e] text-white"
                      : isMark
                      ? "border-amber-400 bg-amber-500/10 text-amber-600"
                      : isAns
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600"
                      : "border-border text-muted-foreground hover:bg-muted/40"
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-border/60 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/40" /> Answered
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500/40" /> Marked
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}

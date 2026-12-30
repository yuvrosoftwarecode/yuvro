import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CameraOff,
  CheckCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Flag,
  Loader2,
  Play,
  Shield,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import ProctoringGate, {
  type ProctoringData,
} from "@/components/evaluation/ProctoringGate";
import { EvaluationSystemDesignSection } from "@/components/evaluation/EvaluationSystemDesignSection";
import { TicketIDE } from "@/routes/student.lab.$slug.ticket.$ticketId";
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
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function hasHtmlTags(text?: string): boolean {
  return Boolean(text && /<[a-z][\s\S]*>/i.test(text));
}

function ContestAttemptPage() {
  const { contestId } = Route.useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [contestTitle, setContestTitle] = useState("Contest Attempt");
  const [questions, setQuestions] = useState<StartContestQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [explanations, setExplanations] = useState<Record<string, string>>({});
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [viewed, setViewed] = useState<Set<string>>(new Set());
  const [codingSubmitted, setCodingSubmitted] = useState<Set<string>>(new Set());
  const [labSubmitted, setLabSubmitted] = useState<Set<string>>(new Set());
  const [systemDesignSubmitted, setSystemDesignSubmitted] = useState<Set<string>>(new Set());
  const [remainingSeconds, setRemainingSeconds] = useState<number>(3600);

  // YCode layout states
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isDescriptionCollapsed, setIsDescriptionCollapsed] = useState(false);
  const [leftPanelWidth, setLeftPanelWidth] = useState(40);
  const [isDragging, setIsDragging] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement>(null);

  // Proctoring states
  const [enableProctoring, setEnableProctoring] = useState(false);
  const [gatePassed, setGatePassed] = useState(false);
  const [tabSwitchThreshold, setTabSwitchThreshold] = useState(3);
  const [violationThreshold, setViolationThreshold] = useState(5);
  const [violationCount, setViolationCount] = useState(0);
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [hasMediaAccess, setHasMediaAccess] = useState(true);
  const [videoTrackEnabled, setVideoTrackEnabled] = useState(false);
  const [audioTrackEnabled, setAudioTrackEnabled] = useState(false);
  const [showFullscreenDialog, setShowFullscreenDialog] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const proctoringDataRef = useRef<ProctoringData | null>(null);

  // Submit & editor states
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
  const explanationsRef = useRef(explanations);
  explanationsRef.current = explanations;
  const submittedRef = useRef(false);

  // Stop media streams on unmount
  useEffect(() => {
    return () => {
      const pd = proctoringDataRef.current;
      pd?.cameraStream?.getTracks().forEach((t) => t.stop());
      pd?.screenStream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Prevent browser back navigation during active test (matches ycode)
  useEffect(() => {
    window.history.pushState(null, "", window.location.href);
    const handlePopState = () => {
      window.history.pushState(null, "", window.location.href);
      toast.error("Navigation Blocked", {
        description: "You cannot go back during an active test.",
      });
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Load contest attempt data
  useEffect(() => {
    let active = true;
    setLoading(true);
    contestService
      .startContest(contestId)
      .then((data) => {
        if (!active) return;
        const order: Record<string, number> = {
          lab: 0,
          mcq_single: 1,
          mcq_multiple: 1,
          coding: 2,
          descriptive: 3,
          knowledge: 3,
          system_design: 4,
        };
        const sorted = [...(data.questions || [])].sort(
          (a, b) => (order[a.type] || 99) - (order[b.type] || 99),
        );
        setQuestions(sorted);
        if (sorted[0] && (sorted[0].type === "lab" || sorted[0].type === "system_design")) {
          setIsSidebarCollapsed(true);
        }
        setContestTitle(data.contest_title || "Contest Attempt");
        const initialAnswers = data.answers || {};
        setAnswers(initialAnswers);
        setExplanations(data.explanations || {});
        const preSubmittedCoding = new Set<string>();
        const preSubmittedLabs = new Set<string>();
        const preSubmittedSd = new Set<string>();
        sorted.forEach((q) => {
          const val = initialAnswers[q.id];
          if (
            q.type === "coding" &&
            val &&
            typeof val === "object" &&
            (val.passed_count !== undefined || (val.code && val.code.trim()))
          ) {
            preSubmittedCoding.add(q.id);
          }
          if (
            q.type === "lab" &&
            val &&
            typeof val === "object" &&
            (val.status === "done" || val.score_percent !== undefined)
          ) {
            preSubmittedLabs.add(q.id);
          }
          if (
            q.type === "system_design" &&
            val &&
            typeof val === "object" &&
            val.status === "submitted"
          ) {
            preSubmittedSd.add(q.id);
          }
        });
        setCodingSubmitted(preSubmittedCoding);
        setLabSubmitted(preSubmittedLabs);
        setSystemDesignSubmitted(preSubmittedSd);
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

  const currentQuestion = questions[currentIndex];

  // Mark current question as viewed
  useEffect(() => {
    if (!currentQuestion?.id) return;
    setViewed((prev) => {
      if (prev.has(currentQuestion.id)) return prev;
      const next = new Set(prev);
      next.add(currentQuestion.id);
      return next;
    });
  }, [currentQuestion?.id]);

  // Bind camera stream to floating preview
  useEffect(() => {
    if (cameraStream && videoRef.current) {
      if (videoRef.current.srcObject !== cameraStream) {
        videoRef.current.srcObject = cameraStream;
        videoRef.current.play().catch(() => {});
      }
      setVideoTrackEnabled(
        cameraStream.getVideoTracks().some((t) => t.readyState === "live" && t.enabled),
      );
      setAudioTrackEnabled(
        cameraStream.getAudioTracks().some((t) => t.readyState === "live" && t.enabled),
      );
      setHasMediaAccess(true);
    }
  }, [cameraStream, gatePassed]);

  // Split pane resize handler for Coding Challenges (matches ycode)
  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: MouseEvent) => {
      if (!splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      const next = ((e.clientX - rect.left) / rect.width) * 100;
      if (next >= 20 && next <= 80) {
        setLeftPanelWidth(next);
      }
    };
    const onUp = () => setIsDragging(false);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [isDragging]);

  const handleFinalSubmit = useCallback(
    async (autoReason?: string) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);
      setConfirmOpen(false);
      try {
        const pd = proctoringDataRef.current;
        pd?.cameraStream?.getTracks().forEach((t) => t.stop());
        pd?.screenStream?.getTracks().forEach((t) => t.stop());
        setVideoTrackEnabled(false);
        setAudioTrackEnabled(false);

        await contestService.submitContest(
          contestId,
          answersRef.current,
          timeSpentRef.current,
          explanationsRef.current,
        );
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
        toast.success(
          autoReason
            ? `Contest auto-submitted: ${autoReason}`
            : "Assessment submitted successfully!",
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

  // Auto-save progress every 20 seconds
  useEffect(() => {
    if (loading || !gatePassed || questions.length === 0) return;
    const timer = setInterval(() => {
      contestService
        .saveContestProgress(contestId, answersRef.current, explanationsRef.current)
        .catch(() => {});
    }, 20000);
    return () => clearInterval(timer);
  }, [contestId, loading, gatePassed, questions.length]);

  // Proctoring event listeners when active
  useEffect(() => {
    if (!enableProctoring || !gatePassed || submittedRef.current) return;
    const activeQ = questions[currentIndex];

    const recordViolation = async (activityType: string) => {
      try {
        const res = await contestService.logContestActivity(
          contestId,
          activityType,
          { question_id: activeQ?.id },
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
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && !submittedRef.current) {
        setShowFullscreenDialog(true);
        recordViolation("fullscreen_exit");
      }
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
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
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

  // Listen for Vitarka IDE lab submission / save events (matches Evaluation WorkspaceApp)
  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      if (e.data?.type === "LAB_SAVED" && e.data?.labId) {
        toast.success("Lab workspace saved");
        return;
      }
      if (e.data?.type === "LAB_SUBMITTED" && e.data?.labId) {
        const labId = String(e.data.labId);
        const secSolved = Number(e.data.seconds_solved || timeSpentRef.current[labId] || 0);
        const minSolved = Number(
          e.data.minutes_solved || (secSolved > 0 ? Math.max(1, Math.round(secSolved / 60)) : 1),
        );
        const scoreVal = typeof e.data.score === "number" ? e.data.score : Number(e.data.score || 0);
        const startedAt = e.data.started_at || new Date(Date.now() - secSolved * 1000).toISOString();
        const submittedAt = e.data.submitted_at || new Date().toISOString();

        try {
          await contestService.submitContestLab(contestId, labId, {
            status: "done",
            score: scoreVal,
            seconds_solved: secSolved,
            minutes_solved: minSolved,
            started_at: startedAt,
            submitted_at: submittedAt,
          });
          toast.success(`Lab submitted! Score: ${Math.round(scoreVal)}%`);
        } catch (err) {
          toast.error(extractContestApiError(err, "Failed to record lab submission"));
        }

        setLabSubmitted((prev) => {
          const next = new Set(prev);
          next.add(labId);
          return next;
        });
        setAnswers((prev) => ({
          ...prev,
          [labId]: {
            question_type: "lab",
            status: "done",
            score_percent: scoreVal,
            seconds_solved: secSolved,
            minutes_solved: minSolved,
            started_at: startedAt,
            submitted_at: submittedAt,
          },
        }));

        if (currentIndex < questions.length - 1) {
          setCurrentIndex(currentIndex + 1);
        } else {
          setConfirmOpen(true);
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [contestId, currentIndex, questions.length]);

  const isQuestionAnswered = useCallback(
    (q: StartContestQuestion) => {
      const ans = answers[q.id];
      if (q.type === "lab") {
        if (labSubmitted.has(q.id)) return true;
        return typeof ans === "object" && Boolean(ans?.status === "done" || ans?.score_percent !== undefined);
      }
      if (q.type === "system_design") {
        if (systemDesignSubmitted.has(q.id)) return true;
        return typeof ans === "object" && Boolean(ans?.status === "submitted");
      }
      if (q.type === "descriptive") {
        return typeof ans === "string" && ans.trim().length > 0;
      }
      if (q.type === "coding") {
        if (codingSubmitted.has(q.id)) return true;
        return typeof ans === "object" && Boolean(ans?.code && ans.code.trim());
      }
      if (Array.isArray(ans)) {
        return ans.length > 0;
      }
      return ans !== undefined && ans !== null && String(ans).trim().length > 0;
    },
    [answers, codingSubmitted, labSubmitted, systemDesignSubmitted],
  );

  const getQuestionStatus = useCallback(
    (q: StartContestQuestion) => {
      if (flagged.has(q.id)) return "flagged";
      if (isQuestionAnswered(q)) return "answered";
      if (viewed.has(q.id)) return "viewed";
      return "unanswered";
    },
    [flagged, isQuestionAnswered, viewed],
  );

  const getStatusColor = (status: string) => {
    switch (status) {
      case "viewed":
        return "bg-blue-400 text-white hover:bg-blue-500";
      case "flagged":
        return "bg-orange-500 text-white hover:bg-orange-600";
      case "answered":
        return "bg-emerald-500 text-white hover:bg-emerald-600";
      default:
        return "bg-white text-gray-700 border border-slate-200 hover:bg-slate-50";
    }
  };

  const answeredCount = useMemo(
    () => questions.filter((q) => isQuestionAnswered(q)).length,
    [questions, isQuestionAnswered],
  );
  const flaggedCount = flagged.size;
  const viewedCount = viewed.size;
  const progress = questions.length
    ? ((currentIndex + 1) / questions.length) * 100
    : 0;

  const setAnswer = (qId: string, val: any) => {
    setAnswers((prev) => ({ ...prev, [qId]: val }));
  };

  const toggleFlag = (qId: string) => {
    setFlagged((prev) => {
      const next = new Set(prev);
      if (next.has(qId)) next.delete(qId);
      else next.add(qId);
      return next;
    });
  };

  const handleNextQuestion = () => {
    if (!currentQuestion) return;
    if (currentQuestion.type === "mcq_single" || currentQuestion.type === "mcq_multiple") {
      const hasAnswer = isQuestionAnswered(currentQuestion);
      const hasExplanation = Boolean(explanations[currentQuestion.id]?.trim());
      if (hasAnswer && !hasExplanation) {
        toast.warning(
          "Please add a brief explanation for your answer, or click Skip to continue.",
        );
        return;
      }
    }
    if (currentIndex < questions.length - 1) {
      setCurrentIndex(currentIndex + 1);
    } else {
      setConfirmOpen(true);
    }
  };

  const handleSkipQuestion = () => {
    if (currentIndex < questions.length - 1) {
      setCurrentIndex(currentIndex + 1);
    } else {
      setConfirmOpen(true);
    }
  };

  const handlePreviousQuestion = () => {
    if (currentIndex > 0) {
      setCurrentIndex(currentIndex - 1);
    }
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
      setCodingSubmitted((prev) => {
        const next = new Set(prev);
        next.add(currentQuestion.id);
        return next;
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
      <div className="min-h-screen flex items-center justify-center bg-gray-50/50">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="h-7 w-7 animate-spin text-[#f7931e]" />
          <span className="text-sm font-medium">Loading contest...</span>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50/50 gap-3 p-6">
        <AlertTriangle className="h-10 w-10 text-[#f7931e]" />
        <h2 className="text-lg font-semibold text-slate-900">No questions configured</h2>
        <p className="text-xs text-slate-600">
          This contest does not have questions assigned yet.
        </p>
        <button
          type="button"
          onClick={() =>
            navigate({ to: "/student/contests/$contestId", params: { contestId } })
          }
          className="px-4 py-2 rounded-md border border-slate-200 bg-white text-xs font-medium hover:bg-slate-50"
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
          setCameraStream(data.cameraStream || null);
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
    <div className="min-h-screen h-screen bg-gray-50/50 flex flex-col overflow-hidden text-slate-900">
      {/* Top Emerald Progress Bar (matches ycode) */}
      <div className="absolute inset-x-0 top-0 h-1 z-50 overflow-hidden pointer-events-none">
        <div
          className="h-full bg-emerald-500 transition-all duration-300 shadow-[0_0_10px_rgba(16,185,129,0.5)]"
          style={{ width: `${progress}%` }}
        />
      </div>

      {/* Finish Assessment Modal (matches ycode 4-stat grid) */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl shadow-2xl p-8">
            <h3 className="text-2xl font-bold text-center text-slate-800">
              Finish Assessment?
            </h3>
            <p className="text-sm pt-3 text-center text-slate-600">
              Are you sure you want to finish the assessment? Your progress will be recorded.
            </p>
            <div className="mt-6 grid grid-cols-4 gap-2">
              <div className="flex flex-col items-center justify-center p-3 rounded-2xl bg-blue-50 border border-blue-100">
                <div className="text-xl font-black text-blue-600">{viewedCount}</div>
                <div className="font-bold text-blue-500 uppercase tracking-wider text-[8px] text-center">
                  Viewed
                </div>
              </div>
              <div className="flex flex-col items-center justify-center p-3 rounded-2xl bg-emerald-50 border border-emerald-100">
                <div className="text-xl font-black text-emerald-600">{answeredCount}</div>
                <div className="font-bold text-emerald-500 uppercase tracking-wider text-[8px] text-center">
                  Answered
                </div>
              </div>
              <div className="flex flex-col items-center justify-center p-3 rounded-2xl bg-orange-50 border border-orange-100">
                <div className="text-xl font-black text-orange-600">{flaggedCount}</div>
                <div className="font-bold text-orange-500 uppercase tracking-wider text-[8px] text-center">
                  Flagged
                </div>
              </div>
              <div className="flex flex-col items-center justify-center p-3 rounded-2xl bg-slate-50 border border-slate-100">
                <div className="text-xl font-black text-slate-600">
                  {questions.length - answeredCount}
                </div>
                <div className="font-bold text-slate-500 uppercase tracking-wider text-[8px] text-center">
                  Left
                </div>
              </div>
            </div>
            <div className="mt-8 flex gap-3">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="flex-1 h-12 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold rounded-xl text-sm transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFinalSubmit()}
                className="flex-1 h-12 bg-gradient-to-r from-blue-600 to-amber-500 hover:from-blue-700 hover:to-amber-600 text-white font-bold rounded-xl shadow-lg text-sm transition-all active:scale-95 disabled:opacity-60"
              >
                {submitting ? "Submitting..." : "Finish"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Exit Warning Modal (matches ycode) */}
      {showFullscreenDialog && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="border-0 rounded-2xl max-w-md w-full bg-white shadow-2xl overflow-hidden">
            <div className="h-1.5 bg-gradient-to-r from-red-600 to-rose-400 w-full" />
            <div className="p-8 text-center">
              <div className="mx-auto w-fit p-4 bg-red-50 rounded-full ring-8 ring-red-50/50 mb-4">
                <AlertTriangle className="h-8 w-8 text-red-600 animate-pulse" />
              </div>
              <h3 className="text-2xl font-bold text-slate-900 mb-3">
                Fullscreen Exited
              </h3>
              <p className="text-slate-600 text-sm leading-relaxed">
                A potential violation was detected. You{" "}
                <span className="text-red-600 font-bold uppercase tracking-tight underline decoration-red-200 underline-offset-4">
                  must remain
                </span>{" "}
                in fullscreen mode during the assessment.
                <br />
                <br />
                Please return to fullscreen immediately, or your test session will be terminated.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 mt-8 pt-6 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setShowFullscreenDialog(false);
                    handleFinalSubmit("Fullscreen exited");
                  }}
                  className="flex-1 h-11 rounded-xl font-bold text-sm text-slate-500 hover:text-red-600 hover:bg-neutral-50 border border-slate-200"
                >
                  End Test
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowFullscreenDialog(false);
                    document.documentElement.requestFullscreen?.().catch(() => {});
                  }}
                  className="flex-1 h-11 rounded-xl font-bold text-sm bg-slate-900 hover:bg-slate-800 text-white shadow-lg"
                >
                  Return to Fullscreen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Header (matches ycode) */}
      <header className="bg-white/90 backdrop-blur-md border-b border-gray-100 relative z-30 px-6 py-2.5 shrink-0">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-gray-800 truncate">
                {contestTitle}
              </h1>
              <Badge variant="secondary" className="text-xs font-normal">
                Contest
              </Badge>
            </div>
          </div>

          <div className="flex items-center space-x-4">
            <div className="flex items-center space-x-2">
              <Clock className="h-5 w-5 text-slate-400" />
              <div
                className={`text-2xl font-black tabular-nums transition-colors ${
                  remainingSeconds < 300
                    ? "text-red-500 animate-pulse"
                    : "text-slate-700"
                }`}
              >
                {formatTimer(remainingSeconds)}
              </div>
            </div>

            <Button
              size="sm"
              onClick={() => setConfirmOpen(true)}
              disabled={submitting}
              className="h-9 px-6 bg-gradient-to-r from-blue-600 to-amber-500 hover:from-blue-700 hover:to-amber-600 text-white shadow-md transition-all active:scale-95 text-xs font-bold uppercase tracking-wider rounded-lg"
            >
              Finish
            </Button>
          </div>
        </div>
      </header>

      {/* Main Body: Collapsible Left Sidebar + Question Area (matches ycode) */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Sidebar — Question Navigator */}
        <aside
          className={`border-r border-gray-200 bg-white relative z-20 transition-all duration-300 overflow-hidden shrink-0 ${
            isSidebarCollapsed ? "w-20" : "w-80"
          }`}
        >
          <div
            className={`h-full flex flex-col ${
              isSidebarCollapsed ? "px-2 py-4" : "px-6 py-6"
            }`}
          >
            <div className="flex items-center justify-between mb-4 shrink-0">
              {!isSidebarCollapsed && (
                <h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest">
                  Question Navigator
                </h3>
              )}
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
                className="h-8 w-8 rounded-lg bg-white border border-gray-200 text-gray-600 hover:text-gray-900 hover:bg-gray-50 shadow-sm"
                title={isSidebarCollapsed ? "Expand Navigator" : "Collapse Navigator"}
              >
                {isSidebarCollapsed ? (
                  <Eye className="h-4 w-4" />
                ) : (
                  <EyeOff className="h-4 w-4" />
                )}
              </Button>
            </div>

            <div
              className={`mt-2 flex-1 overflow-y-auto ${
                isSidebarCollapsed
                  ? "flex flex-col items-center gap-3 pb-20 w-full"
                  : "pr-1"
              }`}
            >
              {isSidebarCollapsed ? (
                questions.map((q, idx) => {
                  const status = getQuestionStatus(q);
                  const isCurrent = idx === currentIndex;
                  return (
                    <Button
                      key={q.id}
                      variant="ghost"
                      size="sm"
                      className={`h-9 w-9 p-0 text-xs font-bold rounded-lg transition-all shrink-0 ${
                        isCurrent
                          ? "bg-gray-900 text-white shadow-md z-10 hover:bg-gray-800 hover:text-white"
                          : getStatusColor(status)
                      }`}
                      onClick={() => setCurrentIndex(idx)}
                    >
                      {idx + 1}
                    </Button>
                  );
                })
              ) : (
                <>
                  {/* 4-Stat Progress Summary */}
                  <div className="grid grid-cols-4 gap-2 mb-6">
                    <div className="bg-blue-50 p-2 rounded-lg text-center shadow-sm">
                      <div className="text-md font-bold text-blue-700">
                        {viewedCount}
                      </div>
                      <div className="text-[8px] font-semibold text-blue-600 uppercase leading-tight">
                        Viewed
                      </div>
                    </div>
                    <div className="bg-emerald-50 p-2 rounded-lg text-center shadow-sm">
                      <div className="text-md font-bold text-emerald-700">
                        {answeredCount}
                      </div>
                      <div className="text-[8px] font-semibold text-emerald-600 uppercase leading-tight">
                        Answered
                      </div>
                    </div>
                    <div className="bg-orange-50 p-2 rounded-lg text-center shadow-sm">
                      <div className="text-md font-bold text-orange-700">
                        {flaggedCount}
                      </div>
                      <div className="text-[8px] font-semibold text-orange-600 uppercase leading-tight">
                        Flagged
                      </div>
                    </div>
                    <div className="bg-gray-50 p-2 rounded-lg text-center shadow-sm">
                      <div className="text-md font-bold text-gray-700">
                        {questions.length - answeredCount}
                      </div>
                      <div className="text-[8px] font-semibold text-gray-500 uppercase leading-tight">
                        Left
                      </div>
                    </div>
                  </div>

                  {/* Grouped Question Grid */}
                  {[
                    {
                      label: "Engineering Labs",
                      types: ["lab"],
                    },
                    {
                      label: "Knowledge Assessment",
                      types: ["knowledge", "mcq_single", "mcq_multiple", "coding", "descriptive"],
                    },
                    {
                      label: "System Design",
                      types: ["system_design"],
                    },
                  ].map((group) => {
                    const groupQuestions = questions
                      .map((q, i) => ({ ...q, globalIndex: i }))
                      .filter((q) => group.types.includes(q.type));

                    if (groupQuestions.length === 0) return null;

                    return (
                      <div key={group.label} className="mb-6">
                        <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3 px-1 flex items-center gap-2">
                          {group.label}
                          <span className="bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded text-[10px]">
                            {groupQuestions.length}
                          </span>
                        </h4>
                        <div className="grid grid-cols-5 gap-2 justify-items-center">
                          {groupQuestions.map((q) => {
                            const status = getQuestionStatus(q);
                            const isCurrent = q.globalIndex === currentIndex;
                            return (
                              <Button
                                key={q.id}
                                variant="ghost"
                                size="sm"
                                className={`h-9 w-9 p-0 rounded-lg transition-all shadow-sm hover:shadow ${getStatusColor(
                                  status,
                                )} ${
                                  isCurrent
                                    ? "ring-2 ring-offset-2 ring-gray-900 z-10"
                                    : ""
                                }`}
                                onClick={() => setCurrentIndex(q.globalIndex)}
                              >
                                {q.globalIndex + 1}
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {/* Proctoring Panel (matches ycode) */}
                  {enableProctoring && (
                    <div className="mt-6 border-t pt-6">
                      <h4 className="flex items-center justify-between text-xs font-bold text-slate-500 uppercase tracking-wider mb-4">
                        <span className="flex items-center">
                          <Shield className="h-3 w-3 mr-1.5" /> Proctoring
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                            violationCount === 0
                              ? "bg-emerald-100 text-emerald-700"
                              : violationCount < 3
                                ? "bg-yellow-100 text-yellow-700"
                                : "bg-red-100 text-red-700"
                          }`}
                        >
                          {violationCount === 0
                            ? "Clean"
                            : `${violationCount} Violation${violationCount > 1 ? "s" : ""}`}
                        </span>
                      </h4>
                      <div className="space-y-2.5 text-sm">
                        <div className="flex justify-between items-center bg-gray-50 p-2 rounded">
                          <span className="text-slate-500 text-xs">Camera</span>
                          <Badge
                            variant="outline"
                            className={
                              videoTrackEnabled
                                ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                                : "bg-red-100 text-red-700 border-red-200"
                            }
                          >
                            {videoTrackEnabled ? "Active" : "Off"}
                          </Badge>
                        </div>
                        <div className="flex justify-between items-center bg-gray-50 p-2 rounded">
                          <span className="text-slate-500 text-xs">Microphone</span>
                          <Badge
                            variant="outline"
                            className={
                              audioTrackEnabled
                                ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                                : "bg-red-100 text-red-700 border-red-200"
                            }
                          >
                            {audioTrackEnabled ? "Active" : "Off"}
                          </Badge>
                        </div>
                        <div className="flex justify-between items-center bg-gray-50 p-2 rounded">
                          <span className="text-slate-500 text-xs">Tab Switches</span>
                          <Badge
                            variant="outline"
                            className={
                              tabSwitchCount > 0
                                ? "bg-red-100 text-red-700 border-red-200"
                                : "bg-emerald-100 text-emerald-700 border-emerald-200"
                            }
                          >
                            {tabSwitchCount}/{tabSwitchThreshold}
                          </Badge>
                        </div>
                        <div className="flex justify-between items-center bg-gray-50 p-2 rounded">
                          <span className="text-slate-500 text-xs">
                            Total Violations
                          </span>
                          <Badge
                            variant="outline"
                            className={
                              violationCount === 0
                                ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                                : violationCount < 3
                                  ? "bg-yellow-100 text-yellow-700 border-yellow-200"
                                  : "bg-red-100 text-red-700 border-red-200"
                            }
                          >
                            {violationCount}/{violationThreshold}
                          </Badge>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Live Camera Preview docked inside sidebar so it never overlaps navigator or IDE */}
            {enableProctoring && (
              <div
                className={`shrink-0 border-t border-gray-100 ${
                  isSidebarCollapsed ? "pt-3 flex justify-center" : "pt-4"
                }`}
              >
                <div
                  className={`relative rounded-xl overflow-hidden border border-slate-200 bg-slate-950 flex items-center justify-center shadow-sm ${
                    isSidebarCollapsed ? "w-14 h-11" : "w-full h-32"
                  }`}
                >
                  {hasMediaAccess && cameraStream ? (
                    <>
                      <video
                        ref={videoRef}
                        autoPlay
                        muted
                        playsInline
                        className="w-full h-full object-cover scale-x-[-1]"
                      />
                      <div
                        className={`absolute bg-emerald-500/90 text-white font-black rounded-full flex items-center gap-1 shadow-md ${
                          isSidebarCollapsed
                            ? "top-1 left-1 text-[7px] px-1 py-0.25"
                            : "top-2 left-2 text-[9px] px-2 py-0.5 animate-pulse"
                        }`}
                      >
                        <div className="w-1.5 h-1.5 rounded-full bg-white" />
                        LIVE
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col items-center justify-center text-center p-1 text-slate-400">
                      <CameraOff className={`${isSidebarCollapsed ? "h-4 w-4" : "h-5 w-5 mb-1"} text-rose-500`} />
                      {!isSidebarCollapsed && (
                        <span className="text-[9px] font-bold">No Camera Access</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Main Question Area */}
        <main
          className={`flex-1 min-w-0 min-h-0 ${
            currentQuestion && (currentQuestion.type === "lab" || currentQuestion.type === "system_design")
              ? "flex flex-col h-full overflow-hidden bg-background"
              : "flex flex-col overflow-y-auto bg-slate-50/50"
          }`}
        >
          {currentQuestion && currentQuestion.type === "lab" ? (
            <div className="flex flex-col h-full min-h-0 overflow-hidden">
              {labSubmitted.has(currentQuestion.id) && (
                <div className="px-4 py-1.5 bg-emerald-50 border-b border-emerald-200 text-emerald-700 text-xs font-medium flex items-center justify-between gap-2 shrink-0">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Lab submitted
                    {answers[currentQuestion.id]?.score_percent !== undefined
                      ? ` — Score: ${Math.round(Number(answers[currentQuestion.id].score_percent))}%`
                      : ""}
                  </span>
                  {questions.length > 1 && currentIndex < questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => setCurrentIndex(currentIndex + 1)}
                      className="text-emerald-800 underline font-semibold hover:text-emerald-900"
                    >
                      Next Question →
                    </button>
                  ) : null}
                </div>
              )}
              <div className="flex-1 min-h-0 overflow-hidden">
                <TicketIDE
                  key={currentQuestion.id}
                  slug={currentQuestion.id}
                  ticket={{
                    id: currentQuestion.id,
                    title: currentQuestion.title,
                    description: currentQuestion.content,
                    tag: currentQuestion.tag || currentQuestion.lab_type || currentQuestion.domain || "Lab",
                    type: currentQuestion.ticket_type || currentQuestion.lab_type || "BACKEND",
                    ticket_type: currentQuestion.ticket_type || currentQuestion.lab_type || "BACKEND",
                    backend_frameworks: currentQuestion.backend_frameworks || [],
                    programming_languages: currentQuestion.programming_languages || [],
                    databases: currentQuestion.databases || [],
                    tasks: (currentQuestion.tasks || []).map((t, idx) => ({
                      id: t.id || `${currentQuestion.id}-task-${idx}`,
                      title: t.title || `Task ${idx + 1}`,
                      description: t.description || "",
                      original_index: t.order_index ?? idx,
                      marks: t.marks ?? 0,
                      duration_minutes: t.duration_minutes ?? 15,
                      scoring_rules: t.scoring_rules || {},
                      solution: t.solution || {},
                      expected_output: t.expected_output || {},
                    })),
                    difficulty: currentQuestion.difficulty || "Intermediate",
                    xp: 100,
                    estMin: currentQuestion.duration || 30,
                    sprintOrder: 1,
                    ticketOrder: 1,
                    learning_objectives: [],
                    common_mistakes: [],
                    startup_command: currentQuestion.startup_command || "",
                    test_command: currentQuestion.test_command || "",
                    connection_url: currentQuestion.connection_url || "",
                    marks: currentQuestion.marks || 10,
                    points: currentQuestion.marks || 10,
                    max_score: currentQuestion.marks || 10,
                    solution: currentQuestion.solution || {},
                    solution_files: currentQuestion.solution_files || currentQuestion.solution || {},
                  }}
                  previewOverride={null}
                  isEvaluationMode={true}
                  isRecruiterPreview={false}
                  evaluationId={contestId}
                  onStartLab={(labId) => contestService.startContestLab(contestId, labId)}
                  disableDbSubmissions={true}
                />
              </div>
            </div>
          ) : currentQuestion && currentQuestion.type === "system_design" ? (
            <div className="flex flex-col h-full min-h-0 overflow-hidden">
              <EvaluationSystemDesignSection
                key={currentQuestion.id}
                evaluationId={contestId}
                storageKeyPrefix="contest"
                section={{
                  id: currentQuestion.id,
                  title: currentQuestion.title,
                  description: currentQuestion.content,
                  marks: currentQuestion.marks,
                  duration_minutes: currentQuestion.duration,
                  challenge: {
                    id: currentQuestion.id,
                    title: currentQuestion.title,
                    description: currentQuestion.content,
                    problem: currentQuestion.content,
                    tasks: (currentQuestion.tasks || []).map((t, idx) => ({
                      id: t.id || `${currentQuestion.id}-task-${idx}`,
                      title: t.title || `Objective ${idx + 1}`,
                      description: t.description,
                      marks: t.marks,
                    })),
                    constraints: currentQuestion.constraints || [],
                    starter_design: currentQuestion.starter_design,
                    solution_design: currentQuestion.solution_design,
                    marks: currentQuestion.marks,
                    duration_minutes: currentQuestion.duration,
                    difficulty: currentQuestion.difficulty,
                  },
                }}
                isSubmitted={systemDesignSubmitted.has(currentQuestion.id)}
                nextSectionTitle={
                  currentIndex + 1 < questions.length
                    ? questions[currentIndex + 1].title
                    : undefined
                }
                onSubmitDesign={async (payload) => {
                  await contestService.submitContestSystemDesign(contestId, payload);
                  setSystemDesignSubmitted((prev) => {
                    const next = new Set(prev);
                    next.add(currentQuestion.id);
                    return next;
                  });
                  setAnswer(currentQuestion.id, {
                    question_type: "system_design",
                    status: "submitted",
                    design: payload.design,
                  });
                }}
                onFinishSection={() => {
                  if (currentIndex < questions.length - 1) {
                    setCurrentIndex(currentIndex + 1);
                  } else {
                    setConfirmOpen(true);
                  }
                }}
              />
            </div>
          ) : currentQuestion && currentQuestion.type === "coding" && codingVal ? (
            <div className="p-4 h-full min-h-[600px] flex flex-col">
              <div
                className="flex-1 flex flex-col min-h-0 bg-white rounded-xl border border-gray-200 overflow-hidden shadow-sm"
                ref={splitContainerRef}
              >
                {/* Coding Toolbar */}
                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 bg-white shrink-0 gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setIsDescriptionCollapsed(!isDescriptionCollapsed)
                      }
                      className={`h-8 w-8 p-0 rounded-lg text-gray-400 hover:text-gray-900 hover:bg-gray-50 transition-all shrink-0 ${
                        isDescriptionCollapsed ? "rotate-180" : ""
                      }`}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <h3 className="text-sm font-bold text-gray-900 truncate">
                      {currentQuestion.title}
                    </h3>
                    <span className="text-xs font-medium text-gray-500 bg-gray-50 px-2 py-0.5 rounded border border-gray-100 shrink-0">
                      {currentQuestion.marks} marks
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center bg-gray-50 rounded-lg p-1 border border-gray-100">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handlePreviousQuestion}
                        disabled={currentIndex === 0}
                        className="h-7 w-7 p-0 rounded-md text-gray-500 hover:text-gray-900 hover:bg-white"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <div className="w-px h-4 bg-gray-200 mx-1" />
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleNextQuestion}
                        disabled={currentIndex === questions.length - 1}
                        className="h-7 w-7 p-0 rounded-md text-gray-500 hover:text-gray-900 hover:bg-white"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleSkipQuestion}
                      disabled={currentIndex === questions.length - 1}
                      className="text-xs font-bold text-gray-500 uppercase tracking-widest hover:bg-gray-50 h-8 px-3 rounded-lg"
                    >
                      Skip
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleFlag(currentQuestion.id)}
                      className={`h-8 px-3 text-xs font-bold uppercase tracking-widest rounded-lg border-0 ${
                        flagged.has(currentQuestion.id)
                          ? "bg-orange-100 text-orange-700 hover:bg-orange-200"
                          : "bg-gray-100 text-gray-500 hover:bg-gray-200 hover:text-gray-900"
                      }`}
                    >
                      <Flag
                        className={`h-3.5 w-3.5 mr-1.5 ${
                          flagged.has(currentQuestion.id) ? "fill-current" : ""
                        }`}
                      />
                      {flagged.has(currentQuestion.id) ? "Flagged" : "Flag"}
                    </Button>
                  </div>
                </div>

                {/* Split View Content */}
                <div
                  className={`flex-1 flex min-h-0 overflow-hidden ${
                    isDragging ? "select-none" : ""
                  }`}
                >
                  {!isDescriptionCollapsed && (
                    <div
                      className="h-full flex flex-col border-r border-gray-100 bg-white overflow-y-auto p-6"
                      style={{ width: `${leftPanelWidth}%` }}
                    >
                      <div className="prose prose-slate max-w-none text-sm">
                        {hasHtmlTags(currentQuestion.content) ? (
                          <div
                            dangerouslySetInnerHTML={{
                              __html: currentQuestion.content || "",
                            }}
                          />
                        ) : (
                          <div className="whitespace-pre-wrap leading-relaxed text-slate-700">
                            {currentQuestion.content}
                          </div>
                        )}
                      </div>

                      {currentQuestion.test_cases &&
                        currentQuestion.test_cases.length > 0 && (
                          <div className="mt-8 pt-6 border-t border-gray-100">
                            <h4 className="text-xs font-bold text-gray-900 uppercase tracking-widest mb-4">
                              Sample Test Cases
                            </h4>
                            <div className="space-y-3">
                              {currentQuestion.test_cases.map((tc, idx) => (
                                <div
                                  key={idx}
                                  className="bg-gray-50 p-4 rounded-xl border border-gray-100"
                                >
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                      <div className="text-[10px] font-bold text-gray-400 uppercase mb-1.5">
                                        Input
                                      </div>
                                      <code className="text-xs font-mono text-gray-700 block bg-white p-2 rounded border border-gray-200 whitespace-pre-wrap">
                                        {typeof tc.input === "object"
                                          ? JSON.stringify(tc.input)
                                          : tc.input}
                                      </code>
                                    </div>
                                    <div>
                                      <div className="text-[10px] font-bold text-gray-400 uppercase mb-1.5">
                                        Output
                                      </div>
                                      <code className="text-xs font-mono text-gray-700 block bg-white p-2 rounded border border-gray-200 whitespace-pre-wrap">
                                        {typeof tc.expected_output === "object"
                                          ? JSON.stringify(tc.expected_output)
                                          : tc.expected_output}
                                      </code>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                    </div>
                  )}

                  {!isDescriptionCollapsed && (
                    <div
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setIsDragging(true);
                      }}
                      className="w-3 -ml-1.5 h-full z-10 cursor-col-resize flex flex-col justify-center items-center hover:bg-blue-50/70 transition-colors group shrink-0"
                    >
                      <div className="w-1 h-10 bg-gray-200 rounded-full group-hover:bg-blue-400 transition-colors" />
                    </div>
                  )}

                  <div className="flex-1 h-full min-w-0 flex flex-col bg-white overflow-hidden">
                    <div className="flex-1 min-h-0 overflow-hidden">
                      <VitarkaCodeEditor
                        code={codingVal.code || ""}
                        onChange={(code) =>
                          setAnswer(currentQuestion.id, { ...codingVal, code })
                        }
                        language={codingVal.language || "python"}
                        onLanguageChange={(language) =>
                          setAnswer(currentQuestion.id, {
                            ...codingVal,
                            language,
                          })
                        }
                        displayMode={editorMode}
                        onDisplayModeChange={setEditorMode}
                      />
                    </div>
                    <div className="border-t border-gray-100 bg-slate-50 p-3 space-y-2.5 shrink-0 max-h-52 overflow-y-auto">
                      <div className="flex items-center justify-between gap-2">
                        <Button
                          size="sm"
                          disabled={runningTests}
                          onClick={handleRunTestCases}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold h-8"
                        >
                          {runningTests ? (
                            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5 mr-1.5" />
                          )}
                          Run & Check Test Cases
                        </Button>
                        {execRes && (
                          <span className="text-xs font-semibold text-slate-700">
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
                                className={`rounded-md border px-3 py-1.5 text-xs flex items-center justify-between ${
                                  r.passed
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                    : "border-rose-200 bg-rose-50 text-rose-700"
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
                                <span className="font-mono text-[11px] truncate max-w-[60%]">
                                  {r.passed
                                    ? "Passed"
                                    : r.error_message ||
                                      r.error ||
                                      `Got: ${r.actual_output}`}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : currentQuestion ? (
            <div className="p-6 flex-1">
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-8 min-h-full">
                <div className="max-w-4xl mx-auto">
                  <div className="flex flex-wrap items-start justify-between gap-4 mb-8">
                    <div className="min-w-0 flex-1">
                      <h2 className="text-2xl font-bold text-gray-900 mb-4">
                        {currentQuestion.title}
                      </h2>

                      <div className="flex flex-wrap items-center gap-2 mb-6">
                        <span className="text-xs font-bold text-gray-500 uppercase tracking-wider bg-gray-50 px-3 py-1.5 rounded-lg border border-gray-100">
                          Question {currentIndex + 1} of {questions.length}
                        </span>
                        <span className="text-xs font-bold text-gray-500 uppercase tracking-wider bg-gray-50 px-3 py-1.5 rounded-lg border border-gray-100">
                          {currentQuestion.marks} marks
                        </span>
                        <span className="text-xs font-bold text-gray-500 uppercase tracking-wider bg-gray-50 px-3 py-1.5 rounded-lg border border-gray-100 capitalize">
                          {currentQuestion.type.replace("_", " ")}
                        </span>
                      </div>

                      <div className="prose prose-slate max-w-none">
                        {hasHtmlTags(currentQuestion.content) ? (
                          <div
                            dangerouslySetInnerHTML={{
                              __html: currentQuestion.content || "",
                            }}
                          />
                        ) : (
                          <div className="whitespace-pre-wrap leading-relaxed text-slate-700 text-base">
                            {currentQuestion.content}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={handlePreviousQuestion}
                        disabled={currentIndex === 0}
                        className="h-8 w-8 rounded-full border border-gray-200 text-gray-500 hover:text-gray-900 hover:bg-gray-50"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={handleNextQuestion}
                        disabled={currentIndex === questions.length - 1}
                        className="h-8 w-8 rounded-full border border-gray-200 text-gray-500 hover:text-gray-900 hover:bg-gray-50"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleSkipQuestion}
                        disabled={currentIndex === questions.length - 1}
                        className="text-gray-500 hover:text-gray-900 hidden sm:inline-flex text-xs font-bold uppercase tracking-wider"
                      >
                        Skip
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => toggleFlag(currentQuestion.id)}
                        className={`h-8 px-3 text-xs font-bold uppercase tracking-wider rounded-lg transition-colors border-0 ${
                          flagged.has(currentQuestion.id)
                            ? "bg-orange-100 text-orange-700 hover:bg-orange-200"
                            : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                        }`}
                      >
                        <Flag
                          className={`h-3.5 w-3.5 mr-1.5 ${
                            flagged.has(currentQuestion.id) ? "fill-current" : ""
                          }`}
                        />
                        {flagged.has(currentQuestion.id) ? "Flagged" : "Flag"}
                      </Button>
                    </div>
                  </div>

                  {/* MCQ Single & Multiple (matches ycode A/B/C/D rounded-2xl cards + explanation) */}
                  {(currentQuestion.type === "mcq_single" ||
                    currentQuestion.type === "mcq_multiple") && (
                    <div className="space-y-4 mt-8">
                      <div className="grid gap-3">
                        {(currentQuestion.mcq_options || []).map((option, index) => {
                          const isMulti = currentQuestion.type === "mcq_multiple";
                          const currentVal = answers[currentQuestion.id];
                          const selectedArray: string[] = Array.isArray(currentVal)
                            ? currentVal.map(String)
                            : [];
                          const isSelected = isMulti
                            ? selectedArray.includes(option.text)
                            : String(currentVal ?? "") === option.text;

                          return (
                            <div
                              key={index}
                              role={isMulti ? "checkbox" : "radio"}
                              aria-checked={isSelected}
                              tabIndex={0}
                              onClick={() => {
                                if (isMulti) {
                                  const next = isSelected
                                    ? selectedArray.filter((a) => a !== option.text)
                                    : [...selectedArray, option.text];
                                  setAnswer(currentQuestion.id, next);
                                } else {
                                  setAnswer(currentQuestion.id, option.text);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  if (isMulti) {
                                    const next = isSelected
                                      ? selectedArray.filter((a) => a !== option.text)
                                      : [...selectedArray, option.text];
                                    setAnswer(currentQuestion.id, next);
                                  } else {
                                    setAnswer(currentQuestion.id, option.text);
                                  }
                                }
                              }}
                              className={`flex items-center space-x-3 p-4 rounded-2xl transition-all cursor-pointer border-2 ${
                                isSelected
                                  ? "bg-emerald-50 border-emerald-500 shadow-sm"
                                  : "bg-white border-slate-100 shadow-sm hover:bg-slate-50 hover:border-slate-200"
                              }`}
                            >
                              <div className="flex items-center space-x-4 flex-1">
                                <div className="flex items-center justify-center w-6">
                                  {isSelected ? (
                                    <CheckCircle className="h-6 w-6 text-emerald-600" />
                                  ) : (
                                    <div
                                      className={`h-5 w-5 border-2 border-slate-300 ${
                                        isMulti ? "rounded" : "rounded-full"
                                      }`}
                                    />
                                  )}
                                </div>
                                <div
                                  className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-sm transition-colors shrink-0 ${
                                    isSelected
                                      ? "bg-emerald-500 text-white"
                                      : "bg-slate-100 text-slate-500"
                                  }`}
                                >
                                  {String.fromCharCode(65 + index)}
                                </div>
                                <span className="flex-1 font-semibold text-base sm:text-lg text-slate-700">
                                  {option.text}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Explanation Panel (matches ycode) */}
                      <div className="mt-8 p-6 bg-slate-50 rounded-2xl border border-slate-100 shadow-inner">
                        <div className="flex items-center space-x-2 mb-3">
                          <div className="h-4 w-1 bg-amber-500 rounded-full" />
                          <Label
                            htmlFor={`explanation-${currentQuestion.id}`}
                            className="text-sm font-bold text-slate-800"
                          >
                            Explain your answer
                          </Label>
                        </div>
                        <Textarea
                          id={`explanation-${currentQuestion.id}`}
                          placeholder="Type your explanation here..."
                          value={explanations[currentQuestion.id] || ""}
                          onChange={(e) =>
                            setExplanations((prev) => ({
                              ...prev,
                              [currentQuestion.id]: e.target.value,
                            }))
                          }
                          className="min-h-[140px] bg-white border-slate-200 focus:border-emerald-500 rounded-xl resize-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Descriptive answer */}
                  {(currentQuestion.type === "descriptive" ||
                    currentQuestion.type === "knowledge") && (
                    <div className="mt-8 space-y-5">
                      {Array.isArray(currentQuestion.tasks) && currentQuestion.tasks.length > 0 && (
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                          <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                            Tasks & Deliverables
                          </h4>
                          {currentQuestion.tasks.map((task, idx) => (
                            <div key={task.id || idx} className="rounded-lg bg-white border border-slate-200 p-3 text-sm">
                              <div className="flex items-center justify-between gap-2 font-semibold text-slate-800">
                                <span>{idx + 1}. {task.title}</span>
                                {task.marks ? (
                                  <span className="text-xs font-mono text-slate-500">{task.marks} pts</span>
                                ) : null}
                              </div>
                              {task.description && (
                                <p className="text-xs text-slate-600 mt-1 whitespace-pre-wrap">{task.description}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {Array.isArray(currentQuestion.constraints) && currentQuestion.constraints.length > 0 && (
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                          <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                            Constraints
                          </h4>
                          <ul className="list-disc pl-5 space-y-1 text-xs text-slate-600">
                            {currentQuestion.constraints.map((c, idx) => (
                              <li key={idx}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <Textarea
                        placeholder="Type your answer / solution summary here..."
                        value={String(answers[currentQuestion.id] ?? "")}
                        onChange={(e) =>
                          setAnswer(currentQuestion.id, e.target.value)
                        }
                        className="min-h-[200px] bg-white border-slate-200 focus:border-emerald-500 rounded-xl p-4 text-base"
                      />
                    </div>
                  )}

                  {/* Bottom action row */}
                  <div className="mt-8 pt-6 border-t border-slate-100 flex items-center justify-between gap-3">
                    <Button
                      variant="outline"
                      onClick={handlePreviousQuestion}
                      disabled={currentIndex === 0}
                      className="rounded-xl"
                    >
                      <ChevronLeft className="h-4 w-4 mr-1" /> Previous
                    </Button>
                    <div className="flex items-center gap-2">
                      {currentIndex < questions.length - 1 ? (
                        <Button
                          onClick={handleNextQuestion}
                          className="bg-gradient-to-r from-blue-600 to-amber-500 hover:from-blue-700 hover:to-amber-600 text-white rounded-xl px-6 font-semibold"
                        >
                          Save & Next <ChevronRight className="h-4 w-4 ml-1" />
                        </Button>
                      ) : (
                        <Button
                          onClick={() => setConfirmOpen(true)}
                          className="bg-gradient-to-r from-blue-600 to-amber-500 hover:from-blue-700 hover:to-amber-600 text-white rounded-xl px-6 font-semibold"
                        >
                          Review & Finish
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}

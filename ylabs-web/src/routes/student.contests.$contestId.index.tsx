import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Globe,
  IdCard,
  Loader2,
  Play,
  ShieldCheck,
  Target,
  Timer,
  Trophy,
  Users,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { ContestLeaderboard } from "@/components/student/contests/ContestLeaderboard";
import {
  contestService,
  extractContestApiError,
  type BackendContest,
  type CollegeOption,
  type DepartmentOption,
} from "@/services/contestService";

export const Route = createFileRoute("/student/contests/$contestId/")({
  component: StudentContestDetailPage,
});

function formatTimeSpent(seconds?: number | null): string {
  if (!seconds || seconds <= 0) return "—";
  const s = Math.floor(seconds);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return `${mins}m ${secs}s`;
}

function getCountdown(date: Date): string {
  const diff = date.getTime() - Date.now();
  if (diff <= 0) return "Started";
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function StudentContestDetailPage() {
  const { contestId } = Route.useParams();
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const refFromUrl =
    new URLSearchParams(searchStr || (typeof window !== "undefined" ? window.location.search : "")).get("ref")?.trim() ||
    undefined;
  const navigate = useNavigate();

  const refStorageKey = `ylabs_contest_ref_${contestId}`;
  const getActiveReferralCode = (): string | undefined => {
    if (refFromUrl) return refFromUrl;
    if (typeof window !== "undefined") {
      try {
        return (
          sessionStorage.getItem(refStorageKey) ||
          localStorage.getItem(refStorageKey) ||
          undefined
        );
      } catch {
        return undefined;
      }
    }
    return undefined;
  };

  useEffect(() => {
    if (refFromUrl && typeof window !== "undefined") {
      try {
        sessionStorage.setItem(refStorageKey, refFromUrl);
        localStorage.setItem(refStorageKey, refFromUrl);
      } catch {
        // ignore storage errors
      }
    }
  }, [refFromUrl, refStorageKey]);

  const [contest, setContest] = useState<BackendContest | null>(null);
  const [loading, setLoading] = useState(true);
  const [registering, setRegistering] = useState(false);

  // Academic / College picker modal state
  const [showCollegeModal, setShowCollegeModal] = useState(false);
  const [colleges, setColleges] = useState<CollegeOption[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [selectedCollege, setSelectedCollege] = useState("");
  const [selectedDept, setSelectedDept] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // Student ID & Paid contest modal state
  const [showStudentIdModal, setShowStudentIdModal] = useState(false);
  const [studentIdInput, setStudentIdInput] = useState("");
  const [showPaymentModal, setShowPaymentModal] = useState(false);

  const loadContest = async (trackRef: boolean = false) => {
    setLoading(true);
    try {
      const refCode = trackRef ? getActiveReferralCode() : undefined;
      const data = await contestService.getContest(contestId, refCode);
      setContest(data);
    } catch (err: any) {
      toast.error(extractContestApiError(err, "Failed to load contest details"));
      setContest(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadContest(Boolean(refFromUrl));
  }, [contestId, refFromUrl]);

  const openAcademicPicker = async () => {
    setShowCollegeModal(true);
    try {
      const [cols, depts, profile] = await Promise.all([
        contestService.getColleges("approved"),
        contestService.getDepartments("approved"),
        contestService.getStudentProfileDetail().catch(() => null),
      ]);
      setColleges(cols);
      setDepartments(depts);
      if (profile?.college) setSelectedCollege(String(profile.college));
      if (profile?.department) setSelectedDept(String(profile.department));
    } catch {
      toast.error("Failed to load colleges/departments");
    }
  };

  const handleSaveAcademicProfile = async () => {
    if (!selectedCollege && !selectedDept) return;
    setSavingProfile(true);
    try {
      const payload: { college?: string; department?: string } = {};
      if (selectedCollege) payload.college = selectedCollege;
      if (selectedDept) payload.department = selectedDept;
      await contestService.updateStudentProfileDetail(payload);
      toast.success("Profile updated!");
      setShowCollegeModal(false);
      await attemptRegister();
    } catch (err: any) {
      toast.error(extractContestApiError(err, "Failed to update profile"));
    } finally {
      setSavingProfile(false);
    }
  };

  const attemptRegister = async (extra?: {
    student_id?: string;
    payment_confirmed?: boolean;
  }) => {
    if (!contest) return;
    setRegistering(true);
    try {
      const referralCode = getActiveReferralCode();
      const res = await contestService.registerContest(String(contest.id), {
        ...extra,
        ...(referralCode ? { referral_code: referralCode } : {}),
      });
      if (referralCode && typeof window !== "undefined") {
        try {
          sessionStorage.removeItem(refStorageKey);
          localStorage.removeItem(refStorageKey);
        } catch {
          // ignore
        }
      }
      if (res.is_late_entry && res.remaining_time_minutes) {
        toast.success(
          `Registered! Late Entry: ${res.remaining_time_minutes} minutes remaining`,
        );
      } else {
        toast.success("Registered successfully!");
      }
      setShowStudentIdModal(false);
      setShowPaymentModal(false);
      await loadContest(false);
    } catch (err: any) {
      const code = err?.details?.code;
      if (code === "missing_college" || code === "missing_department") {
        await openAcademicPicker();
      } else if (code === "missing_student_id") {
        setShowStudentIdModal(true);
      } else if (code === "payment_required") {
        setShowPaymentModal(true);
      } else {
        toast.error(extractContestApiError(err, "Registration failed"));
      }
    } finally {
      setRegistering(false);
    }
  };

  const handleRegisterClick = () => {
    if (!contest) return;
    if (contest.payment_type === "paid") {
      setShowPaymentModal(true);
      return;
    }
    if (contest.require_student_id) {
      setShowStudentIdModal(true);
      return;
    }
    attemptRegister();
  };

  if (loading) {
    return (
      <div className="min-h-screen">
        <main className="mx-auto max-w-[1200px] px-4 py-16 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#f7931e]" />
        </main>
      </div>
    );
  }

  if (!contest) {
    return (
      <div className="min-h-screen">
        <main className="mx-auto max-w-[1200px] px-4 py-16 text-center space-y-4">
          <AlertCircle className="h-12 w-12 text-muted-foreground mx-auto" />
          <h1 className="text-xl font-semibold">Contest Not Found</h1>
          <Link
            to="/student/contests"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-4 py-2 text-xs font-medium hover:bg-muted/40"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Contests
          </Link>
        </main>
      </div>
    );
  }

  const startDate = new Date(contest.start_datetime);
  const endDate = new Date(contest.end_datetime);
  const regStart = contest.registration_start_datetime
    ? new Date(contest.registration_start_datetime)
    : null;
  const regEnd = contest.registration_end_datetime
    ? new Date(contest.registration_end_datetime)
    : null;
  const now = new Date();

  const isLive =
    contest.status === "ongoing" || (now >= startDate && now <= endDate);
  const isPast = contest.status === "past" || now > endDate;
  const isSubmitted = ["submitted", "completed"].includes(
    contest.my_submission_status || "",
  );

  let regState: "not_started" | "open" | "late_entry" | "closed" = "open";
  if (regStart && now < regStart) regState = "not_started";
  else if (regEnd && now > regEnd) {
    regState = contest.allow_late_entry && now < endDate ? "late_entry" : "closed";
  } else if (isPast) {
    regState = "closed";
  }

  const isRegOpen = regState === "open" || regState === "late_entry";

  return (
    <div className="min-h-screen">
      {/* College / Department Eligibility Picker Modal */}
      {showCollegeModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-2 text-base font-semibold">
              <Building2 className="h-5 w-5 text-[#f7931e]" />
              Complete Academic Profile
            </div>
            <p className="text-xs text-muted-foreground">
              This contest has college or department eligibility criteria. Select yours to
              save to your profile and continue registration.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">College</label>
                <select
                  value={selectedCollege}
                  onChange={(e) => setSelectedCollege(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-border bg-background text-xs"
                >
                  <option value="">Select college</option>
                  {colleges.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Department</label>
                <select
                  value={selectedDept}
                  onChange={(e) => setSelectedDept(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-border bg-background text-xs"
                >
                  <option value="">Select department</option>
                  {departments.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCollegeModal(false)}
                className="px-3 py-1.5 rounded-md border border-border text-xs font-medium hover:bg-muted/40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingProfile || (!selectedCollege && !selectedDept)}
                onClick={handleSaveAcademicProfile}
                className="px-4 py-1.5 rounded-md bg-[#f7931e] text-white text-xs font-medium hover:bg-[#e07d0d] disabled:opacity-50"
              >
                {savingProfile ? "Saving..." : "Save & Register"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Student ID Modal */}
      {showStudentIdModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-2 text-base font-semibold">
              <IdCard className="h-5 w-5 text-[#f7931e]" />
              Student ID Required
            </div>
            <p className="text-xs text-muted-foreground">
              Enter your college/university roll number or student ID to register.
            </p>
            <input
              value={studentIdInput}
              onChange={(e) => setStudentIdInput(e.target.value)}
              placeholder="e.g. 21CS1042"
              className="w-full h-9 px-3 rounded-md border border-border bg-background text-xs"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowStudentIdModal(false)}
                className="px-3 py-1.5 rounded-md border border-border text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!studentIdInput.trim() || registering}
                onClick={() => attemptRegister({ student_id: studentIdInput.trim() })}
                className="px-4 py-1.5 rounded-md bg-[#f7931e] text-white text-xs font-medium hover:bg-[#e07d0d] disabled:opacity-50"
              >
                {registering ? "Submitting..." : "Confirm Registration"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Paid Contest Confirmation Modal */}
      {showPaymentModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-2 text-base font-semibold">
              <CreditCard className="h-5 w-5 text-[#f7931e]" />
              Paid Contest Entry
            </div>
            <p className="text-xs text-muted-foreground">
              Entry fee for <strong>{contest.title}</strong> is{" "}
              <strong className="text-foreground">₹{contest.amount || 0}</strong>.
            </p>
            {contest.require_student_id && (
              <div>
                <label className="block text-xs font-medium mb-1">Student ID</label>
                <input
                  value={studentIdInput}
                  onChange={(e) => setStudentIdInput(e.target.value)}
                  placeholder="Enter your student ID"
                  className="w-full h-9 px-3 rounded-md border border-border bg-background text-xs"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPaymentModal(false)}
                className="px-3 py-1.5 rounded-md border border-border text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={registering || (contest.require_student_id && !studentIdInput.trim())}
                onClick={() =>
                  attemptRegister({
                    payment_confirmed: true,
                    student_id: studentIdInput.trim() || undefined,
                  })
                }
                className="px-4 py-1.5 rounded-md bg-[#f7931e] text-white text-xs font-medium hover:bg-[#e07d0d] disabled:opacity-50"
              >
                {registering ? "Processing..." : `Confirm & Register (₹${contest.amount || 0})`}
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1200px] px-4 py-8 space-y-6">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Link
            to="/student/contests"
            className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Contests
          </Link>
          <span>/</span>
          <span className="text-foreground font-medium truncate">{contest.title}</span>
        </div>

        {/* Hero Banner */}
        <section className="rounded-xl border border-border bg-card p-6 md:p-8 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f7931e]/15 text-[#f7931e] px-2.5 py-0.5 text-[11px] font-semibold capitalize">
                <Trophy className="h-3 w-3" /> {contest.type} Contest
              </span>
              {isLive ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 text-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live Now
                </span>
              ) : (
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground capitalize">
                  {contest.status}
                </span>
              )}
              {contest.open_for_all_colleges && (
                <span className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground">
                  <Globe className="h-3 w-3" /> Open to All
                </span>
              )}
            </div>

            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">
              {contest.title}
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {contest.description ||
                `Compete in ${contest.title} organized by ${contest.organizer}.`}
            </p>
            <div className="text-xs text-muted-foreground">
              Organized by <span className="font-medium text-foreground">{contest.organizer}</span>
              {" · "}
              <span className="capitalize">{contest.difficulty}</span>
              {" · "}
              <span className="inline-flex items-center gap-1">
                <Users className="h-3.5 w-3.5" /> {contest.participants_count} registered
              </span>
            </div>
          </div>

          <div className="shrink-0 rounded-xl border border-border bg-muted/30 px-6 py-4 text-center min-w-[140px]">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
              {isPast ? "Ended" : "Ends On"}
            </div>
            <div className="text-3xl font-bold text-[#f7931e] mt-1">
              {endDate.getDate()}
            </div>
            <div className="text-sm font-semibold text-foreground">
              {endDate.toLocaleDateString("en-US", { month: "short", year: "numeric" })}
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Main Info */}
          <div className="lg:col-span-2 space-y-6">
            {contest.my_submission_status && (
              <div className="rounded-xl border border-[#f7931e]/30 bg-gradient-to-br from-[#f7931e]/5 via-card to-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BarChart3 className="h-4 w-4 text-[#f7931e]" />
                    <h2 className="text-sm font-semibold text-foreground">
                      Your Attempt Stats
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    {isSubmitted ? (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                          contest.my_submission_is_passed
                            ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/20"
                            : "bg-amber-500/10 text-amber-700 border-amber-500/20"
                        }`}
                      >
                        {contest.my_submission_is_passed ? "Passed" : "Completed"}
                      </span>
                    ) : (
                      <span className="rounded-full bg-blue-500/10 text-blue-700 border border-blue-500/20 px-2.5 py-0.5 text-[11px] font-semibold">
                        In Progress
                      </span>
                    )}
                    {isSubmitted && (
                      <Link
                        to="/student/contests/$contestId/analytics"
                        params={{ contestId: String(contest.id) }}
                        className="text-xs font-medium text-[#f7931e] hover:underline"
                      >
                        Full Report →
                      </Link>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">Score</div>
                    <div className="mt-1 text-xl font-bold text-foreground">
                      {contest.my_submission_marks ?? 0}
                      <span className="text-xs font-normal text-muted-foreground">
                        /{contest.total_marks ?? 100}
                      </span>
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">
                      {Math.round(
                        Math.min(
                          100,
                          ((contest.my_submission_marks ?? 0) /
                            (contest.total_marks || 100)) *
                            100,
                        ),
                      )}
                      % score
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">Rank</div>
                    <div className="mt-1 text-xl font-bold text-foreground">
                      {contest.my_submission_rank != null
                        ? `#${contest.my_submission_rank}`
                        : "—"}
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">
                      of {contest.attempted_count ?? contest.participants_count} attempted
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">
                      {isSubmitted ? "Correct" : "Answered"}
                    </div>
                    <div className="mt-1 text-xl font-bold text-foreground">
                      {isSubmitted
                        ? contest.my_submission_correct_count ?? 0
                        : contest.my_submission_answered_count ?? 0}
                      <span className="text-xs font-normal text-muted-foreground">
                        /{contest.my_submission_total_questions ?? contest.total_questions_count ?? 0}
                      </span>
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">
                      {contest.my_submission_answered_count ?? 0} answered
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">Time Taken</div>
                    <div className="mt-1 text-xl font-bold text-foreground">
                      {formatTimeSpent(contest.my_submission_time_spent)}
                    </div>
                    {contest.enable_proctoring && (
                      <div className="text-[10px] text-muted-foreground mt-0.5">
                        {contest.my_submission_violations ?? 0} violations
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {contest.instructions && (
              <div className="rounded-xl border border-border bg-card p-6">
                <h2 className="text-sm font-semibold text-[#f7931e] mb-2">
                  Instructions & Rules
                </h2>
                <p className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed">
                  {contest.instructions}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border bg-card p-4 flex items-start gap-3">
                <Target className="h-4 w-4 text-[#f7931e] mt-0.5 shrink-0" />
                <div>
                  <div className="text-xs font-semibold">Eligibility</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {contest.open_for_all_colleges && contest.open_for_all_departments
                      ? "Open to all colleges and departments."
                      : "Restricted to selected colleges/departments."}
                  </p>
                  {!contest.open_for_all_colleges &&
                    (contest.allowed_colleges_details || []).length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {contest.allowed_colleges_details!.map((c) => (
                          <span
                            key={c.id}
                            className="px-2 py-0.5 rounded bg-muted text-[10px] text-foreground"
                          >
                            {c.name}
                          </span>
                        ))}
                      </div>
                    )}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-4 flex items-start gap-3">
                <Calendar className="h-4 w-4 text-[#f7931e] mt-0.5 shrink-0" />
                <div>
                  <div className="text-xs font-semibold">Schedule</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Starts: {startDate.toLocaleString()}
                    <br />
                    Ends: {endDate.toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-4 flex items-start gap-3">
                <Timer className="h-4 w-4 text-[#f7931e] mt-0.5 shrink-0" />
                <div>
                  <div className="text-xs font-semibold">Duration & Scoring</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {contest.duration || 60} minutes · Total {contest.total_marks ?? 100} marks
                    (Pass: {contest.passing_marks ?? 60})
                    {contest.total_questions_count
                      ? ` · ${contest.total_questions_count} questions`
                      : ""}
                  </p>
                  {contest.questions_breakdown && contest.total_questions_count ? (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {contest.questions_breakdown.lab > 0 && (
                        <span className="px-2 py-0.5 rounded bg-muted text-[10px] text-foreground">
                          {contest.questions_breakdown.lab} Engineering Lab
                        </span>
                      )}
                      {contest.questions_breakdown.knowledge > 0 && (
                        <span className="px-2 py-0.5 rounded bg-muted text-[10px] text-foreground">
                          {contest.questions_breakdown.knowledge} Knowledge Assessment
                        </span>
                      )}
                      {contest.questions_breakdown.system_design > 0 && (
                        <span className="px-2 py-0.5 rounded bg-muted text-[10px] text-foreground">
                          {contest.questions_breakdown.system_design} System Design
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-4 flex items-start gap-3">
                <ShieldCheck className="h-4 w-4 text-[#f7931e] mt-0.5 shrink-0" />
                <div>
                  <div className="text-xs font-semibold">Proctoring & Window</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {contest.enable_proctoring
                      ? `Proctoring enabled (Max ${contest.tab_switch_threshold ?? 3} tab switches, ${contest.violation_threshold ?? 5} violations)`
                      : "Standard unproctored mode"}
                  </p>
                </div>
              </div>
            </div>

            <ContestLeaderboard
              contestId={String(contest.id)}
              contestTitle={contest.title}
            />
          </div>

          {/* Action Sidebar */}
          <aside className="rounded-xl border border-border bg-card p-6 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium">
                Prize Pool
              </span>
              {!isPast && (
                <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-[10px] font-medium text-foreground">
                  <Clock className="h-3 w-3 text-[#f7931e]" />
                  {getCountdown(isLive ? endDate : startDate)}
                </span>
              )}
            </div>

            <div className="text-2xl font-bold text-foreground">
              {contest.prize || "Certificate & Leaderboard"}
            </div>

            <div className="rounded-lg border border-border/70 bg-muted/20 p-3 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Entry Fee</span>
                <span className="font-medium">
                  {contest.payment_type === "paid" ? `₹${contest.amount || 0}` : "Free"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Registration</span>
                <span
                  className={`font-medium ${
                    regState === "closed" ? "text-rose-500" : "text-emerald-600"
                  }`}
                >
                  {regState === "open"
                    ? "Open"
                    : regState === "late_entry"
                    ? "Late Entry Open"
                    : regState === "not_started"
                    ? "Opens Soon"
                    : "Closed"}
                </span>
              </div>
              {contest.require_student_id && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Student ID</span>
                  <span className="font-medium">Required</span>
                </div>
              )}
            </div>

            {isSubmitted ? (
              <Link
                to="/student/contests/$contestId/analytics"
                params={{ contestId: String(contest.id) }}
                className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#f7931e] hover:bg-[#e07d0d] px-4 py-2.5 text-xs font-semibold text-white transition-colors"
              >
                <BarChart3 className="h-4 w-4" />
                View My Analytics ({contest.my_submission_marks ?? 0} pts)
              </Link>
            ) : contest.is_registered ? (
              isLive ? (
                <button
                  type="button"
                  onClick={() =>
                    navigate({
                      to: "/student/contests/$contestId/attempt",
                      params: { contestId: String(contest.id) },
                    })
                  }
                  className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors"
                >
                  <Play className="h-4 w-4" />
                  {contest.my_submission_status === "in_progress"
                    ? "Resume Contest"
                    : "Enter Contest"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled
                  className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-muted px-4 py-2.5 text-xs font-semibold text-muted-foreground cursor-not-allowed"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  Registered · Starts in {getCountdown(startDate)}
                </button>
              )
            ) : !isPast ? (
              <button
                type="button"
                disabled={!isRegOpen || registering}
                onClick={handleRegisterClick}
                className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#f7931e] hover:bg-[#e07d0d] px-4 py-2.5 text-xs font-semibold text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {registering ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Registering...
                  </>
                ) : regState === "late_entry" ? (
                  <>
                    <Zap className="h-4 w-4" /> Register (Late Entry)
                  </>
                ) : regState === "not_started" ? (
                  "Registration Opens Soon"
                ) : regState === "closed" ? (
                  "Registration Closed"
                ) : (
                  "Register Now"
                )}
              </button>
            ) : (
              <div className="rounded-md bg-muted px-4 py-2.5 text-center text-xs font-medium text-muted-foreground">
                Contest Ended
              </div>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}

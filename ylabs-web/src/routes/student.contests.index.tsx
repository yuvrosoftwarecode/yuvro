import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Calendar,
  Check,
  ChevronRight,
  Clock,
  GraduationCap,
  Loader2,
  Medal,
  Play,
  Search,
  Target,
  TrendingUp,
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
} from "@/services/contestService";

export const Route = createFileRoute("/student/contests/")({
  component: StudentContestsPage,
});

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

function getRegistrationInfo(contest: BackendContest) {
  const now = new Date();
  const regStart = contest.registration_start_datetime
    ? new Date(contest.registration_start_datetime)
    : null;
  const regEnd = contest.registration_end_datetime
    ? new Date(contest.registration_end_datetime)
    : null;
  const endDate = contest.end_datetime ? new Date(contest.end_datetime) : null;

  if (regStart && now < regStart) {
    return { state: "not_started" as const, shortMessage: `Opens in ${getCountdown(regStart)}` };
  }
  if (regEnd && now > regEnd) {
    if (contest.allow_late_entry && endDate && now < endDate) {
      return { state: "late_entry" as const, shortMessage: `Late Entry · ${getCountdown(endDate)}` };
    }
    return { state: "closed" as const, shortMessage: "Registration closed" };
  }
  return {
    state: "open" as const,
    shortMessage: regEnd ? `Closes in ${getCountdown(regEnd)}` : "Registration open",
  };
}

function difficultyBadgeClass(diff?: string) {
  switch ((diff || "").toLowerCase()) {
    case "easy":
      return "bg-emerald-500/10 text-emerald-600 border-emerald-500/20";
    case "hard":
      return "bg-rose-500/10 text-rose-600 border-rose-500/20";
    default:
      return "bg-amber-500/10 text-amber-600 border-amber-500/20";
  }
}

function TypeIcon({ type }: { type?: string }) {
  switch ((type || "").toLowerCase()) {
    case "college":
      return <GraduationCap className="h-4 w-4 text-[#f7931e]" />;
    case "weekly":
      return <Zap className="h-4 w-4 text-[#f7931e]" />;
    case "company":
      return <Building2 className="h-4 w-4 text-[#f7931e]" />;
    default:
      return <Trophy className="h-4 w-4 text-[#f7931e]" />;
  }
}

function StudentContestsPage() {
  const navigate = useNavigate();
  const [contests, setContests] = useState<BackendContest[]>([]);
  const [colleges, setColleges] = useState<CollegeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [registeringId, setRegisteringId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<"all" | "past" | "my">("all");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");
  const [selectedType, setSelectedType] = useState<string>("all");
  const [selectedCollege, setSelectedCollege] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const loadData = async () => {
    setLoading(true);
    try {
      const [contestList, collegeList] = await Promise.all([
        contestService.getAllContests(),
        contestService.getColleges("approved").catch(() => []),
      ]);
      setContests(contestList);
      setColleges(collegeList);
    } catch (err: any) {
      toast.error(extractContestApiError(err, "Failed to load contests"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const normalizedContests = useMemo(() => {
    const now = Date.now();
    return contests.map((c) => {
      const start = new Date(c.start_datetime).getTime();
      const end = new Date(c.end_datetime).getTime();
      let status = c.status;
      if (status === "upcoming" && now >= start && now <= end) status = "ongoing";
      else if (status !== "past" && now > end) status = "past";
      return { ...c, status };
    });
  }, [contests]);

  const filteredContests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedContests.filter((c) => {
      if (activeTab === "past" && c.status !== "past") return false;
      if (activeTab === "my" && !c.is_registered && !c.my_submission_status) return false;
      if (selectedStatus !== "all" && c.status !== selectedStatus) return false;
      if (selectedType !== "all" && c.type !== selectedType) return false;
      if (
        selectedCollege !== "all" &&
        !c.open_for_all_colleges &&
        !(c.allowed_colleges || []).map(String).includes(selectedCollege)
      ) {
        return false;
      }
      if (
        q &&
        !c.title.toLowerCase().includes(q) &&
        !(c.organizer || "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [
    normalizedContests,
    activeTab,
    selectedStatus,
    selectedType,
    selectedCollege,
    searchQuery,
  ]);

  const featuredContests = useMemo(
    () => normalizedContests.filter((c) => c.status !== "past").slice(0, 6),
    [normalizedContests],
  );

  const leaderboardContest = useMemo(
    () =>
      normalizedContests.find((c) => c.status === "ongoing") ||
      normalizedContests.find((c) => c.status === "past") ||
      normalizedContests[0],
    [normalizedContests],
  );

  const stats = useMemo(() => {
    const submitted = normalizedContests.filter((c) =>
      ["submitted", "completed"].includes(c.my_submission_status || ""),
    );
    const attempted = normalizedContests.filter(
      (c) => c.my_submission_status != null,
    );
    const passed = submitted.filter((c) => c.my_submission_is_passed === true);
    const avgScorePct =
      submitted.length > 0
        ? Math.round(
            submitted.reduce((acc, c) => {
              const total = c.total_marks || 100;
              const marks = c.my_submission_marks ?? 0;
              return acc + Math.min(100, (marks / total) * 100);
            }, 0) / submitted.length,
          )
        : 0;
    return {
      joined: normalizedContests.filter((c) => c.is_registered).length,
      upcoming: normalizedContests.filter((c) => c.status === "upcoming").length,
      live: normalizedContests.filter((c) => c.status === "ongoing").length,
      total: normalizedContests.length,
      attempted: attempted.length,
      completed: submitted.length,
      passed: passed.length,
      avgScorePct,
    };
  }, [normalizedContests]);

  const handleQuickRegister = async (contest: BackendContest, e: React.MouseEvent) => {
    e.stopPropagation();
    if (contest.require_student_id || contest.payment_type === "paid") {
      navigate({ to: "/student/contests/$contestId", params: { contestId: String(contest.id) } });
      return;
    }
    setRegisteringId(String(contest.id));
    try {
      const res = await contestService.registerContest(String(contest.id));
      if (res.is_late_entry && res.remaining_time_minutes) {
        toast.success(
          `Registered! Late Entry: ${res.remaining_time_minutes} minutes remaining`,
        );
      } else {
        toast.success("Successfully registered!");
      }
      loadData();
    } catch (err: any) {
      const code = err?.details?.code;
      if (
        code === "missing_college" ||
        code === "missing_department" ||
        code === "missing_student_id"
      ) {
        toast.info(extractContestApiError(err, "Additional details required"));
        navigate({
          to: "/student/contests/$contestId",
          params: { contestId: String(contest.id) },
        });
      } else {
        toast.error(extractContestApiError(err, "Failed to register"));
      }
    } finally {
      setRegisteringId(null);
    }
  };

  return (
    <div className="min-h-screen">
      <main className="mx-auto max-w-[1200px] px-4 py-8 space-y-8">
        {/* Header */}
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
              <Trophy className="h-6 w-6 text-[#f7931e]" />
              Contests
            </h1>
            <p className="text-xs text-muted-foreground mt-1">
              Compete with peers, test your engineering skills, and climb the leaderboard.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs">
              <Trophy className="h-3.5 w-3.5 text-[#f7931e]" />
              <span className="font-semibold">{stats.joined}</span>
              <span className="text-muted-foreground">Joined</span>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs">
              <Calendar className="h-3.5 w-3.5 text-blue-500" />
              <span className="font-semibold">{stats.upcoming}</span>
              <span className="text-muted-foreground">Upcoming</span>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs">
              <Target className="h-3.5 w-3.5 text-emerald-500" />
              <span className="font-semibold">{stats.total}</span>
              <span className="text-muted-foreground">Total</span>
            </div>
            {stats.attempted > 0 && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1.5 text-xs">
                <Medal className="h-3.5 w-3.5 text-emerald-600" />
                <span className="font-semibold text-emerald-700">{stats.completed}</span>
                <span className="text-emerald-700/80">Completed</span>
                {stats.completed > 0 && (
                  <>
                    <span className="text-emerald-700/40">·</span>
                    <span className="font-semibold text-emerald-700">{stats.avgScorePct}% avg</span>
                  </>
                )}
              </div>
            )}
            <Link
              to="/student/contest-analytics"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#f7931e] hover:bg-[#e07d0d] px-3.5 py-1.5 text-xs font-medium text-white shadow-xs transition-colors"
            >
              <TrendingUp className="h-3.5 w-3.5" />
              Analytics & Feedback
            </Link>
          </div>
        </div>

        {/* Featured live / upcoming strip */}
        {featuredContests.length > 0 && (
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Featured & Upcoming
              </h2>
              <span className="text-xs text-muted-foreground">
                {featuredContests.length} active
              </span>
            </div>
            <div className="-mx-4 px-4 overflow-x-auto scrollbar-thin">
              <div className="flex gap-4 pb-2 items-stretch">
                {featuredContests.map((contest) => {
                  const regInfo = getRegistrationInfo(contest);
                  const startDate = new Date(contest.start_datetime);
                  const isSubmitted = ["submitted", "completed"].includes(
                    contest.my_submission_status || "",
                  );
                  return (
                    <div
                      key={contest.id}
                      onClick={() =>
                        navigate({
                          to: "/student/contests/$contestId",
                          params: { contestId: String(contest.id) },
                        })
                      }
                      className="w-[300px] shrink-0 rounded-xl border border-border bg-card p-5 flex flex-col justify-between cursor-pointer hover:border-[#f7931e]/50 transition-colors"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="h-8 w-8 rounded-lg bg-[#f7931e]/10 flex items-center justify-center shrink-0">
                            <TypeIcon type={contest.type} />
                          </div>
                          {contest.status === "ongoing" ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-600">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              LIVE
                            </span>
                          ) : (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground capitalize">
                              {contest.status}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-3 text-sm font-semibold text-foreground line-clamp-1">
                          {contest.title}
                        </h3>
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">
                          {contest.organizer}
                        </p>
                        <div className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span>
                            {startDate.toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                            })}
                          </span>
                          <span>·</span>
                          <span className="text-[#f7931e] font-medium inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {contest.status === "ongoing"
                              ? "In progress"
                              : getCountdown(startDate)}
                          </span>
                        </div>
                        <div
                          className={`mt-1.5 text-[11px] font-medium ${
                            regInfo.state === "closed"
                              ? "text-rose-500"
                              : "text-emerald-600"
                          }`}
                        >
                          {regInfo.shortMessage}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isSubmitted) {
                            navigate({
                              to: "/student/contests/$contestId/analytics",
                              params: { contestId: String(contest.id) },
                            });
                          } else if (contest.is_registered && contest.status === "ongoing") {
                            navigate({
                              to: "/student/contests/$contestId/attempt",
                              params: { contestId: String(contest.id) },
                            });
                          } else if (!contest.is_registered && regInfo.state !== "closed" && regInfo.state !== "not_started") {
                            handleQuickRegister(contest, e);
                          } else {
                            navigate({
                              to: "/student/contests/$contestId",
                              params: { contestId: String(contest.id) },
                            });
                          }
                        }}
                        disabled={registeringId === String(contest.id)}
                        className="mt-4 w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-[#f7931e] hover:bg-[#e07d0d] px-3 py-1.5 text-xs font-medium text-white transition-colors disabled:opacity-60"
                      >
                        {registeringId === String(contest.id) ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isSubmitted ? (
                          "View Analytics"
                        ) : contest.is_registered ? (
                          contest.status === "ongoing" ? (
                            <>
                              <Play className="h-3.5 w-3.5" /> Enter Contest
                            </>
                          ) : (
                            <>
                              <Check className="h-3.5 w-3.5" /> Registered
                            </>
                          )
                        ) : regInfo.state === "open" || regInfo.state === "late_entry" ? (
                          regInfo.state === "late_entry" ? "Late Entry" : "Register Now"
                        ) : (
                          "View Details"
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* Filter & Tabs bar */}
        <div className="space-y-3">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="inline-flex rounded-lg border border-border bg-card p-1 w-fit">
              {[
                { key: "all" as const, label: "All Contests" },
                { key: "past" as const, label: "Past Contests" },
                { key: "my" as const, label: "My Contests" },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key)}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    activeTab === t.key
                      ? "bg-[#f7931e] text-white"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search contests..."
                  className="h-9 pl-8 pr-3 rounded-md border border-border bg-card text-xs focus:outline-none focus:ring-1 focus:ring-[#f7931e] w-56"
                />
              </div>

              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="h-9 px-2.5 rounded-md border border-border bg-card text-xs"
              >
                <option value="all">All Status</option>
                <option value="upcoming">Upcoming</option>
                <option value="ongoing">Ongoing</option>
                <option value="past">Past</option>
              </select>

              <select
                value={selectedType}
                onChange={(e) => {
                  setSelectedType(e.target.value);
                  if (e.target.value !== "college") setSelectedCollege("all");
                }}
                className="h-9 px-2.5 rounded-md border border-border bg-card text-xs"
              >
                <option value="all">All Types</option>
                <option value="company">Company</option>
                <option value="college">College</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>

              {selectedType === "college" && colleges.length > 0 && (
                <select
                  value={selectedCollege}
                  onChange={(e) => setSelectedCollege(e.target.value)}
                  className="h-9 px-2.5 rounded-md border border-border bg-card text-xs max-w-[200px]"
                >
                  <option value="all">All Colleges</option>
                  {colleges.map((col) => (
                    <option key={col.id} value={String(col.id)}>
                      {col.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        {/* Main Content + Sidebar */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-6 items-start">
          <div>
            {loading ? (
              <div className="rounded-xl border border-border bg-card p-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin text-[#f7931e]" />
                Loading contests...
              </div>
            ) : filteredContests.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card/50 p-12 text-center">
                <Trophy className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
                <p className="text-sm font-medium text-foreground">No contests found</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Try adjusting your filters or search query.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="hidden sm:grid grid-cols-12 gap-4 px-5 py-3 bg-muted/30 border-b border-border/60 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <div className="col-span-6">Contest</div>
                  <div className="col-span-2 text-center">Date</div>
                  <div className="col-span-2 text-center">Participants</div>
                  <div className="col-span-2 text-right">Action</div>
                </div>
                <div className="divide-y divide-border/50">
                  {filteredContests.map((contest) => {
                    const regInfo = getRegistrationInfo(contest);
                    const startDate = new Date(contest.start_datetime);
                    const isSubmitted = ["submitted", "completed"].includes(
                      contest.my_submission_status || "",
                    );
                    return (
                      <div
                        key={contest.id}
                        onClick={() =>
                          navigate({
                            to: "/student/contests/$contestId",
                            params: { contestId: String(contest.id) },
                          })
                        }
                        className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center px-5 py-4 hover:bg-muted/20 cursor-pointer transition-colors"
                      >
                        <div className="sm:col-span-6 flex items-center gap-3.5 min-w-0">
                          <div className="h-10 w-10 rounded-lg bg-[#f7931e]/10 flex items-center justify-center shrink-0">
                            <TypeIcon type={contest.type} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm font-semibold text-foreground truncate">
                                {contest.title}
                              </h3>
                              {contest.status === "ongoing" && (
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-600 shrink-0">
                                  LIVE
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="truncate">{contest.organizer}</span>
                              <span>·</span>
                              <span className="capitalize">{contest.type}</span>
                              <span
                                className={`px-1.5 py-0.2 rounded border capitalize text-[10px] ${difficultyBadgeClass(
                                  contest.difficulty,
                                )}`}
                              >
                                {contest.difficulty}
                              </span>
                              <span
                                className={`px-1.5 py-0.2 rounded border text-[10px] ${
                                  contest.open_for_all_colleges !== false
                                    ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/20"
                                    : "bg-sky-500/10 text-sky-700 border-sky-500/20"
                                }`}
                              >
                                {contest.open_for_all_colleges !== false
                                  ? "Public"
                                  : "College Only"}
                              </span>
                              {contest.total_questions_count ? (
                                <span className="px-1.5 py-0.2 rounded border border-border bg-muted/40 text-[10px] text-foreground">
                                  {contest.total_questions_count} Qs
                                </span>
                              ) : null}
                              {isSubmitted ? (
                                <span
                                  className={`px-1.5 py-0.2 rounded border text-[10px] font-semibold ${
                                    contest.my_submission_is_passed
                                      ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/20"
                                      : "bg-amber-500/10 text-amber-700 border-amber-500/20"
                                  }`}
                                >
                                  Score: {contest.my_submission_marks ?? 0}/{contest.total_marks ?? 100}
                                  {contest.my_submission_rank != null
                                    ? ` · #${contest.my_submission_rank}`
                                    : ""}
                                </span>
                              ) : contest.my_submission_status === "in_progress" ? (
                                <span className="px-1.5 py-0.2 rounded border border-blue-500/20 bg-blue-500/10 text-[10px] font-semibold text-blue-700">
                                  In Progress
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        <div className="sm:col-span-2 text-left sm:text-center text-xs">
                          <div className="font-medium text-foreground">
                            {startDate.toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                            })}
                          </div>
                          {contest.status !== "past" && (
                            <div
                              className={`text-[10px] mt-0.5 ${
                                regInfo.state === "closed"
                                  ? "text-rose-500"
                                  : "text-emerald-600"
                              }`}
                            >
                              {regInfo.shortMessage}
                            </div>
                          )}
                        </div>

                        <div className="sm:col-span-2 flex items-center sm:justify-center gap-1 text-xs text-muted-foreground">
                          <Users className="h-3.5 w-3.5" />
                          <span>{contest.participants_count}</span>
                        </div>

                        <div className="sm:col-span-2 flex justify-start sm:justify-end">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isSubmitted) {
                                navigate({
                                  to: "/student/contests/$contestId/analytics",
                                  params: { contestId: String(contest.id) },
                                });
                              } else {
                                navigate({
                                  to: "/student/contests/$contestId",
                                  params: { contestId: String(contest.id) },
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-card hover:border-[#f7931e] hover:text-[#f7931e] px-3 py-1.5 text-xs font-medium transition-colors"
                          >
                            {isSubmitted ? "Analytics" : "View"}
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <aside className="space-y-4">
            {leaderboardContest && (
              <ContestLeaderboard
                contestId={String(leaderboardContest.id)}
                contestTitle={leaderboardContest.title}
              />
            )}

            <div className="rounded-xl border border-border bg-card p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Medal className="h-4 w-4 text-[#f7931e]" />
                Your Stats
              </div>
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Contests Joined</span>
                  <span className="font-semibold text-foreground">{stats.joined}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Attempted</span>
                  <span className="font-semibold text-foreground">{stats.attempted}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Completed</span>
                  <span className="font-semibold text-emerald-600">{stats.completed}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Passed</span>
                  <span className="font-semibold text-emerald-600">{stats.passed}</span>
                </div>
                {stats.completed > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Average Score</span>
                    <span className="font-semibold text-[#f7931e]">{stats.avgScorePct}%</span>
                  </div>
                )}
                <div className="pt-2 border-t border-border/60 flex items-center justify-between">
                  <span className="text-muted-foreground">Live Now</span>
                  <span className="font-semibold text-emerald-600">{stats.live}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Upcoming</span>
                  <span className="font-semibold text-blue-600">{stats.upcoming}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Total Available</span>
                  <span className="font-semibold text-foreground">{stats.total}</span>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}

import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Clock,
  Loader2,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";
import {
  contestService,
  extractContestApiError,
  type BackendContest,
} from "@/services/contestService";

export const Route = createFileRoute("/student/contest-analytics")({
  component: StudentContestAnalyticsListPage,
});

function StudentContestAnalyticsListPage() {
  const navigate = useNavigate();
  const [contests, setContests] = useState<BackendContest[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    contestService
      .getAllContests()
      .then((list) => {
        if (!active) return;
        const attempted = list.filter((c) => c.my_submission_status != null);
        attempted.sort((a, b) => {
          const order: Record<string, number> = { past: 0, ongoing: 1, upcoming: 2 };
          return (order[a.status] ?? 3) - (order[b.status] ?? 3);
        });
        setContests(attempted);
      })
      .catch((err) => {
        if (active) toast.error(extractContestApiError(err, "Failed to load contest analytics"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen">
      <main className="mx-auto max-w-[1200px] px-4 py-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <Link
              to="/student/contests"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground mb-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Contests
            </Link>
            <h1 className="text-2xl font-semibold flex items-center gap-2">
              <BarChart3 className="h-6 w-6 text-[#f7931e]" />
              Contest Analytics & Feedback
            </h1>
            <p className="text-xs text-muted-foreground mt-1">
              Review your performance breakdown, rankings, and AI insights across attempted contests.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Attempted Contests</span>
              <Trophy className="h-4 w-4 text-[#f7931e]" />
            </div>
            <div className="mt-2 text-2xl font-bold">{contests.length}</div>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Submitted</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-2 text-2xl font-bold">
              {
                contests.filter((c) =>
                  ["submitted", "completed"].includes(c.my_submission_status || ""),
                ).length
              }
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>In Progress</span>
              <Clock className="h-4 w-4 text-blue-500" />
            </div>
            <div className="mt-2 text-2xl font-bold">
              {contests.filter((c) => c.my_submission_status === "in_progress").length}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Average Score</span>
              <BarChart3 className="h-4 w-4 text-purple-500" />
            </div>
            <div className="mt-2 text-2xl font-bold">
              {(() => {
                const done = contests.filter((c) =>
                  ["submitted", "completed"].includes(c.my_submission_status || ""),
                );
                if (done.length === 0) return "—";
                const avg = Math.round(
                  done.reduce(
                    (acc, c) =>
                      acc +
                      Math.min(
                        100,
                        ((c.my_submission_marks ?? 0) / (c.total_marks || 100)) * 100,
                      ),
                    0,
                  ) / done.length,
                );
                return `${avg}%`;
              })()}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-[#f7931e]" />
          </div>
        ) : contests.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card/50 p-12 text-center space-y-3">
            <BarChart3 className="h-10 w-10 text-muted-foreground/40 mx-auto" />
            <p className="text-sm font-medium">No attempted contests yet</p>
            <p className="text-xs text-muted-foreground">
              Participate in a contest to unlock personalized analytics and reports.
            </p>
            <Link
              to="/student/contests"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#f7931e] text-white px-4 py-2 text-xs font-medium hover:bg-[#e07d0d]"
            >
              Browse Contests
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {contests.map((c) => (
              <div
                key={c.id}
                onClick={() =>
                  navigate({
                    to: "/student/contests/$contestId/analytics",
                    params: { contestId: String(c.id) },
                  })
                }
                className="rounded-xl border border-border bg-card p-5 hover:border-[#f7931e]/60 cursor-pointer transition-colors flex items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold truncate">{c.title}</h3>
                    <span className="rounded bg-muted px-2 py-0.5 text-[10px] font-medium capitalize">
                      {c.my_submission_status?.replace("_", " ")}
                    </span>
                    {c.my_submission_is_passed != null && (
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                          c.my_submission_is_passed
                            ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700"
                            : "border-amber-500/20 bg-amber-500/10 text-amber-700"
                        }`}
                      >
                        {c.my_submission_is_passed ? "Passed" : "Not Passed"}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {c.organizer} · Score: {c.my_submission_marks ?? 0}/{c.total_marks ?? 100}
                    {c.my_submission_rank != null ? ` · Rank #${c.my_submission_rank}` : ""}
                    {c.my_submission_correct_count != null
                      ? ` · ${c.my_submission_correct_count}/${c.my_submission_total_questions ?? c.total_questions_count ?? 0} correct`
                      : ""}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#f7931e] shrink-0">
                  View Report <ChevronRight className="h-4 w-4" />
                </span>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

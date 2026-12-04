import { createFileRoute, Link } from "@tanstack/react-router";
import { AdminShell, Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Download,
  Loader2,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Trophy,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { contestService, extractContestApiError } from "@/services/contestService";

export const Route = createFileRoute("/admin/contests/$id/student-analytics/$userId")({
  component: StudentContestAnalyticsPage,
});

function StudentContestAnalyticsPage() {
  const { id, userId } = Route.useParams();
  const [analytics, setAnalytics] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    contestService
      .getStudentAnalytics(id, true, userId)
      .then((data) => {
        if (active) setAnalytics(data);
      })
      .catch((err) => {
        if (active) setError(extractContestApiError(err, "Failed to load student analytics"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, userId]);

  if (loading) {
    return (
      <AdminShell title="Student Analytics" breadcrumb={["Developer", "Contests", "Student Analytics"]}>
        <div className="py-16 flex justify-center text-neutral-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </AdminShell>
    );
  }

  if (error || !analytics) {
    return (
      <AdminShell
        title="Student Analytics"
        breadcrumb={["Developer", "Contests", "Student Analytics"]}
        right={
          <Link
            to="/admin/contests/$id/analytics"
            params={{ id }}
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Analytics
          </Link>
        }
      >
        <div className="p-6 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error || "Analytics unavailable."}</span>
        </div>
      </AdminShell>
    );
  }

  const {
    contest_info,
    performance_overview,
    topic_performance = [],
    difficulty_analysis,
    time_analysis,
    ai_insights,
    question_breakdown = [],
    behavioral_insights,
    submission_details,
  } = analytics;

  const topPercentage =
    performance_overview?.percentile > 0 ? 100 - (performance_overview?.percentile || 0) : null;

  const topicChartData = topic_performance.map((t: any) => ({
    topic: t.topic,
    score: t.score_percentage,
    average: t.contest_avg_percentage,
  }));

  const difficultyChartData = [
    {
      name: "Easy",
      correct: difficulty_analysis?.easy?.correct || 0,
      incorrect: (difficulty_analysis?.easy?.total || 0) - (difficulty_analysis?.easy?.correct || 0),
    },
    {
      name: "Medium",
      correct: difficulty_analysis?.medium?.correct || 0,
      incorrect:
        (difficulty_analysis?.medium?.total || 0) - (difficulty_analysis?.medium?.correct || 0),
    },
    {
      name: "Hard",
      correct: difficulty_analysis?.hard?.correct || 0,
      incorrect: (difficulty_analysis?.hard?.total || 0) - (difficulty_analysis?.hard?.correct || 0),
    },
  ];

  return (
    <AdminShell
      title="Student Contest Analytics"
      breadcrumb={["Developer", "Contests", "Student Analytics"]}
      right={
        <div className="flex items-center gap-2 print:hidden">
          <Link
            to="/admin/contests/$id/analytics"
            params={{ id }}
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Analytics
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="text-xs px-3.5 py-1.5 rounded-lg bg-[#f7931e] text-white hover:bg-[#e07d0d] font-medium inline-flex items-center gap-1.5 shadow-xs"
          >
            <Download className="h-3.5 w-3.5" /> Download PDF
          </button>
        </div>
      }
    >
      {/* Banner */}
      <div className="rounded-xl bg-[#f7931e] text-white p-6 mb-6">
        <div className="text-white/80 text-[11px] font-semibold uppercase tracking-wider mb-1">
          Contest Performance Report
        </div>
        <h2 className="text-2xl font-bold">{contest_info?.title || "Contest Analytics"}</h2>
        <div className="flex flex-wrap gap-2 mt-3">
          <span className="px-2 py-0.5 rounded bg-white/20 text-xs">
            Score: {performance_overview?.score}/{performance_overview?.max_score}
          </span>
          <span className="px-2 py-0.5 rounded bg-white/20 text-xs">
            Rank: {performance_overview?.rank != null ? `#${performance_overview.rank}` : "—"}
          </span>
          {topPercentage != null && (
            <span className="px-2 py-0.5 rounded bg-white/20 text-xs">
              Top {topPercentage.toFixed(0)}%
            </span>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <KpiCard
          label="Score"
          value={`${performance_overview?.percentage?.toFixed(1) ?? 0}%`}
          delta={`${performance_overview?.score}/${performance_overview?.max_score}`}
          icon={Trophy}
        />
        <KpiCard
          label="Rank"
          value={performance_overview?.rank != null ? `#${performance_overview.rank}` : "—"}
          delta={`of ${performance_overview?.total_participants ?? 0} participants`}
          icon={Target}
        />
        <KpiCard
          label="Percentile"
          value={`${performance_overview?.percentile?.toFixed(1) ?? 0}%`}
          icon={TrendingUp}
        />
        <KpiCard
          label="Time Taken"
          value={`${
            (time_analysis?.total_time_minutes > 0
              ? time_analysis?.total_time_minutes
              : performance_overview?.time_taken_minutes
            )?.toFixed(0) ?? 0
          }m`}
          delta={`of ${time_analysis?.allocated_time_minutes ?? 0}m`}
          icon={Clock}
        />
      </div>

      <div className="space-y-6">
        {ai_insights && !ai_insights.error && (
          <Panel title="AI-Powered Insights" action={<Sparkles className="h-4 w-4 text-[#f7931e]" />}>
            <div className="space-y-3 text-xs">
              {ai_insights.why_this_result && (
                <div className="p-3.5 rounded-lg bg-orange-50 border border-orange-200/70">
                  <div className="font-semibold text-[#f7931e] mb-1">Why This Result?</div>
                  <p className="text-neutral-800 leading-relaxed">{ai_insights.why_this_result}</p>
                </div>
              )}
              {ai_insights.motivational_message && (
                <div className="p-3 rounded-lg bg-neutral-50 border border-border italic text-neutral-700">
                  {ai_insights.motivational_message}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {ai_insights.strengths?.length > 0 && (
                  <div className="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200/70">
                    <div className="font-semibold text-emerald-800 mb-1.5">Strengths</div>
                    <ul className="space-y-1 text-neutral-700">
                      {ai_insights.strengths.map((s: string, idx: number) => (
                        <li key={idx}>✓ {s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {ai_insights.weaknesses?.length > 0 && (
                  <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200/70">
                    <div className="font-semibold text-amber-800 mb-1.5">Areas Needing Work</div>
                    <ul className="space-y-1 text-neutral-700">
                      {ai_insights.weaknesses.map((w: string, idx: number) => (
                        <li key={idx}>→ {w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </Panel>
        )}

        {/* Charts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Panel title="Topic-wise Performance">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={topicChartData}>
                <XAxis dataKey="topic" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="score" fill="#f7931e" name="Score %" />
                <Bar dataKey="average" fill="#94a3b8" name="Contest Avg %" />
              </BarChart>
            </ResponsiveContainer>
          </Panel>

          <Panel title="Difficulty Breakdown">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={difficultyChartData}>
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="correct" stackId="a" fill="#22c55e" name="Correct" />
                <Bar dataKey="incorrect" stackId="a" fill="#ef4444" name="Incorrect" />
              </BarChart>
            </ResponsiveContainer>
          </Panel>
        </div>

        {/* Question Breakdown */}
        {question_breakdown.length > 0 && (
          <Panel title="Per-Question Breakdown">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Question</th>
                    <th className="text-center font-medium px-3 py-2.5">Topic</th>
                    <th className="text-center font-medium px-3 py-2.5">Difficulty</th>
                    <th className="text-center font-medium px-3 py-2.5">Marks</th>
                    <th className="text-center font-medium px-3 py-2.5">Answer</th>
                    <th className="text-center font-medium px-3 py-2.5">Time</th>
                    <th className="text-center font-medium px-3 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {question_breakdown.map((q: any, idx: number) => (
                    <tr key={idx} className="border-t border-border/40">
                      <td className="px-3 py-2.5 font-medium text-neutral-900 max-w-[220px] truncate">
                        {q.title}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Badge tone="muted">{q.topic}</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Badge tone="primary">{q.difficulty}</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-center font-semibold text-[#f7931e]">
                        {q.marks_obtained}/{q.max_marks}
                      </td>
                      <td className="px-3 py-2.5 text-center text-neutral-600 max-w-[140px] truncate">
                        {q.student_answer != null
                          ? Array.isArray(q.student_answer)
                            ? q.student_answer.join(", ")
                            : String(q.student_answer)
                          : "Not Attempted"}
                      </td>
                      <td className="px-3 py-2.5 text-center text-neutral-500">
                        {q.time_spent_seconds > 0 ? `${q.time_spent_seconds}s` : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Badge tone={q.is_correct ? "success" : "destructive"}>{q.status}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}

        {/* Integrity & Submission */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {submission_details && (
            <Panel title="Submission Details">
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-neutral-100">
                  <span className="text-neutral-500">Status</span>
                  <Badge tone="success">{submission_details.status}</Badge>
                </div>
                <div className="flex justify-between py-1 border-b border-neutral-100">
                  <span className="text-neutral-500">Started At</span>
                  <span className="font-medium">
                    {submission_details.started_at
                      ? new Date(submission_details.started_at).toLocaleString()
                      : "—"}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-neutral-500">Submitted At</span>
                  <span className="font-medium">
                    {submission_details.submitted_at
                      ? new Date(submission_details.submitted_at).toLocaleString()
                      : "—"}
                  </span>
                </div>
              </div>
            </Panel>
          )}

          {behavioral_insights && (
            <Panel title="Exam Integrity" action={<ShieldCheck className="h-4 w-4 text-[#f7931e]" />}>
              <div className="text-sm font-semibold text-neutral-900">
                Integrity Score: {behavioral_insights.integrity_score}/100
              </div>
              <p className="text-xs text-neutral-500 mt-1">
                {behavioral_insights.integrity_score >= 90
                  ? "Clean — No significant issues detected."
                  : behavioral_insights.integrity_score >= 70
                    ? "Minor flags detected."
                    : "Flagged — Review proctoring session details."}
              </p>
            </Panel>
          )}
        </div>
      </div>
    </AdminShell>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { AdminShell, Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  GraduationCap,
  Loader2,
  ShieldCheck,
  Star,
  Target,
  TrendingUp,
  Trophy,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { contestService, extractContestApiError } from "@/services/contestService";

export const Route = createFileRoute("/admin/contests/$id/report")({
  component: ContestReportPage,
});

function ContestReportPage() {
  const { id } = Route.useParams();
  const [report, setReport] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    contestService
      .getContestReport(id, true)
      .then((data) => {
        if (active) setReport(data);
      })
      .catch((err) => {
        if (active) toast.error(extractContestApiError(err, "Failed to load contest report"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return "—";
    return new Date(dateStr).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  if (loading) {
    return (
      <AdminShell title="Contest Report" breadcrumb={["Developer", "Contests", "Report"]}>
        <div className="py-16 flex justify-center text-neutral-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </AdminShell>
    );
  }

  if (!report) {
    return (
      <AdminShell
        title="Contest Report"
        breadcrumb={["Developer", "Contests", "Report"]}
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
        <div className="rounded-xl border border-border bg-white p-10 text-center text-xs text-neutral-500">
          Report unavailable.
        </div>
      </AdminShell>
    );
  }

  const {
    summary,
    top_performers = [],
    college_breakdown = [],
    department_comparison = [],
    question_performance = [],
    integrity,
    ai_insights,
  } = report;

  return (
    <AdminShell
      title="Post-Contest Report"
      breadcrumb={["Developer", "Contests", "Report"]}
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
      {/* Header Banner */}
      <div className="rounded-xl bg-[#f7931e] text-white p-6 mb-6">
        <div className="flex items-center gap-1.5 text-white/80 text-[11px] font-semibold uppercase tracking-wider mb-1">
          <FileText className="h-3.5 w-3.5" /> Post-Contest Report
        </div>
        <h2 className="text-2xl font-bold">{summary.contest_title}</h2>
        <p className="text-xs text-white/85 mt-1">
          by {summary.organizer} · {formatDate(summary.start_datetime)} →{" "}
          {formatDate(summary.end_datetime)}
        </p>
        <div className="flex flex-wrap gap-2 mt-3">
          {[
            summary.type,
            summary.difficulty,
            `${summary.duration_minutes} min`,
            `${summary.total_marks} marks`,
          ].map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 rounded bg-white/20 text-white text-[11px] font-medium capitalize"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>

      {/* Primary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <KpiCard label="Registered" value={summary.registered_count} icon={Users} />
        <KpiCard label="Attempted" value={summary.attempted_count} icon={Target} />
        <KpiCard label="Completed" value={summary.completed_count} icon={CheckCircle2} />
        <KpiCard label="Completion Rate" value={`${summary.completion_rate}%`} icon={TrendingUp} />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <KpiCard label="Highest Score" value={summary.max_marks} />
        <KpiCard label="Average Score" value={summary.avg_marks} />
        <KpiCard label="Lowest Score" value={summary.min_marks} />
        <KpiCard
          label="Attempt Rate"
          value={`${
            summary.registered_count > 0
              ? Math.round((summary.attempted_count / summary.registered_count) * 100)
              : 0
          }%`}
        />
      </div>

      <div className="space-y-6">
        {/* Top Performers */}
        <Panel title="Top Performers" action={<Trophy className="h-4 w-4 text-[#f7931e]" />}>
          {top_performers.length === 0 ? (
            <div className="py-6 text-center text-xs text-neutral-500">No submissions yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Rank</th>
                    <th className="text-left font-medium px-3 py-2.5">Student</th>
                    <th className="text-left font-medium px-3 py-2.5">College</th>
                    <th className="text-left font-medium px-3 py-2.5">Department</th>
                    <th className="text-center font-medium px-3 py-2.5">Submitted At</th>
                    <th className="text-right font-medium px-3 py-2.5">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {top_performers.map((p: any) => (
                    <tr key={p.rank} className="border-t border-border/40">
                      <td className="px-3 py-2.5 font-semibold text-neutral-900">#{p.rank}</td>
                      <td className="px-3 py-2.5 font-medium text-neutral-900">{p.name}</td>
                      <td className="px-3 py-2.5 text-neutral-600">{p.college}</td>
                      <td className="px-3 py-2.5 text-neutral-600">{p.department}</td>
                      <td className="px-3 py-2.5 text-center text-neutral-500">
                        {formatDate(p.submitted_at)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-[#f7931e]">
                        {p.marks}/{summary.total_marks}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* College Breakdown */}
        {college_breakdown.length > 0 && (
          <Panel
            title="College-wise Breakdown"
            action={<Building2 className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">College</th>
                    <th className="text-center font-medium px-3 py-2.5">Students</th>
                    <th className="text-center font-medium px-3 py-2.5">Avg Score</th>
                    <th className="text-center font-medium px-3 py-2.5">Best</th>
                    <th className="text-center font-medium px-3 py-2.5">Lowest</th>
                    <th className="text-center font-medium px-3 py-2.5">Completion</th>
                    <th className="text-right font-medium px-3 py-2.5">Analytics</th>
                  </tr>
                </thead>
                <tbody>
                  {college_breakdown.map((c: any) => (
                    <tr key={c.college} className="border-t border-border/40">
                      <td className="px-3 py-2.5 font-medium text-neutral-900">{c.college}</td>
                      <td className="px-3 py-2.5 text-center text-neutral-700">{c.participants}</td>
                      <td className="px-3 py-2.5 text-center font-semibold text-neutral-800">
                        {c.avg_marks}
                      </td>
                      <td className="px-3 py-2.5 text-center text-neutral-700">{c.max_marks}</td>
                      <td className="px-3 py-2.5 text-center text-neutral-500">{c.min_marks}</td>
                      <td className="px-3 py-2.5 text-center">{c.completion_rate}%</td>
                      <td className="px-3 py-2.5 text-right">
                        {c.college_id && (
                          <Link
                            to="/admin/contests/$id/college-analytics/$collegeId"
                            params={{ id, collegeId: String(c.college_id) }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border hover:bg-neutral-50 text-neutral-700 font-medium"
                          >
                            <BarChart3 className="h-3 w-3" /> View
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}

        {/* Department Comparison */}
        {department_comparison.length > 0 && department_comparison[0].department !== "Unknown" && (
          <Panel
            title="Department Comparison"
            action={<GraduationCap className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="space-y-2.5">
              {department_comparison.map((d: any) => {
                const pct = summary.total_marks > 0 ? (d.avg_marks / summary.total_marks) * 100 : 0;
                return (
                  <div key={d.department} className="flex items-center gap-4 text-xs">
                    <div className="w-36 font-medium text-neutral-700 truncate">
                      {d.department}
                    </div>
                    <div className="flex-1 h-7 bg-neutral-100 rounded-lg overflow-hidden relative">
                      <div
                        className="h-full rounded-lg bg-[#f7931e]"
                        style={{ width: `${Math.max(pct, 2)}%` }}
                      />
                      <span className="absolute inset-y-0 right-3 flex items-center text-[11px] font-semibold text-neutral-700">
                        {d.avg_marks} avg · {d.participants} students
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        )}

        {/* Skill Gap Analysis */}
        {question_performance.length > 0 && (
          <Panel title="Skill Gap Analysis (Sorted by Weakest Area)">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Question</th>
                    <th className="text-center font-medium px-3 py-2.5">Topic</th>
                    <th className="text-center font-medium px-3 py-2.5">Type</th>
                    <th className="text-center font-medium px-3 py-2.5">Difficulty</th>
                    <th className="text-center font-medium px-3 py-2.5">Correct %</th>
                    <th className="text-center font-medium px-3 py-2.5">Avg Time</th>
                  </tr>
                </thead>
                <tbody>
                  {question_performance.map((q: any, idx: number) => (
                    <tr key={idx} className="border-t border-border/40">
                      <td className="px-3 py-2.5 font-medium text-neutral-900 max-w-[240px] truncate">
                        {q.question_title}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Badge tone="muted">{q.topic}</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-center text-neutral-600 capitalize">
                        {String(q.type || "").replace("_", " ")}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Badge tone="primary">{q.difficulty}</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-center font-bold text-neutral-800">
                        {q.correct_percentage}%
                      </td>
                      <td className="px-3 py-2.5 text-center text-neutral-500">
                        {q.avg_time_seconds > 0 ? (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {q.avg_time_seconds >= 60
                              ? `${Math.floor(q.avg_time_seconds / 60)}m ${
                                  q.avg_time_seconds % 60
                                }s`
                              : `${q.avg_time_seconds}s`}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}

        {/* Integrity Summary */}
        {integrity && (
          <Panel
            title="Integrity Summary"
            action={<ShieldCheck className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-lg bg-neutral-50 border border-border/60 p-4 text-center">
                <div className="text-2xl font-bold text-neutral-900">
                  {integrity.clean_percentage}%
                </div>
                <div className="text-xs text-neutral-600 mt-1">Clean Submissions</div>
                <div className="text-[11px] text-neutral-500">
                  {integrity.clean_submissions} of {integrity.total_submissions}
                </div>
              </div>
              <div className="rounded-lg bg-neutral-50 border border-border/60 p-4 text-center">
                <div className="text-2xl font-bold text-neutral-900">
                  {integrity.total_violations}
                </div>
                <div className="text-xs text-neutral-600 mt-1">Total Violations</div>
              </div>
              <div className="rounded-lg bg-neutral-50 border border-border/60 p-4 text-center">
                <div className="text-2xl font-bold text-neutral-900">
                  {integrity.proctoring_enabled ? "Enabled" : "Disabled"}
                </div>
                <div className="text-xs text-neutral-600 mt-1">Proctoring Status</div>
              </div>
            </div>
          </Panel>
        )}

        {/* AI Insights */}
        {ai_insights && ai_insights.error && (
          <div className="p-5 rounded-xl border border-orange-200 bg-orange-50 text-center text-xs text-neutral-700">
            <AlertCircle className="h-6 w-6 text-[#f7931e] mx-auto mb-2" />
            {ai_insights.error}
          </div>
        )}

        {ai_insights && !ai_insights.error && (
          <Panel
            title="AI-Powered Contest Insights"
            action={<Star className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="space-y-4 text-xs">
              {ai_insights.quality_assessment && (
                <div className="p-3.5 rounded-lg bg-orange-50 border border-orange-200/70 text-neutral-800 leading-relaxed">
                  <div className="font-semibold text-neutral-900 mb-1">
                    Contest Quality Assessment
                  </div>
                  {ai_insights.quality_assessment}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {ai_insights.strengths?.length > 0 && (
                  <div className="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200/70">
                    <div className="font-semibold text-emerald-800 mb-2">Strengths</div>
                    <ul className="space-y-1.5 text-neutral-700">
                      {ai_insights.strengths.map((s: string, i: number) => (
                        <li key={i}>✓ {s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {ai_insights.areas_for_improvement?.length > 0 && (
                  <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200/70">
                    <div className="font-semibold text-amber-800 mb-2">Areas for Improvement</div>
                    <ul className="space-y-1.5 text-neutral-700">
                      {ai_insights.areas_for_improvement.map((a: string, i: number) => (
                        <li key={i}>→ {a}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {ai_insights.question_recommendations?.length > 0 && (
                <div className="p-3.5 rounded-lg bg-blue-50/70 border border-blue-200/70">
                  <div className="font-semibold text-blue-800 mb-2">Question Recommendations</div>
                  <ul className="space-y-1.5 text-neutral-700">
                    {ai_insights.question_recommendations.map((r: string, i: number) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>
                </div>
              )}

              {ai_insights.future_suggestions?.length > 0 && (
                <div className="p-3.5 rounded-lg bg-neutral-50 border border-border">
                  <div className="font-semibold text-neutral-800 mb-2">
                    Future Contest Suggestions
                  </div>
                  <ul className="space-y-1.5 text-neutral-700">
                    {ai_insights.future_suggestions.map((f: string, i: number) => (
                      <li key={i}>{i + 1}. {f}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </Panel>
        )}
      </div>
    </AdminShell>
  );
}

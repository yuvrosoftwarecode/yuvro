import { createFileRoute, Link } from "@tanstack/react-router";
import { AdminShell, Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Users,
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

export const Route = createFileRoute("/admin/contests/$id/college-analytics/$collegeId")({
  component: CollegeContestAnalyticsPage,
});

function CollegeContestAnalyticsPage() {
  const { id, collegeId } = Route.useParams();
  const [analytics, setAnalytics] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [studentSearch, setStudentSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    contestService
      .getCollegeAnalytics(id, collegeId, true)
      .then((data) => {
        if (active) setAnalytics(data);
      })
      .catch((err) => {
        if (active) setError(extractContestApiError(err, "Failed to load college analytics"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, collegeId]);

  if (loading) {
    return (
      <AdminShell title="College Analytics" breadcrumb={["Developer", "Contests", "College Analytics"]}>
        <div className="py-16 flex justify-center text-neutral-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </AdminShell>
    );
  }

  if (error || !analytics) {
    return (
      <AdminShell
        title="College Analytics"
        breadcrumb={["Developer", "Contests", "College Analytics"]}
        right={
          <Link
            to="/admin/contests/$id/report"
            params={{ id }}
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Report
          </Link>
        }
      >
        <div className="p-6 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error || "College analytics unavailable."}</span>
        </div>
      </AdminShell>
    );
  }

  const {
    contest_info,
    college_overview,
    department_breakdown = [],
    student_list = [],
    topic_performance = [],
    time_metrics,
    integrity_metrics,
    ai_insights,
    score_distribution = [],
    did_not_attempt = [],
  } = analytics;

  const passingMarks = contest_info?.passing_marks || 0;
  const completedStudents = student_list.filter(
    (s: any) => s.status === "completed" || s.status === "submitted",
  );
  const passedStudents =
    passingMarks > 0 ? completedStudents.filter((s: any) => s.score >= passingMarks) : [];
  const passRate =
    completedStudents.length > 0 && passingMarks > 0
      ? (passedStudents.length / completedStudents.length) * 100
      : null;

  const departments = [...new Set(student_list.map((s: any) => s.department).filter(Boolean))] as string[];
  const filteredStudents = student_list.filter((s: any) => {
    const matchesSearch =
      !studentSearch ||
      s.name?.toLowerCase().includes(studentSearch.toLowerCase()) ||
      s.email?.toLowerCase().includes(studentSearch.toLowerCase());
    const matchesDept = deptFilter === "all" || s.department === deptFilter;
    return matchesSearch && matchesDept;
  });

  const topicChartData = topic_performance.map((t: any) => ({
    topic: t.topic,
    score: t.score_percentage,
    average: t.contest_avg_percentage,
  }));

  const deptChartData = department_breakdown.map((d: any) => ({
    name: d.department_name,
    avgScore: d.average_score,
  }));

  return (
    <AdminShell
      title={college_overview?.college_name || "College Analytics"}
      breadcrumb={["Developer", "Contests", "College Analytics"]}
      right={
        <div className="flex items-center gap-2 print:hidden">
          <Link
            to="/admin/contests/$id/report"
            params={{ id }}
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Report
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
      <div className="rounded-xl bg-[#f7931e] text-white p-6 mb-6">
        <div className="text-white/80 text-[11px] font-semibold uppercase tracking-wider mb-1">
          College Performance Report
        </div>
        <h2 className="text-2xl font-bold">{college_overview?.college_name}</h2>
        <p className="text-xs text-white/85 mt-1">{contest_info?.title}</p>
        <div className="flex flex-wrap gap-2 mt-3">
          <span className="px-2 py-0.5 rounded bg-white/20 text-xs">
            {college_overview?.total_students} Students
          </span>
          <span className="px-2 py-0.5 rounded bg-white/20 text-xs">
            Rank #{college_overview?.college_rank}
          </span>
          <span className="px-2 py-0.5 rounded bg-white/20 text-xs">
            Avg Score: {college_overview?.average_score?.toFixed(1)}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <KpiCard
          label="Average Score"
          value={college_overview?.average_score?.toFixed(1) ?? "0"}
          icon={Target}
        />
        <KpiCard
          label="Pass Rate"
          value={passRate != null ? `${passRate.toFixed(1)}%` : "N/A"}
          icon={CheckCircle2}
        />
        <KpiCard
          label="Completion Rate"
          value={`${college_overview?.completion_rate?.toFixed(1) ?? 0}%`}
          icon={Users}
        />
        <KpiCard
          label="Avg Time"
          value={time_metrics ? `${time_metrics.average_time_minutes?.toFixed(0)}m` : "—"}
          icon={Clock}
        />
      </div>

      <div className="space-y-6">
        {ai_insights && !ai_insights.error && (
          <Panel
            title="Institutional Insights"
            action={<Sparkles className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="space-y-3 text-xs">
              {ai_insights.motivational_message && (
                <div className="p-3.5 rounded-lg bg-orange-50 border border-orange-200/70 text-neutral-800">
                  {ai_insights.motivational_message}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {ai_insights.strengths?.length > 0 && (
                  <div className="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200/70">
                    <div className="font-semibold text-emerald-800 mb-1.5">Strengths</div>
                    <ul className="space-y-1 text-neutral-700">
                      {ai_insights.strengths.map((s: string, i: number) => (
                        <li key={i}>✓ {s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {ai_insights.weaknesses?.length > 0 && (
                  <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200/70">
                    <div className="font-semibold text-amber-800 mb-1.5">
                      Areas for Improvement
                    </div>
                    <ul className="space-y-1 text-neutral-700">
                      {ai_insights.weaknesses.map((w: string, i: number) => (
                        <li key={i}>→ {w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </Panel>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {deptChartData.length > 0 && (
            <Panel title="Department Performance">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={deptChartData}>
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="avgScore" fill="#f7931e" name="Avg Score" />
                </BarChart>
              </ResponsiveContainer>
            </Panel>
          )}

          {topicChartData.length > 0 && (
            <Panel title="Topic-wise Performance">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={topicChartData}>
                  <XAxis dataKey="topic" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="score" fill="#f7931e" name="College %" />
                  <Bar dataKey="average" fill="#94a3b8" name="Contest Avg %" />
                </BarChart>
              </ResponsiveContainer>
            </Panel>
          )}
        </div>

        {score_distribution.length > 0 && (
          <Panel title="Score Distribution">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={score_distribution}>
                <XAxis dataKey="range" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#f7931e" name="Students" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Panel>
        )}

        {department_breakdown.length > 0 && (
          <Panel
            title="Department-wise Breakdown"
            action={<Building2 className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Department</th>
                    <th className="text-center font-medium px-3 py-2.5">Students</th>
                    <th className="text-center font-medium px-3 py-2.5">Completed</th>
                    <th className="text-center font-medium px-3 py-2.5">Avg Score</th>
                    <th className="text-center font-medium px-3 py-2.5">Highest</th>
                    <th className="text-center font-medium px-3 py-2.5">Lowest</th>
                    <th className="text-center font-medium px-3 py-2.5">Completion %</th>
                  </tr>
                </thead>
                <tbody>
                  {department_breakdown.map((d: any, idx: number) => (
                    <tr key={idx} className="border-t border-border/40">
                      <td className="px-3 py-2.5 font-medium text-neutral-900">
                        {d.department_name}
                      </td>
                      <td className="px-3 py-2.5 text-center">{d.student_count}</td>
                      <td className="px-3 py-2.5 text-center">{d.completed_count}</td>
                      <td className="px-3 py-2.5 text-center font-bold text-[#f7931e]">
                        {d.average_score?.toFixed(1)}
                      </td>
                      <td className="px-3 py-2.5 text-center text-emerald-700">{d.max_score}</td>
                      <td className="px-3 py-2.5 text-center text-rose-600">{d.min_score}</td>
                      <td className="px-3 py-2.5 text-center">
                        {d.completion_rate?.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}

        {student_list.length > 0 && (
          <Panel
            title={`Student Performance (${filteredStudents.length}/${student_list.length})`}
            action={
              <div className="flex items-center gap-2 print:hidden">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Search student..."
                    className="text-xs pl-8 pr-2.5 py-1 rounded-lg border border-border bg-white"
                  />
                </div>
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="text-xs px-2.5 py-1 rounded-lg border border-border bg-white"
                >
                  <option value="all">All Departments</option>
                  {departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Rank</th>
                    <th className="text-left font-medium px-3 py-2.5">Global Rank</th>
                    <th className="text-left font-medium px-3 py-2.5">Student</th>
                    <th className="text-left font-medium px-3 py-2.5">Department</th>
                    <th className="text-center font-medium px-3 py-2.5">Score</th>
                    <th className="text-center font-medium px-3 py-2.5">Time</th>
                    <th className="text-center font-medium px-3 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStudents.map((s: any) => (
                    <tr key={s.user_id} className="border-t border-border/40">
                      <td className="px-3 py-2.5 font-semibold">#{s.rank}</td>
                      <td className="px-3 py-2.5 text-neutral-500">#{s.global_rank}</td>
                      <td className="px-3 py-2.5 font-medium text-neutral-900">{s.name}</td>
                      <td className="px-3 py-2.5 text-neutral-600">{s.department}</td>
                      <td className="px-3 py-2.5 text-center font-bold text-[#f7931e]">
                        {s.score} ({s.percentage?.toFixed(1)}%)
                      </td>
                      <td className="px-3 py-2.5 text-center text-neutral-500">
                        {s.time_taken_minutes != null ? `${Math.round(s.time_taken_minutes)}m` : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <Badge
                          tone={
                            passingMarks > 0
                              ? s.score >= passingMarks
                                ? "success"
                                : "destructive"
                              : "muted"
                          }
                        >
                          {passingMarks > 0
                            ? s.score >= passingMarks
                              ? "Passed"
                              : "Failed"
                            : s.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}

        {integrity_metrics && (
          <Panel title="Integrity Summary" action={<ShieldCheck className="h-4 w-4 text-[#f7931e]" />}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
              <div className="p-3 rounded-lg bg-neutral-50 border border-border/60">
                <div className="text-xl font-bold text-emerald-600">
                  {integrity_metrics.clean_submissions}
                </div>
                <div className="text-[11px] text-neutral-500">Clean Submissions</div>
              </div>
              <div className="p-3 rounded-lg bg-neutral-50 border border-border/60">
                <div className="text-xl font-bold text-rose-600">
                  {integrity_metrics.submissions_with_violations}
                </div>
                <div className="text-[11px] text-neutral-500">With Violations</div>
              </div>
              <div className="p-3 rounded-lg bg-neutral-50 border border-border/60">
                <div className="text-xl font-bold text-neutral-900">
                  {integrity_metrics.clean_percentage?.toFixed(1)}%
                </div>
                <div className="text-[11px] text-neutral-500">Clean Percentage</div>
              </div>
              <div className="p-3 rounded-lg bg-neutral-50 border border-border/60">
                <div className="text-xl font-bold text-neutral-900">
                  {integrity_metrics.average_violations_per_student?.toFixed(2)}
                </div>
                <div className="text-[11px] text-neutral-500">Avg Violations/Student</div>
              </div>
            </div>
          </Panel>
        )}

        {did_not_attempt.length > 0 && (
          <Panel title={`Did Not Attempt (${did_not_attempt.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Name</th>
                    <th className="text-left font-medium px-3 py-2">Email</th>
                    <th className="text-left font-medium px-3 py-2">Department</th>
                  </tr>
                </thead>
                <tbody>
                  {did_not_attempt.map((s: any, idx: number) => (
                    <tr key={idx} className="border-t border-border/40">
                      <td className="px-3 py-2 font-medium text-neutral-900">{s.name}</td>
                      <td className="px-3 py-2 text-neutral-600">{s.email}</td>
                      <td className="px-3 py-2 text-neutral-600">{s.department}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>
    </AdminShell>
  );
}

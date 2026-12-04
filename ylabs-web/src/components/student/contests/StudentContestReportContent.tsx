import {
  AlertCircle,
  Award,
  BarChart3,
  CheckCircle2,
  Clock,
  FileText,
  Lightbulb,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Trophy,
  XCircle,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

interface StudentContestReportContentProps {
  analytics: any;
}

export function StudentContestReportContent({
  analytics,
}: StudentContestReportContentProps) {
  const {
    contest_info,
    performance_overview,
    topic_performance = [],
    difficulty_analysis,
    time_analysis,
    ai_insights,
    question_breakdown = [],
    behavioral_insights,
  } = analytics;

  const totalQuestions = question_breakdown.length;
  const attemptedQuestions = question_breakdown.filter(
    (q: any) => q.student_answer != null && q.student_answer !== "",
  ).length;
  const correctQuestions = question_breakdown.filter((q: any) => q.is_correct).length;
  const accuracy =
    attemptedQuestions > 0 ? (correctQuestions / attemptedQuestions) * 100 : 0;

  const topicChartData = topic_performance.map((t: any) => ({
    topic: t.topic,
    score: t.score_percentage,
    average: t.contest_avg_percentage,
  }));

  const difficultyChartData = [
    {
      name: "Easy",
      correct: difficulty_analysis?.easy?.correct || 0,
      incorrect:
        (difficulty_analysis?.easy?.total || 0) -
        (difficulty_analysis?.easy?.correct || 0),
    },
    {
      name: "Medium",
      correct: difficulty_analysis?.medium?.correct || 0,
      incorrect:
        (difficulty_analysis?.medium?.total || 0) -
        (difficulty_analysis?.medium?.correct || 0),
    },
    {
      name: "Hard",
      correct: difficulty_analysis?.hard?.correct || 0,
      incorrect:
        (difficulty_analysis?.hard?.total || 0) -
        (difficulty_analysis?.hard?.correct || 0),
    },
  ];

  const topPercentage =
    performance_overview?.percentile > 0
      ? Math.max(0, 100 - performance_overview.percentile)
      : null;

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-[#f7931e] text-white p-6">
        <div className="flex items-center gap-1.5 text-white/80 text-[11px] font-semibold uppercase tracking-wider mb-1">
          <FileText className="h-3.5 w-3.5" /> Contest Performance Report
        </div>
        <h1 className="text-2xl font-bold">
          {contest_info?.title || "Contest Analytics"}
        </h1>
        <p className="text-xs text-white/85 mt-1">
          {contest_info?.start_time &&
            new Date(contest_info.start_time).toLocaleDateString("en-US", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          {contest_info?.duration_minutes ? ` · ${contest_info.duration_minutes} min` : ""}
          {contest_info?.total_marks ? ` · ${contest_info.total_marks} marks` : ""}
        </p>
        <div className="flex flex-wrap gap-2 mt-3">
          <span className="px-2.5 py-1 rounded-md bg-white/20 text-xs font-medium">
            Score: {performance_overview?.score ?? 0}/{performance_overview?.max_score ?? 0}
          </span>
          <span className="px-2.5 py-1 rounded-md bg-white/20 text-xs font-medium">
            Rank: {performance_overview?.rank != null ? `#${performance_overview.rank}` : "—"}
          </span>
          {topPercentage != null && (
            <span className="px-2.5 py-1 rounded-md bg-white/20 text-xs font-medium">
              Top {topPercentage.toFixed(0)}%
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Score</span>
            <Trophy className="h-4 w-4 text-[#f7931e]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {performance_overview?.score ?? 0}
            <span className="text-sm font-normal text-muted-foreground">
              /{performance_overview?.max_score ?? 0}
            </span>
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {performance_overview?.percentage ?? 0}% overall
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Accuracy</span>
            <Target className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {accuracy.toFixed(0)}%
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {correctQuestions}/{totalQuestions} questions correct
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Time Taken</span>
            <Clock className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {performance_overview?.time_taken_minutes != null
              ? `${performance_overview.time_taken_minutes}m`
              : `${time_analysis?.total_time_minutes ?? 0}m`}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            of {performance_overview?.allocated_time_minutes ?? 0}m allocated
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Integrity Score</span>
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {behavioral_insights?.integrity_score ?? 100}/100
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {behavioral_insights?.total_violations ?? 0} violations recorded
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
            <BarChart3 className="h-4 w-4 text-[#f7931e]" />
            Topic Performance vs Contest Average
          </div>
          {topicChartData.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              No topic breakdown available.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topicChartData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="topic" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} domain={[0, 100]} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="score" name="Your Score %" fill="#f7931e" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="average" name="Contest Avg %" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
            <Award className="h-4 w-4 text-[#f7931e]" />
            Difficulty Breakdown
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={difficultyChartData}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="correct" name="Correct" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="incorrect" name="Incorrect" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {question_breakdown.length > 0 && (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border/60 flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-[#f7931e]" />
            <h3 className="text-sm font-semibold">Question Breakdown</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/30 text-[11px] uppercase tracking-wide text-muted-foreground border-b border-border/60">
                <tr>
                  <th className="px-4 py-2.5 text-left">Question</th>
                  <th className="px-4 py-2.5 text-center">Topic</th>
                  <th className="px-4 py-2.5 text-center">Difficulty</th>
                  <th className="px-4 py-2.5 text-center">Status</th>
                  <th className="px-4 py-2.5 text-center">Time</th>
                  <th className="px-4 py-2.5 text-right">Marks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {question_breakdown.map((q: any, idx: number) => (
                  <tr key={q.question_id || idx} className="hover:bg-muted/20">
                    <td className="px-4 py-3 font-medium text-foreground max-w-[280px] truncate">
                      {q.title}
                    </td>
                    <td className="px-4 py-3 text-center text-muted-foreground">
                      {q.topic}
                    </td>
                    <td className="px-4 py-3 text-center capitalize text-muted-foreground">
                      {q.difficulty}
                    </td>
                    <td className="px-4 py-3 text-center">
                      {q.is_correct ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Correct
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-600 font-medium">
                          <XCircle className="h-3.5 w-3.5" /> Incorrect
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center text-muted-foreground">
                      {q.time_spent_seconds ? `${Math.round(q.time_spent_seconds)}s` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-foreground">
                      {q.marks_obtained ?? 0}/{q.max_marks ?? 0}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ai_insights && ai_insights.error && (
        <div className="rounded-xl border border-orange-500/30 bg-orange-500/5 p-5 text-center text-xs text-muted-foreground">
          <AlertCircle className="h-5 w-5 text-[#f7931e] mx-auto mb-1.5" />
          {ai_insights.error}
        </div>
      )}

      {ai_insights && !ai_insights.error && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="h-4 w-4 text-[#f7931e]" />
            AI Performance Insights
          </div>
          {ai_insights.why_this_result && (
            <div className="rounded-lg bg-orange-500/10 border border-orange-500/20 p-3.5 text-xs leading-relaxed">
              {ai_insights.why_this_result}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {Array.isArray(ai_insights.strengths) && ai_insights.strengths.length > 0 && (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3.5">
                <div className="font-semibold text-emerald-600 mb-2 flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Strengths
                </div>
                <ul className="space-y-1 text-muted-foreground">
                  {ai_insights.strengths.map((s: string, i: number) => (
                    <li key={i}>• {s}</li>
                  ))}
                </ul>
              </div>
            )}
            {Array.isArray(ai_insights.recommendations) &&
              ai_insights.recommendations.length > 0 && (
                <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                  <div className="font-semibold text-foreground mb-2 flex items-center gap-1.5">
                    <Lightbulb className="h-3.5 w-3.5 text-[#f7931e]" /> Recommendations
                  </div>
                  <ul className="space-y-1 text-muted-foreground">
                    {ai_insights.recommendations.map((r: string, i: number) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>
                </div>
              )}
          </div>
        </div>
      )}
    </div>
  );
}

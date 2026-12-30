import { createFileRoute, Link } from "@tanstack/react-router";
import { AdminShell, Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import {
  ArrowLeft,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Loader2,
  Target,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { contestService, extractContestApiError } from "@/services/contestService";

export const Route = createFileRoute("/admin/contests/$id/analytics")({
  component: ContestAnalyticsPage,
});

function ContestAnalyticsPage() {
  const { id } = Route.useParams();
  const [contest, setContest] = useState<any | null>(null);
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [participants, setParticipants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"attempted" | "registered">("attempted");

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [contestData, submissionsData, participantsData] = await Promise.all([
          contestService.getContest(id),
          contestService.getContestSubmissions(id),
          contestService.getContestParticipants(id),
        ]);
        if (!active) return;
        setContest(contestData);
        setSubmissions(submissionsData);
        setParticipants(participantsData);
      } catch (err: any) {
        if (active) {
          toast.error(extractContestApiError(err, "Failed to load contest analytics"));
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [id]);

  const publicRegistrations = (contest?.public_registrations || []).map(
    (reg: any, index: number) => ({
      id: `public_${index}`,
      user_name: reg.fullName || "N/A",
      user_email: reg.email,
      college_name: reg.college || "N/A",
      department_name: reg.department || "N/A",
      registered_at: reg.registered_at,
      is_authenticated: false,
    }),
  );

  const authenticatedParticipants = participants.map((p: any) => ({
    ...p,
    is_authenticated: true,
  }));

  const allParticipants = [...authenticatedParticipants, ...publicRegistrations];
  const registeredCount = contest?.participants_count ?? allParticipants.length;
  const uniqueCandidates =
    contest?.unique_candidates_count ??
    (new Set([...submissions.map((s) => s.user), ...participants.map((p) => p.user)]).size ||
      participants.length);
  const attemptedCount = contest?.attempted_count ?? new Set(submissions.map((s) => s.user)).size;
  const completedCount =
    contest?.completed_count ??
    submissions.filter((s: any) => ["submitted", "completed"].includes(s.status)).length;

  const calculateDuration = (start?: string, end?: string) => {
    if (!start || !end) return "—";
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    if (Number.isNaN(s) || Number.isNaN(e)) return "—";
    return `${Math.max(0, Math.floor((e - s) / 60000))} min`;
  };

  const getWarningCount = (events?: any[]) => {
    if (!events || events.length === 0) return 0;
    return events.filter(
      (ev) => !["snapshot", "camera_enabled", "camera_disabled"].includes(ev.activity_type),
    ).length;
  };

  return (
    <AdminShell
      title={contest?.title ? `${contest.title} — Analytics` : "Contest Analytics"}
      breadcrumb={["Developer", "Contests", "Analytics"]}
      right={
        <div className="flex items-center gap-2">
          <Link
            to="/admin/contests"
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Contests
          </Link>
          <Link
            to="/admin/contests/$id/report"
            params={{ id }}
            className="text-xs px-3.5 py-1.5 rounded-lg bg-[#f7931e] text-white hover:bg-[#e07d0d] font-medium inline-flex items-center gap-1.5 shadow-xs"
          >
            <FileText className="h-3.5 w-3.5" /> Generate Report
          </Link>
        </div>
      }
    >
      {loading ? (
        <div className="py-16 flex justify-center text-neutral-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
            <KpiCard label="Unique Candidates" value={uniqueCandidates} icon={Users} />
            <KpiCard label="Registered" value={registeredCount} icon={Calendar} />
            <KpiCard label="Attempted" value={attemptedCount} icon={Target} />
            <KpiCard label="Completed" value={completedCount} icon={CheckCircle2} />
          </div>

          <div className="mb-4 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("attempted")}
              className={`text-xs px-3.5 py-1.5 rounded-full border transition-colors ${
                activeTab === "attempted"
                  ? "bg-[#f7931e] text-white border-[#f7931e] font-medium"
                  : "bg-white border-border text-neutral-600 hover:bg-neutral-50"
              }`}
            >
              Attempted Candidates ({submissions.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("registered")}
              className={`text-xs px-3.5 py-1.5 rounded-full border transition-colors ${
                activeTab === "registered"
                  ? "bg-[#f7931e] text-white border-[#f7931e] font-medium"
                  : "bg-white border-border text-neutral-600 hover:bg-neutral-50"
              }`}
            >
              Registered Participants ({allParticipants.length})
            </button>
          </div>

          {activeTab === "attempted" && (
            <Panel title="Attempted Candidates">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                    <tr>
                      <th className="text-left font-medium px-3 py-2.5">Candidate</th>
                      <th className="text-left font-medium px-3 py-2.5">Status</th>
                      <th className="text-left font-medium px-3 py-2.5">Score</th>
                      <th className="text-left font-medium px-3 py-2.5">Time Taken</th>
                      <th className="text-left font-medium px-3 py-2.5">Proctoring</th>
                      <th className="text-left font-medium px-3 py-2.5">Submitted At</th>
                      <th className="text-right font-medium px-3 py-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {submissions.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-3 py-10 text-center text-xs text-muted-foreground"
                        >
                          No submissions found yet.
                        </td>
                      </tr>
                    ) : (
                      submissions.map((sub) => {
                        const submittedAt = sub.submitted_at || sub.completed_at;
                        const warnings = getWarningCount(sub.proctoring_events);
                        return (
                          <tr
                            key={sub.id}
                            className="border-t border-border/40 hover:bg-neutral-50/60"
                          >
                            <td className="px-3 py-2.5">
                              <div className="text-xs font-semibold text-neutral-900">
                                {sub.user_name}
                              </div>
                              {sub.user_email && (
                                <div className="text-[11px] text-neutral-500">{sub.user_email}</div>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge
                                tone={
                                  ["submitted", "completed", "evaluated"].includes(sub.status)
                                    ? "success"
                                    : "warning"
                                }
                              >
                                <span className="capitalize">{sub.status}</span>
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5 text-xs font-semibold text-neutral-800">
                              {sub.marks !== null && sub.marks !== undefined ? sub.marks : "—"}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-neutral-600">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {calculateDuration(sub.started_at, submittedAt)}
                              </span>
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge tone={warnings > 0 ? "destructive" : "success"}>
                                {warnings > 0 ? `Warning (${warnings})` : "Clean"}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5 text-xs text-neutral-500">
                              {submittedAt ? new Date(submittedAt).toLocaleString() : "—"}
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <Link
                                  to="/admin/contests/$id/student-analytics/$userId"
                                  params={{ id, userId: String(sub.user) }}
                                  title="Student Analytics"
                                  className="p-1.5 text-neutral-400 hover:text-[#f7931e] rounded hover:bg-orange-50 transition-colors"
                                >
                                  <BarChart3 className="h-3.5 w-3.5" />
                                </Link>
                                <Link
                                  to="/admin/contests/submissions/$submissionId"
                                  params={{ submissionId: String(sub.id) }}
                                  title="View Submission & Proctoring"
                                  className="p-1.5 text-neutral-400 hover:text-blue-600 rounded hover:bg-blue-50 transition-colors"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </Link>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {activeTab === "registered" && (
            <Panel title="Registered Participants">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
                    <tr>
                      <th className="text-left font-medium px-3 py-2.5">Student</th>
                      <th className="text-left font-medium px-3 py-2.5">College</th>
                      <th className="text-left font-medium px-3 py-2.5">Department</th>
                      <th className="text-left font-medium px-3 py-2.5">Registered On</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allParticipants.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-3 py-10 text-center text-xs text-muted-foreground"
                        >
                          No registered participants yet.
                        </td>
                      </tr>
                    ) : (
                      allParticipants.map((p: any) => (
                        <tr key={p.id} className="border-t border-border/40 hover:bg-neutral-50/60">
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900">
                              <span>{p.user_name}</span>
                              <Badge tone={p.is_authenticated ? "ui" : "muted"}>
                                {p.is_authenticated ? "Auth" : "Public"}
                              </Badge>
                            </div>
                            <div className="text-[11px] text-neutral-500">{p.user_email}</div>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-neutral-700">
                            {p.college_name || "N/A"}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-neutral-700">
                            {p.department_name || "N/A"}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-neutral-500">
                            {p.registered_at ? new Date(p.registered_at).toLocaleString() : "—"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}
    </AdminShell>
  );
}

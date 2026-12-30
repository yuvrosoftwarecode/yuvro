import { createFileRoute, Link } from "@tanstack/react-router";
import { AdminShell, Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import {
  ArrowLeft,
  BarChart2,
  Clock,
  Code,
  FileText,
  Link2,
  Loader2,
  Pencil,
  Trophy,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  contestService,
  mapContestFromBackend,
  getPublicContestUrl,
  extractContestApiError,
  type ContestFormModel,
  type YCodeQuestion,
} from "@/services/contestService";

export const Route = createFileRoute("/admin/contests/$id/")({
  component: ContestDetailPage,
});

function ContestDetailPage() {
  const { id } = Route.useParams();
  const [contest, setContest] = useState<ContestFormModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [questionsByType, setQuestionsByType] = useState<{
    lab: YCodeQuestion[];
    knowledge: YCodeQuestion[];
    system_design: YCodeQuestion[];
  }>({
    lab: [],
    knowledge: [],
    system_design: [],
  });

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const raw = await contestService.getContest(id);
        if (!active) return;
        const mapped = mapContestFromBackend(raw);
        setContest(mapped);

        if (mapped.questions_config) {
          setLoadingQuestions(true);
          const next = {
            lab: [] as YCodeQuestion[],
            knowledge: [] as YCodeQuestion[],
            system_design: [] as YCodeQuestion[],
          };
          await Promise.all(
            (Object.keys(next) as Array<keyof typeof next>).map(async (qType) => {
              const ids = mapped.questions_config[qType] || [];
              if (ids.length === 0) return;
              const results = await Promise.all(
                ids.map((qId) => contestService.getQuestionById(String(qId)).catch(() => null)),
              );
              next[qType] = results.filter((q): q is YCodeQuestion => Boolean(q));
            }),
          );
          if (active) {
            setQuestionsByType(next);
            setLoadingQuestions(false);
          }
        }
      } catch (err: any) {
        if (active) {
          toast.error(extractContestApiError(err, "Failed to load contest details"));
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

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(getPublicContestUrl(id));
      toast.success("Public contest link copied to clipboard!");
    } catch {
      toast.error("Failed to copy link");
    }
  };

  if (loading) {
    return (
      <AdminShell title="Contest Details" breadcrumb={["Developer", "Contests", "Details"]}>
        <div className="py-16 flex justify-center text-neutral-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </AdminShell>
    );
  }

  if (!contest) {
    return (
      <AdminShell
        title="Contest Not Found"
        breadcrumb={["Developer", "Contests", "Details"]}
        right={
          <Link
            to="/admin/contests"
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Contests
          </Link>
        }
      >
        <div className="rounded-xl border border-border bg-white p-10 text-center text-sm text-neutral-500">
          Contest could not be loaded.
        </div>
      </AdminShell>
    );
  }

  const totalSpecific = Object.values(contest.questions_config).flat().length;
  const totalRandom = Object.values(contest.questions_random_config).reduce((a, b) => a + b, 0);

  return (
    <AdminShell
      title={contest.title}
      breadcrumb={["Developer", "Contests", contest.title]}
      right={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/contests"
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to List
          </Link>
          <button
            type="button"
            onClick={handleCopyLink}
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <Link2 className="h-3.5 w-3.5" /> Copy Public Link
          </button>
          <Link
            to="/admin/contests/$id/analytics"
            params={{ id: contest.id }}
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <BarChart2 className="h-3.5 w-3.5" /> Analytics
          </Link>
          <Link
            to="/admin/contests/$id/edit"
            params={{ id: contest.id }}
            className="text-xs px-3.5 py-1.5 rounded-lg bg-[#f7931e] text-white hover:bg-[#e07d0d] font-medium inline-flex items-center gap-1.5 shadow-xs"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit Contest
          </Link>
        </div>
      }
    >
      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <KpiCard
          label="Duration"
          value={contest.duration ? `${contest.duration} min` : "—"}
          icon={Clock}
        />
        <KpiCard label="Participants" value={contest.participants} icon={Users} />
        <KpiCard label="Prize" value={contest.prize || "None"} icon={Trophy} />
        <KpiCard label="Difficulty" value={contest.difficulty} icon={BarChart2} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Column */}
        <div className="lg:col-span-2 space-y-6">
          <Panel
            title="About this Contest"
            action={
              <div className="flex items-center gap-2">
                <Badge tone="primary">
                  <span className="capitalize">{contest.type}</span>
                </Badge>
                <Badge tone={contest.status === "ongoing" ? "success" : contest.status === "upcoming" ? "ui" : "muted"}>
                  <span className="capitalize">{contest.status === "past" ? "Completed" : contest.status}</span>
                </Badge>
              </div>
            }
          >
            <div className="text-xs text-neutral-500 mb-2">Organized by {contest.organizer}</div>
            <p className="text-sm text-neutral-700 whitespace-pre-wrap leading-relaxed">
              {contest.description || "No description provided."}
            </p>
            {contest.instructions && (
              <div className="mt-4 pt-4 border-t border-neutral-100">
                <div className="text-xs font-semibold text-neutral-800 mb-1 flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-[#f7931e]" />
                  Instructions
                </div>
                <p className="text-xs text-neutral-600 whitespace-pre-wrap leading-relaxed">
                  {contest.instructions}
                </p>
              </div>
            )}
          </Panel>

          <Panel
            title="Questions Configuration"
            action={
              <Badge tone="muted">{totalSpecific + totalRandom} Total Qs</Badge>
            }
          >
            <div className="mb-6">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-3">
                Random Pool Distribution
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  { label: "Engineering Lab", count: contest.questions_random_config.lab },
                  { label: "Knowledge Assessment", count: contest.questions_random_config.knowledge },
                  { label: "System Design", count: contest.questions_random_config.system_design },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-border/70 bg-neutral-50/70 p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-neutral-700">{item.label}</span>
                      <Badge tone={item.count > 0 ? "primary" : "muted"}>{item.count}</Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-3">
                Specific Questions Preview ({totalSpecific})
              </div>
              {loadingQuestions ? (
                <div className="py-8 flex justify-center text-neutral-400">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              ) : totalSpecific === 0 ? (
                <div className="p-6 rounded-lg border border-dashed border-border text-center text-xs text-neutral-500">
                  No specific questions selected.
                </div>
              ) : (
                <div className="space-y-4">
                  {(Object.entries(questionsByType) as Array<[string, YCodeQuestion[]]>).map(
                    ([qType, list]) =>
                      list.length > 0 && (
                        <div key={qType} className="rounded-lg border border-border/60 bg-neutral-50/50 p-3">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-semibold text-neutral-800 flex items-center gap-1.5">
                              <Code className="h-3.5 w-3.5 text-[#f7931e]" />
                              {qType === "lab"
                                ? "Engineering Lab"
                                : qType === "system_design"
                                  ? "System Design"
                                  : "Knowledge Assessment"}
                            </span>
                            <span className="text-[11px] text-neutral-500">{list.length} questions</span>
                          </div>
                          <div className="space-y-1.5">
                            {list.map((q) => (
                              <div
                                key={q.id}
                                className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-md border border-border/50 text-xs"
                              >
                                <span className="font-medium text-neutral-800 truncate">{q.title}</span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <Badge
                                    tone={
                                      q.difficulty === "hard"
                                        ? "destructive"
                                        : q.difficulty === "medium"
                                          ? "warning"
                                          : "success"
                                    }
                                  >
                                    {q.difficulty}
                                  </Badge>
                                  <span className="text-[11px] font-mono text-neutral-500">{q.marks} pts</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ),
                  )}
                </div>
              )}
            </div>
          </Panel>
        </div>

        {/* Sidebar Column */}
        <div className="space-y-6">
          <Panel title="Timeline">
            <div className="space-y-4 text-xs">
              {[
                { label: "Registration Opens", val: contest.registrationStartDate },
                { label: "Registration Closes", val: contest.registrationEndDate },
                { label: "Contest Start", val: contest.startDate },
                { label: "Contest End", val: contest.endDate },
              ].map((item) => (
                <div key={item.label} className="flex flex-col gap-0.5 border-b border-neutral-100 pb-2.5 last:border-0 last:pb-0">
                  <span className="font-semibold text-neutral-800">{item.label}</span>
                  <span className="text-neutral-500">
                    {item.val ? new Date(item.val).toLocaleString() : "Not set"}
                  </span>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="Configuration">
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between py-1 border-b border-neutral-100">
                <span className="text-neutral-600">Publish Status</span>
                <Badge tone={contest.publish_status === "active" ? "success" : "warning"}>
                  <span className="capitalize">{contest.publish_status}</span>
                </Badge>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-neutral-100">
                <span className="text-neutral-600">Late Entry</span>
                <Badge tone={contest.allowLateEntry ? "warning" : "muted"}>
                  {contest.allowLateEntry ? "Allowed" : "Disabled"}
                </Badge>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-neutral-100">
                <span className="text-neutral-600">Proctoring</span>
                <Badge tone={contest.enable_proctoring ? "success" : "muted"}>
                  {contest.enable_proctoring ? "Enabled" : "Disabled"}
                </Badge>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-neutral-100">
                <span className="text-neutral-600">Total / Passing Marks</span>
                <span className="font-medium text-neutral-900">
                  {contest.total_marks} / {contest.passing_marks}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-neutral-100">
                <span className="text-neutral-600">Payment</span>
                <span className="font-medium text-neutral-900 capitalize">
                  {contest.payment_type === "paid" ? `Paid (${contest.amount || 0})` : "Free"}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-neutral-100">
                <span className="text-neutral-600">Colleges</span>
                <span className="font-medium text-neutral-900">
                  {contest.open_for_all_colleges
                    ? "All Colleges"
                    : `${contest.allowed_colleges.length} selected`}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-neutral-100">
                <span className="text-neutral-600">Departments</span>
                <span className="font-medium text-neutral-900">
                  {contest.open_for_all_departments
                    ? "All Departments"
                    : `${contest.allowed_departments.length} selected`}
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-neutral-600">Require Student ID</span>
                <Badge tone={contest.require_student_id ? "warning" : "muted"}>
                  {contest.require_student_id ? "Yes" : "No"}
                </Badge>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </AdminShell>
  );
}

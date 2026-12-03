import { createFileRoute, useRouter } from "@tanstack/react-router";
import { AdminShell, Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  ShieldAlert,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { contestService, extractContestApiError } from "@/services/contestService";

export const Route = createFileRoute("/admin/contests/submissions/$submissionId")({
  component: ContestSubmissionPage,
});

function resolveYcodeMediaUrl(imgUrl?: string): string {
  if (!imgUrl) return "";
  let processed = imgUrl;
  if (processed.includes("minio:9000") || processed.includes("http://minio/")) {
    processed = processed
      .replace("minio:9000", "localhost:9000")
      .replace("http://minio/", "http://localhost:9000/");
  }
  if (processed.startsWith("http")) return processed;
  let cleanPath = processed.replace(/\\/g, "/");
  if (cleanPath.startsWith("uploads/")) cleanPath = cleanPath.slice("uploads/".length);
  else if (cleanPath.startsWith("/uploads/")) cleanPath = cleanPath.slice("/uploads/".length);
  if (cleanPath.startsWith("/")) cleanPath = cleanPath.slice(1);
  const ycodeBase = (
    import.meta.env.VITE_YCODE_BACKEND_API_BASE_URL || "http://localhost:8000/api"
  ).replace(/\/$/, "");
  const rootUrl = ycodeBase.replace(/\/api\/?$/, "");
  return `${rootUrl}/media/${cleanPath}`;
}

function ContestSubmissionPage() {
  const { submissionId } = Route.useParams();
  const router = useRouter();
  const [submission, setSubmission] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"events" | "questions" | "snapshots">("events");

  useEffect(() => {
    let active = true;
    setLoading(true);
    contestService
      .getContestSubmission(submissionId)
      .then((data) => {
        if (active) setSubmission(data);
      })
      .catch((err) => {
        if (active) toast.error(extractContestApiError(err, "Failed to load submission"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [submissionId]);

  if (loading) {
    return (
      <AdminShell title="Submission Details" breadcrumb={["Developer", "Contests", "Submission"]}>
        <div className="py-16 flex justify-center text-neutral-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </AdminShell>
    );
  }

  if (!submission) {
    return (
      <AdminShell
        title="Submission Not Found"
        breadcrumb={["Developer", "Contests", "Submission"]}
        right={
          <button
            type="button"
            onClick={() => router.history.back()}
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>
        }
      >
        <div className="rounded-xl border border-border bg-white p-10 text-center text-xs text-neutral-500">
          Submission could not be loaded.
        </div>
      </AdminShell>
    );
  }

  const proctoringEvents: any[] = submission.proctoring_events || [];
  const generalEvents: any[] = submission.general_events || [];
  const questionActivities: any[] = submission.question_activities || [];

  const allEvents = [
    ...proctoringEvents.map((e) => ({ ...e, category: "Proctoring" })),
    ...generalEvents.map((e) => ({ ...e, category: "General" })),
  ].sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

  const allSnapshots = [
    ...proctoringEvents,
    ...generalEvents,
    ...questionActivities.flatMap((qa) => [
      ...(qa.camera_snapshots || []),
      ...(qa.proctoring_activities || []),
    ]),
  ].filter((ev) => ev.image_path || ev.screen_path);

  const violationsCount = proctoringEvents.filter(
    (e) => !["snapshot", "camera_enabled", "camera_disabled"].includes(e.activity_type),
  ).length;

  return (
    <AdminShell
      title={`${submission.user_name || "Candidate"} — Submission Analytics`}
      breadcrumb={["Developer", "Contests", "Submission"]}
      right={
        <button
          type="button"
          onClick={() => router.history.back()}
          className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <KpiCard
          label="Score"
          value={submission.marks !== null && submission.marks !== undefined ? submission.marks : "—"}
          icon={Trophy}
        />
        <KpiCard label="Status" value={submission.status || "—"} icon={Activity} />
        <KpiCard label="Proctoring Violations" value={violationsCount} icon={ShieldAlert} />
        <KpiCard label="Questions Recorded" value={questionActivities.length} icon={FileText} />
      </div>

      <div className="mb-4 flex items-center gap-2">
        {[
          { key: "events" as const, label: `Session Events (${allEvents.length})` },
          { key: "questions" as const, label: `Question Activity (${questionActivities.length})` },
          { key: "snapshots" as const, label: `Snapshots (${allSnapshots.length})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`text-xs px-3.5 py-1.5 rounded-full border transition-colors ${
              activeTab === tab.key
                ? "bg-[#f7931e] text-white border-[#f7931e] font-medium"
                : "bg-white border-border text-neutral-600 hover:bg-neutral-50"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "events" && (
        <Panel title="Proctoring & Navigation Events">
          {allEvents.length === 0 ? (
            <div className="py-8 text-center text-xs text-neutral-500">No events recorded.</div>
          ) : (
            <div className="divide-y divide-border/40">
              {allEvents.map((ev, idx) => (
                <div key={idx} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {ev.category === "Proctoring" && ev.activity_type !== "snapshot" ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                    ) : (
                      <Activity className="h-3.5 w-3.5 text-neutral-400 shrink-0" />
                    )}
                    <span className="font-medium text-neutral-900 capitalize">
                      {String(ev.activity_type || "event").replace(/_/g, " ")}
                    </span>
                    <Badge tone={ev.category === "Proctoring" ? "warning" : "muted"}>
                      {ev.category}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 text-neutral-500">
                    {ev.image_path && (
                      <button
                        type="button"
                        onClick={() => setLightboxImg(resolveYcodeMediaUrl(ev.image_path))}
                        className="text-[#f7931e] hover:underline inline-flex items-center gap-1"
                      >
                        <Camera className="h-3 w-3" /> View Snapshot
                      </button>
                    )}
                    <span>{ev.timestamp ? new Date(ev.timestamp).toLocaleString() : "—"}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {activeTab === "questions" && (
        <Panel title="Question-by-Question Breakdown">
          {questionActivities.length === 0 ? (
            <div className="py-8 text-center text-xs text-neutral-500">
              No question activity recorded.
            </div>
          ) : (
            <div className="space-y-3">
              {questionActivities.map((qa: any, idx: number) => (
                <div
                  key={qa.id || idx}
                  className="rounded-lg border border-border/70 bg-neutral-50/40 p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="font-semibold text-neutral-900">
                      {idx + 1}. {qa.question_title}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge tone="muted">{qa.question_type}</Badge>
                      <span className="inline-flex items-center gap-1 text-neutral-500">
                        <Clock className="h-3 w-3" /> {qa.total_question_time || 0}s
                      </span>
                      {qa.is_correct ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-500" />
                      )}
                    </div>
                  </div>
                  {qa.answer_data && (
                    <div className="text-[11px] text-neutral-600 bg-white rounded border border-border/50 p-2 mt-1 overflow-x-auto">
                      <span className="font-medium text-neutral-800">Answer: </span>
                      <span className="font-mono">
                        {typeof qa.answer_data === "string"
                          ? qa.answer_data
                          : JSON.stringify(qa.answer_data?.answer ?? qa.answer_data)}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {activeTab === "snapshots" && (
        <Panel title="Captured Snapshots">
          {allSnapshots.length === 0 ? (
            <div className="py-8 text-center text-xs text-neutral-500">
              No camera or screen snapshots captured.
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {allSnapshots.map((snap: any, idx: number) => {
                const url = resolveYcodeMediaUrl(snap.image_path || snap.screen_path);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setLightboxImg(url)}
                    className="rounded-lg border border-border overflow-hidden bg-neutral-50 hover:border-[#f7931e] transition-colors text-left"
                  >
                    <img src={url} alt="Snapshot" className="w-full h-32 object-cover" />
                    <div className="p-2 text-[10px] text-neutral-600 truncate">
                      {String(snap.activity_type || "snapshot").replace(/_/g, " ")} ·{" "}
                      {snap.timestamp ? new Date(snap.timestamp).toLocaleTimeString() : ""}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Panel>
      )}

      {lightboxImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setLightboxImg(null)}
        >
          <div className="relative max-w-3xl w-full" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImg(null)}
              className="absolute -top-9 right-0 text-white hover:text-neutral-300 inline-flex items-center gap-1 text-xs"
            >
              <X className="h-4 w-4" /> Close
            </button>
            <img src={lightboxImg} alt="Snapshot Preview" className="w-full rounded-xl shadow-2xl" />
          </div>
        </div>
      )}
    </AdminShell>
  );
}

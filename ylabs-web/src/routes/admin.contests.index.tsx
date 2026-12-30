import { createFileRoute, Link } from "@tanstack/react-router";
import { AdminShell, Badge, KpiCard } from "@/components/admin/AdminShell";
import {
  Plus,
  Trophy,
  Calendar,
  Clock,
  Users,
  Search,
  Building2,
  GraduationCap,
  Link2,
  BarChart2,
  Eye,
  Pencil,
  Trash2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  contestService,
  mapContestFromBackend,
  getPublicContestUrl,
  extractContestApiError,
  type ContestFormModel,
} from "@/services/contestService";

export const Route = createFileRoute("/admin/contests/")({
  component: AdminContestsPage,
});

const STATUS_TABS = [
  { value: "all", label: "All Contests" },
  { value: "upcoming", label: "Upcoming" },
  { value: "ongoing", label: "Ongoing" },
  { value: "past", label: "Completed" },
] as const;

function AdminContestsPage() {
  const [contests, setContests] = useState<ContestFormModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [statusTab, setStatusTab] = useState<"all" | "upcoming" | "ongoing" | "past">("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [publishFilter, setPublishFilter] = useState<string>("all");

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const fetchContests = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await contestService.getAllContests();
      setContests(data.map(mapContestFromBackend));
    } catch (err: any) {
      const msg = extractContestApiError(err, "Failed to load contests.");
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchContests();
  }, []);

  useEffect(() => {
    setPage(1);
  }, [q, statusTab, typeFilter, publishFilter]);

  const filtered = useMemo(() => {
    return contests.filter((c) => {
      if (q) {
        const query = q.toLowerCase();
        const matchesTitle = c.title.toLowerCase().includes(query);
        const matchesOrg = c.organizer.toLowerCase().includes(query);
        if (!matchesTitle && !matchesOrg) return false;
      }
      if (statusTab !== "all" && c.status !== statusTab) return false;
      if (typeFilter !== "all" && c.type !== typeFilter) return false;
      if (publishFilter !== "all" && c.publish_status !== publishFilter) return false;
      return true;
    });
  }, [contests, q, statusTab, typeFilter, publishFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const paginatedContests = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const handleDelete = async (id: string) => {
    setDeleting(true);
    try {
      await contestService.deleteContest(id);
      toast.success("Contest deleted successfully");
      setConfirmDeleteId(null);
      await fetchContests();
    } catch (err: any) {
      toast.error(extractContestApiError(err, "Failed to delete contest"));
    } finally {
      setDeleting(false);
    }
  };

  const handleCopyPublicLink = async (contestId: string) => {
    const url = getPublicContestUrl(contestId);
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Public contest link copied to clipboard!");
    } catch {
      toast.error("Failed to copy link");
    }
  };

  const upcomingCount = contests.filter((c) => c.status === "upcoming").length;
  const ongoingCount = contests.filter((c) => c.status === "ongoing").length;
  const pastCount = contests.filter((c) => c.status === "past").length;

  const statusTone = (status: string) => {
    if (status === "ongoing") return "success";
    if (status === "upcoming") return "ui";
    return "muted";
  };

  const publishTone = (pub: string) => {
    if (pub === "active") return "success";
    if (pub === "draft") return "warning";
    return "muted";
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return "—";
    const d = new Date(dateStr);
    return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString();
  };

  return (
    <AdminShell
      title="Contests"
      breadcrumb={["Developer", "Contests"]}
      right={
        <Link
          to="/admin/contests/new"
          className="text-xs px-3.5 py-2 rounded-lg bg-[#f7931e] text-white hover:bg-[#e07d0d] font-medium inline-flex items-center gap-1.5 transition-colors shadow-sm"
        >
          <Plus className="h-3.5 w-3.5" /> Add Contest
        </Link>
      }
    >
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <KpiCard label="Total Contests" value={contests.length} icon={Trophy} />
        <KpiCard label="Upcoming" value={upcomingCount} icon={Calendar} />
        <KpiCard label="Ongoing" value={ongoingCount} icon={Clock} />
        <KpiCard label="Completed" value={pastCount} icon={Users} />
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-border/60 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
          <div className="flex flex-wrap items-center gap-1 mr-1">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setStatusTab(tab.value)}
                className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                  statusTab === tab.value
                    ? "bg-[#f7931e] text-white border-[#f7931e] font-medium"
                    : "border-border text-neutral-600 hover:bg-neutral-50"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search contests or organizers..."
              className="w-full text-xs pl-8 pr-3 py-1.5 rounded-lg border border-border bg-neutral-50/50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-border bg-neutral-50/50 focus:bg-white text-neutral-700"
          >
            <option value="all">All Types</option>
            <option value="company">Company</option>
            <option value="college">College</option>
          </select>

          <select
            value={publishFilter}
            onChange={(e) => setPublishFilter(e.target.value)}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-border bg-neutral-50/50 focus:bg-white text-neutral-700"
          >
            <option value="all">All Publish Statuses</option>
            <option value="active">Active</option>
            <option value="draft">Draft</option>
            <option value="inactive">Inactive</option>
            <option value="archived">Archived</option>
          </select>
        </div>

        <div className="text-xs text-muted-foreground font-medium">
          Showing {filtered.length} of {contests.length} contests
        </div>
      </div>

      {/* Contests Table */}
      <div className="rounded-xl border border-border/60 bg-white overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border/40">
              <tr>
                <th className="text-left font-medium px-4 py-2.5">Contest</th>
                <th className="text-left font-medium px-4 py-2.5">Type</th>
                <th className="text-left font-medium px-4 py-2.5">Status</th>
                <th className="text-left font-medium px-4 py-2.5">Publish</th>
                <th className="text-left font-medium px-4 py-2.5">Registration Window</th>
                <th className="text-left font-medium px-4 py-2.5">Start Date</th>
                <th className="text-left font-medium px-4 py-2.5">Duration</th>
                <th className="text-center font-medium px-4 py-2.5">Participants</th>
                <th className="text-right font-medium px-4 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-muted-foreground text-xs">
                    Loading contests...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-muted-foreground text-xs">
                    No contests match your criteria.{" "}
                    <Link to="/admin/contests/new" className="text-[#f7931e] font-medium hover:underline">
                      Create one now →
                    </Link>
                  </td>
                </tr>
              ) : (
                paginatedContests.map((contest) => (
                  <tr
                    key={contest.id}
                    className="border-t border-border/40 hover:bg-neutral-50/60 transition-colors align-middle"
                  >
                    <td className="px-4 py-3 font-medium">
                      <div className="flex items-center gap-3">
                        <div className="h-8 w-8 rounded-lg bg-orange-50 border border-orange-200/60 flex items-center justify-center text-[#f7931e] shrink-0">
                          <Trophy className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 max-w-[260px]">
                          <Link
                            to="/admin/contests/$id"
                            params={{ id: contest.id }}
                            className="font-semibold text-neutral-900 hover:text-[#f7931e] truncate block"
                          >
                            {contest.title}
                          </Link>
                          <div className="text-[11px] text-muted-foreground truncate">
                            {contest.organizer}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <Badge tone={contest.type === "company" ? "ui" : "primary"}>
                        <span className="inline-flex items-center gap-1 capitalize">
                          {contest.type === "company" ? (
                            <Building2 className="h-3 w-3" />
                          ) : (
                            <GraduationCap className="h-3 w-3" />
                          )}
                          {contest.type}
                        </span>
                      </Badge>
                    </td>

                    <td className="px-4 py-3">
                      <Badge tone={statusTone(contest.status)}>
                        <span className="capitalize">{contest.status === "past" ? "Completed" : contest.status}</span>
                      </Badge>
                    </td>

                    <td className="px-4 py-3">
                      <Badge tone={publishTone(contest.publish_status)}>
                        <span className="capitalize">{contest.publish_status}</span>
                      </Badge>
                    </td>

                    <td className="px-4 py-3 text-xs text-neutral-600 whitespace-nowrap">
                      {formatDate(contest.registrationStartDate)} to {formatDate(contest.registrationEndDate)}
                    </td>

                    <td className="px-4 py-3 text-xs text-neutral-700 whitespace-nowrap">
                      {formatDate(contest.startDate)}
                    </td>

                    <td className="px-4 py-3 text-xs text-neutral-700 whitespace-nowrap">
                      {contest.duration ? `${contest.duration} min` : "—"}
                    </td>

                    <td className="px-4 py-3 text-center text-xs font-semibold text-neutral-800">
                      {contest.participants}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCopyPublicLink(contest.id)}
                          title="Copy Public Link"
                          className="p-1.5 text-neutral-400 hover:text-indigo-600 rounded-md hover:bg-indigo-50 transition-colors"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </button>
                        <Link
                          to="/admin/contests/$id/analytics"
                          params={{ id: contest.id }}
                          title="Contest Analytics"
                          className="p-1.5 text-neutral-400 hover:text-blue-600 rounded-md hover:bg-blue-50 transition-colors"
                        >
                          <BarChart2 className="h-3.5 w-3.5" />
                        </Link>
                        <Link
                          to="/admin/contests/$id"
                          params={{ id: contest.id }}
                          title="View Details"
                          className="p-1.5 text-neutral-400 hover:text-neutral-800 rounded-md hover:bg-neutral-100 transition-colors"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Link>
                        <Link
                          to="/admin/contests/$id/edit"
                          params={{ id: contest.id }}
                          title="Edit Contest"
                          className="p-1.5 text-neutral-400 hover:text-emerald-600 rounded-md hover:bg-emerald-50 transition-colors"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(contest.id)}
                          title="Delete Contest"
                          className="p-1.5 text-neutral-400 hover:text-red-600 rounded-md hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {filtered.length > 0 && (
          <div className="px-4 py-3 border-t border-border/40 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground bg-neutral-50/50">
            <div className="flex items-center gap-3">
              <span>
                Showing{" "}
                <span className="font-medium text-neutral-900">
                  {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)}
                </span>{" "}
                of <span className="font-medium text-neutral-900">{filtered.length}</span>
              </span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="rounded border border-border bg-white px-2 py-0.5 text-xs text-neutral-700"
              >
                {[10, 20, 50].map((n) => (
                  <option key={n} value={n}>
                    {n} / page
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2 py-1 rounded border border-border bg-white disabled:opacity-40 disabled:cursor-not-allowed hover:bg-neutral-50"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-2 text-neutral-700 font-medium">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2 py-1 rounded border border-border bg-white disabled:opacity-40 disabled:cursor-not-allowed hover:bg-neutral-50"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {confirmDeleteId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
          onClick={() => !deleting && setConfirmDeleteId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-xl max-w-sm w-full p-5 shadow-xl border border-border"
          >
            <div className="flex items-center gap-3 text-red-600 mb-2">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <h3 className="font-semibold text-base text-neutral-900">Delete Contest?</h3>
            </div>
            <p className="text-xs text-neutral-600 mb-5 leading-relaxed">
              Are you sure you want to delete this contest? This action permanently removes the contest and all associated registrations and submissions.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteId(null)}
                className="text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-neutral-100 text-neutral-700 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => handleDelete(confirmDeleteId)}
                className="text-xs px-3.5 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? "Deleting..." : "Yes, Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}

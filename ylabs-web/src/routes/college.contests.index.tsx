import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Copy,
  Eye,
  Loader2,
  Pencil,
  Plus,
  Search,
  Share2,
  Trash2,
  Trophy,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import { CollegeShell } from "@/components/college/CollegeShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import {
  contestService,
  extractContestApiError,
  getPublicContestUrl,
  type BackendContest,
} from "@/services/contestService";
import { getUserRole } from "@/utils/authGuards";

export const Route = createFileRoute("/college/contests/")({
  component: CollegeContestsPage,
});

function CollegeContestsPage() {
  const { user } = useAuth();
  const role = getUserRole(user);
  const canCreateContest =
    role === "college_club_head" || role === "college_admin";

  const [contests, setContests] = useState<BackendContest[]>([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<"college" | "all">("college");
  const [search, setSearch] = useState("");
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadContests = useCallback(async () => {
    setLoading(true);
    try {
      const list = await contestService.getAllContests({
        scope: scope === "college" ? "college" : undefined,
      });
      setContests(list);
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to load contests"));
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    loadContests();
  }, [loadContests]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contests;
    return contests.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.organizer.toLowerCase().includes(q) ||
        (c.club_name || "").toLowerCase().includes(q),
    );
  }, [contests, search]);

  const totalRegs = useMemo(
    () => contests.reduce((sum, c) => sum + (c.participants_count || 0), 0),
    [contests],
  );
  const totalRefRegs = useMemo(
    () =>
      contests.reduce((sum, c) => sum + (c.referral_registrations_count || 0), 0),
    [contests],
  );

  const handleCopyShareLink = async (contestId: string) => {
    setCopyingId(contestId);
    try {
      const link = await contestService.getOrCreateShareLink(contestId);
      const url = getPublicContestUrl(contestId, link.code);
      await navigator.clipboard.writeText(url);
      toast.success("Your referral contest link has been copied!");
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to generate referral link"));
    } finally {
      setCopyingId(null);
    }
  };

  const handleDelete = async (contest: BackendContest) => {
    if (!window.confirm(`Delete contest "${contest.title}"?`)) return;
    setDeletingId(contest.id);
    try {
      await contestService.deleteContest(contest.id);
      toast.success("Contest deleted.");
      loadContests();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to delete contest"));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <CollegeShell
      title="College Contests"
      subtitle="Create college or public contests, copy your tracked share links, and monitor referral registrations"
      breadcrumb={["Contests"]}
      actions={
        canCreateContest ? (
          <Link
            to="/college/contests/new"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#f7931e] px-3.5 text-xs font-semibold text-white hover:bg-[#e08215]"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Contest
          </Link>
        ) : null
      }
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <KpiCard
            label="Visible Contests"
            value={contests.length}
            delta={scope === "college" ? "Scoped to your college" : "College + active public"}
            icon={Trophy}
          />
          <KpiCard
            label="Total Registrations"
            value={totalRegs}
            delta="Across listed contests"
            icon={Users}
          />
          <KpiCard
            label="Referral Registrations"
            value={totalRefRegs}
            delta="Registrations from share links"
            icon={Share2}
          />
        </div>

        <Panel
          title="Contests Directory"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setScope("college")}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    scope === "college"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  My College
                </button>
                <button
                  type="button"
                  onClick={() => setScope("all")}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    scope === "all"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  College + Public
                </button>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search contests..."
                  className="h-8 w-52 pl-8 text-xs"
                />
              </div>
            </div>
          }
        >
          {loading ? (
            <div className="flex items-center justify-center py-12 text-neutral-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading contests...
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-neutral-500">
              No contests found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">Title</th>
                    <th className="px-3 py-2.5">Visibility</th>
                    <th className="px-3 py-2.5">Publish / Status</th>
                    <th className="px-3 py-2.5">Registrations</th>
                    <th className="px-3 py-2.5">Referrals</th>
                    <th className="py-2.5 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4">
                        <Link
                          to="/college/contests/$id"
                          params={{ id: c.id }}
                          className="font-semibold text-slate-900 hover:text-orange-600"
                        >
                          {c.title}
                        </Link>
                        <div className="text-[11px] text-slate-500">
                          {c.club_name ? `Club: ${c.club_name}` : c.organizer}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <Badge tone={c.visibility === "public" ? "success" : "warning"}>
                          {c.visibility === "public" ? "Public" : "Selected Colleges"}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 capitalize text-slate-700">
                        {c.publish_status} · {c.status}
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        {c.participants_count}
                      </td>
                      <td className="px-3 py-3 font-medium text-emerald-700">
                        {c.referral_registrations_count ?? 0}
                      </td>
                      <td className="py-3 pl-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={copyingId === c.id}
                            onClick={() => handleCopyShareLink(c.id)}
                            className="h-7 gap-1 px-2.5 text-xs"
                          >
                            {copyingId === c.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            Share Link
                          </Button>
                          <Link
                            to="/college/contests/$id"
                            params={{ id: c.id }}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                            title="View details & referral stats"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Link>
                          {c.can_manage && (
                            <>
                              <Link
                                to="/college/contests/$id/edit"
                                params={{ id: c.id }}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                title="Edit contest"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Link>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7"
                                disabled={deletingId === c.id}
                                onClick={() => handleDelete(c)}
                                title="Delete contest"
                              >
                                <Trash2 className="h-3.5 w-3.5 text-red-500" />
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </CollegeShell>
  );
}

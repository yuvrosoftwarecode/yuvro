import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Copy,
  GraduationCap,
  Loader2,
  Plus,
  Share2,
  Trophy,
  UserCheck,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";

import { Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import { CollegeShell } from "@/components/college/CollegeShell";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import {
  collegeService,
  type MyCollegeOverview,
} from "@/services/collegeService";
import {
  contestService,
  extractContestApiError,
  getPublicContestUrl,
  type BackendContest,
} from "@/services/contestService";
import { getUserRole } from "@/utils/authGuards";

export const Route = createFileRoute("/college/dashboard")({
  component: CollegeDashboardPage,
});

function CollegeDashboardPage() {
  const { user } = useAuth();
  const role = getUserRole(user);
  const isClubHead = role === "college_club_head";
  const isCollegeAdmin = role === "college_admin";

  const [overview, setOverview] = useState<MyCollegeOverview | null>(null);
  const [contests, setContests] = useState<BackendContest[]>([]);
  const [loading, setLoading] = useState(true);
  const [copyingId, setCopyingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, contestList] = await Promise.all([
        collegeService.getMyCollegeOverview(),
        contestService.getAllContests({ scope: "college" }),
      ]);
      setOverview(ov);
      setContests(contestList);
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to load college dashboard"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCopyShareLink = async (contestId: string) => {
    setCopyingId(contestId);
    try {
      const link = await contestService.getOrCreateShareLink(contestId);
      const url = getPublicContestUrl(contestId, link.code);
      await navigator.clipboard.writeText(url);
      toast.success("Tracked referral link copied to clipboard!");
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to generate share link"));
    } finally {
      setCopyingId(null);
    }
  };

  return (
    <CollegeShell
      title={overview?.college?.name || "College Dashboard"}
      subtitle={
        isCollegeAdmin
          ? "Create clubs and assign club heads & club members"
          : isClubHead
            ? "Create contests, configure college visibility, and track referral shares"
            : "Share contest referral links and monitor registrations"
      }
      breadcrumb={["Dashboard"]}
      actions={
        <div className="flex items-center gap-2">
          {isCollegeAdmin && (
            <Link
              to="/college/clubs"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0A0A0A] px-3.5 text-xs font-medium text-white hover:bg-neutral-800"
            >
              <UsersRound className="h-3.5 w-3.5" />
              Manage Clubs & Roles
            </Link>
          )}
          {(isClubHead || isCollegeAdmin) && (
            <Link
              to="/college/contests/new"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#f7931e] px-3.5 text-xs font-semibold text-white hover:bg-[#e08215]"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Contest
            </Link>
          )}
        </div>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-16 text-neutral-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          Loading dashboard...
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Campus Clubs"
              value={overview?.stats?.clubs_count ?? 0}
              delta={`${overview?.stats?.club_heads_count ?? 0} heads · ${overview?.stats?.club_members_count ?? 0} members`}
              icon={UsersRound}
            />
            <KpiCard
              label="College Contests"
              value={overview?.stats?.contests_count ?? contests.length}
              delta="Club & college-targeted contests"
              icon={Trophy}
            />
            <KpiCard
              label="Referral Registrations"
              value={overview?.stats?.referral_registrations_count ?? 0}
              delta="Tracked via member share links"
              icon={Share2}
            />
            <KpiCard
              label="Your Role"
              value={role.replace("college_", "").replace(/_/g, " ").toUpperCase()}
              delta={overview?.college?.verification_status || "approved"}
              icon={GraduationCap}
            />
          </div>

          <Panel
            title="Recent College Contests"
            action={
              <Link
                to="/college/contests"
                className="text-xs font-medium text-[#f7931e] hover:underline"
              >
                View all contests →
              </Link>
            }
          >
            {contests.length === 0 ? (
              <div className="py-10 text-center text-sm text-neutral-500">
                No college contests yet.
                {(isClubHead || isCollegeAdmin) && (
                  <div className="mt-3">
                    <Link
                      to="/college/contests/new"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#f7931e] px-3.5 py-2 text-xs font-semibold text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create First Contest
                    </Link>
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-4">Contest</th>
                      <th className="px-3 py-2">Visibility</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Registrations</th>
                      <th className="px-3 py-2">Via Referrals</th>
                      <th className="py-2 pl-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {contests.slice(0, 6).map((c) => (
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
                          <span className="inline-flex items-center gap-1">
                            <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                            {c.participants_count}
                          </span>
                        </td>
                        <td className="px-3 py-3 font-medium text-emerald-700">
                          {c.referral_registrations_count ?? 0}
                        </td>
                        <td className="py-3 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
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
                              className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Details
                            </Link>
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
      )}
    </CollegeShell>
  );
}

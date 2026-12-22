import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Copy,
  Link2,
  Loader2,
  Pencil,
  Share2,
  Trophy,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import { CollegeShell } from "@/components/college/CollegeShell";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import {
  contestService,
  extractContestApiError,
  getPublicContestUrl,
  type BackendContest,
  type ContestReferralLink,
  type ContestReferralStatsResponse,
} from "@/services/contestService";
import { getUserRole } from "@/utils/authGuards";

export const Route = createFileRoute("/college/contests/$id/")({
  component: CollegeContestDetailPage,
});

function CollegeContestDetailPage() {
  const { id } = Route.useParams();
  const { user } = useAuth();
  const role = getUserRole(user);

  const [contest, setContest] = useState<BackendContest | null>(null);
  const [referralStats, setReferralStats] =
    useState<ContestReferralStatsResponse | null>(null);
  const [myLink, setMyLink] = useState<ContestReferralLink | null>(null);
  const [participants, setParticipants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [generatingLink, setGeneratingLink] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [c, refStats] = await Promise.all([
        contestService.getContest(id),
        contestService.getReferralStats(id).catch(() => null),
      ]);
      setContest(c);
      setReferralStats(refStats);
      setMyLink(refStats?.my_link || null);

      if (c.can_manage || role === "college_admin") {
        const parts = await contestService.getContestParticipants(id).catch(() => []);
        setParticipants(parts);
      }
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to load contest details"));
    } finally {
      setLoading(false);
    }
  }, [id, role]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleGenerateAndCopy = async () => {
    setGeneratingLink(true);
    try {
      const link = await contestService.getOrCreateShareLink(id);
      setMyLink(link);
      const url = getPublicContestUrl(id, link.code);
      await navigator.clipboard.writeText(url);
      toast.success("Tracked referral link copied to clipboard!");
      const refreshed = await contestService.getReferralStats(id).catch(() => null);
      if (refreshed) setReferralStats(refreshed);
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to generate referral link"));
    } finally {
      setGeneratingLink(false);
    }
  };

  const personalShareUrl = myLink ? getPublicContestUrl(id, myLink.code) : "";

  return (
    <CollegeShell
      title={contest?.title || "Contest Details"}
      subtitle={
        contest
          ? `${contest.club_name ? `Club: ${contest.club_name} · ` : ""}${contest.organizer}`
          : undefined
      }
      breadcrumb={["Contests", contest?.title || "Detail"]}
      actions={
        <div className="flex items-center gap-2">
          <Link
            to="/college/contests"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Link>
          <Button
            size="sm"
            variant="outline"
            disabled={generatingLink}
            onClick={handleGenerateAndCopy}
            className="gap-1.5"
          >
            {generatingLink ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {myLink ? "Copy My Referral Link" : "Generate Share Link"}
          </Button>
          {contest?.can_manage && (
            <Link
              to="/college/contests/$id/edit"
              params={{ id }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#f7931e] px-3 text-xs font-semibold text-white hover:bg-[#e08215]"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit Contest
            </Link>
          )}
        </div>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-16 text-neutral-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          Loading contest...
        </div>
      ) : !contest ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-neutral-500">
          Contest not found.
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <KpiCard
              label="Visibility"
              value={contest.visibility === "public" ? "Public" : "Selected"}
              delta={
                contest.visibility === "public"
                  ? "Available to everyone"
                  : `${contest.allowed_colleges_details?.length || 1} college(s)`
              }
              icon={Trophy}
            />
            <KpiCard
              label="Total Registrations"
              value={referralStats?.total_registrations ?? contest.participants_count}
              delta={`${contest.status} · ${contest.publish_status}`}
              icon={Users}
            />
            <KpiCard
              label="Referral Registrations"
              value={
                referralStats?.total_referral_registrations ??
                contest.referral_registrations_count ??
                0
              }
              delta="Attributed to shared links"
              icon={Share2}
            />
            <KpiCard
              label="My Link Registrations"
              value={myLink?.registrations_count ?? 0}
              delta={`${myLink?.clicks_count ?? 0} link clicks`}
              icon={Link2}
            />
          </div>

          <Panel title="Your Tracked Contest Share Link">
            <div className="flex flex-wrap items-center gap-3">
              {myLink ? (
                <>
                  <code className="flex-1 min-w-[260px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 break-all">
                    {personalShareUrl}
                  </code>
                  <Button
                    size="sm"
                    onClick={handleGenerateAndCopy}
                    disabled={generatingLink}
                    className="gap-1.5"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy Link
                  </Button>
                </>
              ) : (
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs text-neutral-600">
                    You have not generated a referral link for this contest yet.
                  </span>
                  <Button
                    size="sm"
                    onClick={handleGenerateAndCopy}
                    disabled={generatingLink}
                    className="gap-1.5"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Generate & Copy Link
                  </Button>
                </div>
              )}
            </div>
          </Panel>

          <Panel title="Referral Leaderboard & Link Tracking">
            {!referralStats || referralStats.links.length === 0 ? (
              <p className="py-8 text-center text-sm text-neutral-500">
                No referral links have been generated for this contest yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-4">Shared By</th>
                      <th className="px-3 py-2">Email</th>
                      <th className="px-3 py-2">Role</th>
                      <th className="px-3 py-2">Ref Code</th>
                      <th className="px-3 py-2">Clicks</th>
                      <th className="py-2 pl-3 text-right">Registrations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {referralStats.links.map((item) => (
                      <tr key={item.id}>
                        <td className="py-2.5 pr-4 font-medium text-neutral-900">
                          {item.shared_by_name}
                        </td>
                        <td className="px-3 py-2.5 text-neutral-600">
                          {item.shared_by_email}
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone="ui">{item.shared_by_role}</Badge>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs text-slate-600">
                          {item.code}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">
                          {item.clicks_count}
                        </td>
                        <td className="py-2.5 pl-3 text-right font-semibold text-emerald-700">
                          {item.registrations_count}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {(contest.can_manage || role === "college_admin") && (
            <Panel title={`Registered Participants (${participants.length})`}>
              {participants.length === 0 ? (
                <p className="py-8 text-center text-sm text-neutral-500">
                  No participants registered yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-4">Participant</th>
                        <th className="px-3 py-2">Email</th>
                        <th className="px-3 py-2">College</th>
                        <th className="px-3 py-2">Referred By</th>
                        <th className="py-2 pl-3 text-right">Registered At</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {participants.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2.5 pr-4 font-medium text-neutral-900">
                            {p.user_name}
                          </td>
                          <td className="px-3 py-2.5 text-neutral-600">
                            {p.user_email}
                          </td>
                          <td className="px-3 py-2.5 text-neutral-600">
                            {p.college_name || "N/A"}
                          </td>
                          <td className="px-3 py-2.5 text-emerald-700">
                            {p.referred_by_name
                              ? `${p.referred_by_name} (${p.referral_code || "ref"})`
                              : "Direct"}
                          </td>
                          <td className="py-2.5 pl-3 text-right text-xs text-slate-500">
                            {p.registered_at
                              ? new Date(p.registered_at).toLocaleString()
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}
        </div>
      )}
    </CollegeShell>
  );
}

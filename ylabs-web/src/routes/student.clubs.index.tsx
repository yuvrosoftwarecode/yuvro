import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { UsersRound, Mail, CheckCircle2, XCircle, Loader2, Users, Building2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  clubService,
  getApiErrorMessage,
  type ClubInvitation,
  type MyClubMembership,
} from "@/services/clubService";

export const Route = createFileRoute("/student/clubs/")({
  component: StudentClubsPage,
});

function StudentClubsPage() {
  const [clubs, setClubs] = useState<MyClubMembership[]>([]);
  const [invitations, setInvitations] = useState<ClubInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [actingToken, setActingToken] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [myClubs, myInvites] = await Promise.all([
        clubService.getMyClubs(),
        clubService.getMyInvitations(),
      ]);
      setClubs(myClubs);
      setInvitations(myInvites);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to load student clubs"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleAccept = async (inv: ClubInvitation) => {
    setActingToken(inv.token);
    try {
      await clubService.acceptInvitation(inv.token);
      toast.success(`Joined ${inv.club_name}`);
      await loadData();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to accept invitation"));
    } finally {
      setActingToken(null);
    }
  };

  const handleDecline = async (inv: ClubInvitation) => {
    setActingToken(inv.token);
    try {
      await clubService.declineInvitation(inv.token);
      toast.info(`Declined invitation to ${inv.club_name}`);
      await loadData();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to decline invitation"));
    } finally {
      setActingToken(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1100px] px-4 py-8 space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Student Clubs</h1>
        <p className="text-sm text-muted-foreground mt-1">
          View your student club memberships and respond to club invitations.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-sm text-muted-foreground gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          Loading your clubs...
        </div>
      ) : (
        <>
          {invitations.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Mail className="h-4 w-4 text-orange-500" />
                Pending Invitations ({invitations.length})
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="rounded-xl border border-orange-200 bg-orange-50/40 dark:bg-card p-4 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="font-semibold text-base">{inv.club_name}</div>
                      {inv.club_college_name && (
                        <div className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Building2 className="h-3 w-3" />
                          <span>{inv.club_college_name}</span>
                        </div>
                      )}
                      {inv.club_description && (
                        <p className="text-xs text-muted-foreground line-clamp-2">
                          {inv.club_description}
                        </p>
                      )}
                      <div className="text-[11px] text-muted-foreground pt-1">
                        Invited by {inv.invited_by_name || "Admin"} · Expires{" "}
                        {new Date(inv.expires_at).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        disabled={actingToken === inv.token}
                        onClick={() => handleAccept(inv)}
                        className="gap-1.5"
                      >
                        {actingToken === inv.token ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={actingToken === inv.token}
                        onClick={() => handleDecline(inv)}
                        className="gap-1.5"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Decline
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <UsersRound className="h-4 w-4 text-primary" />
              My Clubs ({clubs.length})
            </div>
            {clubs.length === 0 ? (
              <div className="rounded-xl border border-border bg-card p-12 text-center">
                <UsersRound className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
                <h2 className="text-sm font-medium">You haven't joined any clubs yet</h2>
                <p className="text-xs text-muted-foreground mt-1">
                  When an administrator adds you or sends you a club invitation, it will appear
                  here.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {clubs.map((m) => (
                  <div
                    key={m.membership_id}
                    className="rounded-xl border border-border bg-card p-5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <h3 className="font-semibold text-base">{m.club.name}</h3>
                      {m.club.college_name && (
                        <div className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Building2 className="h-3 w-3" />
                          <span>{m.club.college_name}</span>
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground line-clamp-3">
                        {m.club.description || "No description provided."}
                      </p>
                    </div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground pt-3 border-t border-border/60">
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" />
                        {m.club.member_count} {m.club.member_count === 1 ? "member" : "members"}
                      </span>
                      <span>Joined {new Date(m.joined_at).toLocaleDateString()}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

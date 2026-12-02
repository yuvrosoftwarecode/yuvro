import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import {
  UsersRound,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertTriangle,
  ArrowRight,
  Building2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { clubService, getApiErrorMessage, type ClubInvitation } from "@/services/clubService";

const searchSchema = z.object({
  token: z.string().optional(),
});

export const Route = createFileRoute("/student/clubs/invite")({
  validateSearch: (s) => searchSchema.parse(s),
  component: StudentClubInvitePage,
});

function StudentClubInvitePage() {
  const { token } = Route.useSearch();
  const navigate = useNavigate();

  const [invitation, setInvitation] = useState<ClubInvitation | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [acting, setActing] = useState<"accept" | "decline" | null>(null);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setErrorMsg("Invitation token is missing from the URL.");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    clubService
      .getInvitationByToken(token)
      .then((data) => {
        if (!cancelled) setInvitation(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(getApiErrorMessage(err, "Unable to load this club invitation."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleAccept = async () => {
    if (!token) return;
    setActing("accept");
    try {
      const updated = await clubService.acceptInvitation(token);
      setInvitation(updated);
      toast.success(`You joined ${updated.club_name}!`);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to accept invitation"));
    } finally {
      setActing(null);
    }
  };

  const handleDecline = async () => {
    if (!token) return;
    setActing("decline");
    try {
      const updated = await clubService.declineInvitation(token);
      setInvitation(updated);
      toast.info("Invitation declined");
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to decline invitation"));
    } finally {
      setActing(null);
    }
  };

  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <div className="rounded-2xl border border-border bg-card p-6 sm:p-8 shadow-sm">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-10 gap-3 text-sm text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <span>Loading club invitation...</span>
          </div>
        ) : errorMsg ? (
          <div className="text-center space-y-4 py-4">
            <AlertTriangle className="h-10 w-10 text-amber-500 mx-auto" />
            <h1 className="text-lg font-semibold">Cannot Open Invitation</h1>
            <p className="text-sm text-muted-foreground">{errorMsg}</p>
            <div className="pt-2">
              <Link to="/student/clubs">
                <Button variant="outline">Go to My Clubs</Button>
              </Link>
            </div>
          </div>
        ) : invitation ? (
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <div className="grid h-11 w-11 place-items-center rounded-xl bg-orange-500/10 text-orange-600">
                <UsersRound className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xs font-medium uppercase tracking-wider text-orange-600">
                  Student Club Invitation
                </div>
                <h1 className="text-xl font-semibold">{invitation.club_name}</h1>
                {invitation.club_college_name && (
                  <div className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Building2 className="h-3.5 w-3.5" />
                    <span>{invitation.club_college_name}</span>
                  </div>
                )}
              </div>
            </div>

            {invitation.club_description && (
              <p className="text-sm text-muted-foreground leading-relaxed rounded-lg bg-muted/40 p-3.5 border border-border/60">
                {invitation.club_description}
              </p>
            )}

            <div className="text-xs text-muted-foreground space-y-1">
              <div>
                Invited email:{" "}
                <span className="font-medium text-foreground">{invitation.email}</span>
              </div>
              {invitation.invited_by_name && (
                <div>
                  Invited by:{" "}
                  <span className="font-medium text-foreground">{invitation.invited_by_name}</span>
                </div>
              )}
              <div>
                Expires on:{" "}
                <span className="font-medium text-foreground">
                  {new Date(invitation.expires_at).toLocaleDateString()}
                </span>
              </div>
            </div>

            {invitation.status === "pending" ? (
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button onClick={handleAccept} disabled={acting !== null} className="gap-1.5">
                  {acting === "accept" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Accept Invitation
                </Button>
                <Button
                  variant="outline"
                  onClick={handleDecline}
                  disabled={acting !== null}
                  className="gap-1.5"
                >
                  {acting === "decline" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <XCircle className="h-4 w-4" />
                  )}
                  Decline
                </Button>
              </div>
            ) : invitation.status === "accepted" ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 space-y-3">
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  You are a member of {invitation.club_name}.
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="bg-white gap-1.5"
                  onClick={() => navigate({ to: "/student/clubs" })}
                >
                  View My Clubs <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                This invitation is currently{" "}
                <strong className="text-foreground">{invitation.status}</strong>.
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

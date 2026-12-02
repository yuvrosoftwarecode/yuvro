import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  clubService,
  getApiErrorMessage,
  getApiErrorPayload,
  type InviteEmailCheckResult,
  type StudentClub,
} from "@/services/clubService";

export function InviteClubMemberDialog({
  club,
  open,
  onOpenChange,
  onInvited,
}: {
  club: StudentClub | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onInvited: () => void;
}) {
  const [email, setEmail] = useState("");
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [checkResult, setCheckResult] = useState<InviteEmailCheckResult | null>(null);
  const [copiedSignup, setCopiedSignup] = useState(false);

  useEffect(() => {
    if (!open) {
      setEmail("");
      setChecking(false);
      setSending(false);
      setCheckResult(null);
      setCopiedSignup(false);
    }
  }, [open]);

  const runCheck = async (targetEmail = email): Promise<InviteEmailCheckResult | null> => {
    const cleaned = targetEmail.trim().toLowerCase();
    if (!cleaned) return null;
    setChecking(true);
    try {
      const result = await clubService.checkInviteEmail(cleaned);
      setCheckResult(result);
      return result;
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to verify email account"));
      return null;
    } finally {
      setChecking(false);
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!club) return;
    const cleaned = email.trim().toLowerCase();
    if (!cleaned) return;

    let verified = checkResult && checkResult.email === cleaned ? checkResult : null;
    if (!verified) {
      verified = await runCheck(cleaned);
    }
    if (!verified || !verified.account_exists || !verified.eligible) {
      return;
    }

    setSending(true);
    try {
      const invitation = await clubService.inviteMember(club.id, cleaned);
      if (invitation.email_warning) {
        toast.warning(invitation.email_warning);
      } else {
        toast.success(`Invitation sent to ${cleaned}`);
      }
      onOpenChange(false);
      onInvited();
    } catch (err: unknown) {
      const payload = getApiErrorPayload(err);
      if (payload?.code === "ACCOUNT_NOT_FOUND") {
        setCheckResult({
          email: cleaned,
          account_exists: false,
          eligible: false,
          code: "ACCOUNT_NOT_FOUND",
          message:
            payload.detail ||
            `No account exists for ${cleaned}. Please ask the user to create an account before sending an invitation.`,
          signup_url: payload.signup_url || `${window.location.origin}/auth?tab=signup`,
          user: null,
        });
      } else {
        toast.error(getApiErrorMessage(err, "Failed to send invitation"));
      }
    } finally {
      setSending(false);
    }
  };

  const signupUrl =
    checkResult?.signup_url ||
    (typeof window !== "undefined"
      ? `${window.location.origin}/auth?tab=signup`
      : "/auth?tab=signup");

  const copySignupLink = async () => {
    try {
      await navigator.clipboard.writeText(signupUrl);
      setCopiedSignup(true);
      toast.success("Account creation link copied to clipboard");
      setTimeout(() => setCopiedSignup(false), 2000);
    } catch {
      toast.error("Could not copy link");
    }
  };

  const normalizedInput = email.trim().toLowerCase();
  const emailMatchesCheck = checkResult !== null && checkResult.email === normalizedInput;
  const accountMissing = emailMatchesCheck && !checkResult.account_exists;
  const accountIneligible =
    emailMatchesCheck && checkResult.account_exists && !checkResult.eligible;
  const accountReady = emailMatchesCheck && checkResult.account_exists && checkResult.eligible;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite Student by Email</DialogTitle>
          <DialogDescription>
            Send an email invitation to join {club?.name || "this club"}. The user must already have
            a Yuvro student account.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleInviteSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="invite-email">
              Student Email <span className="text-destructive">*</span>
            </Label>
            <div className="flex gap-2">
              <Input
                id="invite-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="student@university.edu"
              />
              <Button
                type="button"
                variant="outline"
                disabled={checking || !email.trim()}
                onClick={() => runCheck()}
              >
                {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : "Check"}
              </Button>
            </div>
          </div>

          {accountMissing && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Account does not exist</div>
                  <p className="mt-0.5 text-amber-900">
                    No Yuvro account exists for <strong>{checkResult.email}</strong>. Please ask the
                    user to create an account before sending an invitation.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs bg-white"
                  onClick={copySignupLink}
                >
                  {copiedSignup ? (
                    <>
                      <Check className="h-3 w-3 mr-1 text-emerald-600" /> Copied Signup Link
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3 mr-1" /> Copy Account Creation Link
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs"
                  onClick={() => runCheck()}
                  disabled={checking}
                >
                  <RefreshCw className="h-3 w-3 mr-1" /> Re-check
                </Button>
              </div>
            </div>
          )}

          {accountIneligible && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2">
              <XCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Ineligible Account Role</div>
                <p className="mt-0.5">{checkResult.message}</p>
              </div>
            </div>
          )}

          {accountReady && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Student account verified</div>
                <p className="mt-0.5">
                  {checkResult.user
                    ? `${checkResult.user.full_name} (${checkResult.user.email}) is ready to be invited.`
                    : `${checkResult.email} has a registered Yuvro account and can be invited.`}
                </p>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                checking ||
                sending ||
                !email.trim() ||
                Boolean(accountMissing) ||
                Boolean(accountIneligible)
              }
            >
              {(checking || sending) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Send Invitation
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

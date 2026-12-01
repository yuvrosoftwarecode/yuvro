import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Users,
  Mail,
  UserPlus,
  Send,
  Search,
  Loader2,
  Trash2,
  Edit2,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

import { AdminShell, Badge, KpiCard } from "@/components/admin/AdminShell";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { restApiAuthUtil } from "@/utils/RestApiAuthUtil";
import {
  clubService,
  getApiErrorMessage,
  type AdminStudentListItem,
  type ApiErrorShape,
  type ClubInvitation,
  type ClubMember,
  type InviteEmailCheckResult,
  type StudentClub,
} from "@/services/clubService";

export const Route = createFileRoute("/admin/clubs/$id")({
  component: AdminClubDetailPage,
});

function AdminClubDetailPage() {
  const { id } = Route.useParams();
  const [club, setClub] = useState<StudentClub | null>(null);
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [invitations, setInvitations] = useState<ClubInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"members" | "invitations">("members");
  const [memberSearch, setMemberSearch] = useState("");
  const [inviteStatusFilter, setInviteStatusFilter] = useState("all");

  const [editOpen, setEditOpen] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [clubData, memberList, inviteList] = await Promise.all([
        clubService.getClub(id),
        clubService.listMembers(id),
        clubService.listInvitations(id),
      ]);
      setClub(clubData);
      setMembers(memberList);
      setInvitations(inviteList);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to load club details"));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRemoveMember = async (member: ClubMember) => {
    if (!confirm(`Remove ${member.user.full_name} (${member.user.email}) from this club?`)) {
      return;
    }
    try {
      await clubService.removeMember(id, member.id);
      toast.success("Member removed from club");
      await loadAll();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to remove member"));
    }
  };

  const handleResendInvitation = async (inv: ClubInvitation) => {
    try {
      const res = await clubService.resendInvitation(id, inv.id);
      if (res.email_warning) {
        toast.warning(res.email_warning);
      } else {
        toast.success(`Invitation resent to ${inv.email}`);
      }
      await loadAll();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to resend invitation"));
    }
  };

  const handleRevokeInvitation = async (inv: ClubInvitation) => {
    if (!confirm(`Revoke invitation for ${inv.email}?`)) return;
    try {
      await clubService.revokeInvitation(id, inv.id);
      toast.success(`Revoked invitation for ${inv.email}`);
      await loadAll();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to revoke invitation"));
    }
  };

  const filteredMembers = members.filter((m) => {
    if (!memberSearch.trim()) return true;
    const q = memberSearch.trim().toLowerCase();
    return (
      m.user.full_name.toLowerCase().includes(q) ||
      m.user.email.toLowerCase().includes(q) ||
      m.user.username.toLowerCase().includes(q)
    );
  });

  const filteredInvitations = invitations.filter((inv) =>
    inviteStatusFilter === "all" ? true : inv.status === inviteStatusFilter,
  );

  const pendingCount = invitations.filter((i) => i.status === "pending").length;
  const acceptedCount = invitations.filter((i) => i.status === "accepted").length;

  return (
    <AdminShell
      title={club ? club.name : "Student Club"}
      breadcrumb={["People", "Student Clubs", club?.name || "Club"]}
      right={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/clubs"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </Link>
          {club && (
            <>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => setEditOpen(true)}
              >
                <Edit2 className="h-3.5 w-3.5" /> Edit Club
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => setAddMemberOpen(true)}
              >
                <UserPlus className="h-3.5 w-3.5" /> Add Members
              </Button>
              <Button size="sm" className="gap-1.5" onClick={() => setInviteOpen(true)}>
                <Send className="h-3.5 w-3.5" /> Invite by Email
              </Button>
            </>
          )}
        </div>
      }
    >
      {loading && !club ? (
        <div className="flex items-center justify-center py-20 text-sm text-neutral-500 gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-[#f7931e]" />
          Loading club details...
        </div>
      ) : !club ? (
        <div className="rounded-xl border border-[#e5e5e5] bg-white p-10 text-center">
          <p className="text-sm text-neutral-600">Student club not found.</p>
          <Link
            to="/admin/clubs"
            className="text-xs text-[#f7931e] hover:underline mt-2 inline-block"
          >
            Return to Student Clubs
          </Link>
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-[#e5e5e5] bg-white p-5 mb-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <h2 className="text-base font-semibold text-neutral-900">{club.name}</h2>
                <Badge tone={club.is_active ? "success" : "muted"}>
                  {club.is_active ? "Active" : "Inactive"}
                </Badge>
              </div>
              <p className="text-sm text-neutral-600">
                {club.description || (
                  <span className="italic text-neutral-400">No description provided.</span>
                )}
              </p>
            </div>
            <div className="text-xs text-neutral-500 shrink-0">
              Created {new Date(club.created_at).toLocaleDateString()}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 mb-6">
            <KpiCard label="Student Members" value={members.length} icon={Users} />
            <KpiCard label="Pending Invites" value={pendingCount} icon={Mail} />
            <KpiCard label="Accepted Invites" value={acceptedCount} icon={CheckCircle2} />
          </div>

          <div className="rounded-xl border border-[#e5e5e5] bg-white shadow-xs overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-3 border-b border-[#e5e5e5]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveTab("members")}
                  className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                    activeTab === "members"
                      ? "border-[#f7931e] text-neutral-900"
                      : "border-transparent text-neutral-500 hover:text-neutral-800"
                  }`}
                >
                  Members ({members.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("invitations")}
                  className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                    activeTab === "invitations"
                      ? "border-[#f7931e] text-neutral-900"
                      : "border-transparent text-neutral-500 hover:text-neutral-800"
                  }`}
                >
                  Email Invitations ({invitations.length})
                </button>
              </div>

              {activeTab === "members" ? (
                <div className="flex items-center gap-2 rounded-md border border-input bg-white px-2.5 py-1 text-xs w-64 mb-2">
                  <Search className="h-3.5 w-3.5 text-neutral-400" />
                  <input
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Filter members..."
                    className="bg-transparent outline-none flex-1"
                  />
                </div>
              ) : (
                <select
                  value={inviteStatusFilter}
                  onChange={(e) => setInviteStatusFilter(e.target.value)}
                  className="text-xs border border-input rounded-md px-2.5 py-1.5 bg-white mb-2"
                >
                  <option value="all">All statuses</option>
                  <option value="pending">Pending</option>
                  <option value="accepted">Accepted</option>
                  <option value="declined">Declined</option>
                  <option value="expired">Expired</option>
                  <option value="revoked">Revoked</option>
                </select>
              )}
            </div>

            {activeTab === "members" ? (
              filteredMembers.length === 0 ? (
                <div className="py-14 text-center px-4">
                  <Users className="h-9 w-9 text-neutral-300 mx-auto mb-2.5" />
                  <p className="text-sm font-medium text-neutral-800">
                    {memberSearch ? "No matching members" : "No members in this club yet"}
                  </p>
                  <p className="text-xs text-neutral-500 mt-1">
                    Add existing students directly or invite them by email.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-[11px] uppercase tracking-wide text-neutral-500 bg-neutral-50 border-b border-[#e5e5e5]">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5">Student</th>
                        <th className="text-left font-medium px-4 py-2.5">Email</th>
                        <th className="text-left font-medium px-4 py-2.5">College</th>
                        <th className="text-left font-medium px-4 py-2.5">Role</th>
                        <th className="text-left font-medium px-4 py-2.5">Joined</th>
                        <th className="text-right font-medium px-4 py-2.5">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMembers.map((m) => (
                        <tr key={m.id} className="border-t border-[#e5e5e5]/70 hover:bg-[#fffbf6]">
                          <td className="px-4 py-2.5 font-medium text-neutral-900">
                            {m.user.full_name}
                          </td>
                          <td className="px-4 py-2.5 text-neutral-600">{m.user.email}</td>
                          <td className="px-4 py-2.5 text-xs text-neutral-500">
                            {m.user.college || "-"}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge tone="primary">Student</Badge>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-neutral-500">
                            {new Date(m.joined_at).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemoveMember(m)}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : filteredInvitations.length === 0 ? (
              <div className="py-14 text-center px-4">
                <Mail className="h-9 w-9 text-neutral-300 mx-auto mb-2.5" />
                <p className="text-sm font-medium text-neutral-800">No invitations found</p>
                <p className="text-xs text-neutral-500 mt-1">
                  Click "Invite by Email" to send a club invitation to a registered student.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-[11px] uppercase tracking-wide text-neutral-500 bg-neutral-50 border-b border-[#e5e5e5]">
                    <tr>
                      <th className="text-left font-medium px-4 py-2.5">Email</th>
                      <th className="text-left font-medium px-4 py-2.5">Status</th>
                      <th className="text-left font-medium px-4 py-2.5">Invited By</th>
                      <th className="text-left font-medium px-4 py-2.5">Sent</th>
                      <th className="text-left font-medium px-4 py-2.5">Expires</th>
                      <th className="text-right font-medium px-4 py-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredInvitations.map((inv) => {
                      const tone =
                        inv.status === "accepted"
                          ? "success"
                          : inv.status === "pending"
                            ? "primary"
                            : inv.status === "declined" || inv.status === "revoked"
                              ? "destructive"
                              : "warning";
                      return (
                        <tr
                          key={inv.id}
                          className="border-t border-[#e5e5e5]/70 hover:bg-[#fffbf6]"
                        >
                          <td className="px-4 py-2.5 font-medium text-neutral-900">{inv.email}</td>
                          <td className="px-4 py-2.5">
                            <Badge tone={tone}>{inv.status}</Badge>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-neutral-600">
                            {inv.invited_by_name || "-"}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-neutral-500">
                            {new Date(inv.created_at).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-neutral-500">
                            {new Date(inv.expires_at).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {(inv.status === "pending" || inv.status === "expired") && (
                                <button
                                  type="button"
                                  onClick={() => handleResendInvitation(inv)}
                                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-neutral-700 border border-[#e5e5e5] hover:bg-neutral-50"
                                >
                                  <RefreshCw className="h-3 w-3" /> Resend
                                </button>
                              )}
                              {inv.status === "pending" && (
                                <button
                                  type="button"
                                  onClick={() => handleRevokeInvitation(inv)}
                                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                                >
                                  <XCircle className="h-3 w-3" /> Revoke
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <EditClubDialog
            club={club}
            open={editOpen}
            onOpenChange={setEditOpen}
            onUpdated={loadAll}
          />
          <AddClubMembersDialog
            club={club}
            existingMemberUserIds={new Set(members.map((m) => m.user.id))}
            open={addMemberOpen}
            onOpenChange={setAddMemberOpen}
            onAdded={loadAll}
          />
          <InviteMemberDialog
            club={club}
            open={inviteOpen}
            onOpenChange={setInviteOpen}
            onInvited={() => {
              setActiveTab("invitations");
              loadAll();
            }}
          />
        </>
      )}
    </AdminShell>
  );
}

function EditClubDialog({
  club,
  open,
  onOpenChange,
  onUpdated,
}: {
  club: StudentClub;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onUpdated: () => void;
}) {
  const [name, setName] = useState(club.name);
  const [description, setDescription] = useState(club.description);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(club.name);
      setDescription(club.description);
      setSaving(false);
    }
  }, [open, club]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Club name is required");
      return;
    }
    setSaving(true);
    try {
      await clubService.updateClub(club.id, {
        name: name.trim(),
        description: description.trim(),
      });
      toast.success("Club updated");
      onOpenChange(false);
      onUpdated();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to update club"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Student Club</DialogTitle>
          <DialogDescription>Update club name and description.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="edit-club-name">
              Club Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="edit-club-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-club-desc">Description</Label>
            <Textarea
              id="edit-club-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Changes
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AddClubMembersDialog({
  club,
  existingMemberUserIds,
  open,
  onOpenChange,
  onAdded,
}: {
  club: StudentClub;
  existingMemberUserIds: Set<string>;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onAdded: () => void;
}) {
  const [search, setSearch] = useState("");
  const [students, setStudents] = useState<AdminStudentListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setSearch("");
      setSelectedIds(new Set());
      return;
    }

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await restApiAuthUtil.get<{ results?: AdminStudentListItem[] }>(
          `/auth/users/?role=student&page=1&page_size=25&search=${encodeURIComponent(search.trim())}`,
        );
        setStudents(res?.results || []);
      } catch (err) {
        console.error("Failed to fetch students:", err);
      } finally {
        setLoading(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [open, search]);

  const toggleUser = (userId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const handleAdd = async () => {
    if (selectedIds.size === 0) return;
    setSubmitting(true);
    try {
      const res = await clubService.addMembers(club.id, {
        user_ids: Array.from(selectedIds),
      });
      toast.success(
        `Added ${res.added_count} student${res.added_count === 1 ? "" : "s"} to ${club.name}`,
      );
      onOpenChange(false);
      onAdded();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to add members"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add Student Members</DialogTitle>
          <DialogDescription>
            Select registered student accounts to add directly to {club.name}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 pt-2">
          <div className="flex items-center gap-2 rounded-md border border-input px-2.5 py-1.5 text-sm">
            <Search className="h-4 w-4 text-neutral-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search students by name or email..."
              className="bg-transparent outline-none flex-1 text-sm"
            />
          </div>

          <div className="max-h-72 overflow-y-auto border rounded-md divide-y">
            {loading ? (
              <div className="py-10 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[#f7931e]" />
                Searching students...
              </div>
            ) : students.length === 0 ? (
              <div className="py-10 text-center text-xs text-neutral-500">
                No student accounts found.
              </div>
            ) : (
              students.map((s) => {
                const alreadyMember = existingMemberUserIds.has(s.id);
                const fullName = `${s.first_name || ""} ${s.last_name || ""}`.trim() || s.username;
                const checked = selectedIds.has(s.id);
                return (
                  <label
                    key={s.id}
                    className={`flex items-center gap-3 px-3 py-2.5 text-sm ${
                      alreadyMember
                        ? "bg-neutral-50 opacity-60 cursor-not-allowed"
                        : "cursor-pointer hover:bg-[#fffbf6]"
                    }`}
                  >
                    <Checkbox
                      checked={alreadyMember || checked}
                      disabled={alreadyMember}
                      onCheckedChange={() => !alreadyMember && toggleUser(s.id)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-neutral-900 truncate">{fullName}</div>
                      <div className="text-xs text-neutral-500 truncate">{s.email}</div>
                    </div>
                    {alreadyMember && <Badge tone="muted">Already member</Badge>}
                  </label>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-neutral-500">{selectedIds.size} selected</span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={submitting || selectedIds.size === 0}
                onClick={handleAdd}
              >
                {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Add Selected
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function InviteMemberDialog({
  club,
  open,
  onOpenChange,
  onInvited,
}: {
  club: StudentClub;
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
    const cleaned = email.trim().toLowerCase();
    if (!cleaned) return;

    // Verify account existence first if not yet checked for this exact email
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
      const apiErr = err as ApiErrorShape | undefined;
      if (apiErr?.data?.code === "ACCOUNT_NOT_FOUND") {
        setCheckResult({
          email: cleaned,
          account_exists: false,
          eligible: false,
          code: "ACCOUNT_NOT_FOUND",
          message:
            apiErr.data.detail ||
            `No account exists for ${cleaned}. Please ask the user to create an account before sending an invitation.`,
          signup_url: apiErr.data.signup_url || `${window.location.origin}/auth?tab=signup`,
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
      toast.success("Signup link copied to clipboard");
      setTimeout(() => setCopiedSignup(false), 2000);
    } catch {
      toast.error("Could not copy link");
    }
  };

  const emailChangedSinceCheck = checkResult && checkResult.email !== email.trim().toLowerCase();
  const accountMissing = checkResult && !emailChangedSinceCheck && !checkResult.account_exists;
  const accountIneligible =
    checkResult && !emailChangedSinceCheck && checkResult.account_exists && !checkResult.eligible;
  const accountReady =
    checkResult && !emailChangedSinceCheck && checkResult.account_exists && checkResult.eligible;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite Student by Email</DialogTitle>
          <DialogDescription>
            Send an email invitation to join {club.name}. The user must already have a Yuvro student
            account.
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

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
  CheckCircle2,
  RefreshCw,
  XCircle,
  Building2,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";

import { AdminShell, Badge, KpiCard } from "@/components/admin/AdminShell";
import {
  ClubCollegeSelect,
  type ClubCollegeSelection,
} from "@/components/admin/ClubCollegeSelect";
import { InviteClubMemberDialog } from "@/components/admin/InviteClubMemberDialog";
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
  type ClubInvitation,
  type ClubMember,
  type StudentClub,
} from "@/services/clubService";
import {
  referralService,
  type AdminReferrerDetails,
  type StudentReferralCountEntry,
} from "@/services/referralService";

export const Route = createFileRoute("/admin/clubs/$id")({
  component: AdminClubDetailPage,
});

function AdminClubDetailPage() {
  const { id } = Route.useParams();
  const [club, setClub] = useState<StudentClub | null>(null);
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [invitations, setInvitations] = useState<ClubInvitation[]>([]);
  const [referralCounts, setReferralCounts] = useState<Record<string, StudentReferralCountEntry>>({});
  const [countsLoading, setCountsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"members" | "invitations">("members");
  const [memberSearch, setMemberSearch] = useState("");
  const [inviteStatusFilter, setInviteStatusFilter] = useState("all");

  const [editOpen, setEditOpen] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [referralDetailTarget, setReferralDetailTarget] = useState<{
    member: ClubMember;
    yhubUserId: string;
  } | null>(null);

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

      if (memberList.length > 0) {
        setCountsLoading(true);
        referralService
          .getAdminStudentReferralCounts(
            memberList.map((m) => ({ id: m.user.id, email: m.user.email })),
          )
          .then((counts) => setReferralCounts(counts))
          .catch((err) => {
            console.warn("Failed to load student referral counts:", err);
          })
          .finally(() => setCountsLoading(false));
      } else {
        setReferralCounts({});
      }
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
      m.user.username.toLowerCase().includes(q) ||
      (m.user.college || "").toLowerCase().includes(q)
    );
  });

  const filteredInvitations = invitations.filter((inv) =>
    inviteStatusFilter === "all" ? true : inv.status === inviteStatusFilter,
  );

  const pendingCount = invitations.filter((i) => i.status === "pending").length;
  const acceptedCount = invitations.filter((i) => i.status === "accepted").length;
  const totalJoinedViaMembers = members.reduce(
    (sum, m) => sum + (referralCounts[m.user.id]?.joined_count ?? 0),
    0,
  );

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
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-base font-semibold text-neutral-900">{club.name}</h2>
                <Badge tone={club.is_active ? "success" : "muted"}>
                  {club.is_active ? "Active" : "Inactive"}
                </Badge>
                {club.college_name && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#e5e5e5] bg-neutral-50 px-2 py-0.5 text-xs text-neutral-700">
                    <Building2 className="h-3 w-3 text-[#f7931e]" />
                    {club.college_name}
                  </span>
                )}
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

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
            <KpiCard label="Student Members" value={members.length} icon={Users} />
            <KpiCard
              label="Joined via Members"
              value={countsLoading && members.length > 0 ? "-" : totalJoinedViaMembers}
              icon={UserCheck}
            />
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
                        <th className="text-center font-medium px-4 py-2.5">Students Joined</th>
                        <th className="text-left font-medium px-4 py-2.5">Joined</th>
                        <th className="text-right font-medium px-4 py-2.5">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMembers.map((m) => {
                        const refInfo = referralCounts[m.user.id];
                        const joinedCount = refInfo?.joined_count ?? 0;
                        const yhubUserId = refInfo?.yhub_user_id;
                        return (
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
                            <td className="px-4 py-2.5 text-center">
                              {countsLoading && !refInfo ? (
                                <span className="text-xs text-neutral-400">-</span>
                              ) : joinedCount > 0 && yhubUserId ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReferralDetailTarget({ member: m, yhubUserId })
                                  }
                                  title="View students who joined through this student"
                                  className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 transition-colors tabular-nums"
                                >
                                  <UserCheck className="h-3 w-3" />
                                  {joinedCount}
                                </button>
                              ) : (
                                <span className="inline-flex items-center rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-600 tabular-nums">
                                  {joinedCount}
                                </span>
                              )}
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
                        );
                      })}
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
          <InviteClubMemberDialog
            club={club}
            open={inviteOpen}
            onOpenChange={setInviteOpen}
            onInvited={() => {
              setActiveTab("invitations");
              loadAll();
            }}
          />
          <JoinedStudentsDialog
            target={referralDetailTarget}
            onClose={() => setReferralDetailTarget(null)}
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
  const [college, setCollege] = useState<ClubCollegeSelection>({
    collegeId: club.college,
    collegeName: club.college_name || "",
  });
  const [description, setDescription] = useState(club.description);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(club.name);
      setCollege({
        collegeId: club.college,
        collegeName: club.college_name || "",
      });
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
      const trimmedCollege = college.collegeName.trim();
      await clubService.updateClub(club.id, {
        name: name.trim(),
        description: description.trim(),
        ...(college.collegeId
          ? { college: college.collegeId }
          : trimmedCollege
            ? { college: null, college_name: trimmedCollege }
            : { college: null }),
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
          <DialogDescription>Update club name, college, and description.</DialogDescription>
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
            <Label htmlFor="edit-club-college">College</Label>
            <ClubCollegeSelect id="edit-club-college" value={college} onChange={setCollege} />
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
                      <div className="text-xs text-neutral-500 truncate">
                        {s.email}
                        {s.college ? ` · ${s.college}` : ""}
                      </div>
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

function JoinedStudentsDialog({
  target,
  onClose,
}: {
  target: { member: ClubMember; yhubUserId: string } | null;
  onClose: () => void;
}) {
  const [details, setDetails] = useState<AdminReferrerDetails | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!target) {
      setDetails(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    referralService
      .getAdminStudentDetails(target.yhubUserId)
      .then((res) => {
        if (!cancelled) setDetails(res);
      })
      .catch((err) => {
        console.error("Failed to load referred students:", err);
        if (!cancelled) toast.error("Failed to load referred students");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const acceptedReferrals =
    details?.referrals.filter((r) => r.status.toLowerCase() === "accepted") || [];

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Students Joined via {target?.member.user.full_name}</DialogTitle>
          <DialogDescription>
            Students who registered on Yuvro through {target?.member.user.email}.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-neutral-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#f7931e]" />
            Loading referred students...
          </div>
        ) : acceptedReferrals.length === 0 ? (
          <div className="py-8 text-center text-xs text-neutral-500">
            No students have joined through this student yet.
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto rounded-md border border-[#e5e5e5]">
            <table className="w-full text-xs">
              <thead className="bg-neutral-50 text-[11px] uppercase tracking-wide text-neutral-500 border-b border-[#e5e5e5]">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Student</th>
                  <th className="px-3 py-2 text-left font-medium">Email</th>
                  <th className="px-3 py-2 text-right font-medium">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e5e5e5]/70">
                {acceptedReferrals.map((ref) => (
                  <tr key={ref.id} className="hover:bg-[#fffbf6]">
                    <td className="px-3 py-2 font-medium text-neutral-900">
                      {ref.referred_name}
                    </td>
                    <td className="px-3 py-2 text-neutral-600">{ref.referred_email || "-"}</td>
                    <td className="px-3 py-2 text-right text-neutral-500">
                      {ref.registration_date
                        ? new Date(ref.registration_date).toLocaleDateString()
                        : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

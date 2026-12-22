import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Trophy,
  UserPlus,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";

import { AdminShell, Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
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
import { Textarea } from "@/components/ui/textarea";
import {
  collegeService,
  type CollegeMemberRecord,
  type CollegeRecord,
} from "@/services/collegeService";
import type { StudentClub } from "@/services/clubService";
import {
  contestService,
  extractContestApiError,
  type BackendContest,
} from "@/services/contestService";

export const Route = createFileRoute("/admin/colleges/$collegeId")({
  component: AdminCollegeDetailPage,
});

function AdminCollegeDetailPage() {
  const { collegeId } = Route.useParams();
  const [college, setCollege] = useState<CollegeRecord | null>(null);
  const [admins, setAdmins] = useState<CollegeMemberRecord[]>([]);
  const [members, setMembers] = useState<CollegeMemberRecord[]>([]);
  const [clubs, setClubs] = useState<StudentClub[]>([]);
  const [contests, setContests] = useState<BackendContest[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"admins" | "clubs" | "members" | "contests">("admins");

  // Edit College dialog
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editRegex, setEditRegex] = useState("");
  const [editStatus, setEditStatus] = useState<"approved" | "pending" | "rejected">("approved");
  const [savingCollege, setSavingCollege] = useState(false);

  // Add College Admin dialog
  const [adminDialogOpen, setAdminDialogOpen] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");
  const [adminFirst, setAdminFirst] = useState("");
  const [adminLast, setAdminLast] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [savingAdmin, setSavingAdmin] = useState(false);

  // Create Club dialog
  const [clubDialogOpen, setClubDialogOpen] = useState(false);
  const [clubName, setClubName] = useState("");
  const [clubDesc, setClubDesc] = useState("");
  const [savingClub, setSavingClub] = useState(false);

  // Assign Club Head / Member dialog
  const [assignClub, setAssignClub] = useState<StudentClub | null>(null);
  const [assignRole, setAssignRole] = useState<"college_club_head" | "college_club_member">(
    "college_club_head",
  );
  const [assignEmail, setAssignEmail] = useState("");
  const [assignFirst, setAssignFirst] = useState("");
  const [assignLast, setAssignLast] = useState("");
  const [assignPassword, setAssignPassword] = useState("");
  const [savingAssign, setSavingAssign] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [col, adminsList, membersList, clubsList, allContests] = await Promise.all([
        collegeService.getCollege(collegeId),
        collegeService.listCollegeAdmins(collegeId),
        collegeService.listCollegeMembers(collegeId),
        collegeService.listCollegeClubs({ college_id: collegeId }),
        contestService.getAllContests(),
      ]);
      setCollege(col);
      setAdmins(adminsList);
      setMembers(membersList);
      setClubs(clubsList);
      setContests(
        allContests.filter(
          (c) =>
            (c.allowed_colleges || []).includes(collegeId) ||
            clubsList.some((cl) => cl.id === c.club),
        ),
      );
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to load college details"));
    } finally {
      setLoading(false);
    }
  }, [collegeId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openEditCollege = () => {
    if (!college) return;
    setEditName(college.name);
    setEditRegex(college.college_email_regex || "");
    setEditStatus(college.verification_status);
    setEditOpen(true);
  };

  const handleSaveCollege = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCollege(true);
    try {
      await collegeService.updateCollege(collegeId, {
        name: editName.trim(),
        college_email_regex: editRegex.trim(),
        verification_status: editStatus,
      });
      toast.success("College settings saved.");
      setEditOpen(false);
      loadAll();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to update college"));
    } finally {
      setSavingCollege(false);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAdmin(true);
    try {
      await collegeService.createCollegeAdmin(collegeId, {
        email: adminEmail.trim(),
        first_name: adminFirst.trim(),
        last_name: adminLast.trim(),
        password: adminPassword || undefined,
      });
      toast.success("College Admin account configured.");
      setAdminDialogOpen(false);
      setAdminEmail("");
      setAdminFirst("");
      setAdminLast("");
      setAdminPassword("");
      loadAll();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to assign college admin"));
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleRemoveAdmin = async (member: CollegeMemberRecord) => {
    if (!window.confirm(`Remove college admin "${member.email}"?`)) return;
    try {
      await collegeService.removeCollegeAdmin(collegeId, member.id);
      toast.success("College admin removed.");
      loadAll();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to remove college admin"));
    }
  };

  const handleCreateClub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clubName.trim()) return;
    setSavingClub(true);
    try {
      await collegeService.createCollegeClub({
        name: clubName.trim(),
        description: clubDesc.trim(),
        college: collegeId,
      });
      toast.success("College club created.");
      setClubDialogOpen(false);
      setClubName("");
      setClubDesc("");
      loadAll();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to create club"));
    } finally {
      setSavingClub(false);
    }
  };

  const handleAssignClubMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignClub) return;
    setSavingAssign(true);
    try {
      await collegeService.assignClubMember(assignClub.id, {
        email: assignEmail.trim(),
        role: assignRole,
        first_name: assignFirst.trim(),
        last_name: assignLast.trim(),
        password: assignPassword || undefined,
      });
      toast.success(`Assigned ${assignEmail.trim()} as ${assignRole}`);
      setAssignClub(null);
      setAssignEmail("");
      setAssignFirst("");
      setAssignLast("");
      setAssignPassword("");
      loadAll();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to assign club user"));
    } finally {
      setSavingAssign(false);
    }
  };

  const handleRemoveMember = async (member: CollegeMemberRecord) => {
    if (!window.confirm(`Remove ${member.email} (${member.role}) from this college?`)) return;
    try {
      await collegeService.removeCollegeMember(collegeId, member.id);
      toast.success("Member removed.");
      loadAll();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to remove member"));
    }
  };

  return (
    <AdminShell
      title={college?.name || "College Details"}
      breadcrumb={["People", "Colleges", college?.name || "Manage"]}
      right={
        <div className="flex items-center gap-2">
          <Link
            to="/admin/colleges"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Colleges
          </Link>
          {college && (
            <Button variant="outline" size="sm" onClick={openEditCollege} className="gap-1.5">
              <Pencil className="h-3.5 w-3.5" />
              Edit College
            </Button>
          )}
          <Button size="sm" onClick={() => setAdminDialogOpen(true)} className="gap-1.5">
            <UserPlus className="h-3.5 w-3.5" />
            Add College Admin
          </Button>
        </div>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-16 text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          Loading college workspace...
        </div>
      ) : !college ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          College not found.
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="College Admins"
              value={admins.length}
              delta="role: college_admin"
              icon={ShieldCheck}
            />
            <KpiCard
              label="Clubs"
              value={clubs.length}
              delta="Campus student clubs"
              icon={UsersRound}
            />
            <KpiCard
              label="Total Staff & Club Roles"
              value={members.length}
              delta="Admins, heads & members"
              icon={UserPlus}
            />
            <KpiCard
              label="College Contests"
              value={contests.length}
              delta="Targeted or club-hosted"
              icon={Trophy}
            />
          </div>

          <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
            {[
              { id: "admins", label: `College Admins (${admins.length})` },
              { id: "clubs", label: `Clubs (${clubs.length})` },
              { id: "members", label: `All College Roles (${members.length})` },
              { id: "contests", label: `Contests (${contests.length})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`rounded-lg px-3.5 py-1.5 text-[13px] font-medium border transition-colors ${
                  tab === item.id
                    ? "bg-[#ffebd1] border-[#f7931e] text-[#171717] font-semibold"
                    : "border-slate-200 bg-white text-neutral-700 hover:bg-[#fffbf6] hover:text-neutral-900 hover:border-[#f7931e]/50"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === "admins" && (
            <Panel
              title="College Admin Accounts"
              action={
                <Button size="sm" onClick={() => setAdminDialogOpen(true)} className="gap-1.5">
                  <Plus className="h-3.5 w-3.5" />
                  Create College Admin
                </Button>
              }
            >
              {admins.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No college admin assigned yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-4">Name</th>
                        <th className="px-3 py-2">Email</th>
                        <th className="px-3 py-2">Role</th>
                        <th className="py-2 pl-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {admins.map((a) => (
                        <tr key={a.id}>
                          <td className="py-3 pr-4 font-medium text-slate-900">
                            {a.full_name}
                          </td>
                          <td className="px-3 py-3 text-slate-600">{a.email}</td>
                          <td className="px-3 py-3">
                            <Badge tone="ui">{a.role}</Badge>
                          </td>
                          <td className="py-3 pl-3 text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => handleRemoveAdmin(a)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-red-500" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}

          {tab === "clubs" && (
            <Panel
              title="College Clubs"
              action={
                <Button size="sm" onClick={() => setClubDialogOpen(true)} className="gap-1.5">
                  <Plus className="h-3.5 w-3.5" />
                  Create Club
                </Button>
              }
            >
              {clubs.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No clubs created for this college yet.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {clubs.map((cl) => (
                    <div
                      key={cl.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/40 p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-semibold text-slate-900">{cl.name}</h3>
                          <p className="mt-1 text-xs text-slate-600">
                            {cl.description || "No description provided."}
                          </p>
                        </div>
                        <Badge tone={cl.is_active ? "success" : "muted"}>
                          {cl.is_active ? "Active" : "Inactive"}
                        </Badge>
                      </div>
                      <div className="mt-4 flex items-center justify-between border-t border-slate-200/80 pt-3 text-xs text-slate-600">
                        <span>{cl.member_count || 0} members</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAssignClub(cl);
                            setAssignRole("college_club_head");
                          }}
                          className="h-7 gap-1 px-2.5 text-xs"
                        >
                          <UserPlus className="h-3 w-3" />
                          Assign Head / Member
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}

          {tab === "members" && (
            <Panel title="All College Role Assignments">
              {members.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">No members yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-4">Name</th>
                        <th className="px-3 py-2">Email</th>
                        <th className="px-3 py-2">Role</th>
                        <th className="py-2 pl-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {members.map((m) => (
                        <tr key={m.id}>
                          <td className="py-3 pr-4 font-medium text-slate-900">
                            {m.full_name}
                          </td>
                          <td className="px-3 py-3 text-slate-600">{m.email}</td>
                          <td className="px-3 py-3">
                            <Badge
                              tone={
                                m.role === "college_admin"
                                  ? "ui"
                                  : m.role === "college_club_head"
                                    ? "warning"
                                    : "muted"
                              }
                            >
                              {m.role}
                            </Badge>
                          </td>
                          <td className="py-3 pl-3 text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => handleRemoveMember(m)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-red-500" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}

          {tab === "contests" && (
            <Panel
              title="Contests Associated With This College"
              action={
                <Button size="sm" asChild className="gap-1.5">
                  <Link
                    to="/admin/contests/new"
                    search={
                      {
                        collegeId,
                        returnTo: `/admin/colleges/${collegeId}`,
                      } as any
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create Contest
                  </Link>
                </Button>
              }
            >
              {contests.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-sm text-slate-500">
                    No contests targeted to this college yet.
                  </p>
                  <Button size="sm" asChild className="mt-3 gap-1.5">
                    <Link
                      to="/admin/contests/new"
                      search={
                        {
                          collegeId,
                          returnTo: `/admin/colleges/${collegeId}`,
                        } as any
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create Contest
                    </Link>
                  </Button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-4">Contest</th>
                        <th className="px-3 py-2">Club</th>
                        <th className="px-3 py-2">Visibility</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Registrations</th>
                        <th className="py-2 pl-3 text-right">View</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {contests.map((c) => (
                        <tr key={c.id}>
                          <td className="py-3 pr-4 font-medium text-slate-900">{c.title}</td>
                          <td className="px-3 py-3 text-slate-600">{c.club_name || "—"}</td>
                          <td className="px-3 py-3">
                            <Badge tone={c.visibility === "public" ? "success" : "warning"}>
                              {c.visibility === "public" ? "Public" : "Selected Colleges"}
                            </Badge>
                          </td>
                          <td className="px-3 py-3 text-slate-600">{c.publish_status}</td>
                          <td className="px-3 py-3 text-slate-600">{c.participants_count}</td>
                          <td className="py-3 pl-3 text-right">
                            <Link
                              to="/admin/contests/$id"
                              params={{ id: c.id }}
                              className="text-xs font-medium text-orange-600 hover:underline"
                            >
                              Open
                            </Link>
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

      {/* Edit College Dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit College Settings</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveCollege} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input value={editName} onChange={(e) => setEditName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>College Email Regex</Label>
              <Input
                value={editRegex}
                onChange={(e) => setEditRegex(e.target.value)}
                placeholder="@college\.edu$"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Verification Status</Label>
              <select
                value={editStatus}
                onChange={(e) =>
                  setEditStatus(e.target.value as "approved" | "pending" | "rejected")
                }
                className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingCollege}>
                {savingCollege && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add College Admin Dialog */}
      <Dialog open={adminDialogOpen} onOpenChange={setAdminDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create College Admin</DialogTitle>
            <DialogDescription>
              Creates or promotes an account to <code>college_admin</code> for{" "}
              <strong>{college?.name}</strong>.
              {college?.college_email_regex && (
                <>
                  {" "}
                  Email must match <code>{college.college_email_regex}</code>.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateAdmin} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>First Name</Label>
                <Input
                  value={adminFirst}
                  onChange={(e) => setAdminFirst(e.target.value)}
                  placeholder="Jane"
                />
              </div>
              <div className="space-y-1">
                <Label>Last Name</Label>
                <Input
                  value={adminLast}
                  onChange={(e) => setAdminLast(e.target.value)}
                  placeholder="Doe"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Email *</Label>
              <Input
                type="email"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="admin@college.edu"
                required
              />
            </div>
            <div className="space-y-1">
              <Label>Password (required for new account, min 8 chars)</Label>
              <Input
                type="password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Leave blank if account already exists"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setAdminDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingAdmin}>
                {savingAdmin && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save College Admin
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Club Dialog */}
      <Dialog open={clubDialogOpen} onOpenChange={setClubDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create College Club</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateClub} className="space-y-3">
            <div className="space-y-1">
              <Label>Club Name *</Label>
              <Input
                value={clubName}
                onChange={(e) => setClubName(e.target.value)}
                placeholder="e.g. ACM Coding Club"
                required
              />
            </div>
            <div className="space-y-1">
              <Label>Description</Label>
              <Textarea
                value={clubDesc}
                onChange={(e) => setClubDesc(e.target.value)}
                placeholder="Describe this club's focus..."
                rows={3}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setClubDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingClub}>
                {savingClub && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create Club
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Assign Club Head / Member Dialog */}
      <Dialog open={!!assignClub} onOpenChange={(open) => !open && setAssignClub(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Assign Role in {assignClub?.name}</DialogTitle>
            <DialogDescription>
              Assign or create a user with role <code>college_club_head</code> or{" "}
              <code>college_club_member</code>.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAssignClubMember} className="space-y-3">
            <div className="space-y-1">
              <Label>Role</Label>
              <select
                value={assignRole}
                onChange={(e) =>
                  setAssignRole(
                    e.target.value as "college_club_head" | "college_club_member",
                  )
                }
                className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="college_club_head">College Club Head (college_club_head)</option>
                <option value="college_club_member">College Club Member (college_club_member)</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>First Name</Label>
                <Input
                  value={assignFirst}
                  onChange={(e) => setAssignFirst(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Last Name</Label>
                <Input
                  value={assignLast}
                  onChange={(e) => setAssignLast(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Email *</Label>
              <Input
                type="email"
                value={assignEmail}
                onChange={(e) => setAssignEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <Label>Password (required if new account, min 8 chars)</Label>
              <Input
                type="password"
                value={assignPassword}
                onChange={(e) => setAssignPassword(e.target.value)}
                placeholder="Leave blank if account already exists"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setAssignClub(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingAssign}>
                {savingAssign && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Assign User
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </AdminShell>
  );
}

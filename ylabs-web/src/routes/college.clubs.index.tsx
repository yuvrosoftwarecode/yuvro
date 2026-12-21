import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Crown,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Badge, KpiCard, Panel } from "@/components/admin/AdminShell";
import { CollegeShell } from "@/components/college/CollegeShell";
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
import { useAuth } from "@/lib/auth";
import {
  clubService,
  type ClubMember,
  type StudentClub,
} from "@/services/clubService";
import {
  collegeService,
  type CollegeMemberRecord,
  type EligibleCollegeUser,
  type MyCollegeOverview,
} from "@/services/collegeService";
import { extractContestApiError } from "@/services/contestService";
import { getUserRole } from "@/utils/authGuards";

export const Route = createFileRoute("/college/clubs/")({
  component: CollegeClubsPage,
});

interface PendingMemberRow {
  email: string;
  first_name: string;
  last_name: string;
  password: string;
}

function emptyMemberRow(): PendingMemberRow {
  return { email: "", first_name: "", last_name: "", password: "" };
}

function CollegeClubsPage() {
  const { user } = useAuth();
  const role = getUserRole(user);
  const isCollegeAdmin = role === "college_admin";

  const [overview, setOverview] = useState<MyCollegeOverview | null>(null);
  const [clubs, setClubs] = useState<StudentClub[]>([]);
  const [collegeMembers, setCollegeMembers] = useState<CollegeMemberRecord[]>([]);
  const [eligibleUsers, setEligibleUsers] = useState<EligibleCollegeUser[]>([]);
  const [selectedClub, setSelectedClub] = useState<StudentClub | null>(null);
  const [clubMembers, setClubMembers] = useState<ClubMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingClubMembers, setLoadingClubMembers] = useState(false);

  // Create / Edit Club dialog
  const [clubDialogOpen, setClubDialogOpen] = useState(false);
  const [editingClub, setEditingClub] = useState<StudentClub | null>(null);
  const [clubName, setClubName] = useState("");
  const [clubDesc, setClubDesc] = useState("");
  const [savingClub, setSavingClub] = useState(false);

  // Dedicated Assign Club Head dialog (role: college_club_head)
  const [headDialogOpen, setHeadDialogOpen] = useState(false);
  const [headClubId, setHeadClubId] = useState("");
  const [headClubLocked, setHeadClubLocked] = useState(false);
  const [headEmail, setHeadEmail] = useState("");
  const [headFirst, setHeadFirst] = useState("");
  const [headLast, setHeadLast] = useState("");
  const [headPassword, setHeadPassword] = useState("");
  const [headSearch, setHeadSearch] = useState("");
  const [savingHead, setSavingHead] = useState(false);

  // Dedicated Add Club Members dialog (role: college_club_member, multi-select + batch rows)
  const [membersDialogOpen, setMembersDialogOpen] = useState(false);
  const [membersClubId, setMembersClubId] = useState("");
  const [membersClubLocked, setMembersClubLocked] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");
  const [selectedExistingEmails, setSelectedExistingEmails] = useState<string[]>([]);
  const [manualMemberRows, setManualMemberRows] = useState<PendingMemberRow[]>([
    emptyMemberRow(),
  ]);
  const [savingMembers, setSavingMembers] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, clubsList] = await Promise.all([
        collegeService.getMyCollegeOverview(),
        collegeService.listCollegeClubs(),
      ]);
      setOverview(ov);
      setClubs(clubsList);

      if (ov?.college?.id && isCollegeAdmin) {
        const [mems, eligible] = await Promise.all([
          collegeService.listCollegeMembers(ov.college.id),
          collegeService.listEligibleCollegeUsers(ov.college.id).catch(() => []),
        ]);
        setCollegeMembers(mems);
        setEligibleUsers(eligible);
      }

      if (clubsList.length > 0) {
        setSelectedClub((prev) => {
          const match = prev ? clubsList.find((c) => c.id === prev.id) : null;
          return match || clubsList[0];
        });
      } else {
        setSelectedClub(null);
      }
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to load college clubs"));
    } finally {
      setLoading(false);
    }
  }, [isCollegeAdmin]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadMembersForClub = useCallback(async (clubId: string) => {
    setLoadingClubMembers(true);
    try {
      const list = await clubService.listMembers(clubId);
      setClubMembers(list);
    } catch {
      setClubMembers([]);
    } finally {
      setLoadingClubMembers(false);
    }
  }, []);

  useEffect(() => {
    if (selectedClub?.id) {
      loadMembersForClub(selectedClub.id);
    } else {
      setClubMembers([]);
    }
  }, [selectedClub?.id, loadMembersForClub]);

  const { assignedHeads, assignedMembers } = useMemo(() => {
    const heads: ClubMember[] = [];
    const members: ClubMember[] = [];
    for (const m of clubMembers) {
      const effectiveRole = m.role || m.user.role;
      if (effectiveRole === "college_club_head") {
        heads.push(m);
      } else {
        members.push(m);
      }
    }
    return { assignedHeads: heads, assignedMembers: members };
  }, [clubMembers]);

  const existingClubEmailSet = useMemo(
    () => new Set(clubMembers.map((m) => m.user.email.toLowerCase())),
    [clubMembers],
  );

  const filteredHeadCandidates = useMemo(() => {
    const q = headSearch.trim().toLowerCase();
    return eligibleUsers.filter((u) => {
      if (
        selectedClub &&
        headClubId === selectedClub.id &&
        assignedHeads.some((h) => h.user.email.toLowerCase() === u.email.toLowerCase())
      ) {
        return false;
      }
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.full_name.toLowerCase().includes(q)
      );
    });
  }, [eligibleUsers, headSearch, selectedClub, headClubId, assignedHeads]);

  const filteredMemberCandidates = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return eligibleUsers.filter((u) => {
      if (u.role === "college_club_head") return false;
      if (
        selectedClub &&
        membersClubId === selectedClub.id &&
        existingClubEmailSet.has(u.email.toLowerCase())
      ) {
        return false;
      }
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.full_name.toLowerCase().includes(q)
      );
    });
  }, [
    eligibleUsers,
    memberSearch,
    selectedClub,
    membersClubId,
    existingClubEmailSet,
  ]);

  const openCreateClub = () => {
    setEditingClub(null);
    setClubName("");
    setClubDesc("");
    setClubDialogOpen(true);
  };

  const openEditClub = (cl: StudentClub) => {
    setEditingClub(cl);
    setClubName(cl.name);
    setClubDesc(cl.description || "");
    setClubDialogOpen(true);
  };

  const handleSaveClub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clubName.trim()) return;
    setSavingClub(true);
    try {
      if (editingClub) {
        await collegeService.updateCollegeClub(editingClub.id, {
          name: clubName.trim(),
          description: clubDesc.trim(),
        });
        toast.success("Club updated.");
      } else {
        await collegeService.createCollegeClub({
          name: clubName.trim(),
          description: clubDesc.trim(),
        });
        toast.success("Club created.");
      }
      setClubDialogOpen(false);
      await loadData();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to save club"));
    } finally {
      setSavingClub(false);
    }
  };

  const handleDeleteClub = async (cl: StudentClub) => {
    if (!window.confirm(`Delete club "${cl.name}"?`)) return;
    try {
      await collegeService.deleteCollegeClub(cl.id);
      toast.success("Club deleted.");
      await loadData();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to delete club"));
    }
  };

  const openAssignHeadDialog = (clubId?: string) => {
    const isClubSpecific = Boolean(clubId);
    setHeadClubLocked(isClubSpecific);
    setHeadClubId(clubId || selectedClub?.id || clubs[0]?.id || "");
    setHeadEmail("");
    setHeadFirst("");
    setHeadLast("");
    setHeadPassword("");
    setHeadSearch("");
    setHeadDialogOpen(true);
  };

  const handleAssignHead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!headClubId) {
      toast.error("Please select a club.");
      return;
    }
    if (!headEmail.trim()) {
      toast.error("Club Head email is required.");
      return;
    }
    setSavingHead(true);
    try {
      await collegeService.assignClubHead(headClubId, {
        email: headEmail.trim(),
        first_name: headFirst.trim(),
        last_name: headLast.trim(),
        password: headPassword || undefined,
      });
      toast.success(`Assigned ${headEmail.trim()} as Club Head (college_club_head).`);
      setHeadDialogOpen(false);
      await loadData();
      if (selectedClub?.id === headClubId) {
        await loadMembersForClub(headClubId);
      }
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to assign Club Head"));
    } finally {
      setSavingHead(false);
    }
  };

  const openAddMembersDialog = (clubId?: string) => {
    const isClubSpecific = Boolean(clubId);
    setMembersClubLocked(isClubSpecific);
    setMembersClubId(clubId || selectedClub?.id || clubs[0]?.id || "");
    setMemberSearch("");
    setSelectedExistingEmails([]);
    setManualMemberRows([emptyMemberRow()]);
    setMembersDialogOpen(true);
  };

  const toggleExistingMemberEmail = (email: string) => {
    setSelectedExistingEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email],
    );
  };

  const updateManualRow = (
    idx: number,
    field: keyof PendingMemberRow,
    value: string,
  ) => {
    setManualMemberRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)),
    );
  };

  const handleAssignMembers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!membersClubId) {
      toast.error("Please select a club.");
      return;
    }

    const payloadMembers: Array<{
      email: string;
      first_name?: string;
      last_name?: string;
      password?: string;
    }> = [];

    for (const email of selectedExistingEmails) {
      const existing = eligibleUsers.find((u) => u.email === email);
      payloadMembers.push({
        email,
        first_name: existing?.first_name || "",
        last_name: existing?.last_name || "",
      });
    }

    for (const row of manualMemberRows) {
      const cleanEmail = row.email.trim().toLowerCase();
      if (!cleanEmail) continue;
      payloadMembers.push({
        email: cleanEmail,
        first_name: row.first_name.trim(),
        last_name: row.last_name.trim(),
        password: row.password || undefined,
      });
    }

    if (payloadMembers.length === 0) {
      toast.error("Select at least one user or enter a member email.");
      return;
    }

    setSavingMembers(true);
    try {
      const res = await collegeService.assignClubMembers(
        membersClubId,
        payloadMembers,
      );
      if (res.added_count > 0) {
        toast.success(
          `Added ${res.added_count} club member${res.added_count === 1 ? "" : "s"} (college_club_member).`,
        );
      }
      if (res.errors && res.errors.length > 0) {
        res.errors.forEach((item) => {
          toast.error(`${item.email}: ${item.error}`);
        });
      }
      setMembersDialogOpen(false);
      await loadData();
      if (selectedClub?.id === membersClubId) {
        await loadMembersForClub(membersClubId);
      }
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to add club members"));
    } finally {
      setSavingMembers(false);
    }
  };

  const handleRemoveClubMember = async (
    clubId: string,
    memberId: string,
    label: string,
  ) => {
    if (!window.confirm(`Remove ${label} from this club?`)) return;
    try {
      await clubService.removeMember(clubId, memberId);
      toast.success("Removed from club.");
      await loadMembersForClub(clubId);
      await loadData();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to remove member"));
    }
  };

  const emailRegexHint = overview?.college?.college_email_regex
    ? `Emails must match ${overview.college.college_email_regex}`
    : "Any valid email address";

  return (
    <CollegeShell
      title="Clubs & Role Assignments"
      subtitle={`${overview?.college?.name || "College"} · ${emailRegexHint}`}
      breadcrumb={["Clubs & Roles"]}
      actions={
        isCollegeAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            {clubs.length > 0 && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openAssignHeadDialog()}
                  className="gap-1.5"
                >
                  <Crown className="h-3.5 w-3.5 text-amber-600" />
                  Assign Club Head
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openAddMembersDialog()}
                  className="gap-1.5"
                >
                  <UserPlus className="h-3.5 w-3.5 text-sky-600" />
                  Add Club Members
                </Button>
              </>
            )}
            <Button size="sm" onClick={openCreateClub} className="gap-1.5">
              <Plus className="h-3.5 w-3.5" />
              Create Club
            </Button>
          </div>
        )
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-16 text-neutral-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          Loading clubs...
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <KpiCard
              label="Total Clubs"
              value={clubs.length}
              delta={overview?.college?.name}
              icon={UsersRound}
            />
            <KpiCard
              label="Club Heads"
              value={overview?.stats?.club_heads_count ?? 0}
              delta="role: college_club_head"
              icon={Crown}
            />
            <KpiCard
              label="Club Members"
              value={overview?.stats?.club_members_count ?? 0}
              delta="role: college_club_member"
              icon={Users}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left column: Campus Clubs */}
            <div className="lg:col-span-5">
              <Panel title="Campus Clubs">
                {clubs.length === 0 ? (
                  <div className="py-10 text-center text-sm text-neutral-500">
                    No clubs created yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {clubs.map((cl) => {
                      const active = selectedClub?.id === cl.id;
                      return (
                        <div
                          key={cl.id}
                          onClick={() => setSelectedClub(cl)}
                          className={`cursor-pointer rounded-xl border p-3.5 transition ${
                            active
                              ? "border-[#f7931e] bg-orange-50/50"
                              : "border-border bg-white hover:bg-neutral-50"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold text-sm text-neutral-900 truncate">
                                {cl.name}
                              </div>
                              <div className="mt-0.5 text-xs text-neutral-500 line-clamp-2">
                                {cl.description || "No description"}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <Badge tone="warning">
                                {cl.head_count ?? 0} head
                              </Badge>
                              <Badge tone="ui">
                                {cl.club_member_count ?? 0} members
                              </Badge>
                            </div>
                          </div>
                          {isCollegeAdmin && (
                            <div
                              className="mt-3 flex flex-wrap items-center justify-end gap-1.5 border-t border-border/50 pt-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-amber-700 hover:text-amber-800"
                                onClick={() => openAssignHeadDialog(cl.id)}
                              >
                                <Crown className="mr-1 h-3 w-3" />
                                Assign Head
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-sky-700 hover:text-sky-800"
                                onClick={() => openAddMembersDialog(cl.id)}
                              >
                                <UserPlus className="mr-1 h-3 w-3" />
                                Add Members
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2"
                                onClick={() => openEditClub(cl)}
                              >
                                <Pencil className="h-3 w-3" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2"
                                onClick={() => handleDeleteClub(cl)}
                              >
                                <Trash2 className="h-3 w-3 text-red-500" />
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Panel>
            </div>

            {/* Right column: Clearly Separated Club Heads & Club Members */}
            <div className="lg:col-span-7 space-y-6">
              {/* Section 1: Club Heads */}
              <Panel
                title={
                  selectedClub
                    ? `${selectedClub.name} — Club Heads (${assignedHeads.length})`
                    : "Club Heads"
                }
                action={
                  isCollegeAdmin && selectedClub ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openAssignHeadDialog(selectedClub.id)}
                      className="h-7 gap-1 px-2.5 text-xs"
                    >
                      <Crown className="h-3 w-3 text-amber-600" />
                      Assign Club Head
                    </Button>
                  ) : null
                }
              >
                {!selectedClub ? (
                  <p className="py-6 text-center text-sm text-neutral-500">
                    Select a club from the left panel.
                  </p>
                ) : loadingClubMembers ? (
                  <div className="flex items-center justify-center py-6 text-neutral-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Loading club heads...
                  </div>
                ) : assignedHeads.length === 0 ? (
                  <div className="py-6 text-center text-sm text-neutral-500">
                    No Club Head assigned yet.{" "}
                    {isCollegeAdmin && (
                      <button
                        type="button"
                        onClick={() => openAssignHeadDialog(selectedClub.id)}
                        className="font-semibold text-[#f7931e] hover:underline"
                      >
                        Assign a Club Head
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                          <th className="py-2 pr-3">Name</th>
                          <th className="px-3 py-2">Email</th>
                          <th className="px-3 py-2">Role</th>
                          {isCollegeAdmin && (
                            <th className="py-2 pl-3 text-right">Remove</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {assignedHeads.map((h) => (
                          <tr key={h.id}>
                            <td className="py-2.5 pr-3 font-medium text-neutral-900">
                              {h.user.full_name}
                            </td>
                            <td className="px-3 py-2.5 text-neutral-600">
                              {h.user.email}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge tone="warning">college_club_head</Badge>
                            </td>
                            {isCollegeAdmin && (
                              <td className="py-2.5 pl-3 text-right">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  onClick={() =>
                                    handleRemoveClubMember(
                                      selectedClub.id,
                                      h.id,
                                      h.user.email,
                                    )
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-red-500" />
                                </Button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>

              {/* Section 2: Club Members */}
              <Panel
                title={
                  selectedClub
                    ? `${selectedClub.name} — Club Members (${assignedMembers.length})`
                    : "Club Members"
                }
                action={
                  isCollegeAdmin && selectedClub ? (
                    <Button
                      size="sm"
                      onClick={() => openAddMembersDialog(selectedClub.id)}
                      className="h-7 gap-1 px-2.5 text-xs"
                    >
                      <UserPlus className="h-3 w-3" />
                      Add Club Members
                    </Button>
                  ) : null
                }
              >
                {!selectedClub ? (
                  <p className="py-6 text-center text-sm text-neutral-500">
                    Select a club from the left panel.
                  </p>
                ) : loadingClubMembers ? (
                  <div className="flex items-center justify-center py-6 text-neutral-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Loading club members...
                  </div>
                ) : assignedMembers.length === 0 ? (
                  <div className="py-6 text-center text-sm text-neutral-500">
                    No Club Members added yet.{" "}
                    {isCollegeAdmin && (
                      <button
                        type="button"
                        onClick={() => openAddMembersDialog(selectedClub.id)}
                        className="font-semibold text-[#f7931e] hover:underline"
                      >
                        Add Club Members
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                          <th className="py-2 pr-3">Name</th>
                          <th className="px-3 py-2">Email</th>
                          <th className="px-3 py-2">Role</th>
                          {isCollegeAdmin && (
                            <th className="py-2 pl-3 text-right">Remove</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {assignedMembers.map((m) => (
                          <tr key={m.id}>
                            <td className="py-2.5 pr-3 font-medium text-neutral-900">
                              {m.user.full_name}
                            </td>
                            <td className="px-3 py-2.5 text-neutral-600">
                              {m.user.email}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge tone="ui">college_club_member</Badge>
                            </td>
                            {isCollegeAdmin && (
                              <td className="py-2.5 pl-3 text-right">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  onClick={() =>
                                    handleRemoveClubMember(
                                      selectedClub.id,
                                      m.id,
                                      m.user.email,
                                    )
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-red-500" />
                                </Button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>

              {isCollegeAdmin && collegeMembers.length > 0 && (
                <Panel title="All Assigned College Accounts">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                          <th className="py-2 pr-3">Name</th>
                          <th className="px-3 py-2">Email</th>
                          <th className="px-3 py-2">Role</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {collegeMembers.map((cm) => (
                          <tr key={cm.id}>
                            <td className="py-2 pr-3 font-medium text-neutral-900">
                              {cm.full_name}
                            </td>
                            <td className="px-3 py-2 text-neutral-600">
                              {cm.email}
                            </td>
                            <td className="px-3 py-2">
                              <Badge
                                tone={
                                  cm.role === "college_admin"
                                    ? "ui"
                                    : cm.role === "college_club_head"
                                      ? "warning"
                                      : "muted"
                                }
                              >
                                {cm.role}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Club Dialog */}
      <Dialog open={clubDialogOpen} onOpenChange={setClubDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingClub ? "Edit College Club" : "Create College Club"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveClub} className="space-y-3">
            <div className="space-y-1">
              <Label>Club Name *</Label>
              <Input
                value={clubName}
                onChange={(e) => setClubName(e.target.value)}
                placeholder="e.g. Competitive Programming Society"
                required
              />
            </div>
            <div className="space-y-1">
              <Label>Description</Label>
              <Textarea
                value={clubDesc}
                onChange={(e) => setClubDesc(e.target.value)}
                rows={3}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setClubDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingClub}>
                {savingClub && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {editingClub ? "Save Changes" : "Create Club"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dedicated Assign Club Head Dialog */}
      <Dialog open={headDialogOpen} onOpenChange={setHeadDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Crown className="h-4 w-4 text-amber-600" />
              Assign Club Head
              {headClubLocked && (
                <span className="text-sm font-normal text-neutral-500">
                  — {clubs.find((c) => c.id === headClubId)?.name}
                </span>
              )}
            </DialogTitle>
            <DialogDescription>
              Assigns the <code>college_club_head</code> role so the user can create and
              manage contests for this college. {emailRegexHint}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAssignHead} className="space-y-3">
            {!headClubLocked && (
              <div className="space-y-1">
                <Label>Target Club *</Label>
                <select
                  value={headClubId}
                  onChange={(e) => setHeadClubId(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
                  required
                >
                  {clubs.map((cl) => (
                    <option key={cl.id} value={cl.id}>
                      {cl.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {eligibleUsers.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    Pick Existing College User (Optional)
                  </span>
                  <div className="relative w-44">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                    <Input
                      value={headSearch}
                      onChange={(e) => setHeadSearch(e.target.value)}
                      placeholder="Filter users..."
                      className="h-7 bg-white pl-7 text-xs"
                    />
                  </div>
                </div>
                <div className="max-h-32 overflow-y-auto space-y-1">
                  {filteredHeadCandidates.length === 0 ? (
                    <p className="text-xs text-slate-400 py-1 px-1">
                      No matching existing users found. Enter email below to create one.
                    </p>
                  ) : (
                    filteredHeadCandidates.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => {
                          setHeadEmail(u.email);
                          setHeadFirst(u.first_name || "");
                          setHeadLast(u.last_name || "");
                          setHeadPassword("");
                        }}
                        className={`w-full flex items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-xs transition ${
                          headEmail.toLowerCase() === u.email.toLowerCase()
                            ? "border-[#f7931e] bg-orange-50"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-slate-900">
                            {u.full_name}
                          </span>
                          <span className="ml-2 text-slate-500">{u.email}</span>
                        </div>
                        <Badge tone="muted">{u.role}</Badge>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>First Name</Label>
                <Input
                  value={headFirst}
                  onChange={(e) => setHeadFirst(e.target.value)}
                  placeholder="First name"
                />
              </div>
              <div className="space-y-1">
                <Label>Last Name</Label>
                <Input
                  value={headLast}
                  onChange={(e) => setHeadLast(e.target.value)}
                  placeholder="Last name"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label>Club Head Email *</Label>
              <Input
                type="email"
                value={headEmail}
                onChange={(e) => setHeadEmail(e.target.value)}
                placeholder="head@college.edu"
                required
              />
            </div>

            <div className="space-y-1">
              <Label>Password (required for new account, min 8 chars)</Label>
              <Input
                type="password"
                value={headPassword}
                onChange={(e) => setHeadPassword(e.target.value)}
                placeholder="Leave blank if account already exists"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setHeadDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingHead}>
                {savingHead && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Assign Club Head
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dedicated Add Club Members Dialog (supports multi-select & multiple new accounts) */}
      <Dialog open={membersDialogOpen} onOpenChange={setMembersDialogOpen}>
        <DialogContent className="sm:max-w-xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-sky-600" />
              Add Club Members
              {membersClubLocked && (
                <span className="text-sm font-normal text-neutral-500">
                  — {clubs.find((c) => c.id === membersClubId)?.name}
                </span>
              )}
            </DialogTitle>
            <DialogDescription>
              Adds one or more users to the club with the{" "}
              <code>college_club_member</code> role. {emailRegexHint}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAssignMembers} className="space-y-4">
            {!membersClubLocked && (
              <div className="space-y-1">
                <Label>Target Club *</Label>
                <select
                  value={membersClubId}
                  onChange={(e) => {
                    setMembersClubId(e.target.value);
                    setSelectedExistingEmails([]);
                  }}
                  className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
                  required
                >
                  {clubs.map((cl) => (
                    <option key={cl.id} value={cl.id}>
                      {cl.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {eligibleUsers.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Select Existing College Users ({selectedExistingEmails.length} selected)
                  </span>
                  <div className="relative w-44">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                    <Input
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="Filter users..."
                      className="h-7 bg-white pl-7 text-xs"
                    />
                  </div>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1">
                  {filteredMemberCandidates.length === 0 ? (
                    <p className="text-xs text-slate-400 py-1 px-1">
                      No additional eligible existing users. Add members by email below.
                    </p>
                  ) : (
                    filteredMemberCandidates.map((u) => {
                      const checked = selectedExistingEmails.includes(u.email);
                      return (
                        <label
                          key={u.id}
                          className={`flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs cursor-pointer transition ${
                            checked
                              ? "border-[#f7931e] bg-orange-50"
                              : "border-slate-200 bg-white hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleExistingMemberEmail(u.email)}
                              className="h-3.5 w-3.5 accent-[#f7931e]"
                            />
                            <span className="font-medium text-slate-900 truncate">
                              {u.full_name}
                            </span>
                            <span className="text-slate-500 truncate">{u.email}</span>
                          </div>
                          <Badge tone="muted">{u.role}</Badge>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Add Members by Email (supports multiple)</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs gap-1"
                  onClick={() =>
                    setManualMemberRows((prev) => [...prev, emptyMemberRow()])
                  }
                >
                  <Plus className="h-3 w-3" />
                  Add Row
                </Button>
              </div>
              <div className="space-y-2.5">
                {manualMemberRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        type="email"
                        value={row.email}
                        onChange={(e) =>
                          updateManualRow(idx, "email", e.target.value)
                        }
                        placeholder="member@college.edu"
                        className="h-8 text-xs"
                      />
                      {manualMemberRows.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0"
                          onClick={() =>
                            setManualMemberRows((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                        >
                          <X className="h-3.5 w-3.5 text-slate-400" />
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <Input
                        value={row.first_name}
                        onChange={(e) =>
                          updateManualRow(idx, "first_name", e.target.value)
                        }
                        placeholder="First name"
                        className="h-8 text-xs"
                      />
                      <Input
                        value={row.last_name}
                        onChange={(e) =>
                          updateManualRow(idx, "last_name", e.target.value)
                        }
                        placeholder="Last name"
                        className="h-8 text-xs"
                      />
                      <Input
                        type="password"
                        value={row.password}
                        onChange={(e) =>
                          updateManualRow(idx, "password", e.target.value)
                        }
                        placeholder="Password (new user)"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setMembersDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingMembers}>
                {savingMembers && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Add Club Members
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </CollegeShell>
  );
}

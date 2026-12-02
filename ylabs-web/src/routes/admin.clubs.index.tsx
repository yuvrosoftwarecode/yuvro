import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  UsersRound,
  Plus,
  Search,
  Loader2,
  Trash2,
  Mail,
  Users,
  ArrowRight,
  CheckCircle2,
  Send,
  Building2,
} from "lucide-react";
import { toast } from "sonner";

import { AdminShell, Badge, KpiCard } from "@/components/admin/AdminShell";
import {
  ClubCollegeSelect,
  type ClubCollegeSelection,
} from "@/components/admin/ClubCollegeSelect";
import { InviteClubMemberDialog } from "@/components/admin/InviteClubMemberDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  clubService,
  getApiErrorMessage,
  type ClubSummary,
  type StudentClub,
} from "@/services/clubService";

export const Route = createFileRoute("/admin/clubs/")({
  component: AdminClubsPage,
});

function AdminClubsPage() {
  const [clubs, setClubs] = useState<StudentClub[]>([]);
  const [summary, setSummary] = useState<ClubSummary | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [createCollegeOpen, setCreateCollegeOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteClub, setInviteClub] = useState<StudentClub | null>(null);

  const loadData = useCallback(async (q: string) => {
    setLoading(true);
    try {
      const [clubsList, summaryData] = await Promise.all([
        clubService.listClubs(q),
        clubService.getSummary(),
      ]);
      setClubs(clubsList);
      setSummary(summaryData);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to load student clubs"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, loadData]);

  const handleDeleteClub = async (club: StudentClub) => {
    if (
      !confirm(
        `Delete "${club.name}"? This will remove all club memberships and pending invitations.`,
      )
    ) {
      return;
    }
    try {
      await clubService.deleteClub(club.id);
      toast.success(`Deleted club "${club.name}"`);
      await loadData(search);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to delete club"));
    }
  };

  return (
    <AdminShell
      title="Student Clubs"
      breadcrumb={["People", "Student Clubs"]}
      right={
        <div className="flex items-center gap-2">
          <CreateCollegeDialog
            open={createCollegeOpen}
            onOpenChange={setCreateCollegeOpen}
          />
          <CreateClubDialog
            open={createOpen}
            onOpenChange={setCreateOpen}
            onCreated={() => loadData(search)}
          />
        </div>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <KpiCard
          label="Total Clubs"
          value={summary ? summary.total_clubs : "-"}
          icon={UsersRound}
        />
        <KpiCard
          label="Active Clubs"
          value={summary ? summary.active_clubs : "-"}
          icon={CheckCircle2}
        />
        <KpiCard label="Club Members" value={summary ? summary.total_members : "-"} icon={Users} />
        <KpiCard
          label="Pending Invites"
          value={summary ? summary.pending_invitations : "-"}
          icon={Mail}
        />
      </div>

      <div className="rounded-xl border border-[#e5e5e5] bg-white shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-[#e5e5e5]">
          <div className="flex items-center gap-2 rounded-md border border-input bg-white px-2.5 py-1.5 text-xs w-full sm:w-80">
            <Search className="h-3.5 w-3.5 text-neutral-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search clubs by name, college, or description..."
              className="bg-transparent outline-none flex-1 text-neutral-900 placeholder:text-neutral-400"
            />
          </div>
          <span className="text-xs text-neutral-500">
            {clubs.length} {clubs.length === 1 ? "club" : "clubs"}
          </span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-sm text-neutral-500 gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-[#f7931e]" />
            Loading student clubs...
          </div>
        ) : clubs.length === 0 ? (
          <div className="py-16 text-center px-4">
            <UsersRound className="h-10 w-10 text-neutral-300 mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-neutral-900">
              {search ? "No matching student clubs" : "No student clubs yet"}
            </h3>
            <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
              {search
                ? "Try clearing or adjusting your search query."
                : "Create your first student club with a name and description, then add or invite students."}
            </p>
            {!search && (
              <Button className="mt-4 gap-1.5" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> Create Club
              </Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-[11px] uppercase tracking-wide text-neutral-500 bg-neutral-50 border-b border-[#e5e5e5]">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Club</th>
                  <th className="text-left font-medium px-4 py-2.5">College</th>
                  <th className="text-left font-medium px-4 py-2.5">Description</th>
                  <th className="text-left font-medium px-4 py-2.5">Members</th>
                  <th className="text-left font-medium px-4 py-2.5">Pending Invites</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-left font-medium px-4 py-2.5">Created</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody>
                {clubs.map((club) => (
                  <tr
                    key={club.id}
                    className="border-t border-[#e5e5e5]/70 hover:bg-[#fffbf6] transition-colors"
                  >
                    <td className="px-4 py-3 font-medium text-neutral-900 whitespace-nowrap">
                      <Link
                        to="/admin/clubs/$id"
                        params={{ id: club.id }}
                        className="hover:text-[#f7931e] transition-colors"
                      >
                        {club.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-xs text-neutral-600 whitespace-nowrap">
                      {club.college_name ? (
                        <span className="inline-flex items-center gap-1.5 text-neutral-700">
                          <Building2 className="h-3.5 w-3.5 text-neutral-400" />
                          {club.college_name}
                        </span>
                      ) : (
                        <span className="italic text-neutral-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-neutral-600 max-w-md">
                      <p className="line-clamp-2 text-xs">
                        {club.description || (
                          <span className="italic text-neutral-400">No description</span>
                        )}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-neutral-700 tabular-nums">{club.member_count}</td>
                    <td className="px-4 py-3 text-neutral-700 tabular-nums">
                      {club.pending_invitations_count}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={club.is_active ? "success" : "muted"}>
                        {club.is_active ? "Active" : "Inactive"}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-neutral-500 whitespace-nowrap">
                      {new Date(club.created_at).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setInviteClub(club)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#e5e5e5] bg-white px-2.5 py-1 text-xs font-medium text-neutral-800 hover:bg-[#fffbf6]"
                        >
                          <Send className="h-3 w-3 text-[#f7931e]" /> Invite
                        </button>
                        <Link
                          to="/admin/clubs/$id"
                          params={{ id: club.id }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#e5e5e5] bg-white px-2.5 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
                        >
                          Manage <ArrowRight className="h-3 w-3" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDeleteClub(club)}
                          title="Delete club"
                          className="grid h-7 w-7 place-items-center rounded-md text-neutral-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <InviteClubMemberDialog
        club={inviteClub}
        open={inviteClub !== null}
        onOpenChange={(open) => {
          if (!open) setInviteClub(null);
        }}
        onInvited={() => loadData(search)}
      />
    </AdminShell>
  );
}

function CreateClubDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [college, setCollege] = useState<ClubCollegeSelection>({
    collegeId: null,
    collegeName: "",
  });
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setName("");
      setCollege({ collegeId: null, collegeName: "" });
      setDescription("");
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error("Club name is required");
      return;
    }

    setSubmitting(true);
    try {
      const trimmedCollege = college.collegeName.trim();
      await clubService.createClub({
        name: trimmedName,
        description: description.trim(),
        ...(college.collegeId
          ? { college: college.collegeId }
          : trimmedCollege
            ? { college_name: trimmedCollege }
            : {}),
      });
      toast.success(`Club "${trimmedName}" created`);
      onOpenChange(false);
      onCreated();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to create club"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button className="gap-1.5" size="sm">
          <Plus className="h-4 w-4" /> Create Club
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create Student Club</DialogTitle>
          <DialogDescription>
            Create a new student club by entering its name, optional college, and description.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="club-name">
              Club Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="club-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. AI Builders Club"
              maxLength={255}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="club-college">College</Label>
            <ClubCollegeSelect id="club-college" value={college} onChange={setCollege} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="club-description">Description</Label>
            <Textarea
              id="club-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the club's mission, focus areas, and activities..."
              rows={4}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !name.trim()}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Create Club
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CreateCollegeDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setName("");
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error("College name is required");
      return;
    }

    setSubmitting(true);
    try {
      await clubService.createCollege({ name: trimmedName });
      toast.success(`College "${trimmedName}" created`);
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Failed to create college"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" className="gap-1.5" size="sm">
          <Building2 className="h-4 w-4" /> Create College
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create College</DialogTitle>
          <DialogDescription>
            Add a college so it can be selected when creating or managing student clubs.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="college-name">
              College Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="college-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. CVR College of Engineering"
              maxLength={255}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !name.trim()}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Create College
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

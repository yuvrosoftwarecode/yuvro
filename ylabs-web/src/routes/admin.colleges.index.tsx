import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  GraduationCap,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UsersRound,
  XCircle,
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
import {
  collegeService,
  type CollegeRecord,
} from "@/services/collegeService";
import { extractContestApiError } from "@/services/contestService";

export const Route = createFileRoute("/admin/colleges/")({
  component: AdminCollegesPage,
});

function AdminCollegesPage() {
  const [colleges, setColleges] = useState<CollegeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCollege, setEditingCollege] = useState<CollegeRecord | null>(null);
  const [name, setName] = useState("");
  const [regex, setRegex] = useState("");
  const [verificationStatus, setVerificationStatus] = useState<
    "approved" | "pending" | "rejected"
  >("approved");
  const [testEmail, setTestEmail] = useState("");
  const [saving, setSaving] = useState(false);

  const loadColleges = useCallback(async () => {
    setLoading(true);
    try {
      const list = await collegeService.listColleges({
        search: search.trim() || undefined,
        verification_status: statusFilter,
      });
      setColleges(list);
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to load colleges"));
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const t = setTimeout(loadColleges, 200);
    return () => clearTimeout(t);
  }, [loadColleges]);

  const stats = useMemo(() => {
    const approved = colleges.filter((c) => c.verification_status === "approved").length;
    const totalAdmins = colleges.reduce((sum, c) => sum + (c.admins_count || 0), 0);
    const totalClubs = colleges.reduce((sum, c) => sum + (c.clubs_count || 0), 0);
    return {
      total: colleges.length,
      approved,
      totalAdmins,
      totalClubs,
    };
  }, [colleges]);

  const regexStatus = useMemo(() => {
    const trimmed = regex.trim();
    if (!trimmed) return { valid: true, matches: null as boolean | null, error: "" };
    try {
      const re = new RegExp(trimmed, "i");
      const matches = testEmail.trim() ? re.test(testEmail.trim()) : null;
      return { valid: true, matches, error: "" };
    } catch (err: any) {
      return { valid: false, matches: null, error: err?.message || "Invalid regex" };
    }
  }, [regex, testEmail]);

  const openCreate = () => {
    setEditingCollege(null);
    setName("");
    setRegex("");
    setVerificationStatus("approved");
    setTestEmail("");
    setDialogOpen(true);
  };

  const openEdit = (col: CollegeRecord) => {
    setEditingCollege(col);
    setName(col.name);
    setRegex(col.college_email_regex || "");
    setVerificationStatus(col.verification_status);
    setTestEmail("");
    setDialogOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("College name is required.");
      return;
    }
    if (!regexStatus.valid) {
      toast.error(`Invalid email regex: ${regexStatus.error}`);
      return;
    }

    setSaving(true);
    try {
      if (editingCollege) {
        await collegeService.updateCollege(editingCollege.id, {
          name: name.trim(),
          college_email_regex: regex.trim(),
          verification_status: verificationStatus,
        });
        toast.success("College updated.");
      } else {
        await collegeService.createCollege({
          name: name.trim(),
          college_email_regex: regex.trim(),
          verification_status: verificationStatus,
        });
        toast.success("College created.");
      }
      setDialogOpen(false);
      await loadColleges();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to save college"));
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (col: CollegeRecord) => {
    try {
      await collegeService.approveCollege(col.id);
      toast.success(`Approved ${col.name}`);
      loadColleges();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to approve college"));
    }
  };

  const handleReject = async (col: CollegeRecord) => {
    try {
      await collegeService.rejectCollege(col.id);
      toast.success(`Rejected ${col.name}`);
      loadColleges();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to reject college"));
    }
  };

  const handleDelete = async (col: CollegeRecord) => {
    if (!window.confirm(`Delete college "${col.name}"? This cannot be undone.`)) return;
    try {
      await collegeService.deleteCollege(col.id);
      toast.success(`Deleted ${col.name}`);
      loadColleges();
    } catch (err) {
      toast.error(extractContestApiError(err, "Failed to delete college"));
    }
  };

  return (
    <AdminShell
      title="Colleges"
      breadcrumb={["People", "Colleges"]}
      right={
        <Button onClick={openCreate} className="gap-2">
          <Plus className="h-4 w-4" />
          Add College
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            label="Total Colleges"
            value={stats.total}
            delta="Registered institutions"
            icon={GraduationCap}
          />
          <KpiCard
            label="Approved"
            value={stats.approved}
            delta="Verified for contests"
            icon={CheckCircle2}
          />
          <KpiCard
            label="College Admins"
            value={stats.totalAdmins}
            delta="Assigned admin accounts"
            icon={ShieldCheck}
          />
          <KpiCard
            label="College Clubs"
            value={stats.totalClubs}
            delta="Active campus clubs"
            icon={UsersRound}
          />
        </div>

        <Panel
          title="College Directory"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search colleges..."
                  className="h-8 w-52 pl-8 text-[12px]"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] text-slate-700 outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          }
        >
          {loading ? (
            <div className="flex items-center justify-center py-12 text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading colleges...
            </div>
          ) : colleges.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No colleges found. Click <strong>Add College</strong> to register one.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4 font-semibold">College</th>
                    <th className="px-3 py-2.5 font-semibold">Email Regex</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 font-semibold">Admins</th>
                    <th className="px-3 py-2.5 font-semibold">Clubs</th>
                    <th className="px-3 py-2.5 font-semibold">Students</th>
                    <th className="py-2.5 pl-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {colleges.map((col) => (
                    <tr key={col.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4">
                        <Link
                          to="/admin/colleges/$collegeId"
                          params={{ collegeId: col.id }}
                          className="font-semibold text-slate-900 hover:text-orange-600"
                        >
                          {col.name}
                        </Link>
                      </td>
                      <td className="px-3 py-3 font-mono text-[12px] text-slate-600">
                        {col.college_email_regex ? (
                          <code className="rounded bg-slate-100 px-1.5 py-0.5">
                            {col.college_email_regex}
                          </code>
                        ) : (
                          <span className="text-slate-400">Any email</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <Badge
                          tone={
                            col.verification_status === "approved"
                              ? "success"
                              : col.verification_status === "rejected"
                                ? "destructive"
                                : "warning"
                          }
                        >
                          {col.verification_status}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 text-slate-700">{col.admins_count ?? 0}</td>
                      <td className="px-3 py-3 text-slate-700">{col.clubs_count ?? 0}</td>
                      <td className="px-3 py-3 text-slate-700">{col.students_count ?? 0}</td>
                      <td className="py-3 pl-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            to="/admin/colleges/$collegeId"
                            params={{ collegeId: col.id }}
                            className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Manage
                          </Link>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="Edit college"
                            onClick={() => openEdit(col)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          {col.verification_status !== "approved" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              title="Approve college"
                              onClick={() => handleApprove(col)}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            </Button>
                          )}
                          {col.verification_status !== "rejected" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              title="Reject college"
                              onClick={() => handleReject(col)}
                            >
                              <XCircle className="h-3.5 w-3.5 text-amber-600" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="Delete college"
                            onClick={() => handleDelete(col)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          </Button>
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

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingCollege ? "Edit College" : "Add New College"}
            </DialogTitle>
            <DialogDescription>
              Configure college details and optional regex rule for validating
              college admin and club member email addresses.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="college-name">College Name *</Label>
              <Input
                id="college-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Stanford University"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="college-regex">
                College Email Regex (optional)
              </Label>
              <Input
                id="college-regex"
                value={regex}
                onChange={(e) => setRegex(e.target.value)}
                placeholder="e.g. @stanford\.edu$"
                className="font-mono text-xs"
              />
              {!regexStatus.valid && (
                <p className="text-xs text-red-600">{regexStatus.error}</p>
              )}
              <p className="text-[11px] text-slate-500">
                When set, newly created or assigned college admins, club heads,
                and club members must match this regex.
              </p>
            </div>

            {regex.trim() && regexStatus.valid && (
              <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                <Label htmlFor="regex-tester" className="text-[11px]">
                  Test Email Against Regex
                </Label>
                <Input
                  id="regex-tester"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="admin@college.edu"
                  className="h-8 bg-white text-xs"
                />
                {testEmail.trim() && (
                  <p
                    className={`text-[11px] font-medium ${
                      regexStatus.matches ? "text-emerald-600" : "text-red-600"
                    }`}
                  >
                    {regexStatus.matches
                      ? "Matches pattern"
                      : "Does not match pattern"}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="college-status">Verification Status</Label>
              <select
                id="college-status"
                value={verificationStatus}
                onChange={(e) =>
                  setVerificationStatus(
                    e.target.value as "approved" | "pending" | "rejected",
                  )
                }
                className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm outline-none"
              >
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !regexStatus.valid}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {editingCollege ? "Save Changes" : "Create College"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </AdminShell>
  );
}

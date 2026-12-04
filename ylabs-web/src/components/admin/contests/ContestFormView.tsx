import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AdminShell, Panel } from "@/components/admin/AdminShell";
import { ContestQuestionPicker } from "@/components/admin/contests/ContestQuestionPicker";
import { Switch } from "@/components/ui/switch";
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  ChevronRight,
  Info,
  Loader2,
  Settings,
  Shield,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";
import {
  contestService,
  extractContestApiError,
  mapContestFromBackend,
  type ContestFormModel,
  type ContestPayload,
  type QuestionsConfig,
  type QuestionsRandomConfig,
} from "@/services/contestService";

interface ContestFormViewProps {
  contestId?: string;
}

interface SelectOption {
  label: string;
  value: string;
}

const STEPS = ["Contest Details & Settings", "Questions Configuration"];

function formatDateTimeForInput(dateString: string): string {
  if (!dateString) return "";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(dateString)) {
    return dateString.slice(0, 16);
  }
  try {
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return "";
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 16);
  } catch {
    return "";
  }
}

export function ContestFormView({ contestId }: ContestFormViewProps) {
  const isEditMode = Boolean(contestId);
  const nav = useNavigate();

  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(isEditMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [originalContest, setOriginalContest] = useState<ContestFormModel | null>(null);

  const [collegeOptions, setCollegeOptions] = useState<SelectOption[]>([]);
  const [departmentOptions, setDepartmentOptions] = useState<SelectOption[]>([]);
  const [minDateTime, setMinDateTime] = useState("");

  const [formData, setFormData] = useState({
    title: "",
    organizer: "",
    description: "",
    type: "company" as "company" | "college",
    startDate: "",
    endDate: "",
    duration: "",
    difficulty: "Medium" as "Easy" | "Medium" | "Hard",
    instructions: "",
    totalMarks: "100",
    passingMarks: "60",
    enableProctoring: true,
    tabSwitchThreshold: 3,
    violationThreshold: 5,
    publishStatus: "draft" as "draft" | "active" | "inactive" | "archived",
    prize: "",
    paymentType: "unpaid" as "paid" | "unpaid",
    amount: "",
    registrationStartDate: "",
    registrationEndDate: "",
    allowLateEntry: false,
    openForAllColleges: true,
    allowedColleges: [] as string[],
    openForAllDepartments: true,
    allowedDepartments: [] as string[],
    requireStudentId: false,
  });

  const [questionsConfig, setQuestionsConfig] = useState<QuestionsConfig>({
    mcq_single: [],
    mcq_multiple: [],
    coding: [],
    descriptive: [],
  });

  const [randomConfig, setRandomConfig] = useState<QuestionsRandomConfig>({
    mcq_single: 0,
    mcq_multiple: 0,
    coding: 0,
    descriptive: 0,
  });

  useEffect(() => {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    setMinDateTime(new Date(now.getTime() - offset).toISOString().slice(0, 16));
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      contestService.getColleges("approved").catch(() => []),
      contestService.getDepartments("approved").catch(() => []),
    ]).then(([colleges, departments]) => {
      if (!active) return;
      setCollegeOptions(colleges.map((c) => ({ label: c.name, value: String(c.id) })));
      setDepartmentOptions(departments.map((d) => ({ label: d.name, value: String(d.id) })));
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (collegeOptions.length === 0 && departmentOptions.length === 0) return;
    const validColleges = new Set(collegeOptions.map((c) => c.value));
    const validDepts = new Set(departmentOptions.map((d) => d.value));
    setFormData((prev) => {
      const cleanedColleges = prev.allowedColleges.filter((id) => validColleges.has(id));
      const cleanedDepts = prev.allowedDepartments.filter((id) => validDepts.has(id));
      if (
        cleanedColleges.length === prev.allowedColleges.length &&
        cleanedDepts.length === prev.allowedDepartments.length
      ) {
        return prev;
      }
      return {
        ...prev,
        allowedColleges: cleanedColleges,
        allowedDepartments: cleanedDepts,
      };
    });
  }, [collegeOptions, departmentOptions]);

  useEffect(() => {
    if (!contestId) return;
    let active = true;
    setLoading(true);
    contestService
      .getContest(contestId)
      .then((raw) => {
        if (!active) return;
        const mapped = mapContestFromBackend(raw);
        setOriginalContest(mapped);
        setFormData({
          title: mapped.title,
          organizer: mapped.organizer,
          description: mapped.description,
          type: mapped.type,
          startDate: formatDateTimeForInput(mapped.startDate),
          endDate: formatDateTimeForInput(mapped.endDate),
          duration: mapped.duration,
          difficulty: mapped.difficulty,
          instructions: mapped.instructions,
          totalMarks: mapped.total_marks || "100",
          passingMarks: mapped.passing_marks || "60",
          enableProctoring: mapped.enable_proctoring,
          tabSwitchThreshold: mapped.tabSwitchThreshold,
          violationThreshold: mapped.violationThreshold,
          publishStatus: mapped.publish_status,
          prize: mapped.prize,
          paymentType: mapped.payment_type,
          amount: mapped.amount,
          registrationStartDate: formatDateTimeForInput(mapped.registrationStartDate),
          registrationEndDate: formatDateTimeForInput(mapped.registrationEndDate),
          allowLateEntry: mapped.allowLateEntry,
          openForAllColleges: mapped.open_for_all_colleges,
          allowedColleges: mapped.allowed_colleges,
          openForAllDepartments: mapped.open_for_all_departments,
          allowedDepartments: mapped.allowed_departments,
          requireStudentId: mapped.require_student_id,
        });
        setQuestionsConfig(mapped.questions_config);
        setRandomConfig(mapped.questions_random_config);
      })
      .catch((err) => {
        if (!active) return;
        toast.error(extractContestApiError(err, "Failed to load contest"));
        nav({ to: "/admin/contests" });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [contestId, nav]);

  const validateDetails = (): boolean => {
    if (!formData.title.trim()) {
      setError("Contest Title is required.");
      return false;
    }
    if (!formData.organizer.trim()) {
      setError("Organizer is required.");
      return false;
    }
    if (!formData.startDate || !formData.endDate) {
      setError("Start Date and End Date are required.");
      return false;
    }
    if (!formData.duration || Number(formData.duration) <= 0) {
      setError("Duration must be greater than 0 minutes.");
      return false;
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    if (formData.endDate) {
      const endDateObj = new Date(formData.endDate);
      const isDateChanged =
        !originalContest || formatDateTimeForInput(originalContest.endDate) !== formData.endDate;
      if ((!isEditMode || isDateChanged) && endDateObj < todayStart) {
        setError("End Date cannot be yesterday's date or past dates.");
        return false;
      }
    }

    if (formData.registrationEndDate) {
      const regEndDateObj = new Date(formData.registrationEndDate);
      const isRegDateChanged =
        !originalContest ||
        formatDateTimeForInput(originalContest.registrationEndDate) !==
          formData.registrationEndDate;
      if ((!isEditMode || isRegDateChanged) && regEndDateObj < todayStart) {
        setError("Registration End Date cannot be yesterday's date or past dates.");
        return false;
      }
    }

    if (formData.startDate && formData.endDate) {
      if (new Date(formData.endDate) <= new Date(formData.startDate)) {
        setError("End Date must be after Start Date.");
        return false;
      }
    }

    if (formData.registrationStartDate && formData.registrationEndDate) {
      if (new Date(formData.registrationEndDate) <= new Date(formData.registrationStartDate)) {
        setError("Registration End Date must be after Registration Start Date.");
        return false;
      }
    }

    setError(null);
    return true;
  };

  const handleSubmit = async () => {
    if (!validateDetails()) {
      setStep(0);
      return;
    }

    const totalQuestionCount =
      Object.values(questionsConfig).flat().length +
      Object.values(randomConfig).reduce((sum, count) => sum + (Number(count) || 0), 0);

    if (totalQuestionCount === 0) {
      setStep(1);
      const msg = "Please add at least one question (selected or random) before saving.";
      setError(msg);
      toast.error(msg);
      return;
    }

    setError(null);
    setSaving(true);

    const payload: ContestPayload = {
      title: formData.title.trim(),
      organizer: formData.organizer.trim(),
      type: formData.type,
      publish_status: formData.publishStatus,
      start_datetime: formData.startDate ? new Date(formData.startDate).toISOString() : undefined,
      end_datetime: formData.endDate ? new Date(formData.endDate).toISOString() : undefined,
      duration: formData.duration ? parseInt(formData.duration, 10) : undefined,
      prize: formData.prize,
      payment_type: formData.paymentType,
      amount:
        formData.paymentType === "paid" && formData.amount
          ? parseFloat(formData.amount)
          : undefined,
      difficulty: formData.difficulty.toLowerCase(),
      description: formData.description,
      instructions: formData.instructions,
      total_marks: formData.totalMarks ? parseInt(formData.totalMarks, 10) : undefined,
      passing_marks: formData.passingMarks ? parseInt(formData.passingMarks, 10) : undefined,
      registration_start_datetime: formData.registrationStartDate
        ? new Date(formData.registrationStartDate).toISOString()
        : null,
      registration_end_datetime: formData.registrationEndDate
        ? new Date(formData.registrationEndDate).toISOString()
        : null,
      allow_late_entry: formData.allowLateEntry,
      enable_proctoring: formData.enableProctoring,
      tab_switch_threshold: formData.tabSwitchThreshold,
      violation_threshold: formData.violationThreshold,
      open_for_all_colleges: formData.openForAllColleges,
      allowed_colleges: formData.openForAllColleges ? [] : formData.allowedColleges.map(String),
      open_for_all_departments: formData.openForAllDepartments,
      allowed_departments: formData.openForAllDepartments
        ? []
        : formData.allowedDepartments.map(String),
      require_student_id: formData.requireStudentId,
      questions_config: questionsConfig,
      questions_random_config: randomConfig,
    };

    try {
      if (isEditMode && contestId) {
        await contestService.updateContest(contestId, payload);
        toast.success("Contest updated successfully");
      } else {
        await contestService.createContest(payload);
        toast.success("Contest created successfully");
      }
      nav({ to: "/admin/contests" });
    } catch (err: any) {
      const msg = extractContestApiError(
        err,
        isEditMode ? "Failed to update contest" : "Failed to create contest",
      );
      setError(msg);
      toast.error(msg, { duration: 7000 });
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <AdminShell title="Loading Contest..." breadcrumb={["Developer", "Contests"]}>
        <div className="py-16 flex justify-center text-neutral-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </AdminShell>
    );
  }

  return (
    <AdminShell
      title={isEditMode ? `Edit Contest: ${originalContest?.title || ""}` : "Create Contest"}
      breadcrumb={["Developer", "Contests", isEditMode ? "Edit" : "New"]}
      right={
        <div className="flex items-center gap-2">
          <Link
            to="/admin/contests"
            className="text-xs px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to List
          </Link>
        </div>
      }
    >
      {/* Stepper */}
      <div className="mb-6 flex items-center gap-2">
        {STEPS.map((label, idx) => {
          const active = step === idx;
          const completed = step > idx;
          return (
            <button
              key={label}
              type="button"
              onClick={() => {
                if (idx === 1 && !validateDetails()) return;
                setStep(idx);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                active
                  ? "bg-[#ffebd1] border-[#f7931e] text-[#171717]"
                  : completed
                    ? "bg-white border-emerald-200 text-emerald-700"
                    : "bg-white border-border text-neutral-600 hover:bg-neutral-50"
              }`}
            >
              <span
                className={`h-5 w-5 rounded-full grid place-items-center text-[11px] font-semibold ${
                  active
                    ? "bg-[#f7931e] text-white"
                    : completed
                      ? "bg-emerald-500 text-white"
                      : "bg-neutral-100 text-neutral-600"
                }`}
              >
                {completed ? <Check className="h-3 w-3" /> : idx + 1}
              </span>
              {label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2.5">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {step === 0 && (
        <div className="max-w-5xl space-y-6 pb-12">
          {/* Basic Information */}
          <Panel
            title="Basic Information"
            action={<Trophy className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Contest Title <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    placeholder="e.g., Weekly Coding Challenge"
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Organizer <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.organizer}
                    onChange={(e) => setFormData({ ...formData, organizer: e.target.value })}
                    placeholder="e.g., Yuvro Platform"
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-800 mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Describe the contest focus and topics..."
                  className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-800 mb-1">
                  Instructions
                </label>
                <textarea
                  rows={2}
                  value={formData.instructions}
                  onChange={(e) => setFormData({ ...formData, instructions: e.target.value })}
                  placeholder="Optional rules or instructions shown to participants..."
                  className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary leading-relaxed"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Contest Type <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={formData.type}
                    onChange={(e) =>
                      setFormData({ ...formData, type: e.target.value as "company" | "college" })
                    }
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="company">Company Contest</option>
                    <option value="college">College Contest</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Difficulty Level <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={formData.difficulty}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        difficulty: e.target.value as "Easy" | "Medium" | "Hard",
                      })
                    }
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="Easy">Easy</option>
                    <option value="Medium">Medium</option>
                    <option value="Hard">Hard</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Publish Status <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={formData.publishStatus}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        publishStatus: e.target.value as
                          | "draft"
                          | "active"
                          | "inactive"
                          | "archived",
                      })
                    }
                    className="w-full text-xs px-3 py-2 rounded-lg border border-orange-200 bg-orange-50/40 focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="draft">Draft (Hidden)</option>
                    <option value="active">Active (Published)</option>
                    <option value="inactive">Inactive</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Total Marks
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={formData.totalMarks}
                    onChange={(e) => setFormData({ ...formData, totalMarks: e.target.value })}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Passing Marks
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={formData.passingMarks}
                    onChange={(e) => setFormData({ ...formData, passingMarks: e.target.value })}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>
            </div>
          </Panel>

          {/* Schedule & Duration */}
          <Panel
            title="Schedule & Duration"
            action={<Calendar className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Start Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    value={formData.startDate}
                    min={isEditMode ? undefined : minDateTime}
                    onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    End Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    value={formData.endDate}
                    min={isEditMode ? undefined : minDateTime}
                    onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Duration (minutes) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={formData.duration}
                    onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
                    placeholder="e.g., 120"
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Registration Start Date
                  </label>
                  <input
                    type="datetime-local"
                    value={formData.registrationStartDate}
                    min={isEditMode ? undefined : minDateTime}
                    onChange={(e) =>
                      setFormData({ ...formData, registrationStartDate: e.target.value })
                    }
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Registration End Date
                  </label>
                  <input
                    type="datetime-local"
                    value={formData.registrationEndDate}
                    min={isEditMode ? undefined : minDateTime}
                    onChange={(e) =>
                      setFormData({ ...formData, registrationEndDate: e.target.value })
                    }
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border p-3.5 bg-neutral-50/40">
                <div>
                  <div className="text-xs font-semibold text-neutral-900">Allow Late Entry</div>
                  <div className="text-[11px] text-neutral-500">
                    Permit registrations after the registration end date.
                  </div>
                </div>
                <Switch
                  checked={formData.allowLateEntry}
                  onCheckedChange={(checked) =>
                    setFormData({ ...formData, allowLateEntry: Boolean(checked) })
                  }
                />
              </div>
            </div>
          </Panel>

          {/* Eligibility */}
          <Panel
            title="Eligibility & Access"
            action={<Settings className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-border p-3.5 bg-neutral-50/40">
                <div>
                  <div className="text-xs font-semibold text-neutral-900">
                    Open For All Colleges
                  </div>
                  <div className="text-[11px] text-neutral-500">
                    Allow students from any college to register.
                  </div>
                </div>
                <Switch
                  checked={formData.openForAllColleges}
                  onCheckedChange={(checked) =>
                    setFormData({
                      ...formData,
                      openForAllColleges: Boolean(checked),
                      allowedColleges: checked ? [] : formData.allowedColleges,
                    })
                  }
                />
              </div>

              {!formData.openForAllColleges && (
                <div className="rounded-lg border border-border bg-neutral-50/60 p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-neutral-800">
                    Select Allowed Colleges ({formData.allowedColleges.length} selected)
                  </div>
                  {collegeOptions.length === 0 ? (
                    <p className="text-xs text-neutral-400 italic">No approved colleges available.</p>
                  ) : (
                    <div className="max-h-44 overflow-y-auto space-y-1.5">
                      {collegeOptions.map((college) => {
                        const checked = formData.allowedColleges.includes(college.value);
                        return (
                          <label
                            key={college.value}
                            className="flex items-center gap-2.5 p-2.5 rounded-lg bg-white border border-border/70 cursor-pointer hover:border-[#f7931e]/50 text-xs"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const updated = e.target.checked
                                  ? [...formData.allowedColleges, college.value]
                                  : formData.allowedColleges.filter((id) => id !== college.value);
                                setFormData({ ...formData, allowedColleges: updated });
                              }}
                              className="h-3.5 w-3.5 accent-[#f7931e]"
                            />
                            <span className="font-medium text-neutral-800">{college.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between rounded-lg border border-border p-3.5 bg-neutral-50/40">
                <div>
                  <div className="text-xs font-semibold text-neutral-900">
                    Open For All Departments
                  </div>
                  <div className="text-[11px] text-neutral-500">
                    Allow students from any department to register.
                  </div>
                </div>
                <Switch
                  checked={formData.openForAllDepartments}
                  onCheckedChange={(checked) =>
                    setFormData({
                      ...formData,
                      openForAllDepartments: Boolean(checked),
                      allowedDepartments: checked ? [] : formData.allowedDepartments,
                    })
                  }
                />
              </div>

              {!formData.openForAllDepartments && (
                <div className="rounded-lg border border-border bg-neutral-50/60 p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-neutral-800">
                    Select Allowed Departments ({formData.allowedDepartments.length} selected)
                  </div>
                  {departmentOptions.length === 0 ? (
                    <p className="text-xs text-neutral-400 italic">
                      No approved departments available.
                    </p>
                  ) : (
                    <div className="max-h-44 overflow-y-auto space-y-1.5">
                      {departmentOptions.map((dept) => {
                        const checked = formData.allowedDepartments.includes(dept.value);
                        return (
                          <label
                            key={dept.value}
                            className="flex items-center gap-2.5 p-2.5 rounded-lg bg-white border border-border/70 cursor-pointer hover:border-[#f7931e]/50 text-xs"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const updated = e.target.checked
                                  ? [...formData.allowedDepartments, dept.value]
                                  : formData.allowedDepartments.filter((id) => id !== dept.value);
                                setFormData({ ...formData, allowedDepartments: updated });
                              }}
                              className="h-3.5 w-3.5 accent-[#f7931e]"
                            />
                            <span className="font-medium text-neutral-800">{dept.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between rounded-lg border border-border p-3.5 bg-neutral-50/40">
                <div>
                  <div className="text-xs font-semibold text-neutral-900">Require Student ID</div>
                  <div className="text-[11px] text-neutral-500">
                    Students must upload their college ID card to register.
                  </div>
                </div>
                <Switch
                  checked={formData.requireStudentId}
                  onCheckedChange={(checked) =>
                    setFormData({ ...formData, requireStudentId: Boolean(checked) })
                  }
                />
              </div>
            </div>
          </Panel>

          {/* Proctoring Settings */}
          <Panel
            title="Proctoring Settings"
            action={<Shield className="h-4 w-4 text-[#f7931e]" />}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-border p-3.5 bg-neutral-50/40">
                <div>
                  <div className="text-xs font-semibold text-neutral-900">
                    Enable Proctoring
                  </div>
                  <div className="text-[11px] text-neutral-500">
                    Exam integrity monitoring during the contest attempt.
                  </div>
                </div>
                <Switch
                  checked={formData.enableProctoring}
                  onCheckedChange={(checked) =>
                    setFormData({ ...formData, enableProctoring: Boolean(checked) })
                  }
                />
              </div>

              {formData.enableProctoring && (
                <>
                  <div className="rounded-lg border border-orange-200 bg-orange-50/60 p-3 flex items-start gap-2">
                    <Info className="h-3.5 w-3.5 text-[#f7931e] mt-0.5 shrink-0" />
                    <p className="text-[11px] text-neutral-700 leading-relaxed">
                      When enabled, monitoring layers are active: webcam snapshots, face detection,
                      audio anomaly detection, tab-switch tracking, fullscreen enforcement, and
                      copy/paste blocking.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-neutral-800 mb-1">
                        Tab Switch Threshold (0 = unlimited)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={formData.tabSwitchThreshold}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            tabSwitchThreshold: parseInt(e.target.value, 10) || 0,
                          })
                        }
                        className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-neutral-800 mb-1">
                        Violation Threshold (0 = unlimited)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={formData.violationThreshold}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            violationThreshold: parseInt(e.target.value, 10) || 0,
                          })
                        }
                        className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                    </div>
                  </div>
                </>
              )}
            </div>
          </Panel>

          {/* Prize & Payment */}
          <Panel title="Prize & Payment Information">
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-800 mb-1">
                  Prize (Optional)
                </label>
                <input
                  type="text"
                  value={formData.prize}
                  onChange={(e) => setFormData({ ...formData, prize: e.target.value })}
                  placeholder="e.g., $500 Cash Prize"
                  className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    Payment Type
                  </label>
                  <select
                    value={formData.paymentType}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        paymentType: e.target.value as "paid" | "unpaid",
                      })
                    }
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="unpaid">Unpaid / Free</option>
                    <option value="paid">Paid</option>
                  </select>
                </div>
                {formData.paymentType === "paid" && (
                  <div>
                    <label className="block text-xs font-semibold text-neutral-800 mb-1">
                      Amount
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={formData.amount}
                      onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                      placeholder="e.g., 50.00"
                      className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                )}
              </div>
            </div>
          </Panel>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-border/60">
            <Link
              to="/admin/contests"
              className="text-xs px-4 py-2 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium"
            >
              Cancel
            </Link>
            <button
              type="button"
              onClick={() => {
                if (validateDetails()) setStep(1);
              }}
              className="text-xs px-4 py-2 rounded-lg bg-[#f7931e] text-white hover:bg-[#e07d0d] font-semibold inline-flex items-center gap-1.5 shadow-xs"
            >
              Next: Add Questions <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="max-w-6xl space-y-6 pb-12">
          <Panel title="Random Questions Configuration">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { key: "mcq_single" as const, label: "MCQ Single Choice" },
                { key: "mcq_multiple" as const, label: "MCQ Multiple Choice" },
                { key: "coding" as const, label: "Coding Questions" },
                { key: "descriptive" as const, label: "Descriptive Questions" },
              ].map((item) => (
                <div key={item.key}>
                  <label className="block text-xs font-semibold text-neutral-800 mb-1">
                    {item.label}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={randomConfig[item.key]}
                    onChange={(e) =>
                      setRandomConfig({
                        ...randomConfig,
                        [item.key]: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              ))}
            </div>
            <p className="text-[11px] text-neutral-500 mt-3">
              Specify how many questions of each type should be randomly selected from the question
              bank for this contest.
            </p>
          </Panel>

          <Panel title="Specific Question Selection">
            <ContestQuestionPicker
              questionsConfig={questionsConfig}
              onChange={setQuestionsConfig}
            />
          </Panel>

          <div className="flex items-center justify-between pt-4 border-t border-border/60">
            <button
              type="button"
              onClick={() => setStep(0)}
              className="text-xs px-4 py-2 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Details
            </button>

            <div className="flex items-center gap-2">
              <Link
                to="/admin/contests"
                className="text-xs px-4 py-2 rounded-lg border border-border bg-white hover:bg-neutral-50 text-neutral-700 font-medium"
              >
                Cancel
              </Link>
              <button
                type="button"
                disabled={saving}
                onClick={handleSubmit}
                className="text-xs px-5 py-2 rounded-lg bg-[#f7931e] text-white hover:bg-[#e07d0d] font-semibold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50"
              >
                {saving
                  ? isEditMode
                    ? "Updating..."
                    : "Creating..."
                  : isEditMode
                    ? "Update Contest"
                    : "Create Contest"}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}

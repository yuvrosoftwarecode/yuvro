// SystemDesignStudio.tsx — Yuvro Labs System Design Studio (learner side), screens 1–5

import { useCallback, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

import {
  allSteps,
  currentVersion,
  getStepStatus,
  parseMarkdownPlanToSections,
  planToMarkdown,
  sameSections,
  type AISession,
  type DesignView,
  type Plan,
  type PlanSection,
  type PlanStep,
  type PlanVersion,
  type StepCheck,
  type StepStatus,
} from "./planLogic";

export type {
  AISession,
  DesignView,
  Plan,
  PlanSection,
  PlanStep,
  PlanVersion,
  StepCheck,
  StepStatus,
};

export type StudioView = "board" | "plan";
export type PlanTab = "tasks" | "document" | "solution";
export type MentorMode = "ask" | "plan" | "agent" | "fix";

export interface StatusBarInfo {
  activeFile: string;
  activeTabLabel: string;
  components: number;
  connections: number;
  apiEndpoints: number;
  branch: string;
  aiCredits: number;
}

/** Wire these to your backend via createRealStudioApi(). */
export interface StudioApi {
  /** Ask the AI for a plan. Return sections only; versioning is handled by usePlan. */
  generatePlan: () => Promise<PlanSection[]>;
  /** Re-check one step against the current board. Return fresh check results. */
  checkStep: (stepId: string) => Promise<StepCheck[]>;
  /** Run the Agent on a step. Return the session record (boardChanged tells the truth). */
  runAgentOnStep: (stepId: string) => Promise<AISession>;
  /** Ask the mentor for a hint on a step. */
  getHint: (stepId: string) => Promise<{ session: AISession; hint: string }>;
  /** Persist the whole plan (versions included) wherever you store plans. */
  savePlan: (plan: Plan | null) => Promise<void>;
}

// ===== planUtils =====
const statusLabel: Record<StepStatus, string> = {
  "not-started": "Not started",
  "in-progress": "In progress",
  "needs-fix": "Needs fix",
  done: "Done",
};

function progress(sections: PlanSection[]) {
  const steps = allSteps(sections);
  const done = steps.filter((s) => getStepStatus(s) === "done").length;
  return { done, total: steps.length, pct: steps.length ? Math.round((done / steps.length) * 100) : 0 };
}

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function downloadText(fileName: string, text: string) {
  const blob = new Blob([text], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

// ===== defaultApiFallback =====
const emptyStudioApi: StudioApi = {
  async generatePlan() {
    return [];
  },
  async checkStep() {
    return [];
  },
  async runAgentOnStep() {
    return { id: crypto.randomUUID(), type: "Agent", time: nowTime(), durationSec: 0, model: "AI Mentor", boardChanged: false };
  },
  async getHint() {
    return {
      session: { id: crypto.randomUUID(), type: "Hint", time: nowTime(), durationSec: 0, model: "AI Mentor", boardChanged: false },
      hint: "Review the step instructions against your current board.",
    };
  },
  async savePlan() {
    /* handled by caller */
  },
};

const emptyStatus: StatusBarInfo = {
  activeFile: "high_level_design.json",
  activeTabLabel: "HLD Architecture",
  components: 0,
  connections: 0,
  apiEndpoints: 0,
  branch: "main",
  aiCredits: 0,
};

// ===== usePlan =====
const UNDO_MS = 10_000;

/**
 * One plan per problem. Every change that regenerates or restores creates a NEW VERSION,
 * never a new file. "New chat" must never call anything in here.
 */
function usePlan(
  initial: Plan | null,
  api: StudioApi,
  onPlanSync?: (plan: Plan | null) => void,
  onStatusNotice?: (msg: string, kind?: "info" | "error") => void,
  onPlanGenerated?: (plan: Plan) => void
) {
  const [plan, setPlan] = useState<Plan | null>(initial);
  const [deleted, setDeleted] = useState<Plan | null>(null); // kept for Undo
  const [busy, setBusy] = useState(false);
  const undoTimer = useRef<number | null>(null);
  const skipNextSaveRef = useRef(true);
  const hasUserMutatedRef = useRef(false);

  // Sync asynchronous backend hydration when user has not mutated or deleted locally
  useEffect(() => {
    if (!hasUserMutatedRef.current && initial !== null && plan === null && deleted === null) {
      skipNextSaveRef.current = true;
      setPlan(initial);
    }
  }, [initial, plan, deleted]);

  useEffect(() => {
    onPlanSync?.(plan);
  }, [plan, onPlanSync]);

  // Persist on every user change
  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    void api.savePlan(plan);
  }, [plan, api]);

  useEffect(() => () => {
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
  }, []);

  const updateSteps = useCallback((fn: (step: PlanStep) => PlanStep) => {
    hasUserMutatedRef.current = true;
    setPlan((p) => {
      if (!p) return p;
      return {
        ...p,
        versions: p.versions.map((v) =>
          v.version !== p.currentVersion
            ? v
            : {
                ...v,
                markdownOverride: undefined,
                sections: v.sections.map((s) => ({ ...s, steps: s.steps.map(fn) })),
              }
        ),
      };
    });
  }, []);

  const addVersion = useCallback((sections: PlanSection[], label?: string) => {
    hasUserMutatedRef.current = true;
    let added = false;
    setPlan((p) => {
      if (!p) return p;
      const latest = currentVersion(p);
      if (sameSections(latest.sections, sections)) return p; // identical → don't save
      added = true;
      const next = Math.max(...p.versions.map((v) => v.version)) + 1;
      return { ...p, versions: [...p.versions, { version: next, createdAt: nowTime(), label, sections }], currentVersion: next };
    });
    if (!added) {
      onStatusNotice?.("Plan is unchanged from the current version, so no duplicate version was saved.", "info");
    }
  }, [onStatusNotice]);

  /** First plan for this problem (empty state → "Create my plan"). */
  const createPlan = useCallback(
    async (meta: Pick<Plan, "id" | "name" | "fileName" | "filePath">): Promise<boolean> => {
      setBusy(true);
      try {
        const sections = await api.generatePlan();
        if (!sections.length) {
          onStatusNotice?.("Could not generate plan steps. Please try again.", "error");
          return false; // never save an empty plan
        }
        hasUserMutatedRef.current = true;
        const createdPlan: Plan = {
          ...meta,
          createdAt: new Date().toLocaleString("en-GB"),
          versions: [{ version: 1, createdAt: nowTime(), label: "initial", sections }],
          currentVersion: 1,
        };
        setPlan(createdPlan);
        onPlanGenerated?.(createdPlan);
        return true;
      } catch (err: any) {
        onStatusNotice?.(err?.message || "Failed to generate plan.", "error");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [api, onStatusNotice, onPlanGenerated]
  );

  /** "Write it myself": start an empty plan the student fills in the Document view. */
  const createBlankPlan = useCallback((meta: Pick<Plan, "id" | "name" | "fileName" | "filePath">) => {
    hasUserMutatedRef.current = true;
    setPlan({
      ...meta,
      createdAt: new Date().toLocaleString("en-GB"),
      versions: [{ version: 1, createdAt: nowTime(), label: "initial", sections: [], markdownOverride: `# ${meta.name}\n\n## 1 · Architecture\n- [ ] 1.1 \n` }],
      currentVersion: 1,
    });
  }, []);

  const regenerate = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    try {
      const sections = await api.generatePlan();
      if (sections.length) {
        addVersion(sections);
        if (plan) {
          const nextVer = Math.max(...plan.versions.map((v) => v.version)) + 1;
          onPlanGenerated?.({
            ...plan,
            versions: [...plan.versions, { version: nextVer, createdAt: nowTime(), label: "regenerated", sections }],
            currentVersion: nextVer,
          });
        }
        return true;
      }
      return false;
    } catch (err: any) {
      onStatusNotice?.(err?.message || "Failed to regenerate plan.", "error");
      return false;
    } finally {
      setBusy(false);
    }
  }, [api, addVersion, onStatusNotice, plan, onPlanGenerated]);

  /** Restore copies an old version into a new latest version, so history stays linear. */
  const restoreVersion = useCallback(
    (version: number) => {
      hasUserMutatedRef.current = true;
      setPlan((p) => {
        if (!p) return p;
        const src = p.versions.find((v) => v.version === version);
        if (!src) return p;
        const next = Math.max(...p.versions.map((v) => v.version)) + 1;
        return { ...p, versions: [...p.versions, { ...src, version: next, createdAt: nowTime(), label: `restored from v${version}` }], currentVersion: next };
      });
    },
    []
  );

  /** Just switch which version is being viewed (Version dropdown). */
  const viewVersion = useCallback((version: number) => {
    hasUserMutatedRef.current = true;
    setPlan((p) => (p ? { ...p, currentVersion: version } : p));
  }, []);

  const rename = useCallback((name: string) => {
    hasUserMutatedRef.current = true;
    setPlan((p) => (p && name.trim() ? { ...p, name: name.trim() } : p));
  }, []);

  /** Keeps steps and notes, clears ticks. */
  const resetProgress = useCallback(() => {
    updateSteps((s) => ({ ...s, selfMarkedDone: false, checks: s.checks.map((c) => ({ ...c, passed: false })), sessions: [] }));
  }, [updateSteps]);

  const deletePlan = useCallback(() => {
    hasUserMutatedRef.current = true;
    setPlan((p) => {
      setDeleted(p);
      return null;
    });
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setDeleted(null), UNDO_MS);
  }, []);

  const undoDelete = useCallback(() => {
    hasUserMutatedRef.current = true;
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    setDeleted((d) => {
      if (d) setPlan(d);
      return null;
    });
  }, []);

  const deleteVersion = useCallback(
    (version: number) => {
      if (!plan) return;
      if (plan.versions.length <= 1) {
        deletePlan();
        return;
      }
      hasUserMutatedRef.current = true;
      setPlan((p) => {
        if (!p) return p;
        if (p.versions.length <= 1) return null;
        const remaining = p.versions.filter((v) => v.version !== version);
        if (remaining.length === p.versions.length) return p;
        const nextCurrent =
          p.currentVersion === version
            ? Math.max(...remaining.map((v) => v.version))
            : p.currentVersion;
        return { ...p, versions: remaining, currentVersion: nextCurrent };
      });
      onStatusNotice?.(`Deleted v${version}.`, "info");
    },
    [plan, deletePlan, onStatusNotice]
  );

  const setNotes = useCallback((stepId: string, notes: string) => {
    updateSteps((s) => (s.id === stepId ? { ...s, notes } : s));
  }, [updateSteps]);

  const setMarkdown = useCallback((markdown: string) => {
    hasUserMutatedRef.current = true;
    setPlan((p) => {
      if (!p) return p;
      return {
        ...p,
        versions: p.versions.map((v) => {
          if (v.version !== p.currentVersion) return v;
          const prevStepsById = new Map(allSteps(v.sections).map((s) => [s.id, s]));
          const parsedSections = parseMarkdownPlanToSections(markdown).map((sec) => ({
            ...sec,
            steps: sec.steps.map((step) => {
              const prev = prevStepsById.get(step.id);
              if (!prev) return step;
              const prevPassed = new Map(prev.checks.map((c) => [c.label.trim().toLowerCase(), c.passed]));
              return {
                ...step,
                whatToDo: prev.title === step.title ? prev.whatToDo : step.whatToDo,
                sessions: prev.sessions,
                checks: step.checks.map((c) => ({
                  ...c,
                  passed: prevPassed.get(c.label.trim().toLowerCase()) ?? c.passed,
                })),
              };
            }),
          }));
          return {
            ...v,
            sections: parsedSections.length > 0 ? parsedSections : v.sections,
            markdownOverride: markdown,
          };
        }),
      };
    });
  }, []);

  const checkStep = useCallback(
    async (stepId: string) => {
      const checks = await api.checkStep(stepId);
      updateSteps((s) => (s.id === stepId ? { ...s, checks } : s));
    },
    [api, updateSteps]
  );

  const recordStepSession = useCallback(
    async (stepId: string, session: AISession) => {
      updateSteps((s) => (s.id === stepId ? { ...s, sessions: [session, ...s.sessions] } : s));
      await checkStep(stepId);
    },
    [updateSteps, checkStep]
  );

  const runAgent = useCallback(
    async (stepId: string) => {
      setBusy(true);
      try {
        const session = await api.runAgentOnStep(stepId);
        updateSteps((s) => (s.id === stepId ? { ...s, sessions: [session, ...s.sessions] } : s));
        await checkStep(stepId); // status always comes from the board, never from "AI finished"
      } catch (err: any) {
        onStatusNotice?.(err?.message || "Agent failed to run step.", "error");
      } finally {
        setBusy(false);
      }
    },
    [api, updateSteps, checkStep, onStatusNotice]
  );

  const getHint = useCallback(
    async (stepId: string): Promise<string | null> => {
      try {
        const { session, hint } = await api.getHint(stepId);
        updateSteps((s) => (s.id === stepId ? { ...s, sessions: [session, ...s.sessions] } : s));
        return hint;
      } catch (err: any) {
        onStatusNotice?.(err?.message || "Failed to fetch hint.", "error");
        return null;
      }
    },
    [api, updateSteps, onStatusNotice]
  );

  const markDoneMyself = useCallback((stepId: string) => {
    updateSteps((s) => (s.id === stepId && s.checks.length === 0 ? { ...s, selfMarkedDone: true } : s));
  }, [updateSteps]);

  return {
    plan,
    busy,
    canUndo: deleted !== null,
    createPlan,
    createBlankPlan,
    regenerate,
    restoreVersion,
    viewVersion,
    rename,
    resetProgress,
    deletePlan,
    deleteVersion,
    undoDelete,
    setNotes,
    setMarkdown,
    checkStep,
    recordStepSession,
    runAgent,
    getHint,
    markDoneMyself,
  };
}

type PlanController = ReturnType<typeof usePlan>;

function startDragResize(
  axis: "x" | "y",
  initialValue: number,
  min: number,
  max: number,
  invert: boolean,
  onChange: (next: number) => void,
  onDraggingChange?: (dragging: boolean) => void
) {
  return (e: { preventDefault: () => void; clientX: number; clientY: number }) => {
    e.preventDefault();
    onDraggingChange?.(true);
    const startPos = axis === "x" ? e.clientX : e.clientY;
    const onMove = (ev: PointerEvent) => {
      const curPos = axis === "x" ? ev.clientX : ev.clientY;
      const delta = (curPos - startPos) * (invert ? -1 : 1);
      onChange(Math.max(min, Math.min(max, Math.round(initialValue + delta))));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.cursor = "";
      onDraggingChange?.(false);
    };
    document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
}

// ===== ui =====
type Variant = "primary" | "secondary" | "ghost" | "danger" | "tint";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary: "bg-[#3B6FD4] text-white font-semibold hover:bg-[#2E5BC0] border border-transparent",
  secondary: "bg-white text-slate-700 border border-slate-200 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]",
  ghost: "bg-transparent text-slate-600 border border-transparent hover:bg-[#EEF3FC] hover:text-[#3B6FD4]",
  danger: "bg-white text-red-700 border border-slate-200 hover:bg-red-50",
  tint: "bg-[#EEF3FC] text-[#3B6FD4] font-semibold border border-[#C8D8F8] hover:bg-[#E0EAFC]",
};
const sizes: Record<Size, string> = {
  sm: "h-7 px-2.5 text-xs rounded-md",
  md: "h-[34px] px-3 text-[13px] rounded-lg",
  lg: "h-10 px-5 text-sm rounded-[9px]",
};

function Button({
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      type="button"
      className={cx(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-colors",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#3B6FD4]",
        "disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        sizes[size],
        variant === "primary" && size === "sm" && "text-[13px]",
        className
      )}
      {...rest}
    />
  );
}

function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex h-[30px] w-[30px] items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4]",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B6FD4]",
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

function Badge({ children, tone = "blue" }: { children: ReactNode; tone?: "blue" | "neutral" }) {
  return (
    <span
      className={cx(
        "rounded px-1.5 py-0.5 text-[11px] font-semibold",
        tone === "neutral" ? "bg-slate-200/80 text-slate-700" : "bg-[#EEF3FC] text-[#2E5BC0]"
      )}
    >
      {children}
    </span>
  );
}

const pillStyles: Record<StepStatus, string> = {
  "not-started": "bg-slate-100 text-slate-600",
  "in-progress": "bg-[#EEF3FC] text-[#3B6FD4]",
  "needs-fix": "bg-slate-100 text-slate-700",
  done: "bg-green-100 text-green-800",
};
function StatusPill({ status }: { status: StepStatus }) {
  return <span className={cx("rounded-full px-2.5 py-0.5 text-xs font-semibold", pillStyles[status])}>{statusLabel[status]}</span>;
}

function StatusDot({ status }: { status: StepStatus }) {
  if (status === "done")
    return (
      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-green-600 text-white" aria-label="Done">
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
      </span>
    );
  return (
    <span
      aria-label={statusLabel[status]}
      className={cx("h-4 w-4 shrink-0 rounded-full border-2", status === "needs-fix" ? "border-slate-500" : status === "in-progress" ? "border-[#3B6FD4]" : "border-slate-300")}
    />
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "md",
  role = "group",
  trackClassName,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
  role?: "group" | "tablist";
  trackClassName?: string;
}) {
  return (
    <div role={role} aria-label={label} className={cx("flex gap-0.5 rounded-[9px] p-[3px]", trackClassName || "bg-slate-100")}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role={role === "tablist" ? "tab" : undefined}
            aria-selected={role === "tablist" ? active : undefined}
            aria-pressed={role === "group" ? active : undefined}
            onClick={() => onChange(o.value)}
            className={cx(
              "flex-1 whitespace-nowrap rounded-[7px] transition-colors",
              size === "sm" ? "h-7 px-3 text-xs" : "h-[30px] px-3 text-[13px]",
              active ? "bg-white font-semibold text-[#3B6FD4] shadow-sm" : "text-slate-600 hover:text-[#3B6FD4]"
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const SectionLabel = ({ children }: { children: ReactNode }) => (
  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500">{children}</span>
);

/* Only functional icons. */
const s = { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const Icon = {
  Clock: () => (<svg {...s}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>),
  Close: () => (<svg {...s}><path d="M6 6l12 12M18 6L6 18" /></svg>),
  Mic: () => (<svg {...s}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0014 0M12 18v3" /></svg>),
  Sliders: () => (
    <svg {...s} width={14} height={14}>
      <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" strokeLinecap="round" />
    </svg>
  ),
  Fullscreen: () => (<svg {...s} width={14} height={14}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>),
  LayoutOne: () => (<svg {...s} width={14} height={14}><rect x="3" y="4" width="18" height="16" rx="2" /></svg>),
  LayoutTwo: () => (<svg {...s} width={14} height={14}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></svg>),
  LayoutThree: () => (<svg {...s} width={14} height={14}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 4v16" /></svg>),
  ChevronDown: () => (<svg {...s} width={14} height={14}><path d="M6 9l6 6 6-6" /></svg>),
};

// ===== MarkdownPreview =====
/** Small, dependency-free preview for plan Markdown. Swap for react-markdown if you already use it. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <b key={i}>{part.slice(2, -2)}</b>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-slate-100 px-1 font-mono text-[12px]">{part.slice(1, -1)}</code>;
    return part;
  });
}

function MarkdownPreview({ markdown }: { markdown: string }) {
  const out: ReactNode[] = [];
  const lines = markdown.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    const t = line.trim();
    if (t.startsWith("```")) {
      const codeLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith("```")) {
        codeLines.push(lines[j]);
        j++;
      }
      out.push(
        <pre key={i} className="my-1.5 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11.5px] leading-relaxed text-slate-800">
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      i = j;
      continue;
    }
    if (!t) { out.push(<div key={i} className="h-2" />); continue; }
    if (t.startsWith("# ")) { out.push(<h1 key={i} className="text-xl font-semibold text-slate-900">{inline(t.slice(2))}</h1>); continue; }
    if (t.startsWith("## ")) { out.push(<h2 key={i} className="mt-2 text-[15px] font-semibold text-slate-900">{inline(t.slice(3))}</h2>); continue; }
    if (t.startsWith("### ")) { out.push(<h3 key={i} className="mt-1.5 text-[13.5px] font-semibold text-slate-900">{inline(t.slice(4))}</h3>); continue; }
    const box = t.match(/^- \[( |x)\] (.*)$/i);
    if (box) {
      const checked = box[1].toLowerCase() === "x";
      out.push(
        <div key={i} className="flex gap-2.5">
          <span aria-hidden="true">{checked ? "☑" : "☐"}</span>
          <span className={checked ? "text-slate-500 line-through" : "text-slate-900"}>{inline(box[2])}</span>
        </div>
      );
      continue;
    }
    if (t.startsWith(">")) {
      const body = t.replace(/^>\s?/, "");
      const isThinking = body.toLowerCase().startsWith("my thinking");
      out.push(
        <div key={i} className={isThinking ? "ml-6 rounded-md bg-[#EEF3FC] px-3 py-1.5 text-[13px] text-[#1F3F80]" : "ml-6 border-l-[3px] border-slate-200 bg-slate-50 px-3 py-1.5 text-[13px] text-slate-600"}>
          {inline(body)}
        </div>
      );
      continue;
    }
    if (/^[-*]\s+/.test(t)) {
      out.push(<div key={i} className="flex gap-2 pl-2"><span>•</span><span>{inline(t.replace(/^[-*]\s+/, ""))}</span></div>);
      continue;
    }
    out.push(<p key={i} className={/^created/i.test(t) ? "text-xs text-slate-500" : ""}>{inline(t)}</p>);
  }
  return <div className="flex flex-col gap-1.5 text-sm leading-relaxed text-slate-700">{out}</div>;
}

// ===== StudioHeader =====
type LayoutMode = "canvas" | "canvas-mentor" | "three";

const tabs: { value: DesignView; label: string }[] = [
  { value: "hld", label: "High Level Design" },
  { value: "schema", label: "Database Schema" },
  { value: "sequence", label: "Sequence Diagram" },
  { value: "api", label: "REST API" },
];

export interface StudioHeaderProps {
  activeTab: DesignView;
  onTabChange: (tab: DesignView) => void;
  score: number;
  onScoreClick?: () => void;
  branch: string;
  layout: LayoutMode;
  onLayoutChange: (l: LayoutMode) => void;
  onExit: () => void;
  showExit?: boolean;
  onFileMenu: () => void; // put Reset inside this menu
  fileMenuSlot?: ReactNode;
  showFileMenu?: boolean;
  headerBadgesSlot?: ReactNode;
  showScore?: boolean;
  importMenuSlot?: ReactNode;
  onExport: () => void;
  exportMenuSlot?: ReactNode;
  repoBadge?: ReactNode;
  onCommit: () => void;
  committing?: boolean;
  showCommit?: boolean;
  commitLabel?: string;
  onRun: () => void;
  running?: boolean;
  showRun?: boolean;
  onSubmit: () => void;
  submitting?: boolean;
  showSubmit?: boolean;
  headerExtraRightSlot?: ReactNode;
  showLayoutControls?: boolean;
  onFullscreen: () => void;
}

function StudioHeader(p: StudioHeaderProps) {
  const Divider = () => <span className="mx-0.5 h-4 w-px bg-slate-200" />;

  const showExit = p.showExit ?? true;
  const showFileMenu = p.showFileMenu ?? true;
  const showScore = p.showScore ?? true;
  const showCommit = p.showCommit ?? true;
  const showRun = p.showRun ?? true;
  const showSubmit = p.showSubmit ?? true;

  return (
    <header className="flex h-[45px] min-w-0 shrink-0 items-center gap-2 overflow-hidden border-b border-slate-200 bg-white px-3">
      {showExit && <Button size="sm" className="h-7" onClick={p.onExit}>‹ Exit</Button>}
      {showFileMenu && (p.fileMenuSlot ?? <Button variant="ghost" size="sm" className="h-7" onClick={p.onFileMenu}>File ▾</Button>)}
      {p.headerBadgesSlot}
      {(showExit || showFileMenu || p.headerBadgesSlot) && <Divider />}
      <nav aria-label="Design views" className="flex min-w-0 items-center gap-5 overflow-x-auto px-1 text-[13px] [scrollbar-width:none]">
        {tabs.map((t) => {
          const active = t.value === p.activeTab;
          return (
            <button
              key={t.value}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => p.onTabChange(t.value)}
              className={cx(
                "relative py-1 whitespace-nowrap transition-colors cursor-pointer after:absolute after:left-0 after:right-0 after:-bottom-0.5 after:h-[2px] after:rounded-full after:transition-opacity",
                active
                  ? "font-medium text-slate-900 after:bg-[#3B6FD4] after:opacity-100"
                  : "font-normal text-slate-500 hover:text-slate-900 after:bg-[#3B6FD4] after:opacity-0"
              )}
            >
              {t.label}
            </button>
          );
        })}
      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {showScore && (
          <button
            type="button"
            onClick={p.onScoreClick}
            className="flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#4F6CC4] bg-[#5E7DD5] px-2.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-[#4F6CC4] cursor-pointer"
          >
            Score <b>{p.score}%</b>
          </button>
        )}
        {p.importMenuSlot}
        {p.exportMenuSlot ?? <Button size="sm" className="h-7" onClick={p.onExport}>Export ▾</Button>}
        {p.repoBadge}
        {showCommit && (
          <Button size="sm" className="h-7" onClick={p.onCommit} disabled={p.committing}>
            {p.committing ? "Pushing…" : (p.commitLabel || "Commit")}
          </Button>
        )}
        {(showRun || showSubmit) && <Divider />}
        {showRun && (
          <Button variant="tint" size="sm" className="h-7" onClick={p.onRun} disabled={p.running}>{p.running ? "Evaluating…" : "Run"}</Button>
        )}
        {showSubmit && (
          <Button variant="primary" size="sm" onClick={p.onSubmit} disabled={p.submitting} className="h-7 px-3.5 text-xs">{p.submitting ? "Submitting…" : "Submit"}</Button>
        )}
        {p.headerExtraRightSlot}
        <Divider />
        <button
          type="button"
          aria-label="Full screen"
          title="Full screen"
          onClick={p.onFullscreen}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
        >
          <Icon.Fullscreen />
        </button>
      </div>
    </header>
  );
}

// ===== AIMentor =====
export interface ChatMessage {
  id: string;
  role: "user" | "mentor";
  text: string;
  /** When the mentor created or updated the plan, show the plan card. */
  planCard?: boolean;
}

export interface MentorHistoryItem {
  id: string;
  title: string;
  createdAt?: string;
  mode?: string;
  messageCount?: number;
}

interface AIMentorProps {
  activeTabLabel: string; // "High Level Design"
  mode: MentorMode;
  onModeChange: (m: MentorMode) => void;
  messages: ChatMessage[];
  onSend: (text: string) => void;
  /** Clears the conversation ONLY. Must never create or touch a plan. */
  onNewChat: () => void;
  onHistory: () => void;
  historyItems?: MentorHistoryItem[];
  onSelectHistory?: (sessionId: string) => void;
  onClose: () => void;
  plan: Plan | null;
  onOpenPlan: () => void;
  models: string[];
  model: string;
  onModelChange: (m: string) => void;
  byokOn: boolean;
  onByokToggle: () => void; // open your key settings when turning on
  tagFiles?: string[];
  busy?: boolean;
  width?: number;
  isOpen?: boolean;
  beamKey?: number;
  customPrompt?: string;
  onCustomPromptChange?: (next: string) => void;
  renderMarkdown?: (markdown: string) => ReactNode;
}

const modes: { value: MentorMode; label: string }[] = [
  { value: "ask", label: "Ask" },
  { value: "plan", label: "Plan" },
  { value: "agent", label: "Agent" },
  { value: "fix", label: "Fix" },
];

const placeholders: Record<MentorMode, string> = {
  ask: "Ask about your design… type @ to tag a view or file",
  plan: "Describe what to plan… type @ to tag a view or file",
  agent: "Tell the agent what to build… type @ to tag a view or file",
  fix: "Describe the problem, or paste the error…",
};

const emptyModeDescriptions: Record<MentorMode, (hasPlan: boolean) => string> = {
  ask: (hasPlan) =>
    hasPlan
      ? "Ask anything about your design, trade-offs, or bottlenecks across all four views."
      : "Ask any question about system design, or switch to Plan to break down the problem.",
  plan: (hasPlan) =>
    hasPlan
      ? "Describe how to refine your plan. Updates save as a new version in history."
      : "No plan yet. Ask me to generate a step-by-step plan, or open the plan workspace.",
  agent: () => "Tell the Agent which component, schema table, sequence flow, or endpoint to draft onto the board.",
  fix: () => "Paste an evaluation issue, schema error, or missing check and I will help diagnose and fix it.",
};

function AIMentor(p: AIMentorProps) {
  const [text, setText] = useState("");
  const [modelOpen, setModelOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [showPromptConfig, setShowPromptConfig] = useState(false);
  const [internalCustomPrompt, setInternalCustomPrompt] = useState("");
  const customSystemPrompt = p.customPrompt ?? internalCustomPrompt;
  const [promptDraft, setPromptDraft] = useState(customSystemPrompt);
  const [promptSavedNotice, setPromptSavedNotice] = useState(false);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setHistoryOpen(false);
  }, [p.mode]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [p.messages, p.busy]);

  const send = () => {
    const t = text.trim();
    if (!t || p.busy) return;
    setTagMenuOpen(false);
    setShowPromptConfig(false);
    p.onSend(t);
    setText("");
  };

  const openPromptConfig = () => {
    setHistoryOpen(false);
    setPromptDraft(customSystemPrompt);
    setPromptSavedNotice(false);
    setShowPromptConfig((prev) => !prev);
  };

  const savePromptConfig = (nextValue: string) => {
    setInternalCustomPrompt(nextValue);
    p.onCustomPromptChange?.(nextValue);
    setPromptSavedNotice(true);
    setShowPromptConfig(false);
  };

  const handleVoice = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    try {
      const rec = new SR();
      rec.lang = "en-US";
      rec.interimResults = false;
      setListening(true);
      rec.onresult = (ev: any) => {
        const transcript = ev?.results?.[0]?.[0]?.transcript;
        if (transcript) setText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      };
      rec.onend = () => setListening(false);
      rec.onerror = () => setListening(false);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const availableTags = useMemo(() => {
    const base = p.tagFiles && p.tagFiles.length ? p.tagFiles : ["high_level_design.json", "db_schema.dbml", "sequence_diagram.mmd", "rest_api.json"];
    return p.plan ? [...base, p.plan.fileName] : base;
  }, [p.tagFiles, p.plan]);

  const filteredHistory = useMemo(() => {
    const items = p.historyItems || [];
    return items.filter((item) => {
      if (item.mode) return item.mode === p.mode || (p.mode === "fix" && item.mode === "bugfix");
      return true;
    });
  }, [p.historyItems, p.mode]);

  const version = p.plan ? currentVersion(p.plan) : null;
  const sectionCount = version?.sections.length ?? 0;
  const stepCount = version ? allSteps(version.sections).length : 0;

  return (
    <aside aria-label="AI Mentor" style={{ width: p.width ?? 372 }} className={cx("relative flex h-full shrink-0 flex-col overflow-hidden border-0 bg-[#F4F8FF]", p.isOpen !== false && "mentor-glow-panel")}>
      {p.isOpen !== false && <span key={p.beamKey ?? 0} aria-hidden="true" className="mentor-glow-beam" />}
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[#E2EBFC] px-3.5 pb-3 pt-3.5">
        <div className="flex items-start gap-1.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold text-slate-900">AI Mentor</span>
            <span className="text-xs text-slate-500">Sees {p.activeTabLabel} + 3 linked views</span>
          </div>
          <Button size="sm" className="ml-auto" onClick={() => { setHistoryOpen(false); setShowPromptConfig(false); p.onNewChat(); }} title="Start a new conversation. Your plan is not affected.">
            + New chat
          </Button>
          <IconButton
            label="Configure System & User Prompt"
            className={cx(
              "relative text-slate-600",
              showPromptConfig ? "bg-[#EEF3FC] text-[#4F6CC4]" : ""
            )}
            onClick={openPromptConfig}
          >
            <Icon.Sliders />
            {customSystemPrompt.trim() && (
              <span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#3B6FD4]" />
            )}
          </IconButton>
          <IconButton
            label="Chat history"
            className={cx(
              "text-slate-600",
              historyOpen ? "bg-[#EEF3FC] text-[#4F6CC4]" : ""
            )}
            onClick={() => {
              const next = !historyOpen;
              setShowPromptConfig(false);
              setHistoryOpen(next);
              if (next) p.onHistory();
            }}
          >
            <Icon.Clock />
          </IconButton>
          <IconButton label="Close mentor" className="text-slate-600" onClick={p.onClose}><Icon.Close /></IconButton>
        </div>
        <Segmented role="tablist" label="Mentor mode" value={p.mode} options={modes} trackClassName="bg-[#E6EEFC]" onChange={(m) => { setShowPromptConfig(false); p.onModeChange(m); }} />
        {promptSavedNotice && !showPromptConfig && (
          <div className="flex items-center justify-between rounded-md border border-[#C8D8F8] bg-[#EEF3FC]/75 px-2.5 py-1 text-[11px] text-[#2E5BC0]">
            <span>{customSystemPrompt.trim() ? "Custom prompt override saved." : "Custom prompt cleared."}</span>
            <button type="button" onClick={() => setPromptSavedNotice(false)} className="text-[11px] font-medium hover:underline">Dismiss</button>
          </div>
        )}
      </div>

      {/* Prompt Config, History, or Conversation */}
      {showPromptConfig ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-4">
          <div className="flex items-start justify-between border-b border-slate-100 pb-2.5">
            <div>
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <span className="text-slate-600"><Icon.Sliders /></span>
                <span>Prompt Configuration</span>
              </h4>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Configure custom prompt overrides appended to AI context
              </p>
            </div>
            <IconButton label="Close prompt configuration" className="h-6 w-6 text-slate-500" onClick={() => setShowPromptConfig(false)}>
              <Icon.Close />
            </IconButton>
          </div>

          <div className="flex flex-1 flex-col gap-1.5">
            <label htmlFor="mentor-custom-prompt" className="flex items-center justify-between text-[11px] font-semibold text-slate-800">
              <span>Custom Instructions / User Prompt Override</span>
              <span className="font-normal text-[10.5px] text-slate-500">Appended to AI context</span>
            </label>
            <textarea
              id="mentor-custom-prompt"
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              placeholder="e.g. Always prioritize async event-driven architecture with Kafka, Redis read-through caching, strict DB normalization, and concise trade-off tables..."
              className="min-h-[140px] w-full flex-1 resize-none rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-xs leading-relaxed text-slate-900 outline-none focus:border-[#5E7DD5] focus:ring-2 focus:ring-[#5E7DD5]/15"
            />
          </div>

          <div className="space-y-1 rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] text-slate-600">
            <span className="flex items-center gap-1.5 font-semibold text-slate-800">
              <span className="text-slate-600"><Icon.Sliders /></span>
              AI Prompt Settings
            </span>
            <p>
              Custom prompt instructions override or refine how AI Mentor plans, implements, diagnoses, and answers questions.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-2.5">
            {promptDraft.trim() && (
              <Button
                size="sm"
                className="mr-auto text-slate-600"
                onClick={() => setPromptDraft("")}
              >
                Clear
              </Button>
            )}
            <Button size="sm" onClick={() => setShowPromptConfig(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={() => savePromptConfig(promptDraft)}>
              Save Configuration
            </Button>
          </div>
        </div>
      ) : historyOpen ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3.5 py-4">
          <div className="flex items-center justify-between">
            <SectionLabel>Past {modes.find((m) => m.value === p.mode)?.label} chats</SectionLabel>
            <button type="button" onClick={() => setHistoryOpen(false)} className="text-xs text-[#4F6CC4] hover:underline">
              Back to chat
            </button>
          </div>
          {filteredHistory.length === 0 ? (
            <p className="text-[13px] text-slate-500">No past chats in this mode yet.</p>
          ) : (
            filteredHistory.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  p.onSelectHistory?.(h.id);
                  setHistoryOpen(false);
                }}
                className="flex flex-col gap-0.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left hover:bg-[#EEF3FC] hover:border-[#BFD0F2]"
              >
                <span className="truncate text-[13px] font-medium text-slate-900">{h.title || "Chat session"}</span>
                <span className="text-[11px] text-slate-500">
                  {h.createdAt ? new Date(h.createdAt).toLocaleDateString() : "Recent"}
                  {h.messageCount !== undefined ? ` · ${h.messageCount} msgs` : ""}
                </span>
              </button>
            ))
          )}
        </div>
      ) : (
        <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-4">
          {p.messages.length === 0 && (
            <p className="text-[13px] leading-relaxed text-slate-600">
              {emptyModeDescriptions[p.mode](Boolean(p.plan))}
            </p>
          )}
          {p.messages.map((m, idx) => {
            const isLast = idx === p.messages.length - 1;
            const isLive = Boolean(p.busy && isLast);
            if (m.role === "user") {
              return (
                <div key={m.id} className="max-w-[85%] self-end rounded-xl rounded-br-sm border border-[#DCE7FA] bg-white px-3 py-2 text-[13px] leading-normal text-slate-900">
                  {m.text}
                </div>
              );
            }
            const busyStatusText =
              p.mode === "plan"
                ? "Drafting step-by-step plan…"
                : p.mode === "agent"
                  ? "Designing components & schemas…"
                  : p.mode === "fix"
                    ? "Diagnosing issues on your board…"
                    : "Thinking through your architecture…";
            return (
              <div key={m.id} className="flex flex-col gap-2.5">
                {m.text ? (
                  <div className="min-w-0 text-[13px] leading-relaxed text-slate-800">
                    {p.renderMarkdown ? p.renderMarkdown(m.text) : <MarkdownPreview markdown={m.text} />}
                    {isLive && (
                      <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#3B6FD4]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#3B6FD4] animate-pulse" />
                        <span>Streaming…</span>
                      </div>
                    )}
                  </div>
                ) : isLive ? (
                  <div className="flex items-center gap-2.5 rounded-lg border border-[#C8D8F8] bg-[#EEF3FC]/70 px-3 py-2.5 text-xs text-[#2E5BC0]">
                    <div className="flex items-center gap-1" aria-hidden="true">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#3B6FD4] animate-bounce [animation-delay:-0.25s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#3B6FD4] animate-bounce [animation-delay:-0.12s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#3B6FD4] animate-bounce" />
                    </div>
                    <span className="font-medium">{busyStatusText}</span>
                  </div>
                ) : null}
                {m.planCard && p.plan && (
                  <div className="flex flex-col gap-2 rounded-[10px] border border-slate-200 bg-white p-3">
                    <div className="flex items-center gap-2">
                      <Badge>Plan v{p.plan.currentVersion}</Badge>
                      <span className="text-[13px] font-semibold text-slate-900">{p.plan.name}</span>
                    </div>
                    <span className="text-xs text-slate-600">
                      {sectionCount} tasks · {stepCount} steps
                    </span>
                    <span className="truncate font-mono text-[11px] text-slate-500" title={p.plan.filePath}>{p.plan.filePath}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-green-800">Saved &amp; synced</span>
                      <Button size="sm" className="ml-auto text-[#3B6FD4]" onClick={p.onOpenPlan}>Open plan →</Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Composer */}
      <div className="flex flex-col gap-2 border-t border-[#E2EBFC] px-3.5 pb-3 pt-2.5">
        {p.plan && (
          <button
            type="button"
            onClick={p.onOpenPlan}
            className="inline-flex h-[30px] items-center gap-2 self-start rounded-[7px] border border-slate-200 bg-slate-100/80 px-2.5 text-xs text-slate-700 hover:border-slate-300 hover:bg-slate-100"
          >
            <Badge tone="neutral">Plan v{p.plan.currentVersion}</Badge>
            Using this plan · open ›
          </button>
        )}
        <div className="relative flex flex-col gap-2 rounded-[10px] border border-slate-200 bg-white px-3 py-2.5 focus-within:border-[#3B6FD4] focus-within:ring-[3px] focus-within:ring-[#3B6FD4]/15">
          {tagMenuOpen && (
            <div className="absolute bottom-full left-0 right-0 mb-1.5 z-20 rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
              {availableTags.map((fileTag) => (
                <button
                  key={fileTag}
                  type="button"
                  onClick={() => {
                    setText((prev) => `${prev.replace(/@$/, "")}@${fileTag} `);
                    setTagMenuOpen(false);
                  }}
                  className="w-full rounded-md px-2.5 py-1.5 text-left font-mono text-xs text-slate-700 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
                >
                  @{fileTag}
                </button>
              ))}
            </div>
          )}
          <label htmlFor="mentor-input" className="sr-only">Message AI Mentor</label>
          <textarea
            id="mentor-input"
            rows={3}
            value={text}
            onChange={(e) => {
              const val = e.target.value;
              setText(val);
              setTagMenuOpen(val.endsWith("@"));
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && tagMenuOpen) {
                setTagMenuOpen(false);
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={placeholders[p.mode]}
            className="resize-none border-0 bg-transparent text-[13px] leading-normal text-slate-900 outline-none placeholder:text-slate-400"
          />
          <div className="relative flex items-center gap-1">
            <IconButton label="Tag a view or file" onClick={() => setTagMenuOpen((o) => !o)}><span className="text-sm">@</span></IconButton>
            <IconButton label="Voice input" className={listening ? "bg-[#EEF3FC] text-[#3B6FD4]" : ""} onClick={handleVoice}><Icon.Mic /></IconButton>

            <Button size="sm" className="ml-0.5 max-w-[144px] justify-start" aria-haspopup="listbox" aria-expanded={modelOpen} onClick={() => setModelOpen((o) => !o)}>
              <span className="min-w-0 truncate">{p.model}</span>
              <span className="shrink-0">▾</span>
            </Button>
            {modelOpen && (
              <ul role="listbox" aria-label="Model" className="absolute bottom-9 left-16 z-20 max-h-56 w-52 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
                {p.models.map((m) => (
                  <li key={m}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={m === p.model}
                      onClick={() => {
                        p.onModelChange(m);
                        setModelOpen(false);
                      }}
                      className={`w-full rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-[#EEF3FC] hover:text-[#3B6FD4] ${m === p.model ? "font-semibold text-[#3B6FD4]" : "text-slate-700"}`}
                    >
                      {m}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <Button
              size="sm"
              aria-pressed={p.byokOn}
              onClick={p.onByokToggle}
              title="Bring your own API key (Claude, OpenAI, Gemini…). Uses your key instead of AI credits."
              className={p.byokOn ? "border-[#C8D8F8] bg-[#EEF3FC] text-[#3B6FD4]" : ""}
            >
              BYOK <span className={p.byokOn ? "text-[#3B6FD4]" : "text-slate-500"}>· {p.byokOn ? "On" : "Off"}</span>
            </Button>

            <button
              type="button"
              aria-label="Send"
              disabled={p.busy || !text.trim()}
              onClick={send}
              className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg bg-[#3B6FD4] text-[15px] text-white hover:bg-[#2E5BC0] disabled:opacity-50"
            >
              →
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

// ===== PlanPanel =====
/** Bottom panel on the Board (screen 1). Shows the plan section that matches the active tab. */
interface PlanPanelProps {
  ctrl: PlanController;
  activeSectionView: string; // DesignView of the active tab
  collapsed: boolean;
  onToggleCollapsed: () => void;
  bottomTab: "plan" | "solution";
  onBottomTab: (t: "plan" | "solution") => void;
  onOpenPlan: (stepId?: string) => void;
  onOpenDocument: () => void;
  onStartTask?: (step: PlanStep) => void;
  onViewSession?: (session: AISession, step: PlanStep) => void;
  solution: ReactNode; // your existing "User Solution" editor
  height?: number;
  onResizeHeight?: (next: number) => void;
}

function PlanPanel(p: PlanPanelProps) {
  const plan = p.ctrl.plan;
  const panelHeight = p.height ?? 286;

  return (
    <section
      aria-label="AI Mentor Plan"
      style={p.collapsed ? undefined : { height: panelHeight }}
      className={cx("relative flex shrink-0 flex-col border-t border-slate-200 bg-white", p.collapsed && "h-11")}
    >
      {!p.collapsed && p.onResizeHeight && (
        <div
          role="separator"
          aria-orientation="horizontal"
          onPointerDown={startDragResize("y", panelHeight, 140, 480, true, p.onResizeHeight)}
          className="absolute inset-x-0 top-0 z-20 h-1.5 -translate-y-1/2 cursor-row-resize bg-transparent transition-colors hover:bg-[#3B6FD4]/50"
          title="Drag to resize bottom panel"
        />
      )}
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-slate-200 px-3">
        <button
          type="button"
          aria-label={p.collapsed ? "Expand panel" : "Collapse panel"}
          onClick={p.onToggleCollapsed}
          className="flex h-7 w-7 items-center justify-center rounded-md text-slate-600 hover:bg-[#EEF3FC]"
        >
          <span className={p.collapsed ? "rotate-180" : ""}>⌄</span>
        </button>
        <button
          type="button"
          onClick={() => p.onBottomTab("plan")}
          className={`flex h-11 items-center gap-1.5 border-b-2 px-2.5 text-[13px] ${p.bottomTab === "plan" ? "border-[#3B6FD4] font-semibold text-slate-900" : "border-transparent text-slate-500 hover:text-[#3B6FD4]"}`}
        >
          AI Mentor Plan {plan && <Badge>v{plan.currentVersion}</Badge>}
        </button>
        <button
          type="button"
          onClick={() => p.onBottomTab("solution")}
          className={`h-11 border-b-2 px-2.5 text-[13px] ${p.bottomTab === "solution" ? "border-[#3B6FD4] font-semibold text-slate-900" : "border-transparent text-slate-500 hover:text-[#3B6FD4]"}`}
        >
          Your Solution — Approach, Assumptions, Trade-offs
        </button>
        <div className="ml-auto flex items-center gap-2">
          <Segmented
            size="sm"
            label="View as"
            value="tasks"
            options={[
              { value: "markdown", label: "Markdown" },
              { value: "tasks", label: "Tasks" },
            ]}
            onChange={(v) => v === "markdown" && p.onOpenDocument()}
          />
          <Button variant="ghost" size="sm" className="text-[#3B6FD4] hover:bg-transparent hover:underline" onClick={() => p.onOpenPlan()}>Open full plan ⤢</Button>
        </div>
      </div>

      {!p.collapsed && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {p.bottomTab === "solution" ? (
            p.solution
          ) : !plan ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <span className="text-sm font-semibold text-slate-900">No plan yet</span>
              <span className="max-w-sm text-[13px] text-slate-600">Break this problem into small steps across all four views.</span>
              <Button variant="primary" onClick={() => p.onOpenPlan()}>Create my plan</Button>
            </div>
          ) : (
            <BoardPlanBody plan={plan} ctrl={p.ctrl} view={p.activeSectionView} onOpenPlan={p.onOpenPlan} onStartTask={p.onStartTask} onViewSession={p.onViewSession} />
          )}
        </div>
      )}
    </section>
  );
}

function BoardPlanBody({
  plan,
  ctrl,
  view,
  onOpenPlan,
  onStartTask,
  onViewSession,
}: {
  plan: Plan;
  ctrl: PlanController;
  view: string;
  onOpenPlan: (stepId?: string) => void;
  onStartTask?: (step: PlanStep) => void;
  onViewSession?: (session: AISession, step: PlanStep) => void;
}) {
  const version = currentVersion(plan);
  const sectionIndex = Math.max(0, version.sections.findIndex((s) => s.view === view));
  const section = version.sections[sectionIndex];
  const steps = section?.steps ?? [];
  const done = steps.filter((s) => getStepStatus(s) === "done").length;

  return (
    <div className="flex flex-col gap-2.5 px-4 py-3.5">
      <div className="flex items-center gap-3">
        <label htmlFor="plan-version" className="text-xs text-slate-500">Version</label>
        <select
          id="plan-version"
          value={plan.currentVersion}
          onChange={(e) => ctrl.viewVersion(Number(e.target.value))}
          className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-xs focus:outline focus:outline-2 focus:outline-[#5E7DD5]"
        >
          {[...plan.versions].reverse().map((v) => (
            <option key={v.version} value={v.version}>
              v{v.version} · {v.label ?? v.createdAt}
              {v.version === Math.max(...plan.versions.map((x) => x.version)) ? " · current" : ""}
            </option>
          ))}
        </select>
        <span className="h-4 w-px bg-slate-200" />
        <div className="h-1.5 w-36 rounded bg-slate-100">
          <div className="h-1.5 rounded bg-[#5E7DD5]" style={{ width: `${steps.length ? (done / steps.length) * 100 : 0}%` }} />
        </div>
        <span className="text-xs text-slate-600">{done} of {steps.length} steps</span>
        <span className="ml-auto text-xs text-green-800">Saved &amp; synced</span>
      </div>

      {section ? (
        <div className="overflow-hidden rounded-[10px] border border-slate-200">
          <div className="flex items-center gap-2.5 border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <Badge>Task {sectionIndex + 1}</Badge>
            <span className="text-sm font-semibold text-slate-900">{section.title}</span>
            <span className="text-xs text-[#3B6FD4]">{done === steps.length ? "Done" : `In progress · ${done} of ${steps.length}`}</span>
            <Button variant="ghost" size="sm" className="ml-auto text-[#3B6FD4] hover:bg-transparent hover:text-[#2E5BC0] hover:underline" onClick={() => onOpenPlan(steps.find((s) => getStepStatus(s) !== "done")?.id)}>
              Continue →
            </Button>
          </div>
          {steps.map((step) => (
            <StepRow
              key={step.id}
              step={step}
              busy={ctrl.busy}
              onOpen={() => onOpenPlan(step.id)}
              onStartTask={() => onStartTask?.(step)}
              onViewSession={onViewSession}
            />
          ))}
        </div>
      ) : (
        <p className="text-[13px] text-slate-600">This plan has no steps for this view.</p>
      )}
    </div>
  );
}

function StepRow({
  step,
  busy,
  onOpen,
  onStartTask,
  onViewSession,
}: {
  step: PlanStep;
  busy?: boolean;
  onOpen: () => void;
  onStartTask?: () => void;
  onViewSession?: (session: AISession, step: PlanStep) => void;
}) {
  const status = getStepStatus(step);
  return (
    <div className="flex h-11 items-center gap-2 border-b border-slate-100 px-3.5 last:border-b-0">
      <StatusDot status={status} />
      <span className="text-[13px] text-slate-500">{step.number}</span>
      <button type="button" onClick={onOpen} className="truncate text-[13px] text-slate-900 hover:text-[#3B6FD4] hover:underline">
        {step.title}
      </button>
      {status === "done" ? (
        <>
          <span className="ml-1 shrink-0 text-[11px] text-green-800">Verified on board</span>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {step.sessions.length > 0 && (
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs hover:bg-transparent hover:underline" onClick={() => onViewSession?.(step.sessions[0], step)}>
                View session
              </Button>
            )}
            <Button size="sm" disabled={busy} className="h-7 px-2.5 text-xs" onClick={onStartTask}>
              Re-run
            </Button>
          </div>
        </>
      ) : (
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {status === "needs-fix" && <StatusPill status={status} />}
          {step.sessions.length > 0 && (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs hover:bg-transparent hover:underline" onClick={() => onViewSession?.(step.sessions[0], step)}>
              View session
            </Button>
          )}
          <Button variant="primary" size="sm" disabled={busy} className="h-7 px-2.5 text-xs" onClick={onStartTask}>
            Start task
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-[#3B6FD4] hover:bg-transparent hover:text-[#2E5BC0] hover:underline" onClick={onOpen}>
            Open step →
          </Button>
        </div>
      )}
    </div>
  );
}

// ===== PlanWorkspace =====
/** Screens 2–5: the plan opened over the board (Tasks, Document, ⋯ menu, empty state). */
interface PlanWorkspaceProps {
  ctrl: PlanController;
  tab: PlanTab;
  onTab: (t: PlanTab) => void;
  selectedStepId: string | null;
  onSelectStep: (id: string) => void;
  onBackToBoard: () => void;
  onStartTask?: (step: PlanStep) => void;
  onViewSession?: (session: AISession, step: PlanStep) => void;
  /** Used when creating the first plan for this problem. */
  newPlanMeta: Pick<Plan, "id" | "name" | "fileName" | "filePath">;
  solution: ReactNode; // your existing "User Solution" editor
}

function PlanWorkspace(p: PlanWorkspaceProps) {
  const { plan } = p.ctrl;
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <section aria-label="Plan" className="relative flex min-w-0 flex-1 flex-col bg-white">
      <PlanToolbar {...p} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
      {!plan ? (
        <EmptyState ctrl={p.ctrl} meta={p.newPlanMeta} onWriteMyself={() => { p.ctrl.createBlankPlan(p.newPlanMeta); p.onTab("document"); }} />
      ) : p.tab === "tasks" ? (
        <TasksView plan={plan} ctrl={p.ctrl} selectedStepId={p.selectedStepId} onSelectStep={p.onSelectStep} onStartTask={p.onStartTask} onViewSession={p.onViewSession} />
      ) : p.tab === "document" ? (
        <DocumentView plan={plan} ctrl={p.ctrl} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">{p.solution}</div>
      )}
      {menuOpen && plan && <PlanMenu plan={plan} ctrl={p.ctrl} onClose={() => setMenuOpen(false)} onOpenDocument={() => p.onTab("document")} />}
      {!plan && p.ctrl.canUndo && (
        <div role="status" className="absolute bottom-12 left-1/2 flex -translate-x-1/2 items-center gap-3.5 rounded-[10px] border border-slate-700 bg-slate-900 py-2.5 pl-4 pr-3 text-[13px] text-white shadow-xl">
          Plan deleted
          <button type="button" onClick={p.ctrl.undoDelete} className="font-semibold text-[#A9C1F2] hover:underline">Undo</button>
        </div>
      )}
    </section>
  );
}

/* ---------- Toolbar ---------- */
function PlanToolbar(p: PlanWorkspaceProps & { menuOpen: boolean; setMenuOpen: (v: boolean) => void }) {
  const { plan } = p.ctrl;
  return (
    <div className="flex h-[52px] min-w-0 shrink-0 items-center gap-2.5 overflow-hidden border-b border-slate-200 px-4">
      <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={p.onBackToBoard}>← Back to board</Button>
      <span className="h-5 w-px shrink-0 bg-slate-200" />
      <span className="shrink-0 text-[15px] font-semibold text-slate-900">Plan</span>
      {plan && (
        <>
          <label htmlFor="ws-version" className="sr-only">Plan version</label>
          <select
            id="ws-version"
            value={plan.currentVersion}
            onChange={(e) => p.ctrl.viewVersion(Number(e.target.value))}
            className="h-[30px] max-w-[200px] shrink-0 rounded-[7px] border border-slate-200 bg-white px-2 text-xs focus:outline focus:outline-2 focus:outline-[#5E7DD5]"
          >
            {[...plan.versions].reverse().map((v) => (
              <option key={v.version} value={v.version}>v{v.version} · {v.createdAt}{v.label ? ` · ${v.label}` : ""}</option>
            ))}
          </select>
          <span className="min-w-0 flex-1 max-w-[240px] truncate rounded-md border border-slate-100 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-500" title={plan.filePath}>
            {plan.fileName}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2.5">
            <span className="hidden whitespace-nowrap text-xs text-green-800 xl:inline">Saved &amp; synced</span>
            <Segmented<PlanTab>
              size="sm"
              label="View"
              value={p.tab}
              onChange={p.onTab}
              options={[
                { value: "tasks", label: "Tasks" },
                { value: "document", label: "Document" },
                { value: "solution", label: "My solution" },
              ]}
            />
            <button
              type="button"
              aria-label="Plan options"
              aria-haspopup="menu"
              aria-expanded={p.menuOpen}
              onClick={() => p.setMenuOpen(!p.menuOpen)}
              className={cx(
                "flex h-[30px] w-[30px] items-center justify-center rounded-[7px] border text-sm text-slate-600 hover:bg-[#EEF3FC] hover:text-[#4F6CC4]",
                p.menuOpen ? "border-slate-300 bg-slate-100" : "border-slate-200 bg-white"
              )}
            >
              ⋯
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- Tasks view (screen 2) ---------- */
function TasksView({
  plan,
  ctrl,
  selectedStepId,
  onSelectStep,
  onStartTask,
  onViewSession,
}: {
  plan: Plan;
  ctrl: PlanController;
  selectedStepId: string | null;
  onSelectStep: (id: string) => void;
  onStartTask?: (step: PlanStep) => void;
  onViewSession?: (session: AISession, step: PlanStep) => void;
}) {
  const version = currentVersion(plan);
  const steps = allSteps(version.sections);
  const selected = steps.find((s) => s.id === selectedStepId) ?? steps.find((s) => getStepStatus(s) !== "done") ?? steps[0];
  const prog = progress(version.sections);
  const [outlineWidth, setOutlineWidth] = useState(320);

  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label="Plan outline" style={{ width: outlineWidth }} className="flex shrink-0 flex-col gap-3 overflow-y-auto border-r border-slate-200 bg-[#FCFCFD] px-3 py-3.5">
        <div className="flex items-center gap-2.5 px-1">
          <div className="h-1.5 flex-1 rounded bg-slate-100"><div className="h-1.5 rounded bg-[#5E7DD5]" style={{ width: `${prog.pct}%` }} /></div>
          <span className="text-xs text-slate-600">{prog.done} of {prog.total} done</span>
        </div>
        {version.sections.map((section, i) => (
          <div key={section.id} className="flex flex-col gap-0.5">
            <div className="px-1 py-1.5"><SectionLabel>{i + 1} · {section.title}</SectionLabel></div>
            {section.steps.map((step) => {
              const status = getStepStatus(step);
              const active = step.id === selected?.id;
              return (
                <button
                  key={step.id}
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => onSelectStep(step.id)}
                  className={cx(
                    "flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-[13px] transition-colors",
                    active ? "border-[#BFD0F2] bg-[#EEF3FC] font-semibold text-slate-900" : "border-transparent text-slate-700 hover:bg-[#EEF3FC] hover:text-[#4F6CC4]"
                  )}
                >
                  <StatusDot status={status} />
                  <span className="flex-1">{step.title}</span>
                  {status === "needs-fix" && <span className="text-[11px] font-medium text-slate-600">Needs fix</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={startDragResize("x", outlineWidth, 220, 480, false, setOutlineWidth)}
        className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#3B6FD4]/50"
        title="Drag to resize outline"
      />
      {selected ? (
        <StepDetail
          key={selected.id}
          step={selected}
          sectionTitle={version.sections.find((s) => s.steps.includes(selected))?.title ?? ""}
          ctrl={ctrl}
          onStartTask={onStartTask}
          onViewSession={onViewSession}
        />
      ) : (
        <div className="p-6 text-sm text-slate-600">This plan has no steps yet. Add them in the Document view.</div>
      )}
    </div>
  );
}

function StepDetail({
  step,
  sectionTitle,
  ctrl,
  onStartTask,
  onViewSession,
}: {
  step: PlanStep;
  sectionTitle: string;
  ctrl: PlanController;
  onStartTask?: (step: PlanStep) => void;
  onViewSession?: (session: AISession, step: PlanStep) => void;
}) {
  const status = getStepStatus(step);
  const [notes, setNotes] = useState(step.notes);
  const [preview, setPreview] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const lastAgent = step.sessions.find((s) => s.type === "Agent");

  useEffect(() => {
    setNotes(step.notes);
  }, [step.id, step.notes]);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3.5 overflow-y-auto px-6 py-[18px]">
      <div className="flex items-start gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-xs text-slate-500">Step {step.number} · {sectionTitle}</span>
          <h2 className="m-0 text-xl font-semibold text-slate-900">{step.title}</h2>
        </div>
        <span className="ml-auto"><StatusPill status={status} /></span>
      </div>

      {status === "needs-fix" && lastAgent && !lastAgent.boardChanged && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[13px] text-slate-700">
          AI ran this step in {lastAgent.durationSec}s, but the board did not change. It stays open until the check passes.
        </div>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <SectionLabel>What to do</SectionLabel>
          <p className="m-0 text-[13px] leading-relaxed text-slate-700">{step.whatToDo}</p>
        </div>
        <div className="flex flex-col gap-2">
          <SectionLabel>Done when · checked on your board</SectionLabel>
          {step.checks.length === 0 ? (
            <span className="text-[13px] text-slate-500">No automatic check for this step.</span>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
              {step.checks.map((c) => (
                <li key={c.id} className="flex gap-2 text-slate-700">
                  <span className={c.passed ? "font-bold text-green-600" : "font-bold text-red-700"} aria-label={c.passed ? "Passed" : "Not yet"}>{c.passed ? "✓" : "✗"}</span>
                  {c.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          disabled={agentBusy || ctrl.busy}
          onClick={async () => {
            setAgentBusy(true);
            try {
              if (onStartTask) {
                await onStartTask(step);
              } else {
                await ctrl.runAgent(step.id);
              }
            } finally {
              setAgentBusy(false);
            }
          }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M6 4l15 8-15 8V4z" />
          </svg>
          <span>{agentBusy ? "Running…" : status === "done" ? "Re-run task" : "Start task"}</span>
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <SectionLabel>My thinking</SectionLabel>
          <span className="text-[11px] text-slate-500">Markdown · saved into the plan file</span>
          <div className="ml-auto">
            <Segmented size="sm" label="Notes view" value={preview ? "preview" : "write"} onChange={(v) => setPreview(v === "preview")} options={[{ value: "write", label: "Write" }, { value: "preview", label: "Preview" }]} />
          </div>
        </div>
        {preview ? (
          <div className="min-h-[96px] rounded-lg border border-slate-200 px-3 py-2.5"><MarkdownPreview markdown={notes || "_Nothing yet_"} /></div>
        ) : (
          <>
            <label htmlFor={`notes-${step.id}`} className="sr-only">My thinking</label>
            <textarea
              id={`notes-${step.id}`}
              value={notes}
              onChange={(e) => {
                const next = e.target.value;
                setNotes(next);
                ctrl.setNotes(step.id, next);
              }}
              rows={4}
              placeholder="Why this design? What are you unsure about?"
              className="resize-y rounded-lg border border-slate-200 bg-[#FCFCFD] px-3 py-2.5 font-mono text-xs leading-relaxed text-slate-700 outline-none focus:border-[#5E7DD5] focus:ring-[3px] focus:ring-[#5E7DD5]/20"
            />
          </>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <SectionLabel>AI sessions on this step · {step.sessions.length}</SectionLabel>
        {step.sessions.length === 0 ? (
          <span className="text-[13px] text-slate-500">No AI help used on this step.</span>
        ) : (
          <div className="rounded-lg border border-slate-200">
            {step.sessions.map((s, i) => (
              <div key={s.id} className="flex h-[38px] items-center gap-2.5 border-b border-slate-100 px-3 text-xs text-slate-700 last:border-b-0">
                <span className="font-semibold">#{step.sessions.length - i} {s.type}</span>
                <span className="font-mono text-slate-500">{s.time} · {s.durationSec}s · {s.model}</span>
                {s.type === "Agent" && !s.boardChanged && <span className="text-slate-500">no board change</span>}
                <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onViewSession?.(s, step)}>View session</Button>
                <Button size="sm" disabled={ctrl.busy} onClick={() => (onStartTask ? onStartTask(step) : ctrl.runAgent(step.id))}>Re-run</Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Document view (screen 3) ---------- */
function DocumentView({ plan, ctrl }: { plan: Plan; ctrl: PlanController }) {
  const version = currentVersion(plan);
  const md = useMemo(() => planToMarkdown(plan, version), [plan, version]);
  const [draft, setDraft] = useState(md);
  const [diffOpen, setDiffOpen] = useState(false);
  const prev = plan.versions.filter((v) => v.version < version.version).pop();
  const prevMd = useMemo(() => (prev ? planToMarkdown(plan, prev) : ""), [plan, prev]);

  const latestDraftRef = useRef({ draft, md, setMarkdown: ctrl.setMarkdown });
  latestDraftRef.current = { draft, md, setMarkdown: ctrl.setMarkdown };

  useEffect(() => setDraft(md), [md]);
  useEffect(() => {
    const t = window.setTimeout(() => draft !== md && ctrl.setMarkdown(draft), 400);
    return () => window.clearTimeout(t);
  }, [draft, md, ctrl]);
  useEffect(() => {
    return () => {
      const cur = latestDraftRef.current;
      if (cur.draft !== cur.md) cur.setMarkdown(cur.draft);
    };
  }, []);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-slate-100 px-4">
        <span className="text-xs text-slate-500"><b className="text-slate-700">Markdown</b> · edit freely, changes are saved into this version</span>
        <div className="ml-auto flex gap-2">
          {prev && <Button size="sm" onClick={() => setDiffOpen(true)}>Compare with v{prev.version}</Button>}
          <Button size="sm" onClick={() => downloadText(plan.fileName, draft)}>Download .md</Button>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2">
        <div className="flex min-h-0 flex-col border-r border-slate-200 bg-[#FCFCFD]">
          <label htmlFor="plan-md" className="sr-only">Plan Markdown</label>
          <textarea
            id="plan-md"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => { if (draft !== md) ctrl.setMarkdown(draft); }}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none bg-transparent px-5 py-4 font-mono text-[12.5px] leading-[1.75] text-slate-700 outline-none"
          />
        </div>
        <div className="min-h-0 overflow-y-auto px-7 py-[18px]">
          <MarkdownPreview markdown={draft} />
        </div>
      </div>

      {diffOpen && prev && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/25 p-6">
          <div className="flex max-h-[82vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 px-4">
              <span className="text-sm font-semibold text-slate-900">
                Compare v{prev.version} → v{version.version}
              </span>
              <Button size="sm" onClick={() => setDiffOpen(false)}>Close</Button>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-slate-200">
              <div className="flex min-h-0 flex-col">
                <div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600">
                  v{prev.version} · {prev.label ?? prev.createdAt}
                </div>
                <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap p-4 font-mono text-xs leading-relaxed text-slate-600">{prevMd}</pre>
              </div>
              <div className="flex min-h-0 flex-col">
                <div className="border-b border-slate-100 bg-[#EEF3FC] px-4 py-2 text-xs font-semibold text-[#4F6CC4]">
                  v{version.version} · {version.label ?? version.createdAt} (current)
                </div>
                <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap p-4 font-mono text-xs leading-relaxed text-slate-800">{draft}</pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- ⋯ menu (screen 4) ---------- */
function PlanMenu({ plan, ctrl, onClose, onOpenDocument }: { plan: Plan; ctrl: PlanController; onClose: () => void; onOpenDocument: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(plan.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmVersion, setConfirmVersion] = useState<number | null>(null);
  const latest = Math.max(...plan.versions.map((v) => v.version));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const item = "flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left text-[13px] text-slate-900 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] focus:bg-[#EEF3FC] focus:outline-none";
  const run = (fn: () => void) => () => { fn(); onClose(); };

  return (
    <>
      <button type="button" aria-label="Close menu" className="absolute inset-0 top-[52px] z-30 cursor-default bg-slate-900/[0.04]" onClick={onClose} />
      <div ref={ref} role="menu" aria-label="Plan options" className="absolute right-4 top-14 z-40 flex w-80 flex-col rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
        <div className="px-3 pb-2 pt-2.5 text-xs text-slate-500">Plan v{plan.currentVersion} · {plan.name}</div>

        <button role="menuitem" type="button" className={item} onClick={run(() => void ctrl.regenerate())}>
          <span className="font-semibold">Regenerate plan</span>
          <span className="text-xs text-slate-500">Saves as v{latest + 1}. v{latest} stays in history.</span>
        </button>

        {renaming ? (
          <form className="flex gap-2 px-3 py-2" onSubmit={(e) => { e.preventDefault(); ctrl.rename(name); onClose(); }}>
            <label htmlFor="rename-plan" className="sr-only">Plan name</label>
            <input id="rename-plan" autoFocus value={name} onChange={(e) => setName(e.target.value)} className="h-8 flex-1 rounded-md border border-slate-200 px-2 text-[13px] focus:outline focus:outline-2 focus:outline-[#5E7DD5]" />
            <Button size="sm" variant="primary" type="submit">Save</Button>
          </form>
        ) : (
          <button role="menuitem" type="button" className={item} onClick={() => setRenaming(true)}><span className="font-medium">Rename plan</span></button>
        )}

        <div className="flex flex-col gap-1.5 px-3 py-2">
          <span className="text-[13px] font-medium text-slate-900">Version history</span>
          {[...plan.versions].reverse().map((v) => (
            <div key={v.version} className="flex min-h-6 items-center gap-2 text-xs text-slate-600">
              <span className="min-w-0 flex-1 truncate">
                <b className="text-slate-900">v{v.version}</b> {v.createdAt}{v.label ? ` · ${v.label}` : ""}
              </span>
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {confirmVersion === v.version ? (
                  <>
                    <button
                      type="button"
                      className="rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                      onClick={() => setConfirmVersion(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                      onClick={() => {
                        const isLast = plan.versions.length <= 1;
                        setConfirmVersion(null);
                        ctrl.deleteVersion(v.version);
                        if (isLast) onClose();
                      }}
                    >
                      Delete
                    </button>
                  </>
                ) : (
                  <>
                    {v.version === latest ? (
                      <span className="text-slate-500">current</span>
                    ) : (
                      <button type="button" className="font-medium text-[#4F6CC4] hover:underline" onClick={run(() => ctrl.restoreVersion(v.version))}>Restore</button>
                    )}
                    <button
                      type="button"
                      aria-label={`Delete v${v.version}`}
                      title={plan.versions.length <= 1 ? `Delete v${v.version} (deletes plan)` : `Delete v${v.version}`}
                      onClick={() => setConfirmVersion(v.version)}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 transition-colors hover:bg-red-50 hover:text-red-700 cursor-pointer"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
                      </svg>
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>

        <button role="menuitem" type="button" className={item} onClick={run(() => downloadText(plan.fileName, planToMarkdown(plan, currentVersion(plan))))}>
          <span className="font-medium">Download as Markdown (.md)</span>
        </button>
        <button role="menuitem" type="button" className={item} onClick={run(onOpenDocument)}>
          <span className="font-medium">Open as document</span>
        </button>

        <div className="mx-1.5 my-1 h-px bg-slate-100" />

        <button role="menuitem" type="button" className={item} onClick={run(ctrl.resetProgress)}>
          <span className="font-medium">Reset progress</span>
          <span className="text-xs text-slate-500">Keeps the steps and your notes, clears the ticks.</span>
        </button>
        {confirmDelete ? (
          <div className="flex items-center gap-2 px-3 py-2">
            <span className="flex-1 text-xs text-red-800">Delete all {plan.versions.length} versions?</span>
            <Button size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button size="sm" variant="danger" onClick={run(ctrl.deletePlan)}>Delete</Button>
          </div>
        ) : (
          <button role="menuitem" type="button" className={cx(item, "text-red-700 hover:bg-red-50 hover:text-red-700 focus:bg-red-50")} onClick={() => setConfirmDelete(true)}>
            <span className="font-semibold">Delete plan</span>
            <span className="text-xs text-red-800">Removes all versions. You can undo for 10 seconds.</span>
          </button>
        )}
      </div>
    </>
  );
}

/* ---------- Empty state (screen 5) ---------- */
function EmptyState({ ctrl, meta, onWriteMyself }: { ctrl: PlanController; meta: Pick<Plan, "id" | "name" | "fileName" | "filePath">; onWriteMyself: () => void }) {
  const steps = [
    ["AI drafts the steps.", "Architecture → Schema → Sequence → API."],
    ["You build each step", "on the board and write your thinking."],
    ["Each step is checked", "against your board before it turns green."],
  ];
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-[520px] flex-col items-center gap-5 text-center">
        <div className="flex flex-col gap-2">
          <h2 className="m-0 text-[22px] font-semibold text-slate-900">Plan your design step by step</h2>
          <p className="m-0 text-sm leading-relaxed text-slate-600">
            A plan breaks this problem into small steps across all four views. You build every step yourself. The plan just keeps you on track.
          </p>
        </div>
        <ol className="m-0 flex w-full list-none flex-col gap-3 rounded-xl border border-slate-200 p-4 text-left text-[13px] leading-normal text-slate-700">
          {steps.map(([b, rest], i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full border border-[#BFD0F2] bg-[#EEF3FC] text-xs font-bold text-[#4F6CC4]">{i + 1}</span>
              <span><b>{b}</b> {rest}</span>
            </li>
          ))}
        </ol>
        <div className="flex gap-2.5">
          <Button variant="primary" size="lg" disabled={ctrl.busy} onClick={() => ctrl.createPlan(meta)}>
            {ctrl.busy ? "Creating…" : "Create my plan"}
          </Button>
          <Button size="lg" onClick={onWriteMyself}>Write it myself</Button>
        </div>
        <span className="text-xs text-slate-500">One plan per problem. Changes are saved as versions, never as extra files.</span>
      </div>
    </div>
  );
}

// ===== SystemDesignStudio =====
const tabLabels: Record<DesignView, string> = {
  hld: "High Level Design",
  schema: "Database Schema",
  sequence: "Sequence Diagram",
  api: "REST API",
};

export interface SystemDesignStudioProps {
  /** Your existing panels. The studio only lays them out. */
  activityBar?: ReactNode; // Compact vertical switcher (Problem / Explorer / Search / Source Control)
  sidePanel?: ReactNode; // Active left sidebar (Problem / Explorer / Search / Git)
  problemPanel?: ReactNode; // Fallback Problem / Hints / Solution when sidePanel is not used
  componentPalette?: ReactNode; // "Search 200+ components"
  showPalette?: boolean;
  fileTabsSlot?: ReactNode; // Open file tabs bar + Raw/Preview/Design switcher
  activeFileViewer?: ReactNode; // Renders active opened file from Explorer (Markdown preview or raw editor)
  renderCanvas?: (tab: DesignView) => ReactNode; // HLD board, DBML editor, Mermaid, REST editor
  solutionEditor?: ReactNode; // "User Solution — Approach, Assumptions, Trade-offs"
  initialPlan?: Plan | null;
  api?: StudioApi;
  status?: StatusBarInfo;
  score?: number;
  onScoreClick?: () => void;
  problem?: { id: string; name: string };
  onExit?: () => void;
  onTabChange?: (tab: DesignView) => void;
  onPlanChange?: (plan: Plan | null) => void;
  onPlanPromptChange?: (prompt: string | null) => void;
  customPrompt?: string;
  onCustomPromptChange?: (prompt: string) => void;
  onMentorSend?: (
    text: string,
    mode: MentorMode,
    model: string,
    byok: boolean,
    onToken: (accumulated: string) => void
  ) => Promise<string>;
  onNewChat?: (mode: MentorMode) => void;
  historyItems?: MentorHistoryItem[];
  onLoadHistory?: (mode: MentorMode) => void;
  onSelectHistory?: (sessionId: string, mode: MentorMode) => Promise<ChatMessage[]>;
  onViewSession?: (session: AISession, step: PlanStep) => void;
  getLastAgentSessionId?: () => string | null;
  models?: string[];
  model?: string;
  onModelChange?: (model: string) => void;
  byokOn?: boolean;
  onByokToggle?: () => void;
  tagFiles?: string[];
  fileMenuSlot?: ReactNode;
  importMenuSlot?: ReactNode;
  exportMenuSlot?: ReactNode;
  headerBadgesSlot?: ReactNode;
  repoBadge?: ReactNode;
  headerExtraRightSlot?: ReactNode;
  showExit?: boolean;
  showFileMenu?: boolean;
  showScore?: boolean;
  showCommit?: boolean;
  commitLabel?: string;
  showRun?: boolean;
  showSubmit?: boolean;
  showLayoutControls?: boolean;
  showMentorPanel?: boolean;
  showBottomPanel?: boolean;
  aiCreditsSlot?: ReactNode;
  renderMentorMarkdown?: (markdown: string) => ReactNode;
  onFileMenu?: () => void;
  onExport?: () => void;
  onCommit?: () => void;
  committing?: boolean;
  onRun?: () => void;
  running?: boolean;
  onSubmit?: () => void;
  submitting?: boolean;
  onStatusNotice?: (message: string, kind?: "info" | "error") => void;
  className?: string;
}

export default function SystemDesignStudio({
  activityBar,
  sidePanel,
  problemPanel,
  componentPalette,
  showPalette = true,
  fileTabsSlot,
  activeFileViewer,
  renderCanvas,
  solutionEditor = <div className="p-4 text-[13px] text-slate-500">Your approach, assumptions and trade-offs editor goes here.</div>,
  initialPlan = null,
  api = emptyStudioApi,
  status = emptyStatus,
  score = 0,
  onScoreClick,
  problem = { id: "url-shortener", name: "URL shortener system design" },
  onExit = () => history.back(),
  onTabChange,
  onPlanChange,
  onPlanPromptChange,
  customPrompt,
  onCustomPromptChange,
  onMentorSend,
  onNewChat,
  historyItems,
  onLoadHistory,
  onSelectHistory,
  onViewSession,
  getLastAgentSessionId,
  models: propModels,
  model: propModel,
  onModelChange: propOnModelChange,
  byokOn: propByokOn,
  onByokToggle,
  tagFiles,
  fileMenuSlot,
  importMenuSlot,
  exportMenuSlot,
  headerBadgesSlot,
  repoBadge,
  headerExtraRightSlot,
  showExit = true,
  showFileMenu = true,
  showScore = true,
  showCommit = true,
  commitLabel,
  showRun = true,
  showSubmit = true,
  showLayoutControls = true,
  showMentorPanel = true,
  showBottomPanel = true,
  aiCreditsSlot,
  renderMentorMarkdown,
  onFileMenu,
  onExport,
  onCommit,
  committing,
  onRun,
  running,
  onSubmit,
  submitting,
  onStatusNotice,
  className,
}: SystemDesignStudioProps) {
  // navigation
  const [tab, setTab] = useState<DesignView>("hld");
  const [view, setView] = useState<StudioView>("board");
  const [planTab, setPlanTab] = useState<PlanTab>("tasks");
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [layout] = useState<LayoutMode>("three");
  const [panelCollapsed, setPanelCollapsed] = useState(true);
  const [bottomTab, setBottomTab] = useState<"plan" | "solution">("plan");
  const [leftWidth, setLeftWidth] = useState(276);
  const [paletteWidth, setPaletteWidth] = useState(264);
  const [bottomHeight, setBottomHeight] = useState(286);
  const [mentorWidth, setMentorWidth] = useState(372);

  // mentor (hidden by default; per-mode conversation state so mode tab and content always match)
  const [mentorOpen, setMentorOpen] = useState(false);
  const [mentorOpenSeq, setMentorOpenSeq] = useState(0);
  const [resizingMentor, setResizingMentor] = useState(false);
  const [mode, setMode] = useState<MentorMode>("plan");
  const [messagesByMode, setMessagesByMode] = useState<Record<MentorMode, ChatMessage[]>>({
    ask: [],
    plan: [],
    agent: [],
    fix: [],
  });
  const [chatBusy, setChatBusy] = useState(false);

  const openAgentWithPlanSummary = useCallback((generated: Plan) => {
    const latest = currentVersion(generated);
    const lines = latest.sections
      .map(
        (sec, idx) =>
          `**${idx + 1}. ${sec.title}** (${sec.steps.length} step${sec.steps.length === 1 ? "" : "s"})\n` +
          sec.steps.map((st) => `- ${st.number} ${st.title}`).join("\n")
      )
      .join("\n\n");
    setMentorOpenSeq((s) => s + 1);
    setMentorOpen(true);
    setMode("agent");
    setMessagesByMode((prev) => ({
      ...prev,
      agent: [
        ...prev.agent,
        {
          id: crypto.randomUUID(),
          role: "mentor",
          text: `Generated **Plan v${generated.currentVersion}** for **${generated.name}**:\n\n${lines}\n\nClick **Start task** on any step to run it here in Agent mode.`,
          planCard: true,
        },
      ],
    }));
  }, []);

  const ctrl = usePlan(initialPlan, api, onPlanChange, onStatusNotice, openAgentWithPlanSummary);
  const fallbackModels = ["DeepSeek Flash", "Claude Sonnet", "GPT-4.1 mini", "Gemini Flash"];
  const models = propModels && propModels.length > 0 ? propModels : fallbackModels;
  const [internalModel, setInternalModel] = useState(models[0]);
  const model = propModel ?? internalModel;
  const setModel = propOnModelChange ?? setInternalModel;
  const [internalByok, setInternalByok] = useState(false);
  const byok = propByokOn ?? internalByok;

  const openPlan = useCallback((stepId?: string) => {
    if (stepId) setSelectedStepId(stepId);
    setPlanTab("tasks");
    setView("plan");
  }, []);

  const planMeta = useMemo(
    () => ({
      id: problem.id,
      name: problem.name,
      fileName: `plan_${problem.id}.md`,
      filePath: `.yuvro-developer/plan/plan.md`,
    }),
    [problem.id, problem.name]
  );

  const handleStartTask = async (step: PlanStep) => {
    setMentorOpenSeq((s) => s + 1);
    setMentorOpen(true);
    setMode("agent");

    const promptText = `Start task ${step.number}: ${step.title}\n${step.whatToDo}`;
    const userMsgId = crypto.randomUUID();
    const replyId = crypto.randomUUID();

    setMessagesByMode((prev) => ({
      ...prev,
      agent: [
        ...prev.agent,
        { id: userMsgId, role: "user", text: promptText },
        { id: replyId, role: "mentor", text: "" },
      ],
    }));

    if (onMentorSend) {
      setChatBusy(true);
      const started = Date.now();
      try {
        const finalText = await onMentorSend(promptText, "agent", model, byok, (accumulated) => {
          setMessagesByMode((prev) => ({
            ...prev,
            agent: prev.agent.map((m) => (m.id === replyId ? { ...m, text: accumulated } : m)),
          }));
        });
        setMessagesByMode((prev) => ({
          ...prev,
          agent: prev.agent.map((m) => (m.id === replyId ? { ...m, text: finalText || m.text || "Done." } : m)),
        }));
        const sessionId = getLastAgentSessionId?.() || `local-${crypto.randomUUID()}`;
        await ctrl.recordStepSession(step.id, {
          id: sessionId,
          type: "Agent",
          time: nowTime(),
          durationSec: Math.max(1, Math.round((Date.now() - started) / 1000)),
          model,
          boardChanged: true,
        });
      } catch (err: any) {
        setMessagesByMode((prev) => ({
          ...prev,
          agent: prev.agent.map((m) =>
            m.id === replyId ? { ...m, text: `Error: ${err?.message || "Agent failed to run step."}` } : m
          ),
        }));
      } finally {
        setChatBusy(false);
      }
      return;
    }

    await ctrl.runAgent(step.id);
  };

  const handleViewSession = async (session: AISession, step: PlanStep) => {
    setMentorOpenSeq((s) => s + 1);
    setMentorOpen(true);
    setMode("agent");
    if (onSelectHistory && !session.id.startsWith("local-") && session.id.length > 8) {
      try {
        const loaded = await onSelectHistory(session.id, "agent");
        setMessagesByMode((prev) => ({
          ...prev,
          agent: loaded.length
            ? loaded
            : [
                {
                  id: crypto.randomUUID(),
                  role: "mentor",
                  text: `Loaded session for **Step ${step.number}: ${step.title}** (${session.type} · ${session.time} · ${session.durationSec}s · ${session.model}).`,
                },
              ],
        }));
        return;
      } catch {
        // Fallback to external modal viewer if session fetch fails
      }
    }
    onViewSession?.(session, step);
  };

  const onSend = async (text: string) => {
    const activeMode = mode;
    const userMsgId = crypto.randomUUID();
    setMessagesByMode((prev) => ({
      ...prev,
      [activeMode]: [...prev[activeMode], { id: userMsgId, role: "user", text }],
    }));

    if (activeMode === "plan") {
      const replyId = crypto.randomUUID();
      setMessagesByMode((prev) => ({
        ...prev,
        plan: [...prev.plan, { id: replyId, role: "mentor", text: "" }],
      }));
      setChatBusy(true);
      try {
        onPlanPromptChange?.(text);
        const ok = ctrl.plan ? await ctrl.regenerate() : await ctrl.createPlan(planMeta);
        onPlanPromptChange?.(null);
        setMessagesByMode((prev) => ({
          ...prev,
          plan: prev.plan.map((m) =>
            m.id === replyId
              ? {
                  ...m,
                  text: ok
                    ? "Done. Each step is checked against your board, so it only turns green when it's really there."
                    : "Could not update the plan. Check your connection or sign in and try again.",
                  planCard: ok,
                }
              : m
          ),
        }));
      } finally {
        setChatBusy(false);
      }
      return;
    }

    const replyId = crypto.randomUUID();
    setMessagesByMode((prev) => ({
      ...prev,
      [activeMode]: [...prev[activeMode], { id: replyId, role: "mentor", text: "" }],
    }));
    setChatBusy(true);
    try {
      if (onMentorSend) {
        const finalText = await onMentorSend(text, activeMode, model, byok, (accumulated) => {
          setMessagesByMode((prev) => ({
            ...prev,
            [activeMode]: prev[activeMode].map((m) => (m.id === replyId ? { ...m, text: accumulated } : m)),
          }));
        });
        setMessagesByMode((prev) => ({
          ...prev,
          [activeMode]: prev[activeMode].map((m) => (m.id === replyId ? { ...m, text: finalText || m.text || "Done." } : m)),
        }));
      } else {
        setMessagesByMode((prev) => ({
          ...prev,
          [activeMode]: prev[activeMode].map((m) => (m.id === replyId ? { ...m, text: "Mentor endpoint not connected." } : m)),
        }));
      }
    } catch (err: any) {
      setMessagesByMode((prev) => ({
        ...prev,
        [activeMode]: prev[activeMode].map((m) =>
          m.id === replyId ? { ...m, text: `Error: ${err?.message || "Mentor request failed."}` } : m
        ),
      }));
    } finally {
      setChatBusy(false);
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => { });
    } else {
      document.exitFullscreen?.().catch(() => { });
    }
  };

  const showSidePanels = layout === "three" && view === "board";
  const showMentor = showMentorPanel && mentorOpen;
  const resolvedLeftPanel = sidePanel !== undefined ? sidePanel : problemPanel;

  return (
    <div className={cx("studio-theme flex w-full min-w-0 flex-col overflow-hidden bg-slate-50 font-sans text-slate-900", className || "h-screen")}>
      <StudioHeader
        activeTab={tab}
        onTabChange={(t) => {
          setTab(t);
          setView("board"); // tabs always return to the board
          onTabChange?.(t);
        }}
        score={score}
        onScoreClick={onScoreClick}
        branch={status.branch}
        layout={layout}
        onLayoutChange={() => {}}
        onExit={onExit}
        showExit={showExit}
        onFileMenu={onFileMenu ?? (() => { })}
        fileMenuSlot={fileMenuSlot}
        showFileMenu={showFileMenu}
        importMenuSlot={importMenuSlot}
        headerBadgesSlot={headerBadgesSlot}
        showScore={showScore}
        onExport={onExport ?? (() => { })}
        exportMenuSlot={exportMenuSlot}
        repoBadge={repoBadge}
        onCommit={onCommit ?? (() => { })}
        committing={committing}
        showCommit={showCommit}
        commitLabel={commitLabel}
        onRun={onRun ?? (() => { })}
        running={running}
        showRun={showRun}
        onSubmit={onSubmit ?? (() => { })}
        submitting={submitting}
        showSubmit={showSubmit}
        headerExtraRightSlot={headerExtraRightSlot}
        showLayoutControls={showLayoutControls}
        onFullscreen={toggleFullscreen}
      />

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-w-0 flex-1 overflow-hidden">
          {view === "board" ? (
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <div className="flex min-h-0 flex-1 overflow-hidden">
                {activityBar}
                {showSidePanels && resolvedLeftPanel && (
                  <>
                    <aside style={{ width: leftWidth }} className="flex shrink-0 flex-col overflow-hidden border-r border-slate-200 bg-white">
                      {resolvedLeftPanel}
                    </aside>
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      onPointerDown={startDragResize("x", leftWidth, 180, 480, false, setLeftWidth)}
                      className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#3B6FD4]/50"
                      title="Drag to resize sidebar"
                    />
                  </>
                )}
                {showSidePanels && showPalette && !activeFileViewer && componentPalette && tab === "hld" && (
                  <>
                    <aside style={{ width: paletteWidth }} className="shrink-0 overflow-y-auto border-r border-slate-200 bg-white">
                      {componentPalette}
                    </aside>
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      onPointerDown={startDragResize("x", paletteWidth, 160, 400, false, setPaletteWidth)}
                      className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#3B6FD4]/50"
                      title="Drag to resize component palette"
                    />
                  </>
                )}
                <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
                  {fileTabsSlot}
                  <div className="relative min-h-0 flex-1 overflow-hidden">
                    {activeFileViewer
                      ? activeFileViewer
                      : renderCanvas
                        ? renderCanvas(tab)
                        : <div className="flex h-full items-center justify-center text-sm text-slate-400">{tabLabels[tab]} canvas</div>}
                  </div>
                </div>
              </div>
              {showBottomPanel && (
                <PlanPanel
                  ctrl={ctrl}
                  activeSectionView={tab}
                  collapsed={panelCollapsed}
                  onToggleCollapsed={() => setPanelCollapsed((c) => !c)}
                  bottomTab={bottomTab}
                  onBottomTab={setBottomTab}
                  onOpenPlan={openPlan}
                  onOpenDocument={() => {
                    setPlanTab("document");
                    setView("plan");
                  }}
                  onStartTask={handleStartTask}
                  onViewSession={handleViewSession}
                  solution={solutionEditor}
                  height={bottomHeight}
                  onResizeHeight={setBottomHeight}
                />
              )}
            </div>
          ) : (
            <PlanWorkspace
              ctrl={ctrl}
              tab={planTab}
              onTab={setPlanTab}
              selectedStepId={selectedStepId}
              onSelectStep={setSelectedStepId}
              onBackToBoard={() => setView("board")}
              onStartTask={handleStartTask}
              onViewSession={handleViewSession}
              newPlanMeta={planMeta}
              solution={solutionEditor}
            />
          )}

          {showMentorPanel && !mentorOpen && (
            <button
              type="button"
              onClick={() => {
                setMentorOpenSeq((s) => s + 1);
                setMentorOpen(true);
              }}
              aria-label="Open AI Mentor"
              className="absolute right-0 top-[20%] z-30 -translate-y-1/2 flex flex-col items-center gap-1.5 rounded-l-xl border border-r-0 border-[#4F6CC4] bg-[#5E7DD5] px-2 py-3 text-white shadow-sm transition-colors hover:bg-[#4F6CC4] cursor-pointer"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="text-white" aria-hidden="true">
                <rect x="4" y="6" width="16" height="12" rx="3" />
                <path d="M9 11h.01M15 11h.01M9 15h6M12 6V3" strokeLinecap="round" />
              </svg>
              <span className="text-[12px] font-medium tracking-wide [writing-mode:vertical-rl]">
                AI Mentor
              </span>
            </button>
          )}
        </div>

        {showMentorPanel && (
          <div
            aria-hidden={!showMentor}
            style={{ width: showMentor ? mentorWidth + 4 : 0 }}
            className={cx(
              "flex h-full shrink-0 overflow-hidden",
              resizingMentor
                ? "transition-none"
                : "transition-[width,visibility] duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
              showMentor ? "visible" : "invisible pointer-events-none"
            )}
          >
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={startDragResize("x", mentorWidth, 280, 560, true, setMentorWidth, setResizingMentor)}
              className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#3B6FD4]/50"
              title="Drag to resize AI Mentor"
            />
            <div
              style={{ width: mentorWidth }}
              className={cx(
                "flex h-full shrink-0",
                resizingMentor
                  ? "transition-none"
                  : "transition-transform duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                showMentor ? "translate-x-0" : "translate-x-full"
              )}
            >
              <AIMentor
                activeTabLabel={tabLabels[tab]}
                mode={mode}
                onModeChange={setMode}
                messages={messagesByMode[mode]}
                onSend={onSend}
                onNewChat={() => {
                  setMessagesByMode((prev) => ({ ...prev, [mode]: [] }));
                  onNewChat?.(mode);
                }}
                onHistory={() => onLoadHistory?.(mode)}
                historyItems={historyItems}
                onSelectHistory={async (sessionId) => {
                  if (!onSelectHistory) return;
                  const loaded = await onSelectHistory(sessionId, mode);
                  setMessagesByMode((prev) => ({ ...prev, [mode]: loaded }));
                }}
                onClose={() => setMentorOpen(false)}
                plan={ctrl.plan}
                onOpenPlan={() => openPlan()}
                models={models}
                model={model}
                onModelChange={setModel}
                byokOn={byok}
                onByokToggle={onByokToggle ?? (() => setInternalByok((b) => !b))}
                tagFiles={tagFiles}
                busy={ctrl.busy || chatBusy}
                width={mentorWidth}
                isOpen={showMentor}
                beamKey={mentorOpenSeq}
                customPrompt={customPrompt}
                onCustomPromptChange={onCustomPromptChange}
                renderMarkdown={renderMentorMarkdown}
              />
            </div>
          </div>
        )}
      </div>

      <footer className="flex h-7 shrink-0 items-center gap-4 overflow-hidden border-t border-slate-200 bg-white px-3.5 font-mono text-[11px] text-slate-500">
        <span className="truncate text-[#3B6FD4]">{status.activeFile || (ctrl.plan ? ctrl.plan.filePath : "No plan file")}</span>
        <span className="whitespace-nowrap">{status.activeTabLabel}</span>
        <span className="whitespace-nowrap">{status.components} components · {status.connections} connection{status.connections === 1 ? "" : "s"}</span>
        <span className="whitespace-nowrap">{status.apiEndpoints} API endpoints</span>
        <div className="ml-auto whitespace-nowrap">
          {aiCreditsSlot ?? (
            <span>AI Credits <b className="text-[#3B6FD4]">{status.aiCredits.toLocaleString("en-IN")}</b></span>
          )}
        </div>
      </footer>
    </div>
  );
}

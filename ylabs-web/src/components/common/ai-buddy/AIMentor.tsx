import { toast } from "sonner";
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Check,
  Copy,
  Download,
  Lightbulb,
  Zap,
  Bug,
  MessageSquare,
  ArrowLeft,
  Mic,
  X,
  Clock,
  FileCode2,
  Play,
  Layers,
  Eye,
  Loader2,
  ChevronDown,
  Sparkles,
  History,
  RotateCcw,
  Square,
  AtSign,
  Pencil,
  SlidersHorizontal,
  Key,
  Lock,
} from "lucide-react";
import useAIChat, { type AIGatewayAfterResponsePayload } from "@/components/common/ai-buddy/useAIChat";
import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import { WalletBalanceBadge } from "@/components/credits/WalletBalanceBadge";
import { BYOKModal } from "@/components/common/ai-buddy/BYOKModal";
import { userKeysService, UserAIKeyItem, BYOK_KEYS_UPDATED_EVENT } from "@/services/userKeysService";
import {
  applyDiffOrCode,
  parseMultiFileAgentResponse,
  parseConsolidatedFileDiffs,
  normalizeFilePath,
  isDiffContent,
  type ParsedFileChange,
} from "@/lib/diffApplier";
import { AgentReviewModal } from "@/components/common/ai-buddy/AgentReviewModal";

export type MentorMode = "ask" | "plan" | "agent" | "bugfix";

export const MENTOR_MODES: { id: MentorMode; label: string; icon: React.ReactNode; desc: string }[] = [
  { id: "ask", label: "Ask", icon: <MessageSquare size={11} />, desc: "General code assistance and diff patching" },
  { id: "plan", label: "Plan", icon: <Lightbulb size={11} />, desc: "Tasks & subtasks saved to .yuvro-developer/plan/" },
  { id: "agent", label: "Agent", icon: <Zap size={11} />, desc: "Auto-write code with multi-file review" },
  { id: "bugfix", label: "Fix", icon: <Bug size={11} />, desc: "Diagnose & fix errors from console output" },
];

export interface PlanSubtask {
  id: string;
  number: string;
  text: string;
  done: boolean;
  status: "idle" | "running" | "completed" | "error";
  error?: string;
  sessionId?: string;
  startedAt?: number;
  durationMs?: number;
}

export interface PlanTask {
  id: string;
  number: string;
  title: string;
  done: boolean;
  status: "idle" | "running" | "completed" | "error";
  error?: string;
  sessionId?: string;
  subtasks: PlanSubtask[];
  startedAt?: number;
  durationMs?: number;
}

export function slugifyTask(text: string): string {
  return text
    .slice(0, 60)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function generatePlanSlug(text: string): string {
  if (!text) return "system_design";
  const cleaned = text
    .toLowerCase()
    .replace(/^(generate|create|build|make|design|write|draft)\s+(a\s+)?(plan\s+(for\s+)?)?/i, "")
    .replace(/^(system\s+design\s+(for\s+)?)?/i, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return cleaned || "system_design";
}

export function parsePlanStructure(content: string): PlanTask[] {
  const tasks: PlanTask[] = [];
  let currentTask: PlanTask | null = null;
  const lines = content.split("\n");

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (
      !trimmed ||
      trimmed.startsWith("---") ||
      trimmed.startsWith("# Implementation") ||
      trimmed.startsWith("# Plan") ||
      trimmed.startsWith("## Tasks & Subtasks") ||
      trimmed.startsWith("*Created:") ||
      trimmed.startsWith("*Mode:") ||
      trimmed.startsWith("*Tip:")
    ) {
      continue;
    }

    const indentLength = rawLine.length - rawLine.trimStart().length;
    const isIndented = indentLength >= 2;

    const isExplicitSubtaskNum = /^(?:[-*]\s*(?:\[[ xX]\]\s*)?)?(\d+\.\d+|\w\.)\s+(.+)/.exec(trimmed);
    const isExplicitSubtaskWord = /^(?:[-*]\s*(?:\[[ xX]\]\s*)?)?Subtask\s*(\d+(?:\.\d+)?|\w)[:.]?\s*(.+)/i.exec(trimmed);

    const taskHeader = /^#+\s+(?:Task\s*(\d+)[:.]?\s*)?(.+)/i.exec(trimmed);
    const taskExplicitCheckbox = !isIndented && /^[-*]\s*\[([ xX])\]\s*(?:Task\s*(\d+)[:.]?\s*|(\d+)[\.:]\s*)?(.+)/i.exec(trimmed);
    const taskNumLine = !isIndented && /^Task\s*(\d+)[:.]?\s*(.+)/i.exec(trimmed);
    const rootNumbered = !isIndented && /^(\d+)[\.:]\s+(.+)/.exec(trimmed);

    if (isIndented && currentTask) {
      const subCheckbox = /^[-*]\s*\[([ xX])\]\s*(?:(\d+(?:\.\d+)?|\w\.)\s*)?(.+)/.exec(trimmed);
      const subBullet = /^[-*]\s*(?:(\d+(?:\.\d+)?|\w\.)\s*)?(.+)/.exec(trimmed);
      const subNumbered = /^(\d+(?:\.\d+)?|\w\.)[\.:]?\s*(.+)/.exec(trimmed);

      if (subCheckbox) {
        const done = subCheckbox[1].toLowerCase() === "x";
        const num = subCheckbox[2] || `${currentTask.number}.${currentTask.subtasks.length + 1}`;
        const text = subCheckbox[3].trim();
        currentTask.subtasks.push({
          id: slugifyTask(`${currentTask.id}-${num}-${text}`),
          number: num,
          text,
          done,
          status: done ? "completed" : "idle",
        });
      } else if (subBullet) {
        const num = subBullet[1] || `${currentTask.number}.${currentTask.subtasks.length + 1}`;
        const text = subBullet[2].trim();
        currentTask.subtasks.push({
          id: slugifyTask(`${currentTask.id}-${num}-${text}`),
          number: num,
          text,
          done: false,
          status: "idle",
        });
      } else if (subNumbered) {
        const num = subNumbered[1];
        const text = subNumbered[2].trim();
        currentTask.subtasks.push({
          id: slugifyTask(`${currentTask.id}-${num}-${text}`),
          number: num,
          text,
          done: false,
          status: "idle",
        });
      }
    } else if (isExplicitSubtaskNum && currentTask) {
      const num = isExplicitSubtaskNum[1];
      const text = isExplicitSubtaskNum[2].trim();
      const isDone = /\[[xX]\]/.test(trimmed);
      currentTask.subtasks.push({
        id: slugifyTask(`${currentTask.id}-${num}-${text}`),
        number: num,
        text,
        done: isDone,
        status: isDone ? "completed" : "idle",
      });
    } else if (isExplicitSubtaskWord && currentTask) {
      const num = isExplicitSubtaskWord[1];
      const text = isExplicitSubtaskWord[2].trim();
      const isDone = /\[[xX]\]/.test(trimmed);
      currentTask.subtasks.push({
        id: slugifyTask(`${currentTask.id}-${num}-${text}`),
        number: num,
        text,
        done: isDone,
        status: isDone ? "completed" : "idle",
      });
    } else if (taskHeader) {
      const num = taskHeader[1] || `${tasks.length + 1}`;
      const title = taskHeader[2].replace(/^Task\s*\d+[:.]?\s*/i, "").trim();
      currentTask = {
        id: slugifyTask(`task-${num}-${title}`),
        number: num,
        title,
        done: false,
        status: "idle",
        subtasks: [],
      };
      tasks.push(currentTask);
    } else if (taskExplicitCheckbox) {
      const done = taskExplicitCheckbox[1].toLowerCase() === "x";
      const num = taskExplicitCheckbox[2] || taskExplicitCheckbox[3] || `${tasks.length + 1}`;
      const title = taskExplicitCheckbox[4].trim();
      currentTask = {
        id: slugifyTask(`task-${num}-${title}`),
        number: num,
        title,
        done,
        status: done ? "completed" : "idle",
        subtasks: [],
      };
      tasks.push(currentTask);
    } else if (taskNumLine) {
      const num = taskNumLine[1];
      const title = taskNumLine[2].trim();
      currentTask = {
        id: slugifyTask(`task-${num}-${title}`),
        number: num,
        title,
        done: false,
        status: "idle",
        subtasks: [],
      };
      tasks.push(currentTask);
    } else if (rootNumbered) {
      const num = rootNumbered[1];
      const title = rootNumbered[2].replace(/^Task\s*\d+[:.]?\s*/i, "").trim();
      currentTask = {
        id: slugifyTask(`task-${num}-${title}`),
        number: num,
        title,
        done: false,
        status: "idle",
        subtasks: [],
      };
      tasks.push(currentTask);
    }
  }

  // Fallback: If no tasks were parsed by header or structure, parse line-by-line
  if (tasks.length === 0) {
    let fallbackIdx = 1;
    for (const line of lines) {
      const t = line.trim();
      const done = /^-\s*\[x\]\s+(.+)/i.exec(t);
      const undone = /^-\s*\[\s*\]\s+(.+)/i.exec(t);
      const numbered = /^(\d+)[.)]\s+(.+)/.exec(t);
      if (done) {
        const text = done[1].trim();
        tasks.push({
          id: slugifyTask(`task-${fallbackIdx}-${text}`),
          number: `${fallbackIdx++}`,
          title: text,
          done: true,
          status: "completed",
          subtasks: [],
        });
      } else if (undone) {
        const text = undone[1].trim();
        tasks.push({
          id: slugifyTask(`task-${fallbackIdx}-${text}`),
          number: `${fallbackIdx++}`,
          title: text,
          done: false,
          status: "idle",
          subtasks: [],
        });
      } else if (numbered) {
        const text = numbered[2].trim();
        tasks.push({
          id: slugifyTask(`task-${numbered[1]}-${text}`),
          number: numbered[1] || `${fallbackIdx++}`,
          title: text,
          done: false,
          status: "idle",
          subtasks: [],
        });
      }
    }
  }

  return tasks;
}

export function buildPlanMarkdown(title: string, tasks: PlanTask[]): string {
  const lines: string[] = [
    `# Implementation Plan: ${title}`,
    ``,
    `*Created: ${new Date().toLocaleString()}*`,
    `*Mode: Yuvro AI Mentor Plan*`,
    ``,
    `## Tasks & Subtasks`,
    ``,
  ];

  for (const task of tasks) {
    const isDone = task.done || (task.subtasks.length > 0 && task.subtasks.every((s) => s.done));
    lines.push(`- [${isDone ? "x" : " "}] Task ${task.number}: ${task.title}`);
    if (task.subtasks.length > 0) {
      for (const sub of task.subtasks) {
        lines.push(`  - [${sub.done ? "x" : " "}] ${sub.number} ${sub.text}`);
      }
    }
    lines.push(``);
  }

  return lines.join("\n").trimEnd() + "\n";
}

const STORAGE_MODE_AGENTS_KEY = "yuvro_ai_mentor_mode_models";

export interface AIMentorProps {
  contextGetter: () => string;
  chatTitle?: string;
  persistenceKey?: string;
  activeFile?: string;
  tasks?: any[];
  evalResult?: Record<string, { passed: boolean; reason: string }>;
  consoleOutput?: string;
  outputJson?: any;
  testResults?: any;
  onExecuteRun?: () => Promise<void> | void;
  isExecutingRun?: boolean;
  files?: Record<string, string>;
  onApplyCode?: (code: string, targetFile?: string) => void;
  onApplyFiles?: (files: Record<string, string>) => void;
  onSaveFile?: (filePath: string, content: string) => void;
  onOpenFile?: (filePath: string) => void;
  onClose?: () => void;
  taskStatuses?: Record<string, { status: "idle" | "running" | "completed" | "error"; sessionId?: string; message?: string }>;
  onTaskStatusesChange?: React.Dispatch<React.SetStateAction<Record<string, { status: "idle" | "running" | "completed" | "error"; sessionId?: string; message?: string }>>>;
  activeSessionId?: string | { id?: string; title?: string; ts?: number } | null;
  pendingTaskExecution?: { task: PlanTask; subtask?: PlanSubtask; ts: number } | null;
  requestedMode?: MentorMode | null;
  onTaskCompleted?: (taskNumber: string, subNumber?: string, taskId?: string, sessionId?: string) => void;
  planFolder?: string;
  activePlanFile?: string;
  onOpenBottomPanel?: () => void;
  checkpoints?: {
    id: string;
    name: string;
    timestamp: number;
    files: Record<string, string>;
    activeFile?: string;
    source?: "initial" | "agent" | "manual";
  }[];
  onDiscardChanges?: () => void;
  onRestoreCheckpoint?: (checkpointId: string) => void;
  disableDiffApply?: boolean;
  aiDisabled?: boolean;
  aiDisabledReason?: string;
  onBeforeAiSend?: (prompt: string, mode: string) => Promise<{ allowed: boolean; reason?: string }>;
  onAfterAiResponse?: (
    payload: AIGatewayAfterResponsePayload,
  ) => Promise<{ injected_note?: string; planted_challenge_key?: string } | void>;
  onPlantedAction?: (plantedChallengeKey: string, action: "accepted" | "rejected" | "questioned" | "fixed") => void;
  onPlanSaved?: (planContent: string, filePath: string, isInitial: boolean) => void;
  themeVariant?: "default" | "studio";
  beamKey?: number;
}

export function AIMentor({
  contextGetter,
  chatTitle,
  persistenceKey,
  activeFile,
  tasks,
  evalResult,
  consoleOutput,
  outputJson,
  testResults,
  onExecuteRun,
  isExecutingRun,
  files = {},
  onApplyCode,
  onApplyFiles,
  onSaveFile,
  onOpenFile,
  onClose,
  taskStatuses: externalTaskStatuses,
  onTaskStatusesChange: externalSetTaskStatuses,
  activeSessionId,
  pendingTaskExecution,
  requestedMode,
  onTaskCompleted,
  checkpoints,
  onDiscardChanges,
  onRestoreCheckpoint,
  planFolder,
  activePlanFile: externalActivePlanFile,
  onOpenBottomPanel,
  disableDiffApply = false,
  aiDisabled = false,
  aiDisabledReason,
  onBeforeAiSend,
  onAfterAiResponse,
  onPlantedAction,
  onPlanSaved,
  themeVariant = "default",
  beamKey = 0,
}: AIMentorProps) {
  const isStudio = themeVariant === "studio";
  const [mentorMode, setMentorMode] = useState<MentorMode>("ask");

  // Model selection per mode (Ask, Plan, Agent, Bug Fix)
  const [modeAgents, setModeAgents] = useState<Record<MentorMode, string | null>>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(STORAGE_MODE_AGENTS_KEY);
        if (saved) return JSON.parse(saved);
      } catch { }
    }
    return {
      ask: null,
      plan: null,
      agent: null,
      bugfix: null,
    };
  });

  const handleSetModeAgent = (mode: MentorMode, agentId: string) => {
    setModeAgents((prev) => {
      const updated = { ...prev, [mode]: agentId };
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(STORAGE_MODE_AGENTS_KEY, JSON.stringify(updated));
        } catch { }
      }
      return updated;
    });
  };

  const [showHistory, setShowHistory] = useState(false);
  const [planTasks, setPlanTasks] = useState<PlanTask[]>([]);
  const [internalTaskStatuses, setInternalTaskStatuses] = useState<
    Record<string, { status: "idle" | "running" | "completed" | "error"; sessionId?: string; message?: string; startedAt?: number; durationMs?: number }>
  >({});

  const taskStatuses = externalTaskStatuses || internalTaskStatuses;
  const setTaskStatuses = externalSetTaskStatuses || setInternalTaskStatuses;

  const [activePlanFilePath, setActivePlanFilePath] = useState<string | null>(null);

  // Review modal state
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewChanges, setReviewChanges] = useState<ParsedFileChange[]>([]);
  const [reviewExplanation, setReviewExplanation] = useState<string>("");

  const autoAppliedRef = useRef<Set<string>>(new Set());
  const processedPlanRef = useRef<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState("");
  const [useVoice, setUseVoice] = useState(false);

  // @ file tagging state
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState("");
  const [tagSelectedIndex, setTagSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const tagMenuRef = useRef<HTMLDivElement>(null);

  const fileList = useMemo(() => Object.keys(files || {}), [files]);

  // Custom User Prompt / System Prompt configuration state
  const [showPromptConfig, setShowPromptConfig] = useState(false);
  const [customSystemPrompt, setCustomSystemPrompt] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("yuvro_custom_system_prompt") || "";
    }
    return "";
  });

  const handleSavePromptConfig = (newPrompt: string) => {
    setCustomSystemPrompt(newPrompt);
    if (typeof window !== "undefined") {
      try {
        if (newPrompt.trim()) {
          localStorage.setItem("yuvro_custom_system_prompt", newPrompt);
        } else {
          localStorage.removeItem("yuvro_custom_system_prompt");
        }
      } catch {}
    }
    toast.success("Saved prompt configuration");
    setShowPromptConfig(false);
  };

  const handleEditMessage = (msgContent: string) => {
    setInput(msgContent);
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.style.height = "auto";
      inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 120)}px`;
    }
  };

  const matchingFiles = useMemo(() => {
    if (!tagMenuOpen) return [];
    const q = tagQuery.toLowerCase().trim();
    if (!q) return fileList.slice(0, 10);
    return fileList
      .filter((f) => f.toLowerCase().includes(q) || f.split("/").pop()?.toLowerCase().includes(q))
      .slice(0, 10);
  }, [fileList, tagMenuOpen, tagQuery]);

  const insertTag = useCallback(
    (filePath: string) => {
      const inputEl = inputRef.current;
      const val = input;
      const pos = inputEl ? inputEl.selectionStart ?? val.length : val.length;
      const before = val.slice(0, pos);
      const after = val.slice(pos);
      const lastAt = before.lastIndexOf("@");
      if (lastAt !== -1) {
        const newBefore = before.slice(0, lastAt) + `@${filePath} `;
        const newVal = newBefore + after;
        setInput(newVal);
        setTagMenuOpen(false);
        setTimeout(() => {
          if (inputEl) {
            inputEl.focus();
            const nextPos = newBefore.length;
            inputEl.setSelectionRange(nextPos, nextPos);
          }
        }, 0);
      }
    },
    [input]
  );

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    const pos = e.target.selectionStart ?? val.length;
    setInput(val);

    // Auto-resize textarea
    if (inputRef.current) {
      inputRef.current.style.height = "auto";
      inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 120)}px`;
    }

    const beforeCursor = val.slice(0, pos);
    const lastAt = beforeCursor.lastIndexOf("@");
    if (lastAt !== -1) {
      const charBeforeAt = lastAt > 0 ? beforeCursor[lastAt - 1] : " ";
      const textAfterAt = beforeCursor.slice(lastAt + 1);
      // Valid @ tag if preceded by space/newline/start and contains no spaces
      if ((charBeforeAt === " " || charBeforeAt === "\n" || lastAt === 0) && !textAfterAt.includes(" ") && !textAfterAt.includes("\n")) {
        setTagQuery(textAfterAt);
        setTagSelectedIndex(0);
        setTagMenuOpen(true);
        return;
      }
    }
    setTagMenuOpen(false);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (tagMenuOpen && matchingFiles.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setTagSelectedIndex((prev) => (prev + 1) % matchingFiles.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setTagSelectedIndex((prev) => (prev - 1 + matchingFiles.length) % matchingFiles.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertTag(matchingFiles[tagSelectedIndex]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setTagMenuOpen(false);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
      if (inputRef.current) {
        inputRef.current.style.height = "auto";
      }
    }
  };

  useEffect(() => {
    if (!tagMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        tagMenuRef.current &&
        !tagMenuRef.current.contains(e.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(e.target as Node)
      ) {
        setTagMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [tagMenuOpen]);

  // Compute ticket task completion if running in ticket context
  const ticketTasks = useMemo(() => {
    if (!tasks || tasks.length === 0) return [];
    return tasks
      .filter((t: any) => {
        const title = typeof t === "string" ? t : (t?.title ?? "");
        return !title.toLowerCase().includes("hidden") && t?.is_hidden !== true;
      })
      .map((t: any, idx: number) => {
        const slug = t?.task_slug || `task-${idx}`;
        const result = evalResult && (evalResult[slug] || evalResult[`task${idx + 1}`] || evalResult[`task-${idx}`]);
        return { slug, title: typeof t === "string" ? t : (t?.title ?? `Task ${idx + 1}`), passed: result ? result.passed : null };
      });
  }, [tasks, evalResult]);

  const hasAnyEval = ticketTasks.some((t) => t.passed !== null);

  // Minimal tasks & subtasks prompt for Plan mode; console output & JSON output for Bug Fix mode
  const getModeContext = useCallback((mode: MentorMode) => {
    const base = contextGetter ? contextGetter() : "";
    const filePaths = activeFile ? `\nCurrent active file: ${activeFile}` : "";

    const isSystemDesign = activeFile?.endsWith(".json") || activeFile?.endsWith(".mmd") || activeFile?.endsWith(".dbml") || base.includes("System Design Lab");

    const userPromptCustom = customSystemPrompt ? `\n\n[USER CUSTOM PROMPT OVERRIDE]:\n${customSystemPrompt}` : "";

    const failedTasks = ticketTasks.filter((t) => t.passed === false);
    const failureContext = failedTasks.length > 0
      ? `\n\nFailed Tasks / Tests:\n` + failedTasks.map((t) => {
        const reason = evalResult && (evalResult[t.slug]?.reason || evalResult[`task${t.slug}`]?.reason);
        return `- Task: "${t.title}" (FAILED)${reason ? ` - Error: ${reason}` : ""}`;
      }).join("\n")
      : "";

    // 1. Output JSON context for Bug Fix Mode
    let jsonContext = "";
    let effectiveOutputJson = outputJson;
    if (!effectiveOutputJson && consoleOutput) {
      const trimmed = consoleOutput.trim();
      if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
        try {
          effectiveOutputJson = JSON.parse(trimmed);
        } catch {}
      } else {
        const match = /\{[\s\S]*"tasks"[\s\S]*\}|\{[\s\S]*"test_results"[\s\S]*\}|\{[\s\S]*"error"[\s\S]*\}/.exec(consoleOutput);
        if (match) {
          try {
            effectiveOutputJson = JSON.parse(match[0]);
          } catch {}
        }
      }
    }

    if (effectiveOutputJson) {
      try {
        const str = typeof effectiveOutputJson === "string" ? effectiveOutputJson : JSON.stringify(effectiveOutputJson, null, 2);
        if (str.trim() && str !== "{}" && str !== "null") {
          jsonContext = `\n\n[TEST EXECUTION OUTPUT JSON / FAILURE CONTEXT]:\n${str.length > 10000 ? str.slice(0, 10000) + "\n... (truncated)" : str}`;
        }
      } catch {}
    }

    // 2. Structured Test Results details
    let testCasesDetail = "";
    if (testResults?.results && Array.isArray(testResults.results)) {
      const failedCases = testResults.results.filter((r: any) => !r.passed);
      if (failedCases.length > 0) {
        testCasesDetail = `\n\n[FAILED TEST CASES DETAILS]:\n` + failedCases.map((tc: any, idx: number) => {
          return `- Test #${tc.test_case_id !== undefined ? tc.test_case_id + 1 : idx + 1}:
  Input: ${tc.input || "(none)"}
  Expected Output: ${tc.expected_output || "(none)"}
  Actual Output: ${tc.actual_output || "(none)"}
  Error: ${tc.error || tc.console_output || "Output mismatch"}`;
        }).join("\n");
      }
    }

    const consoleContext = consoleOutput
      ? `\n\n[EDITOR CONSOLE OUTPUT / RECENT ERRORS]:\n${consoleOutput.length > 5000 ? consoleOutput.slice(-5000) : consoleOutput}`
      : "";

    const promptSuffix = `${userPromptCustom}`;

    switch (mode) {
      case "plan": {
        const isSystemDesign = activeFile?.endsWith(".json") || activeFile?.endsWith(".mmd") || activeFile?.endsWith(".dbml") || base.includes("System Design");
        const activeTabInfo = isSystemDesign
          ? `\nActive Section: ${activeFile || "high_level_design.json"}`
          : "";
        return `${base}${filePaths}${activeTabInfo}${promptSuffix}\n\n[MODE: PLAN]`;
      }

      case "bugfix":
        return `${base}${filePaths}${failureContext}${testCasesDetail}${jsonContext}${consoleContext}${promptSuffix}\n\n[MODE: BUG FIX]`;

      case "agent": {
        const isSystemDesign = activeFile?.endsWith(".json") || activeFile?.endsWith(".mmd") || activeFile?.endsWith(".dbml") || base.includes("System Design");
        const targetDesignFile = activeFile?.endsWith(".mmd")
          ? "sequence_diagram.mmd"
          : activeFile?.endsWith(".dbml")
          ? "db_schema.dbml"
          : activeFile?.includes("api")
          ? "rest_api.json"
          : "high_level_design.json";
        const targetInfo = isSystemDesign ? `\nTarget Design File: ${targetDesignFile}` : "";
        return `${base}${filePaths}${failureContext}${targetInfo}${promptSuffix}\n\n[MODE: AGENT]`;
      }

      default: // "ask" mode
        return `${base}${filePaths}${failureContext}${jsonContext}${promptSuffix}\n\n[MODE: ASK]`;
    }
  }, [contextGetter, activeFile, ticketTasks, evalResult, consoleOutput, outputJson, testResults]);

  const [isBYOKModalOpen, setIsBYOKModalOpen] = useState(false);
  const [byokModalInitialProvider, setByokModalInitialProvider] = useState<string | null>(null);
  const [byokKeys, setByokKeys] = useState<UserAIKeyItem[]>([]);
  const [byokEnabled, setByokEnabled] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("ai-mentor-byok-enabled");
      if (saved !== null) return saved === "true";
    }
    return false;
  });

  const handleToggleByok = useCallback((next: boolean) => {
    setByokEnabled(next);
    if (typeof window !== "undefined") {
      localStorage.setItem("ai-mentor-byok-enabled", String(next));
    }
  }, []);

  const fetchBYOKKeys = useCallback(async () => {
    try {
      const data = await userKeysService.getKeys();
      setByokKeys(data);
      // Auto-enable BYOK on first load if user hasn't explicitly set preference and has an active valid key
      if (typeof window !== "undefined" && localStorage.getItem("ai-mentor-byok-enabled") === null) {
        const hasValid = data.some((k) => k.is_active && k.is_valid);
        if (hasValid) {
          setByokEnabled(true);
          localStorage.setItem("ai-mentor-byok-enabled", "true");
        }
      }
    } catch {
      // non-blocking
    }
  }, []);

  useEffect(() => {
    fetchBYOKKeys();
    const handleKeysUpdated = () => {
      fetchBYOKKeys();
    };
    window.addEventListener(BYOK_KEYS_UPDATED_EVENT, handleKeysUpdated);
    return () => {
      window.removeEventListener(BYOK_KEYS_UPDATED_EVENT, handleKeysUpdated);
    };
  }, [fetchBYOKKeys]);

  const activeBYOKKeys = useMemo(() => {
    return byokKeys.filter((k) => k.is_active);
  }, [byokKeys]);

  const pickDefaultAgentId = useCallback(
    (agentList: Array<{ id: string; name: string; provider?: string; model_name?: string }>) => {
      if (agentList.length === 0) return null;

      if (byokEnabled && activeBYOKKeys.length > 0) {
        const byokAgent = agentList.find((a) =>
          activeBYOKKeys.some((k) => k.provider === a.provider && k.is_valid)
        ) || agentList.find((a) =>
          activeBYOKKeys.some((k) => k.provider === a.provider)
        );
        if (byokAgent) return byokAgent.id;
      }

      const deepseekAgent =
        agentList.find((a) => a.provider === "deepseek" && (a.model_name === "deepseek-chat" || a.model_name === "deepseek-flash")) ||
        agentList.find((a) => a.provider === "deepseek");
      const geminiAgent = agentList.find((a) => a.name.toLowerCase().includes("gemini") || a.model_name?.toLowerCase().includes("gemini") || a.provider?.toLowerCase().includes("google"));
      const claudeAgent = agentList.find((a) => a.name.toLowerCase().includes("claude") || a.name.toLowerCase().includes("sonnet"));

      if (mentorMode === "agent" || mentorMode === "plan") {
        const best = deepseekAgent || geminiAgent || claudeAgent || agentList[0];
        return best?.id || null;
      }
      const defaultAgent = deepseekAgent || geminiAgent || agentList[0];
      return defaultAgent?.id || null;
    },
    [byokEnabled, activeBYOKKeys, mentorMode],
  );

  // Selected agent id state that syncs with user choice and mode
  const selectedAgentIdForMode = modeAgents[mentorMode] || null;

  const {
    messages,
    setMessages,
    isLoading,
    stopGeneration,
    retryLastPrompt,
    canRetry,
    sendMessage,
    suggestedPrompts,
    activeStream,
    setActiveStream,
    startNewChat,
    sessionHistory,
    fetchHistory,
    loadSession,
    agents,
    sessionId,
    setSessionId,
  } = useAIChat({
    getContext: () => getModeContext(mentorMode),
    chatTitle,
    persistenceKey,
    mode: mentorMode,
    selectedAgentId: selectedAgentIdForMode,
    defaultAgentSelector: pickDefaultAgentId,
    useByok: byokEnabled,
    aiDisabled,
    aiDisabledReason,
    onBeforeSend: onBeforeAiSend,
    onAfterResponse: onAfterAiResponse,
  });

  // Determine current active agent for the current mentor mode
  const currentSelectedAgentId = useMemo(() => {
    if (modeAgents[mentorMode]) return modeAgents[mentorMode];
    return pickDefaultAgentId(agents);
  }, [modeAgents, mentorMode, agents, pickDefaultAgentId]);

  const activeAgent = useMemo(() => {
    return agents.find((a) => a.id === currentSelectedAgentId) || agents[0] || null;
  }, [agents, currentSelectedAgentId]);

  const activeAgentHasByokKey = useMemo(() => {
    if (!activeAgent?.provider) return false;
    return activeBYOKKeys.some((k) => k.provider === activeAgent.provider);
  }, [activeAgent, activeBYOKKeys]);

  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const modelDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(e.target as Node)) {
        setModelDropdownOpen(false);
      }
    };
    if (modelDropdownOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
    };
  }, [modelDropdownOpen]);

  const lastLoadedSessionKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeSessionId) return;
    const targetId = typeof activeSessionId === "object" ? activeSessionId.id : activeSessionId;
    const targetTitle = typeof activeSessionId === "object" ? activeSessionId.title : undefined;
    const ts = typeof activeSessionId === "object" ? activeSessionId.ts : undefined;
    const sessionKey = `${targetId || targetTitle || ""}_${ts || ""}`;

    if (!sessionKey || lastLoadedSessionKeyRef.current === sessionKey) return;
    lastLoadedSessionKeyRef.current = sessionKey;

    if (targetId) {
      loadSession(targetId);
      setShowHistory(false);
      setMentorMode("agent");
    } else if (targetTitle) {
      // Find matching session by title, or refetch history to locate it
      const match = sessionHistory?.find(
        (s: any) => s.title?.trim().toLowerCase() === targetTitle.trim().toLowerCase()
      );
      if (match?.id) {
        loadSession(match.id);
        setShowHistory(false);
        setMentorMode("agent");
      } else {
        fetchHistory().then(() => {
          yhubApiAuthUtil.get<any[]>("/sessions/").then((latest) => {
            if (Array.isArray(latest)) {
              const found = latest.find(
                (s: any) => s.title?.trim().toLowerCase() === targetTitle.trim().toLowerCase()
              );
              if (found?.id) {
                loadSession(found.id);
                setShowHistory(false);
                setMentorMode("agent");
              }
            }
          }).catch(console.warn);
        });
      }
    }
  }, [activeSessionId, loadSession, sessionHistory, fetchHistory]);

  const lastPromptTextRef = useRef<string>("");

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, activeStream, isLoading]);

  // Autopilot: auto-apply completed code in Agent mode if single file
  useEffect(() => {
    if (mentorMode !== "agent" || (!onApplyCode && !onApplyFiles)) return;
    const done = messages.filter((m: any) => m.message_type === "assistant" && m.content?.trim());
    const latest = done[done.length - 1];
    if (!latest) return;
    if (activeStream && activeStream.id === latest.id) return;
    if (autoAppliedRef.current.has(latest.id)) return;

    const { files: parsedFiles, hasCode } = parseMultiFileAgentResponse(latest.content, activeFile, files);
    if (hasCode) {
      autoAppliedRef.current.add(latest.id);
      if (parsedFiles.length === 1 && onApplyCode) {
        onApplyCode(parsedFiles[0].code, parsedFiles[0].path);
      } else if (parsedFiles.length > 1 && onApplyFiles) {
        const fileMap: Record<string, string> = {};
        for (const f of parsedFiles) fileMap[f.path] = f.code;
        onApplyFiles(fileMap);
      }
    }
  }, [messages, activeStream, mentorMode, onApplyCode, onApplyFiles, activeFile, files]);

  // Plan Mode: Parse tasks & subtasks, and persist to .yuvro-developer/plan/<number>_plan_<prompt_name>.md
  useEffect(() => {
    if (mentorMode !== "plan") return;
    const done = messages.filter((m: any) => m.message_type === "assistant" && m.content);
    const latest = done[done.length - 1];
    if (!latest || (activeStream && activeStream.id === latest.id)) return;

    const parsed = parsePlanStructure(latest.content);
    if (parsed.length > 0) {
      setPlanTasks(parsed);

      if (!processedPlanRef.current.has(latest.id)) {
        processedPlanRef.current.add(latest.id);

        const promptText = lastPromptTextRef.current || chatTitle || "system_design";
        const cleanSlug = generatePlanSlug(promptText);
        const baseFolder = planFolder || ".yuvro-developer/plan";
        const existingPlans = Object.keys(files || {}).filter(
          (f) => f.startsWith(baseFolder) && f.endsWith(".md")
        );

        // Find max existing serial number prefix e.g. 1_plan_..., 2_plan_...
        let maxIndex = 0;
        existingPlans.forEach((p) => {
          const fileName = p.split("/").pop() || "";
          const match = /^(\d+)_plan_/i.exec(fileName);
          if (match) {
            const num = parseInt(match[1], 10);
            if (num > maxIndex) maxIndex = num;
          }
        });
        const nextIndex = Math.max(existingPlans.length + 1, maxIndex + 1);
        const filePath = activePlanFilePath || `${baseFolder}/${nextIndex}_plan_${cleanSlug}.md`;
        setActivePlanFilePath(filePath);

        const planMarkdown = buildPlanMarkdown(chatTitle || "Implementation Plan", parsed);
        if (onSaveFile) {
          onSaveFile(filePath, planMarkdown);
        }
        onPlanSaved?.(planMarkdown, filePath, true);
        // Auto-open AI Mentor bottom panel so user immediately sees the plan tasks
        if (onOpenBottomPanel) {
          onOpenBottomPanel();
        }
      }
    }
  }, [messages, activeStream, mentorMode, chatTitle, activePlanFilePath, onSaveFile]);

  // Listen for externally requested mode switches
  useEffect(() => {
    if (requestedMode) {
      setMentorMode(requestedMode);
    }
  }, [requestedMode]);

  // Sync planTasks from existing plan markdown file whenever planFolder, externalActivePlanFile, activePlanFilePath, or files change
  useEffect(() => {
    if (!files) return;

    // 1. If externalActivePlanFile is provided, prefer it
    let targetPath = externalActivePlanFile || activePlanFilePath;
    if (!targetPath || (planFolder && !targetPath.startsWith(planFolder))) {
      // Find matching plan file in current planFolder
      const baseFolder = planFolder || ".yuvro-developer/plan";
      const matchingPlans = Object.keys(files)
        .filter((p) => p.startsWith(baseFolder) && p.endsWith(".md"))
        .sort((a, b) => b.localeCompare(a)); // Pick latest plan

      targetPath = matchingPlans.length > 0 ? matchingPlans[0] : null;
    }

    if (targetPath) {
      setActivePlanFilePath(targetPath);
      if (files[targetPath] !== undefined) {
        const content = files[targetPath] || "";
        const parsed = parsePlanStructure(content);
        setPlanTasks(parsed);
      } else {
        setPlanTasks([]);
      }
    } else if (planFolder) {
      // If no file exists in this folder, reset plan tasks
      setPlanTasks([]);
      setActivePlanFilePath(null);
    }
  }, [files, planFolder, externalActivePlanFile, activePlanFilePath]);

  // View particular AI session on any task or subtask
  const handleViewSession = useCallback((sessionId?: string | null) => {
    if (sessionId) {
      loadSession(sessionId);
      setShowHistory(false);
      setMentorMode("agent");
    }
  }, [loadSession]);

  // Toggle task or subtask checkbox manually
  const handleToggleTask = (taskId: string, subtaskId?: string) => {
    setPlanTasks((prev) => {
      const updated = prev.map((t) => {
        if (t.id !== taskId) return t;
        if (subtaskId !== undefined) {
          const updatedSubs = t.subtasks.map((s) => (s.id === subtaskId ? { ...s, done: !s.done } : s));
          const allSubsDone = updatedSubs.every((s) => s.done);
          return { ...t, subtasks: updatedSubs, done: allSubsDone };
        } else {
          const newDone = !t.done;
          return {
            ...t,
            done: newDone,
            subtasks: t.subtasks.map((s) => ({ ...s, done: newDone })),
          };
        }
      });

      if (activePlanFilePath && onSaveFile) {
        const md = buildPlanMarkdown(chatTitle || "Implementation Plan", updated);
        onSaveFile(activePlanFilePath, md);
        onPlanSaved?.(md, activePlanFilePath, false);
      }
      return updated;
    });
  };

  // Start Task or Subtask:
  // - Main task: Creates NEW session named after the task.
  // - Subtask: Executes WITHIN the parent task's session unless a fresh session is created.
  const handleStartTask = async (task: PlanTask, subtask?: PlanSubtask) => {
    if (aiDisabled) {
      toast.error(aiDisabledReason || "AI assistance is disabled during Explain-Back.");
      return;
    }

    const promptPreview = subtask
      ? `Implement Subtask ${subtask.number}: "${subtask.text}" for Task "${task.title}".`
      : `Implement Task ${task.number}: "${task.title}".`;
    if (onBeforeAiSend) {
      try {
        const check = await onBeforeAiSend(promptPreview, "agent");
        if (check && !check.allowed) {
          toast.error(check.reason || "AI request blocked by evaluation policy or token budget.");
          return;
        }
      } catch (err) {
        console.warn("onBeforeAiSend failed in handleStartTask", err);
      }
    }

    const targetId = subtask ? subtask.id : task.id;
    const targetTitle = subtask
      ? `${task.number}.${subtask.number}: ${subtask.text}`
      : `Task ${task.number}: ${task.title}`;
    const assistantMsgId = `srv-${Date.now()}`;

    const now = Date.now();

    // Mark task/subtask as running (enabling parallel execution)
    setTaskStatuses((prev) => {
      const next: typeof prev = {
        ...prev,
        [targetId]: { ...(prev[targetId] || {}), status: "running", startedAt: now, durationMs: undefined },
        ...(subtask
          ? {
              [`${task.number}.${subtask.number}`]: { ...(prev[`${task.number}.${subtask.number}`] || {}), status: "running", startedAt: now, durationMs: undefined },
              [subtask.number]: { ...(prev[subtask.number] || {}), status: "running", startedAt: now, durationMs: undefined },
            }
          : {
              [`task-${task.number}`]: { ...(prev[`task-${task.number}`] || {}), status: "running", startedAt: now, durationMs: undefined },
              [task.number]: { ...(prev[task.number] || {}), status: "running", startedAt: now, durationMs: undefined },
            }),
      };
      // If running a main task with subtasks, mark all subtasks as running too
      if (!subtask && task.subtasks && task.subtasks.length > 0) {
        task.subtasks.forEach((sub) => {
          next[sub.id] = { ...(prev[sub.id] || {}), status: "running", startedAt: now, durationMs: undefined };
          next[`${task.number}.${sub.number}`] = next[sub.id];
          next[sub.number] = next[sub.id];
        });
      }
      return next;
    });

    try {
      let sessionId: string | null = null;
      // Subtasks execute within the parent task's session
      if (subtask && (task.sessionId || taskStatuses[task.id]?.sessionId)) {
        sessionId = task.sessionId || taskStatuses[task.id]?.sessionId || null;
        if (sessionId) {
          setMentorMode("agent");
          setSessionId(sessionId);
          setShowHistory(false);
        }
      }

      if (!sessionId) {
        // Create new session: session name should be task name!
        const sessionTitle = task.title ? (task.title.startsWith("Task") ? task.title : `Task ${task.number}: ${task.title}`) : `Task ${task.number}`;
        try {
          const sessionResp = await yhubApiAuthUtil.post<{ id: string }>("/sessions/", {
            title: sessionTitle,
            page: "vitarka-ide",
            ai_agent: currentSelectedAgentId || undefined,
            ai_agent_id: currentSelectedAgentId || undefined,
            page_content: getModeContext("agent"),
          });
          if (sessionResp?.id) {
            sessionId = sessionResp.id;
            task.sessionId = sessionId;
            setTaskStatuses((prev) => {
              const prevTask = prev[task.id] || { status: "idle" as const };
              return {
                ...prev,
                [task.id]: { ...prevTask, sessionId: sessionId || prevTask.sessionId },
              };
            });
            // Automatically switch to Agent mode and open the session
            setMentorMode("agent");
            setSessionId(sessionId);
            setShowHistory(false);
          }
        } catch (e) {
          console.warn("Could not create dedicated task session", e);
        }
      } else {
        setMentorMode("agent");
        setSessionId(sessionId);
      }

      const baseUrl =
        import.meta.env.VITE_YHUB_BACKEND_API_BASE_URL ||
        import.meta.env.VITE_BACKEND_API_BASE_URL ||
        "/api";
      const endpoint = sessionId
        ? `${baseUrl}/sessions/${sessionId}/send_message/`
        : `${baseUrl}/chat/quick_chat/`;

      const token = yhubApiAuthUtil.getAuthToken();
      const isSystemDesign = activeFile?.endsWith(".json") || activeFile?.endsWith(".mmd") || activeFile?.endsWith(".dbml") || chatTitle?.includes("System Design");
      const promptMessage = subtask
        ? `Implement Subtask ${subtask.number}: "${subtask.text}" for Task "${task.title}".`
        : `Implement Task ${task.number}: "${task.title}".\n${task.subtasks.length > 0 ? "Subtasks:\n" + task.subtasks.map((s) => `- ${s.number}: ${s.text}`).join("\n") : ""}`;

      const userMsgId = `user-${Date.now()}`;

      // Show user execution prompt and initial streaming bubble in Agent chat window
      setMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          message_type: "user",
          content: promptMessage,
          created_at: new Date().toISOString(),
        },
        {
          id: assistantMsgId,
          message_type: "assistant",
          content: "",
          created_at: new Date().toISOString(),
        },
      ]);
      setActiveStream({ id: assistantMsgId, content: "" });

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          message: promptMessage,
          page_content: getModeContext("agent"),
          stream: true,
          ai_agent_id: currentSelectedAgentId,
          use_byok: byokEnabled,
          ...(byokEnabled && activeAgent?.provider ? { byok_provider: activeAgent.provider } : {}),
        }),
      });

      if (!response.ok) {
        let errDetail = response.statusText;
        try {
          const errJson = await response.json();
          errDetail = errJson.message || errJson.error || errJson.detail || response.statusText;
        } catch {}
        throw new Error(errDetail || `Execution request failed: ${response.status}`);
      }

      // Stream SSE response
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let fullContent = "";
      let doneMeta: Record<string, any> | null = null;

      if (reader) {
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex;
          while ((newlineIndex = buffer.indexOf("\n\n")) >= 0) {
            const rawMessage = buffer.slice(0, newlineIndex).trim();
            buffer = buffer.slice(newlineIndex + 2);
            if (rawMessage.startsWith("data:")) {
              try {
                const dataStr = rawMessage.replace(/^data:\s*/, "").trim();
                if (dataStr === "[DONE]") continue;
                const data = JSON.parse(dataStr);
                if (data.done) {
                  doneMeta = data;
                }
                const delta = data.chunk || data.delta || data.text || data.content || "";
                if (delta) {
                  fullContent += delta;
                  setActiveStream({ id: assistantMsgId, content: fullContent });
                  setMessages((prev) =>
                    prev.map((msg) =>
                      msg.id === assistantMsgId ? { ...msg, content: fullContent } : msg
                    )
                  );
                } else if (data.error || data.error_code) {
                  const errorMsg = data.error || "Model execution error";
                  fullContent += `\n\n*(Error: ${errorMsg})*`;
                  setMessages((prev) =>
                    prev.map((msg) =>
                      msg.id === assistantMsgId ? { ...msg, content: fullContent } : msg
                    )
                  );
                }
              } catch {}
            }
          }
        }
      }
      setActiveStream(null);

      if (onAfterAiResponse && fullContent) {
        try {
          const gwRes = await onAfterAiResponse({
            prompt: promptMessage,
            response: fullContent,
            mode: "agent",
            provider: typeof doneMeta?.provider === "string" ? doneMeta.provider : activeAgent?.provider,
            model_name: typeof doneMeta?.model_name === "string" ? doneMeta.model_name : activeAgent?.model_name,
            is_byok: typeof doneMeta?.is_byok === "boolean" ? doneMeta.is_byok : byokEnabled,
            prompt_tokens: typeof doneMeta?.prompt_tokens === "number" ? doneMeta.prompt_tokens : undefined,
            completion_tokens: typeof doneMeta?.completion_tokens === "number" ? doneMeta.completion_tokens : undefined,
            total_tokens: typeof doneMeta?.tokens_used === "number" ? doneMeta.tokens_used : undefined,
            response_time_ms: typeof doneMeta?.response_time_ms === "number" ? doneMeta.response_time_ms : undefined,
            context_chars: getModeContext("agent").length,
          });
          if (gwRes?.injected_note) {
            fullContent = `${fullContent}${gwRes.injected_note}`;
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === assistantMsgId
                  ? {
                      ...msg,
                      content: fullContent,
                      ...(gwRes.planted_challenge_key
                        ? { planted_challenge_key: gwRes.planted_challenge_key }
                        : {}),
                    }
                  : msg
              )
            );
          }
        } catch {}
      }

      // Parse multi-file changes and apply
      const { files: parsedFiles, hasCode } = parseMultiFileAgentResponse(fullContent, activeFile, files);
      if (hasCode) {
        if (parsedFiles.length === 1 && onApplyCode) {
          onApplyCode(parsedFiles[0].code, parsedFiles[0].path);
        } else if (onApplyFiles) {
          const fileMap: Record<string, string> = {};
          for (const f of parsedFiles) fileMap[f.path] = f.code;
          onApplyFiles(fileMap);
        }
      } else if (isSystemDesign && onApplyCode && fullContent.trim()) {
        const targetDesignFile = activeFile?.endsWith(".mmd")
          ? "sequence_diagram.mmd"
          : activeFile?.endsWith(".dbml")
          ? "db_schema.dbml"
          : activeFile?.includes("api")
          ? "rest_api.json"
          : "high_level_design.json";
        // Fallback: apply raw content directly to targetDesignFile if code blocks weren't captured
        onApplyCode(fullContent, targetDesignFile);
      }

      const duration = Date.now() - now;

      // Mark completed with sessionId so user can "View session"
      setTaskStatuses((prev) => {
        const prevTask = prev[task.id] || { status: "idle" as const };
        const next: typeof prev = {
          ...prev,
          [targetId]: { status: "completed" as const, sessionId: sessionId || undefined, durationMs: duration },
          [task.id]: {
            ...prevTask,
            sessionId: sessionId || prevTask.sessionId,
            durationMs: subtask ? prevTask.durationMs : duration,
            status: subtask ? (task.subtasks.every((s) => s.id === subtask.id || prev[s.id]?.status === "completed") ? "completed" : prevTask.status) : "completed",
          },
          ...(subtask
            ? {
                [`${task.number}.${subtask.number}`]: { status: "completed" as const, sessionId: sessionId || undefined, durationMs: duration },
                [subtask.number]: { status: "completed" as const, sessionId: sessionId || undefined, durationMs: duration },
              }
            : {
                [`task-${task.number}`]: { status: "completed" as const, sessionId: sessionId || undefined, durationMs: duration },
                [task.number]: { status: "completed" as const, sessionId: sessionId || undefined, durationMs: duration },
              }),
        };
        // If main task completed, mark its subtasks completed with duration if they were running
        if (!subtask && task.subtasks && task.subtasks.length > 0) {
          task.subtasks.forEach((sub) => {
            const prevSub = prev[sub.id] || { status: "idle" as const };
            next[sub.id] = {
              ...prevSub,
              status: "completed" as const,
              sessionId: sessionId || prevSub.sessionId,
              durationMs: prevSub.durationMs || duration,
            };
            next[`${task.number}.${sub.number}`] = next[sub.id];
            next[sub.number] = next[sub.id];
          });
        }
        return next;
      });

      // Update plan markdown checkbox
      setPlanTasks((prevTasks) => {
        const updated = prevTasks.map((t) => {
          if (subtask && t.id === task.id) {
            const updatedSubs = t.subtasks.map((s) =>
              s.id === subtask.id ? { ...s, done: true, status: "completed" as const, sessionId: sessionId || undefined, durationMs: duration } : s
            );
            const allSubsDone = updatedSubs.every((s) => s.done);
            return {
              ...t,
              subtasks: updatedSubs,
              done: allSubsDone,
              status: (allSubsDone ? "completed" : t.status) as any,
              sessionId: sessionId || t.sessionId,
            };
          } else if (!subtask && t.id === task.id) {
            return {
              ...t,
              done: true,
              status: "completed" as const,
              sessionId: sessionId || undefined,
              durationMs: duration,
              subtasks: t.subtasks.map((s) => ({ ...s, done: true, status: "completed" as const, sessionId: sessionId || undefined, durationMs: duration })),
            };
          }
          return t;
        });

        if (activePlanFilePath && onSaveFile) {
          const md = buildPlanMarkdown(chatTitle || "Implementation Plan", updated);
          onSaveFile(activePlanFilePath, md);
        }
        return updated;
      });

      onTaskCompleted?.(task.number, subtask?.number, targetId, sessionId || undefined);
    } catch (err: any) {
      console.error("Task execution error", err);
      const errMsg = err?.message || "Execution error";
      const duration = Date.now() - now;
      setActiveStream(null);
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === assistantMsgId
            ? { ...msg, content: msg.content ? `${msg.content}\n\n*(Error: ${errMsg})*` : `Failed to execute: ${errMsg}` }
            : msg
        )
      );
      setTaskStatuses((prev) => ({
        ...prev,
        [targetId]: { status: "error", message: errMsg, durationMs: duration },
        ...(subtask
          ? {
              [`${task.number}.${subtask.number}`]: { status: "error", message: errMsg, durationMs: duration },
              [subtask.number]: { status: "error", message: errMsg, durationMs: duration },
            }
          : {
              [`task-${task.number}`]: { status: "error", message: errMsg, durationMs: duration },
              [task.number]: { status: "error", message: errMsg, durationMs: duration },
            }),
      }));
    } finally {
      // Safety net: ensure running state is never left hanging
      setTaskStatuses((prev) => {
        const current = prev[targetId];
        if (current?.status === "running") {
          return {
            ...prev,
            [targetId]: { ...current, status: "completed" },
          };
        }
        return prev;
      });
    }
  };

  // Execute task triggered externally (e.g. from editor Markdown view or CodeLens)
  useEffect(() => {
    if (!pendingTaskExecution) return;
    handleStartTask(pendingTaskExecution.task, pendingTaskExecution.subtask);
  }, [pendingTaskExecution?.ts]);

  const handleStartNewChat = () => {
    setShowHistory(false);
    startNewChat();
    setActivePlanFilePath(null);
    setPlanTasks([]);
    setInternalTaskStatuses({});

    // Count existing plan files in folder to prefix with 1_, 2_, etc.
    const baseFolder = planFolder || ".yuvro-developer/plan";
    const existingPlans = Object.keys(files || {}).filter(
      (f) => f.startsWith(baseFolder) && f.endsWith(".md")
    );
    let maxIndex = 0;
    existingPlans.forEach((p) => {
      const fileName = p.split("/").pop() || "";
      const match = /^(\d+)_plan_/i.exec(fileName);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxIndex) maxIndex = num;
      }
    });
    const nextIndex = Math.max(existingPlans.length + 1, maxIndex + 1);
    const cleanSlug = generatePlanSlug(chatTitle || "new_session");
    const newPlanPath = `${baseFolder}/${nextIndex}_plan_${cleanSlug}.md`;
    setActivePlanFilePath(newPlanPath);
    if (onSaveFile) {
      onSaveFile(newPlanPath, "# Implementation Plan\n\n## Task 1: High Level Architecture (HLD)\n- [ ] 1.1 Identify client and service nodes\n- [ ] 1.2 Define edge connections");
    }
    toast.success(`Started new chat session & plan (${nextIndex}_plan_${cleanSlug})`);
  };

  const send = async (text?: string) => {
    const msg = text ?? input.trim();
    if (!msg || isLoading || aiDisabled) return;
    lastPromptTextRef.current = msg;
    if (!text) setInput("");
    setTagMenuOpen(false);

    // If in bugfix mode and no execution results/console output are available, run tests first
    if (mentorMode === "bugfix" && !outputJson && !consoleOutput && onExecuteRun) {
      try {
        await onExecuteRun();
      } catch (e) {
        console.warn("Could not auto-execute run before bugfix:", e);
      }
    }

    // Extract any tagged files e.g. @app.py or @src/index.ts
    const taggedFileMatches = Array.from(msg.matchAll(/@([^\s]+)/g)).map((m) => m[1]);
    let taggedContext = "";
    if (taggedFileMatches.length > 0) {
      const added = new Set<string>();
      taggedFileMatches.forEach((target) => {
        const found = Object.keys(files || {}).find(
          (f) => f === target || f.endsWith("/" + target) || f.split("/").pop() === target
        );
        if (found && files[found] && !added.has(found)) {
          added.add(found);
          taggedContext += `[USER TAGGED FILE: ${found}]\n${files[found]}\n\n`;
        }
      });
    }

    sendMessage(msg, taggedContext);
  };

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState<string | null>(null);

  const handleCopy = (code: string, id: string) => {
    navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Ask & Bug Fix Mode: Apply Diff or Code
  const handleApplyDiffOrCode = (code: string, id: string, targetFile?: string) => {
    const rawFile = targetFile || activeFile;
    if (!rawFile || !onApplyCode) return;

    // Resolve matching file path in workspace files
    const cleanRaw = normalizeFilePath(rawFile);
    const matchingFile =
      Object.keys(files).find((k) => k === rawFile) ||
      Object.keys(files).find((k) => normalizeFilePath(k) === cleanRaw) ||
      Object.keys(files).find((k) => k.endsWith("/" + cleanRaw) || cleanRaw.endsWith("/" + k)) ||
      rawFile;

    const originalContent = files[matchingFile] ?? files[rawFile] ?? "";
    const patchResult = applyDiffOrCode(originalContent, code, matchingFile);

    onApplyCode(patchResult.result, matchingFile);
    setAppliedId(id);
    setTimeout(() => setAppliedId(null), 2500);
  };

  const renderPlanCard = (tasksToRender: PlanTask[], isCardStreaming?: boolean, key: string | number = "plan-card") => {
    const baseFolder = planFolder || ".yuvro-developer/plan";
    const promptText = lastPromptTextRef.current || chatTitle || "system_design";
    const cleanSlug = generatePlanSlug(promptText);
    const existingPlans = Object.keys(files || {}).filter(
      (f) => f.startsWith(baseFolder) && f.endsWith(".md")
    );
    let maxIndex = 0;
    existingPlans.forEach((p) => {
      const fileName = p.split("/").pop() || "";
      const match = /^(\d+)_plan_/i.exec(fileName);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxIndex) maxIndex = num;
      }
    });
    const planIndex = Math.max(1, maxIndex || existingPlans.length);
    const planFilePath = activePlanFilePath || `${baseFolder}/${planIndex}_plan_${cleanSlug}.md`;

    return (
      <div key={key} className="w-full space-y-2">
        <div className="rounded-xl border border-[#C8D8F8] bg-white p-3 space-y-2 text-left shadow-xs">
          {/* Header with Generated Plan File with date time path */}
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-md bg-[#EEF3FC] text-[#3B6FD4] flex items-center justify-center border border-[#C8D8F8] shrink-0">
                <Lightbulb size={12} />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-mono text-slate-900 font-semibold flex items-center gap-1.5 truncate">
                  <FileCode2 size={11} className="shrink-0 text-[#5E7DD5]" />
                  <span className="truncate">{planFilePath}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenBottomPanel && (
                <button
                  type="button"
                  onClick={onOpenBottomPanel}
                  className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#5E7DD5] text-white hover:bg-[#4F6CC4] flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                  title="Open AI Mentor Plan in bottom panel"
                >
                  <span>Plan</span>
                </button>
              )}
              {onOpenFile && (
                <button
                  type="button"
                  onClick={() => onOpenFile(planFilePath)}
                  className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#EEF3FC] hover:bg-[#E0EAFC] text-[#3B6FD4] border border-[#C8D8F8] flex items-center gap-0.5 transition-all cursor-pointer"
                  title="Open file"
                >
                  <ArrowLeft size={10} className="rotate-180" />
                </button>
              )}
            </div>
          </div>

          {/* Minimal notification that plan is ready */}
          <div className="text-[11px] text-muted-foreground flex items-center justify-between">
            <span>{tasksToRender.length} main {tasksToRender.length === 1 ? "task" : "tasks"} created</span>
            <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium font-mono">
              {isCardStreaming ? "Generating..." : "Saved & Synced ✓"}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const renderMessage = (m: { id: string; message_type: string; content: string; planted_challenge_key?: string }, i: number) => {
    const isUser = m.message_type === "user";
    const isStreaming = !!(activeStream && activeStream.id === m.id);
    const displayContent = isStreaming ? activeStream!.content : m.content;

    // Plan Mode: Show plan card if structured tasks are found or actively streaming
    if (!isUser && mentorMode === "plan") {
      const parsed = parsePlanStructure(displayContent);
      const isCardStreaming = isStreaming;

      if (parsed.length > 0 || isCardStreaming) {
        return renderPlanCard(parsed, isCardStreaming, i);
      }
      // If plan has textual content (such as error or explanation), fall through to normal bubble render!
    }

    // Agent mode: Multi-file review card
    if (!isUser && mentorMode === "agent" && !isStreaming) {
      const { files: parsedFiles, explanation, hasCode } = parseMultiFileAgentResponse(displayContent, activeFile, files);

      if (hasCode) {
        return (
          <div key={i} className="w-full space-y-2">
            <div className="rounded-xl border border-border/70 bg-card/70 backdrop-blur-xs p-3.5 text-left space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-md bg-emerald-500/10 text-emerald-500 flex items-center justify-center border border-emerald-500/20">
                    <Check className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <span className="text-[12.5px] font-semibold text-foreground">
                      {parsedFiles.length === 1 ? `Updated ${parsedFiles[0].path}` : `Generated ${parsedFiles.length} Files`}
                    </span>
                    <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                      Ready
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setReviewChanges(parsedFiles);
                      setReviewExplanation(explanation);
                      setReviewModalOpen(true);
                    }}
                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
                  >
                    <Layers size={11} />
                    <span>Review ({parsedFiles.length})</span>
                  </button>
                </div>
              </div>

              <div className="text-[12px] text-muted-foreground leading-relaxed">
                {explanation}
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {parsedFiles.map((f) => (
                  <span
                    key={f.path}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-mono bg-muted border border-border/60 text-foreground"
                  >
                    <FileCode2 size={10} className="text-muted-foreground" />
                    {f.path}
                  </span>
                ))}
              </div>
            </div>
          </div>
        );
      }
    }

    // Bug Fix & Ask mode (and Agent fallback): Exactly 1 consolidated diff per file with Apply Diff button
    if (!isUser && !isStreaming && !disableDiffApply && (mentorMode === "bugfix" || mentorMode === "ask")) {
      const parsedDiffs = parseConsolidatedFileDiffs(displayContent, activeFile, files);

      if (parsedDiffs.hasCode && parsedDiffs.files.length > 0) {
        return (
          <div key={i} className="flex items-start gap-1.5 flex-row w-full">
            <div className="w-full text-[12.5px] leading-relaxed bg-white text-slate-900 px-3.5 py-3 rounded-xl rounded-bl-sm border border-[#DCE7FA] shadow-2xs space-y-3">
              {/* Plain English explanation of the code changes */}
              {parsedDiffs.explanation && (
                <div className="prose prose-sm max-w-none text-slate-800 text-[12.5px] leading-relaxed [&_p]:leading-relaxed [&_p]:mb-1.5 [&_p:last-child]:mb-0">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {parsedDiffs.explanation}
                  </ReactMarkdown>
                </div>
              )}

              {/* Dedicated Consolidated Diff Cards: Exactly 1 card and 1 apply button per file */}
              <div className="space-y-2.5 pt-1">
                {parsedDiffs.files.length > 1 && (
                  <div className="flex items-center justify-between pb-1 px-0.5">
                    <span className="text-[11px] font-medium text-slate-500">
                      Proposed changes in {parsedDiffs.files.length} files
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setReviewChanges(parsedDiffs.files);
                          setReviewExplanation(parsedDiffs.explanation);
                          setReviewModalOpen(true);
                        }}
                        className="px-2.5 py-1 rounded-md text-[10.5px] font-medium bg-[#EEF3FC] hover:bg-[#E0EAFC] text-[#3B6FD4] border border-[#C8D8F8] flex items-center gap-1 shadow-2xs cursor-pointer transition-colors"
                      >
                        <Eye size={11} className="text-[#3B6FD4]" />
                        <span>Review All ({parsedDiffs.files.length})</span>
                      </button>
                      {onApplyFiles && (
                        <button
                          type="button"
                          onClick={() => {
                            const patchMap: Record<string, string> = {};
                            parsedDiffs.files.forEach((f) => {
                              const orig = files[f.path] || "";
                              const res = applyDiffOrCode(orig, f.code, f.path);
                              patchMap[f.path] = res.result;
                            });
                            onApplyFiles(patchMap);
                            setAppliedId(`apply-all-${i}`);
                            setTimeout(() => setAppliedId(null), 2500);
                          }}
                          className={`px-2.5 py-1 rounded-md text-[10.5px] font-semibold flex items-center gap-1 shadow-2xs cursor-pointer transition-colors ${
                            appliedId === `apply-all-${i}`
                              ? "bg-emerald-600 text-white"
                              : "bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white"
                          }`}
                        >
                          {appliedId === `apply-all-${i}` ? (
                            <>
                              <Check size={11} />
                              <span>Applied All ✓</span>
                            </>
                          ) : (
                            <>
                              <Download size={11} />
                              <span>Apply All ({parsedDiffs.files.length} files)</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {parsedDiffs.files.map((fileDiff, fileIdx) => {
                  const fileCardId = `file-diff-${i}-${fileIdx}`;
                  const isApplied = appliedId === fileCardId;
                  const hunkLabel = fileDiff.hunkCount && fileDiff.hunkCount > 1 ? `${fileDiff.hunkCount} hunks` : "Diff";
                  let inSearch = false;
                  let inReplace = false;

                  return (
                    <div key={fileDiff.path} className="rounded-lg border border-border/70 overflow-hidden bg-[#1e1e1e] shadow-xs">
                      {/* Card Header: 1 per file */}
                      <div className="flex items-center justify-between px-3 py-1.5 bg-[#252526] border-b border-white/5 select-none gap-2">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          <FileCode2 size={13} className="text-[#93B4F7] shrink-0" />
                          <button
                            type="button"
                            onClick={() => onOpenFile?.(fileDiff.path)}
                            className="text-[11.5px] font-mono text-gray-200 hover:text-white hover:underline truncate text-left cursor-pointer"
                            title={`Open ${fileDiff.path}`}
                          >
                            {fileDiff.path}
                          </button>
                          <span className="text-[9.5px] px-1.5 py-0.2 rounded font-medium bg-[#5E7DD5]/25 text-[#BFDBFE] border border-[#5E7DD5]/40 shrink-0">
                            {hunkLabel}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setReviewChanges([fileDiff]);
                              setReviewExplanation(parsedDiffs.explanation);
                              setReviewModalOpen(true);
                            }}
                            className="px-2 py-0.5 rounded text-[10px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 border border-white/15 flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                            title={`Review diff for ${fileDiff.path}`}
                          >
                            <Eye size={10} className="text-[#93B4F7]" />
                            <span>Review</span>
                          </button>
                          {onApplyCode && (
                            <button
                              type="button"
                              onClick={() => {
                                handleApplyDiffOrCode(fileDiff.code, fileCardId, fileDiff.path);
                                if (m.planted_challenge_key && onPlantedAction) {
                                  onPlantedAction(m.planted_challenge_key, "accepted");
                                }
                              }}
                              className={`px-2.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 transition-all shadow-xs cursor-pointer ${
                                isApplied
                                  ? "bg-emerald-600 text-white"
                                  : "bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white"
                              }`}
                              title={`Apply diff to ${fileDiff.path}`}
                            >
                              {isApplied ? (
                                <>
                                  <Check size={10} />
                                  <span>Applied ✓</span>
                                </>
                              ) : (
                                <>
                                  <Download size={10} />
                                  <span>Apply Diff</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Diff Content with Emerald/Rose styling */}
                      <pre className="p-3 overflow-x-auto font-mono text-[11px] leading-relaxed text-gray-100 whitespace-pre max-h-[360px] overflow-y-auto">
                        <code>
                          {(fileDiff.gitPatch || fileDiff.code).split("\n").map((line, lIdx) => {
                            let lineCls = "text-gray-200 block";
                            if (line.startsWith("<<<<<<< SEARCH")) {
                              inSearch = true;
                              inReplace = false;
                              lineCls = "text-rose-400 bg-rose-500/20 font-semibold px-1 rounded-xs block";
                            } else if (line.startsWith("=======")) {
                              inSearch = false;
                              inReplace = true;
                              lineCls = "text-emerald-400 bg-emerald-500/20 font-semibold px-1 rounded-xs block";
                            } else if (line.startsWith(">>>>>>> REPLACE")) {
                              inSearch = false;
                              inReplace = false;
                              lineCls = "text-emerald-400 bg-emerald-500/20 font-semibold px-1 rounded-xs block";
                            } else if (inSearch) {
                              lineCls = "text-rose-300 bg-rose-500/10 px-1 block";
                            } else if (inReplace) {
                              lineCls = "text-emerald-300 bg-emerald-500/10 px-1 block";
                            } else if (line.startsWith("+")) {
                              lineCls = "text-emerald-400 bg-emerald-500/10 px-1 block";
                            } else if (line.startsWith("-")) {
                              lineCls = "text-rose-400 bg-rose-500/10 px-1 block";
                            } else if (
                              line.startsWith("@@") ||
                              line.startsWith("---") ||
                              line.startsWith("+++") ||
                              line.startsWith("Index:")
                            ) {
                              lineCls = "text-cyan-400 font-semibold block";
                            }
                            return <span key={lIdx} className={lineCls}>{line + "\n"}</span>;
                          })}
                        </code>
                      </pre>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      }
    }

    const renderUserMessageWithTags = (content: string) => {
      const parts = content.split(/(@[^\s]+)/g);
      return parts.map((part, idx) => {
        if (part.startsWith("@")) {
          const potentialPath = part.slice(1);
          const matched = Object.keys(files || {}).find(
            (f) => f === potentialPath || f.endsWith("/" + potentialPath) || f.split("/").pop() === potentialPath
          );
          if (matched) {
            return (
              <button
                key={idx}
                type="button"
                onClick={() => onOpenFile?.(matched)}
                className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.5 rounded-md bg-[#EEF3FC] text-[#3B6FD4] hover:bg-[#E0EAFC] border border-[#C8D8F8] font-mono text-[11px] underline-offset-2 hover:underline cursor-pointer transition-colors align-baseline"
                title={`Open ${matched}`}
              >
                <FileCode2 size={11} className="shrink-0" />
                <span>{part}</span>
              </button>
            );
          }
        }
        return <span key={idx}>{part}</span>;
      });
    };

    // Error detection: server error, 503 unavailable, bad request, or uncaught exception
    const isError = !isUser && (
      displayContent.toLowerCase().includes("error") ||
      displayContent.includes("503") ||
      displayContent.includes("UNAVAILABLE") ||
      displayContent.includes("Bad Request") ||
      displayContent.includes("Internal Server Error") ||
      m.id.startsWith("error-")
    );

    // If message is assistant, not streaming, and empty, render error or minimal fallback
    if (!isUser && !isStreaming && !displayContent.trim()) {
      return null;
    }

    return (
      <div key={i} className={`flex items-end gap-1.5 group/msg ${isUser ? "flex-row-reverse" : "flex-row"}`}>
        <div
          className={`max-w-[92%] text-[12.5px] leading-relaxed relative ${
            isUser
              ? isStudio
                ? "border border-[#DCE7FA] bg-white px-3 py-2 rounded-xl rounded-br-sm text-slate-900"
                : "bg-[#5E7DD5] text-white px-3 py-2 rounded-xl rounded-br-sm shadow-sm"
              : isError
              ? "bg-red-500/10 text-red-600 px-3 py-2.5 rounded-xl rounded-bl-sm border border-red-500/30 font-medium"
              : isStudio
              ? "text-slate-800 px-0.5 py-1"
              : "bg-white text-slate-900 px-3 py-2.5 rounded-xl rounded-bl-sm border border-[#DCE7FA]"
          }`}
        >
          {isUser ? (
            <div className="whitespace-pre-wrap">{renderUserMessageWithTags(m.content)}</div>
          ) : (
            <div className="prose prose-sm max-w-none [&_p]:leading-relaxed [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:mb-0.5">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  code({ node, inline, className, children, ...props }: any) {
                    const match = /language-(\w+)/.exec(className || "");
                    const codeString = String(children).replace(/\n$/, "");
                    const codeId = `msg-${i}-${codeString.slice(0, 8)}`;
                    const isDiff = isDiffContent(codeString, match?.[1]);

                    if (inline) {
                      return <code className="bg-[#EEF3FC] text-[#2E5BC0] px-1 py-0.5 rounded font-mono text-[10.5px]" {...props}>{children}</code>;
                    }

                    return (
                      <div className="relative group/code rounded-md overflow-hidden my-2 border border-border/60 bg-[#1e1e1e]">
                        <div className="flex items-center justify-between px-3 py-1.5 bg-[#2d2d2d] border-b border-white/5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[9.5px] text-gray-400 font-semibold uppercase tracking-widest">{match?.[1] || "code"}</span>
                            {isDiff ? (
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-[#5E7DD5]/25 text-[#BFDBFE] font-semibold border border-[#5E7DD5]/40">
                                Diff Patch
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => handleCopy(codeString, codeId)}
                              className="p-1 rounded bg-white/5 hover:bg-white/10 text-gray-300 flex items-center gap-1 text-[10px] transition-all cursor-pointer"
                              title="Copy"
                            >
                              {copiedId === codeId ? <><Check size={10} className="text-emerald-400" /><span className="text-emerald-400">Copied</span></> : <><Copy size={10} /><span>Copy</span></>}
                            </button>
                          </div>
                        </div>
                        <pre className="p-3 overflow-x-auto font-mono text-[11px] leading-relaxed text-gray-100 whitespace-pre">
                          <code>
                            {isDiff ? (
                              codeString.split("\n").map((line, lIdx) => {
                                let lineCls = "text-gray-200";
                                if (line.startsWith("+") || line.startsWith(">>>>>>> REPLACE") || line.startsWith("=======")) {
                                  lineCls = "text-emerald-400 bg-emerald-500/10 px-1 rounded-xs block";
                                } else if (line.startsWith("-") || line.startsWith("<<<<<<< SEARCH")) {
                                  lineCls = "text-rose-400 bg-rose-500/10 px-1 rounded-xs block";
                                }
                                return <span key={lIdx} className={lineCls}>{line + "\n"}</span>;
                              })
                            ) : (
                              codeString
                            )}
                          </code>
                        </pre>
                      </div>
                    );
                  },
                }}
              >
                {displayContent}
              </ReactMarkdown>
              {isError && !isLoading && (
                <div className="mt-2 pt-2 border-t border-red-500/20 flex items-center justify-between">
                  <span className="text-[10.5px] text-red-500/80">Request failed</span>
                  <button
                    type="button"
                    onClick={() => retryLastPrompt()}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 transition-colors cursor-pointer"
                    title="Retry last prompt"
                  >
                    <RotateCcw size={10} />
                    <span>Retry</span>
                  </button>
                </div>
              )}
              {m.planted_challenge_key && onPlantedAction && !isStreaming && (
                <div className="mt-2.5 pt-2 border-t border-border/50 flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-muted-foreground">Review this suggestion:</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onPlantedAction(m.planted_challenge_key!, "questioned");
                        setInput("Why is this approach recommended? Are there security or HTTP specification concerns?");
                      }}
                      className="px-2 py-0.5 rounded bg-[#EEF3FC] hover:bg-[#E0EAFC] text-[#3B6FD4] border border-[#C8D8F8] font-medium cursor-pointer"
                    >
                      Question
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onPlantedAction(m.planted_challenge_key!, "rejected");
                        toast.info("Marked suggestion as rejected — explain or ask for a safer alternative.");
                      }}
                      className="px-2 py-0.5 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 font-medium cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        {isUser && (
          <button
            type="button"
            onClick={() => handleEditMessage(m.content)}
            className="opacity-0 group-hover/msg:opacity-100 p-1 rounded-md text-slate-400 hover:text-[#3B6FD4] hover:bg-[#EEF3FC] transition-all cursor-pointer mb-1"
            title="Edit prompt"
          >
            <Pencil size={11} />
          </button>
        )}
        {!isUser && !isError && !isStreaming && i === messages.length - 1 && canRetry && (
          <button
            type="button"
            onClick={() => retryLastPrompt()}
            disabled={isLoading}
            className="p-1 rounded-md text-slate-400 hover:text-[#3B6FD4] hover:bg-[#EEF3FC] transition-colors cursor-pointer mb-1 disabled:opacity-40"
            title="Retry prompt"
          >
            <RotateCcw size={12} />
          </button>
        )}
      </div>
    );
  };

  const currentMode = MENTOR_MODES.find((m) => m.id === mentorMode)!;

  return (
    <div
      className={
        isStudio
          ? "mentor-glow-panel relative flex flex-col h-full min-h-0 overflow-hidden border-0 bg-[#F4F8FF]"
          : "flex flex-col h-full min-h-0 bg-background overflow-hidden relative"
      }
    >
      {isStudio && <span key={beamKey} aria-hidden="true" className="mentor-glow-beam" />}
      {/* Header */}
      {isStudio ? (
        <div className="flex flex-col gap-3 border-b border-[#E2EBFC] px-3.5 pb-3 pt-3.5 shrink-0">
          <div className="flex items-start gap-1.5">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-sm font-semibold text-slate-900">AI Mentor</span>
              <span className="text-xs text-slate-500 truncate">
                Sees {activeFile ? activeFile.split("/").pop() : "workspace"} + {Object.keys(files || {}).length} files
              </span>
            </div>
            <button
              type="button"
              onClick={handleStartNewChat}
              className="ml-auto inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
              title="Start a new conversation. Your plan is not affected."
            >
              + New chat
            </button>
            <button
              type="button"
              onClick={() => {
                setShowHistory(false);
                setShowPromptConfig((prev) => !prev);
              }}
              className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer ${showPromptConfig ? "bg-[#EEF3FC] text-[#4F6CC4]" : ""}`}
              title="Configure System & User Prompt"
            >
              <SlidersHorizontal size={14} />
              {customSystemPrompt.trim() && (
                <span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#3B6FD4]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowPromptConfig(false);
                if (!showHistory) fetchHistory();
                setShowHistory(!showHistory);
              }}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer ${showHistory ? "bg-[#EEF3FC] text-[#4F6CC4]" : ""}`}
              title="Chat history"
            >
              <Clock size={14} />
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer"
                title="Close mentor"
              >
                <X size={14} />
              </button>
            )}
          </div>
          {((checkpoints && checkpoints.length > 0) || onDiscardChanges) && (
            <div className="flex items-center gap-1.5">
              {checkpoints && checkpoints.length > 0 && onRestoreCheckpoint && (
                <select
                  onChange={(e) => {
                    if (e.target.value) {
                      onRestoreCheckpoint(e.target.value);
                      e.target.value = "";
                    }
                  }}
                  defaultValue=""
                  className="bg-white border border-slate-200 text-[11px] rounded-md px-2 py-1 text-slate-700 cursor-pointer outline-none hover:bg-[#EEF3FC] max-w-[160px] truncate"
                  title="Restore checkpoint"
                >
                  <option value="" disabled>Checkpoints ({checkpoints.length})...</option>
                  {checkpoints.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name}
                    </option>
                  ))}
                </select>
              )}
              {onDiscardChanges && (
                <button
                  onClick={onDiscardChanges}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 transition-colors cursor-pointer"
                  title="Discard recent changes and restore previous checkpoint"
                >
                  <RotateCcw size={10} /> Discard
                </button>
              )}
            </div>
          )}
          <div role="tablist" aria-label="Mentor mode" className="flex gap-0.5 rounded-[9px] bg-[#E6EEFC] p-[3px]">
            {MENTOR_MODES.map((m) => {
              const active = mentorMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setShowPromptConfig(false);
                    setMentorMode(m.id);
                  }}
                  className={`flex-1 whitespace-nowrap rounded-[7px] h-[30px] px-3 text-[13px] transition-colors cursor-pointer ${
                    active ? "bg-white font-semibold text-[#3B6FD4] shadow-sm" : "text-slate-600 hover:text-[#3B6FD4]"
                  }`}
                  title={`${m.label}: ${m.desc}`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[13px] font-semibold text-foreground">AI Mentor</span>
          {/* Checkpoints shown in the position of AI Credits */}
          {((checkpoints && checkpoints.length > 0) || onDiscardChanges) && (
            <div className="flex items-center gap-1">
              {checkpoints && checkpoints.length > 0 && onRestoreCheckpoint && (
                <select
                  onChange={(e) => {
                    if (e.target.value) {
                      onRestoreCheckpoint(e.target.value);
                      e.target.value = "";
                    }
                  }}
                  defaultValue=""
                  className="bg-muted/50 border border-border/70 text-[10.5px] rounded px-1.5 py-0.5 text-foreground cursor-pointer outline-none hover:bg-accent max-w-[130px] truncate"
                  title="Restore checkpoint"
                >
                  <option value="" disabled>Checkpoints ({checkpoints.length})...</option>
                  {checkpoints.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name}
                    </option>
                  ))}
                </select>
              )}
              {onDiscardChanges && (
                <button
                  onClick={onDiscardChanges}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-destructive/10 text-destructive hover:bg-destructive/20 transition-colors cursor-pointer"
                  title="Discard recent changes and restore previous checkpoint"
                >
                  <RotateCcw size={10} /> Discard
                </button>
              )}
            </div>
          )}
        </div>

        {/* Action icons */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={handleStartNewChat}
            className="w-6 h-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors font-bold cursor-pointer"
            title="New chat"
          >
            +
          </button>
          <button
            onClick={() => setShowPromptConfig(true)}
            className={`w-6 h-6 flex items-center justify-center rounded transition-colors cursor-pointer ${showPromptConfig ? "text-[#3B6FD4] bg-[#EEF3FC]" : "text-muted-foreground hover:text-foreground hover:bg-[#EEF3FC]"}`}
            title="Configure System & User Prompt"
          >
            <SlidersHorizontal size={13} />
          </button>
          <button
            onClick={() => {
              if (!showHistory) fetchHistory();
              setShowHistory(!showHistory);
            }}
            className={`w-6 h-6 flex items-center justify-center rounded transition-colors cursor-pointer ${showHistory ? "text-[#3B6FD4] bg-[#EEF3FC]" : "text-muted-foreground hover:text-foreground hover:bg-[#EEF3FC]"}`}
            title="Chat history"
          >
            <Clock size={13} />
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="w-6 h-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
              title="Close"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>
      )}

      {/* History or Chat Content */}
      {showPromptConfig ? (
        <div className="flex-1 flex flex-col p-4 space-y-3 overflow-y-auto">
          <div className="flex items-center justify-between pb-2 border-b border-border">
            <div>
              <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <SlidersHorizontal size={13} className="text-slate-600" />
                <span>Prompt Configuration</span>
              </h4>
              <p className="text-[11px] text-slate-500">
                Configure custom prompt overrides appended to AI context
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPromptConfig(false)}
              className="p-1 rounded hover:bg-[#EEF3FC] text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>

          <div className="space-y-1.5 flex-1 flex flex-col">
            <label className="text-[11px] font-semibold text-slate-800 flex items-center justify-between">
              <span>Custom Instructions / User Prompt Override</span>
              <span className="text-[10.5px] text-slate-500 font-normal">Appended to AI context</span>
            </label>
            <textarea
              value={customSystemPrompt}
              onChange={(e) => setCustomSystemPrompt(e.target.value)}
              placeholder="e.g. Always generate async event-driven architecture with Kafka in System Design, use Pydantic v2 schemas in FastAPI, and provide exhaustive test cases..."
              className="w-full flex-1 min-h-[140px] p-2.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#5E7DD5] focus:ring-2 focus:ring-[#5E7DD5]/15 font-mono text-slate-900 resize-none leading-relaxed"
            />
          </div>

          <div className="rounded-lg bg-white border border-slate-200 p-2.5 text-[11px] text-slate-600 space-y-1">
            <span className="font-semibold text-slate-800 flex items-center gap-1.5">
              <SlidersHorizontal size={11} className="text-slate-600" />
              AI Prompt Settings
            </span>
            <p>
              Custom prompt instructions override or refine how AI Mentor plans, implements, debugs, and answers questions.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowPromptConfig(false)}
              className="px-3 py-1 rounded-md text-xs border border-slate-200 bg-white hover:bg-[#EEF3FC] text-slate-700 hover:text-[#3B6FD4] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleSavePromptConfig(customSystemPrompt)}
              className="px-3.5 py-1 rounded-md text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white cursor-pointer shadow-xs"
            >
              Save Configuration
            </button>
          </div>
        </div>
      ) : showHistory ? (
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-1.5">
          {sessionHistory.filter((session: any) => {
            const mode = session.metadata?.mode || session.extra_params?.mode || session.mode;
            if (mode) return mode === mentorMode;
            const title = (session.title || "").toLowerCase();
            if (mentorMode === "plan") return title.includes("plan");
            if (mentorMode === "agent") return title.includes("task") || title.includes("agent") || title.includes("fix");
            if (mentorMode === "bugfix") return title.includes("fix") || title.includes("bug");
            return !title.includes("plan:") && !title.includes("task:");
          }).length === 0 ? (
            <div className="text-[12px] text-muted-foreground italic text-center pt-6">
              No past {MENTOR_MODES.find((m) => m.id === mentorMode)?.label || mentorMode} chats yet.
            </div>
          ) : (
            sessionHistory.filter((session: any) => {
              const mode = session.metadata?.mode || session.extra_params?.mode || session.mode;
              if (mode) return mode === mentorMode;
              const title = (session.title || "").toLowerCase();
              if (mentorMode === "plan") return title.includes("plan");
              if (mentorMode === "agent") return title.includes("task") || title.includes("agent") || title.includes("fix");
              if (mentorMode === "bugfix") return title.includes("fix") || title.includes("bug");
              return !title.includes("plan:") && !title.includes("task:");
            }).map((session: any) => (
              <button
                key={session.id}
                onClick={() => {
                  loadSession(session.id);
                  setShowHistory(false);
                }}
                className="w-full text-left px-3 py-2 rounded-lg border border-border/60 hover:border-primary/40 hover:bg-accent transition-all group cursor-pointer"
              >
                <div className="text-[12px] font-medium text-foreground truncate group-hover:text-primary">
                  {session.title || "Chat"}
                </div>
                <div className="flex justify-between items-center mt-1 text-[10px] text-muted-foreground">
                  <span>{new Date(session.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  <span className="bg-muted px-1.5 py-0.5 rounded-full">{session.message_count || 0} msgs</span>
                </div>
              </button>
            ))
          )}
        </div>
      ) : (
        <>
          {/* Messages container */}
          <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5" style={{ scrollBehavior: "auto" }}>

            {/* Task completion tracker for tickets */}
            {ticketTasks.length > 0 && hasAnyEval && (
              <div className="rounded-lg border border-border/60 bg-muted/20 p-2.5 space-y-1.5 mb-1">
                {ticketTasks.map((t, idx) => (
                  <div key={t.slug} className="flex items-start gap-2">
                    <div className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 text-[8px] font-bold ${t.passed === true ? "bg-emerald-500/20 text-emerald-500" : t.passed === false ? "bg-red-400/20 text-red-400" : "bg-muted text-muted-foreground"}`}>
                      {t.passed === true ? <Check size={9} /> : t.passed === false ? <X size={9} /> : idx + 1}
                    </div>
                    <span className={`text-[11px] leading-tight ${t.passed === true ? "text-emerald-600 dark:text-emerald-400 line-through" : t.passed === false ? "text-red-500 dark:text-red-400" : "text-muted-foreground"}`}>{t.title}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Empty state per mode */}
            {messages.length === 0 && !activeStream && !isLoading && !(mentorMode === "plan" && planTasks.length > 0) && (
              <div className="flex flex-col items-center justify-center h-full gap-3 text-center select-none px-4 pt-4">
                <div>
                  <p className="text-[13px] font-semibold text-foreground">{currentMode.label}</p>
                  <p className="text-[11.5px] text-muted-foreground max-w-[210px] leading-relaxed mt-1">{currentMode.desc}</p>
                </div>

                {mentorMode === "plan" && (
                  <button
                    onClick={() => {
                      setInput("Create a minimal, focused step-by-step implementation plan with 2-4 essential tasks and concise subtasks.");
                    }}
                    className="px-3 py-1.5 text-[11px] font-semibold bg-[#5E7DD5] text-white rounded-lg hover:bg-[#4F6CC4] transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Lightbulb size={12} /> Generate Minimal Plan in .yuvro-developer/plan/
                  </button>
                )}

                {mentorMode === "agent" && (
                  <button
                    onClick={() => {
                      setInput(`Write the complete implementation for ${activeFile || "the project"} to pass all requirements.`);
                    }}
                    className="px-3 py-1.5 text-[11px] font-semibold bg-[#5E7DD5] text-white rounded-lg hover:bg-[#4F6CC4] transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Zap size={12} /> Generate Solution & Review
                  </button>
                )}

                {mentorMode === "bugfix" && (
                  <div className="flex flex-col items-center gap-2.5 w-full">
                    {outputJson || consoleOutput ? (
                      <div className="w-full max-w-[300px] rounded-lg border border-[#C8D8F8] bg-white p-2.5 text-left shadow-xs">
                        <div className="text-[10px] font-semibold text-[#3B6FD4] flex items-center justify-between gap-1 mb-1">
                          <span className="flex items-center gap-1">
                            <Bug size={11} /> Test Output / Failure Context Detected
                          </span>
                          {onExecuteRun && (
                            <button
                              type="button"
                              onClick={() => onExecuteRun()}
                              disabled={isExecutingRun}
                              className="text-[9.5px] text-primary hover:underline font-mono inline-flex items-center gap-0.5 cursor-pointer"
                              title="Re-run tests"
                            >
                              <RotateCcw size={9} /> Re-run
                            </button>
                          )}
                        </div>
                        <p className="text-[9.5px] text-muted-foreground line-clamp-3 font-mono">
                          {outputJson
                            ? (typeof outputJson === "string" ? outputJson : JSON.stringify(outputJson)).slice(0, 160)
                            : consoleOutput?.split("\n").filter(Boolean).slice(-3).join("\n")}
                        </p>
                      </div>
                    ) : (
                      <div className="w-full max-w-[300px] rounded-lg border border-border/70 bg-muted/40 p-2.5 text-center shadow-xs">
                        <p className="text-[11px] text-muted-foreground">
                          No test run output or errors recorded yet.
                        </p>
                      </div>
                    )}

                    <div className="flex items-center gap-2 flex-wrap justify-center">
                      {onExecuteRun && (
                        <button
                          type="button"
                          onClick={() => onExecuteRun()}
                          disabled={isExecutingRun}
                          className="px-3 py-1.5 text-[11px] font-medium bg-muted/80 hover:bg-accent text-foreground border border-border/80 rounded-lg flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isExecutingRun ? (
                            <>
                              <Loader2 size={11} className="animate-spin text-primary" />
                              <span>Running Tests...</span>
                            </>
                          ) : (
                            <>
                              <Play size={10} className="text-emerald-500" fill="currentColor" />
                              <span>Run Tests</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={async () => {
                          if (!outputJson && !consoleOutput && onExecuteRun) {
                            try {
                              await onExecuteRun();
                            } catch (e) {
                              console.warn("Could not execute run:", e);
                            }
                          }
                          const prompt = outputJson
                            ? "Analyze the test execution output JSON, explain why the bug occurred, and provide the exact diff to fix it."
                            : consoleOutput
                            ? "Analyze the console error output, explain the bug, and provide the diff to fix it."
                            : "Analyze the current code and test failures, explain the bug, and provide the diff to fix it.";
                          sendMessage(prompt);
                        }}
                        disabled={isExecutingRun || isLoading || aiDisabled}
                        className="px-3.5 py-1.5 text-[11px] font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white rounded-lg flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        <Bug size={12} />
                        <span>{outputJson ? "Fix Bug from Output JSON" : "Diagnose & Fix Bug"}</span>
                      </button>
                    </div>
                  </div>
                )}

                {mentorMode === "ask" && (
                  <div className="flex flex-wrap gap-1.5 justify-center">
                    {(suggestedPrompts.length > 0 ? suggestedPrompts.slice(0, 3) : ["How do I start?", "Explain requirements", "Review my approach"]).map((s: string) => (
                      <button
                        key={s}
                        onClick={() => {
                          setInput(s);
                        }}
                        disabled={isLoading || aiDisabled}
                        className="px-2.5 py-1 text-[11px] font-medium text-[#3B6FD4] bg-[#EEF3FC] border border-[#C8D8F8] rounded-full hover:bg-[#E0EAFC] transition-colors disabled:opacity-40 cursor-pointer"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Active Plan Card when in Plan mode if no plan card is in messages */}
            {mentorMode === "plan" && !messages.some((m: any) => m.message_type === "assistant" && parsePlanStructure(m.content).length > 0) && planTasks.length > 0 && (
              renderPlanCard(planTasks, false, "active-plan-card")
            )}

            {/* Message list */}
            {messages.filter((m: any) => !(m.message_type === "assistant" && !m.content && isLoading && !(activeStream?.id === m.id))).map(renderMessage)}

            {/* Loading / Active Agent Activity */}
            {isLoading && !activeStream && (
              <div className="flex items-end gap-1.5">
                <div className="bg-white text-slate-600 px-3 py-2.5 rounded-xl rounded-bl-sm border border-[#DCE7FA] flex items-center gap-2.5 text-[12px] shadow-xs">
                  <div className="flex gap-0.5 shrink-0">
                    {[0, 120, 240].map((d) => (
                      <span key={d} className="w-1.5 h-1.5 rounded-full bg-[#3B6FD4] animate-bounce" style={{ animationDelay: `${d}ms` }} />
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Loader2 size={12} className="animate-spin text-[#3B6FD4] shrink-0" />
                    <span className="text-[11.5px] font-medium text-slate-800">
                      {mentorMode === "plan"
                        ? "Synthesizing requirements & structuring implementation tasks..."
                        : mentorMode === "agent"
                        ? "Writing code & generating artifacts for System Design Studio..."
                        : mentorMode === "bugfix"
                        ? "Diagnosing errors & constructing unified diff patch..."
                        : "Analyzing request & generating response..."}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Input area */}
          <div className={isStudio ? "border-t border-[#E2EBFC] px-3.5 pb-3.5 pt-2.5 shrink-0 space-y-2" : "px-3 pb-3 pt-2 border-t border-border shrink-0 space-y-2"}>
            {aiDisabled && (
              <div className="rounded-lg border border-[#C8D8F8] bg-[#EEF3FC] px-2.5 py-2 text-[11px] text-[#2E5BC0] flex items-center gap-2">
                <Lock size={13} className="shrink-0" />
                <span className="leading-snug">
                  {aiDisabledReason || "AI Assistance is disabled during Explain-Back Assessment."}
                </span>
              </div>
            )}
            {/* Plan mode target file indicator & switcher */}
            {!isStudio && mentorMode === "plan" && (
              <div className="flex items-center justify-between text-[10.5px] px-1 text-muted-foreground">
                <span className="flex items-center gap-1 font-mono truncate max-w-[210px]">
                  <FileCode2 size={11} className="text-[#3B6FD4] shrink-0" />
                  <span className="truncate">{activePlanFilePath ? activePlanFilePath.split("/").pop() : "New Plan"}</span>
                </span>
                <div className="flex items-center gap-1">
                  {activePlanFilePath && (
                    <button
                      type="button"
                      onClick={() => setActivePlanFilePath(null)}
                      className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      title="Clear selection to create a new plan"
                    >
                      + New Plan
                    </button>
                  )}
                  {Object.keys(files || {}).filter(f => (planFolder ? f.startsWith(planFolder) : f.includes(".yuvro-developer/plan/")) && f.endsWith(".md")).length > 1 && (
                    <select
                      value={activePlanFilePath || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val) {
                          setActivePlanFilePath(val);
                          if (files[val]) {
                            const parsed = parsePlanStructure(files[val]);
                            if (parsed.length > 0) setPlanTasks(parsed);
                          }
                        }
                      }}
                      className="bg-muted text-foreground text-[10px] rounded px-1 py-0.5 border border-border/60 outline-none max-w-[120px]"
                    >
                      <option value="">(Create New)</option>
                      {Object.keys(files || {})
                        .filter(f => (planFolder ? f.startsWith(planFolder) : f.includes(".yuvro-developer/plan/")) && f.endsWith(".md"))
                        .map(f => (
                          <option key={f} value={f}>
                            {f.split("/").pop()}
                          </option>
                        ))}
                    </select>
                  )}
                </div>
              </div>
            )}

            {/* Input box above mode and model selection */}
            <div className={isStudio ? "relative flex flex-col gap-2 rounded-xl border border-[#DCE7FA] bg-white p-2.5 focus-within:border-[#3B6FD4]" : "relative flex items-center"}>
              {/* @ File Tag Suggestions Autocomplete */}
              {tagMenuOpen && matchingFiles.length > 0 && (
                <div
                  ref={tagMenuRef}
                  className="absolute bottom-full mb-1.5 left-0 right-0 z-30 max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg p-1 animate-in fade-in slide-in-from-bottom-2"
                >
                  <div className="px-2 py-1 text-[10.5px] text-slate-500 border-b border-slate-100 font-semibold flex items-center justify-between">
                    <span>Tag file in context</span>
                    <span className="font-mono text-[9.5px]">↑↓ to navigate, ↵ to select</span>
                  </div>
                  <div className="space-y-0.5 mt-1">
                    {matchingFiles.map((f, idx) => {
                      const isSelected = idx === tagSelectedIndex;
                      return (
                        <div
                          key={f}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            insertTag(f);
                          }}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                            isSelected
                              ? "bg-[#EEF3FC] text-[#3B6FD4] font-medium"
                              : "text-slate-700 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
                          }`}
                        >
                          <FileCode2 size={13} className="text-[#5E7DD5]" />
                          <span className="font-mono truncate flex-1">{f}</span>
                          <span className="text-[10px] text-slate-400">
                            {files[f]?.split("\n").length || 0} lines
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {isStudio ? (
                <>
                  <textarea
                    ref={inputRef}
                    rows={3}
                    value={input}
                    onChange={handleInputChange}
                    onKeyDown={handleInputKeyDown}
                    placeholder={
                      aiDisabled
                        ? "AI assistance is disabled during Explain-Back..."
                        : mentorMode === "plan"
                        ? "Describe what to plan… type @ to tag a file"
                        : mentorMode === "agent"
                        ? "Tell the agent what to build… type @ to tag a file"
                        : mentorMode === "bugfix"
                        ? "Describe the problem, or paste the error…"
                        : "Ask about your code… type @ to tag a file"
                    }
                    className="resize-none border-0 bg-transparent text-[13px] leading-normal text-slate-900 outline-none placeholder:text-slate-400 disabled:opacity-50"
                    disabled={isLoading || aiDisabled}
                  />
                  <div className="relative flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (tagMenuOpen) {
                          setTagMenuOpen(false);
                        } else {
                          setTagMenuOpen(true);
                          setTagQuery("");
                          setTagSelectedIndex(0);
                          const inputEl = inputRef.current;
                          if (inputEl) {
                            const val = input;
                            const pos = inputEl.selectionStart ?? val.length;
                            const newVal = (pos > 0 && val[pos - 1] !== " " ? val.slice(0, pos) + " @" : val.slice(0, pos) + "@") + val.slice(pos);
                            setInput(newVal);
                            setTimeout(() => {
                              inputEl.focus();
                              inputEl.setSelectionRange(newVal.length, newVal.length);
                            }, 0);
                          }
                        }
                      }}
                      className={`flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer ${tagMenuOpen ? "bg-[#EEF3FC] text-[#3B6FD4]" : ""}`}
                      title="Tag a file (@file)"
                    >
                      <span className="text-sm">@</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseVoice(!useVoice)}
                      className={`flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer ${useVoice ? "bg-[#EEF3FC] text-[#3B6FD4]" : ""}`}
                      title="Voice input"
                    >
                      <Mic size={14} />
                    </button>

                    <div ref={modelDropdownRef} className="relative">
                      <button
                        type="button"
                        onClick={() => setModelDropdownOpen((prev) => !prev)}
                        className="ml-0.5 inline-flex h-7 max-w-[144px] items-center justify-start gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
                        aria-haspopup="listbox"
                        aria-expanded={modelDropdownOpen}
                      >
                        <span className="min-w-0 truncate">{activeAgent?.name?.replace(/\(.*\)/, "") || "Model"}</span>
                        <span className="shrink-0">▾</span>
                      </button>

                      {modelDropdownOpen && (
                        <div className="absolute bottom-9 left-0 z-30 w-64 rounded-lg border border-slate-200 bg-white p-1.5 shadow-sm space-y-1.5">
                          <div className="max-h-56 overflow-y-auto space-y-0.5">
                            {agents.map((ag) => {
                              const isSelected = ag.id === activeAgent?.id;
                              return (
                                <button
                                  key={ag.id}
                                  type="button"
                                  onClick={() => {
                                    handleSetModeAgent(mentorMode, ag.id);
                                    setModelDropdownOpen(false);
                                  }}
                                  className={`w-full flex items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer ${
                                    isSelected ? "font-semibold text-[#3B6FD4] bg-[#EEF3FC]/60" : "text-slate-700"
                                  }`}
                                >
                                  <span className="truncate">{ag.name}</span>
                                  {isSelected && <Check size={12} className="shrink-0 text-[#3B6FD4]" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      aria-pressed={byokEnabled}
                      onClick={() => {
                        const next = !byokEnabled;
                        handleToggleByok(next);
                        if (next) {
                          setByokModalInitialProvider(activeAgent?.provider || null);
                          setIsBYOKModalOpen(true);
                        }
                      }}
                      title="Bring your own API key (Claude, OpenAI, Gemini…). Uses your key instead of AI credits."
                      className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-xs font-medium transition-colors cursor-pointer ${
                        byokEnabled
                          ? "border-[#C8D8F8] bg-[#EEF3FC] text-[#3B6FD4]"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
                      }`}
                    >
                      BYOK <span className={byokEnabled ? "text-[#3B6FD4]" : "text-slate-500"}>· {byokEnabled ? "On" : "Off"}</span>
                    </button>

                    {isLoading ? (
                      <button
                        type="button"
                        onClick={stopGeneration}
                        className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 cursor-pointer"
                        title="Stop generating"
                      >
                        <Square size={12} className="fill-current" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label="Send"
                        disabled={!input.trim() || aiDisabled}
                        onClick={() => send()}
                        className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg bg-[#3B6FD4] text-[15px] text-white hover:bg-[#2E5BC0] disabled:opacity-50 cursor-pointer"
                      >
                        →
                      </button>
                    )}
                  </div>
                </>
              ) : (
              <>
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={handleInputChange}
                onKeyDown={handleInputKeyDown}
                placeholder={
                  aiDisabled
                    ? "AI assistance is disabled during Explain-Back..."
                    : mentorMode === "plan"
                    ? "Generate plan with minimal tasks... (type @ to tag files, Enter to send, Shift+Enter for newline)"
                    : mentorMode === "agent"
                      ? "Prompt agent to implement features... (type @ to tag files, Enter to send, Shift+Enter for newline)"
                      : mentorMode === "bugfix"
                        ? "Describe error or fix console issues... (type @ to tag files, Enter to send, Shift+Enter for newline)"
                        : persistenceKey?.startsWith("recruiter-")
                        ? "Ask Vitarka AI to create or refine scoring rules... (type @ to tag files, Enter to send, Shift+Enter for newline)"
                        : "Ask AI Mentor for hints or diffs... (type @ to tag files, Enter to send, Shift+Enter for newline)"
                }
                className="w-full pl-3 pr-22 py-2 text-[12px] bg-muted/40 border border-border rounded-xl focus:outline-none focus:ring-1 focus:ring-[#5E7DD5] focus:border-[#5E7DD5] text-foreground placeholder:text-muted-foreground/60 transition-all resize-none min-h-[38px] max-h-[120px] overflow-y-auto leading-relaxed disabled:opacity-50 disabled:cursor-not-allowed"
                disabled={isLoading || aiDisabled}
              />
              <div className="absolute right-1.5 flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (tagMenuOpen) {
                      setTagMenuOpen(false);
                    } else {
                      setTagMenuOpen(true);
                      setTagQuery("");
                      setTagSelectedIndex(0);
                      const inputEl = inputRef.current;
                      if (inputEl) {
                        const val = input;
                        const pos = inputEl.selectionStart ?? val.length;
                        const newVal = (pos > 0 && val[pos - 1] !== " " ? val.slice(0, pos) + " @" : val.slice(0, pos) + "@") + val.slice(pos);
                        setInput(newVal);
                        setTimeout(() => {
                          inputEl.focus();
                          inputEl.setSelectionRange(newVal.length, newVal.length);
                        }, 0);
                      }
                    }
                  }}
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${tagMenuOpen ? "text-[#3B6FD4] bg-[#EEF3FC]" : "text-muted-foreground hover:text-foreground hover:bg-[#EEF3FC]"}`}
                  title="Tag a file (@file)"
                >
                  <AtSign size={13} />
                </button>
                <button
                  onClick={() => setUseVoice(!useVoice)}
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${useVoice ? "text-[#3B6FD4] bg-[#EEF3FC]" : "text-muted-foreground hover:text-foreground hover:bg-[#EEF3FC]"}`}
                  title="Voice input"
                >
                  <Mic size={13} />
                </button>
                {isLoading ? (
                  <button
                    type="button"
                    onClick={stopGeneration}
                    className="p-1.5 rounded-lg bg-red-500/15 text-red-500 hover:bg-red-500/25 border border-red-500/30 transition-colors cursor-pointer shadow-xs flex items-center justify-center"
                    title="Stop generating"
                  >
                    <Square size={12} className="fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => send()}
                    disabled={!input.trim() || aiDisabled}
                    className="p-1.5 rounded-lg bg-[#5E7DD5] text-white disabled:opacity-40 hover:bg-[#4F6CC4] transition-colors cursor-pointer shadow-xs"
                    title="Send message"
                  >
                    <ArrowLeft size={13} className="rotate-180" />
                  </button>
                )}
              </div>
              </>
              )}
            </div>

            {/* Bottom Controls: Mode selection pills + Model selector for mode (non-studio mode) */}
            {!isStudio && (
            <div className="flex items-center gap-1.5">
              {/* Mode selection pills with prominent chosen highlight */}
              <div className="flex-1 flex items-center gap-1 p-0.5 bg-muted/60 rounded-lg border border-border/50">
                {MENTOR_MODES.map((mode) => {
                  const isCurrent = mentorMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      onClick={() => setMentorMode(mode.id)}
                      className={`flex-1 py-1.5 px-1.5 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer group/mode relative ${isCurrent
                        ? "bg-[#5E7DD5] text-white shadow-sm ring-1 ring-[#4F6CC4]/50 font-bold hover:bg-[#4F6CC4]"
                        : "text-muted-foreground hover:text-foreground hover:bg-[#EEF3FC]"
                        }`}
                      title={`${mode.label}: ${mode.desc}`}
                      aria-label={mode.label}
                    >
                      <span className="scale-110">{mode.icon}</span>
                      <span className="text-[10px] hidden sm:inline">{mode.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Model selection dropdown for current mode */}
              <div ref={modelDropdownRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setModelDropdownOpen((prev) => !prev)}
                  className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10.5px] font-medium transition-all cursor-pointer shadow-2xs max-w-[145px] border ${
                    byokEnabled
                      ? activeAgentHasByokKey
                        ? "bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 border-emerald-500/30"
                        : "bg-[#EEF3FC] hover:bg-[#E0EAFC] text-[#3B6FD4] border-[#C8D8F8]"
                      : "bg-muted/60 hover:bg-muted text-foreground border-border/60"
                  }`}
                  title={
                    byokEnabled
                      ? activeAgentHasByokKey
                        ? `BYOK ON · ${activeAgent?.name || "Auto"} (0 credits)`
                        : `BYOK ON · Add ${activeAgent?.provider?.toUpperCase() || ""} key`
                      : `Model for ${currentMode.label} mode: ${activeAgent?.name || "Auto"}`
                  }
                >
                  {byokEnabled && (
                    <Key
                      size={10}
                      className={`shrink-0 ${activeAgentHasByokKey ? "text-emerald-600" : "text-[#3B6FD4]"}`}
                    />
                  )}
                  <span className="truncate">{activeAgent?.name?.replace(/\(.*\)/, "") || "Model"}</span>
                  <ChevronDown size={10} className={`text-muted-foreground shrink-0 transition-transform ${modelDropdownOpen ? "rotate-180" : ""}`} />
                </button>

                {modelDropdownOpen && (
                  <div className="absolute right-0 bottom-full mb-1 w-72 rounded-xl bg-popover/95 backdrop-blur-md border border-border shadow-2xl z-50 p-2 space-y-2 animate-in fade-in-50 zoom-in-95">
                    {/* Header info */}
                    <div className="flex items-center justify-between text-[10px] px-1 text-muted-foreground border-b border-border/40 pb-1.5">
                      <span>Model for <strong className="text-foreground">{currentMode.label}</strong> mode:</span>
                      <span className="text-[#3B6FD4] font-medium">{currentMode.icon}</span>
                    </div>

                    {/* BYOK ON / OFF Toggle right inside Model Selector */}
                    <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-muted/60 border border-border/50">
                      <button
                        type="button"
                        onClick={() => handleToggleByok(!byokEnabled)}
                        className="flex items-center gap-1.5 text-[11px] font-medium text-foreground cursor-pointer flex-1 text-left"
                        title="Toggle Bring Your Own Key (0 platform credits)"
                      >
                        <Key size={11} className={byokEnabled ? "text-emerald-500" : "text-muted-foreground"} />
                        <span>Use Own Key (BYOK)</span>
                        <span
                          className={`ml-auto px-1.5 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider ${
                            byokEnabled
                              ? "bg-emerald-500/20 text-emerald-600"
                              : "bg-muted text-muted-foreground border border-border/60"
                          }`}
                        >
                          {byokEnabled ? "ON" : "OFF"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setByokModalInitialProvider(activeAgent?.provider || null);
                          setIsBYOKModalOpen(true);
                          setModelDropdownOpen(false);
                        }}
                        className="text-[10px] font-semibold text-[#3B6FD4] hover:underline px-1.5 py-0.5 rounded hover:bg-[#EEF3FC] transition-colors cursor-pointer shrink-0"
                      >
                        Keys
                      </button>
                    </div>

                    {/* Model List from backend AIAgents */}
                    <div className="max-h-56 overflow-y-auto space-y-0.5" style={{ scrollbarWidth: "thin" }}>
                      {agents.map((ag) => {
                        const isSelected = ag.id === (activeAgent?.id);
                        const hasKeyForAg = activeBYOKKeys.some((k) => k.provider === ag.provider);
                        return (
                          <button
                            key={ag.id}
                            type="button"
                            onClick={() => {
                              handleSetModeAgent(mentorMode, ag.id);
                              setModelDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-[11px] transition-colors text-left cursor-pointer ${isSelected
                              ? "bg-[#5E7DD5] text-white font-semibold"
                              : "hover:bg-accent text-foreground"
                              }`}
                          >
                            <div className="min-w-0 flex-1 pr-1.5">
                              <div className="truncate font-medium flex items-center gap-1.5">
                                <span className="truncate">{ag.name}</span>
                              </div>
                              {(ag.provider || ag.model_name) && (
                                <div className={`text-[9.5px] truncate ${isSelected ? "text-white/80" : "text-muted-foreground"}`}>
                                  {ag.provider ? `${ag.provider} · ` : ""}{ag.model_name || ""}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {byokEnabled && (
                                hasKeyForAg ? (
                                  <span
                                    className={`text-[9px] px-1.5 py-0.5 rounded-full font-semibold ${
                                      isSelected
                                        ? "bg-white/20 text-white"
                                        : "bg-emerald-500/15 text-emerald-600"
                                    }`}
                                  >
                                    BYOK
                                  </span>
                                ) : (
                                  <span
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setByokModalInitialProvider(ag.provider || null);
                                      setIsBYOKModalOpen(true);
                                      setModelDropdownOpen(false);
                                    }}
                                    className={`text-[9px] px-1.5 py-0.5 rounded-full font-medium underline cursor-pointer ${
                                      isSelected
                                        ? "bg-white/20 text-white"
                                        : "bg-[#EEF3FC] text-[#3B6FD4] hover:bg-[#E0EAFC]"
                                    }`}
                                    title={`Add ${ag.provider?.toUpperCase()} API key`}
                                  >
                                    + Key
                                  </span>
                                )
                              )}
                              {isSelected && <Check size={12} className="shrink-0" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
            )}
          </div>
        </>
      )}

      {/* Multi-file Review Modal (Agent Mode) */}
      <AgentReviewModal
        isOpen={reviewModalOpen}
        onClose={() => setReviewModalOpen(false)}
        changes={reviewChanges}
        explanation={reviewExplanation}
        existingFiles={files}
        onApplyAll={() => {
          if (onApplyFiles) {
            const map: Record<string, string> = {};
            for (const c of reviewChanges) {
              const orig = files[c.path] || "";
              const patched = c.isDiff ? applyDiffOrCode(orig, c.code).result : c.code;
              map[c.path] = patched;
            }
            onApplyFiles(map);
          }
          setReviewModalOpen(false);
        }}
        onApplySelected={(selectedFiles: Record<string, string>) => {
          if (onApplyFiles) onApplyFiles(selectedFiles);
          setReviewModalOpen(false);
        }}
      />

      {/* In-IDE BYOK Modal */}
      <BYOKModal
        isOpen={isBYOKModalOpen}
        onClose={() => setIsBYOKModalOpen(false)}
        agents={agents}
        initialProvider={byokModalInitialProvider}
        onKeysChanged={(savedProvider) => {
          fetchBYOKKeys();
          if (savedProvider) {
            handleToggleByok(true);
            const matched = agents.find((a) => a.provider === savedProvider);
            if (matched) {
              handleSetModeAgent(mentorMode, matched.id);
            }
          }
        }}
      />
    </div>
  );
}
export default AIMentor;

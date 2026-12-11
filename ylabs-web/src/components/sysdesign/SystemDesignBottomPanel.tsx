import React, { useState, useMemo } from "react";
import {
  ChevronDown,
  ChevronUp,
  Pencil,
  Eye,
  LayoutList,
  FileText,
  Play,
  CheckCircle2,
  Loader2,
  Sparkles,
  Code2,
  ListTodo,
  RotateCcw,
  Clock,
  AlertCircle,
} from "lucide-react";
import { MarkdownPreview } from "./MarkdownNotes";
import { parsePlanStructure, type PlanTask } from "@/components/common/ai-buddy/AIMentor";

export interface SystemDesignBottomPanelProps {
  isOpen: boolean;
  onToggle: () => void;
  activeTab: string;
  notes: Record<string, string>;
  onNotesChange: (tab: string, value: string) => void;
  planContent?: string;
  onPlanContentChange?: (content: string) => void;
  onStartPlanTask?: (task: PlanTask, subtask?: any) => void;
  taskStatuses?: Record<string, { status: "idle" | "running" | "completed" | "error"; sessionId?: string; durationMs?: number; message?: string }>;
  onTogglePlanCheckbox?: (taskNum: string, subNum?: string) => void;
  onRequestGeneratePlan?: () => void;
  planFiles?: Record<string, string>;
  activePlanFile?: string;
  onSelectPlanFile?: (path: string) => void;
  defaultSubTab?: "plan" | "notes";
  showTabsInPlanOrder?: boolean;
  onViewSession?: (sessionId: string | null, title?: string) => void;
  embedded?: boolean;
  planViewMode?: "ui" | "markdown";
  onPlanViewModeChange?: (mode: "ui" | "markdown") => void;
}

export function SystemDesignBottomPanel({
  isOpen,
  onToggle,
  activeTab,
  notes,
  onNotesChange,
  planContent = "",
  onPlanContentChange,
  onStartPlanTask,
  taskStatuses = {},
  onTogglePlanCheckbox,
  onRequestGeneratePlan,
  planFiles,
  activePlanFile,
  onSelectPlanFile,
  defaultSubTab = "plan",
  showTabsInPlanOrder = true,
  onViewSession,
  embedded = false,
  planViewMode: controlledPlanViewMode,
  onPlanViewModeChange,
}: SystemDesignBottomPanelProps) {
  const [activeSubTab, setActiveSubTab] = useState<"notes" | "plan">(defaultSubTab);
  const [notesMode, setNotesMode] = useState<"write" | "preview">("write");
  const [internalPlanViewMode, setInternalPlanViewMode] = useState<"ui" | "markdown">("ui");
  const planViewMode = controlledPlanViewMode ?? internalPlanViewMode;
  const setPlanViewMode = onPlanViewModeChange ?? setInternalPlanViewMode;
  const [panelHeight, setPanelHeight] = useState<number>(260);

  const startBottomResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = panelHeight;
    const onMove = (ev: MouseEvent) => {
      const next = startH - (ev.clientY - startY);
      setPanelHeight(Math.max(100, next));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const formatDuration = (ms?: number) => {
    if (!ms) return null;
    const sec = Math.round(ms / 1000);
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    const remSec = sec % 60;
    return `${min}m ${remSec}s`;
  };
  const currentNote = notes[activeTab] ?? "";
  const allParsedPlanTasks = useMemo(() => parsePlanStructure(planContent), [planContent]);

  // Filter tasks based on activeTab
  const filteredTasks = useMemo(() => {
    if (!allParsedPlanTasks.length) return [];
    // If the active plan file is already scoped to a specific section (e.g. .yuvro-developer/plan/hld/...)
    // or if the plan content was generated specifically for the active section, show all tasks in this plan file.
    const isPlanScopedToActiveTab =
      Boolean(activePlanFile && (
        (activeTab === "hld" && (activePlanFile.includes("/high-level-design/") || activePlanFile.includes("/hld/"))) ||
        (activeTab === "sequence" && activePlanFile.includes("/sequence")) ||
        (activeTab === "schema" && (activePlanFile.includes("/db-schema/") || activePlanFile.includes("/schema/"))) ||
        (activeTab === "api" && activePlanFile.includes("/rest-api/")) ||
        activeTab === "code"
      ));

    if (isPlanScopedToActiveTab) {
      return allParsedPlanTasks;
    }

    const tabKeywords: Record<string, string[]> = {
      hld: ["hld", "architecture", "high level", "component", "diagram"],
      sequence: ["sequence", "flow", "mermaid", "redirect", "request"],
      schema: ["schema", "dbml", "database", "table", "sql", "model", "data"],
      api: ["api", "rest", "endpoint", "contract", "http"],
    };
    const tabNumbers: Record<string, string> = {
      hld: "1",
      sequence: "2",
      schema: "3",
      api: "4",
    };
    const targetNum = tabNumbers[activeTab];
    const keywords = tabKeywords[activeTab] || [];

    const matched = allParsedPlanTasks.filter(
      (t) =>
        t.number === targetNum ||
        keywords.some((k) => t.title.toLowerCase().includes(k))
    );
    return matched.length > 0 ? matched : allParsedPlanTasks;
  }, [allParsedPlanTasks, activeTab, activePlanFile]);

  const insertSolutionTemplate = () => {
    const template = `## Approach
- High-level architecture and request flow.
- Scalability & reliability strategy.

## Assumptions
- Daily active users (DAU) & Peak QPS.
- Read-to-write ratio & data retention period.

## Trade-offs
- **Option A** vs **Option B** (e.g., SQL relational consistency vs NoSQL scale).
- Latency vs strong consistency considerations.`;
    onNotesChange(activeTab, currentNote ? `${currentNote}\n\n${template}` : template);
  };

  const renderNotesTabBtn = () => (
    <button
      key="notes"
      onClick={() => {
        setActiveSubTab("notes");
        if (!isOpen) onToggle();
      }}
      className={`inline-flex items-center gap-1.5 px-2.5 h-10 border-b-2 text-[12.5px] transition-colors cursor-pointer ${
        activeSubTab === "notes"
          ? "border-[#3B6FD4] font-semibold text-slate-900"
          : "border-transparent text-slate-500 hover:text-[#3B6FD4]"
      }`}
    >
      <FileText className="h-3 w-3" />
      <span>Your Solution — Approach, Assumptions, Trade-offs</span>
    </button>
  );

  const renderPlanTabBtn = () => (
    <button
      key="plan"
      onClick={() => {
        setActiveSubTab("plan");
        if (!isOpen) onToggle();
      }}
      className={`inline-flex items-center gap-1.5 px-2.5 h-10 border-b-2 text-[12.5px] transition-colors cursor-pointer ${
        activeSubTab === "plan"
          ? "border-[#3B6FD4] font-semibold text-slate-900"
          : "border-transparent text-slate-500 hover:text-[#3B6FD4]"
      }`}
    >
      <LayoutList className="h-3 w-3" />
      <span>AI Mentor Plan</span>
      {filteredTasks.length > 0 && (
        <span className="rounded-full bg-[#EEF3FC] border border-[#C8D8F8] text-[#3B6FD4] px-1.5 py-0.2 text-[9.5px] font-semibold">
          {filteredTasks.length}
        </span>
      )}
    </button>
  );

  return (
    <div
      style={embedded ? undefined : { height: isOpen ? `${panelHeight}px` : "40px" }}
      className={
        embedded
          ? "flex flex-1 min-h-0 flex-col bg-white overflow-hidden"
          : "flex flex-col border-t border-slate-200 bg-white shrink-0 transition-none relative"
      }
    >
      {/* Resizer Handle */}
      {!embedded && isOpen && (
        <div
          role="separator"
          onMouseDown={startBottomResize}
          className="absolute top-0 left-0 right-0 h-1.5 cursor-row-resize bg-transparent hover:bg-[#3B6FD4]/50 transition-colors z-20 -translate-y-1/2"
          title="Drag to resize bottom panel"
        />
      )}

      {/* Top Header / Bar (hidden when embedded in an outer bottom tab bar) */}
      {!embedded && (
        <div className="flex items-center justify-between border-b border-slate-200 px-3 h-10 select-none bg-white shrink-0">
          <div className="flex items-center gap-2">
            <button
              onClick={onToggle}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 hover:bg-[#EEF3FC] hover:text-[#3B6FD4] transition-colors cursor-pointer"
              aria-label="Toggle Bottom Panel"
            >
              {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
            </button>

            {/* Sub-tabs: User Solution / AI Mentor Plan */}
            <div className="flex items-center gap-1 ml-1">
              {showTabsInPlanOrder
                ? [renderPlanTabBtn(), renderNotesTabBtn()]
                : [renderNotesTabBtn(), renderPlanTabBtn()]}
            </div>
          </div>

          {/* Right side of header: quick stats & mode controls */}
          <div className="flex items-center gap-2 text-xs">
            {activeSubTab === "notes" && isOpen && (
              <div className="flex items-center gap-1.5">
                {!currentNote.trim() && (
                  <button
                    onClick={insertSolutionTemplate}
                    className="text-[11px] text-[#4F6CC4] hover:underline inline-flex items-center gap-1 font-medium mr-1 cursor-pointer"
                  >
                    Insert Template
                  </button>
                )}
                <div className="inline-flex rounded-md border border-slate-200 p-0.5 bg-white">
                  <button
                    onClick={() => setNotesMode("write")}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer ${
                      notesMode === "write" ? "bg-[#5E7DD5] text-white font-medium" : "text-slate-600 hover:text-[#4F6CC4]"
                    }`}
                  >
                    <Pencil className="h-3 w-3" />
                    Write
                  </button>
                  <button
                    onClick={() => setNotesMode("preview")}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer ${
                      notesMode === "preview" ? "bg-[#5E7DD5] text-white font-medium" : "text-slate-600 hover:text-[#4F6CC4]"
                    }`}
                  >
                    <Eye className="h-3 w-3" />
                    Preview
                  </button>
                </div>
              </div>
            )}

            {activeSubTab === "plan" && isOpen && (
              <div className="flex items-center gap-2">
                {/* Mode switch: Markdown Source vs Tasks UI (swapped position) */}
                <div className="inline-flex gap-0.5 rounded-[9px] bg-slate-100 p-[3px]">
                  <button
                    onClick={() => setPlanViewMode("markdown")}
                    className={`inline-flex items-center gap-1 rounded-[7px] h-7 px-3 text-xs cursor-pointer transition-colors ${
                      planViewMode === "markdown" ? "bg-white font-semibold text-[#3B6FD4] shadow-sm" : "text-slate-600 hover:text-[#3B6FD4]"
                    }`}
                    title="Markdown Source"
                  >
                    <Code2 className="h-3 w-3" />
                    Markdown
                  </button>
                  <button
                    onClick={() => setPlanViewMode("ui")}
                    className={`inline-flex items-center gap-1 rounded-[7px] h-7 px-3 text-xs cursor-pointer transition-colors ${
                      planViewMode === "ui" ? "bg-white font-semibold text-[#3B6FD4] shadow-sm" : "text-slate-600 hover:text-[#3B6FD4]"
                    }`}
                    title="Tasks Checklist UI"
                  >
                    <ListTodo className="h-3 w-3" />
                    Tasks
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Body (Full Width - Component Inspector Removed) */}
      {isOpen && (
        <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-background/50">
          {activeSubTab === "notes" ? (
            <div className="flex-1 min-h-0 flex flex-col">
              {notesMode === "write" ? (
                <textarea
                  value={currentNote}
                  onChange={(e) => onNotesChange(activeTab, e.target.value)}
                  spellCheck={false}
                  placeholder={`## Approach\n- High-level architecture and request flow.\n\n## Assumptions\n- Peak QPS: 10,000, 99.99% availability.\n\n## Trade-offs\n- Relational DB vs NoSQL, Async queues vs Sync HTTP.`}
                  className="min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-xs outline-none"
                />
              ) : (
                <div className="min-h-0 flex-1 overflow-auto p-3 text-xs">
                  <MarkdownPreview
                    src={currentNote}
                    empty="No solution notes written yet. Switch to Write tab to add your Approach, Assumptions & Trade-offs."
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex overflow-hidden">
              {/* Plan Files sidebar filtered strictly for the currently selected tab (hld, schema, sequence, api) */}
              {(() => {
                if (!planFiles) return null;
                const tabLower = (activeTab || "").toLowerCase();
                const relevantEntries = Object.entries(planFiles).filter(([fPath]) => {
                  const pLower = fPath.toLowerCase();
                  if (tabLower === "hld") return pLower.includes("/hld/") || pLower.includes("hld") || pLower.includes("architecture");
                  if (tabLower === "schema") return pLower.includes("/db-schema/") || pLower.includes("schema") || pLower.includes("dbml");
                  if (tabLower === "sequence") return pLower.includes("/sequence-diagram/") || pLower.includes("sequence");
                  if (tabLower === "api") return pLower.includes("/rest-api/") || pLower.includes("api");
                  if (tabLower === "code") return pLower.includes("/plan/") || pLower.includes("plan") || pLower.includes("code");
                  return pLower.includes(tabLower);
                });

                if (relevantEntries.length === 0) return null;

                return (
                  <div className="w-52 border-r bg-muted/10 shrink-0 flex flex-col min-h-0 overflow-y-auto p-1.5 space-y-0.5 text-xs">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {activeTab.toUpperCase()} Plans ({relevantEntries.length})
                    </div>
                    {relevantEntries.map(([fPath]) => {
                      const fName = fPath.split("/").pop() || fPath;
                      const isSelected = activePlanFile === fPath;
                      return (
                        <button
                          key={fPath}
                          type="button"
                          onClick={() => onSelectPlanFile?.(fPath)}
                          className={`w-full text-left px-2 py-1.5 rounded flex items-center gap-1.5 text-xs transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-[#EEF3FC] text-[#3B6FD4] font-semibold"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          }`}
                          title={fPath}
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{fName}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

              {planViewMode === "markdown" ? (
                /* Markdown Source View */
                <div className="flex-1 min-h-0 flex flex-col">
                  <textarea
                    value={planContent}
                    onChange={(e) => onPlanContentChange?.(e.target.value)}
                    spellCheck={false}
                    placeholder="# Implementation Plan&#10;&#10;## Tasks&#10;- [ ] Task 1: ..."
                    className="min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-xs outline-none border-0"
                  />
                </div>
              ) : (
                /* AI Mentor Plan Tasks View (Filtered by Active Tab) */
                <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
              {filteredTasks.length === 0 ? (
                <div className="flex flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground border border-dashed rounded-lg space-y-2">
                  <LayoutList className="h-6 w-6 text-muted-foreground/60" />
                  <div>
                    <div className="font-semibold text-foreground">
                      No Tasks for {activeTab.toUpperCase()} Yet
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5 max-w-sm">
                      Ask AI Mentor to generate a plan or add tasks for this section in the Markdown view.
                    </p>
                  </div>
                  {onRequestGeneratePlan && (
                    <button
                      onClick={onRequestGeneratePlan}
                      className="px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 mt-1 bg-[#5E7DD5] text-white hover:bg-[#4F6CC4] transition-colors cursor-pointer"
                    >
                      Generate Plan
                    </button>
                  )}
                </div>
              ) : (
                filteredTasks.map((task) => {
                  const taskInfo =
                    taskStatuses[task.id] ||
                    taskStatuses[`task-${task.number}`] ||
                    taskStatuses[task.number];
                  const taskStatus = taskInfo?.status || (task.done ? "completed" : "idle");
                  const isTaskRunning = taskStatus === "running";
                  const isTaskDone = task.done || taskStatus === "completed";
                  const isTaskFailed = taskStatus === "error";
                  const taskSessionId = taskInfo?.sessionId || task.sessionId;
                  const taskDuration = formatDuration(taskInfo?.durationMs || task.durationMs);

                  return (
                    <div
                      key={task.id}
                      className="rounded-lg border border-border/80 bg-card p-2.5 space-y-2 text-xs shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className="flex items-center gap-2 cursor-pointer flex-1 min-w-0"
                          onClick={() => onTogglePlanCheckbox?.(task.number)}
                        >
                          <div className="text-primary mt-0.5">
                            {isTaskDone ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-500 fill-emerald-500/20" />
                            ) : isTaskFailed ? (
                              <AlertCircle className="h-4 w-4 text-red-500" />
                            ) : (
                              <div className="h-3.5 w-3.5 rounded border border-muted-foreground/40 hover:border-primary transition-colors" />
                            )}
                          </div>
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span
                              className={`text-[12px] font-medium leading-tight truncate ${
                                isTaskDone ? "line-through text-muted-foreground" : isTaskFailed ? "text-red-500 font-semibold" : "text-foreground"
                              }`}
                            >
                              Task {task.number}: {task.title}
                            </span>
                            {taskDuration && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground px-1.5 py-0.2 rounded bg-muted/60 font-mono">
                                <Clock className="h-2.5 w-2.5" />
                                {taskDuration}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {taskSessionId && onViewSession && (
                            <button
                              type="button"
                              onClick={() => onViewSession(taskSessionId, `Task ${task.number}: ${task.title}`)}
                              className="px-2 py-0.5 rounded text-[10.5px] font-medium bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                              title="View agent chat session"
                            >
                              View session
                            </button>
                          )}
                          {isTaskFailed && onStartPlanTask && (
                            <button
                              type="button"
                              onClick={() => onStartPlanTask(task)}
                              className="px-2 py-0.5 rounded text-[10.5px] font-medium bg-red-500/15 text-red-500 hover:bg-red-500/25 border border-red-500/30 inline-flex items-center gap-1 transition-colors cursor-pointer"
                              title="Retry failed task"
                            >
                              <RotateCcw className="h-2.5 w-2.5" />
                              <span>Retry</span>
                            </button>
                          )}
                          {onStartPlanTask && !isTaskFailed && (
                            <button
                              onClick={() => onStartPlanTask(task)}
                              disabled={isTaskRunning}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                                isTaskDone
                                  ? "bg-slate-100 text-slate-600 hover:bg-slate-200"
                                  : isTaskRunning
                                  ? "bg-[#EEF3FC] text-[#3B6FD4] border border-[#C8D8F8]"
                                  : "bg-[#5E7DD5] text-white hover:bg-[#4F6CC4] shadow-xs"
                              }`}
                            >
                              {isTaskRunning ? (
                                <>
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  <span>Running...</span>
                                </>
                              ) : (
                                <>
                                  <Play className="h-2.5 w-2.5" fill="currentColor" />
                                  <span>{isTaskDone ? "Re-run task" : "Start task"}</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Subtasks */}
                      {task.subtasks && task.subtasks.length > 0 && (
                        <div className="pl-5 space-y-1.5 border-l border-border/60 ml-2">
                          {task.subtasks.map((sub) => {
                            const subInfo =
                              taskStatuses[sub.id] ||
                              taskStatuses[`${task.number}.${sub.number}`] ||
                              taskStatuses[sub.number];
                            const subStatus = subInfo?.status || (sub.done ? "completed" : "idle");
                            const isSubRunning =
                              subStatus === "running" ||
                              (isTaskRunning && subStatus !== "completed" && subStatus !== "error");
                            const isSubDone =
                              sub.done || subStatus === "completed" || (isTaskDone && subStatus !== "error");
                            const isSubFailed = subStatus === "error";
                            const subSessionId = subInfo?.sessionId || sub.sessionId || taskSessionId;
                            const subDuration = formatDuration(subInfo?.durationMs || sub.durationMs);

                            return (
                              <div key={sub.id} className="flex items-center justify-between gap-2 text-xs">
                                <div
                                  className="flex items-center gap-1.5 cursor-pointer flex-1 min-w-0"
                                  onClick={() => onTogglePlanCheckbox?.(task.number, sub.number)}
                                >
                                  <div className="text-primary">
                                    {isSubDone ? (
                                      <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                                    ) : isSubFailed ? (
                                      <AlertCircle className="h-3 w-3 text-red-500" />
                                    ) : (
                                      <div className="h-3 w-3 rounded border border-muted-foreground/40 hover:border-primary transition-colors" />
                                    )}
                                  </div>
                                  <span
                                    className={`text-[11px] truncate ${
                                      isSubDone ? "line-through text-muted-foreground" : isSubFailed ? "text-red-500 font-medium" : "text-foreground"
                                    }`}
                                  >
                                    {sub.number} {sub.text}
                                  </span>
                                  {subDuration && (
                                    <span className="inline-flex items-center gap-0.5 text-[9.5px] text-muted-foreground px-1 py-0.2 rounded bg-muted/50 font-mono shrink-0">
                                      <Clock className="h-2 w-2" />
                                      {subDuration}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {subSessionId && onViewSession && (
                                    <button
                                      type="button"
                                      onClick={() => onViewSession(subSessionId, `${task.number}.${sub.number}: ${sub.text}`)}
                                      className="px-1.5 py-0.5 rounded text-[10px] text-muted-foreground hover:text-foreground bg-muted/60 hover:bg-muted cursor-pointer"
                                      title="View agent chat session"
                                    >
                                      View session
                                    </button>
                                  )}
                                  {isSubFailed && onStartPlanTask && (
                                    <button
                                      type="button"
                                      onClick={() => onStartPlanTask(task, sub)}
                                      className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-500/15 text-red-500 hover:bg-red-500/25 border border-red-500/30 inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                                      title="Retry failed subtask"
                                    >
                                      <RotateCcw className="h-2 w-2" />
                                      <span>Retry</span>
                                    </button>
                                  )}
                                  {onStartPlanTask && !isSubFailed && (
                                    <button
                                      onClick={() => onStartPlanTask(task, sub)}
                                      disabled={isSubRunning}
                                      className={`px-2 py-0.5 rounded text-[10px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                        isSubDone
                                          ? "bg-slate-100 text-slate-600 hover:bg-slate-200"
                                          : isSubRunning
                                          ? "bg-[#EEF3FC] text-[#3B6FD4] border border-[#C8D8F8]"
                                          : "bg-[#EEF3FC] text-[#3B6FD4] border border-[#C8D8F8] hover:bg-[#5E7DD5] hover:text-white"
                                      }`}
                                    >
                                      {isSubRunning ? (
                                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                      ) : isSubDone ? (
                                        <RotateCcw className="h-2 w-2" />
                                      ) : (
                                        <Play className="h-2 w-2" fill="currentColor" />
                                      )}
                                      <span>{isSubDone ? "Re-run" : isSubRunning ? "Running..." : "Run sub task"}</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

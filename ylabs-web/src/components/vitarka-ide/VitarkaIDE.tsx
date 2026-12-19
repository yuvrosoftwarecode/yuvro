import React, { useState, useMemo, useRef, useCallback, useEffect } from "react";
import { toast } from "sonner";
import { TicketIDE } from "./TicketIDE";
import { useAuth } from "@/lib/auth";
import restApiAuthUtil from "@/utils/RestApiAuthUtil";
import { GitHubRepoModal, type GitHubRepoMeta } from "@/components/common/GitHubRepoModal";
import {
  VITARKA_PROJECT_TEMPLATES,
  type ProjectTemplate,
  type QuestionCategory,
} from "./projectTemplates";
import {
  FolderPlus,
  Sparkles,
  ChevronDown,
  Layers,
  Cpu,
  Database,
  X,
  ArrowRight,
  Code2,
  FolderKanban,
  Check,
  Trash2,
  Plus,
  GitBranch,
  Github,
  FileText,
  FileCode2,
  Download,
  Boxes,
  ExternalLink,
} from "lucide-react";
import type { AIGatewayAfterResponsePayload } from "@/components/common/ai-buddy/useAIChat";
import {
  isSessionActiveBuild,
  vibeEvaluationService,
  type VibeBehaviouralEventType,
  type VibeEvaluationReport,
  type VibeExplainBackBundle,
  type VibeSession,
} from "@/services/vibeEvaluationService";
import {
  VibeEndConfirmDialog,
  VibeExplainBackModal,
  VibeHeaderControls,
  VibeReportModal,
} from "./VibeEvaluationPanel";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";

export interface UserSavedProject {
  id: string;
  backendId?: string;
  name: string;
  appName: string;
  framework: string;
  tag: string;
  category: QuestionCategory;
  createdAt: string;
  updatedAt?: string;
  templateId: string;
  primaryFile?: string;
  startupCommand?: string;
  testCommand?: string;
  gitUrl?: string;
  branch?: string;
  fileCount?: number;
  githubRepoName?: string;
  githubRepoUrl?: string;
  githubBranch?: string;
  lastCommittedAt?: string;
}

const CATEGORIES: Array<{
  id: QuestionCategory;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}> = [
  {
    id: "project",
    label: "Python Framework",
    shortLabel: "Python Framework",
    icon: Layers,
    description: "Full-stack Python frameworks: Flask, FastAPI, and Django with base scaffolding and workspace runners",
  },
  {
    id: "dsa",
    label: "Data Structures",
    shortLabel: "DataStructures",
    icon: Cpu,
    description: "Algorithmic challenges and data structures with automated input/output test suites",
  },
  {
    id: "database",
    label: "SQL",
    shortLabel: "SQL",
    icon: Database,
    description: "Relational database querying & schema design against live SQL engines",
  },
];

function buildTemplateFromSavedProject(
  proj: UserSavedProject,
  savedFiles?: Record<string, string> | null
): ProjectTemplate {
  const matchingTemplate =
    VITARKA_PROJECT_TEMPLATES.find((t) => t.id === proj.templateId) ||
    VITARKA_PROJECT_TEMPLATES[0];

  if (proj.templateId === "git") {
    return {
      id: proj.id,
      name: proj.name,
      description: proj.gitUrl
        ? `Git repository cloned from ${proj.gitUrl}`
        : "Git repository workspace",
      category: proj.category || "project",
      tag: proj.tag || "git",
      file: proj.primaryFile || "main.py",
      startupCommand: proj.startupCommand || `python ${proj.primaryFile || "main.py"}`,
      testCommand: proj.testCommand || "pytest",
      files: savedFiles || {},
    };
  }

  return {
    ...matchingTemplate,
    id: proj.id,
    name: proj.name,
    file: proj.primaryFile || matchingTemplate.file,
    category: proj.category || matchingTemplate.category,
    tag: proj.tag || matchingTemplate.tag,
    startupCommand: proj.startupCommand ?? matchingTemplate.startupCommand,
    testCommand: proj.testCommand ?? matchingTemplate.testCommand,
    files: savedFiles || matchingTemplate.files,
  };
}

export function VitarkaIDE({
  defaultTemplateId = "flask",
  headerActions,
}: {
  defaultTemplateId?: string;
  headerActions?: React.ReactNode;
}) {
  const { user, isLoading: authLoading } = useAuth();

  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      return new URLSearchParams(window.location.search).get("project") || null;
    }
    return null;
  });

  const selectTemplateId = useCallback((projId: string | null) => {
    setSelectedTemplateId(projId);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (projId) {
        url.searchParams.set("project", projId);
      } else {
        url.searchParams.delete("project");
      }
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    }
  }, []);

  const [existingProjects, setExistingProjects] = useState<UserSavedProject[]>([]);
  const existingProjectsRef = useRef<UserSavedProject[]>([]);
  existingProjectsRef.current = existingProjects;

  const activeSavedProject = useMemo(() => {
    if (!selectedTemplateId) return null;
    return existingProjects.find((p) => p.id === selectedTemplateId) || null;
  }, [selectedTemplateId, existingProjects]);

  const activeTemplate = useMemo(() => {
    if (!selectedTemplateId) return null;
    const builtIn = VITARKA_PROJECT_TEMPLATES.find((t) => t.id === selectedTemplateId);
    if (builtIn) return builtIn;
    if (activeSavedProject) {
      return buildTemplateFromSavedProject(activeSavedProject);
    }
    return null;
    // Intentionally depend on stable identity fields rather than updatedAt
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedTemplateId,
    activeSavedProject?.id,
    activeSavedProject?.name,
    activeSavedProject?.templateId,
    activeSavedProject?.primaryFile,
    activeSavedProject?.category,
    activeSavedProject?.tag,
  ]);

  const [activeCategory, setActiveCategory] = useState<QuestionCategory>(
    activeTemplate?.category || "project"
  );

  const [activeFilePath, setActiveFilePath] = useState<string>("");

  const [activeModalTab, setActiveModalTab] = useState<"new" | "existing" | "git">("new");
  const [gitRepoUrl, setGitRepoUrl] = useState("");
  const [gitBranch, setGitBranch] = useState("main");
  const [gitError, setGitError] = useState("");
  const [isCloning, setIsCloning] = useState(false);

  const mapBackendRowToProject = useCallback((row: any): { proj: UserSavedProject; files: Record<string, string> } | null => {
    const key = row?.project_key || row?.id;
    if (!key) return null;
    const dbFiles = row.files && typeof row.files === "object" ? row.files : {};
    return {
      proj: {
        id: String(key),
        backendId: row.id ? String(row.id) : undefined,
        name: row.name || String(key),
        appName: row.app_name || row.name || String(key),
        framework: row.framework || "",
        tag: row.tag || "project",
        category: (row.category || "project") as QuestionCategory,
        createdAt: row.created_at || new Date().toISOString(),
        updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
        templateId: row.template_id || "flask",
        primaryFile: row.primary_file || "",
        startupCommand: row.startup_command ?? "",
        testCommand: row.test_command ?? "",
        githubRepoName: row.github_repo_name || "",
        githubRepoUrl: row.github_repo_url || "",
        githubBranch: row.github_branch || "main",
        fileCount: Object.keys(dbFiles).filter((k) => !k.endsWith("/.gitkeep")).length,
      },
      files: dbFiles,
    };
  }, []);

  const syncProjectToDb = useCallback(
    async (proj: UserSavedProject, files: Record<string, string>) => {
      if (!user) return null;
      try {
        const res = await restApiAuthUtil.post<any>("/lab/vitarka-projects/", {
          project_key: proj.id,
          name: proj.name,
          app_name: proj.appName,
          framework: proj.framework,
          tag: proj.tag,
          category: proj.category,
          template_id: proj.templateId,
          primary_file: proj.primaryFile || "",
          startup_command: proj.startupCommand || "",
          test_command: proj.testCommand || "",
          files,
          github_repo_name: proj.githubRepoName || "",
          github_repo_url: proj.githubRepoUrl || "",
          github_branch: proj.githubBranch || proj.branch || "main",
        });
        if (res?.id) {
          setExistingProjects((prev) =>
            prev.map((p) =>
              p.id === proj.id
                ? { ...p, backendId: String(res.id), updatedAt: res.updated_at || p.updatedAt }
                : p,
            ),
          );
        }
        return res;
      } catch {
        return null;
      }
    },
    [user],
  );

  // Remove any legacy browser storage keys on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const legacyPrefixes = [
        "yuvro_vitarka_ide_active_template",
        "yuvro_vitarka_ide_saved_files",
        "yuvro_vitarka_ide_user_projects",
      ];
      for (const prefix of legacyPrefixes) {
        localStorage.removeItem(prefix);
      }
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.startsWith("yuvro_vitarka_ide_saved_files_") ||
            k.startsWith("yuvro_unpushed_code_vitarka-") ||
            k.startsWith("elapsed_vitarka-"))
        ) {
          localStorage.removeItem(k);
        }
      }
    } catch {}
  }, []);

  // Load projects & active workspace directly from backend (zero client cache)
  const hasSyncedDbRef = useRef<string | null>(null);
  const [workspaceSyncVersion, setWorkspaceSyncVersion] = useState(0);

  const fetchProjectsFromBackend = useCallback(async (): Promise<{
    projects: UserSavedProject[];
    filesByKey: Record<string, Record<string, string>>;
  }> => {
    if (!user?.id) return { projects: [], filesByKey: {} };
    const res = await restApiAuthUtil.get<any>("/lab/vitarka-projects/");
    const rows = Array.isArray(res) ? res : res?.results || [];
    const filesByKey: Record<string, Record<string, string>> = {};
    const mapped: UserSavedProject[] = [];

    if (Array.isArray(rows)) {
      for (const row of rows) {
        const parsed = mapBackendRowToProject(row);
        if (!parsed) continue;
        mapped.push(parsed.proj);
        filesByKey[parsed.proj.id] = parsed.files;
      }
    }

    mapped.sort((a, b) => {
      const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return tb - ta;
    });

    setExistingProjects(mapped);
    return { projects: mapped, filesByKey };
  }, [user?.id, mapBackendRowToProject]);

  useEffect(() => {
    if (!user?.id) {
      hasSyncedDbRef.current = null;
      if (!authLoading) {
        setExistingProjects([]);
        if (selectedTemplateId && !existingProjectsRef.current.some((p) => p.id === selectedTemplateId)) {
          selectTemplateId(null);
          setProjectFiles({});
        }
      }
      return;
    }
    if (hasSyncedDbRef.current === String(user.id)) return;
    hasSyncedDbRef.current = String(user.id);

    let alive = true;
    fetchProjectsFromBackend()
      .then(async ({ projects, filesByKey }) => {
        if (!alive) return;

        const requestedProjectId =
          (typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("project")
            : null) || selectedTemplateId;

        if (!requestedProjectId) return;

        let ownedRow: any = null;
        try {
          ownedRow = await restApiAuthUtil.get<any>("/lab/vitarka-projects/by-key/", {
            params: { project_key: requestedProjectId },
          });
        } catch {
          ownedRow = null;
        }
        if (!alive) return;

        const targetProj = ownedRow?.project_key
          ? projects.find((p) => p.id === ownedRow.project_key) ||
            mapBackendRowToProject(ownedRow)?.proj ||
            null
          : null;

        if (!targetProj) {
          selectTemplateId(null);
          setProjectFiles({});
          lastPersistedRef.current = "";
          toast.error("Project not found or you do not have access to it.");
          return;
        }

        const ownedFiles =
          (ownedRow?.files && typeof ownedRow.files === "object" ? ownedRow.files : null) ||
          filesByKey[targetProj.id] ||
          {};
        const withPlan = ensurePlanFile(ownedFiles);
        lastPersistedRef.current = `${targetProj.id}:${JSON.stringify(withPlan)}`;
        selectTemplateId(targetProj.id);
        setActiveCategory(targetProj.category);
        setProjectFiles(withPlan);
        setWorkspaceSyncVersion((v) => v + 1);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, authLoading]);

  const saveProjectToHistory = (proj: UserSavedProject) => {
    setExistingProjects((prev) => {
      const filtered = prev.filter((p) => p.id !== proj.id);
      return [proj, ...filtered];
    });
  };

  const handleDeleteProject = async (projId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (user) {
      try {
        await restApiAuthUtil.post("/lab/vitarka-projects/delete-by-key/", { project_key: projId });
      } catch {
        toast.error("Failed to delete project from backend.");
        return;
      }
    }
    setExistingProjects((prev) => prev.filter((p) => p.id !== projId));
    if (selectedTemplateId === projId) {
      selectTemplateId(null);
      setProjectFiles({});
      setActiveFilePath("");
      lastPersistedRef.current = "";
    }
    toast.success("Deleted project");
  };

  const handleOpenExistingProject = async (proj: UserSavedProject) => {
    let targetProj = proj;
    let backendFiles: Record<string, string> | null = null;
    if (user) {
      try {
        if (proj.backendId) {
          const row = await restApiAuthUtil.get<any>(`/lab/vitarka-projects/${proj.backendId}/`);
          const parsed = mapBackendRowToProject(row);
          if (parsed) {
            targetProj = parsed.proj;
            backendFiles = parsed.files;
          }
        } else {
          const { projects, filesByKey } = await fetchProjectsFromBackend();
          const found = projects.find((p) => p.id === proj.id);
          if (found) {
            targetProj = found;
            backendFiles = filesByKey[found.id] || null;
          }
        }
      } catch {
        toast.error("Failed to load project from backend.");
        return;
      }
    }

    const restoredTpl = buildTemplateFromSavedProject(targetProj, backendFiles || {});
    const filesWithPlan = ensurePlanFile(restoredTpl.files);

    handleSelectTemplate(restoredTpl, filesWithPlan);
    setWorkspaceSyncVersion((v) => v + 1);
    setIsModalOpen(false);
    // Touch updated_at on backend so this remains the active project across reloads
    syncProjectToDb(targetProj, filesWithPlan);
    toast.success(`Loaded project "${targetProj.appName || targetProj.name}"`);
  };

  // Do not auto-create empty V1 plan files when opening or creating a project;
  // V1 is created only when the candidate explicitly requests a plan from AI Mentor.
  const ensurePlanFile = (files: Record<string, string>): Record<string, string> => files;

  const [projectFiles, setProjectFiles] = useState<Record<string, string>>({});

  const lastPersistedRef = useRef<string>("");
  const dbSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [appName, setAppName] = useState("");
  const [selectedTemplateForCreation, setSelectedTemplateForCreation] = useState<ProjectTemplate | null>(() => {
    return VITARKA_PROJECT_TEMPLATES.find((t) => t.id === defaultTemplateId) || VITARKA_PROJECT_TEMPLATES[0];
  });
  const [nameError, setNameError] = useState("");

  // GitHub Repo Creation & Push Modal State
  const [isGithubModalOpen, setIsGithubModalOpen] = useState(false);

  // YLabs Vibe Coding Evaluation Engine state
  const [vibeSession, setVibeSession] = useState<VibeSession | null>(null);
  const [vibeReport, setVibeReport] = useState<VibeEvaluationReport | null>(null);
  const [projectReports, setProjectReports] = useState<VibeEvaluationReport[]>([]);
  const [explainBackBundle, setExplainBackBundle] = useState<VibeExplainBackBundle | null>(null);
  const [isStartingEval, setIsStartingEval] = useState(false);
  const [isEndingEval, setIsEndingEval] = useState(false);
  const [isScoringEval, setIsScoringEval] = useState(false);
  const [isStartingExplainBack, setIsStartingExplainBack] = useState(false);
  const [isEndConfirmOpen, setIsEndConfirmOpen] = useState(false);
  const [isExplainBackOpen, setIsExplainBackOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [pendingEventsCount, setPendingEventsCount] = useState(0);
  const [unreconciledEventsCount, setUnreconciledEventsCount] = useState(0);

  // Restore active session and project-level evaluation history from backend on mount / project switch
  useEffect(() => {
    const projectKey = activeTemplate?.id;
    setVibeSession(null);
    setVibeReport(null);
    setProjectReports([]);
    setExplainBackBundle(null);
    if (!user || !projectKey) {
      return;
    }
    let alive = true;
    vibeEvaluationService
      .getActiveSession(projectKey, activeSavedProject?.backendId)
      .then(async (res) => {
        if (!alive) return;
        const sess = res.session;
        const reports = res.project_reports || [];
        setVibeSession(sess);
        setProjectReports(reports);
        setVibeReport(sess?.report || res.latest_project_report || reports[0] || null);
        setExplainBackBundle(res.explain_back_bundle || null);

        if (sess && isSessionActiveBuild(sess)) {
          vibeEvaluationService.flushPendingEvents(sess.id).catch(() => {});
        } else if (sess?.phase === "explain_back" || sess?.status === "EXPLAIN_BACK") {
          setIsExplainBackOpen(true);
        } else if (sess?.status === "SCORING" || sess?.status === "ENDING") {
          if (sess.scoring_status !== "FAILED") {
            setIsScoringEval(true);
            vibeEvaluationService
              .retryScoring(sess.id, { files: projectFiles })
              .then((completed) => {
                if (!alive || !completed.report) return;
                setVibeSession(completed.session);
                setVibeReport(completed.report);
                setProjectReports((prev) => [
                  completed.report!,
                  ...prev.filter((r) => r.id !== completed.report!.id),
                ]);
                setIsReportModalOpen(true);
              })
              .catch((err: any) => {
                if (!alive) return;
                const details = err?.details || err?.response?.data || {};
                if (details?.session) {
                  setVibeSession(details.session);
                } else {
                  setVibeSession((prev) =>
                    prev ? { ...prev, status: "SCORING", scoring_status: "FAILED" } : prev,
                  );
                }
              })
              .finally(() => {
                if (alive) setIsScoringEval(false);
              });
          }
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, activeTemplate?.id]);

  // Flush queued background events when browser comes back online & keep outbox count synced
  useEffect(() => {
    const sid = vibeSession?.id;
    if (!sid) {
      setPendingEventsCount(0);
      return;
    }
    setPendingEventsCount(vibeEvaluationService.getPendingEventsCount(sid));
    setUnreconciledEventsCount(vibeEvaluationService.getUnreconciledEventsCount(sid));
    const unsub = vibeEvaluationService.onOutboxChange((changedId) => {
      if (changedId === sid) {
        setPendingEventsCount(vibeEvaluationService.getPendingEventsCount(sid));
        setUnreconciledEventsCount(vibeEvaluationService.getUnreconciledEventsCount(sid));
      }
    });
    const handleOnline = () => {
      if (isSessionActiveBuild(vibeSession)) {
        vibeEvaluationService.flushPendingEvents(sid).catch(() => {});
      }
    };
    window.addEventListener("online", handleOnline);
    return () => {
      unsub();
      window.removeEventListener("online", handleOnline);
    };
  }, [vibeSession?.id, vibeSession?.status]);

  // Poll durable backend scoring worker while status === "SCORING" and not FAILED
  useEffect(() => {
    const sid = vibeSession?.id;
    const projectKey = activeTemplate?.id;
    if (!sid || !projectKey) return;
    if (vibeSession?.status !== "SCORING" || vibeSession?.scoring_status === "FAILED") return;

    let alive = true;
    const interval = setInterval(async () => {
      try {
        const res = await vibeEvaluationService.getActiveSession(
          projectKey,
          activeSavedProject?.backendId,
        );
        if (!alive || !res.session) return;
        setVibeSession(res.session);
        if (res.session.status === "COMPLETED" && res.session.report) {
          setVibeReport(res.session.report);
          setProjectReports(
            res.project_reports?.length
              ? res.project_reports
              : [res.session.report],
          );
          setIsScoringEval(false);
          setIsReportModalOpen(true);
          toast.success("Project Vibe Coding evaluation scored and report saved.");
        } else if (res.session.scoring_status === "FAILED") {
          setIsScoringEval(false);
          toast.error(
            res.session.scoring_error ||
              "Fixed AI Judge is temporarily unavailable. Click Retry to generate your report.",
          );
        }
      } catch {
        // Keep polling transiently
      }
    }, 2500);

    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [
    vibeSession?.id,
    vibeSession?.status,
    vibeSession?.scoring_status,
    activeTemplate?.id,
    activeSavedProject?.backendId,
  ]);

  const handleStartEvaluation = async () => {
    if (isStartingEval) return;
    if (!user) {
      toast.error("Please sign in to start an evaluation.");
      return;
    }
    if (!activeTemplate) {
      toast.info("Create or open a project first to start evaluation.");
      setActiveModalTab("new");
      setIsModalOpen(true);
      return;
    }

    setIsStartingEval(true);
    try {
      const res = await vibeEvaluationService.startSession({
        project_key: activeTemplate.id,
        project_id: activeSavedProject?.backendId,
        project_name: activeSavedProject?.name || activeTemplate.name,
        framework: activeSavedProject?.framework || activeTemplate.tag || "",
        challenge_key: "vitarka-custom-v1",
        files: projectFiles,
      });
      setVibeSession(res.session);
      setVibeReport(res.session.report || null);
      setExplainBackBundle(null);
      if (res.resumed) {
        toast.info("Resumed active Vibe Coding Evaluation session.");
      } else {
        const attemptNum = res.session.attempt_number || 1;
        toast.success(
          attemptNum > 1
            ? `Evaluation Attempt #${attemptNum} started for this project.`
            : "Vibe Coding Evaluation started. Develop normally — tracking is active in the background.",
        );
      }
    } catch (err: any) {
      const errData = err?.response?.data || err?.data || {};
      const msg = errData?.message || errData?.error || err?.message || "Failed to start evaluation.";
      toast.error(msg);
    } finally {
      setIsStartingEval(false);
    }
  };

  const applyScoringSuccess = (res: { session: VibeSession; report?: VibeEvaluationReport }) => {
    setVibeSession(res.session);
    if (res.report) {
      setVibeReport(res.report);
      setProjectReports((prev) => [
        res.report!,
        ...prev.filter((r) => r.id !== res.report!.id),
      ]);
      setIsReportModalOpen(true);
      toast.success("Project Vibe Coding evaluation scored and report saved.");
    }
  };

  const applyScoringFailure = (err: any) => {
    const errData = err?.details || err?.response?.data || err?.data || {};
    if (errData?.session) {
      setVibeSession(errData.session);
    } else {
      setVibeSession((prev) =>
        prev
          ? {
              ...prev,
              status: "SCORING",
              scoring_status: "FAILED",
              scoring_error: errData?.scoring_error || err?.message || "Scoring failed.",
            }
          : prev,
      );
    }
    const msg =
      errData?.message ||
      err?.message ||
      "Fixed AI Judge is temporarily unavailable. Click Retry Scoring to generate your report.";
    toast.error(msg);
  };

  const handleConfirmEndEvaluation = async () => {
    if (!vibeSession?.id || isEndingEval) return;
    setIsEndingEval(true);
    setIsScoringEval(true);
    try {
      const res = await vibeEvaluationService.endEvaluation(vibeSession.id, projectFiles);
      setIsEndConfirmOpen(false);
      if (res.report) {
        applyScoringSuccess(res);
      } else if (res.session) {
        setVibeSession(res.session);
        toast.info(res.message || "Scoring is in progress.");
      }
    } catch (err: any) {
      setIsEndConfirmOpen(false);
      applyScoringFailure(err);
    } finally {
      setIsEndingEval(false);
      setIsScoringEval(false);
    }
  };

  const handleRetryScoring = async () => {
    if (!vibeSession?.id || isScoringEval) return;
    setIsScoringEval(true);
    try {
      const res = await vibeEvaluationService.retryScoring(vibeSession.id, { files: projectFiles });
      if (res.report) {
        applyScoringSuccess(res);
      } else if (res.session) {
        setVibeSession(res.session);
      }
    } catch (err: any) {
      applyScoringFailure(err);
    } finally {
      setIsScoringEval(false);
    }
  };

  const handleStartOptionalExplainBack = async () => {
    if (!vibeSession?.id || isStartingExplainBack) return;
    setIsStartingExplainBack(true);
    try {
      const bundle = await vibeEvaluationService.startExplainBack(vibeSession.id, projectFiles);
      if (bundle.session) {
        setVibeSession(bundle.session);
      } else {
        setVibeSession((prev) =>
          prev
            ? {
                ...prev,
                phase: "explain_back",
                explain_back_started_at: bundle.started_at,
                explain_back_deadline_at: bundle.deadline_at,
              }
            : prev,
        );
      }
      setExplainBackBundle(bundle);
      setIsReportModalOpen(false);
      setIsExplainBackOpen(true);
      toast.info("Optional Explain-Back started (8 minutes, AI disabled). Your primary score remains unchanged.");
    } catch (err: any) {
      const errData = err?.details || err?.response?.data || {};
      toast.error(errData?.message || err?.message || "Could not start Explain-Back.");
    } finally {
      setIsStartingExplainBack(false);
    }
  };

  const handleSubmitExplainBack = async ({
    answers,
    autoSubmitted,
  }: {
    answers: Array<{ id: string; prompt: string; answer: string }>;
    autoSubmitted: boolean;
  }) => {
    if (!vibeSession?.id || !explainBackBundle) return;
    const res = await vibeEvaluationService.submitExplainBack(vibeSession.id, {
      questions: explainBackBundle.questions,
      answers,
      modification_task: explainBackBundle.modification_task,
      files: projectFiles,
      auto_submitted: autoSubmitted,
    });
    setVibeSession((prev) =>
      prev
        ? {
            ...prev,
            phase: "submitted",
            explain_back: res?.explain_back || prev.explain_back,
          }
        : prev,
    );
    if (res?.report) {
      setVibeReport(res.report);
    }
    setIsExplainBackOpen(false);
    setIsReportModalOpen(true);
    toast.success("Optional Explain-Back recorded separately against this project attempt.");
  };

  const handleIdeEvent = useCallback(
    (eventType: VibeBehaviouralEventType, metadata?: Record<string, any>) => {
      if (!vibeSession?.id || !isSessionActiveBuild(vibeSession)) return;
      vibeEvaluationService
        .recordEvent(
          vibeSession.id,
          eventType,
          metadata || {},
          vibeSession.phase,
          activeTemplate?.id,
        )
        .catch(() => {});
    },
    [vibeSession?.id, vibeSession?.status, vibeSession?.phase, activeTemplate?.id],
  );

  const handleBeforeAiSend = useCallback(async () => {
    if (!vibeSession) return { allowed: true };
    if (!isSessionActiveBuild(vibeSession)) {
      return {
        allowed: false,
        reason: "AI assistance is disabled during Explain-Back and after evaluation ends.",
      };
    }
    if (vibeSession.tokens_used >= vibeSession.token_budget) {
      return {
        allowed: false,
        reason: `Session token budget (${vibeSession.token_budget.toLocaleString()}) reached.`,
      };
    }
    try {
      const authCheck = await vibeEvaluationService.authorizeGateway(vibeSession.id);
      if (!authCheck.allowed) {
        if (authCheck.reason?.toLowerCase().includes("disabled")) {
          setVibeSession((prev) =>
            prev ? { ...prev, status: "EXPLAIN_BACK", phase: "explain_back" } : prev,
          );
        }
        return authCheck;
      }
      return { allowed: true };
    } catch {
      return { allowed: true };
    }
  }, [vibeSession]);

  const handleAfterAiResponse = useCallback(
    async (payload: AIGatewayAfterResponsePayload) => {
      if (!vibeSession?.id || !isSessionActiveBuild(vibeSession)) return;
      try {
        const gw = await vibeEvaluationService.recordAIGatewayInteraction(vibeSession.id, {
          action: "record",
          ...payload,
        });
        setVibeSession((prev) =>
          prev
            ? {
                ...prev,
                tokens_used: gw.tokens_used,
                tokens_remaining: gw.tokens_remaining,
                interactions_count: prev.interactions_count + 1,
              }
            : prev,
        );
        return {
          injected_note: gw.injected_note,
          planted_challenge_key: gw.planted_challenge_key,
        };
      } catch {
        return;
      }
    },
    [vibeSession?.id, vibeSession?.status],
  );

  const handlePlantedAction = useCallback(
    (plantedChallengeKey: string, action: "accepted" | "rejected" | "questioned" | "fixed") => {
      if (!vibeSession?.id || !isSessionActiveBuild(vibeSession)) return;
      vibeEvaluationService
        .recordPlantedAction(vibeSession.id, plantedChallengeKey, action)
        .then((res) => {
          if (res?.planted_state) {
            setVibeSession((prev) => (prev ? { ...prev, planted_state: res.planted_state } : prev));
          }
        })
        .catch(() => {});
    },
    [vibeSession?.id, vibeSession?.status],
  );

  // Persist files directly to backend when modified (no client localStorage cache)
  const handleCodeChange = useCallback(
    (files: Record<string, string>) => {
      setProjectFiles(files);
      if (!activeTemplate) return;
      const serialized = JSON.stringify(files);
      if (lastPersistedRef.current === `${activeTemplate.id}:${serialized}`) {
        return;
      }
      lastPersistedRef.current = `${activeTemplate.id}:${serialized}`;

      const visibleCount = Object.keys(files).filter((k) => !k.endsWith("/.gitkeep")).length;
      const existing = existingProjectsRef.current.find((p) => p.id === activeTemplate.id);
      const updatedProjForSync: UserSavedProject | null = existing
        ? { ...existing, updatedAt: new Date().toISOString(), fileCount: visibleCount }
        : null;
      if (updatedProjForSync) {
        setExistingProjects((prev) =>
          prev.map((p) => (p.id === activeTemplate.id ? updatedProjForSync : p)),
        );
      }

      if (user && updatedProjForSync) {
        const projSnapshot = updatedProjForSync;
        if (dbSyncTimerRef.current) clearTimeout(dbSyncTimerRef.current);
        dbSyncTimerRef.current = setTimeout(() => {
          syncProjectToDb(projSnapshot, files);
        }, 800);
      }
    },
    [activeTemplate, user, syncProjectToDb],
  );

  const handleSelectTemplate = (template: ProjectTemplate, customFiles?: Record<string, string>) => {
    const filesToSet = ensurePlanFile(customFiles || { ...template.files });
    const serialized = JSON.stringify(filesToSet);
    lastPersistedRef.current = `${template.id}:${serialized}`;
    selectTemplateId(template.id);
    setActiveCategory(template.category);
    setProjectFiles(filesToSet);
  };

  const handleRefreshWorkspace = useCallback(async () => {
    if (!activeTemplate || !user) {
      toast.success("Workspace refreshed");
      return;
    }
    try {
      let backendFiles: Record<string, string> | null = null;
      if (activeSavedProject?.backendId) {
        const row = await restApiAuthUtil.get<any>(
          `/lab/vitarka-projects/${activeSavedProject.backendId}/`,
        );
        backendFiles = row?.files && typeof row.files === "object" ? row.files : null;
      } else {
        const { filesByKey } = await fetchProjectsFromBackend();
        backendFiles = filesByKey[activeTemplate.id] || null;
      }
      if (backendFiles) {
        const filesWithPlan = ensurePlanFile(backendFiles);
        lastPersistedRef.current = `${activeTemplate.id}:${JSON.stringify(filesWithPlan)}`;
        setProjectFiles(filesWithPlan);
        setWorkspaceSyncVersion((v) => v + 1);
      }
      toast.success("Workspace refreshed from backend");
    } catch {
      toast.error("Failed to refresh workspace from backend");
    }
  }, [activeTemplate, activeSavedProject?.backendId, user, fetchProjectsFromBackend]);

  // Build the ticket representation for TicketIDE
  const ticket = useMemo(() => {
    if (!activeTemplate) {
      return {
        id: "vitarka-empty",
        title: "Vitarka IDE — Empty Project",
        description: "Click New Project to select a framework or category and initialize starter code and skills.",
        tag: "project",
        file: "",
        starterPath: "",
        starter_path: "",
        startup_command: "",
        test_command: "",
        tasks: [],
        status: "in_progress",
        ticket_type: "project",
        type: "project",
        domain: "FULL_STACK",
        category: "project",
        isVitarka: true,
      };
    }

    const isDsa = activeTemplate.category === "dsa";
    const isDatabase = activeTemplate.category === "database";
    const isProject = activeTemplate.category === "project";

    return {
      id: `vitarka-${activeTemplate.id}`,
      title: activeTemplate.name,
      description: activeTemplate.description,
      tag: activeTemplate.tag,
      file: activeTemplate.file,
      starterPath: activeTemplate.file,
      starter_path: activeTemplate.file,
      startup_command: activeTemplate.startupCommand || "",
      test_command: isProject ? (activeTemplate.testCommand || "pytest") : "",
      tasks: isDsa ? (activeTemplate.tasks || []) : [],
      status: "in_progress",
      ticket_type: isDsa ? "algo" : isDatabase ? "database" : "project",
      type: isDsa ? "algo" : isDatabase ? "database" : "project",
      domain: isDatabase ? "DATABASE" : isDsa ? "ALGO" : "FULL_STACK",
      category: activeTemplate.category,
      isVitarka: true,
    };
  }, [activeTemplate]);

  const filteredTemplates = useMemo(() => {
    if (activeCategory === "project") {
      return VITARKA_PROJECT_TEMPLATES.filter((t) => ["flask", "fastapi", "django"].includes(t.id));
    }
    return VITARKA_PROJECT_TEMPLATES.filter((t) => t.category === activeCategory);
  }, [activeCategory]);

  const handleCreateNewProject = (templateToUse?: ProjectTemplate) => {
    const tpl = templateToUse || selectedTemplateForCreation || filteredTemplates[0];
    const trimmedName = appName.trim();
    if (!trimmedName) {
      setNameError("Application name is mandatory to generate project code.");
      return;
    }
    setNameError("");

    const appDir = trimmedName.toLowerCase().replace(/[^a-z0-9_]/g, "_");
    const sanitizedId = trimmedName.toLowerCase().replace(/[^a-z0-9_-]/g, "-");

    // Scope starter code inside application_name directory and add skills
    const scopedFiles: Record<string, string> = {};

    Object.entries(tpl.files).forEach(([filePath, content]) => {
      // Skills remain in project root .yuvro-developer/skills/ for AI Mentor discovery
      if (filePath.startsWith(".yuvro-developer/")) {
        scopedFiles[filePath] = content;
      } else {
        // Starter code scoped inside application_name/
        const targetPath = `${appDir}/${filePath}`;
        scopedFiles[targetPath] = content;
      }
    });

    // Ensure dedicated framework skill exists
    const skillPath = `.yuvro-developer/skills/${tpl.id}/SKILL.md`;
    if (!scopedFiles[skillPath]) {
      scopedFiles[skillPath] = `---
name: ${tpl.id}-development
description: Project architecture, skills, and coding standards for ${tpl.name} inside ${appDir}.
---

# ${tpl.name} Skill Guide

## Scaffolding & Directory Structure
- All application source code is generated in \`${appDir}/\`.
- Framework startup: \`cd ${appDir} && ${tpl.startupCommand || "python main.py"}\`
- Testing: \`cd ${appDir} && ${tpl.testCommand || "pytest"}\`

## Coding Standards
1. Modular Architecture: keep controllers/routes, models, and tests organized.
2. Direct diffs: AI Mentor provides clean, target-scoped diffs.
`;
    }

    // Add root README explaining setup
    scopedFiles["README.md"] = `# ${trimmedName} (${tpl.name})

Initialized in Yuvro Vitarka IDE.
- Application directory: \`${appDir}/\`
- Framework: ${tpl.name}
- Starter command: \`${tpl.startupCommand || "python app.py"}\`
- Testing command: \`${tpl.testCommand || "pytest"}\`

Use **AI Mentor** in Plan or Agent mode to generate features inside \`${appDir}/\`.
`;

    const primaryFile = Object.keys(scopedFiles).find(
      (f) => f.startsWith(`${appDir}/`) && !f.endsWith(".md") && !f.includes(".yuvro-developer/")
    ) || Object.keys(scopedFiles)[0] || "";

    const baseId = `${tpl.id}-${sanitizedId}`;
    const uniqueId = existingProjects.some((p) => p.id === baseId)
      ? `${baseId}-${Date.now().toString(36)}`
      : baseId;

    const newTpl: ProjectTemplate = {
      ...tpl,
      id: uniqueId,
      name: `${trimmedName} (${tpl.name})`,
      file: primaryFile,
      startupCommand: tpl.startupCommand ? `cd ${appDir} && ${tpl.startupCommand}` : "",
      testCommand: tpl.testCommand ? `cd ${appDir} && ${tpl.testCommand}` : "",
      files: scopedFiles,
    };

    const nowIso = new Date().toISOString();
    const visibleCount = Object.keys(scopedFiles).filter((k) => !k.endsWith("/.gitkeep")).length;

    const newProj: UserSavedProject = {
      id: newTpl.id,
      name: newTpl.name,
      appName: trimmedName,
      framework: tpl.name,
      tag: tpl.tag,
      category: tpl.category,
      createdAt: nowIso,
      updatedAt: nowIso,
      templateId: tpl.id,
      primaryFile,
      startupCommand: newTpl.startupCommand,
      testCommand: newTpl.testCommand,
      fileCount: visibleCount,
    };

    saveProjectToHistory(newProj);
    syncProjectToDb(newProj, scopedFiles);

    handleSelectTemplate(newTpl, scopedFiles);
    setIsModalOpen(false);
    setAppName("");
    setNameError("");
    toast.success(`Created project "${trimmedName}"`);
  };

  const handleCreateNewGitProject = async () => {
    const trimmedUrl = gitRepoUrl.trim();
    if (!trimmedUrl) {
      setGitError("Git repository URL is required.");
      return;
    }
    const cleanRepoName = trimmedUrl.split("/").pop()?.replace(/\.git$/, "") || "git-project";
    const appDir = cleanRepoName.toLowerCase().replace(/[^a-z0-9_]/g, "_");
    setGitError("");
    setIsCloning(true);

    try {
      let gitFiles: Record<string, string>;
      let resolvedRepoUrl = trimmedUrl.replace(/\.git$/, "");
      let resolvedRepoName = trimmedUrl.includes("github.com")
        ? resolvedRepoUrl.split("github.com/")[1] || cleanRepoName
        : cleanRepoName;
      let resolvedBranch = gitBranch || "main";

      if (user) {
        const res: any = await restApiAuthUtil.post("/lab/vitarka-projects/import-github-repo/", {
          repo_url: trimmedUrl,
          branch: gitBranch || "",
        });
        const cloned = res?.files && typeof res.files === "object" ? res.files : {};
        gitFiles = ensurePlanFile(
          Object.keys(cloned).length > 0
            ? cloned
            : {
                "README.md": `# ${cleanRepoName}\n\nCloned from \`${trimmedUrl}\`.\n`,
              }
        );
        resolvedRepoUrl = res?.github_repo_url || resolvedRepoUrl;
        resolvedRepoName = res?.github_repo_name || resolvedRepoName;
        resolvedBranch = res?.default_branch || resolvedBranch;
      } else {
        gitFiles = {
          "README.md": `# ${cleanRepoName}\n\nCloned from Git repository: \`${trimmedUrl}\` (branch: \`${gitBranch || "main"}\`).\n\n- Workspace directory: \`${appDir}/\`\n- Ready for AI Mentor editing and Git source control.\n`,
          [`${appDir}/main.py`]: `# Application entry point for ${cleanRepoName}\nprint("Running ${cleanRepoName}")\n`,
          [`.yuvro-developer/skills/${appDir}/SKILL.md`]: `---\nname: ${appDir}-development\ndescription: Architecture and coding rules for ${cleanRepoName}.\n---\n\n# ${cleanRepoName} Skill Guide\n- Code repository: ${trimmedUrl}\n- Source directory: ${appDir}/\n`,
        };
      }

      const fileKeys = Object.keys(gitFiles);
      const primary =
        fileKeys.find((k) => !k.startsWith(".yuvro-developer/") && !k.startsWith(".") && k !== "README.md" && !k.endsWith("/.gitkeep")) ||
        fileKeys.find((k) => k === "README.md") ||
        fileKeys[0] ||
        `${appDir}/main.py`;

      const startupCmd = primary.endsWith(".py")
        ? `python ${primary}`
        : primary.endsWith(".js") || primary.endsWith(".ts")
        ? `node ${primary}`
        : "";

      const gitTpl: ProjectTemplate = {
        id: `git-${Date.now()}`,
        name: `${cleanRepoName} (Git)`,
        description: `Git repository cloned from ${resolvedRepoUrl}`,
        category: "project",
        tag: "git",
        file: primary,
        startupCommand: startupCmd,
        testCommand: "pytest",
        files: gitFiles,
      };

      const nowIso = new Date().toISOString();
      const visibleCount = fileKeys.filter((k) => !k.endsWith("/.gitkeep")).length;

      const parsedRepoName = trimmedUrl.includes("github.com") ? resolvedRepoName : "";
      const normalizedGithubUrl = trimmedUrl.includes("github.com") ? resolvedRepoUrl : "";

      const gitProj: UserSavedProject = {
        id: gitTpl.id,
        name: gitTpl.name,
        appName: cleanRepoName,
        framework: "Git Repo",
        tag: "git",
        category: "project",
        createdAt: nowIso,
        updatedAt: nowIso,
        templateId: "git",
        primaryFile: primary,
        startupCommand: gitTpl.startupCommand,
        testCommand: gitTpl.testCommand,
        gitUrl: trimmedUrl,
        branch: resolvedBranch,
        githubRepoName: parsedRepoName,
        githubRepoUrl: normalizedGithubUrl,
        githubBranch: resolvedBranch,
        fileCount: visibleCount,
      };

      saveProjectToHistory(gitProj);
      syncProjectToDb(gitProj, gitFiles);

      handleSelectTemplate(gitTpl, gitFiles);
      setWorkspaceSyncVersion((v) => v + 1);
      setIsModalOpen(false);
      setGitRepoUrl("");
      setGitBranch("main");
      toast.success(`Imported "${cleanRepoName}" (${visibleCount} file(s) including plans)`);
    } catch (e: any) {
      setGitError(e?.response?.data?.error || e?.message || "Failed to clone Git repository");
    } finally {
      setIsCloning(false);
    }
  };

  const exportAllProjectFiles = () => {
    const entries = Object.fromEntries(
      Object.entries(projectFiles).filter(([k]) => !k.endsWith("/.gitkeep"))
    );
    const payload = {
      project: activeTemplate?.name || "Vitarka IDE Project",
      id: activeTemplate?.id || "vitarka-project",
      exportedAt: new Date().toISOString(),
      files: entries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(activeSavedProject?.appName || activeTemplate?.tag || "vitarka-project").toLowerCase().replace(/[^a-z0-9_-]/g, "-")}-files.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Exported all project files as JSON");
  };

  const exportActiveFile = () => {
    const target = activeFilePath || activeTemplate?.file;
    if (!target || projectFiles[target] === undefined) {
      toast.info("Open a file first to export it");
      return;
    }
    const blob = new Blob([projectFiles[target]], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = target.split("/").pop() || "file.txt";
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success(`Exported ${target.split("/").pop() || target}`);
  };

  const templateSelectorButton = (
    <div className="flex items-center gap-1.5">
      {/* File Dropdown Menu (matching System Design Studio) */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-transparent px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
            title="File Menu"
          >
            <span>File ▾</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="studio-theme w-56 border-slate-200 bg-white text-slate-900 shadow-sm">
          <DropdownMenuLabel className="text-[10px] font-semibold uppercase text-slate-500 tracking-wider">
            Project Operations
          </DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => {
              setActiveModalTab("new");
              setIsModalOpen(true);
              setNameError("");
            }}
            className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
          >
            <FolderPlus className="w-3.5 h-3.5 text-slate-600" />
            <div className="flex flex-col">
              <span className="font-medium text-slate-900">New Project</span>
              <span className="text-[10px] text-slate-500">Framework or category project</span>
            </div>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              setActiveModalTab("git");
              setIsModalOpen(true);
              setGitError("");
            }}
            className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
          >
            <Github className="w-3.5 h-3.5 text-slate-600" />
            <div className="flex flex-col">
              <span className="font-medium text-slate-900">New Git Project</span>
              <span className="text-[10px] text-slate-500">Clone or link GitHub repository</span>
            </div>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              setActiveModalTab("existing");
              setIsModalOpen(true);
              fetchProjectsFromBackend().catch(() => {});
            }}
            className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
          >
            <FolderKanban className="w-3.5 h-3.5 text-slate-600" />
            <div className="flex items-center justify-between flex-1">
              <span className="text-slate-900">Existing Projects</span>
              {existingProjects.length > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-slate-100 text-slate-600">
                  {existingProjects.length}
                </span>
              )}
            </div>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  const exportDropdown = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
          title="Export project files"
        >
          <span>Export ▾</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="studio-theme w-64 border-slate-200 bg-white text-slate-900 shadow-sm">
        <DropdownMenuLabel className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
          Export Options
        </DropdownMenuLabel>
        <DropdownMenuItem
          onClick={exportAllProjectFiles}
          className="cursor-pointer flex flex-col items-start py-2"
        >
          <span className="font-semibold text-xs flex items-center gap-1.5 text-slate-900">
            <Boxes className="h-3.5 w-3.5 text-slate-600" />
            Export All Project Files
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5">
            Downloads complete JSON bundle of workspace files
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={exportActiveFile}
          className="cursor-pointer flex flex-col items-start py-2"
        >
          <span className="font-medium text-xs flex items-center gap-1.5 text-slate-900">
            <FileCode2 className="h-3.5 w-3.5 text-slate-600" />
            Export Active File Only
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5 truncate max-w-full">
            {activeFilePath ? activeFilePath.split("/").pop() : "Current active file"}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const updateActiveProjectRepoMeta = (meta: {
    githubRepoName?: string;
    githubRepoUrl?: string;
    githubBranch?: string;
    lastCommittedAt?: string;
  }) => {
    const targetId = activeTemplate?.id;
    if (!targetId) return;
    setExistingProjects((prev) => {
      const exists = prev.some((p) => p.id === targetId);
      return exists
        ? prev.map((p) => (p.id === targetId ? { ...p, ...meta } : p))
        : [
            {
              id: targetId,
              name: activeTemplate.name,
              appName: activeTemplate.name,
              framework: activeTemplate.tag,
              tag: activeTemplate.tag,
              category: activeTemplate.category,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              templateId: activeTemplate.id,
              primaryFile: activeTemplate.file,
              ...meta,
            },
            ...prev,
          ];
    });
  };

  const handleCommitToGithub = async (
    message: string,
    filesToPush: Record<string, string>,
    overrideRepo?: Partial<GitHubRepoMeta> & { repoName?: string; isPrivate?: boolean }
  ): Promise<boolean> => {
    if (!user) {
      toast.error("Please sign in to save progress to GitHub.");
      return false;
    }
    if (!activeTemplate) {
      toast.info("Create or open a project first.");
      return false;
    }
    const targetUrl = overrideRepo?.githubRepoUrl ?? activeSavedProject?.githubRepoUrl;
    const targetName = overrideRepo?.githubRepoName ?? activeSavedProject?.githubRepoName;
    const targetBranch = overrideRepo?.githubBranch ?? activeSavedProject?.githubBranch ?? "main";

    try {
      const res: any = await restApiAuthUtil.post("/lab/vitarka-projects/github-commit/", {
        project_key: activeTemplate.id,
        name: activeTemplate.name,
        app_name: activeSavedProject?.appName || activeTemplate.name,
        framework: activeSavedProject?.framework || activeTemplate.tag,
        tag: activeTemplate.tag,
        category: activeTemplate.category,
        template_id: activeSavedProject?.templateId || activeTemplate.id,
        primary_file: activeTemplate.file,
        files: filesToPush,
        commit_message: message.trim() || `Update ${activeSavedProject?.appName || activeTemplate.name}`,
        github_repo_url: targetUrl || "",
        github_repo_name: targetName || "",
        branch: targetBranch,
        repo_name: overrideRepo?.repoName || activeSavedProject?.appName || activeTemplate.id,
        private: overrideRepo?.isPrivate ?? true,
      });

      const savedUrl = res?.github_repo_url || targetUrl || "";
      const savedName = res?.github_repo_name || targetName || "";
      const savedBranch = res?.branch || targetBranch;
      updateActiveProjectRepoMeta({
        githubRepoName: savedName,
        githubRepoUrl: savedUrl,
        githubBranch: savedBranch,
        lastCommittedAt: new Date().toISOString(),
      });
      toast.success(res?.message || "Progress committed and pushed to GitHub!");
      return true;
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || "Failed to push changes to GitHub.";
      toast.error(msg);
      throw err;
    }
  };

  const mergedHeaderActions = (
    <>
      <VibeHeaderControls
        session={vibeSession}
        report={vibeReport || projectReports[0] || null}
        projectReportsCount={projectReports.length}
        pendingEventsCount={pendingEventsCount}
        unreconciledEventsCount={unreconciledEventsCount}
        hasActiveProject={Boolean(activeTemplate)}
        isStarting={isStartingEval}
        isEnding={isEndingEval}
        isScoring={isScoringEval}
        onStartEvaluation={handleStartEvaluation}
        onRequestEndEvaluation={() => setIsEndConfirmOpen(true)}
        onRetryScoring={handleRetryScoring}
        onFlushPendingEvents={() => {
          if (vibeSession?.id) {
            vibeEvaluationService.flushPendingEvents(vibeSession.id).catch(() => {});
          }
        }}
        onOpenExplainBack={() => setIsExplainBackOpen(true)}
        onOpenReport={async () => {
          if (activeTemplate?.id) {
            try {
              const pr = await vibeEvaluationService.getProjectReports({
                projectId: activeSavedProject?.backendId,
                projectKey: activeTemplate.id,
              });
              if (pr?.reports?.length) {
                setProjectReports(pr.reports);
                if (!vibeReport && pr.latest_report) {
                  setVibeReport(pr.latest_report);
                }
              }
            } catch {}
          }
          if (!vibeReport && vibeSession?.id) {
            try {
              const rep = await vibeEvaluationService.getReport(vibeSession.id);
              setVibeReport(rep);
            } catch {}
          }
          setIsReportModalOpen(true);
        }}
      />
      {exportDropdown}
      {activeSavedProject?.githubRepoUrl && (
        <a
          href={activeSavedProject.githubRepoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden md:inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-mono text-slate-600 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] transition"
          title={`Open ${activeSavedProject.githubRepoUrl} on GitHub`}
        >
          <Github className="h-3 w-3" />
          <span className="truncate max-w-[110px]">{activeSavedProject.githubRepoName || "GitHub"}</span>
          <ExternalLink className="h-2.5 w-2.5" />
        </a>
      )}
      <button
        type="button"
        onClick={() => setIsGithubModalOpen(true)}
        disabled={!activeTemplate}
        className="h-7 px-2.5 rounded-md text-xs border border-slate-200 bg-white hover:bg-[#EEF3FC] hover:text-[#3B6FD4] text-slate-700 inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer disabled:opacity-50"
        title={
          activeSavedProject?.githubRepoUrl
            ? "Commit & push progress to GitHub"
            : "Create GitHub repo and push progress"
        }
      >
        <span>{activeSavedProject?.githubRepoUrl ? "Commit & Push" : "Commit"}</span>
      </button>
      {headerActions}
    </>
  );

  return (
    <div className="studio-theme w-full h-full flex flex-col overflow-hidden relative">
      <TicketIDE
        key={`${activeTemplate?.id || "empty"}-${workspaceSyncVersion}`}
        slug={activeTemplate?.tag || activeTemplate?.id || "empty"}
        ticket={ticket}
        previewOverride={null}
        initialFiles={projectFiles}
        onCodeChange={handleCodeChange}
        onRefreshWorkspace={() => {
          void handleRefreshWorkspace();
        }}
        onActiveFileChange={setActiveFilePath}
        onCommitToGithub={(msg, filesToPush) => handleCommitToGithub(msg, filesToPush)}
        onOpenGithubDialog={() => setIsGithubModalOpen(true)}
        newProjectButton={templateSelectorButton}
        headerActions={mergedHeaderActions}
        scorePercent={vibeReport ? Math.round(vibeReport.overall_score) : null}
        onScoreClick={() => {
          if (vibeReport) setIsReportModalOpen(true);
        }}
        onIdeEvent={handleIdeEvent}
        aiDisabled={Boolean(vibeSession && !isSessionActiveBuild(vibeSession))}
        aiDisabledReason={
          vibeSession?.phase === "explain_back" || vibeSession?.status === "EXPLAIN_BACK"
            ? "AI Mentor is disabled during the optional 8-minute Explain-Back assessment."
            : vibeSession?.status === "SCORING" || vibeSession?.status === "ENDING" || vibeSession?.status === "COMPLETED"
            ? "Evaluation ended. AI Mentor is locked for this evaluation attempt."
            : undefined
        }
        onBeforeAiSend={vibeSession ? handleBeforeAiSend : undefined}
        onAfterAiResponse={vibeSession ? handleAfterAiResponse : undefined}
        onPlantedAction={vibeSession ? handlePlantedAction : undefined}
      />

      {/* Question Type & Template Switcher Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/25 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="studio-theme relative w-full max-w-2xl bg-white text-slate-900 border border-slate-200 rounded-xl shadow-sm flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#EEF3FC] border border-[#C8D8F8] text-[#3B6FD4] flex items-center justify-center font-bold">
                  {activeModalTab === "existing" ? (
                    <FolderKanban className="w-4 h-4" />
                  ) : activeModalTab === "git" ? (
                    <Github className="w-4 h-4" />
                  ) : (
                    <FolderPlus className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {activeModalTab === "existing"
                      ? "Existing Projects"
                      : activeModalTab === "git"
                      ? "New Git Project"
                      : "Create New Project"}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {activeModalTab === "existing"
                      ? "Select or manage your saved projects"
                      : activeModalTab === "git"
                      ? "Clone and initialize project from GitHub"
                      : "Select a framework and enter application name"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-[#EEF3FC] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeModalTab === "git" ? (
              /* New Git Project Tab */
              <div className="p-6 space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <span>Git Repository URL</span>
                      <span className="text-red-500 font-bold">*</span>
                    </span>
                    <span className="text-[10px] text-muted-foreground font-normal">
                      GitHub HTTPS or SSH URL
                    </span>
                  </label>
                  <input
                    type="text"
                    value={gitRepoUrl}
                    onChange={(e) => {
                      setGitRepoUrl(e.target.value);
                      if (e.target.value.trim()) setGitError("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleCreateNewGitProject();
                      }
                    }}
                    placeholder="https://github.com/organization/my-project.git"
                    className={`w-full px-3 py-2 text-xs bg-muted/50 border rounded-lg focus:outline-none focus:ring-1 text-foreground placeholder:text-muted-foreground/60 transition-all font-mono ${
                      gitError
                        ? "border-red-500 focus:ring-red-500 bg-red-50"
                        : "border-slate-200 focus:ring-[#5E7DD5]/20 focus:border-[#5E7DD5]"
                    }`}
                    autoFocus
                  />
                  {gitError && (
                    <span className="text-[11px] text-red-500 font-medium">
                      {gitError}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-900 flex items-center justify-between">
                    <span>Default Branch</span>
                    <span className="text-[10px] text-slate-500 font-normal">
                      Default branch to checkout
                    </span>
                  </label>
                  <input
                    type="text"
                    value={gitBranch}
                    onChange={(e) => setGitBranch(e.target.value)}
                    placeholder="main"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5E7DD5]/20 focus:border-[#5E7DD5] text-slate-900 font-mono"
                  />
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1 text-slate-600">
                  <div className="flex items-center gap-1.5 font-medium text-slate-900">
                    <Github className="w-3.5 h-3.5 text-[#5E7DD5]" />
                    <span>Cloning into Vitarka IDE</span>
                  </div>
                  <p className="text-[11px]">
                    The repository structure and skills will be initialized in your active workspace and saved to your project registry.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-[#EEF3FC] text-slate-700 hover:text-[#3B6FD4] cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateNewGitProject}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white flex items-center gap-1.5 shadow-sm cursor-pointer transition-all"
                  >
                    <Github className="w-3.5 h-3.5" />
                    <span>Clone & Open Project</span>
                  </button>
                </div>
              </div>
            ) : activeModalTab === "existing" ? (
              /* Existing Projects Tab */
              <div className="p-6 max-h-[55vh] overflow-y-auto space-y-3">
                {existingProjects.length === 0 ? (
                  <div className="py-12 flex flex-col items-center justify-center text-center space-y-3">
                    <div className="w-12 h-12 rounded-xl bg-muted/60 text-muted-foreground flex items-center justify-center">
                      <FolderKanban className="w-6 h-6 opacity-60" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-foreground">No saved projects yet</h4>
                      <p className="text-xs text-muted-foreground max-w-sm">
                        Create your first application with an application name and framework to see it listed here.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveModalTab("new")}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create New Project</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {existingProjects.map((p) => {
                      const isCurrent = activeTemplate?.id === p.id;
                      return (
                        <div
                          key={p.id}
                          onClick={() => handleOpenExistingProject(p)}
                          className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all flex flex-col justify-between group ${
                            isCurrent
                              ? "border-[#5E7DD5] bg-[#EEF3FC] shadow-xs ring-1 ring-[#5E7DD5]/40"
                              : "border-slate-200 bg-white hover:bg-slate-50 hover:border-[#BFD0F2]"
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-xs font-semibold text-foreground truncate max-w-[180px]">
                                {p.appName || p.name}
                              </span>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                  {p.framework || p.tag}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => handleDeleteProject(p.id, e)}
                                  className="w-5 h-5 rounded flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors opacity-0 group-hover:opacity-100 cursor-pointer"
                                  title="Delete project from list"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                            <p className="text-[11px] text-muted-foreground truncate">
                              Folder: <span className="font-mono text-foreground">{p.appName}</span>
                              {typeof p.fileCount === "number" && (
                                <span className="ml-2 text-muted-foreground/80">· {p.fileCount} files</span>
                              )}
                            </p>
                            {(p.updatedAt || p.createdAt) && (
                              <p className="text-[10px] text-muted-foreground/70 font-mono mt-0.5">
                                {p.updatedAt
                                  ? `Updated ${new Date(p.updatedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}`
                                  : `Created ${new Date(p.createdAt).toLocaleDateString()}`}
                              </p>
                            )}
                          </div>

                          <div className="pt-2.5 border-t border-border/40 mt-2.5 flex items-center justify-between text-[11px]">
                            <span className="text-muted-foreground font-mono text-[10px]">
                              {isCurrent ? "Active Workspace" : "Click to load"}
                            </span>
                            <span className={`font-semibold text-xs flex items-center gap-1 ${
                              isCurrent ? "text-emerald-600" : "text-[#3B6FD4]"
                            }`}>
                              {isCurrent ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  <span>Current</span>
                                </>
                              ) : (
                                <>
                                  <span>Open</span>
                                  <ArrowRight className="w-3 h-3" />
                                </>
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              /* Create New Project Tab */
              <>
            {/* Application Name Input (Mandatory) */}
            <div className="px-6 py-3 border-b border-border bg-card/40 flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <span>Application Name</span>
                  <span className="text-red-500 font-bold">*</span>
                </span>
                <span className="text-[10px] text-muted-foreground font-normal">
                  All source code will be generated inside this folder
                </span>
              </label>
              <input
                type="text"
                value={appName}
                onChange={(e) => {
                  setAppName(e.target.value);
                  if (e.target.value.trim()) setNameError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleCreateNewProject();
                  }
                }}
                placeholder="e.g. my_ecommerce_app, order_management..."
                className={`w-full px-3 py-1.5 text-xs bg-muted/50 border rounded-lg focus:outline-none focus:ring-1 text-foreground placeholder:text-muted-foreground/60 transition-all ${
                  nameError
                    ? "border-red-500 focus:ring-red-500 focus:border-red-500 bg-red-50"
                    : "border-slate-200 bg-white focus:ring-[#5E7DD5]/20 focus:border-[#5E7DD5]"
                }`}
                autoFocus
              />
              {nameError && (
                <span className="text-[11px] text-red-500 font-medium">
                  {nameError}
                </span>
              )}
            </div>

            {/* Category Switcher Tabs */}
            <div className="px-6 pt-3 pb-2 border-b border-slate-200 bg-slate-50/50 flex items-center gap-2">
              {CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                const isCatActive = activeCategory === cat.id;
                const count = (cat.id === "project" ? ["flask", "fastapi", "django"] : VITARKA_PROJECT_TEMPLATES.filter((t) => t.category === cat.id)).length;
                return (
                  <button
                    key={cat.id}
                    onClick={() => {
                      setActiveCategory(cat.id);
                      const matching = VITARKA_PROJECT_TEMPLATES.filter((t) => (cat.id === "project" ? ["flask", "fastapi", "django"].includes(t.id) : t.category === cat.id));
                      if (matching.length > 0) setSelectedTemplateForCreation(matching[0]);
                    }}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer border ${
                      isCatActive
                        ? "bg-[#5E7DD5] text-white border-[#5E7DD5] shadow-xs"
                        : "bg-white text-slate-600 hover:text-[#3B6FD4] border-slate-200 hover:bg-[#EEF3FC]"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{cat.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                        isCatActive
                          ? "bg-white/20 text-white"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Questions / Templates List */}
            <div className="p-6 grid grid-cols-2 gap-3 max-h-[46vh] overflow-y-auto">
              {filteredTemplates.map((tpl) => {
                const isSelected = selectedTemplateForCreation?.id === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    onClick={() => {
                      setSelectedTemplateForCreation(tpl);
                      setNameError("");
                    }}
                    className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all flex flex-col justify-between ${
                      isSelected
                        ? "border-[#5E7DD5] bg-[#EEF3FC] shadow-xs ring-1 ring-[#5E7DD5]/40"
                        : "border-slate-200 bg-white hover:bg-slate-50 hover:border-[#BFD0F2]"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {tpl.name}
                        </span>
                        <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {tpl.tag}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 line-clamp-2">
                        {tpl.description}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 mt-3 flex items-center justify-between text-[10.5px]">
                      <span className="text-slate-500 font-mono">
                        {tpl.category === "dsa"
                          ? `${tpl.tasks?.length || 0} Test Cases`
                          : tpl.category === "database"
                          ? "SQL · SQLite"
                          : tpl.startupCommand || "python app.py"}
                      </span>
                      <div className="flex items-center text-[#3B6FD4] font-semibold">
                        <span>{isSelected ? "Selected ✓" : "Select"}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Modal Footer with Create Project button */}
            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50/50 flex items-center justify-between text-xs text-slate-500">
              <span className="truncate max-w-[280px]">
                {selectedTemplateForCreation ? (
                  <span className="font-medium text-slate-900">
                    Selected: <span className="text-[#3B6FD4]">{selectedTemplateForCreation.name}</span>
                  </span>
                ) : (
                  "Select a framework / template"
                )}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-[#EEF3FC] text-slate-700 hover:text-[#3B6FD4] cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateNewProject()}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white flex items-center gap-1.5 shadow-sm cursor-pointer transition-all disabled:opacity-50"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Create Project</span>
                </button>
              </div>
            </div>
            </>
          )}
          </div>
        </div>
      )}
      <GitHubRepoModal
        open={isGithubModalOpen}
        onOpenChange={setIsGithubModalOpen}
        title="GitHub Repository & Sync"
        subtitle="Create or link a GitHub repository and push your Vitarka IDE progress"
        user={user}
        projectName={activeSavedProject?.appName || activeTemplate?.name || "vitarka-project"}
        projectKey={activeTemplate?.id || ""}
        repoUrl={activeSavedProject?.githubRepoUrl || ""}
        repoName={activeSavedProject?.githubRepoName || ""}
        branch={activeSavedProject?.githubBranch || "main"}
        defaultCommitMessage={`Update ${activeSavedProject?.appName || activeTemplate?.name || "Vitarka IDE project"}`}
        redirectPath={
          typeof window !== "undefined"
            ? window.location.pathname + window.location.search
            : "/vitarka-ide"
        }
        createEndpoint="/lab/vitarka-projects/create-github-repo/"
        linkEndpoint="/lab/vitarka-projects/link-github-repo/"
        onRepoLinked={(meta) => updateActiveProjectRepoMeta(meta)}
        onCommitAndPush={(msg, override) => handleCommitToGithub(msg, projectFiles, override)}
        extraInfo={
          <div className="rounded-lg border bg-accent/20 p-3 text-xs space-y-1.5">
            <div className="font-medium text-muted-foreground text-[11px] uppercase tracking-wider">
              Files included in push
            </div>
            <div className="text-[11px] text-foreground flex flex-wrap gap-x-4 gap-y-1 font-mono">
              <span>
                {Object.keys(projectFiles).filter((k) => !k.endsWith("/.gitkeep") && !k.startsWith(".yuvro-developer/plan/")).length} source file(s)
              </span>
              <span className="text-emerald-500">
                {Object.keys(projectFiles).filter((k) => k.startsWith(".yuvro-developer/plan/") || (k.endsWith(".md") && k.toLowerCase().includes("plan"))).length} plan file(s) (.yuvro-developer/plan/)
              </span>
            </div>
          </div>
        }
      />

      {vibeSession && (
        <>
          <VibeEndConfirmDialog
            open={isEndConfirmOpen}
            isEnding={isEndingEval}
            onContinue={() => setIsEndConfirmOpen(false)}
            onConfirmEnd={handleConfirmEndEvaluation}
          />

          <VibeExplainBackModal
            open={isExplainBackOpen}
            onClose={() => setIsExplainBackOpen(false)}
            session={vibeSession}
            explainBackBundle={explainBackBundle}
            onSubmitExplainBack={handleSubmitExplainBack}
          />
        </>
      )}

      <VibeReportModal
        open={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        report={vibeReport || projectReports[0] || null}
        session={vibeSession}
        projectReports={projectReports}
        onSelectReport={(selected) => setVibeReport(selected)}
        onStartOptionalExplainBack={handleStartOptionalExplainBack}
        isStartingExplainBack={isStartingExplainBack}
      />
    </div>
  );
}

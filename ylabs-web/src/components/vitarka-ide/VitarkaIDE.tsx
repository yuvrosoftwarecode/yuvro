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
  ShieldCheck,
} from "lucide-react";
import type { AIGatewayAfterResponsePayload } from "@/components/common/ai-buddy/useAIChat";
import {
  vibeEvaluationService,
  type VibeBehaviouralEventType,
  type VibeEvaluationReport,
  type VibeExplainBackBundle,
  type VibeSession,
} from "@/services/vibeEvaluationService";
import {
  VibeChallengeLauncherModal,
  VibeDecisionModal,
  VibeExplainBackModal,
  VibePlanReviewModal,
  VibeReportModal,
  VibeSubHeaderBanner,
} from "./VibeEvaluationPanel";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";

const STORAGE_KEY = "yuvro_vitarka_ide_active_template";
const STORAGE_FILES_KEY = "yuvro_vitarka_ide_saved_files";
const STORAGE_USER_PROJECTS_KEY = "yuvro_vitarka_ide_user_projects";

export interface UserSavedProject {
  id: string;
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

function loadSavedProjectFiles(projId: string): Record<string, string> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_FILES_KEY}_${projId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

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
  const { user } = useAuth();

  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem(STORAGE_KEY) || null;
    }
    return null;
  });

  const [existingProjects, setExistingProjects] = useState<UserSavedProject[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(STORAGE_USER_PROJECTS_KEY);
        if (raw) return JSON.parse(raw);
      } catch (e) {
        console.error("Failed to load user projects", e);
      }
    }
    return [];
  });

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

  const syncProjectToDb = useCallback(
    async (proj: UserSavedProject, files: Record<string, string>) => {
      if (!user) return;
      try {
        await restApiAuthUtil.post("/lab/vitarka-projects/", {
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
      } catch {
        // Offline or migrations not applied yet; localStorage remains source of truth
      }
    },
    [user]
  );

  // Sync projects from backend DB on login / mount
  const hasSyncedDbRef = useRef<string | null>(null);
  const dbFilesCacheRef = useRef<Record<string, Record<string, string>>>({});
  const [workspaceSyncVersion, setWorkspaceSyncVersion] = useState(0);
  useEffect(() => {
    if (!user?.id) return;
    if (hasSyncedDbRef.current === String(user.id)) return;
    hasSyncedDbRef.current = String(user.id);

    let alive = true;
    restApiAuthUtil
      .get<any>("/lab/vitarka-projects/")
      .then((res) => {
        if (!alive) return;
        const rows = Array.isArray(res) ? res : res?.results || [];
        if (!Array.isArray(rows) || rows.length === 0) {
          // Upload any existing local projects to DB
          existingProjects.forEach((p) => {
            const f = loadSavedProjectFiles(p.id) || {};
            syncProjectToDb(p, f);
          });
          return;
        }

        let shouldBumpSync = false;
        let autoOpenProj: { id: string; files: Record<string, string> } | null = null;
        let mergedSorted: UserSavedProject[] = [];

        setExistingProjects((prev) => {
          const byId = new Map<string, UserSavedProject>(prev.map((p) => [p.id, p]));
          for (const row of rows) {
            const key = row.project_key || row.id;
            if (!key) continue;
            const dbFiles = row.files && typeof row.files === "object" ? row.files : {};
            if (Object.keys(dbFiles).length > 0) {
              dbFilesCacheRef.current[key] = dbFiles;
            }
            const localMatch = byId.get(key);
            const localSaved = loadSavedProjectFiles(key);
            const dbUpdated = row.updated_at ? new Date(row.updated_at).getTime() : 0;
            const localUpdated = localMatch?.updatedAt ? new Date(localMatch.updatedAt).getTime() : 0;

            const mergedProj: UserSavedProject = {
              id: key,
              name: row.name || localMatch?.name || key,
              appName: row.app_name || localMatch?.appName || key,
              framework: row.framework || localMatch?.framework || "",
              tag: row.tag || localMatch?.tag || "project",
              category: (row.category || localMatch?.category || "project") as QuestionCategory,
              createdAt: row.created_at || localMatch?.createdAt || new Date().toISOString(),
              updatedAt:
                dbUpdated >= localUpdated
                  ? row.updated_at || localMatch?.updatedAt
                  : localMatch?.updatedAt,
              templateId: row.template_id || localMatch?.templateId || "flask",
              primaryFile: row.primary_file || localMatch?.primaryFile,
              startupCommand: row.startup_command ?? localMatch?.startupCommand,
              testCommand: row.test_command ?? localMatch?.testCommand,
              githubRepoName: row.github_repo_name || localMatch?.githubRepoName,
              githubRepoUrl: row.github_repo_url || localMatch?.githubRepoUrl,
              githubBranch: row.github_branch || localMatch?.githubBranch || "main",
              fileCount: Object.keys(
                dbUpdated >= localUpdated || !localSaved ? dbFiles : localSaved
              ).filter((k) => !k.endsWith("/.gitkeep")).length,
            };
            byId.set(key, mergedProj);

            if ((dbUpdated > localUpdated || !localSaved) && Object.keys(dbFiles).length > 0) {
              try {
                localStorage.setItem(`${STORAGE_FILES_KEY}_${key}`, JSON.stringify(dbFiles));
              } catch {}
              if (key === selectedTemplateId) {
                const withPlan = ensurePlanFile(dbFiles);
                lastPersistedRef.current = `${key}:${JSON.stringify(withPlan)}`;
                setProjectFiles(withPlan);
                shouldBumpSync = true;
              }
            }
          }
          mergedSorted = Array.from(byId.values()).sort((a, b) => {
            const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
            const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
            return tb - ta;
          });
          try {
            localStorage.setItem(STORAGE_USER_PROJECTS_KEY, JSON.stringify(mergedSorted));
          } catch {}
          if (!selectedTemplateId && mergedSorted.length > 0) {
            const latest = mergedSorted[0];
            const latestFiles = loadSavedProjectFiles(latest.id) || dbFilesCacheRef.current[latest.id];
            if (latestFiles) {
              autoOpenProj = { id: latest.id, files: latestFiles };
            }
          }
          return mergedSorted;
        });

        if (autoOpenProj) {
          const target = autoOpenProj as { id: string; files: Record<string, string> };
          const withPlan = ensurePlanFile(target.files);
          lastPersistedRef.current = `${target.id}:${JSON.stringify(withPlan)}`;
          setSelectedTemplateId(target.id);
          try {
            localStorage.setItem(STORAGE_KEY, target.id);
          } catch {}
          setProjectFiles(withPlan);
          setWorkspaceSyncVersion((v) => v + 1);
        } else if (shouldBumpSync) {
          setWorkspaceSyncVersion((v) => v + 1);
        }
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const saveProjectToHistory = (proj: UserSavedProject) => {
    setExistingProjects((prev) => {
      const filtered = prev.filter((p) => p.id !== proj.id);
      const next = [proj, ...filtered];
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(STORAGE_USER_PROJECTS_KEY, JSON.stringify(next));
        } catch {}
      }
      return next;
    });
  };

  const handleDeleteProject = (projId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExistingProjects((prev) => {
      const next = prev.filter((p) => p.id !== projId);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(STORAGE_USER_PROJECTS_KEY, JSON.stringify(next));
          localStorage.removeItem(`${STORAGE_FILES_KEY}_${projId}`);
        } catch {}
      }
      return next;
    });
    if (user) {
      restApiAuthUtil.post("/lab/vitarka-projects/delete-by-key/", { project_key: projId }).catch(() => {});
    }
    if (selectedTemplateId === projId) {
      setSelectedTemplateId(null);
      setProjectFiles({});
      setActiveFilePath("");
      lastPersistedRef.current = "";
      if (typeof window !== "undefined") {
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch {}
      }
    }
    toast.success("Deleted project");
  };

  const handleOpenExistingProject = (proj: UserSavedProject) => {
    const savedFiles = loadSavedProjectFiles(proj.id) || dbFilesCacheRef.current[proj.id] || null;
    const restoredTpl = buildTemplateFromSavedProject(proj, savedFiles);
    const filesWithPlan = ensurePlanFile(restoredTpl.files);

    handleSelectTemplate(restoredTpl, filesWithPlan);
    setWorkspaceSyncVersion((v) => v + 1);
    setIsModalOpen(false);
    toast.success(`Loaded project "${proj.appName || proj.name}"`);
  };

  const ensurePlanFile = (files: Record<string, string>): Record<string, string> => {
    const hasPlan = Object.keys(files).some(
      (p) => p.startsWith(".yuvro-developer/plan/") || (p.endsWith(".md") && p.includes("plan"))
    );
    if (hasPlan) return files;
    return {
      ...files,
      ".yuvro-developer/plan/code/1_plan_initial.md": "",
    };
  };

  const [projectFiles, setProjectFiles] = useState<Record<string, string>>(() => {
    if (typeof window !== "undefined") {
      const savedId = localStorage.getItem(STORAGE_KEY);
      if (savedId) {
        const saved = loadSavedProjectFiles(savedId);
        if (saved) return ensurePlanFile(saved);
        const builtIn = VITARKA_PROJECT_TEMPLATES.find((t) => t.id === savedId);
        if (builtIn) return ensurePlanFile({ ...builtIn.files });
      }
    }
    return {};
  });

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

  // YLabs Vibe Coding Evaluation Engine (Phase 1) state
  const [vibeSession, setVibeSession] = useState<VibeSession | null>(null);
  const [vibeReport, setVibeReport] = useState<VibeEvaluationReport | null>(null);
  const [explainBackBundle, setExplainBackBundle] = useState<VibeExplainBackBundle | null>(null);
  const [isVibeLauncherOpen, setIsVibeLauncherOpen] = useState(false);
  const [isPlanReviewOpen, setIsPlanReviewOpen] = useState(false);
  const [isDecisionModalOpen, setIsDecisionModalOpen] = useState(false);
  const [isExplainBackOpen, setIsExplainBackOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);

  useEffect(() => {
    const projectKey = activeTemplate?.id;
    if (!user || !projectKey) {
      setVibeSession(null);
      setVibeReport(null);
      return;
    }
    let alive = true;
    vibeEvaluationService
      .getActiveSession(projectKey)
      .then((sess) => {
        if (!alive) return;
        setVibeSession(sess);
        setVibeReport(sess?.report || null);
        if (sess?.phase === "explain_back") {
          vibeEvaluationService
            .startExplainBack(sess.id, projectFiles)
            .then((bundle) => {
              if (alive) setExplainBackBundle(bundle);
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, activeTemplate?.id]);

  const handleLaunchVibeChallenge = async (challengeKey: string, mode: "seeded" | "current") => {
    if (!user) {
      toast.error("Please sign in to start a Vibe Coding Evaluation.");
      return;
    }
    try {
      const targetProjectKey =
        mode === "current" && activeTemplate
          ? activeTemplate.id
          : `${challengeKey}-${Date.now().toString(36)}`;

      const res = await vibeEvaluationService.startSession({
        project_key: targetProjectKey,
        challenge_key: challengeKey,
        files: mode === "current" ? projectFiles : undefined,
        force_new: true,
      });

      const seededFiles = res.starter_files || {};
      if (mode === "seeded") {
        const evalTpl: ProjectTemplate = {
          id: targetProjectKey,
          name: `${res.session.challenge_title || "Vibe Evaluation"}`,
          description: "YLabs Vibe Coding Evaluation single project",
          category: "project",
          tag: "flask",
          file: "app.py",
          startupCommand: "python app.py",
          testCommand: "pytest test_app.py",
          files: seededFiles,
        };
        const nowIso = new Date().toISOString();
        const evalProj: UserSavedProject = {
          id: targetProjectKey,
          name: evalTpl.name,
          appName: targetProjectKey,
          framework: "Flask Web App",
          tag: "flask",
          category: "project",
          createdAt: nowIso,
          updatedAt: nowIso,
          templateId: "flask",
          primaryFile: "app.py",
          startupCommand: "python app.py",
          testCommand: "pytest test_app.py",
          fileCount: Object.keys(seededFiles).length,
        };
        saveProjectToHistory(evalProj);
        syncProjectToDb(evalProj, seededFiles);
        handleSelectTemplate(evalTpl, seededFiles);
        setWorkspaceSyncVersion((v) => v + 1);
      } else if (res.baseline_plan && activeTemplate) {
        const updatedFiles = {
          ...projectFiles,
          ".yuvro-developer/plan/code/1_plan_initial.md": res.baseline_plan,
        };
        handleCodeChange(updatedFiles);
        setWorkspaceSyncVersion((v) => v + 1);
      }

      setVibeSession(res.session);
      setVibeReport(null);
      setExplainBackBundle(null);
      toast.success("Vibe Evaluation started! Review the baseline plan in .yuvro-developer/plan/ first.");
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Failed to start Vibe Evaluation.");
    }
  };

  const handleIdeEvent = useCallback(
    (eventType: VibeBehaviouralEventType, metadata?: Record<string, any>) => {
      if (!vibeSession?.id) return;
      vibeEvaluationService
        .recordEvent(vibeSession.id, eventType, metadata || {}, vibeSession.phase)
        .catch(() => {});
    },
    [vibeSession?.id, vibeSession?.phase],
  );

  const handleBeforeAiSend = useCallback(async () => {
    if (!vibeSession) return { allowed: true };
    if (vibeSession.phase !== "build") {
      return {
        allowed: false,
        reason: "AI assistance is disabled during Explain-Back and after submission.",
      };
    }
    if (vibeSession.tokens_used >= vibeSession.token_budget) {
      return {
        allowed: false,
        reason: `Session token budget (${vibeSession.token_budget.toLocaleString()}) reached.`,
      };
    }
    return { allowed: true };
  }, [vibeSession]);

  const handleAfterAiResponse = useCallback(
    async (payload: AIGatewayAfterResponsePayload) => {
      if (!vibeSession?.id) return;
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
    [vibeSession?.id],
  );

  const handlePlantedAction = useCallback(
    (plantedChallengeKey: string, action: "accepted" | "rejected" | "questioned" | "fixed") => {
      if (!vibeSession?.id) return;
      vibeEvaluationService
        .recordPlantedAction(vibeSession.id, plantedChallengeKey, action)
        .then((res) => {
          if (res?.planted_state) {
            setVibeSession((prev) => (prev ? { ...prev, planted_state: res.planted_state } : prev));
          }
        })
        .catch(() => {});
    },
    [vibeSession?.id],
  );

  // Persist files when modified and sync updatedAt / fileCount on active saved project + DB
  const handleCodeChange = useCallback((files: Record<string, string>) => {
    setProjectFiles(files);
    if (typeof window !== "undefined" && activeTemplate) {
      try {
        const serialized = JSON.stringify(files);
        if (lastPersistedRef.current === `${activeTemplate.id}:${serialized}`) {
          return;
        }
        lastPersistedRef.current = `${activeTemplate.id}:${serialized}`;
        localStorage.setItem(`${STORAGE_FILES_KEY}_${activeTemplate.id}`, serialized);

        const visibleCount = Object.keys(files).filter((k) => !k.endsWith("/.gitkeep")).length;
        let updatedProjForSync: UserSavedProject | null = null;
        setExistingProjects((prev) => {
          const idx = prev.findIndex((p) => p.id === activeTemplate.id);
          if (idx === -1) return prev;
          const next = prev.map((p) => {
            if (p.id !== activeTemplate.id) return p;
            updatedProjForSync = { ...p, updatedAt: new Date().toISOString(), fileCount: visibleCount };
            return updatedProjForSync;
          });
          try {
            localStorage.setItem(STORAGE_USER_PROJECTS_KEY, JSON.stringify(next));
          } catch {}
          return next;
        });

        if (user && updatedProjForSync) {
          const projSnapshot = updatedProjForSync;
          if (dbSyncTimerRef.current) clearTimeout(dbSyncTimerRef.current);
          dbSyncTimerRef.current = setTimeout(() => {
            syncProjectToDb(projSnapshot, files);
          }, 1200);
        }
      } catch (e) {
        console.error("Failed to persist files", e);
      }
    }
  }, [activeTemplate, user, syncProjectToDb]);

  const handleSelectTemplate = (template: ProjectTemplate, customFiles?: Record<string, string>) => {
    const filesToSet = ensurePlanFile(customFiles || { ...template.files });
    const serialized = JSON.stringify(filesToSet);
    lastPersistedRef.current = `${template.id}:${serialized}`;
    setSelectedTemplateId(template.id);
    setActiveCategory(template.category);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, template.id);
      try {
        localStorage.setItem(`${STORAGE_FILES_KEY}_${template.id}`, serialized);
      } catch {}
    }
    setProjectFiles(filesToSet);
  };

  const handleRefreshWorkspace = useCallback(() => {
    if (!activeTemplate) {
      toast.success("Workspace refreshed");
      return;
    }
    const saved = loadSavedProjectFiles(activeTemplate.id);
    if (saved) {
      const filesWithPlan = ensurePlanFile(saved);
      lastPersistedRef.current = `${activeTemplate.id}:${JSON.stringify(filesWithPlan)}`;
      setProjectFiles(filesWithPlan);
    }
    toast.success("Workspace files refreshed");
  }, [activeTemplate]);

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

    // Scoped initial empty plan file for new project
    scopedFiles[".yuvro-developer/plan/code/1_plan_initial.md"] = "";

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
          [".yuvro-developer/plan/code/1_plan_initial.md"]: "",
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
            className="px-2.5 py-1 rounded-md text-xs font-semibold bg-accent/60 hover:bg-accent text-foreground flex items-center gap-1.5 border border-border/80 transition-all cursor-pointer shadow-2xs mr-1"
            title="File Menu"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#f7931e]" />
            <span>File</span>
            <ChevronDown className="w-3 h-3 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuLabel className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wider">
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
            <FolderPlus className="w-3.5 h-3.5 text-[#f7931e]" />
            <div className="flex flex-col">
              <span className="font-medium">New Project</span>
              <span className="text-[10px] text-muted-foreground">Framework or category project</span>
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
            <Github className="w-3.5 h-3.5 text-primary" />
            <div className="flex flex-col">
              <span className="font-medium">New Git Project</span>
              <span className="text-[10px] text-muted-foreground">Clone or link GitHub repository</span>
            </div>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              setActiveModalTab("existing");
              setIsModalOpen(true);
            }}
            className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
          >
            <FolderKanban className="w-3.5 h-3.5 text-muted-foreground" />
            <div className="flex items-center justify-between flex-1">
              <span>Existing Projects</span>
              {existingProjects.length > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-muted text-muted-foreground">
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
          className="h-7 px-2.5 rounded-md text-xs border border-border bg-background hover:bg-accent text-foreground inline-flex items-center gap-1 font-medium hover:border-[#f7931e]/60 transition-colors cursor-pointer"
          title="Export project files"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Export</span>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
          Export Options
        </DropdownMenuLabel>
        <DropdownMenuItem
          onClick={exportAllProjectFiles}
          className="cursor-pointer flex flex-col items-start py-2 focus:bg-[#f7931e]/15 focus:text-foreground"
        >
          <span className="font-semibold text-xs flex items-center gap-1.5 text-foreground">
            <Boxes className="h-3.5 w-3.5 text-[#f7931e]" />
            Export All Project Files
          </span>
          <span className="text-[11px] text-muted-foreground mt-0.5">
            Downloads complete JSON bundle of workspace files
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={exportActiveFile}
          className="cursor-pointer flex flex-col items-start py-2 focus:bg-[#f7931e]/15 focus:text-foreground"
        >
          <span className="font-medium text-xs flex items-center gap-1.5 text-foreground">
            <FileCode2 className="h-3.5 w-3.5 text-[#f7931e]" />
            Export Active File Only
          </span>
          <span className="text-[11px] text-muted-foreground mt-0.5 truncate max-w-full">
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
      const next = exists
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
      try {
        localStorage.setItem(STORAGE_USER_PROJECTS_KEY, JSON.stringify(next));
      } catch {}
      return next;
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
      <button
        type="button"
        onClick={() => {
          if (vibeSession?.phase === "submitted" && vibeReport) {
            setIsReportModalOpen(true);
          } else {
            setIsVibeLauncherOpen(true);
          }
        }}
        className="h-7 px-2.5 rounded-md text-xs border border-[#f7931e]/40 bg-[#f7931e]/10 hover:bg-[#f7931e]/20 text-[#f7931e] inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer"
        title="Start or inspect YLabs Vibe Coding Evaluation (Phase 1)"
      >
        <ShieldCheck className="h-3.5 w-3.5" />
        <span>{vibeSession ? (vibeSession.phase === "submitted" ? "Eval Report" : "Vibe Eval Active") : "Vibe Eval"}</span>
      </button>
      {activeSavedProject?.githubRepoUrl && (
        <a
          href={activeSavedProject.githubRepoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden md:inline-flex items-center gap-1 rounded-md border border-border bg-accent/40 px-2 py-1 text-[11px] font-mono text-muted-foreground hover:text-foreground hover:bg-accent transition"
          title={`Open ${activeSavedProject.githubRepoUrl} on GitHub`}
        >
          <Github className="h-3 w-3" />
          <span className="truncate max-w-[120px]">{activeSavedProject.githubRepoName || "GitHub Repo"}</span>
          <ExternalLink className="h-2.5 w-2.5" />
        </a>
      )}
      <button
        type="button"
        onClick={() => setIsGithubModalOpen(true)}
        disabled={!activeTemplate}
        className="h-7 px-2.5 rounded-md text-xs border border-border bg-background hover:bg-accent text-foreground inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer disabled:opacity-50"
        title={
          activeSavedProject?.githubRepoUrl
            ? "Commit & push progress to GitHub"
            : "Create GitHub repo and push progress"
        }
      >
        <Github className="h-3.5 w-3.5" />
        <span>{activeSavedProject?.githubRepoUrl ? "Commit & Push" : "Save to GitHub"}</span>
      </button>
      {exportDropdown}
      {headerActions}
    </>
  );

  return (
    <div className="w-full h-full flex flex-col overflow-hidden relative">
      <TicketIDE
        key={`${activeTemplate?.id || "empty"}-${workspaceSyncVersion}`}
        slug={activeTemplate?.tag || activeTemplate?.id || "empty"}
        ticket={ticket}
        previewOverride={null}
        initialFiles={projectFiles}
        onCodeChange={handleCodeChange}
        onRefreshWorkspace={handleRefreshWorkspace}
        onActiveFileChange={setActiveFilePath}
        onCommitToGithub={(msg, filesToPush) => handleCommitToGithub(msg, filesToPush)}
        onOpenGithubDialog={() => setIsGithubModalOpen(true)}
        newProjectButton={templateSelectorButton}
        headerActions={mergedHeaderActions}
        subHeaderBanner={
          vibeSession ? (
            <VibeSubHeaderBanner
              session={vibeSession}
              onOpenPlanReview={() => {
                handleIdeEvent("plan_viewed", { source: "plan_review_modal" });
                setIsPlanReviewOpen(true);
              }}
              onOpenDecisionLog={() => setIsDecisionModalOpen(true)}
              onOpenExplainBack={() => setIsExplainBackOpen(true)}
              onOpenReport={async () => {
                if (!vibeReport && vibeSession.id) {
                  try {
                    const rep = await vibeEvaluationService.getReport(vibeSession.id);
                    setVibeReport(rep);
                  } catch {}
                }
                setIsReportModalOpen(true);
              }}
            />
          ) : undefined
        }
        onIdeEvent={handleIdeEvent}
        aiDisabled={Boolean(vibeSession && vibeSession.phase !== "build")}
        aiDisabledReason={
          vibeSession?.phase === "explain_back"
            ? "AI Mentor is locked during the 8-minute Explain-Back Assessment."
            : vibeSession?.phase === "submitted"
            ? "Assessment submitted. AI Mentor is locked."
            : undefined
        }
        onBeforeAiSend={vibeSession ? handleBeforeAiSend : undefined}
        onAfterAiResponse={vibeSession ? handleAfterAiResponse : undefined}
        onPlantedAction={vibeSession ? handlePlantedAction : undefined}
      />

      {/* Question Type & Template Switcher Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div className="relative w-full max-w-2xl bg-background border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/20">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#f7931e]/15 text-[#f7931e] flex items-center justify-center font-bold">
                  {activeModalTab === "existing" ? (
                    <FolderKanban className="w-4 h-4 text-primary" />
                  ) : activeModalTab === "git" ? (
                    <Github className="w-4 h-4 text-primary" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h2 className="text-base font-semibold text-foreground">
                    {activeModalTab === "existing"
                      ? "Existing Projects"
                      : activeModalTab === "git"
                      ? "New Git Project"
                      : "Create New Project"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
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
                className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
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
                        ? "border-red-500 focus:ring-red-500 bg-red-500/5"
                        : "border-border focus:ring-[#f7931e] focus:border-[#f7931e]"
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
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span>Default Branch</span>
                    <span className="text-[10px] text-muted-foreground font-normal">
                      Default branch to checkout
                    </span>
                  </label>
                  <input
                    type="text"
                    value={gitBranch}
                    onChange={(e) => setGitBranch(e.target.value)}
                    placeholder="main"
                    className="w-full px-3 py-1.5 text-xs bg-muted/50 border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-[#f7931e] focus:border-[#f7931e] text-foreground font-mono"
                  />
                </div>

                <div className="rounded-lg bg-muted/30 border border-border/60 p-3 text-xs space-y-1 text-muted-foreground">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <Github className="w-3.5 h-3.5 text-primary" />
                    <span>Cloning into Vitarka IDE</span>
                  </div>
                  <p className="text-[11px]">
                    The repository structure and skills will be initialized in your active workspace and saved to your project registry.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-border bg-background hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateNewGitProject}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#f7931e] hover:bg-[#e5820f] active:bg-[#d6750d] text-white flex items-center gap-1.5 shadow-sm cursor-pointer transition-all"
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
                      className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#f7931e] hover:bg-[#e5820f] text-white flex items-center gap-1.5 cursor-pointer shadow-2xs"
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
                              ? "border-[#f7931e] bg-[#f7931e]/10 shadow-xs ring-1 ring-[#f7931e]/40"
                              : "border-border/70 bg-card/60 hover:bg-muted/40 hover:border-border"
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
                              isCurrent ? "text-emerald-500" : "text-[#f7931e]"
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
                    ? "border-red-500 focus:ring-red-500 focus:border-red-500 bg-red-500/5"
                    : "border-border focus:ring-[#f7931e] focus:border-[#f7931e]"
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
            <div className="px-6 pt-3 pb-2 border-b border-border bg-muted/10 flex items-center gap-2">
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
                        ? "bg-[#f7931e] text-white border-[#f7931e] shadow-xs"
                        : "bg-card/70 text-muted-foreground hover:text-foreground border-border hover:bg-accent/60"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{cat.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                        isCatActive
                          ? "bg-white/20 text-white"
                          : "bg-muted text-muted-foreground"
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
                        ? "border-[#f7931e] bg-[#f7931e]/10 shadow-xs ring-1 ring-[#f7931e]/50"
                        : "border-border/70 bg-card/60 hover:bg-muted/40 hover:border-border"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-foreground">
                          {tpl.name}
                        </span>
                        <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                          {tpl.tag}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground line-clamp-2">
                        {tpl.description}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-border/40 mt-3 flex items-center justify-between text-[10.5px]">
                      <span className="text-muted-foreground font-mono">
                        {tpl.category === "dsa"
                          ? `${tpl.tasks?.length || 0} Test Cases`
                          : tpl.category === "database"
                          ? "SQL · SQLite"
                          : tpl.startupCommand || "python app.py"}
                      </span>
                      <div className="flex items-center text-[#f7931e] font-semibold">
                        <span>{isSelected ? "Selected ✓" : "Select"}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Modal Footer with Create Project button */}
            <div className="px-6 py-3 border-t border-border bg-muted/10 flex items-center justify-between text-xs text-muted-foreground">
              <span className="truncate max-w-[280px]">
                {selectedTemplateForCreation ? (
                  <span className="font-medium text-foreground">
                    Selected: <span className="text-[#f7931e]">{selectedTemplateForCreation.name}</span>
                  </span>
                ) : (
                  "Select a framework / template"
                )}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-border bg-background hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateNewProject()}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#f7931e] hover:bg-[#e5820f] active:bg-[#d6750d] text-white flex items-center gap-1.5 shadow-sm cursor-pointer transition-all disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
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
        redirectPath="/vitarka-ide"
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

      {/* YLabs Vibe Coding Evaluation Modals (Phase 1) */}
      <VibeChallengeLauncherModal
        open={isVibeLauncherOpen}
        onClose={() => setIsVibeLauncherOpen(false)}
        hasActiveProject={Boolean(activeTemplate)}
        activeProjectName={activeSavedProject?.appName || activeTemplate?.name}
        onLaunchChallenge={handleLaunchVibeChallenge}
      />

      {vibeSession && (
        <>
          <VibePlanReviewModal
            open={isPlanReviewOpen}
            onClose={() => setIsPlanReviewOpen(false)}
            session={vibeSession}
            currentPlanText={
              projectFiles[".yuvro-developer/plan/code/1_plan_initial.md"] ||
              vibeSession.modified_plan ||
              vibeSession.original_plan
            }
            onApplyPlanDecision={async (action, modifiedPlan, reason) => {
              const updated = await vibeEvaluationService.recordPlanAction(
                vibeSession.id,
                action,
                modifiedPlan,
                reason,
              );
              setVibeSession(updated);
              if (action === "modified") {
                const nextFiles = {
                  ...projectFiles,
                  ".yuvro-developer/plan/code/1_plan_initial.md": modifiedPlan,
                };
                handleCodeChange(nextFiles);
                setWorkspaceSyncVersion((v) => v + 1);
              }
              toast.success(`Plan ${action} recorded.`);
            }}
          />

          <VibeDecisionModal
            open={isDecisionModalOpen}
            onClose={() => setIsDecisionModalOpen(false)}
            onSubmit={async (payload) => {
              await vibeEvaluationService.recordDecision(vibeSession.id, payload);
              toast.success("Engineering decision recorded in evaluation log.");
            }}
          />

          <VibeExplainBackModal
            open={isExplainBackOpen}
            onClose={() => setIsExplainBackOpen(false)}
            session={vibeSession}
            explainBackBundle={explainBackBundle}
            onStartExplainBack={async () => {
              const bundle = await vibeEvaluationService.startExplainBack(
                vibeSession.id,
                projectFiles,
              );
              setExplainBackBundle(bundle);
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
              toast.info("Explain-Back started (8 min). AI Mentor is now disabled.");
            }}
            onSubmitAll={async ({ selfReviewNotes, answers }) => {
              if (!explainBackBundle) return;
              await vibeEvaluationService.submitExplainBack(vibeSession.id, {
                questions: explainBackBundle.questions,
                answers,
                modification_task: explainBackBundle.modification_task,
                files: projectFiles,
              });
              const completed = await vibeEvaluationService.completeSession(
                vibeSession.id,
                projectFiles,
                selfReviewNotes,
              );
              setVibeSession(completed.session);
              setVibeReport(completed.report);
              setIsExplainBackOpen(false);
              setIsReportModalOpen(true);
              toast.success("Assessment evaluated by Fixed AI Judge!");
            }}
          />

          <VibeReportModal
            open={isReportModalOpen}
            onClose={() => setIsReportModalOpen(false)}
            report={vibeReport}
          />
        </>
      )}
    </div>
  );
}

import React, { useState, useMemo } from "react";
import { TicketIDE } from "./TicketIDE";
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
  Menu,
} from "lucide-react";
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
  templateId: string;
  primaryFile?: string;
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

export function VitarkaIDE({
  defaultTemplateId = "flask",
  headerActions,
}: {
  defaultTemplateId?: string;
  headerActions?: React.ReactNode;
}) {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem(STORAGE_KEY) || null;
    }
    return null;
  });

  const activeTemplate = useMemo(() => {
    if (!selectedTemplateId) return null;
    return (
      VITARKA_PROJECT_TEMPLATES.find((t) => t.id === selectedTemplateId) || null
    );
  }, [selectedTemplateId]);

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

  const [activeModalTab, setActiveModalTab] = useState<"new" | "existing" | "git">("new");
  const [gitRepoUrl, setGitRepoUrl] = useState("");
  const [gitBranch, setGitBranch] = useState("main");
  const [gitError, setGitError] = useState("");
  const [isCloning, setIsCloning] = useState(false);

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
  };

  const handleOpenExistingProject = (proj: UserSavedProject) => {
    let savedFiles: Record<string, string> | null = null;
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(`${STORAGE_FILES_KEY}_${proj.id}`);
        if (raw) savedFiles = JSON.parse(raw);
      } catch {}
    }
    const matchingTemplate =
      VITARKA_PROJECT_TEMPLATES.find((t) => t.id === proj.templateId) ||
      VITARKA_PROJECT_TEMPLATES[0];

    const restoredTpl: ProjectTemplate = {
      ...matchingTemplate,
      id: proj.id,
      name: proj.name,
      file: proj.primaryFile || matchingTemplate.file,
      category: proj.category,
      tag: proj.tag,
      files: savedFiles || matchingTemplate.files,
    };

    handleSelectTemplate(restoredTpl, savedFiles || undefined);
    setIsModalOpen(false);
  };

  const [projectFiles, setProjectFiles] = useState<Record<string, string>>(() => {
    if (typeof window !== "undefined") {
      const savedId = localStorage.getItem(STORAGE_KEY);
      if (savedId) {
        try {
          const saved = localStorage.getItem(`${STORAGE_FILES_KEY}_${savedId}`);
          if (saved) return JSON.parse(saved);
        } catch (e) {
          console.error("Failed to load saved files", e);
        }
      }
    }
    return {};
  });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [appName, setAppName] = useState("");
  const [selectedTemplateForCreation, setSelectedTemplateForCreation] = useState<ProjectTemplate | null>(() => {
    return VITARKA_PROJECT_TEMPLATES.find((t) => t.id === "flask") || VITARKA_PROJECT_TEMPLATES[0];
  });
  const [nameError, setNameError] = useState("");

  // Persist files when modified
  const handleCodeChange = (files: Record<string, string>) => {
    setProjectFiles(files);
    if (typeof window !== "undefined" && activeTemplate) {
      try {
        localStorage.setItem(
          `${STORAGE_FILES_KEY}_${activeTemplate.id}`,
          JSON.stringify(files)
        );
      } catch (e) {
        console.error("Failed to persist files", e);
      }
    }
  };

  const handleSelectTemplate = (template: ProjectTemplate, customFiles?: Record<string, string>) => {
    setSelectedTemplateId(template.id);
    setActiveCategory(template.category);
    const filesToSet = customFiles || { ...template.files };
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, template.id);
      try {
        localStorage.setItem(`${STORAGE_FILES_KEY}_${template.id}`, JSON.stringify(filesToSet));
      } catch {}
    }
    setProjectFiles(filesToSet);
  };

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

    const newTpl: ProjectTemplate = {
      ...tpl,
      id: `${tpl.id}-${sanitizedId}`,
      name: `${trimmedName} (${tpl.name})`,
      file: primaryFile,
      startupCommand: tpl.startupCommand ? `cd ${appDir} && ${tpl.startupCommand}` : "",
      testCommand: tpl.testCommand ? `cd ${appDir} && ${tpl.testCommand}` : "",
      files: scopedFiles,
    };

    saveProjectToHistory({
      id: newTpl.id,
      name: newTpl.name,
      appName: trimmedName,
      framework: tpl.name,
      tag: tpl.tag,
      category: tpl.category,
      createdAt: new Date().toISOString(),
      templateId: tpl.id,
      primaryFile,
    });

    handleSelectTemplate(newTpl, scopedFiles);
    setIsModalOpen(false);
    setAppName("");
    setNameError("");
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
      const gitFiles: Record<string, string> = {
        "README.md": `# ${cleanRepoName}\n\nCloned from Git repository: \`${trimmedUrl}\` (branch: \`${gitBranch || "main"}\`).\n\n- Workspace directory: \`${appDir}/\`\n- Ready for AI Mentor editing and Git source control.\n`,
        [`${appDir}/main.py`]: `# Application entry point for ${cleanRepoName}\nprint("Running ${cleanRepoName}")\n`,
        [`.yuvro-developer/skills/${appDir}/SKILL.md`]: `---\nname: ${appDir}-development\ndescription: Architecture and coding rules for ${cleanRepoName}.\n---\n\n# ${cleanRepoName} Skill Guide\n- Code repository: ${trimmedUrl}\n- Source directory: ${appDir}/\n`,
        [".yuvro-developer/plan/code/1_plan_initial.md"]: "",
      };

      const gitTpl: ProjectTemplate = {
        id: `git-${Date.now()}`,
        name: `${cleanRepoName} (Git)`,
        description: `Git repository cloned from ${trimmedUrl}`,
        category: "project",
        tag: "git",
        file: `${appDir}/main.py`,
        startupCommand: `python ${appDir}/main.py`,
        testCommand: "pytest",
        files: gitFiles,
      };

      saveProjectToHistory({
        id: gitTpl.id,
        name: gitTpl.name,
        appName: cleanRepoName,
        framework: "Git Repo",
        tag: "git",
        category: "project",
        createdAt: new Date().toISOString(),
        templateId: "git",
        primaryFile: `${appDir}/main.py`,
      });

      handleSelectTemplate(gitTpl, gitFiles);
      setIsModalOpen(false);
      setGitRepoUrl("");
      setGitBranch("main");
    } catch (e: any) {
      setGitError(e?.message || "Failed to initialize Git project");
    } finally {
      setIsCloning(false);
    }
  };

  const templateSelectorButton = (
    <div className="flex items-center gap-1.5">
      {/* File Dropdown Menu */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="px-2.5 py-1 rounded-md text-xs font-medium border border-border/70 bg-card hover:bg-accent text-foreground flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
            title="File Menu"
          >
            <Menu className="w-3.5 h-3.5 text-[#f7931e]" />
            <span>File</span>
            <ChevronDown className="w-3 h-3 opacity-60 ml-0.5" />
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

      <button
        type="button"
        onClick={() => {
          setActiveModalTab("new");
          setIsModalOpen(true);
          setNameError("");
        }}
        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#f7931e] hover:bg-[#e5820f] active:bg-[#d6750d] text-white flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
        title="Create New Project (DataStructures, SQL, Python Framework: Flask, FastAPI, Django)"
      >
        <FolderPlus className="w-3.5 h-3.5" />
        <span>New Project</span>
      </button>

      {existingProjects.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setActiveModalTab("existing");
            setIsModalOpen(true);
          }}
          className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-border/80 bg-card hover:bg-accent text-muted-foreground hover:text-foreground flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer"
          title="Open Existing Projects"
        >
          <FolderKanban className="w-3.5 h-3.5 text-[#f7931e]" />
          <span className="hidden sm:inline">Projects</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-muted text-muted-foreground font-semibold">
            {existingProjects.length}
          </span>
        </button>
      )}
    </div>
  );

  return (
    <div className="w-full h-full flex flex-col overflow-hidden relative">
      <TicketIDE
        key={activeTemplate?.id || "empty"}
        slug={activeTemplate?.tag || activeTemplate?.id || "empty"}
        ticket={ticket}
        previewOverride={null}
        initialFiles={projectFiles}
        onCodeChange={handleCodeChange}
        newProjectButton={templateSelectorButton}
        headerActions={headerActions}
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
                            </p>
                            {p.createdAt && (
                              <p className="text-[10px] text-muted-foreground/70 font-mono mt-0.5">
                                Created {new Date(p.createdAt).toLocaleDateString()}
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
    </div>
  );
}

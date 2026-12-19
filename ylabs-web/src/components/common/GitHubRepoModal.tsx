import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Github,
  Globe,
  Link2,
  Loader2,
  Lock,
  X,
} from "lucide-react";
import restApiAuthUtil, { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";

export interface GitHubRepoMeta {
  githubRepoName: string;
  githubRepoUrl: string;
  githubBranch: string;
}

export interface GitHubRepoModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  subtitle?: string;
  user: any;
  projectName: string;
  projectKey?: string;
  repoUrl?: string;
  repoName?: string;
  branch?: string;
  defaultCommitMessage: string;
  redirectPath?: string;
  createEndpoint: string;
  linkEndpoint: string;
  extraEndpointPayload?: Record<string, any>;
  onRepoLinked: (meta: GitHubRepoMeta) => void;
  onCommitAndPush: (
    commitMessage: string,
    overrideRepo?: Partial<GitHubRepoMeta> & { repoName?: string; isPrivate?: boolean }
  ) => Promise<boolean>;
  extraInfo?: React.ReactNode;
}

export function GitHubRepoModal({
  open,
  onOpenChange,
  title = "GitHub Repository & Sync",
  subtitle = "Create or link a GitHub repository and push your progress",
  user,
  projectName,
  projectKey = "",
  repoUrl = "",
  repoName = "",
  branch = "main",
  defaultCommitMessage,
  redirectPath = "/",
  createEndpoint,
  linkEndpoint,
  extraEndpointPayload,
  onRepoLinked,
  onCommitAndPush,
  extraInfo,
}: GitHubRepoModalProps) {
  const [tab, setTab] = useState<"commit" | "create" | "link">(repoUrl ? "commit" : "create");
  const [repoNameInput, setRepoNameInput] = useState("");
  const [repoIsPrivate, setRepoIsPrivate] = useState(true);
  const [linkRepoInput, setLinkRepoInput] = useState("");
  const [commitMsgInput, setCommitMsgInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [needsGithubConnect, setNeedsGithubConnect] = useState(false);

  useEffect(() => {
    if (!open) return;
    const defaultSlug = (projectName || "yuvro-project")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    setRepoNameInput(repoName || defaultSlug || "yuvro-project");
    setLinkRepoInput(repoUrl || "");
    setCommitMsgInput(defaultCommitMessage);
    setError("");
    setNeedsGithubConnect(
      Boolean(user && !user?.github_username && !(user as any)?.github_connected)
    );
    setTab(repoUrl ? "commit" : "create");
  }, [open, projectName, repoName, repoUrl, defaultCommitMessage, user]);

  if (!open) return null;

  const handleConnectGithub = async () => {
    try {
      if (typeof window !== "undefined") {
        sessionStorage.setItem(
          "github_oauth_redirect",
          window.location.pathname + window.location.search
        );
      }
      const data = await yhubApiAuthUtil.get<{ authorization_url: string }>("/auth/github/connect/");
      if (data?.authorization_url) {
        window.location.href = data.authorization_url;
      }
    } catch (e: any) {
      toast.error(e?.message || "Failed to initiate GitHub connection");
    }
  };

  const handleCreateRepo = async (alsoPush: boolean) => {
    if (!user) {
      setError("Please sign in to create a GitHub repository.");
      return;
    }
    const cleanName = repoNameInput.trim();
    if (!cleanName) {
      setError("Repository name is required.");
      return;
    }
    setError("");
    setNeedsGithubConnect(false);
    setLoading(true);
    try {
      const res: any = await restApiAuthUtil.post(createEndpoint, {
        repo_name: cleanName,
        private: repoIsPrivate,
        project_key: projectKey,
        ...(extraEndpointPayload || {}),
      });
      const createdUrl = res?.github_repo_url || "";
      const createdName = res?.github_repo_name || cleanName;
      const createdBranch = res?.default_branch || branch || "main";
      onRepoLinked({
        githubRepoName: createdName,
        githubRepoUrl: createdUrl,
        githubBranch: createdBranch,
      });

      if (alsoPush) {
        const ok = await onCommitAndPush(
          commitMsgInput.trim() || `Initial commit (${createdName})`,
          {
            githubRepoUrl: createdUrl,
            githubRepoName: createdName,
            githubBranch: createdBranch,
            repoName: createdName,
            isPrivate: repoIsPrivate,
          }
        );
        if (ok) onOpenChange(false);
      } else {
        toast.success(`Created GitHub repository "${createdName}"`);
        setTab("commit");
      }
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || "Failed to create repository";
      if (msg.toLowerCase().includes("connect") || msg.toLowerCase().includes("not connected")) {
        setNeedsGithubConnect(true);
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleLinkRepo = async () => {
    if (!user) {
      setError("Please sign in to link a GitHub repository.");
      return;
    }
    const raw = linkRepoInput.trim();
    if (!raw) {
      setError("Enter owner/repo or a GitHub URL.");
      return;
    }
    setError("");
    setNeedsGithubConnect(false);
    setLoading(true);
    try {
      const res: any = await restApiAuthUtil.post(linkEndpoint, {
        repo: raw,
        project_key: projectKey,
        ...(extraEndpointPayload || {}),
      });
      const linkedUrl = res?.github_repo_url || "";
      const linkedName = res?.github_repo_name || raw;
      const linkedBranch = res?.default_branch || branch || "main";
      onRepoLinked({
        githubRepoName: linkedName,
        githubRepoUrl: linkedUrl,
        githubBranch: linkedBranch,
      });
      toast.success(`Linked GitHub repository "${linkedName}"`);
      setTab("commit");
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || "Failed to link repository";
      if (msg.toLowerCase().includes("connect") || msg.toLowerCase().includes("not connected")) {
        setNeedsGithubConnect(true);
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handlePush = async () => {
    setError("");
    setLoading(true);
    try {
      const ok = await onCommitAndPush(commitMsgInput.trim() || defaultCommitMessage, {
        githubRepoUrl: repoUrl,
        githubRepoName: repoName,
        githubBranch: branch,
        repoName: repoNameInput.trim() || repoName,
        isPrivate: repoIsPrivate,
      });
      if (ok) onOpenChange(false);
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || "Failed to push to GitHub";
      if (msg.toLowerCase().includes("connect") || msg.toLowerCase().includes("not connected")) {
        setNeedsGithubConnect(true);
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 animate-in fade-in duration-150">
      <div className="studio-theme relative w-full max-w-lg bg-white text-slate-900 border border-slate-200 rounded-xl shadow-sm flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-500 flex items-center justify-center">
              <Github className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">{title}</h2>
              <p className="text-xs text-slate-500">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!user ? (
          <div className="p-6 text-center space-y-3">
            <p className="text-xs text-slate-500">
              Sign in to your Yuvro account to create GitHub repositories and save your progress to GitHub.
            </p>
            <a
              href={`/auth?tab=signin&redirect=${encodeURIComponent(redirectPath)}`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#3B6FD4] text-white hover:bg-[#2E5BC0]"
            >
              Sign In to Continue
            </a>
          </div>
        ) : needsGithubConnect ? (
          <div className="p-6 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-600 flex items-center justify-center shrink-0">
                  <Github className="w-4 h-4" />
                </div>
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-slate-900">
                    Connect GitHub for {projectName || "this project"}
                  </p>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Your GitHub account is not connected yet. Connect GitHub first so you can link or create a repository and push commits for{" "}
                    <span className="font-medium text-slate-700">{projectName || "this project"}</span>.
                  </p>
                </div>
              </div>
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
                  {error}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConnectGithub}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Github className="w-3.5 h-3.5" />
                  Connect GitHub
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <div className="flex items-center gap-2 text-slate-700 font-medium min-w-0">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span className="truncate">Connected as @{user?.github_username || (user as any)?.username}</span>
              </div>
              {repoUrl ? (
                <a
                  href={repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 hover:text-slate-900 underline shrink-0"
                >
                  <span className="truncate max-w-[160px]">{repoName || "repo"}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <span className="text-[11px] font-medium text-slate-500 truncate max-w-[180px]">
                  Project: {projectName}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 border-b border-slate-200 pb-2">
              {repoUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setTab("commit");
                    setError("");
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                    tab === "commit"
                      ? "bg-[#3B6FD4] text-white font-semibold"
                      : "bg-slate-100 text-slate-600 hover:text-slate-900 font-medium"
                  }`}
                >
                  Commit & Push
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setTab("create");
                  setError("");
                }}
                className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                  tab === "create"
                    ? "bg-[#3B6FD4] text-white font-semibold"
                    : "bg-slate-100 text-slate-600 hover:text-slate-900 font-medium"
                }`}
              >
                Create New Repo
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("link");
                  setError("");
                }}
                className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                  tab === "link"
                    ? "bg-[#3B6FD4] text-white font-semibold"
                    : "bg-slate-100 text-slate-600 hover:text-slate-900 font-medium"
                }`}
              >
                Link Existing Repo
              </button>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
                {error}
              </div>
            )}

            {tab === "commit" ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-900">Commit Message</label>
                  <input
                    type="text"
                    value={commitMsgInput}
                    onChange={(e) => setCommitMsgInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !loading) {
                        e.preventDefault();
                        handlePush();
                      }
                    }}
                    placeholder="feat: update progress"
                    className="w-full px-3 py-2 text-xs bg-white text-slate-900 placeholder:text-slate-400 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#3B6FD4] focus:border-[#3B6FD4]"
                  />
                </div>
                {extraInfo}
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handlePush}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {loading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <GitBranch className="w-3.5 h-3.5" />
                    )}
                    <span>{loading ? "Pushing..." : "Commit & Push"}</span>
                  </button>
                </div>
              </div>
            ) : tab === "create" ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-900">New Repository Name</label>
                  <input
                    type="text"
                    value={repoNameInput}
                    onChange={(e) => setRepoNameInput(e.target.value)}
                    placeholder="my-project-repo"
                    className="w-full px-3 py-2 text-xs font-mono bg-white text-slate-900 placeholder:text-slate-400 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#3B6FD4] focus:border-[#3B6FD4]"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRepoIsPrivate(true)}
                    className={`flex-1 px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      repoIsPrivate
                        ? "border-[#3B6FD4] bg-[#EEF3FC] text-[#3B6FD4]"
                        : "border-slate-200 text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" /> Private
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepoIsPrivate(false)}
                    className={`flex-1 px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      !repoIsPrivate
                        ? "border-[#3B6FD4] bg-[#EEF3FC] text-[#3B6FD4]"
                        : "border-slate-200 text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" /> Public
                  </button>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-900">Initial Commit Message</label>
                  <input
                    type="text"
                    value={commitMsgInput}
                    onChange={(e) => setCommitMsgInput(e.target.value)}
                    placeholder="Initial commit"
                    className="w-full px-3 py-2 text-xs bg-white text-slate-900 placeholder:text-slate-400 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#3B6FD4] focus:border-[#3B6FD4]"
                  />
                </div>
                {extraInfo}
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleCreateRepo(false)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                  >
                    Create Only
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleCreateRepo(true)}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {loading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Github className="w-3.5 h-3.5" />
                    )}
                    <span>{loading ? "Creating & Pushing..." : "Create Repo & Push Progress"}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-900">
                    Existing GitHub Repository
                  </label>
                  <input
                    type="text"
                    value={linkRepoInput}
                    onChange={(e) => setLinkRepoInput(e.target.value)}
                    placeholder="owner/repo or https://github.com/owner/repo"
                    className="w-full px-3 py-2 text-xs font-mono bg-white text-slate-900 placeholder:text-slate-400 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#3B6FD4] focus:border-[#3B6FD4]"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleLinkRepo}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {loading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5" />
                    )}
                    <span>{loading ? "Linking..." : "Link Repository"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

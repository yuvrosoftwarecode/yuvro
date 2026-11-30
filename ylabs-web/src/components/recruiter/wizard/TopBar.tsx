import React, { useState, useEffect, useRef } from "react";
import { Terminal, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { useWizard } from "./WizardContext";
import { useRecruiterSidebar } from "@/lib/recruiterSidebarContext";
import { ChatHistoryItem, getStepsForCategory } from "./types";
import { generateCommandsWithAI } from "./adapters/scoringAdapter";

interface TopBarProps {
  onCancel?: () => void;
  onPublish?: () => void;
  isPublishing?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({ onCancel, onPublish, isPublishing }) => {
  const { state, setState, setStep, lockMsg, warnMsg, nextStep, prevStep, canPublish, normalizeMarksAndTime, clearAllDrafts, isCloningWorkspace } = useWizard();
  const { toggleDrawer } = useRecruiterSidebar();

  const [stepMenuOpen, setStepMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [isGeneratingCmds, setIsGeneratingCmds] = useState(false);

  const stepMenuRef = useRef<HTMLDivElement>(null);
  const historyMenuRef = useRef<HTMLDivElement>(null);
  const commandsMenuRef = useRef<HTMLDivElement>(null);

  const steps = getStepsForCategory(state.type);
  const isLastStep = state.step === steps.length;

  // Close menus on outside click or Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        stepMenuRef.current &&
        !stepMenuRef.current.contains(e.target as Node)
      ) {
        setStepMenuOpen(false);
      }
      if (
        historyMenuRef.current &&
        !historyMenuRef.current.contains(e.target as Node)
      ) {
        setHistoryOpen(false);
      }
      if (
        commandsMenuRef.current &&
        !commandsMenuRef.current.contains(e.target as Node)
      ) {
        setCommandsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setStepMenuOpen(false);
        setHistoryOpen(false);
        setCommandsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleStartupChange = (val: string) => {
    setState((prev) => ({
      ...prev,
      sc: {
        ...prev.sc,
        startup: val,
        pushed: null,
        ver: { ...prev.sc.ver, st: "idle", p: -1, done: {} },
      },
    }));
  };

  const handleTestChange = (val: string) => {
    setState((prev) => ({
      ...prev,
      sc: {
        ...prev.sc,
        test: val,
        pushed: null,
        ver: { ...prev.sc.ver, st: "idle", p: -1, done: {} },
      },
    }));
  };

  const handleGenerateCommands = async () => {
    setIsGeneratingCmds(true);
    try {
      const res = await generateCommandsWithAI(
        {
          title: state.f.title,
          description: state.f.desc,
          role: state.f.role,
          stack: state.stack,
          repoUrl: state.f.url,
          branch: state.f.branch,
        },
        state.t.tasks
      );
      const langList = state.stack.languages || [];
      const isPy =
        langList.some((l) => l.toLowerCase().includes("python")) ||
        !langList.some((l) => l.toLowerCase().includes("javascript") || l.toLowerCase().includes("typescript"));
      const ext = isPy ? "py" : "js";

      setState((prev) => ({
        ...prev,
        sc: {
          ...prev.sc,
          startup: res.startup || prev.sc.startup,
          test: res.test || prev.sc.test || (isPy ? `python yuvro_scoring_rules/main_test.${ext}` : `node yuvro_scoring_rules/main_test.${ext}`),
          pushed: null,
          ver: { ...prev.sc.ver, st: "idle", p: -1, done: {} },
        },
      }));
      toast.success("Startup and test commands generated with AI");
    } catch (err: any) {
      toast.error(err?.message || "Failed to generate commands");
    } finally {
      setIsGeneratingCmds(false);
    }
  };

  const title = state.f.title.trim() || "New question";

  const handleNewChat = () => {
    setState((prev) => {
      const msgs = prev.t.msgs;
      const chats = [...prev.t.chats];
      if (msgs.length > 0) {
        const firstUserMsg = msgs.find((m) => m.r === "u")?.t.slice(0, 36) || `Chat ${chats.length + 1}`;
        chats.unshift({
          id: `chat_${Date.now()}`,
          title: firstUserMsg,
          when: "Just now",
          msgs: [...msgs],
          runs: [...prev.t.runs],
          tasks: [...prev.t.tasks],
        });
      }
      return {
        ...prev,
        t: {
          ...prev.t,
          busy: false,
          draft: "",
          msgs: [],
          runs: [],
          chats,
          sel: null,
          ed: null,
          editMsg: null,
          editDraft: "",
        },
      };
    });
    setHistoryOpen(false);
  };

  const handleOpenChat = (item: ChatHistoryItem) => {
    setState((prev) => {
      const msgs = prev.t.msgs;
      const chats = [...prev.t.chats];
      if (msgs.length > 0) {
        const firstUserMsg = msgs.find((m) => m.r === "u")?.t.slice(0, 36) || `Chat ${chats.length + 1}`;
        chats.unshift({
          id: `chat_${Date.now()}`,
          title: firstUserMsg,
          when: "Earlier",
          msgs: [...msgs],
          runs: [...prev.t.runs],
          tasks: [...prev.t.tasks],
        });
      }
      return {
        ...prev,
        t: {
          ...prev.t,
          busy: false,
          draft: "",
          msgs: [...item.msgs],
          runs: item.runs ? [...item.runs] : prev.t.runs,
          tasks: item.tasks ? [...item.tasks] : prev.t.tasks,
          sel: null,
          ed: null,
          editMsg: null,
          editDraft: "",
        },
      };
    });
    setHistoryOpen(false);
  };

  return (
    <div className="tbar">
      <div className="tl2">
        {/* Toggle sidebar drawer */}
        <button
          type="button"
          className="ib"
          onClick={toggleDrawer}
          aria-label="Show sidebar"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <path d="M9 5v14" />
          </svg>
        </button>

        {/* Previous step */}
        <button
          type="button"
          className="ib"
          onClick={prevStep}
          aria-label="Previous step"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>

        {/* Next step */}
        <button
          type="button"
          className="ib"
          onClick={nextStep}
          disabled={state.reached <= state.step || !!lockMsg}
          aria-label="Next step"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>

        {/* Question Title & Step Switcher Menu */}
        <div className="ttw" ref={stepMenuRef}>
          <button
            type="button"
            className="ttb"
            onClick={() => setStepMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={stepMenuOpen}
          >
            <span>{title}</span>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M7 10l5 5 5-5" />
            </svg>
          </button>

          {stepMenuOpen && (
            <div className="smenu" role="menu">
              {steps.map((name, i) => {
                const k = i + 1;
                const dis = k > state.reached;
                return (
                  <button
                    key={k}
                    type="button"
                    className={`smi${k === state.step ? " cur" : ""}`}
                    role="menuitem"
                    disabled={dis}
                    onClick={() => {
                      setStep(k);
                      setStepMenuOpen(false);
                    }}
                  >
                    {k} {name}
                  </button>
                );
              })}
              <div className="smsep" />
              <button
                type="button"
                className="smi"
                role="menuitem"
                onClick={() => {
                  setStepMenuOpen(false);
                  onCancel?.();
                }}
              >
                Exit to question bank
              </button>
            </div>
          )}
        </div>

        {/* Chat History Dropdown */}
        <div className="hw" ref={historyMenuRef}>
          <button
            type="button"
            className="lk"
            onClick={() => setHistoryOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={historyOpen}
          >
            Chat history
          </button>

          {historyOpen && (
            <div className="smenu hm" role="menu">
              <button
                type="button"
                className="smi"
                role="menuitem"
                onClick={handleNewChat}
              >
                New chat
              </button>
              <div className="smsep" />
              <p className="hl">
                {state.t.chats.length > 0 ? "Recent chats" : "No earlier chats"}
              </p>
              {state.t.chats.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="smi hi2"
                  role="menuitem"
                  onClick={() => handleOpenChat(c)}
                >
                  <span className="hti">{c.title}</span>
                  <span className="mut sm">{c.when}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Commands Dropdown (Startup & Test) */}
        {state.type === "lab" && (
          <div className="hw" ref={commandsMenuRef}>
            <button
              type="button"
              className="lk flex items-center gap-1.5"
              onClick={() => setCommandsOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={commandsOpen}
              title="Configure startup and test commands"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Commands</span>
              <ChevronDown className="h-3 w-3" />
            </button>

            {commandsOpen && (
              <div
                className="smenu"
                role="menu"
                style={{
                  width: "320px",
                  padding: "12px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                  zIndex: 60,
                }}
              >
                <div>
                  <label htmlFor="topbar-cmd-startup" className="block text-[11px] font-medium text-muted-foreground mb-1">
                    Startup Command
                  </label>
                  <input
                    id="topbar-cmd-startup"
                    type="text"
                    value={state.sc.startup}
                    onChange={(e) => handleStartupChange(e.target.value)}
                    placeholder="e.g. python manage.py runserver"
                    className="w-full h-7 rounded border border-border bg-background px-2 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>

                <div>
                  <label htmlFor="topbar-cmd-test" className="block text-[11px] font-medium text-muted-foreground mb-1">
                    Test Command
                  </label>
                  <input
                    id="topbar-cmd-test"
                    type="text"
                    value={state.sc.test}
                    onChange={(e) => handleTestChange(e.target.value)}
                    placeholder="e.g. python yuvro_scoring_rules/main_test.py"
                    className="w-full h-7 rounded border border-border bg-background px-2 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-border/50">
                  <button
                    type="button"
                    className="lk sm"
                    onClick={handleGenerateCommands}
                    disabled={isGeneratingCmds}
                    style={{ textDecoration: "underline", padding: 0 }}
                  >
                    {isGeneratingCmds ? "Generating…" : "Generate with AI"}
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    style={{ padding: "2px 8px", fontSize: "11px" }}
                    onClick={() => setCommandsOpen(false)}
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="tr2">
        {!(state.type === "lab" && state.step === 4) && (
          <>
            <span className={`sm ${warnMsg ? "wr" : "mut"}`}>
              {lockMsg || warnMsg}
            </span>
            {warnMsg && (
              <button
                type="button"
                className="lk sm"
                onClick={normalizeMarksAndTime}
                style={{ textDecoration: "underline", fontWeight: 500 }}
              >
                Normalize
              </button>
            )}
          </>
        )}
        <button
          type="button"
          className="lk"
          onClick={clearAllDrafts}
          title="Clear all cached drafts and reset"
        >
          Reset draft
        </button>
        <button
          type="button"
          className="lk"
          onClick={onCancel}
        >
          Cancel
        </button>
        {!(state.type === "lab" && state.step === 4) && (
          isLastStep ? (
            <button
              type="button"
              className="btn"
              onClick={onPublish}
              disabled={!canPublish || isPublishing}
            >
              {isPublishing ? "Publishing..." : "Publish question"}
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              onClick={nextStep}
              disabled={!!lockMsg || isCloningWorkspace}
            >
              {isCloningWorkspace ? "Generating starter..." : "Continue"}
            </button>
          )
        )}
      </div>
    </div>
  );
};

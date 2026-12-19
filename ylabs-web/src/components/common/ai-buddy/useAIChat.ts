import { useCallback, useEffect, useRef, useState } from "react";
import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import { creditEvents } from "@/context/creditEvents";

const uuidv4 = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

export type ChatMessage = {
  id: string;
  message_type: "user" | "assistant" | "system";
  content: string;
  created_at?: string;
  planted_challenge_key?: string;
};

export type AIGatewayAfterResponsePayload = {
  prompt: string;
  response: string;
  mode: string;
  provider?: string;
  model_name?: string;
  is_byok?: boolean;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  response_time_ms?: number;
  context_chars?: number;
};

type ChatSessionSummary = {
  id: string;
  title?: string;
  created_at?: string;
  [key: string]: unknown;
};

type Agent = { id: string; name: string; provider?: string; model_name?: string };

const useAIChat = (config?: {
  getContext?: () => string;
  persistenceKey?: string;
  chatTitle?: string;
  selectedAgentId?: string | null;
  defaultAgentSelector?: (agents: Agent[]) => string | null;
  mode?: string;
  useByok?: boolean;
  byokProvider?: string | null;
  aiDisabled?: boolean;
  aiDisabledReason?: string;
  onBeforeSend?: (prompt: string, mode: string) => Promise<{ allowed: boolean; reason?: string }>;
  onAfterResponse?: (
    payload: AIGatewayAfterResponsePayload,
  ) => Promise<{ injected_note?: string; planted_challenge_key?: string } | void>;
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [suggestedPrompts, setSuggestedPrompts] = useState<string[]>([]);
  const [activeStream, setActiveStream] = useState<{ id: string; content: string } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastPromptRef = useRef<{ content: string; extraContext?: string } | null>(null);

  const getContext = config?.getContext;
  const persistenceKey = config?.persistenceKey;
  const selectedAgentId = config?.selectedAgentId;
  const defaultAgentSelector = config?.defaultAgentSelector;
  const mode = config?.mode || "ask";
  const useByok = config?.useByok;
  const byokProvider = config?.byokProvider;
  const aiDisabled = config?.aiDisabled;
  const aiDisabledReason = config?.aiDisabledReason;
  const onBeforeSend = config?.onBeforeSend;
  const onAfterResponse = config?.onAfterResponse;

  const getScopedStorageKey = useCallback(() => {
    const base = persistenceKey || "default";
    return `ai-mentor-session-${base}-${mode}`;
  }, [persistenceKey, mode]);

  useEffect(() => {
    const storageKey = getScopedStorageKey();

    const initSession = async () => {
      setMessages([]);
      setSessionId(null);

      const savedSessionId = localStorage.getItem(storageKey);
      if (savedSessionId) {
        try {
          const data = await yhubApiAuthUtil.get<{ id: string; messages: ChatMessage[] }>(
            `/sessions/${savedSessionId}/`,
          );
          if (data && data.id) {
            setSessionId(data.id);
            if (data.messages && Array.isArray(data.messages)) {
              setMessages(data.messages);
            }
          } else {
            localStorage.removeItem(storageKey);
          }
        } catch (e) {
          console.warn("Failed to load saved session", e);
          localStorage.removeItem(storageKey);
        }
      }
    };

    initSession();
  }, [getScopedStorageKey]);

  useEffect(() => {
    const loadAgents = async () => {
      try {
        const data = await yhubApiAuthUtil.get<Agent[]>("/agents/");
        if (Array.isArray(data)) {
          setAgents(data);
        }
      } catch (error) {
        console.warn("Failed to fetch agents", error);
      }
    };

    loadAgents();
  }, []);

  useEffect(() => {
    const context = getContext?.()?.toLowerCase() || "";

    if (!context) {
      setSuggestedPrompts([
        "Start coding",
        "Show me an example",
        "Run tests",
      ]);
      return;
    }

    const prompts: string[] = [];

    if (context.includes("configure automated yuvro scoring rules") || context.includes("role: you are helping a recruiter")) {
      prompts.push("Create scoring rules for this task");
      prompts.push("Add edge-case assertions");
      prompts.push("Refine test & error messages");
      setSuggestedPrompts(prompts);
      return;
    }

    // Only show general contextual prompts (exclude repetitive test prompt actions)
    if (context.includes("code") || context.includes("function") || context.includes("class")) {
      prompts.push("Complete this code");
      prompts.push("Optimize performance");
      prompts.push("Add error handling");
    }
    // General fallback for ticket context
    else {
      prompts.push("Write the solution");
      prompts.push("Create a plan");
      prompts.push("Guide next steps");
    }
    setSuggestedPrompts(Array.from(new Set(prompts)).slice(0, 3));
  }, []);

  const resolveDefaultAgentId = useCallback(() => {
    if (selectedAgentId) return selectedAgentId;
    if (defaultAgentSelector) {
      const picked = defaultAgentSelector(agents);
      if (picked) return picked;
    }
    if (byokProvider) {
      const byokAgent = agents.find((a) => a.provider === byokProvider);
      if (byokAgent?.id) return byokAgent.id;
    }
    return agents[0]?.id || null;
  }, [selectedAgentId, defaultAgentSelector, byokProvider, agents]);

  const ensureSession = useCallback(async () => {
    if (sessionId) return sessionId;

    try {
      const agentId = resolveDefaultAgentId();
      if (!agentId) {
        const localId = `local-${uuidv4()}`;
        setSessionId(localId);
        return localId;
      }

      const response = await yhubApiAuthUtil.post<{ id: string }>("/sessions/", {
        ai_agent: agentId,
        page: "learn",
        title: config?.chatTitle || "AI Mentor Chat",
        page_content: getContext?.() || "",
        mode: mode || "ask",
      });

      if (response?.id) {
        setSessionId(response.id);
        const storageKey = getScopedStorageKey();
        localStorage.setItem(storageKey, response.id);
        return response.id;
      }
    } catch (error) {
      console.warn("Failed to create AI session", error);
    }

    const fallbackSessionId = `local-${uuidv4()}`;
    setSessionId(fallbackSessionId);
    return fallbackSessionId;
  }, [resolveDefaultAgentId, config?.chatTitle, getContext, sessionId, mode, getScopedStorageKey]);

  const sendMessage = useCallback(
    async (content: string, extraContext?: string) => {
      if (aiDisabled) {
        setMessages((prev) => [
          ...prev,
          {
            id: `error-${uuidv4()}`,
            message_type: "assistant",
            content: aiDisabledReason || "AI assistance is currently disabled.",
            created_at: new Date().toISOString(),
          },
        ]);
        return;
      }

      if (onBeforeSend) {
        try {
          const check = await onBeforeSend(content, mode);
          if (check && !check.allowed) {
            setMessages((prev) => [
              ...prev,
              {
                id: `error-${uuidv4()}`,
                message_type: "assistant",
                content: check.reason || "AI request blocked by session budget or policy.",
                created_at: new Date().toISOString(),
              },
            ]);
            return;
          }
        } catch (err) {
          console.warn("onBeforeSend check failed", err);
        }
      }

      const assistantMsgId = `srv-${uuidv4()}`;
      const userMessage: ChatMessage = {
        id: `user-${uuidv4()}`,
        message_type: "user",
        content,
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => [
        ...prev,
        userMessage,
        {
          id: assistantMsgId,
          message_type: "assistant",
          content: "",
          created_at: new Date().toISOString(),
        },
      ]);
      setIsLoading(true);

      try {
        const sid = await ensureSession();
        const baseUrl =
          import.meta.env.VITE_YHUB_BACKEND_API_BASE_URL ||
          import.meta.env.VITE_BACKEND_API_BASE_URL ||
          "/api";
        const endpoint =
          sid && !sid.startsWith("local-")
            ? `${baseUrl}/sessions/${sid}/send_message/`
            : `${baseUrl}/chat/quick_chat/`;

        const fullPageContent = [getContext?.() || "", extraContext || ""].filter(Boolean).join("\n\n");
        const payload = {
          message: content,
          temperature: 0.7,
          max_tokens: 4096,
          page_content: fullPageContent,
          stream: true,
          ai_agent_id: resolveDefaultAgentId(),
          ...(useByok !== undefined ? { use_byok: useByok } : {}),
          ...(byokProvider ? { byok_provider: byokProvider } : {}),
        };

        const streamingBufferRef = { current: "" };
        const displayedBufferRef = { current: "" };
        let isStreamingDone = false;
        let hasReceivedFirstToken = false;
        let hasEmittedInsufficient = false;
        let typingTimer: ReturnType<typeof setTimeout> | null = null;
        let finalData: Record<string, unknown> | null = null;

        const abortController = new AbortController();
        abortControllerRef.current = abortController;
        lastPromptRef.current = { content, extraContext };

        // Get the token using yhubApiAuthUtil which handles token refresh
        let token = yhubApiAuthUtil.getAuthToken();
        if (!token) {
          console.error("No authentication token found. User may not be logged in.");
          const errorMsg = "Please log in to use AI Chat";
          setMessages((m) => m.filter((msg) => msg.id !== assistantMsgId));
          setMessages((prev) => [...prev, {
            id: `error-${uuidv4()}`,
            message_type: "assistant",
            content: errorMsg,
            created_at: new Date().toISOString(),
          }]);
          setIsLoading(false);
          return;
        }

        let response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
          signal: abortController.signal,
        });

        // Handle 401 with token refresh retry
        if (response.status === 401) {
          console.warn("Initial request returned 401. Attempting to refresh token...");
          try {
            const refreshed = await yhubApiAuthUtil.forceRefreshToken();
            if (refreshed) {
              const newToken = yhubApiAuthUtil.getAuthToken();
              if (newToken) {
                console.log("Token refreshed successfully. Retrying request...");
                response = await fetch(endpoint, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${newToken}`,
                  },
                  body: JSON.stringify(payload),
                  signal: abortController.signal,
                });
              }
            }
          } catch (refreshError) {
            console.error("Token refresh failed:", refreshError);
          }
        }

        if (!response.ok) {
          if (response.status === 401) {
            console.error("Authentication failed: Unable to authenticate. Please log in.");
            const errorMsg = "Please log in to use AI Chat";
            setMessages((m) => m.filter((msg) => msg.id !== assistantMsgId));
            setMessages((prev) => [...prev, {
              id: `error-${uuidv4()}`,
              message_type: "assistant",
              content: errorMsg,
              created_at: new Date().toISOString(),
            }]);
            setIsLoading(false);
            return;
          }
          if (response.status === 402) {
            let errPayload: Record<string, unknown> = {};
            try {
              errPayload = await response.json();
            } catch {
              // ignore JSON parse failure
            }
            const available =
              typeof errPayload?.available === "number" ? errPayload.available : undefined;
            const required =
              typeof errPayload?.required === "number" ? errPayload.required : undefined;
            const message =
              typeof errPayload?.message === "string"
                ? errPayload.message
                : typeof errPayload?.detail === "string"
                ? errPayload.detail
                : "Insufficient credits to start AI session.";

            setMessages((m) => m.filter((msg) => msg.id !== assistantMsgId));
            creditEvents.emitInsufficient({ available, required, message });
            setIsLoading(false);
            return;
          }
          console.error("API Response Error:", response.status, response.statusText);
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        if (!response.body) throw new Error("ReadableStream not supported.");

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let chunkCount = 0;

        console.log("Starting to read stream from endpoint:", endpoint);

        let hasNotifiedGateway = false;
        const notifyGatewayAfterResponse = async (metaData: Record<string, unknown> | null) => {
          if (hasNotifiedGateway || !onAfterResponse) return;
          hasNotifiedGateway = true;
          const rawResp = streamingBufferRef.current;
          if (!rawResp) return;
          try {
            const gatewayRes = await onAfterResponse({
              prompt: content,
              response: rawResp,
              mode,
              provider: typeof metaData?.provider === "string" ? metaData.provider : undefined,
              model_name: typeof metaData?.model_name === "string" ? metaData.model_name : undefined,
              is_byok: typeof metaData?.is_byok === "boolean" ? metaData.is_byok : undefined,
              prompt_tokens: typeof metaData?.prompt_tokens === "number" ? metaData.prompt_tokens : undefined,
              completion_tokens: typeof metaData?.completion_tokens === "number" ? metaData.completion_tokens : undefined,
              total_tokens: typeof metaData?.tokens_used === "number" ? metaData.tokens_used : undefined,
              response_time_ms: typeof metaData?.response_time_ms === "number" ? metaData.response_time_ms : undefined,
              context_chars: fullPageContent.length,
            });
            if (gatewayRes && (gatewayRes.injected_note || gatewayRes.planted_challenge_key)) {
              const updatedContent = gatewayRes.injected_note
                ? `${streamingBufferRef.current}${gatewayRes.injected_note}`
                : streamingBufferRef.current;
              streamingBufferRef.current = updatedContent;
              const finalMsgId = typeof metaData?.message_id === "string" ? metaData.message_id : assistantMsgId;
              setMessages((m) =>
                m.map((msg) =>
                  msg.id === assistantMsgId || msg.id === finalMsgId
                    ? {
                        ...msg,
                        content: updatedContent,
                        ...(gatewayRes.planted_challenge_key
                          ? { planted_challenge_key: gatewayRes.planted_challenge_key }
                          : {}),
                      }
                    : msg,
                ),
              );
            }
          } catch (gwErr) {
            console.warn("Gateway post-response hook failed:", gwErr);
          }
        };

        const processTyping = () => {
          if (typingTimer) return;
          const tick = () => {
            const target = streamingBufferRef.current;
            const current = displayedBufferRef.current;
            if (current.length < target.length) {
              const backlog = target.length - current.length;
              const increment =
                backlog > 400 ? 32 : backlog > 150 ? 16 : backlog > 50 ? 8 : backlog > 15 ? 4 : 2;
              const next = target.slice(0, current.length + increment);
              displayedBufferRef.current = next;
              setActiveStream({ id: assistantMsgId, content: next });
              setMessages((m) =>
                m.map((msg) => (msg.id === assistantMsgId ? { ...msg, content: next } : msg)),
              );
              typingTimer = setTimeout(tick, backlog > 50 ? 5 : 12);
            } else {
              typingTimer = null;
              if (isStreamingDone && finalData) {
                const finalMsgId = typeof finalData.message_id === "string" ? finalData.message_id : assistantMsgId;
                void (async () => {
                  await notifyGatewayAfterResponse(finalData);
                  setMessages((m) =>
                    m.map((msg) =>
                      msg.id === assistantMsgId || msg.id === finalMsgId
                        ? {
                            ...msg,
                            id: finalMsgId,
                            content: streamingBufferRef.current,
                          }
                        : msg,
                    ),
                  );
                  setActiveStream(null);
                })();
              }
            }
          };
          tick();
        };

        while (true) {
          const { value, done: readerDone } = await reader.read();
          chunkCount++;
          if (value) {
            console.log(`Chunk ${chunkCount} received:`, value.length, "bytes");
          }
          if (readerDone) {
            console.log("Stream reader done after", chunkCount, "chunks. Final buffer:", buffer);
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex;
          while ((newlineIndex = buffer.indexOf("\n\n")) >= 0) {
            const rawMessage = buffer.slice(0, newlineIndex).trim();
            buffer = buffer.slice(newlineIndex + 2);
            if (rawMessage.startsWith("data: ")) {
              try {
                const dataStr = rawMessage.substring(6).trim();
                if (dataStr === "[DONE]") {
                  console.log("Stream completed with [DONE]");
                  isStreamingDone = true;
                  continue;
                }
                const data = JSON.parse(dataStr);
                console.log("Received stream data:", data);
                
                if (data.chunk) {
                  if (!hasReceivedFirstToken) {
                    hasReceivedFirstToken = true;
                    streamingBufferRef.current = data.chunk;
                    processTyping();
                  } else {
                    streamingBufferRef.current += data.chunk;
                    if (!typingTimer) processTyping();
                  }
                } else if (data.done) {
                  console.log("Stream marked as done");
                  isStreamingDone = true;
                  finalData = data;
                  if (data.credits_used !== undefined && typeof data.credits_used === "number") {
                    creditEvents.emitRefresh();
                  }
                } else if (data.error || data.error_code === "insufficient_credits") {
                  if (data.error_code === "insufficient_credits") {
                    if (!hasEmittedInsufficient) {
                      hasEmittedInsufficient = true;
                      const available =
                        typeof data.available === "number" ? data.available : undefined;
                      const required =
                        typeof data.required === "number" ? data.required : undefined;
                      const message =
                        typeof data.error === "string"
                          ? data.error
                          : "Insufficient credits to continue response.";
                      creditEvents.emitInsufficient({ available, required, message });
                    }
                    setMessages((m) =>
                      m.map((msg) =>
                        msg.id === assistantMsgId
                          ? {
                              ...msg,
                              content: streamingBufferRef.current
                                ? `${streamingBufferRef.current}\n\n*(Session paused: insufficient credits)*`
                                : "Session paused: insufficient credits.",
                            }
                          : msg,
                      ),
                    );
                  } else {
                    console.error("Backend sent error in stream:", data.error);
                    const errorText = typeof data.error === "string" ? data.error : JSON.stringify(data.error);
                    const finalErrContent = (streamingBufferRef.current ? `${streamingBufferRef.current}\n\n` : "") + errorText;
                    setMessages((m) =>
                      m.map((msg) =>
                        msg.id === assistantMsgId
                          ? { ...msg, content: finalErrContent }
                          : msg,
                      ),
                    );
                  }
                  isStreamingDone = true;
                  setActiveStream(null);
                  setIsLoading(false);
                }
              } catch (e) {
                console.error("Parse error:", e, "Raw message:", rawMessage);
              }
            }
          }
        }

        // Ensure final state is set
        if (streamingBufferRef.current && !isStreamingDone) {
          console.log("Stream ended but finalizing buffered content");
          isStreamingDone = true;
          setMessages((m) =>
            m.map((msg) =>
              msg.id === assistantMsgId
                ? { ...msg, content: streamingBufferRef.current }
                : msg,
            ),
          );
          setActiveStream(null);
          void notifyGatewayAfterResponse(finalData);
        } else if (isStreamingDone && !hasNotifiedGateway && streamingBufferRef.current) {
          void notifyGatewayAfterResponse(finalData);
        }
      } catch (error: any) {
        if (error?.name === "AbortError") {
          console.log("AI chat stream aborted by user.");
          return;
        }
        const errorText = error?.message || "I hit an error while processing your request. Please try again.";
        const assistantMessage: ChatMessage = {
          id: `assistant-${uuidv4()}`,
          message_type: "assistant",
          content: `Error: ${errorText}`,
          created_at: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, assistantMessage]);
        console.error("AI chat failed", error);
      } finally {
        abortControllerRef.current = null;
        setIsLoading(false);
      }
    },
    [
      ensureSession,
      getContext,
      resolveDefaultAgentId,
      useByok,
      byokProvider,
      aiDisabled,
      aiDisabledReason,
      onBeforeSend,
      onAfterResponse,
      mode,
    ],
  );

  const stopGeneration = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setActiveStream(null);
    setIsLoading(false);
  }, []);

  const retryLastPrompt = useCallback(() => {
    if (!lastPromptRef.current || isLoading) return;
    const { content, extraContext } = lastPromptRef.current;
    // Remove the last assistant message (or error) if it's there
    setMessages((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].message_type === "assistant") {
        return prev.slice(0, -1);
      }
      return prev;
    });
    sendMessage(content, extraContext);
  }, [isLoading, sendMessage]);

  const startNewChat = useCallback(() => {
    const storageKey = getScopedStorageKey();
    localStorage.removeItem(storageKey);
    setSessionId(null);
    setMessages([]);
  }, [getScopedStorageKey]);

  const [sessionHistory, setSessionHistory] = useState<ChatSessionSummary[]>([]);

  const fetchHistory = useCallback(async () => {
    try {
      const url = mode ? `/sessions/?mode=${encodeURIComponent(mode)}` : "/sessions/";
      const data = await yhubApiAuthUtil.get<ChatSessionSummary[]>(url);
      if (Array.isArray(data)) {
        setSessionHistory(data);
      }
    } catch (error) {
      console.warn("Failed to fetch session history", error);
    }
  }, [mode]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const loadSession = useCallback(
    async (id: string) => {
      const storageKey = getScopedStorageKey();
      try {
        const data = await yhubApiAuthUtil.get<{ id: string; messages: ChatMessage[] }>(
          `/sessions/${id}/`,
        );
        if (data && data.id) {
          setSessionId(data.id);
          localStorage.setItem(storageKey, data.id);
          setMessages(data.messages || []);
        }
      } catch (e) {
        console.warn("Failed to load session", e);
      }
    },
    [getScopedStorageKey],
  );

  return {
    messages,
    setMessages,
    sendMessage,
    isLoading,
    stopGeneration,
    retryLastPrompt,
    canRetry: Boolean(lastPromptRef.current),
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
  };
};

export default useAIChat;

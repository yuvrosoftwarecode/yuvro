import React, { useState, useEffect, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/profile-ui/Button";
import { userKeysService, UserAIKeyItem } from "@/services/userKeysService";
import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import { toast } from "@/lib/toastStore";
import {
  Key,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Trash2,
  RefreshCw,
  Eye,
  EyeOff,
  Sparkles,
} from "lucide-react";

export interface BackendAIAgent {
  id: string;
  name: string;
  provider?: string;
  model_name?: string;
}

interface BYOKModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeysChanged?: (savedProvider?: string) => void;
  agents?: BackendAIAgent[];
  initialProvider?: string | null;
}

const PROVIDER_META: Record<
  string,
  { name: string; badge?: string; portalUrl: string; placeholder: string }
> = {
  gemini: {
    name: "Google Gemini",
    badge: "Free Tier",
    portalUrl: "https://aistudio.google.com/app/apikey",
    placeholder: "AIzaSy...",
  },
  openai: {
    name: "OpenAI",
    portalUrl: "https://platform.openai.com/api-keys",
    placeholder: "sk-proj-...",
  },
  anthropic: {
    name: "Anthropic Claude",
    portalUrl: "https://console.anthropic.com/settings/keys",
    placeholder: "sk-ant-...",
  },
  deepseek: {
    name: "DeepSeek",
    portalUrl: "https://platform.deepseek.com/api_keys",
    placeholder: "sk-...",
  },
};

export const BYOKModal: React.FC<BYOKModalProps> = ({
  isOpen,
  onClose,
  onKeysChanged,
  agents: passedAgents,
  initialProvider,
}) => {
  const [keys, setKeys] = useState<UserAIKeyItem[]>([]);
  const [fetchedAgents, setFetchedAgents] = useState<BackendAIAgent[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>(initialProvider || "deepseek");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const agents = passedAgents && passedAgents.length > 0 ? passedAgents : fetchedAgents;

  // Derive available providers from active backend AI agents
  const providers = useMemo(() => {
    const grouped = new Map<string, string[]>();
    for (const ag of agents) {
      const p = ag.provider?.toLowerCase();
      if (!p) continue;
      if (!grouped.has(p)) grouped.set(p, []);
      if (ag.name) grouped.get(p)!.push(ag.name);
    }

    if (grouped.size === 0) {
      return Object.entries(PROVIDER_META).map(([id, meta]) => ({
        id,
        ...meta,
        models: [] as string[],
      }));
    }

    return Array.from(grouped.entries()).map(([id, models]) => {
      const meta = PROVIDER_META[id] || {
        name: id.charAt(0).toUpperCase() + id.slice(1),
        portalUrl: "#",
        placeholder: "Enter API key...",
      };
      return {
        id,
        ...meta,
        models,
      };
    });
  }, [agents]);

  const fetchKeys = async () => {
    if (!yhubApiAuthUtil.getAuthToken()) return;
    try {
      const data = await userKeysService.getKeys();
      setKeys(data);
    } catch {
      // Non-blocking
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    fetchKeys();
    setApiKeyInput("");
    if (initialProvider) {
      setSelectedProvider(initialProvider);
    } else if (providers.length > 0 && !providers.some((p) => p.id === selectedProvider)) {
      setSelectedProvider(providers[0].id);
    }

    if ((!passedAgents || passedAgents.length === 0) && yhubApiAuthUtil.getAuthToken()) {
      yhubApiAuthUtil
        .get<BackendAIAgent[]>("/agents/")
        .then((data) => {
          if (Array.isArray(data)) setFetchedAgents(data);
        })
        .catch(() => {});
    }
  }, [isOpen, initialProvider]);

  const handleSaveKey = async () => {
    if (!apiKeyInput.trim()) {
      toast.error("Please enter a valid API key.");
      return;
    }

    setIsSubmitting(true);
    try {
      const saved = await userKeysService.saveKey(selectedProvider, apiKeyInput.trim());
      setKeys((prev) => [...prev.filter((k) => k.provider !== selectedProvider), saved]);
      setApiKeyInput("");
      onKeysChanged?.(saved.provider);

      if (saved.is_valid) {
        toast.success(`Connected ${saved.provider.toUpperCase()} key for AI Mentor!`);
      } else {
        toast.info(saved.error_message || "Key saved, but validation returned a warning.");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to save API key.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string, provider: string) => {
    try {
      await userKeysService.deleteKey(id);
      setKeys((prev) => prev.filter((k) => k.id !== id));
      onKeysChanged?.();
      toast.success(`${provider.toUpperCase()} key removed.`);
    } catch {
      toast.error("Failed to delete key.");
    }
  };

  const handleTestKey = async (keyItem: UserAIKeyItem) => {
    setTestingId(keyItem.id);
    try {
      const updated = await userKeysService.testStoredKey(keyItem.id);
      setKeys((prev) => prev.map((k) => (k.id === updated.id ? updated : k)));
      onKeysChanged?.();
      if (updated.is_valid) {
        toast.success(`${keyItem.provider.toUpperCase()} connection verified!`);
      } else {
        toast.error(updated.error_message || "Key test failed.");
      }
    } catch {
      toast.error("Test failed.");
    } finally {
      setTestingId(null);
    }
  };

  const selectedProviderMeta = providers.find((p) => p.id === selectedProvider) || providers[0];

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg p-5 bg-background border-border shadow-2xl">
        <DialogHeader className="space-y-1 text-left">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
              <Key className="w-4 h-4" />
            </div>
            <div>
              <DialogTitle className="text-base font-bold">Manage BYOK API Keys</DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Add keys for your backend AI Mentor models. Toggle BYOK On/Off anytime from the model switcher.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Status Callout */}
        <div className="p-2.5 rounded-lg border border-primary/20 bg-primary/5 text-xs flex items-center gap-2 text-foreground">
          <Sparkles className="w-4 h-4 text-primary shrink-0" />
          <span>
            Keys are AES-256 encrypted. Requests using your own key deduct <strong>0 credits</strong>.
          </span>
        </div>

        {/* Existing Configured Keys */}
        {keys.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
              Saved Keys
            </p>
            <div className="space-y-1.5">
              {keys.map((k) => {
                const isTesting = testingId === k.id;
                return (
                  <div
                    key={k.id}
                    className="flex items-center justify-between p-2 rounded-lg border border-border bg-muted/40 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground uppercase text-[11px]">
                        {k.provider}
                      </span>
                      <code className="text-[11px] font-mono text-muted-foreground bg-background/80 px-1.5 py-0.5 rounded border border-border/40">
                        {k.key_hint}
                      </code>
                      {k.is_valid ? (
                        <span className="text-[10px] text-emerald-600 bg-emerald-500/10 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          Valid
                        </span>
                      ) : (
                        <span className="text-[10px] text-destructive bg-destructive/10 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                          <AlertCircle className="w-2.5 h-2.5" />
                          Invalid
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleTestKey(k)}
                        disabled={isTesting}
                        className="text-muted-foreground hover:text-foreground p-1 transition-colors"
                        title="Re-test key"
                      >
                        <RefreshCw className={`w-3 h-3 ${isTesting ? "animate-spin" : ""}`} />
                      </button>
                      <button
                        onClick={() => handleDelete(k.id, k.provider)}
                        className="text-destructive/80 hover:text-destructive p-1 transition-colors"
                        title="Remove key"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Add / Update Key Section (derived from backend AIAgents) */}
        <div className="space-y-2 pt-2 border-t border-border">
          <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
            Select Provider (from AI Mentor Models)
          </p>

          <div className="grid grid-cols-2 gap-2 text-xs">
            {providers.map((p) => {
              const isSelected = selectedProvider === p.id;
              const hasKey = keys.some((k) => k.provider === p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedProvider(p.id)}
                  className={`p-2 rounded-lg border text-left transition-colors ${
                    isSelected
                      ? "border-primary bg-primary/10 text-primary font-semibold"
                      : "border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate">{p.name}</span>
                    {hasKey ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                    ) : p.badge ? (
                      <span className="text-[9px] bg-emerald-500/10 text-emerald-600 px-1 rounded uppercase font-bold shrink-0">
                        {p.badge}
                      </span>
                    ) : null}
                  </div>
                  {p.models.length > 0 && (
                    <div className="text-[10px] text-muted-foreground font-normal truncate mt-0.5">
                      {p.models.join(", ")}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          <div className="relative pt-1">
            <input
              type={showKey ? "text" : "password"}
              placeholder={selectedProviderMeta?.placeholder || "Enter API key"}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              className="w-full text-xs font-mono px-3 py-2 pr-9 rounded-md border border-input bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <button
              type="button"
              onClick={() => setShowKey(!showKey)}
              className="absolute right-2.5 top-3.5 text-muted-foreground hover:text-foreground"
            >
              {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="flex items-center justify-between pt-1">
            {selectedProviderMeta?.portalUrl && selectedProviderMeta.portalUrl !== "#" ? (
              <a
                href={selectedProviderMeta.portalUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-primary hover:underline flex items-center gap-1"
              >
                Get {selectedProviderMeta.name} key <ExternalLink className="w-2.5 h-2.5" />
              </a>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={onClose} className="text-xs h-7">
                Done
              </Button>
              <Button
                size="sm"
                disabled={isSubmitting || !apiKeyInput.trim()}
                onClick={handleSaveKey}
                className="text-xs h-7"
              >
                {isSubmitting ? "Validating..." : "Save Key"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
export default BYOKModal;

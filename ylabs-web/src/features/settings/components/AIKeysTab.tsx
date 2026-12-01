import React, { useState, useEffect, useMemo } from "react";
import { Card } from "@/components/profile-ui/Card";
import { Button } from "@/components/profile-ui/Button";
import { ConfirmDialog } from "@/components/profile-ui/ConfirmDialog";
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

interface BackendAgent {
  id: string;
  name: string;
  provider?: string;
  model_name?: string;
}

interface ProviderConfig {
  id: string;
  name: string;
  badge?: string;
  description: string;
  portalUrl: string;
  placeholder: string;
  hint: string;
  models?: string[];
}

const PROVIDER_META: Record<string, Omit<ProviderConfig, "id" | "models">> = {
  gemini: {
    name: "Google Gemini",
    badge: "Free Tier Available",
    description: "Connect your Google AI Studio key for Gemini models.",
    portalUrl: "https://aistudio.google.com/app/apikey",
    placeholder: "AIzaSy...",
    hint: "Keys start with 'AIzaSy'",
  },
  openai: {
    name: "OpenAI",
    description: "Connect your personal OpenAI API key.",
    portalUrl: "https://platform.openai.com/api-keys",
    placeholder: "sk-proj-...",
    hint: "Keys start with 'sk-'",
  },
  anthropic: {
    name: "Anthropic Claude",
    description: "Connect your Anthropic console API key for Claude models.",
    portalUrl: "https://console.anthropic.com/settings/keys",
    placeholder: "sk-ant-...",
    hint: "Keys start with 'sk-ant-'",
  },
  deepseek: {
    name: "DeepSeek",
    description: "Connect your DeepSeek API key for DeepSeek models.",
    portalUrl: "https://platform.deepseek.com/api_keys",
    placeholder: "sk-...",
    hint: "Keys start with 'sk-'",
  },
};

export const AIKeysTab: React.FC = () => {
  const [keys, setKeys] = useState<UserAIKeyItem[]>([]);
  const [agents, setAgents] = useState<BackendAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [inputKeys, setInputKeys] = useState<Record<string, string>>({});
  const [showInput, setShowInput] = useState<Record<string, boolean>>({});
  const [savingProvider, setSavingProvider] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserAIKeyItem | null>(null);

  const fetchKeys = async () => {
    try {
      setLoading(true);
      const [keyData, agentData] = await Promise.all([
        userKeysService.getKeys(),
        yhubApiAuthUtil.get<BackendAgent[]>("/agents/").catch(() => []),
      ]);
      setKeys(keyData);
      if (Array.isArray(agentData)) {
        setAgents(agentData);
      }
    } catch {
      toast.error("Failed to load AI keys.");
    } finally {
      setLoading(false);
    }
  };

  const providers = useMemo<ProviderConfig[]>(() => {
    const grouped = new Map<string, string[]>();
    for (const ag of agents) {
      const p = ag.provider?.toLowerCase();
      if (!p) continue;
      if (!grouped.has(p)) grouped.set(p, []);
      if (ag.name) grouped.get(p)!.push(ag.name);
    }

    if (grouped.size === 0) {
      return Object.entries(PROVIDER_META).map(([id, meta]) => ({ id, ...meta }));
    }

    return Array.from(grouped.entries()).map(([id, models]) => {
      const meta = PROVIDER_META[id] || {
        name: id.charAt(0).toUpperCase() + id.slice(1),
        description: `Connect your ${id} API key.`,
        portalUrl: "#",
        placeholder: "Enter API key...",
        hint: "",
      };
      return {
        id,
        ...meta,
        models,
      };
    });
  }, [agents]);

  useEffect(() => {
    fetchKeys();
  }, []);

  const handleSave = async (provider: string) => {
    const rawKey = inputKeys[provider]?.trim();
    if (!rawKey) {
      toast.error("Please enter a valid API key.");
      return;
    }

    setSavingProvider(provider);
    try {
      const saved = await userKeysService.saveKey(provider, rawKey);
      setKeys((prev) => {
        const filtered = prev.filter((k) => k.provider !== provider);
        return [...filtered, saved];
      });
      setInputKeys((prev) => ({ ...prev, [provider]: "" }));

      if (saved.is_valid) {
        toast.success(`Successfully connected your ${provider.toUpperCase()} API key!`);
      } else {
        toast.info(
          saved.error_message || "API key saved, but live provider verification reported an issue."
        );
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Failed to save API key.");
    } finally {
      setSavingProvider(null);
    }
  };

  const handleTestExisting = async (keyItem: UserAIKeyItem) => {
    setTestingId(keyItem.id);
    try {
      const updated = await userKeysService.testStoredKey(keyItem.id);
      setKeys((prev) => prev.map((k) => (k.id === updated.id ? updated : k)));
      if (updated.is_valid) {
        toast.success(`Connection verified! ${keyItem.provider.toUpperCase()} is active.`);
      } else {
        toast.error(updated.error_message || "Key test failed.");
      }
    } catch (err: any) {
      toast.error(err?.message || "Verification request failed.");
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await userKeysService.deleteKey(deleteTarget.id);
      setKeys((prev) => prev.filter((k) => k.id !== deleteTarget.id));
      toast.success(`${deleteTarget.provider.toUpperCase()} key removed.`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete key.");
    } finally {
      setDeleteTarget(null);
    }
  };

  const handleToggle = async (keyItem: UserAIKeyItem) => {
    try {
      const updated = await userKeysService.toggleActive(keyItem.id, !keyItem.is_active);
      setKeys((prev) => prev.map((k) => (k.id === updated.id ? updated : k)));
      toast.success(
        `${keyItem.provider.toUpperCase()} BYOK ${updated.is_active ? "enabled" : "disabled"}.`
      );
    } catch {
      toast.error("Failed to update key status.");
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="border-b border-border pb-4">
        <div className="flex items-center gap-2">
          <Key className="w-5 h-5 text-primary" />
          <h2 className="text-lg font-bold text-foreground">Bring Your Own Key (BYOK)</h2>
        </div>
        <p className="text-xs text-muted-foreground mt-1 max-w-2xl leading-relaxed">
          Configure your personal AI provider API keys to unlock unlimited AI Mentor assistance in
          YLabs without consuming platform credits. Your keys are encrypted at rest with AES-256 and
          never shared.
        </p>
      </div>

      {/* Info Banner */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 flex items-start gap-3">
        <Sparkles className="w-5 h-5 text-primary mt-0.5 shrink-0" />
        <div className="text-xs space-y-1">
          <p className="font-semibold text-foreground">
            How BYOK works in YLabs
          </p>
          <p className="text-muted-foreground leading-relaxed">
            When you solve tickets in Ticket IDE or ask questions to the AI Mentor, requests will be
            routed through your active personal keys. No platform credits are deducted when using your
            own key!
          </p>
        </div>
      </div>

      {/* Provider Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {providers.map((prov) => {
          const keyItem = keys.find((k) => k.provider === prov.id);
          const isConfigured = Boolean(keyItem);
          const isSaving = savingProvider === prov.id;
          const isTesting = testingId === keyItem?.id;

          return (
            <Card
              key={prov.id}
              className={`p-5 flex flex-col justify-between space-y-4 border transition-all ${
                isConfigured && keyItem?.is_active
                  ? "border-primary/40 bg-card shadow-sm"
                  : "border-border/60 bg-card/60"
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-sm text-foreground">{prov.name}</h3>
                      {prov.badge && (
                        <span className="text-[10px] font-semibold tracking-wide uppercase px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          {prov.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">{prov.description}</p>
                    {prov.models && prov.models.length > 0 && (
                      <p className="text-[11px] text-foreground/80 mt-1.5 font-medium">
                        Models: {prov.models.join(", ")}
                      </p>
                    )}
                  </div>

                  {isConfigured && (
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded-full flex items-center gap-1 shrink-0 ${
                        keyItem?.is_valid
                          ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
                          : "bg-destructive/10 text-destructive border border-destructive/20"
                      }`}
                    >
                      {keyItem?.is_valid ? (
                        <>
                          <CheckCircle2 className="w-3 h-3" />
                          {keyItem.is_active ? "Active" : "Disabled"}
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-3 h-3" />
                          Needs Review
                        </>
                      )}
                    </span>
                  )}
                </div>

                {/* Stored Key Info */}
                {isConfigured && keyItem ? (
                  <div className="pt-2 border-t border-border/50 space-y-2 text-xs">
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span>Stored Key:</span>
                      <code className="font-mono bg-muted/60 px-2 py-0.5 rounded text-foreground">
                        {keyItem.key_hint}
                      </code>
                    </div>

                    {keyItem.error_message && (
                      <div className="text-[11px] text-destructive bg-destructive/10 p-2 rounded border border-destructive/20">
                        {keyItem.error_message}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      <label className="text-xs font-medium text-foreground cursor-pointer flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={keyItem.is_active}
                          onChange={() => handleToggle(keyItem)}
                          className="rounded border-border text-primary focus:ring-primary"
                        />
                        Use for AI Mentor
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleTestExisting(keyItem)}
                          disabled={isTesting}
                          className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${isTesting ? "animate-spin" : ""}`} />
                          {isTesting ? "Testing..." : "Test"}
                        </button>

                        <button
                          onClick={() => setDeleteTarget(keyItem)}
                          className="text-xs text-destructive/80 hover:text-destructive flex items-center gap-1 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Input Section for Unconfigured Key */
                  <div className="pt-2 border-t border-border/50 space-y-2 text-xs">
                    <div className="relative">
                      <input
                        type={showInput[prov.id] ? "text" : "password"}
                        placeholder={prov.placeholder}
                        value={inputKeys[prov.id] || ""}
                        onChange={(e) =>
                          setInputKeys((prev) => ({ ...prev, [prov.id]: e.target.value }))
                        }
                        className="w-full text-xs font-mono px-3 py-2 pr-9 rounded-md border border-input bg-background text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowInput((prev) => ({ ...prev, [prov.id]: !prev[prov.id] }))
                        }
                        className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                      >
                        {showInput[prov.id] ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <a
                        href={prov.portalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-primary hover:underline flex items-center gap-1"
                      >
                        Get {prov.name} API key <ExternalLink className="w-3 h-3" />
                      </a>

                      <Button
                        size="sm"
                        disabled={isSaving || !inputKeys[prov.id]?.trim()}
                        onClick={() => handleSave(prov.id)}
                        className="text-xs h-7 px-3"
                      >
                        {isSaving ? "Validating..." : "Connect Key"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {/* Confirmation Dialog for deletion */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Remove API Key"
        description={`Are you sure you want to remove your ${deleteTarget?.provider.toUpperCase()} API key? AI Mentor will revert to using platform credits for this provider.`}
        confirmLabel="Remove Key"
        onConfirm={handleDelete}
      />
    </div>
  );
};
export default AIKeysTab;

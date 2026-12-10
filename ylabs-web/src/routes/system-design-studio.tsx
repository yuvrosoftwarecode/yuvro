import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { SystemDesignFileTree, InlineTreeAction } from "@/components/sysdesign/SystemDesignFileTree";
import { getSystemDesignLab, getSystemDesignCriteria, SYSTEM_DESIGN_SPRINTS } from "@/lib/systemDesign";
import { labs, tickets, type Status } from "@/lib/dummy";
import { invalidateStudentStats } from "@/lib/studentStats";
import { Button } from "@/components/ui/button";
import YuvroLogo from "@/assets/YuvroLogo.png";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { DiffBadge, StatusBadge } from "@/components/Badges";
import restApiAuthUtil from "@/utils/RestApiAuthUtil";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  GitBranch,
  Database,
  FileText,
  FileCode2,
  ChevronDown,
  Download,
  Sparkles,
  X,
  Users,
  BookOpen,
  Lightbulb,
  Key,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Columns3,
  Square,
  Maximize2,
  Minimize2,
  Clock,
  Zap,
  Send,
  Play,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  Check,
  Upload,
  RotateCcw,
  Lock,
  Unlock,
  Github,
  ExternalLink,
  Search,
  Folder,
  FolderOpen,
  FilePlus,
  FolderPlus,
  FolderKanban,
  Trash2,
  Plus,
  Eye,
  Wand2,
  Code2,
  Copy
} from "lucide-react";
import { AIMentor } from "@/components/common/ai-buddy/AIMentor";
import { useAuth } from "@/lib/auth";
import { GitHubRepoModal, type GitHubRepoMeta } from "@/components/common/GitHubRepoModal";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  evaluateSystemDesign,
  convertResultToReport,
  type DesignEvaluation,
} from "@/lib/systemDesignEvaluation";
import {
  evaluateSystemDesign as evaluateSystemDesignRules,
  type SystemDesignEvaluationResult,
} from "@/lib/systemDesignEvaluator";
import { EvaluationResults } from "@/components/sysdesign/EvaluationResults";
import { ApiDesigner, ApiDocs, type ApiEndpoint } from "@/components/sysdesign/ApiDesigner";
import { ErdBoard } from "@/components/sysdesign/ErdBoard";
import { NotesPanel, MarkdownPreview } from "@/components/sysdesign/MarkdownNotes";
import { DiagramBoard, HldEditor, type SDNode, type SDEdge, type Sel } from "@/components/sysdesign/DesignCanvas";
import { SystemDesignBottomPanel } from "@/components/sysdesign/SystemDesignBottomPanel";
import { WalletBalanceBadge } from "@/components/credits/WalletBalanceBadge";
import { parsePlanStructure, buildPlanMarkdown, type PlanTask } from "@/components/common/ai-buddy/AIMentor";
import { AdminShell } from "@/components/admin/AdminShell";

export const Route = createFileRoute("/system-design-studio")({
  head: () => ({ meta: [{ title: "System Design Studio · Yuvro Labs" }] }),
  component: Studio,
});

type Tab = "hld" | "sequence" | "schema" | "api";
type Notes = Partial<Record<Tab, string>>;
const LS = "yuvro-sds-v2";

type Design = {
  nodes: SDNode[];
  edges: SDEdge[];
  seq: string;
  schema: string;
  apis: ApiEndpoint[];
  notes: Notes;
  plans?: Record<string, string>;
  customFiles?: Record<string, string>;
};
const EMPTY: Design = { nodes: [], edges: [], seq: "", schema: "", apis: [], notes: {}, plans: {}, customFiles: {} };
const api = (id: string, method: string, path: string, summary: string, request: unknown, status: string, response: unknown): ApiEndpoint =>
  ({ id, method, path, summary, request: request == null ? "" : JSON.stringify(request, null, 2), status, response: response == null ? "" : JSON.stringify(response, null, 2) });

const n = (id: string, label: string, icon: string, x: number, y: number, tag?: string): SDNode => ({ id, kind: label.toLowerCase(), label, icon, x, y, tag });
const e = (from: string, to: string, label?: string): SDEdge => ({ id: `${from}-${to}`, from, to, label });

const DEFAULT_SEQ = `sequenceDiagram
  autonumber
  actor U as User
  participant LB as Load Balancer
  participant S as URL Service
  participant C as Redis
  participant D as Postgres
  U->>LB: GET /abc123
  LB->>S: forward
  S->>C: GET abc123
  alt cache hit
    C-->>S: long_url
  else cache miss
    S->>D: SELECT long_url
    D-->>S: long_url
    S->>C: SET abc123
  end
  S-->>U: 301 Redirect`;

const DEFAULT_SCHEMA = `// dbdiagram-style (DBML)
Table users {
  id bigint [pk]
  email varchar [unique]
  created_at timestamp
}

Table urls {
  id bigint [pk]
  short_code varchar [unique]
  long_url text
  user_id bigint [ref: > users.id]
  expires_at timestamp
}

Table clicks {
  id bigint [pk]
  url_id bigint [ref: > urls.id]
  country varchar
  clicked_at timestamp
}`;

function loadState(key: string) {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
}

function saveState(key: string, data: any) {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(key, JSON.stringify(data)); } catch { }
}

// ---------- DBML -> mermaid erDiagram ----------
function dbmlToMermaid(src: string): { code: string; error?: string } {
  const tables: { name: string; cols: { name: string; type: string; key: string }[] }[] = [];
  const rels: string[] = [];
  const re = /Table\s+(\w+)\s*\{([\s\S]*?)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const name = m[1];
    const cols: { name: string; type: string; key: string }[] = [];
    for (const raw of m[2].split("\n")) {
      const line = raw.replace(/\/\/.*$/, "").trim();
      if (!line) continue;
      const cm = line.match(/^(\w+)\s+([\w()]+)\s*(\[(.*)\])?/);
      if (!cm) continue;
      const attrs = cm[4] ?? "";
      let key = attrs.includes("pk") ? "PK" : attrs.includes("unique") ? "UK" : "";
      const ref = attrs.match(/ref:\s*([<>-])\s*(\w+)\.(\w+)/);
      if (ref) {
        key = "FK";
        const card = ref[1] === ">" ? "}o--||" : ref[1] === "<" ? "||--o{" : "||--||";
        rels.push(`  ${name} ${card} ${ref[2]} : "${cm[1]}"`);
      }
      cols.push({ name: cm[1], type: cm[2].replace(/[()]/g, "_"), key });
    }
    tables.push({ name, cols });
  }
  if (!tables.length) return { code: "", error: "No tables found. Use: Table name { col type [pk] }" };
  const body = tables.map(t => `  ${t.name} {\n${t.cols.map(c => `    ${c.type} ${c.name}${c.key ? " " + c.key : ""}`).join("\n")}\n  }`).join("\n");
  return { code: `erDiagram\n${body}\n${rels.join("\n")}` };
}

// ---------- Mermaid renderer ----------
let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
function getMermaid() {
  if (!mermaidReady) mermaidReady = import("mermaid").then(m => {
    const dark = document.documentElement.classList.contains("dark");
    m.default.initialize({ startOnLoad: false, theme: dark ? "dark" : "default", securityLevel: "strict" });
    return m.default;
  });
  return mermaidReady;
}
let rid = 0;
function MermaidView({ code }: { code: string }) {
  const [svg, setSvg] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const mm = await getMermaid();
        await mm.parse(code);
        const { svg } = await mm.render(`mmd-${++rid}`, code);
        if (alive) { setSvg(svg); setErr(""); }
      } catch (e) { if (alive) setErr(e instanceof Error ? e.message.split("\n").slice(0, 3).join("\n") : String(e)); }
    }, 350);
    return () => { alive = false; clearTimeout(t); };
  }, [code]);
  return (
    <div className="relative h-full overflow-auto p-6">
      {err && <pre className="mb-3 whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/10 p-2 text-[11px] text-destructive">{err}</pre>}
      <div className="flex justify-center [&_svg]:max-w-full [&_svg]:h-auto" dangerouslySetInnerHTML={{ __html: svg }} />
    </div>
  );
}

function SplitEditor({ value, onChange, preview, hint, onOpenExamples }: {
  value: string;
  onChange: (v: string) => void;
  preview: React.ReactNode;
  hint: string;
  onOpenExamples?: () => void;
}) {
  return (
    <div className="grid h-full grid-cols-1 md:grid-cols-[minmax(320px,40%)_1fr]">
      <div className="flex min-h-0 flex-col border-r bg-card">
        <div className="border-b px-3 py-1.5 text-[11px] text-muted-foreground bg-muted/20 flex items-center justify-between gap-1">
          <span className="truncate">{hint}</span>
          {onOpenExamples && (
            <button
              type="button"
              onClick={onOpenExamples}
              className="p-1 rounded-md border border-border/70 hover:bg-[#f7931e]/10 text-muted-foreground hover:text-[#f7931e] transition-colors shrink-0 cursor-pointer"
              title="View Examples"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#f7931e]" />
            </button>
          )}
        </div>
        <textarea value={value} onChange={e => onChange(e.target.value)} spellCheck={false}
          className="min-h-[300px] flex-1 resize-none bg-background p-3 font-mono text-[12.5px] leading-relaxed text-foreground outline-none" />
      </div>
      <div className="min-h-0 bg-background">{preview}</div>
    </div>
  );
}

// ---------- Examples ----------
function scenarioExample(slug: string): Design {
  const design = getSystemDesignLab(slug);
  const service = design?.service ?? "URL Service";
  const subject = design?.subject ?? "URL Shortener";
  const isUrl = slug === "systemdesign-url-shortener";
  const nodes = [
    n("n1", "Web Client", "🖥️", 0, 160), n("n2", "Load Balancer", "⚖️", 220, 160),
    n("n3", service, "⚙️", 440, 70), n("n4", service, "⚙️", 440, 250),
    n("n5", "Redis", "⚡", 680, 70), n("n6", "PostgreSQL", "🐘", 680, 250),
  ];
  const edges = [e("n1", "n2", "HTTPS"), e("n2", "n3"), e("n2", "n4"), e("n3", "n5", "read"), e("n4", "n6", "write")];
  const seq = isUrl ? DEFAULT_SEQ : `sequenceDiagram
  autonumber
  actor U as User
  participant A as API Gateway
  participant S as ${service}
  participant D as Database
  participant Q as Event Queue
  U->>A: ${design?.action ?? "Create request"}
  A->>S: Validate request
  S->>D: Check availability and create record
  D-->>S: Confirm transaction
  S->>Q: Publish confirmation event
  S-->>U: Return confirmation`;
  const schema = isUrl ? DEFAULT_SCHEMA : slug === "systemdesign" ? `Table users {
  id bigint [pk]
  email varchar [unique]
}
Table products {
  id bigint [pk]
  name varchar
  stock int
  price decimal
}
Table orders {
  id bigint [pk]
  user_id bigint [ref: > users.id]
  status varchar
}
Table order_items {
  id bigint [pk]
  order_id bigint [ref: > orders.id]
  product_id bigint [ref: > products.id]
  quantity int
}` : `Table users {
  id bigint [pk]
  email varchar [unique]
}
Table events {
  id bigint [pk]
  name varchar
  starts_at timestamp
}
Table seats {
  id bigint [pk]
  event_id bigint [ref: > events.id]
  seat_number varchar
}
Table bookings {
  id bigint [pk]
  user_id bigint [ref: > users.id]
  seat_id bigint [ref: > seats.id]
  status varchar
  expires_at timestamp
}`;
  const ent = design?.entity ?? "urls";
  const apis = isUrl ? [
    api("a1", "POST", "/api/v1/urls", "Create a short URL", { long_url: "https://example.com/very/long", custom_alias: null, expires_at: null }, "201 Created", { short_code: "abc123", short_url: "https://yu.vr/abc123" }),
    api("a2", "GET", "/{short_code}", "Redirect to the long URL", null, "301 Moved Permanently", { Location: "https://example.com/very/long" }),
    api("a3", "GET", "/api/v1/urls/{short_code}/stats", "Click analytics", null, "200 OK", { clicks: 1520, top_countries: ["IN", "US"] }),
    api("a4", "DELETE", "/api/v1/urls/{short_code}", "Delete a short URL", null, "204 No Content", null),
  ] : [
    api("a1", "GET", slug === "systemdesign" ? "/api/v1/products?page=1" : "/api/v1/events/{id}/seats", slug === "systemdesign" ? "List catalog" : "Seat availability", null, "200 OK", slug === "systemdesign" ? { items: [{ id: 7, name: "Headphones", price: 59.0, stock: 12 }], next_page: 2 } : { seats: [{ id: 101, number: "A1", status: "available" }] }),
    api("a2", "POST", `/api/v1/${ent}`, design?.action ?? "Create", slug === "systemdesign" ? { items: [{ product_id: 7, quantity: 1 }], idempotency_key: "c0ffee-42" } : { seat_ids: [101, 102], idempotency_key: "c0ffee-42" }, "201 Created", { id: 9001, status: slug === "systemdesign" ? "PENDING_PAYMENT" : "HELD", expires_at: "2026-10-14T16:10:00Z" }),
    api("a3", "GET", `/api/v1/${ent}/{id}`, "Fetch status", null, "200 OK", { id: 9001, status: "CONFIRMED" }),
    api("a4", "PATCH", `/api/v1/${ent}/{id}`, "Cancel", { status: "CANCELLED" }, "200 OK", { id: 9001, status: "CANCELLED" }),
  ];
  const notes: Notes = {
    hld: isUrl ? "## Requirements\n- Shorten URLs, redirect < 50ms p99\n- 100M URLs/month, read:write 100:1\n\n## Estimates\n- ~40 writes/s, ~4k reads/s\n\n## Trade-offs\n- **Cache-aside Redis** in front of Postgres: fast reads, risk of stale entries on delete\n" : `## ${subject} requirements\n- ${slug === "systemdesign" ? "Prevent overselling and duplicate payments" : "Prevent double booking and expire unpaid seat holds"}\n- Define availability, latency and capacity targets\n\n## Trade-offs\n- Stateless services behind a load balancer scale horizontally\n`,
    sequence: "## Flow notes\n- Cache miss path adds one DB round-trip\n- Use **idempotency keys** on writes so retries are safe\n",
    schema: "## Schema decisions\n- Unique index on the natural key\n- Shard by `id` hash once a single node is not enough\n",
    api: "## API decisions\n- Version in the path (`/api/v1`)\n- `POST` returns **201** with the created resource\n- Cursor pagination for list endpoints\n",
  };
  return { nodes, edges, seq, schema, apis, notes };
}

const USERS_TASKS_SAMPLE: Design = {
  nodes: [
    n("u1", "Web Client", "🖥️", 0, 60), n("u2", "Mobile App", "📱", 0, 220),
    n("u3", "CloudFront", "🛰️", 210, 60, "AWS"), n("u4", "API Gateway", "🚪", 210, 220, "AWS"),
    n("u5", "Auth Service", "🔐", 430, 60), n("u6", "Task Service", "⚙️", 430, 220),
    n("u7", "Redis", "⚡", 650, 140), n("u8", "PostgreSQL", "🐘", 650, 300),
    n("u9", "SQS", "📬", 430, 380, "AWS"), n("u10", "Notification Service", "🔔", 650, 440),
  ],
  edges: [
    e("u1", "u3", "HTTPS"), e("u3", "u4"), e("u2", "u4", "HTTPS"), e("u4", "u5", "JWT"), e("u4", "u6", "REST"),
    e("u6", "u7", "cache"), e("u6", "u8", "SQL"), e("u5", "u8"), e("u6", "u9", "task.assigned"), e("u9", "u10", "consume"),
  ],
  seq: `sequenceDiagram
  autonumber
  actor U as User
  participant G as API Gateway
  participant A as Auth Service
  participant T as Task Service
  participant DB as PostgreSQL
  participant Q as SQS
  U->>G: POST /users/42/tasks
  G->>A: Verify JWT
  A-->>G: user_id = 42
  G->>T: createTask(user_id, title, due_at)
  T->>DB: INSERT INTO user_tasks
  DB-->>T: task_id = 1001
  T->>Q: publish task.assigned
  T-->>U: 201 Created { id: 1001 }`,
  schema: `// users & user_tasks — dbdiagram-style
Table users {
  id bigint [pk]
  email varchar [unique]
  name varchar
  created_at timestamp
}

Table user_tasks {
  id bigint [pk]
  user_id bigint [ref: > users.id]
  title varchar
  status varchar // todo | in_progress | done
  priority int
  due_at timestamp
  created_at timestamp
}`,
  apis: [
    api("s1", "POST", "/api/v1/users", "Sign up", { email: "asha@example.com", name: "Asha" }, "201 Created", { id: 42, email: "asha@example.com" }),
    api("s2", "POST", "/api/v1/users/{id}/tasks", "Create a task", { title: "Write HLD", priority: 2, due_at: "2026-10-20T10:00:00Z" }, "201 Created", { id: 1001, status: "todo" }),
    api("s3", "GET", "/api/v1/users/{id}/tasks?status=todo&cursor=", "List tasks", null, "200 OK", { items: [{ id: 1001, title: "Write HLD", status: "todo" }], next_cursor: null }),
    api("s4", "PATCH", "/api/v1/tasks/{task_id}", "Update status", { status: "done" }, "200 OK", { id: 1001, status: "done" }),
    api("s5", "DELETE", "/api/v1/tasks/{task_id}", "Delete a task", null, "204 No Content", null),
  ],
  notes: {
    hld: `## users & user_tasks — requirements
- Users sign up, create tasks, filter by status, get reminders before due_at
- 1M users, ~20 tasks/user, read:write 10:1

## Trade-offs
- Cache task lists per user in Redis, invalidate on write
- SQS decouples notifications from the write path
`,
    sequence: "## Notes\n- JWT verified at the gateway, services trust `user_id`\n- Event published **after** commit (outbox pattern)\n",
    schema: "## Indexes\n- `(user_id, status)` on user_tasks\n- `email` unique on users\n",
    api: "## Notes\n- Tasks nested under users for creation and listing\n- Cursor pagination on list\n",
  },
};

function ExamplesDialog({ tab, scenario, subject, onClose, onUseTab, onLoadAll }: {
  tab: Tab; scenario: Design; subject: string; onClose: () => void;
  onUseTab: (d: Design) => void; onLoadAll: (d: Design) => void;
}) {
  const [src, setSrc] = useState<"scenario" | "users">("scenario");
  const d = src === "scenario" ? scenario : USERS_TASKS_SAMPLE;
  const code = tab === "sequence" ? d.seq : tab === "schema" ? d.schema : tab === "api" ? d.apis.map(a => `${a.method} ${a.path}${a.summary ? `  # ${a.summary}` : ""}${a.request ? `\nRequest:\n${a.request}` : ""}${a.response ? `\nResponse ${a.status ?? ""}:\n${a.response}` : ""}`).join("\n\n") : JSON.stringify({ components: d.nodes.map(x => x.label), connections: d.edges.map(x => `${d.nodes.find(y => y.id === x.from)?.label} → ${d.nodes.find(y => y.id === x.to)?.label}${x.label ? ` (${x.label})` : ""}`) }, null, 2);
  const label = { hld: "HLD · Architecture", sequence: "Sequence diagram", schema: "DB schema", api: "REST API" }[tab];
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-background/95 backdrop-blur-md" onClick={onClose}>
      <div className="flex h-full w-full flex-col overflow-hidden bg-card" onClick={ev => ev.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border/80 px-4 py-3 bg-muted/30">
          <Sparkles className="h-4 w-4 text-[#f7931e]" />
          <div className="text-sm font-semibold text-foreground">Example · {label}</div>
          <div className="ml-2 inline-flex rounded-md border border-border/70 p-0.5 text-xs bg-background">
            <button onClick={() => setSrc("scenario")} className={`rounded px-2.5 py-1 transition-colors ${src === "scenario" ? "bg-[#f7931e] text-white font-medium" : "text-muted-foreground hover:text-foreground"}`}>{subject}</button>
            <button onClick={() => setSrc("users")} className={`rounded px-2.5 py-1 transition-colors ${src === "users" ? "bg-[#f7931e] text-white font-medium" : "text-muted-foreground hover:text-foreground"}`}>users & user_tasks</button>
          </div>
          <button onClick={onClose} className="ml-auto rounded p-1 hover:bg-[#f7931e]/10 text-muted-foreground hover:text-foreground transition-colors" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(360px,35%)_1fr]">
          <div className="flex min-h-0 flex-col border-r bg-card">
            <div className="border-b px-3 py-1.5 text-[11px] text-muted-foreground bg-muted/20 font-medium">{tab === "hld" ? "Components & connections" : "Code"}</div>
            <pre className="min-h-0 flex-1 overflow-auto bg-background p-3 font-mono text-[12px] leading-relaxed text-foreground">{code}</pre>
          </div>
          <div className="min-h-0 bg-background flex flex-col">
            {tab === "hld" ? <DiagramBoard key={src} nodes={d.nodes} edges={d.edges} readOnly />
              : tab === "schema" ? <ErdBoard key={src} src={d.schema} />
                : tab === "api" ? <ApiDocs apis={d.apis} />
                  : <MermaidView code={d.seq} />}
          </div>
          {d.notes[tab] && <div className="max-h-40 overflow-auto border-t bg-card p-3 md:col-span-2"><div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Solution notes</div><MarkdownPreview src={d.notes[tab]!} /></div>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3 bg-muted/20">
          <Button size="sm" onClick={() => onUseTab(d)} className="bg-[#f7931e] hover:bg-[#e5820f] active:bg-[#d6750d] text-white transition-colors">
            <Sparkles className="h-3.5 w-3.5 mr-1.5" />
            Load in Editor
          </Button>
        </div>
      </div>
    </div>
  );
}



function Studio() {
  const { user } = useAuth();
  const isAdmin = user && (user.roles?.ylabs === "admin" || user.role === "admin");

  if (isAdmin) {
    return (
      <AdminShell title="System Design Studio" fullBleed>
        <div className="flex-1 min-h-0 w-full h-full flex flex-col overflow-hidden">
          <SystemDesignStudio slug="systemdesign-url-shortener" isStandaloneStudio={true} />
        </div>
      </AdminShell>
    );
  }

  return <SystemDesignStudio slug="systemdesign-url-shortener" isStandaloneStudio={true} />;
}

export const LANDING_SAMPLE_DESIGN: Design = {
  nodes: [
    { id: "n1", kind: "web client", label: "Web Client", icon: "🖥️", x: 40, y: 160 },
    { id: "n2", kind: "load balancer", label: "Load Balancer", icon: "⚖️", x: 240, y: 160 },
    { id: "n3", kind: "url service", label: "URL Service (A)", icon: "⚙️", x: 460, y: 70 },
    { id: "n4", kind: "url service", label: "URL Service (B)", icon: "⚙️", x: 460, y: 250 },
    { id: "n5", kind: "redis", label: "Redis Cache", icon: "⚡", x: 700, y: 70 },
    { id: "n6", kind: "postgresql", label: "PostgreSQL", icon: "🐘", x: 700, y: 250 },
  ],
  edges: [
    { id: "n1-n2", from: "n1", to: "n2", label: "HTTPS" },
    { id: "n2-n3", from: "n2", to: "n3" },
    { id: "n2-n4", from: "n2", to: "n4" },
    { id: "n3-n5", from: "n3", to: "n5", label: "read cache" },
    { id: "n4-n6", from: "n4", to: "n6", label: "write / read miss" },
  ],
  seq: `sequenceDiagram
  autonumber
  actor U as User
  participant LB as Load Balancer
  participant S as URL Service
  participant C as Redis Cache
  participant DB as PostgreSQL
  U->>LB: GET /{shortCode}
  LB->>S: Route to available instance
  S->>C: GET {shortCode}
  alt Cache Hit
    C-->>S: Return original URL
  else Cache Miss
    S->>DB: SELECT original_url WHERE short_code = ?
    DB-->>S: Return original URL
    S->>C: SET {shortCode} = original_url (TTL 24h)
  end
  S-->>U: 302 Temporary Redirect (Location: URL)`,
  schema: `Table urls {
  id bigint [pk]
  short_code varchar(10) [unique]
  original_url text
  created_at timestamp
  expires_at timestamp
  clicks integer [default: 0]
}

Table users {
  id bigint [pk]
  email varchar [unique]
  created_at timestamp
}

Table analytics {
  id bigint [pk]
  url_id bigint [ref: > urls.id]
  ip_address varchar
  user_agent text
  visited_at timestamp
}`,
  apis: [
    {
      id: "a1",
      method: "POST",
      path: "/api/v1/urls",
      summary: "Create short URL",
      request: '{\n  "long_url": "https://yuvro.com/engineering/simulation-labs",\n  "custom_alias": "yvr-labs"\n}',
      status: "201 Created",
      response: '{\n  "short_code": "yvr-labs",\n  "short_url": "https://yvr.to/yvr-labs",\n  "created_at": "2026-10-29T00:00:00Z"\n}',
    },
    {
      id: "a2",
      method: "GET",
      path: "/{short_code}",
      summary: "Redirect to target URL",
      request: "",
      status: "302 Found",
      response: "Location: https://yuvro.com/engineering/simulation-labs",
    },
    {
      id: "a3",
      method: "GET",
      path: "/api/v1/urls/{short_code}/stats",
      summary: "URL click analytics",
      request: "",
      status: "200 OK",
      response: '{\n  "short_code": "yvr-labs",\n  "total_clicks": 3482,\n  "unique_visitors": 2105\n}',
    },
  ],
  notes: {
    hld: "## Architecture Notes\n- Stateless service replicas behind an L7 load balancer scale horizontally based on traffic\n- Redis cluster acts as a high-speed LRU cache for 95% of redirect reads\n- PostgreSQL handles persistent storage with read replicas across multiple availability zones",
    sequence: "## Redirect Flow\n- User issues GET for short code\n- Service queries Redis first (< 5ms latency)\n- On cache miss, queries DB, populates cache with 24h TTL, and returns 302 redirect",
    schema: "## Data Model\n- `urls` table indexed on `short_code` for O(1) B-tree lookup\n- Analytics recorded asynchronously to avoid redirect latency",
    api: "## Endpoint Contracts\n- POST /api/v1/urls generates unique short code\n- GET /{shortCode} returns 302 Found\n- GET /api/v1/urls/{shortCode}/stats returns click analytics",
  },
};

export const LANDING_DEFAULT_TICKET = {
  title: "Design a Scalable URL Shortener",
  tag: "System Design",
  difficulty: "Beginner",
  xp: 120,
  estMin: 35,
  status: "In Progress",
  description: `## Problem Overview
Design a distributed URL shortening service (like Bitly or TinyURL) that converts long URLs into compact, unique short links and redirects users with minimal latency.

### Core Requirements
1. **Shorten URL:** Accept a long URL and return a unique 7-character short link.
2. **Redirection:** When a user visits \`https://yvr.to/{shortCode}\`, immediately redirect them to the original URL (target latency < 10ms for cached links).
3. **High Availability & Caching:** Heavy read traffic (100:1 read-to-write ratio). Cache popular links in Redis to protect the primary database.
4. **Analytics & Durability:** Persist URL mappings in PostgreSQL and record access counts.

### Architecture Pillars
- **HLD:** Position Web Client, Load Balancer, stateless URL Service instances, Redis cache, and PostgreSQL database. Connect read & write paths.
- **Sequence:** Model client request flow for cache-hit and cache-miss redirection.
- **DB Schema:** Design \`urls\` and \`users\` tables with appropriate primary and unique keys in DBML.
- **REST API:** Define endpoints for creating links and retrieving click analytics.`,
  hints: [
    "Use a Load Balancer to distribute traffic evenly across stateless URL Service replicas.",
    "Place Redis in front of PostgreSQL to serve 90%+ of read requests directly from cache.",
    "Return HTTP 302 Found (Temporary Redirect) instead of 301 so all redirect requests pass through your service for accurate click analytics.",
  ],
  tasks: [
    { id: "t1", title: "Add Web Client, Load Balancer, URL Service and PostgreSQL", description: "Place core components on the canvas and establish primary HTTPS connectivity." },
    { id: "t2", title: "Add Redis Cache for read traffic", description: "Connect URL Service to Redis for low-latency cached redirection lookups." },
    { id: "t3", title: "Separate read and write paths", description: "Label edges to distinguish cache reads from database persistence writes." },
    { id: "t4", title: "Define sequence flow, DB schema, and API contracts", description: "Switch between Sequence, DB Schema, and REST API tabs to complete the design." },
  ],
  solution: {
    explanation: "A production URL shortener uses a multi-tier architecture: DNS/CDN → Layer 7 Load Balancer → Stateless URL Service cluster → In-memory Redis Cache Cluster (LRU eviction) → Multi-AZ PostgreSQL with read replicas. High availability is achieved through horizontal scaling of application nodes and active-passive database failover.",
  },
};

export function SystemDesignStudio({
  slug,
  ticketId,
  taskOverride,
  ticket,
  isLandingPage = false,
  isStandaloneStudio = false,
}: {
  slug: string;
  ticketId?: string;
  taskOverride?: { title?: string; description?: string };
  ticket?: any;
  isLandingPage?: boolean;
  isStandaloneStudio?: boolean;
}) {
  const isPureStudio = isStandaloneStudio || isLandingPage || !ticketId;
  const design = getSystemDesignLab(slug) ?? getSystemDesignLab("systemdesign-url-shortener");
  const lab = labs.find(l => l.slug === slug);
  const task = tickets.find(t => t.id === ticketId);
  const navigate = useNavigate();
  const [realLabTitle, setRealLabTitle] = useState<string | null>(null);
  const [realLabId, setRealLabId] = useState<string | null>(null);

  const { user } = useAuth();
  const isFromWeeklyTask =
    (typeof window !== "undefined" &&
      (Boolean(sessionStorage.getItem("from_weekly_task")) ||
        new URLSearchParams(window.location.search).get("from") === "weekly-task"));
  const [isCommitDialogOpen, setIsCommitDialogOpen] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [userEnrollment, setUserEnrollment] = useState<any>(null);

  const [ticketData, setTicketData] = useState<any>(ticket || null);
  const [loadingTicket, setLoadingTicket] = useState(!ticket && !!ticketId && !isPureStudio);

  useEffect(() => {
    if (slug && !isPureStudio) {
      import("@/lib/adminLabs").then(({ getLab }) => {
        getLab(slug).then((l) => {
          if (l?.title) setRealLabTitle(l.title);
          if (l?.id) setRealLabId(String(l.id));
        }).catch(() => { });
      });
    }
  }, [slug, lab, isPureStudio]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    restApiAuthUtil
      .get<any[]>("/lab/enrollments/")
      .then((res: any) => {
        if (!active) return;
        const list = Array.isArray(res) ? res : res?.results || [];
        const match = list.find((e: any) => {
          const lId = String(typeof e.lab === "object" ? e.lab.id : e.lab);
          return (
            (realLabId && lId === String(realLabId)) ||
            (ticketData?.sprint?.lab && lId === String(ticketData.sprint.lab)) ||
            (slug && lId === slug) ||
            e.lab_details?.type === "SYSTEM_DESIGN" ||
            e.lab_details?.title?.toLowerCase().includes("system design")
          );
        });
        if (match) setUserEnrollment(match);
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [user, realLabId, ticketData, slug]);

  useEffect(() => {
    if (isPureStudio && !ticket) return;
    if (ticket) {
      setTicketData(ticket);
      setLoadingTicket(false);
      return;
    }
    if (!ticketId) return;

    const dummy = tickets.find((t) => t.id === ticketId);
    if (dummy) {
      setTicketData(dummy);
      setLoadingTicket(false);
      return;
    }

    let active = true;
    setLoadingTicket(true);
    restApiAuthUtil
      .get<any>(`/lab/tickets/${ticketId}/`)
      .then((t) => {
        if (!active) return;
        setTicketData({
          ...t,
          id: t.id,
          ticket_slug: t.ticket_slug,
          title: t.title,
          description: t.description ?? "",
          difficulty:
            t.difficulty === "HARD"
              ? "Advanced"
              : t.difficulty === "MEDIUM"
                ? "Intermediate"
                : "Beginner",
          xp: t.yuvro_points ?? 100,
          estMin: t.minutes_max ?? 30,
          tag: t.accepted_programming_languages?.[0] ?? t.tag ?? "System Design",
          status: t.status ?? "Not Started",
          hints: Array.isArray(t.hints) ? t.hints : [],
          solution: t.solution || {},
          tasks: Array.isArray(t.tasks) ? t.tasks : [],
          learning_objectives: Array.isArray(t.learning_objectives) ? t.learning_objectives : [],
          common_mistakes: Array.isArray(t.common_mistakes) ? t.common_mistakes : [],
        });
        setLoadingTicket(false);
      })
      .catch(() => {
        if (active) setLoadingTicket(false);
      });

    return () => {
      active = false;
    };
  }, [ticketId, ticket, isPureStudio]);

  const storageKey = isStandaloneStudio
    ? `${LS}:standalone`
    : isLandingPage
      ? `${LS}:landing`
      : `${LS}:${slug}:${ticketId ?? "sandbox"}`;
  const [saved] = useState<Partial<Design> | null>(() => {
    const s = loadState(storageKey);
    // If the saved content is the legacy default sample design, clear it so workspace starts blank
    if (
      s &&
      Array.isArray(s.nodes) &&
      s.nodes.some((item: any) => item.id === "n1" && item.label === "Web Client")
    ) {
      try {
        localStorage.removeItem(storageKey);
      } catch { }
      return null;
    }
    return s;
  });
  const initialDesign =
    saved && (saved.nodes?.length || saved.seq || saved.schema || saved.apis?.length)
      ? saved
      : EMPTY;

  const subject = design?.subject ?? "System Design";
  const taskTitle = taskOverride?.title ?? ticketData?.title ?? task?.title ?? `Design ${subject}`;
  const taskDescription = taskOverride?.description ?? ticketData?.description ?? task?.description;
  const labDisplayName = lab?.name ?? realLabTitle ?? "System Design Lab";
  const [tab, setTab] = useState<Tab>("hld");
  const [nodes, setNodes] = useState<SDNode[]>(initialDesign?.nodes ?? EMPTY.nodes);
  const [edges, setEdges] = useState<SDEdge[]>(initialDesign?.edges ?? EMPTY.edges);
  const [seq, setSeq] = useState<string>(initialDesign?.seq ?? "");
  const [schema, setSchema] = useState<string>(initialDesign?.schema ?? "");
  const [apis, setApis] = useState<ApiEndpoint[]>(Array.isArray(initialDesign?.apis) ? initialDesign.apis : []);
  const [notes, setNotes] = useState<Notes>(() => {
    const n = initialDesign?.notes as unknown;
    return typeof n === "string" ? { hld: n } : (n as Notes) ?? {};
  });
  const setNote = (v: string) => setNotes(ns => ({ ...ns, [tab]: v }));
  const [showEx, setShowEx] = useState(false);
  const [referenceDesign, setReferenceDesign] = useState<Design | null>(null);
  const [hasInitialized, setHasInitialized] = useState(false);
  const [running, setRunning] = useState(false);
  const [evaluation, setEvaluation] = useState<DesignEvaluation | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const sprintName = useMemo(() => {
    return (
      SYSTEM_DESIGN_SPRINTS.find(s => s.tags.some(tag => tag === (task?.tag ?? ticketData?.tag)))?.name ??
      (ticketData?.sprint?.title || "Sprint 1 · Fundamentals")
    );
  }, [task?.tag, ticketData?.tag, ticketData?.sprint?.title]);

  const evaluationContext = useMemo(() => ({
    project: lab?.name ?? realLabTitle ?? subject,
    projectDescription: lab?.description,
    labType: "system-design",
    sprint: sprintName,
    ticketId: ticketId ?? "sandbox",
    title: taskTitle,
    description: taskDescription ?? design?.description ?? taskTitle,
    acceptanceCriteria: Array.isArray(ticketData?.tasks) && ticketData.tasks.length ? ticketData.tasks.map((t: any) => typeof t === "string" ? t : t.title || t.description) : undefined,
    evaluationCriteria: taskOverride ? undefined : getSystemDesignCriteria(ticketId ?? "sandbox", taskTitle, taskDescription ?? design?.description ?? taskTitle),
  }), [lab?.name, lab?.description, realLabTitle, subject, sprintName, ticketId, taskTitle, taskDescription, design?.description, ticketData?.tasks, taskOverride]);

  const [ticketStatus, setTicketStatus] = useState<Status>(() => {
    const raw = ticket?.status || ticketData?.status;
    if (raw === "done" || raw === "in_review" || raw === "backlog" || raw === "in_progress") {
      return raw as Status;
    }
    return "in_progress";
  });

  const [savedAt, setSavedAt] = useState<string | null>(null);

  const [elapsed, setElapsed] = useState<number>(() => {
    try {
      const stored = localStorage.getItem(`elapsed_${ticketId || ""}`);
      return stored ? parseInt(stored, 10) || 0 : 0;
    } catch {
      return 0;
    }
  });

  useEffect(() => {
    if (!ticketId || isPureStudio) return;
    const interval = setInterval(() => {
      setElapsed((prev) => {
        const next = prev + 1;
        try {
          localStorage.setItem(`elapsed_${ticketId}`, String(next));
        } catch { }
        return next;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [ticketId, isPureStudio]);

  const timeStr = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  // Sidebar state (Problem, Explorer, Search, Git)
  type SidebarActivity = "problem" | "explorer" | "search" | "git" | null;
  const [activeSidebarView, setActiveSidebarView] = useState<SidebarActivity>(null);
  type SidebarTab = "problem" | "hints" | "solution";
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("problem");
  const [leftWidth, setLeftWidth] = useState(280);
  const [searchInStudioQuery, setSearchInStudioQuery] = useState("");
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({
    ".yuvro-developer": true,
    ".yuvro-developer/plan": true,
    ".yuvro-developer/plan/high-level-design": true,
    ".yuvro-developer/plan/sequence-diagram": true,
    ".yuvro-developer/plan/db-schema": true,
    ".yuvro-developer/plan/rest-api": true,
  });
  const toggleFolder = (path: string) => setOpenFolders((prev) => ({ ...prev, [path]: !prev[path] }));

  // AI Mentor & Solution Notes panel states
  const isAiMentorAllowed = Boolean(user && !isLandingPage);
  const [showAiMentor, setShowAiMentor] = useState(true);
  const [showNotes, setShowNotes] = useState(true);
  const [mentorWidth, setMentorWidth] = useState<number>(300);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Bottom Solution & Inspector panel state
  const [isBottomPanelOpen, setIsBottomPanelOpen] = useState(true);
  const [selectedElement, setSelectedElement] = useState<Sel>(null);
  const [showClearBoardDialog, setShowClearBoardDialog] = useState(false);
  const [planContent, setPlanContent] = useState<string>("");
  const [taskStatuses, setTaskStatuses] = useState<Record<string, { status: "idle" | "running" | "completed" | "error"; sessionId?: string }>>({});
  const [pendingTaskExecution, setPendingTaskExecution] = useState<{ task: PlanTask; subtask?: any; ts: number } | null>(null);
  const [requestedMentorMode, setRequestedMentorMode] = useState<any>(null);
  const [activeSessionId, setActiveSessionId] = useState<any>(null);

  // System Design Studio Project Management
  const SD_PROJECTS_STORAGE_KEY = "yuvro_system_design_studio_projects";
  const SD_DEFAULT_REPO_STORAGE_KEY = "yuvro_sd_studio_default_repo";
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [projectModalTab, setProjectModalTab] = useState<"new" | "existing" | "git">("new");
  const [newProjectName, setNewProjectName] = useState("");
  const [gitStudioRepoUrl, setGitStudioRepoUrl] = useState("");
  const [gitStudioBranch, setGitStudioBranch] = useState("main");
  const [projectError, setProjectError] = useState("");
  const [isGitCloning, setIsGitCloning] = useState(false);
  type StudioProjectItem = {
    id: string;
    name: string;
    createdAt: string;
    updatedAt: string;
    design: Design;
    notes: Record<string, string>;
    gitUrl?: string;
    branch?: string;
    githubRepoName?: string;
    githubRepoUrl?: string;
    githubBranch?: string;
    lastCommittedAt?: string;
  };
  const [savedProjects, setSavedProjects] = useState<StudioProjectItem[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(SD_PROJECTS_STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch { }
    }
    return [];
  });
  const [standaloneRepoMeta, setStandaloneRepoMeta] = useState<GitHubRepoMeta>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(SD_DEFAULT_REPO_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          return {
            githubRepoName: parsed.githubRepoName || "",
            githubRepoUrl: parsed.githubRepoUrl || "",
            githubBranch: parsed.githubBranch || "main",
          };
        }
      } catch { }
    }
    return { githubRepoName: "", githubRepoUrl: "", githubBranch: "main" };
  });
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("yuvro_current_sd_project_id") || null;
    }
    return null;
  });

  const activeSavedProject = useMemo(
    () => (currentProjectId ? savedProjects.find((p) => p.id === currentProjectId) || null : null),
    [savedProjects, currentProjectId]
  );

  const activeRepoUrl = !isPureStudio
    ? userEnrollment?.github_repo_url || ""
    : activeSavedProject?.githubRepoUrl || activeSavedProject?.gitUrl || standaloneRepoMeta.githubRepoUrl || "";
  const activeRepoName = !isPureStudio
    ? userEnrollment?.github_repo_name || ""
    : activeSavedProject?.githubRepoName || standaloneRepoMeta.githubRepoName || "";
  const activeRepoBranch = !isPureStudio
    ? userEnrollment?.github_branch || "main"
    : activeSavedProject?.githubBranch || activeSavedProject?.branch || standaloneRepoMeta.githubBranch || "main";

  const currentProjectName = useMemo(() => {
    if (activeSavedProject?.name) return activeSavedProject.name;
    if (taskTitle && taskTitle !== "Design System Design") return taskTitle;
    return "project";
  }, [activeSavedProject, taskTitle]);

  const parseGitHubRepoMetaFromUrl = (rawUrl: string, branch = "main"): GitHubRepoMeta => {
    const cleanUrl = rawUrl.trim().replace(/\.git$/, "");
    const match = cleanUrl.match(/github\.com[/:]([^/]+\/[^/]+)/i);
    return {
      githubRepoUrl: cleanUrl,
      githubRepoName: match ? match[1] : cleanUrl.split("/").slice(-2).join("/"),
      githubBranch: branch || "main",
    };
  };

  const syncSystemDesignProjectToDb = async (proj: StudioProjectItem) => {
    if (!user || !isPureStudio || isLandingPage) return;
    try {
      await restApiAuthUtil.post("/lab/system-designs/upsert-project/", {
        project_key: proj.id,
        title: proj.name,
        design: { ...proj.design, notes: proj.notes },
        github_repo_name: proj.githubRepoName || "",
        github_repo_url: proj.githubRepoUrl || proj.gitUrl || "",
        github_branch: proj.githubBranch || proj.branch || "main",
      });
      const now = new Date();
      setSavedAt(now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    } catch {
      // Keep localStorage cache intact if backend is offline or unmigrated
    }
  };

  const updateActiveProjectRepoMeta = (meta: GitHubRepoMeta) => {
    if (!isPureStudio) {
      setUserEnrollment((prev: any) => ({
        ...(prev || {}),
        github_repo_name: meta.githubRepoName,
        github_repo_url: meta.githubRepoUrl,
        github_branch: meta.githubBranch || "main",
      }));
      return;
    }

    if (currentProjectId) {
      let updatedProj: StudioProjectItem | null = null;
      setSavedProjects((prev) => {
        const next = prev.map((p) => {
          if (p.id !== currentProjectId) return p;
          updatedProj = {
            ...p,
            githubRepoName: meta.githubRepoName,
            githubRepoUrl: meta.githubRepoUrl,
            githubBranch: meta.githubBranch || "main",
            gitUrl: meta.githubRepoUrl,
            branch: meta.githubBranch || "main",
            updatedAt: new Date().toISOString(),
          };
          return updatedProj;
        });
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem(SD_PROJECTS_STORAGE_KEY, JSON.stringify(next));
          } catch { }
        }
        return next;
      });
      if (updatedProj) {
        void syncSystemDesignProjectToDb(updatedProj);
      }
      return;
    }

    setStandaloneRepoMeta(meta);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(SD_DEFAULT_REPO_STORAGE_KEY, JSON.stringify(meta));
      } catch { }
    }
    void syncSystemDesignProjectToDb({
      id: "sd_studio_default",
      name: currentProjectName,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      design: { nodes, edges, seq, schema, apis, notes, plans: sessionPlanFiles, customFiles },
      notes,
      ...meta,
    });
  };

  useEffect(() => {
    if (!user || !isPureStudio || isLandingPage) return;
    let active = true;
    restApiAuthUtil
      .get<any[]>("/lab/system-designs/?standalone=true")
      .then((res: any) => {
        if (!active) return;
        const list = Array.isArray(res) ? res : res?.results || [];
        const defaultRow = list.find((item: any) => item.project_key === "sd_studio_default");
        if (defaultRow?.github_repo_url) {
          const meta: GitHubRepoMeta = {
            githubRepoName: defaultRow.github_repo_name || "",
            githubRepoUrl: defaultRow.github_repo_url || "",
            githubBranch: defaultRow.github_branch || "main",
          };
          setStandaloneRepoMeta(meta);
          if (typeof window !== "undefined") {
            try {
              localStorage.setItem(SD_DEFAULT_REPO_STORAGE_KEY, JSON.stringify(meta));
            } catch { }
          }
        }

        const remoteProjects: StudioProjectItem[] = list
          .filter((item: any) => item.project_key && item.project_key !== "sd_studio_default")
          .map((item: any) => {
            const d = item.design && typeof item.design === "object" ? item.design : {};
            const n = d.notes && typeof d.notes === "object" ? d.notes : {};
            return {
              id: item.project_key,
              name: item.title || "System Design Project",
              createdAt: item.created_at || new Date().toISOString(),
              updatedAt: item.updated_at || new Date().toISOString(),
              design: {
                nodes: Array.isArray(d.nodes) ? d.nodes : [],
                edges: Array.isArray(d.edges) ? d.edges : [],
                seq: typeof d.seq === "string" ? d.seq : "",
                schema: typeof d.schema === "string" ? d.schema : "",
                apis: Array.isArray(d.apis) ? d.apis : [],
                notes: n,
                plans: d.plans && typeof d.plans === "object" ? d.plans : undefined,
                customFiles: d.customFiles && typeof d.customFiles === "object" ? d.customFiles : undefined,
              },
              notes: n,
              githubRepoName: item.github_repo_name || "",
              githubRepoUrl: item.github_repo_url || "",
              githubBranch: item.github_branch || "main",
            };
          });

        let mergedSorted: StudioProjectItem[] = [];
        if (remoteProjects.length > 0) {
          setSavedProjects((prev) => {
            const mergedMap = new Map<string, StudioProjectItem>();
            for (const localItem of prev) {
              mergedMap.set(localItem.id, localItem);
            }
            for (const remoteItem of remoteProjects) {
              const existing = mergedMap.get(remoteItem.id);
              if (!existing) {
                mergedMap.set(remoteItem.id, remoteItem);
              } else {
                const existingTs = new Date(existing.updatedAt || 0).getTime();
                const remoteTs = new Date(remoteItem.updatedAt || 0).getTime();
                mergedMap.set(remoteItem.id, remoteTs > existingTs
                  ? { ...existing, ...remoteItem }
                  : {
                      ...remoteItem,
                      ...existing,
                      githubRepoName: existing.githubRepoName || remoteItem.githubRepoName,
                      githubRepoUrl: existing.githubRepoUrl || remoteItem.githubRepoUrl,
                      githubBranch: existing.githubBranch || remoteItem.githubBranch,
                    });
              }
            }
            const next = Array.from(mergedMap.values()).sort(
              (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
            );
            mergedSorted = next;
            if (typeof window !== "undefined") {
              try {
                localStorage.setItem(SD_PROJECTS_STORAGE_KEY, JSON.stringify(next));
              } catch { }
            }
            return next;
          });
        }

        const hasLocalCanvasWork =
          nodes.length > 0 ||
          edges.length > 0 ||
          Boolean(seq) ||
          Boolean(schema) ||
          apis.length > 0 ||
          Object.values(notes).some((v) => typeof v === "string" && v.trim().length > 0) ||
          Object.values(sessionPlanFiles).some((v) => typeof v === "string" && v.trim().length > 0) ||
          Object.keys(customFiles).length > 0;

        const hasRemoteDesignWork = (d: any) =>
          Boolean(
            d?.nodes?.length ||
            d?.edges?.length ||
            d?.seq ||
            d?.schema ||
            d?.apis?.length ||
            Object.values(d?.notes || {}).some((v: any) => typeof v === "string" && v.trim().length > 0) ||
            Object.values(d?.plans || {}).some((v: any) => typeof v === "string" && v.trim().length > 0) ||
            Object.keys(d?.customFiles || {}).length > 0
          );

        const applyRemoteDesignToCanvas = (d: any) => {
          setNodes(d.nodes || []);
          setEdges(d.edges || []);
          setSeq(d.seq || "");
          setSchema(d.schema || "");
          setApis(d.apis || []);
          if (d.notes) setNotes(d.notes);
          if (d.plans && typeof d.plans === "object") {
            const migratedPlans: Record<string, string> = {};
            for (const [k, v] of Object.entries(d.plans as Record<string, string>)) {
              const newKey = k.replace(/^\.yuvro-developer\/plan\/hld\b/, ".yuvro-developer/plan/high-level-design");
              migratedPlans[newKey] = v;
            }
            setSessionPlanFiles((p) => ({ ...p, ...migratedPlans }));
          }
          if (d.customFiles && typeof d.customFiles === "object") {
            setCustomFiles(d.customFiles);
          }
        };

        // Hydrate active or latest DB project on a new browser/device when local canvas is empty
        if (!hasLocalCanvasWork) {
          if (currentProjectId) {
            const activeRemote = remoteProjects.find((p) => p.id === currentProjectId);
            if (activeRemote && hasRemoteDesignWork(activeRemote.design)) {
              applyRemoteDesignToCanvas(activeRemote.design);
            }
          } else if (mergedSorted.length > 0 && hasRemoteDesignWork(mergedSorted[0].design)) {
            const topProj = mergedSorted[0];
            setCurrentProjectId(topProj.id);
            if (typeof window !== "undefined") {
              try {
                localStorage.setItem("yuvro_current_sd_project_id", topProj.id);
              } catch { }
            }
            applyRemoteDesignToCanvas(topProj.design);
          } else if (defaultRow?.design && hasRemoteDesignWork(defaultRow.design)) {
            applyRemoteDesignToCanvas(defaultRow.design);
          }
        }
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [user, isPureStudio, isLandingPage]);

  const handleCreateNewStudioProject = () => {
    const trimmed = newProjectName.trim();
    if (!trimmed) {
      setProjectError("Project name is required.");
      return;
    }
    setProjectError("");
    const projId = `sd_proj_${Date.now()}`;
    const initialPlans: Record<string, string> = {
      ".yuvro-developer/plan/high-level-design/1_plan_initial.md": "",
      ".yuvro-developer/plan/sequence-diagram/1_plan_initial.md": "",
      ".yuvro-developer/plan/db-schema/1_plan_initial.md": "",
      ".yuvro-developer/plan/rest-api/1_plan_initial.md": "",
    };
    const newProj: StudioProjectItem = {
      id: projId,
      name: trimmed,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      design: { nodes: [], edges: [], seq: "", schema: "", apis: [], notes: {}, plans: initialPlans, customFiles: {} },
      notes: {},
    };

    setSavedProjects((prev) => {
      const next = [newProj, ...prev];
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(SD_PROJECTS_STORAGE_KEY, JSON.stringify(next));
          localStorage.setItem("yuvro_current_sd_project_id", projId);
        } catch { }
      }
      return next;
    });

    setCurrentProjectId(projId);
    setNodes([]);
    setEdges([]);
    setSeq("");
    setSchema("");
    setApis([]);
    setNotes({});
    setPlanContent("");
    setSessionPlanFiles(initialPlans);
    setCustomFiles({});
    setIsProjectModalOpen(false);
    setNewProjectName("");
    void syncSystemDesignProjectToDb(newProj);
    toast.success(`Created project "${trimmed}"`);
  };

  const handleCreateGitStudioProject = async () => {
    const trimmedUrl = gitStudioRepoUrl.trim();
    if (!trimmedUrl) {
      setProjectError("Git repository URL is required.");
      return;
    }
    setProjectError("");
    setIsGitCloning(true);

    try {
      const inferredName = trimmedUrl.split("/").pop()?.replace(/\.git$/, "") || "git_architecture";
      let parsedRepo = parseGitHubRepoMetaFromUrl(trimmedUrl, gitStudioBranch || "main");
      const initialPlans: Record<string, string> = {
        ".yuvro-developer/plan/high-level-design/1_plan_initial.md": "",
        ".yuvro-developer/plan/sequence-diagram/1_plan_initial.md": "",
        ".yuvro-developer/plan/db-schema/1_plan_initial.md": "",
        ".yuvro-developer/plan/rest-api/1_plan_initial.md": "",
      };
      let importedDesign: Design = {
        nodes: [],
        edges: [],
        seq: "",
        schema: "",
        apis: [],
        notes: {},
        plans: initialPlans,
        customFiles: {},
      };

      if (user) {
        const res: any = await restApiAuthUtil.post("/lab/system-designs/import-github-repo/", {
          repo_url: trimmedUrl,
          branch: gitStudioBranch || "",
        });
        if (res?.design && typeof res.design === "object") {
          importedDesign = {
            nodes: Array.isArray(res.design.nodes) ? res.design.nodes : [],
            edges: Array.isArray(res.design.edges) ? res.design.edges : [],
            seq: typeof res.design.seq === "string" ? res.design.seq : "",
            schema: typeof res.design.schema === "string" ? res.design.schema : "",
            apis: Array.isArray(res.design.apis) ? res.design.apis : [],
            notes: res.design.notes && typeof res.design.notes === "object" ? res.design.notes : {},
            plans: { ...initialPlans, ...(res.design.plans || {}) },
            customFiles: res.design.customFiles && typeof res.design.customFiles === "object" ? res.design.customFiles : {},
          };
        }
        parsedRepo = {
          githubRepoUrl: res?.github_repo_url || parsedRepo.githubRepoUrl,
          githubRepoName: res?.github_repo_name || parsedRepo.githubRepoName,
          githubBranch: res?.default_branch || parsedRepo.githubBranch,
        };
      }

      const projId = `sd_git_${Date.now()}`;
      const newProj: StudioProjectItem = {
        id: projId,
        name: inferredName,
        gitUrl: trimmedUrl,
        branch: parsedRepo.githubBranch || gitStudioBranch || "main",
        githubRepoUrl: parsedRepo.githubRepoUrl,
        githubRepoName: parsedRepo.githubRepoName,
        githubBranch: parsedRepo.githubBranch,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        design: importedDesign,
        notes: importedDesign.notes || {},
      };

      setSavedProjects((prev) => {
        const next = [newProj, ...prev];
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem(SD_PROJECTS_STORAGE_KEY, JSON.stringify(next));
            localStorage.setItem("yuvro_current_sd_project_id", projId);
          } catch { }
        }
        return next;
      });

      setCurrentProjectId(projId);
      setNodes(importedDesign.nodes || []);
      setEdges(importedDesign.edges || []);
      setSeq(importedDesign.seq || "");
      setSchema(importedDesign.schema || "");
      setApis(importedDesign.apis || []);
      setNotes(importedDesign.notes || {});
      setPlanContent("");
      setSessionPlanFiles(importedDesign.plans || initialPlans);
      setCustomFiles(importedDesign.customFiles || {});
      setIsProjectModalOpen(false);
      setGitStudioRepoUrl("");
      void syncSystemDesignProjectToDb(newProj);
      toast.success(`Imported Git project "${inferredName}" (including plans & architecture)`);
    } catch (e: any) {
      setProjectError(e?.response?.data?.error || e?.message || "Failed to clone Git repository.");
    } finally {
      setIsGitCloning(false);
    }
  };

  const handleOpenStudioProject = (proj: any) => {
    setCurrentProjectId(proj.id);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("yuvro_current_sd_project_id", proj.id);
      } catch { }
    }
    if (proj.design) {
      setNodes(proj.design.nodes || []);
      setEdges(proj.design.edges || []);
      setSeq(proj.design.seq || "");
      setSchema(proj.design.schema || "");
      setApis(proj.design.apis || []);
      const initialPlans: Record<string, string> = {
        ".yuvro-developer/plan/high-level-design/1_plan_initial.md": "",
        ".yuvro-developer/plan/sequence-diagram/1_plan_initial.md": "",
        ".yuvro-developer/plan/db-schema/1_plan_initial.md": "",
        ".yuvro-developer/plan/rest-api/1_plan_initial.md": "",
      };
      if (proj.design.plans && typeof proj.design.plans === "object") {
        const migratedPlans: Record<string, string> = {};
        for (const [k, v] of Object.entries(proj.design.plans as Record<string, string>)) {
          const newKey = k.replace(/^\.yuvro-developer\/plan\/hld\b/, ".yuvro-developer/plan/high-level-design");
          migratedPlans[newKey] = v;
        }
        setSessionPlanFiles({ ...initialPlans, ...migratedPlans });
      } else {
        setSessionPlanFiles(initialPlans);
      }
      setCustomFiles(proj.design.customFiles || {});
    }
    if (proj.notes) setNotes(proj.notes);
    setIsProjectModalOpen(false);
    toast.success(`Loaded project "${proj.name}"`);
  };

  const handleDeleteStudioProject = (projId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSavedProjects((prev) => {
      const next = prev.filter((p) => p.id !== projId);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(SD_PROJECTS_STORAGE_KEY, JSON.stringify(next));
        } catch { }
      }
      return next;
    });
    if (currentProjectId === projId) {
      setCurrentProjectId(null);
      if (typeof window !== "undefined") {
        try {
          localStorage.removeItem("yuvro_current_sd_project_id");
        } catch { }
      }
    }
    if (user && isPureStudio && !isLandingPage) {
      restApiAuthUtil.post("/lab/system-designs/delete-project/", { project_key: projId }).catch(() => { });
    }
  };

  const handleViewSession = (sessionId: string | null, title?: string) => {
    if (sessionId) {
      setActiveSessionId({ id: sessionId, title, ts: Date.now() });
      setShowAiMentor(true);
      setRequestedMentorMode("agent");
    }
  };

  const selNode = selectedElement?.type === "node" ? nodes.find((n) => n.id === selectedElement.id) : undefined;
  const selEdge = selectedElement?.type === "edge" ? edges.find((e) => e.id === selectedElement.id) : undefined;

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => { });
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => { });
    }
  };

  const startMentorResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = mentorWidth;
    const onMouseMove = (ev: MouseEvent) => {
      const newW = Math.max(260, Math.min(window.innerWidth * 0.6, startW - (ev.clientX - startX)));
      setMentorWidth(newW);
    };
    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  // Subfolder mapping for system design plans
  const planFolderForTab = useMemo(() => {
    if (tab === "hld") return ".yuvro-developer/plan/high-level-design";
    if (tab === "sequence") return ".yuvro-developer/plan/sequence-diagram";
    if (tab === "schema") return ".yuvro-developer/plan/db-schema";
    return ".yuvro-developer/plan/rest-api";
  }, [tab]);

  // Keep track of plan files and custom files in memory
  const [customFiles, setCustomFiles] = useState<Record<string, string>>(() => {
    return (saved?.customFiles as Record<string, string>) || {};
  });
  const [sessionPlanFiles, setSessionPlanFiles] = useState<Record<string, string>>(() => {
    const initialPlans: Record<string, string> = {
      ".yuvro-developer/plan/high-level-design/1_plan_initial.md": "",
      ".yuvro-developer/plan/sequence-diagram/1_plan_initial.md": "",
      ".yuvro-developer/plan/db-schema/1_plan_initial.md": "",
      ".yuvro-developer/plan/rest-api/1_plan_initial.md": "",
    };
    if (saved?.plans && typeof saved.plans === "object") {
      // Migrate legacy .yuvro-developer/plan/hld/... to .yuvro-developer/plan/high-level-design/... if present
      const migratedPlans: Record<string, string> = {};
      for (const [k, v] of Object.entries(saved.plans)) {
        const newKey = k.replace(/^\.yuvro-developer\/plan\/hld\b/, ".yuvro-developer/plan/high-level-design");
        migratedPlans[newKey] = v;
      }
      return { ...initialPlans, ...migratedPlans };
    }
    return initialPlans;
  });

  // State for file viewer/editor in System Design Studio
  const [activeStudioFile, setActiveStudioFile] = useState<string | null>(null);
  const [activeSelectedPlanPath, setActiveSelectedPlanPath] = useState<string>(".yuvro-developer/plan/high-level-design/1_plan_initial.md");
  const [fileViewMode, setFileViewMode] = useState<"raw" | "preview">("preview");
  const [designFileMode, setDesignFileMode] = useState<Record<string, "design" | "raw">>({});
  const [openStudioTabs, setOpenStudioTabs] = useState<string[]>([]);
  const [inlineTreeAction, setInlineTreeAction] = useState<InlineTreeAction | null>(null);
  const [openExplorerFolders, setOpenExplorerFolders] = useState<Record<string, boolean>>({
    "": true,
    "__root__": true,
    ".yuvro-developer": true,
    ".yuvro-developer/plan": true,
    ".yuvro-developer/plan/high-level-design": true,
    ".yuvro-developer/plan/sequence-diagram": true,
    ".yuvro-developer/plan/db-schema": true,
    ".yuvro-developer/plan/rest-api": true,
  });

  const toggleExplorerFolder = (k: string) => setOpenExplorerFolders((o) => ({ ...o, [k]: !(o[k] ?? true) }));
  const isExplorerFolderOpen = (k: string) => openExplorerFolders[k] ?? true;

  // 4 Default files strictly required: high_level_design.json, sequence_diagram.mmd, db_schema.dbml, rest_api.json
  const designFiles = useMemo<Record<string, string>>(() => {
    return {
      "high_level_design.json": JSON.stringify({ nodes, edges }, null, 2),
      "sequence_diagram.mmd": seq || "",
      "db_schema.dbml": schema || "",
      "rest_api.json": JSON.stringify(apis, null, 2),
      ...sessionPlanFiles,
      ...customFiles,
    };
  }, [nodes, edges, seq, schema, apis, sessionPlanFiles, customFiles]);

  const activeDesignFile = useMemo(() => {
    return tab === "hld"
      ? "high_level_design.json"
      : tab === "sequence"
        ? "sequence_diagram.mmd"
        : tab === "schema"
          ? "db_schema.dbml"
          : "rest_api.json";
  }, [tab]);

  const cleanJsonString = (raw: string): string => {
    let s = raw.trim();

    // If newlines were escaped (e.g. from JSON serialization or literal \n in stream)
    if (s.includes("\\n") && !s.includes("\n")) {
      s = s.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\\t/g, "\t");
    }

    // If diff markers are present (e.g. from Ask mode or Bug Fix mode SEARCH/REPLACE)
    if (s.includes("<<<<<<<") && s.includes("=======") && s.includes(">>>>>>>")) {
      const replaceMatch = /={3,7}[^\n]*\n([\s\S]*?)\n>{3,7}/.exec(s);
      if (replaceMatch && replaceMatch[1]) {
        s = replaceMatch[1].trim();
      }
    }

    // Strip markdown code fences if wrapped (support headers like ```json file="high_level_design.json")
    if (s.startsWith("```")) {
      s = s.replace(/^```[^\n]*\n?/, "").replace(/\n?```\s*$/, "").trim();
    } else if (s.includes("```")) {
      const fenceMatch = /```(?:[a-zA-Z0-9_-]+)?(?:[^\n]*)\n([\s\S]*?)```/.exec(s);
      if (fenceMatch && fenceMatch[1]) {
        s = fenceMatch[1].trim();
      }
    }

    // Remove JS / C-style comments while preserving strings
    s = s.replace(/"(?:[^"\\]|\\.)*"|(\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)/g, (m, g) => (g ? "" : m));

    // Remove ellipsis placeholders e.g. "..." or ...
    s = s.replace(/,\s*\.\.\.\s*([}\]])/g, "$1").replace(/\.\.\./g, "");

    // Quote unquoted object keys (e.g. { nodes: ... or , id: ...)
    s = s.replace(/([{,]\s*)([a-zA-Z0-9_$]+)\s*:/g, '$1"$2":');

    // Replace single quotes with double quotes for valid JSON
    s = s.replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"');

    // Remove trailing commas before closing brackets or braces
    s = s.replace(/,\s*([}\]])/g, "$1");

    // Fix missing commas between JSON objects in arrays: } \n { => }, \n {
    s = s.replace(/}\s*(\r?\n\s*){/g, "},$1{");

    // Fix missing commas between JSON arrays: ] \n [ => ], \n [
    s = s.replace(/]\s*(\r?\n\s*)\[/g, "],$1[");

    return s.trim();
  };

  const parseJsonSafely = (raw: string): any => {
    // Attempt 1: Direct JSON parse
    try {
      return JSON.parse(raw.trim());
    } catch {}

    // Attempt 2: Cleaned JSON string parse
    let cleaned = cleanJsonString(raw);
    try {
      return JSON.parse(cleaned);
    } catch {
      // Fallback 1: Extract the balanced outermost object or array
      const firstBrace = cleaned.search(/[{\[]/);
      if (firstBrace !== -1) {
        const isArray = cleaned[firstBrace] === "[";
        const closeChar = isArray ? "]" : "}";
        const lastBrace = cleaned.lastIndexOf(closeChar);
        if (lastBrace > firstBrace) {
          const sub = cleaned.slice(firstBrace, lastBrace + 1);
          try {
            return JSON.parse(sub);
          } catch {
            // Apply comma fix to sub
            const fixedSub = sub.replace(/}\s*(\r?\n\s*){/g, "},$1{").replace(/,\s*([}\]])/g, "$1");
            return JSON.parse(fixedSub);
          }
        }
      }
      throw new Error("Unable to parse valid JSON structure from output");
    }
  };

  const handleApplyMentorCode = (code: string, targetFile?: string) => {
    let file = targetFile || activeDesignFile;
    const cleanCode = code.trim();

    // Auto-detect artifact type if targetFile is generic or unknown
    if (!targetFile || file.endsWith(".txt") || !file.includes(".") || file.includes("file_")) {
      if (cleanCode.startsWith("sequenceDiagram") || cleanCode.includes("sequenceDiagram")) {
        file = "sequence_diagram.mmd";
      } else if (cleanCode.includes("Table ") || cleanCode.includes("Ref:")) {
        file = "db_schema.dbml";
      } else if (cleanCode.includes('"nodes"') || cleanCode.includes('"edges"')) {
        file = "high_level_design.json";
      } else if (cleanCode.includes('"method"') || cleanCode.includes('"path"') || cleanCode.includes('"endpoints"')) {
        file = "rest_api.json";
      } else if (activeDesignFile) {
        file = activeDesignFile;
      }
    }

    try {
      if (
        file.endsWith("high_level_design.json") ||
        file.endsWith("architecture.json") ||
        file.includes("architecture") ||
        file.includes("hld") ||
        (!file.includes(".") && tab === "hld")
      ) {
        let parsed = parseJsonSafely(cleanCode);
        if (parsed.tabs?.hld) parsed = parsed.tabs.hld;
        if (parsed.architecture) parsed = parsed.architecture;
        if (parsed.design) parsed = parsed.design;
        if (parsed.hld) parsed = parsed.hld;

        const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : Array.isArray(parsed) ? parsed : [];
        const rawEdges = Array.isArray(parsed.edges) ? parsed.edges : [];

        if (rawNodes.length > 0 || rawEdges.length > 0) {
          // Normalize nodes to guarantee valid SDNode objects with id, kind, label, icon, x, y
          const normalizedNodes: SDNode[] = rawNodes.map((item: any, idx: number) => {
            const id = String(item.id || `node-${idx + 1}`);
            const label = String(item.label || item.name || item.title || `Component ${idx + 1}`);
            const kind = String(item.kind || item.type || label.toLowerCase());
            const icon = String(item.icon || "⚙️");
            const tag = item.tag ? String(item.tag) : undefined;
            const x = typeof item.x === "number" && !isNaN(item.x) ? item.x : 100 + (idx % 4) * 220;
            const y = typeof item.y === "number" && !isNaN(item.y) ? item.y : 120 + Math.floor(idx / 4) * 140;
            return { id, kind, label, icon, tag, x, y };
          });

          // Normalize edges to guarantee valid SDEdge objects with id, from, to, label
          const normalizedEdges: SDEdge[] = rawEdges.map((item: any, idx: number) => {
            const from = String(item.from || item.source || "");
            const to = String(item.to || item.target || "");
            const id = String(item.id || `${from}-${to}` || `edge-${idx + 1}`);
            const label = item.label ? String(item.label) : undefined;
            return { id, from, to, label };
          });

          setNodes(normalizedNodes);
          setEdges(normalizedEdges);
          setTab("hld");
          toast.success(`Applied HLD Architecture (${normalizedNodes.length} nodes, ${normalizedEdges.length} connections)`);
        } else {
          toast.warning("No nodes or edges found in HLD response");
        }
      } else if (
        file.endsWith("sequence_diagram.mmd") ||
        file.endsWith("sequence.mmd") ||
        file.endsWith(".mmd") ||
        file.includes("sequence") ||
        cleanCode.includes("sequenceDiagram")
      ) {
        let seqText = cleanCode;
        if (seqText.startsWith("```")) {
          seqText = seqText.replace(/^```[a-zA-Z0-9_-]*\n?/, "").replace(/\n?```$/, "").trim();
        }
        setSeq(seqText);
        setTab("sequence");
        toast.success("Applied Sequence Diagram changes");
      } else if (
        file.endsWith("db_schema.dbml") ||
        file.endsWith("schema.dbml") ||
        file.endsWith(".dbml") ||
        file.includes("schema") ||
        cleanCode.includes("Table ")
      ) {
        let dbmlText = cleanCode;
        if (dbmlText.startsWith("```")) {
          dbmlText = dbmlText.replace(/^```[a-zA-Z0-9_-]*\n?/, "").replace(/\n?```$/, "").trim();
        }
        setSchema(dbmlText);
        setTab("schema");
        toast.success("Applied DBML Schema changes");
      } else if (
        file.endsWith("rest_api.json") ||
        file.endsWith("apis.json") ||
        file.endsWith("api.json") ||
        file.includes("api") ||
        (!file.includes(".") && tab === "api")
      ) {
        let parsed = parseJsonSafely(cleanCode);
        if (parsed.tabs?.api?.endpoints) parsed = parsed.tabs.api.endpoints;
        if (parsed.endpoints) parsed = parsed.endpoints;
        if (parsed.apis) parsed = parsed.apis;
        if (parsed.api_endpoints) parsed = parsed.api_endpoints;

        const endpointsArray = Array.isArray(parsed) ? parsed : [];
        if (endpointsArray.length > 0) {
          const normalizedApis: ApiEndpoint[] = endpointsArray.map((item: any, idx: number) => ({
            id: String(item.id || `api-${idx + 1}`),
            method: String(item.method || "GET").toUpperCase(),
            path: String(item.path || "/api/v1"),
            summary: item.summary ? String(item.summary) : undefined,
            request: typeof item.request === "object" ? JSON.stringify(item.request, null, 2) : (item.request ? String(item.request) : ""),
            status: item.status ? String(item.status) : "200 OK",
            response: typeof item.response === "object" ? JSON.stringify(item.response, null, 2) : (item.response ? String(item.response) : ""),
          }));

          setApis(normalizedApis);
          setTab("api");
          toast.success(`Applied REST API changes (${normalizedApis.length} endpoints)`);
        } else {
          toast.warning("No REST API endpoints found in response");
        }
      } else if (file.includes("plan") || file.endsWith(".md")) {
        setPlanContent(cleanCode);
        setSessionPlanFiles((prev) => ({ ...prev, [file]: cleanCode }));
        toast.success("Updated System Design Plan");
      } else {
        // Save to custom files
        setCustomFiles((prev) => ({ ...prev, [file]: cleanCode }));
        toast.info("Saved file " + file);
      }
    } catch (e: any) {
      console.error("Failed to parse and apply changes:", e, "Code was:", cleanCode);
      toast.error("Failed to parse and apply changes: " + e.message);
    }
  };

  const handleFormatStudioFile = (path: string) => {
    const content = designFiles[path];
    if (content == null) return;
    try {
      if (path.endsWith(".json")) {
        const parsed = JSON.parse(content);
        handleSaveStudioFileContent(path, JSON.stringify(parsed, null, 2));
        toast.success("Formatted JSON file");
      } else {
        toast.info("Formatting not required for this file type");
      }
    } catch {
      toast.error("Failed to parse and format JSON");
    }
  };

  // CRUD operations for File Browser
  const handleOpenStudioFile = (path: string) => {
    if (!openStudioTabs.includes(path)) {
      setOpenStudioTabs((prev) => [...prev, path]);
    }
    setActiveStudioFile(path);
    // Sync top navigation bar tab when selecting corresponding design files
    if (path === "high_level_design.json" || path.includes("hld")) {
      setTab("hld");
    } else if (path === "db_schema.dbml" || path.includes("schema")) {
      setTab("schema");
    } else if (path === "sequence_diagram.mmd" || path.includes("sequence")) {
      setTab("sequence");
    } else if (path === "rest_api.json" || path.includes("api")) {
      setTab("api");
    }
  };

  const handleCloseStudioTab = (path: string) => {
    const nextTabs = openStudioTabs.filter((t) => t !== path);
    setOpenStudioTabs(nextTabs);
    if (activeStudioFile === path) {
      setActiveStudioFile(nextTabs.length > 0 ? nextTabs[nextTabs.length - 1] : null);
    }
  };

  const handleCreateStudioFile = (path: string, contents = "") => {
    const trimmed = path.trim().replace(/^\/+/, "");
    if (!trimmed) return;
    if (designFiles[trimmed] !== undefined) {
      toast.error("File already exists");
      return;
    }
    if (trimmed.startsWith(".yuvro-developer/plan/")) {
      setSessionPlanFiles((prev) => ({ ...prev, [trimmed]: contents }));
    } else {
      setCustomFiles((prev) => ({ ...prev, [trimmed]: contents }));
    }
    if (trimmed.endsWith("/.gitkeep") || trimmed === ".gitkeep") {
      const folderPath = trimmed.replace(/\/?\.gitkeep$/, "");
      if (folderPath) {
        setOpenExplorerFolders((o) => ({ ...o, [folderPath]: true }));
        toast.success(`Created folder: ${folderPath}`);
      }
      return;
    }
    handleOpenStudioFile(trimmed);
    toast.success(`Created file: ${trimmed}`);
  };

  const handleRenameStudioFile = (oldPath: string, newPath: string) => {
    const trimmed = newPath.trim().replace(/^\/+/, "");
    if (!trimmed || trimmed === oldPath) return;
    if (designFiles[trimmed] !== undefined) {
      toast.error("Target path already exists");
      return;
    }
    const content = designFiles[oldPath] ?? "";
    if (oldPath.startsWith(".yuvro-developer/plan/")) {
      setSessionPlanFiles((prev) => {
        const { [oldPath]: _, ...rest } = prev;
        return { ...rest, [trimmed]: content };
      });
    } else {
      setCustomFiles((prev) => {
        const { [oldPath]: _, ...rest } = prev;
        return { ...rest, [trimmed]: content };
      });
    }
    setOpenStudioTabs((tabs) => tabs.map((t) => (t === oldPath ? trimmed : t)));
    if (activeStudioFile === oldPath) setActiveStudioFile(trimmed);
    toast.success(`Renamed to: ${trimmed}`);
  };

  const handleDeleteStudioFile = (path: string) => {
    if (path.startsWith(".yuvro-developer/plan/")) {
      setSessionPlanFiles((prev) => {
        const { [path]: _, ...rest } = prev;
        return rest;
      });
    } else {
      setCustomFiles((prev) => {
        const { [path]: _, ...rest } = prev;
        return rest;
      });
    }
    // Also reset if it's one of the core tab files
    if (path === "high_level_design.json") {
      setNodes([]);
      setEdges([]);
    } else if (path === "sequence_diagram.mmd") {
      setSeq("");
    } else if (path === "db_schema.dbml") {
      setSchema("");
    } else if (path === "rest_api.json") {
      setApis([]);
    }
    handleCloseStudioTab(path);
    toast.success(`Deleted: ${path}`);
  };

  const handleDeleteStudioFolder = (prefix: string) => {
    const targets = Object.keys(designFiles).filter((p) => p === prefix || p.startsWith(prefix + "/"));
    if (targets.length === 0) return;
    targets.forEach((p) => {
      handleDeleteStudioFile(p);
    });
  };

  const handleSaveStudioFileContent = (path: string, newContent: string) => {
    if (path === "high_level_design.json") {
      try {
        const parsed = JSON.parse(newContent);
        if (Array.isArray(parsed.nodes)) setNodes(parsed.nodes);
        if (Array.isArray(parsed.edges)) setEdges(parsed.edges);
      } catch { }
    } else if (path === "sequence_diagram.mmd") {
      setSeq(newContent);
    } else if (path === "db_schema.dbml") {
      setSchema(newContent);
    } else if (path === "rest_api.json") {
      try {
        const parsed = JSON.parse(newContent);
        if (Array.isArray(parsed)) setApis(parsed);
      } catch { }
    } else if (path.startsWith(".yuvro-developer/plan/")) {
      setSessionPlanFiles((prev) => ({ ...prev, [path]: newContent }));
      if (path === planFolderForTab + "/" + Object.keys(sessionPlanFiles).find(k => k.startsWith(planFolderForTab))) {
        setPlanContent(newContent);
      }
    } else {
      setCustomFiles((prev) => ({ ...prev, [path]: newContent }));
    }
  };

  const handleApplyMentorFiles = (filesMap: Record<string, string>) => {
    for (const [fName, content] of Object.entries(filesMap)) {
      handleApplyMentorCode(content, fName);
    }
  };

  const handleSaveFile = (filePath: string, content: string) => {
    setSessionPlanFiles((prev) => ({ ...prev, [filePath]: content }));
    if (filePath.includes("plan") || filePath.endsWith(".md")) {
      setActiveSelectedPlanPath(filePath);
      setPlanContent(content);
    }
  };

  const handleStartPlanTask = (task: PlanTask, subtask?: any) => {
    setPendingTaskExecution({ task, subtask, ts: Date.now() });
    setShowAiMentor(true);
  };

  const handleTogglePlanCheckbox = (taskNum: string, subNum?: string) => {
    setPlanContent((prevContent) => {
      let updatedContent = prevContent;
      if (subNum) {
        const escapedSub = subNum.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        updatedContent = prevContent.replace(
          new RegExp(`(-\\s*\\[)([ xX])(\\]\\s*${escapedSub})`),
          (_, p1, mark, p3) => `${p1}${mark.toLowerCase() === "x" ? " " : "x"}${p3}`
        );
      } else {
        const escapedNum = taskNum.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        updatedContent = prevContent.replace(
          new RegExp(`(-\\s*\\[)([ xX])(\\]\\s*Task\\s*${escapedNum}[:.]?)`),
          (_, p1, mark, p3) => `${p1}${mark.toLowerCase() === "x" ? " " : "x"}${p3}`
        );
      }
      return updatedContent;
    });
  };

  const handleRequestGeneratePlan = () => {
    setShowAiMentor(true);
    setRequestedMentorMode("plan");
    toast.info("Switched AI Mentor to Plan mode to generate system design tasks");
  };

  // Resize handler
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = leftWidth;
    const onMouseMove = (ev: MouseEvent) => {
      const newW = Math.max(260, Math.min(window.innerWidth * 0.5, startW + (ev.clientX - startX)));
      setLeftWidth(newW);
    };
    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  // Hints state
  const hints: string[] = useMemo(() => {
    if (Array.isArray(ticketData?.hints)) {
      return ticketData.hints.map((h: any) => (typeof h === "string" ? h : h.content || h.hint || JSON.stringify(h)));
    }
    return [];
  }, [ticketData?.hints]);
  const [revealedHints, setRevealedHints] = useState<number[]>([]);
  const toggleRevealHint = (idx: number) => {
    setRevealedHints(prev => prev.includes(idx) ? prev : [...prev, idx]);
    toast.success(`Hint ${idx + 1} revealed`);
  };

  // Solution state
  const [solutionRevealed, setSolutionRevealed] = useState(false);
  const solutionContent = useMemo(() => {
    if (!ticketData?.solution) return null;
    if (typeof ticketData.solution === "string") return ticketData.solution;
    if (typeof ticketData.solution === "object") {
      return (
        ticketData.solution.explanation ||
        ticketData.solution.description ||
        ticketData.solution.approach ||
        (ticketData.solution.raw_solution ? String(ticketData.solution.raw_solution) : null) ||
        JSON.stringify(ticketData.solution, null, 2)
      );
    }
    return null;
  }, [ticketData?.solution]);

  // Submission and Evaluation state
  const [submitting, setSubmitting] = useState(false);

  // Run evaluation
  const handleRun = async () => {
    setRunning(true);
    setIsDrawerOpen(true);
    const designPayload = { nodes, edges, seq, schema, apis, notes };

    try {
      if (ticketId) {
        const resp = await restApiAuthUtil.post<any>(`/lab/tickets/${ticketId}/system-design/`, {
          ...designPayload,
          action: "evaluate",
          is_submitted: false,
        });

        const rawEval = resp?.evaluation || resp?.solution_output;
        let finalResult: SystemDesignEvaluationResult;

        if (rawEval) {
          const parsed = typeof rawEval === "string" ? JSON.parse(rawEval) : rawEval;
          const pct = Math.round(Number(parsed.percentage ?? parsed.total_score ?? parsed.overall_score ?? 0));
          const rawTasks = parsed.tasks || parsed.task_breakdown || [];
          const tasks = rawTasks.map((t: any, idx: number) => ({
            id: t.id || `task_${idx + 1}`,
            title: t.title || t.task_title || `Task ${idx + 1}`,
            description: t.description,
            passed: Boolean(t.passed ?? (t.status === "passed")),
            score: Number(t.score ?? 0),
            maxScore: Number(t.maxScore ?? t.max_score ?? 25),
            feedback: t.feedback || "",
          }));

          const passedCount = parsed.passedCount ?? parsed.passed_count ?? tasks.filter((t: any) => t.passed).length;
          const totalCount = parsed.totalCount ?? parsed.total_count ?? (tasks.length || 4);

          finalResult = {
            totalScore: pct,
            maxPossibleScore: 100,
            percentage: pct,
            passedCount,
            totalCount,
            status: pct >= 70 ? "passed" : "needs_work",
            tasks,
            summary: Array.isArray(parsed.summary) ? parsed.summary : [parsed.summary || `Design evaluated: ${pct}%`],
            metrics: {
              nodeCount: parsed.metrics?.nodeCount ?? parsed.metrics?.node_count ?? nodes.length,
              edgeCount: parsed.metrics?.edgeCount ?? parsed.metrics?.edge_count ?? edges.length,
              hasSequence: Boolean(parsed.metrics?.hasSequence ?? parsed.metrics?.has_sequence ?? seq.trim()),
              hasSchema: Boolean(parsed.metrics?.hasSchema ?? parsed.metrics?.has_schema ?? schema.trim()),
              apiCount: parsed.metrics?.apiCount ?? parsed.metrics?.api_count ?? apis.length,
              hasNotes: Boolean(parsed.metrics?.hasNotes ?? parsed.metrics?.has_notes ?? (notes && Object.values(notes).some(Boolean))),
            },
          };
        } else {
          finalResult = evaluateSystemDesignRules(designPayload, ticketData);
        }

        const report = convertResultToReport(finalResult, evaluationContext);
        setEvaluation(report);
        toast.success(`Design evaluated: ${report.completion}% (${report.passed}/${report.checks.length} checks passed)`);
      } else {
        const localResult = evaluateSystemDesignRules(designPayload, ticketData);
        const report = convertResultToReport(localResult, evaluationContext);
        setEvaluation(report);
        toast.success(`Design evaluated: ${report.completion}% (${report.passed}/${report.checks.length} checks passed)`);
      }
    } catch (e) {
      console.error("Evaluation request error:", e);
      const fallbackResult = evaluateSystemDesignRules(designPayload, ticketData);
      const report = convertResultToReport(fallbackResult, evaluationContext);
      setEvaluation(report);
      toast.success(`Design evaluated: ${report.completion}% (${report.passed}/${report.checks.length} checks passed)`);
    } finally {
      setRunning(false);
    }
  };

  // Submit and save completed ticket
  const handleSubmit = async () => {
    setSubmitting(true);
    const designPayload = { nodes, edges, seq, schema, apis, notes };
    let report = evaluation;
    if (!report) {
      const localResult = evaluateSystemDesignRules(designPayload, ticketData);
      report = convertResultToReport(localResult, evaluationContext);
      setEvaluation(report);
    }

    const isPassed = report.status === "Passed" || (report.score !== null && report.score >= 70);

    try {
      if (ticketId) {
        const resp = await restApiAuthUtil.post<any>(`/lab/tickets/${ticketId}/system-design/`, {
          ...designPayload,
          action: "submit",
          is_submitted: true,
          status: isPassed ? "done" : "in_progress",
          solution_output: report,
        });
        setTicketStatus(isPassed ? "done" : "in_progress");
        setTicketData((prev: any) =>
          prev ? { ...prev, status: isPassed ? "Done" : "In Progress", yuvro_points: resp?.yuvro_points ?? prev.yuvro_points } : prev
        );
      }
      if (isPassed) {
        toast.success("Ticket submitted and passed successfully!");
      } else {
        toast.info("Ticket progress saved.");
      }

      invalidateStudentStats();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("yuvro-submission-updated"));
      }

      if (ticketId && slug) {
        navigate({
          to: "/student/lab/$slug/ticket/$ticketId/review",
          params: { slug, ticketId },
          search: isFromWeeklyTask ? { from: "weekly-task" } : undefined,
        });
      }
    } catch {
      toast.error("Failed to submit ticket. Saved progress locally.");
    } finally {
      setSubmitting(false);
    }
  };

  const sprintNo =
    ticketData?.sprintOrder ??
    ticketData?.sprint_order ??
    ticketData?.sprint?.order_index ??
    (ticketId?.match(/SD-(\d)/)?.[1] ? parseInt(ticketId.match(/SD-(\d)/)![1]) : 1);

  const ticketNo =
    ticketData?.ticketOrder ??
    ticketData?.order_index ??
    (ticketId?.match(/SD-\d(\d\d)/)?.[1] ? parseInt(ticketId.match(/SD-\d(\d\d)/)![1]) : 1);

  const handleCommitToGithub = async (
    rawMessage: string,
    overrideRepo?: Partial<GitHubRepoMeta> & { repoName?: string; isPrivate?: boolean }
  ): Promise<boolean> => {
    if (!rawMessage.trim()) return false;
    setIsCommitting(true);
    const designPayload = { nodes, edges, seq, schema, apis, notes, plans: sessionPlanFiles, customFiles };
    const formattedMessage =
      !isPureStudio && ticketId
        ? `feat(S${sprintNo}-T${ticketNo}) : ${rawMessage.trim()}`
        : rawMessage.trim();

    try {
      const useTicketEndpoint = !isPureStudio && Boolean(ticketId);
      const endpoint = useTicketEndpoint
        ? `/lab/tickets/${ticketId}/github-commit/`
        : `/lab/system-designs/github-commit/`;

      const payload: any = {
        commit_message: formattedMessage,
        design: designPayload,
        ticket_id: ticketId,
        lab_id: realLabId || slug,
        project_key: currentProjectId || "sd_studio_default",
        title: currentProjectName,
        github_repo_url: overrideRepo?.githubRepoUrl || activeRepoUrl,
        github_repo_name: overrideRepo?.githubRepoName || activeRepoName,
        branch: overrideRepo?.githubBranch || activeRepoBranch || "main",
        repo_name: overrideRepo?.repoName,
        private: overrideRepo?.isPrivate,
      };

      const res: any = await restApiAuthUtil.post(endpoint, payload);

      if (res?.status === "success" || res?.message) {
        toast.success(res.message || "Changes committed and pushed to GitHub successfully!");
        if (res.github_repo_url) {
          updateActiveProjectRepoMeta({
            githubRepoUrl: res.github_repo_url,
            githubRepoName: res.github_repo_name || overrideRepo?.githubRepoName || activeRepoName || "",
            githubBranch: res.github_branch || overrideRepo?.githubBranch || activeRepoBranch || "main",
          });
        }
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem(`${storageKey}:pushed_to_git`, new Date().toISOString());
          } catch { }
        }
        return true;
      }
      throw new Error(res?.error || "Commit failed");
    } catch (err: any) {
      console.error("Failed to commit to GitHub", err);
      const errMsg =
        err?.response?.data?.error ||
        err?.error ||
        err?.message ||
        "Failed to commit and push to GitHub. Please check your GitHub connection.";
      toast.error(errMsg);
      return false;
    } finally {
      setIsCommitting(false);
    }
  };

  // Sync / Load design from backend
  useEffect(() => {
    if (!ticketId || isLandingPage) {
      setHasInitialized(true);
      return;
    }
    let active = true;
    restApiAuthUtil
      .get<any>(`/lab/tickets/${ticketId}/system-design/`)
      .then((res) => {
        if (!active || !res) return;
        const ref = res.reference_design || res.template_design || ticketData?.system_design;
        if (ref) {
          setReferenceDesign(ref);
        }

        // Restore past evaluation if present
        if (res.solution_output) {
          try {
            const parsed = typeof res.solution_output === "string" ? JSON.parse(res.solution_output) : res.solution_output;
            if (parsed && Array.isArray(parsed.checks)) {
              setEvaluation(parsed);
            } else if (parsed && (parsed.tasks || typeof parsed.percentage === "number")) {
              setEvaluation(convertResultToReport(parsed, evaluationContext));
            }
          } catch { }
        }

        // ONLY load user_design if the user previously worked and saved their own work
        if (
          res.user_design &&
          (res.user_design.nodes?.length ||
            res.user_design.seq ||
            res.user_design.schema ||
            res.user_design.apis?.length ||
            Object.values(res.user_design.notes || {}).some((v: any) => typeof v === "string" && v.trim().length > 0) ||
            Object.values(res.user_design.plans || {}).some((v: any) => typeof v === "string" && v.trim().length > 0) ||
            Object.keys(res.user_design.customFiles || {}).length > 0)
        ) {
          if (Array.isArray(res.user_design.nodes)) setNodes(res.user_design.nodes);
          if (Array.isArray(res.user_design.edges)) setEdges(res.user_design.edges);
          if (typeof res.user_design.seq === "string") setSeq(res.user_design.seq);
          if (typeof res.user_design.schema === "string") setSchema(res.user_design.schema);
          if (Array.isArray(res.user_design.apis)) setApis(res.user_design.apis);
          if (res.user_design.notes && typeof res.user_design.notes === "object") setNotes(res.user_design.notes);
          if (res.user_design.plans && typeof res.user_design.plans === "object") {
            const migratedPlans: Record<string, string> = {};
            for (const [k, v] of Object.entries(res.user_design.plans as Record<string, string>)) {
              const newKey = k.replace(/^\.yuvro-developer\/plan\/hld\b/, ".yuvro-developer/plan/high-level-design");
              migratedPlans[newKey] = v;
            }
            setSessionPlanFiles((prev) => ({ ...prev, ...migratedPlans }));
          }
          if (res.user_design.customFiles && typeof res.user_design.customFiles === "object") {
            setCustomFiles((prev) => ({ ...prev, ...res.user_design.customFiles }));
          }
        } else if (res.starter_design && (res.starter_design.nodes?.length || res.starter_design.seq)) {
          // If the problem provides starter boilerplate
          if (Array.isArray(res.starter_design.nodes)) setNodes(res.starter_design.nodes);
          if (Array.isArray(res.starter_design.edges)) setEdges(res.starter_design.edges);
          if (typeof res.starter_design.seq === "string") setSeq(res.starter_design.seq);
          if (typeof res.starter_design.schema === "string") setSchema(res.starter_design.schema);
          if (Array.isArray(res.starter_design.apis)) setApis(res.starter_design.apis);
          if (res.starter_design.notes && typeof res.starter_design.notes === "object") setNotes(res.starter_design.notes);
        }
        if (res.status) {
          const s = res.status === "done" ? "done" : res.status;
          setTicketStatus(s as Status);
          setTicketData((prev: any) =>
            prev ? { ...prev, status: res.status === "done" ? "Done" : res.status } : prev
          );
        } else {
          setTicketStatus("in_progress");
        }
        setHasInitialized(true);
      })
      .catch(() => {
        if (active) setHasInitialized(true);
      });
    return () => {
      active = false;
    };
  }, [ticketId]);

  // Debounced auto-save to localStorage & backend
  useEffect(() => {
    if (!hasInitialized) return;
    const t = setTimeout(() => {
      const designPayload = { nodes, edges, seq, schema, apis, notes, plans: sessionPlanFiles, customFiles };
      localStorage.setItem(storageKey, JSON.stringify(designPayload));

      // Also persist to current saved project if one is selected
      if (currentProjectId) {
        let updatedProj: StudioProjectItem | null = null;
        setSavedProjects((prev) => {
          const next = prev.map((p) => {
            if (p.id !== currentProjectId) return p;
            updatedProj = { ...p, updatedAt: new Date().toISOString(), design: designPayload, notes };
            return updatedProj;
          });
          try {
            localStorage.setItem(SD_PROJECTS_STORAGE_KEY, JSON.stringify(next));
          } catch { }
          return next;
        });
        if (updatedProj && isPureStudio && user && !isLandingPage) {
          void syncSystemDesignProjectToDb(updatedProj);
        }
      } else if (
        isPureStudio &&
        user &&
        !isLandingPage &&
        (nodes.length > 0 ||
          edges.length > 0 ||
          Boolean(seq) ||
          Boolean(schema) ||
          apis.length > 0 ||
          Object.values(notes).some((v) => typeof v === "string" && v.trim().length > 0) ||
          Object.values(sessionPlanFiles).some((v) => typeof v === "string" && v.trim().length > 0) ||
          Object.keys(customFiles).length > 0)
      ) {
        void syncSystemDesignProjectToDb({
          id: "sd_studio_default",
          name: currentProjectName,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          design: designPayload,
          notes,
          githubRepoName: standaloneRepoMeta.githubRepoName,
          githubRepoUrl: standaloneRepoMeta.githubRepoUrl,
          githubBranch: standaloneRepoMeta.githubBranch,
        });
      }

      if (ticketId) {
        restApiAuthUtil
          .post(`/lab/tickets/${ticketId}/system-design/`, {
            ...designPayload,
            is_submitted: false,
          })
          .then(() => {
            const now = new Date();
            const timeFormatted = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            setSavedAt(timeFormatted);
          })
          .catch(() => { });
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [nodes, edges, seq, schema, apis, notes, sessionPlanFiles, customFiles, storageKey, ticketId, hasInitialized, currentProjectId]);

  const apply = (d: Design) => { setNodes(d.nodes); setEdges(d.edges); setSeq(d.seq); setSchema(d.schema); setApis(d.apis); setNotes(d.notes); };
  const useTab = (d: Design) => {
    if (tab === "hld") { setNodes(d.nodes); setEdges(d.edges); }
    if (tab === "sequence") setSeq(d.seq);
    if (tab === "schema") setSchema(d.schema);
    if (tab === "api") setApis(d.apis);
    setNotes(ns => ({ ...ns, [tab]: d.notes[tab] ?? "" }));
    setShowEx(false);
  };
  type ImportTarget = "all" | "current" | "hld" | "sequence" | "schema" | "api";
  const importTargetRef = useRef<ImportTarget>("all");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const tabLabel = (t: Tab) => {
    if (t === "hld") return "HLD Architecture";
    if (t === "sequence") return "Sequence Diagram";
    if (t === "schema") return "DB Schema";
    if (t === "api") return "REST API";
    return t;
  };

  const triggerImport = (target: ImportTarget) => {
    importTargetRef.current = target;
    if (fileInputRef.current) {
      if (target === "sequence") {
        fileInputRef.current.accept = ".mmd,.txt,.json";
      } else if (target === "schema") {
        fileInputRef.current.accept = ".dbml,.sql,.txt,.json";
      } else if (target === "current") {
        if (tab === "sequence") fileInputRef.current.accept = ".mmd,.txt,.json";
        else if (tab === "schema") fileInputRef.current.accept = ".dbml,.sql,.txt,.json";
        else fileInputRef.current.accept = ".json,application/json";
      } else {
        fileInputRef.current.accept = ".json,application/json";
      }
      fileInputRef.current.click();
    }
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const targetMode = importTargetRef.current;
    const effectiveTarget = targetMode === "current" ? tab : targetMode;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = (event.target?.result as string) || "";

        if (effectiveTarget === "sequence") {
          try {
            const parsed = JSON.parse(text);
            const raw = parsed.tabs?.sequence?.code || parsed.sequence?.code || parsed.seq || parsed.sequence || text;
            const finalSeq = typeof raw === "string" ? raw : text;
            setSeq(finalSeq);
            saveState(storageKey, { nodes, edges, seq: finalSeq, schema, apis, notes });
          } catch {
            setSeq(text);
            saveState(storageKey, { nodes, edges, seq: text, schema, apis, notes });
          }
          toast.success("Sequence diagram imported successfully into active tab");
          return;
        }

        if (effectiveTarget === "schema") {
          try {
            const parsed = JSON.parse(text);
            const raw = parsed.tabs?.schema?.dbml || parsed.schema?.dbml || parsed.schema || parsed.db_schema || text;
            const finalSchema = typeof raw === "string" ? raw : text;
            setSchema(finalSchema);
            saveState(storageKey, { nodes, edges, seq, schema: finalSchema, apis, notes });
          } catch {
            setSchema(text);
            saveState(storageKey, { nodes, edges, seq, schema: text, apis, notes });
          }
          toast.success("DBML schema imported successfully into active tab");
          return;
        }

        if (effectiveTarget === "api") {
          const parsed = JSON.parse(text);
          const raw = Array.isArray(parsed)
            ? parsed
            : parsed.tabs?.api?.endpoints || parsed.api?.endpoints || parsed.apis || parsed.api_endpoints || parsed.endpoints || [];
          if (Array.isArray(raw)) {
            setApis(raw);
            saveState(storageKey, { nodes, edges, seq, schema, apis: raw, notes });
            toast.success(`Imported ${raw.length} REST API endpoints into active tab`);
          } else {
            toast.error("Invalid API format in JSON");
          }
          return;
        }

        if (effectiveTarget === "hld") {
          const parsed = JSON.parse(text);
          const raw = parsed.tabs?.hld || parsed.hld || parsed.architecture || parsed;
          const newNodes: SDNode[] = Array.isArray(raw.nodes) ? raw.nodes : Array.isArray(parsed.nodes) ? parsed.nodes : [];
          const newEdges: SDEdge[] = Array.isArray(raw.edges) ? raw.edges : Array.isArray(parsed.edges) ? parsed.edges : [];
          setNodes(newNodes);
          setEdges(newEdges);
          saveState(storageKey, { nodes: newNodes, edges: newEdges, seq, schema, apis, notes });
          toast.success(`Imported HLD Architecture (${newNodes.length} nodes, ${newEdges.length} connections)`);
          return;
        }

        // DEFAULT: "all" — Import All 4 Tabs at Once
        const parsed = JSON.parse(text);
        const raw = parsed.design || parsed.user_design || parsed.template_design || parsed;

        const importedNodes: SDNode[] = Array.isArray(raw.nodes)
          ? raw.nodes
          : Array.isArray(raw.tabs?.hld?.nodes)
            ? raw.tabs.hld.nodes
            : Array.isArray(raw.hld?.nodes)
              ? raw.hld.nodes
              : Array.isArray(raw.architecture?.nodes)
                ? raw.architecture.nodes
                : nodes;

        const importedEdges: SDEdge[] = Array.isArray(raw.edges)
          ? raw.edges
          : Array.isArray(raw.tabs?.hld?.edges)
            ? raw.tabs.hld.edges
            : Array.isArray(raw.hld?.edges)
              ? raw.hld.edges
              : Array.isArray(raw.architecture?.edges)
                ? raw.architecture.edges
                : edges;

        const importedSeq: string =
          typeof raw.seq === "string"
            ? raw.seq
            : typeof raw.tabs?.sequence?.code === "string"
              ? raw.tabs.sequence.code
              : typeof raw.sequence?.code === "string"
                ? raw.sequence.code
                : typeof raw.sequence === "string"
                  ? raw.sequence
                  : seq;

        const importedSchema: string =
          typeof raw.schema === "string"
            ? raw.schema
            : typeof raw.tabs?.schema?.dbml === "string"
              ? raw.tabs.schema.dbml
              : typeof raw.schema?.dbml === "string"
                ? raw.schema.dbml
                : typeof raw.db_schema === "string"
                  ? raw.db_schema
                  : schema;

        const importedApis: ApiEndpoint[] = Array.isArray(raw.apis)
          ? raw.apis
          : Array.isArray(raw.tabs?.api?.endpoints)
            ? raw.tabs.api.endpoints
            : Array.isArray(raw.api?.endpoints)
              ? raw.api.endpoints
              : Array.isArray(raw.api_endpoints)
                ? raw.api_endpoints
                : Array.isArray(raw.endpoints)
                  ? raw.endpoints
                  : apis;

        const importedNotes: Notes =
          typeof raw.notes === "object" && raw.notes !== null
            ? { ...notes, ...raw.notes }
            : typeof raw.tabs === "object" && raw.tabs !== null
              ? {
                hld: raw.tabs.hld?.notes || notes.hld || "",
                sequence: raw.tabs.sequence?.notes || notes.sequence || "",
                schema: raw.tabs.schema?.notes || notes.schema || "",
                api: raw.tabs.api?.notes || notes.api || "",
              }
              : notes;

        const importedDesign: Design = {
          nodes: importedNodes,
          edges: importedEdges,
          seq: importedSeq,
          schema: importedSchema,
          apis: importedApis,
          notes: importedNotes,
        };

        apply(importedDesign);
        saveState(storageKey, importedDesign);
        toast.success(
          `Imported all 4 tabs at once: HLD (${importedNodes.length} nodes), Sequence, DBML Schema & REST APIs (${importedApis.length} endpoints)`
        );
      } catch (err: any) {
        console.error("Failed to import file:", err);
        toast.error("Failed to parse file. Please check file format and try again.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  // Export All 4 Tabs at Once
  const exportAll4 = () => {
    const payload = {
      version: "1.0",
      exported_at: new Date().toISOString(),
      slug,
      title: taskTitle || "System Design",
      tabs: {
        hld: { nodes, edges, notes: notes.hld ?? "" },
        sequence: { code: seq, notes: notes.sequence ?? "" },
        schema: { dbml: schema, notes: notes.schema ?? "" },
        api: { endpoints: apis, notes: notes.api ?? "" },
      },
      nodes,
      edges,
      seq,
      schema,
      apis,
      notes,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${slug || "system-design"}-complete-all-4-tabs.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Exported all 4 tabs at once (HLD, Sequence, DB Schema, REST APIs) as JSON");
  };

  const exportHld = () => {
    const payload = { nodes, edges, notes: notes.hld ?? "" };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${slug || "system-design"}-hld-architecture.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Exported HLD Architecture as JSON");
  };

  const exportSequence = () => {
    const blob = new Blob([seq || "// No sequence diagram defined"], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${slug || "system-design"}-sequence.mmd`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Exported Mermaid Sequence Diagram (.mmd)");
  };

  const exportSchema = () => {
    const blob = new Blob([schema || "// No DBML schema defined"], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${slug || "system-design"}-schema.dbml`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Exported DBML Schema (.dbml)");
  };

  const exportApis = () => {
    const payload = { endpoints: apis, notes: notes.api ?? "" };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${slug || "system-design"}-apis.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Exported REST API endpoints as JSON");
  };

  const exportCurrentTab = () => {
    if (tab === "hld") exportHld();
    else if (tab === "sequence") exportSequence();
    else if (tab === "schema") exportSchema();
    else if (tab === "api") exportApis();
  };

  const [showResetProgressDialog, setShowResetProgressDialog] = useState(false);

  const handleResetProgress = async () => {
    try {
      localStorage.removeItem(storageKey);
      try {
        if (ticketId) localStorage.removeItem(`elapsed_${ticketId}`);
      } catch { }
      setElapsed(0);
      apply(EMPTY);
      setTicketStatus("backlog");
      setEvaluation(null);
      setIsDrawerOpen(false);
      if (ticketId && !isLandingPage) {
        restApiAuthUtil
          .post(`/lab/tickets/${ticketId}/system-design/`, {
            ...EMPTY,
            is_submitted: false,
            status: "backlog",
          })
          .catch(() => { });
      }
      setShowResetProgressDialog(false);
      invalidateStudentStats();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("yuvro-submission-updated"));
      }
      toast.success("Progress reset successfully");
    } catch (e: any) {
      toast.error("Failed to reset progress: " + (e?.message || "Unknown error"));
    }
  };

  const [showClearWorkspaceDialog, setShowClearWorkspaceDialog] = useState(false);

  const handleConfirmClearWorkspace = () => {
    localStorage.removeItem(storageKey);
    apply(EMPTY);
    if (ticketId && !isLandingPage) {
      restApiAuthUtil
        .post(`/lab/tickets/${ticketId}/system-design/`, {
          ...EMPTY,
          is_submitted: false,
        })
        .catch(() => { });
    }
    setShowClearWorkspaceDialog(false);
    toast.success("Workspace reset to blank canvas");
  };
  const empty = (what: string) => <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground"><div>Nothing to preview yet.<br />Write {what} on the left, or click <b>Examples</b>.</div></div>;

  const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "hld", label: "High Level Design", icon: <Boxes className="h-3.5 w-3.5 text-[#f7931e]" /> },
    { id: "schema", label: "Database Schema", icon: <Database className="h-3.5 w-3.5 text-emerald-500" /> },
    { id: "sequence", label: "Sequence Diagram", icon: <GitBranch className="h-3.5 w-3.5 text-blue-500" /> },
    { id: "api", label: "REST API", icon: <FileText className="h-3.5 w-3.5 text-purple-500" /> },
  ];

  return (
    <div className={`flex flex-col bg-background ${isLandingPage ? "h-full w-full" : "h-screen"}`}>
      {/* Top Header */}
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2 bg-card shrink-0">
        <div className="flex items-center gap-2 mr-1">
          {isStandaloneStudio ? (
            <Link
              to="/student/dashboard"
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg border hover:bg-[#f7931e]/10 text-muted-foreground hover:text-[#f7931e] transition-colors"
              title="Back to Simulation Labs"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
          ) : isLandingPage ? null : isFromWeeklyTask ? (
            <button
              type="button"
              onClick={() => {
                const returnUrl = typeof window !== "undefined" ? sessionStorage.getItem("weekly_task_return_url") : null;
                const weeklyTaskId =
                  (typeof window !== "undefined" ? sessionStorage.getItem("weekly_task_id") : null) ||
                  (returnUrl ? new URLSearchParams(returnUrl.split("?")[1] || "").get("id") : null) ||
                  undefined;
                try {
                  sessionStorage.removeItem("from_weekly_task");
                  sessionStorage.removeItem("weekly_task_return_url");
                  sessionStorage.removeItem("weekly_task_id");
                } catch { }
                navigate({
                  to: "/student/weekly-task",
                  search: weeklyTaskId ? { id: weeklyTaskId } : undefined,
                });
              }}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent"
              title="Back to Weekly Task"
            >
              <ArrowLeft className="h-3 w-3" />
              Exit
            </button>
          ) : (
            <Link
              to="/student/lab/$slug"
              params={{ slug }}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent"
            >
              <ArrowLeft className="h-3 w-3" />
              Exit
            </Link>
          )}

          <div className="flex items-center gap-1.5 border-r border-border/60 pr-2.5">
            <span className="font-bold text-sm tracking-tight text-foreground flex items-center gap-1.5">
              <Boxes className="h-4 w-4 text-[#f7931e]" />
              System Design Studio
            </span>
            {isLandingPage && (
              <span className="inline-flex items-center rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold font-mono uppercase tracking-wider">
                Live Sandbox
              </span>
            )}
          </div>
        </div>

        {/* File Menu (New Project, New Git Project, Existing Projects) */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="px-2.5 py-1 rounded-md text-xs font-semibold bg-accent/60 hover:bg-accent text-foreground flex items-center gap-1.5 border border-border/80 transition-all cursor-pointer shadow-2xs mr-1"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[#f7931e]" />
              <span>File</span>
              <ChevronDown className="w-3 h-3 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem
              onClick={() => {
                setProjectModalTab("new");
                setNewProjectName("");
                setProjectError("");
                setIsProjectModalOpen(true);
              }}
              className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[#f7931e]" />
              <div className="flex flex-col">
                <span className="font-medium">New Project</span>
                <span className="text-[10px] text-muted-foreground">Blank architecture design</span>
              </div>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                setProjectModalTab("git");
                setGitStudioRepoUrl("");
                setProjectError("");
                setIsProjectModalOpen(true);
              }}
              className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
            >
              <Github className="w-3.5 h-3.5 text-primary" />
              <div className="flex flex-col">
                <span className="font-medium">New Git Project</span>
                <span className="text-[10px] text-muted-foreground">Clone or link GitHub architecture</span>
              </div>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                setProjectModalTab("existing");
                setIsProjectModalOpen(true);
              }}
              className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
            >
              <FolderKanban className="w-3.5 h-3.5 text-muted-foreground" />
              <div className="flex items-center justify-between flex-1">
                <span>Existing Projects</span>
                {savedProjects.length > 0 && (
                  <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-muted text-muted-foreground">
                    {savedProjects.length}
                  </span>
                )}
              </div>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {!isPureStudio && (
          <>
            <button
              onClick={() => setActiveSidebarView((v) => (v ? null : "problem"))}
              title="Toggle sidebar panel"
              className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {activeSidebarView ? (
                <PanelLeftClose className="h-3 w-3" />
              ) : (
                <PanelLeftOpen className="h-3 w-3" />
              )}
            </button>

            <StatusBadge value={ticketStatus} />
            <DiffBadge value={(ticketData?.difficulty || "Advanced") as any} />
            <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
              <Zap className="h-3 w-3 text-primary" />+{ticketData?.xp || 180} YP
            </span>
            <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
              <Clock className="h-3 w-3" />
              Elapsed <span className="font-mono text-foreground">{timeStr}</span>
            </span>
            {savedAt && (
              <span className="text-success inline-flex items-center gap-1 text-xs">
                <Check className="h-3 w-3" />
                Saved {savedAt}
              </span>
            )}
            <button
              onClick={() => setShowResetProgressDialog(true)}
              title="Reset Progress"
              className="text-destructive inline-flex items-center gap-1 rounded-md border border-destructive/20 bg-destructive/10 px-2 py-1 hover:bg-destructive/20 font-medium text-xs ml-1"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </>
        )}


        {/* Main Navigation Tabs: High Level Design, Database Schema, Sequence Diagram, REST API */}
        <div className="flex items-center gap-1 border-l border-border/60 pl-2.5 ml-1">
          {TABS.map((t) => {
            const isTabActive = tab === t.id;
            return (
              <Button
                variant="ghost"
                size="sm"
                key={t.id}
                onClick={() => {
                  setTab(t.id);
                  setActiveStudioFile(null);

                  const targetFolder =
                    t.id === "hld"
                      ? ".yuvro-developer/plan/high-level-design"
                      : t.id === "schema"
                        ? ".yuvro-developer/plan/db-schema"
                        : t.id === "sequence"
                          ? ".yuvro-developer/plan/sequence-diagram"
                          : ".yuvro-developer/plan/rest-api";

                  // Find latest plan file for this tab if multiple exist
                  const matchingPlans = Object.keys(sessionPlanFiles)
                    .filter((p) => p.startsWith(targetFolder) && p.endsWith(".md"))
                    .sort((a, b) => b.localeCompare(a));

                  const targetPlanPath =
                    matchingPlans.length > 0
                      ? matchingPlans[0]
                      : `${targetFolder}/1_plan_initial.md`;

                  setActiveSelectedPlanPath(targetPlanPath);
                  setPlanContent(sessionPlanFiles[targetPlanPath] || "");
                }}
                className={`h-7 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${isTabActive
                  ? "bg-[#f7931e]/15 text-[#f7931e] font-semibold border border-[#f7931e]/30 shadow-2xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent/60"
                  }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </Button>
            );
          })}
        </div>
        <div className="ml-auto flex items-center gap-1.5 text-xs">
          {!isPureStudio && evaluation && (
            <button
              onClick={() => setIsDrawerOpen(true)}
              title="Click to view evaluation details"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold border transition-colors ${evaluation.score !== null && evaluation.score >= 70
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
                : "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20"
                }`}
            >
              <CheckCircle2 className="h-3 w-3" />
              Score: {evaluation.score === null ? "Pending" : `${Math.round(evaluation.score)}%`}
            </button>
          )}

          {/* Export Dropdown Menu */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs border inline-flex items-center gap-1 font-medium hover:border-[#f7931e]/60"
                title="Export system design files"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export</span>
                <ChevronDown className="h-3 w-3 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuLabel className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                Export Options
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={exportAll4}
                className="cursor-pointer flex flex-col items-start py-2 focus:bg-[#f7931e]/15 focus:text-foreground"
              >
                <span className="font-semibold text-xs flex items-center gap-1.5 text-foreground">
                  <Boxes className="h-3.5 w-3.5 text-[#f7931e]" />
                  Export All 4 Tabs at Once
                </span>
                <span className="text-[11px] text-muted-foreground mt-0.5">
                  Downloads complete JSON with HLD, Sequence, DBML Schema & REST APIs
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={exportCurrentTab}
                className="cursor-pointer flex flex-col items-start py-2 focus:bg-[#f7931e]/15 focus:text-foreground"
              >
                <span className="font-medium text-xs flex items-center gap-1.5 text-foreground">
                  <FileCode2 className="h-3.5 w-3.5 text-[#f7931e]" />
                  Export Active Tab Only ({tabLabel(tab)})
                </span>
                <span className="text-[11px] text-muted-foreground mt-0.5">
                  Downloads only {tabLabel(tab)} file
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={exportHld} className="text-xs cursor-pointer py-1.5 focus:bg-[#f7931e]/15 focus:text-foreground">
                <Boxes className="h-3.5 w-3.5 mr-2 text-[#f7931e]" />
                Export HLD Architecture (.json)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={exportSequence} className="text-xs cursor-pointer py-1.5 focus:bg-[#f7931e]/15 focus:text-foreground">
                <GitBranch className="h-3.5 w-3.5 mr-2 text-[#f7931e]" />
                Export Sequence Diagram (.mmd)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={exportSchema} className="text-xs cursor-pointer py-1.5 focus:bg-[#f7931e]/15 focus:text-foreground">
                <Database className="h-3.5 w-3.5 mr-2 text-[#f7931e]" />
                Export DB Schema (.dbml)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={exportApis} className="text-xs cursor-pointer py-1.5 focus:bg-[#f7931e]/15 focus:text-foreground">
                <FileText className="h-3.5 w-3.5 mr-2 text-[#f7931e]" />
                Export REST APIs (.json)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {isLandingPage && (
            <Link
              to="/system-design-studio"
              className="inline-flex items-center gap-1 rounded-md bg-primary text-primary-foreground px-2.5 py-1 text-xs font-medium hover:bg-primary/90 transition shadow-xs ml-1"
              title="Open dedicated full-screen System Design Studio"
            >
              <span>Full Screen</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          )}
          {!isLandingPage && (
            <>
              {activeRepoUrl && (
                <a
                  href={activeRepoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hidden md:inline-flex items-center gap-1 rounded-md border border-border bg-accent/40 px-2 py-1 text-[11px] font-mono text-muted-foreground hover:text-foreground hover:bg-accent transition mr-1"
                  title="Open linked GitHub repository"
                >
                  <Github className="h-3 w-3" />
                  <span className="truncate max-w-[120px]">{activeRepoName || "GitHub Repo"}</span>
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setIsCommitDialogOpen(true)}
                disabled={isCommitting}
                className="h-7 text-xs border border-border inline-flex items-center gap-1 font-medium hover:bg-accent"
                title={activeRepoUrl ? "Commit and push system design to GitHub" : "Create or link a GitHub repository and save your system design"}
              >
                {isCommitting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Github className="h-3 w-3" />}
                <span>{isCommitting ? "Pushing…" : activeRepoUrl ? "Commit & Push" : "Save to GitHub"}</span>
              </Button>
            </>
          )}

          {!isPureStudio && (
            <>
              <Button
                size="sm"
                onClick={handleRun}
                disabled={running}
                className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-medium shadow-xs inline-flex items-center gap-1 ml-1"
                title="Evaluate design against requirements and get score"
              >
                {running ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3 fill-current" />}
                {running ? "Evaluating…" : "Run"}
              </Button>
              <Button
                size="sm"
                onClick={handleSubmit}
                disabled={submitting}
                className="h-7 text-xs bg-primary text-primary-foreground font-medium shadow-xs inline-flex items-center gap-1"
                title="Submit and save completed ticket"
              >
                <Send className="h-3 w-3 mr-1" />
                {submitting ? "Submitting…" : "Submit"}
              </Button>
            </>
          )}

          {/* View presets: system design only, system design + ai mentor, system design + ai mentor + solution notes */}
          {isAiMentorAllowed && (
            <>
              <div className="h-4 w-px bg-border mx-1" />
              <div className="flex items-center gap-0.5 bg-muted/40 p-0.5 rounded-md border border-border/60">
                <button
                  onClick={() => {
                    setShowAiMentor(false);
                    setIsBottomPanelOpen(false);
                  }}
                  title="System Design only"
                  className={`grid h-7 w-7 place-items-center rounded transition-colors cursor-pointer ${!showAiMentor && !isBottomPanelOpen
                    ? "bg-background text-foreground shadow-2xs font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent/60"
                    }`}
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    setShowAiMentor(true);
                    setIsBottomPanelOpen(false);
                  }}
                  title="System Design + AI Mentor"
                  className={`grid h-7 w-7 place-items-center rounded transition-colors cursor-pointer ${showAiMentor && !isBottomPanelOpen
                    ? "bg-background text-foreground shadow-2xs font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent/60"
                    }`}
                >
                  <PanelRight className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    setShowAiMentor(true);
                    setIsBottomPanelOpen(true);
                  }}
                  title="System Design + AI Mentor + Solution Notes & Plan"
                  className={`grid h-7 w-7 place-items-center rounded transition-colors cursor-pointer ${showAiMentor && isBottomPanelOpen
                    ? "bg-background text-foreground shadow-2xs font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent/60"
                    }`}
                >
                  <Columns3 className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}

          {/* Fullscreen Toggle */}
          <button
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen (F11)"}
            className="grid h-7 w-7 place-items-center rounded border hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </header>

      {/* Main Body: Left Activity Bar + Left Sidebar + Right Studio Area */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Content Area (Activity Bar + Sidebar + Studio Canvas stacked above Bottom Panel) */}
        <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Activity Bar (VS Code style like Vitarka IDE) */}
            {!isLandingPage && (
              <div className="flex w-12 flex-col items-center gap-1 border-r border-border bg-card py-2 text-muted-foreground shrink-0 z-20">
                {!isPureStudio && (
                  <button
                    onClick={() => setActiveSidebarView((v) => (v === "problem" ? null : "problem"))}
                    title={activeSidebarView === "problem" ? "Hide Problem Statement" : "Show Problem Statement"}
                    className={`grid h-9 w-9 place-items-center rounded transition-colors cursor-pointer ${activeSidebarView === "problem" ? "text-foreground bg-accent" : "hover:text-foreground hover:bg-accent/40"
                      }`}
                  >
                    <BookOpen className="h-4 w-4" />
                  </button>
                )}
                <button
                  onClick={() => setActiveSidebarView((v) => (v === "explorer" ? null : "explorer"))}
                  title={activeSidebarView === "explorer" ? "Hide File Explorer (⌘⇧E)" : "Show File Explorer (⌘⇧E)"}
                  className={`grid h-9 w-9 place-items-center rounded transition-colors cursor-pointer ${activeSidebarView === "explorer" ? "text-foreground bg-accent" : "hover:text-foreground hover:bg-accent/40"
                    }`}
                >
                  <FileCode2 className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setActiveSidebarView((v) => (v === "search" ? null : "search"))}
                  title={activeSidebarView === "search" ? "Hide Search (⌘⇧F)" : "Search in Files (⌘⇧F)"}
                  className={`grid h-9 w-9 place-items-center rounded transition-colors cursor-pointer ${activeSidebarView === "search" ? "text-foreground bg-accent" : "hover:text-foreground hover:bg-accent/40"
                    }`}
                >
                  <Search className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setActiveSidebarView((v) => (v === "git" ? null : "git"))}
                  title={activeSidebarView === "git" ? "Hide Source Control (⌘⇧G)" : "Source Control / Diff (⌘⇧G)"}
                  className={`grid h-9 w-9 place-items-center rounded transition-colors cursor-pointer ${activeSidebarView === "git" ? "text-foreground bg-accent" : "hover:text-foreground hover:bg-accent/40"
                    }`}
                >
                  <GitBranch className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Sidebar Panel */}
            {!isLandingPage && activeSidebarView !== null && (
              <>
                <aside
                  style={{ width: `${leftWidth}px` }}
                  className="flex flex-col border-r bg-card shrink-0 min-w-[240px] max-w-[50vw]"
                >
                  {/* Problem / Hints / Solution View */}
                  {activeSidebarView === "problem" && (
                    <>
                      <div className="flex items-center border-b text-xs px-1 bg-muted/20">
                        <button
                          onClick={() => setSidebarTab("problem")}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition-colors cursor-pointer ${sidebarTab === "problem"
                            ? "border-primary text-foreground bg-card"
                            : "border-transparent text-muted-foreground hover:text-foreground"
                            }`}
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          Problem
                        </button>
                        <button
                          onClick={() => setSidebarTab("hints")}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition-colors cursor-pointer ${sidebarTab === "hints"
                            ? "border-primary text-foreground bg-card"
                            : "border-transparent text-muted-foreground hover:text-foreground"
                            }`}
                        >
                          <Lightbulb className="h-3.5 w-3.5" />
                          Hints
                          {hints.length > 0 && (
                            <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] text-muted-foreground font-mono">
                              {hints.length}
                            </span>
                          )}
                        </button>
                        <button
                          onClick={() => setSidebarTab("solution")}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition-colors cursor-pointer ${sidebarTab === "solution"
                            ? "border-primary text-foreground bg-card"
                            : "border-transparent text-muted-foreground hover:text-foreground"
                            }`}
                        >
                          <Key className="h-3.5 w-3.5" />
                          Solution
                        </button>
                        <button
                          onClick={() => setActiveSidebarView(null)}
                          title="Collapse panel"
                          className="ml-auto mr-1 grid h-7 w-7 place-items-center rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <PanelLeftClose className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex-1 overflow-y-auto p-4 text-xs space-y-4">
                        {sidebarTab === "problem" && (
                          <div className="space-y-4">
                            <div>
                              <span className="inline-block rounded bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                                {ticketData?.tag || "System Design"}
                              </span>
                              <h2 className="text-base font-semibold mt-1.5 text-foreground leading-snug">
                                {taskTitle}
                              </h2>
                            </div>

                            <div className="text-muted-foreground leading-relaxed prose prose-xs dark:prose-invert max-w-none [&>h3]:text-foreground [&>h3]:font-semibold [&>h3]:text-sm [&>h3]:mt-3 [&>h3]:mb-1 [&>p]:mb-2 [&>ul]:list-disc [&>ul]:pl-4 [&>ul]:mb-2 [&>ol]:list-decimal [&>ol]:pl-4 [&>ol]:mb-2 [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-[11px] [&_code]:font-mono">
                              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                {taskDescription || "Design a robust, scalable system fulfilling the architecture requirements."}
                              </ReactMarkdown>
                            </div>
                          </div>
                        )}

                        {sidebarTab === "hints" && (
                          <div className="space-y-3">
                            <div className="text-[11px] uppercase tracking-wider font-semibold text-muted-foreground">
                              💡 System Design Hints
                            </div>
                            {hints.length === 0 ? (
                              <p className="text-muted-foreground italic text-xs">No hints available for this lab.</p>
                            ) : (
                              hints.map((h: string, idx: number) => (
                                <div key={idx} className="rounded-md border p-3 bg-muted/20 space-y-1">
                                  <span className="font-semibold text-primary text-[11px]">Hint {idx + 1}</span>
                                  <p className="text-muted-foreground text-xs leading-relaxed">{h}</p>
                                </div>
                              ))
                            )}
                          </div>
                        )}

                        {sidebarTab === "solution" && (
                          <div>
                            {!solutionRevealed ? (
                              <div className="rounded-md border border-dashed p-4 text-center space-y-3">
                                <Lock className="h-6 w-6 text-muted-foreground mx-auto" />
                                <div>
                                  <div className="font-semibold text-foreground">Solution Hidden</div>
                                  <p className="text-muted-foreground text-[11px] mt-1">
                                    Attempt solving the design first. Revealing the solution will mark this ticket as referenced.
                                  </p>
                                </div>
                                <Button size="sm" onClick={() => setSolutionRevealed(true)} className="h-7 text-xs">
                                  Reveal Solution
                                </Button>
                              </div>
                            ) : (
                              <div className="space-y-3">
                                <div className="rounded-md border bg-muted/20 p-3 space-y-2">
                                  <div className="flex items-center justify-between border-b pb-2">
                                    <span className="font-semibold text-foreground inline-flex items-center gap-1.5">
                                      <Key className="h-3.5 w-3.5 text-primary" />
                                      Solution Architecture
                                    </span>
                                    <span className="text-[10px] text-success font-medium">Revealed</span>
                                  </div>
                                  {solutionContent ? (
                                    <div className="prose prose-xs dark:prose-invert max-w-none text-muted-foreground text-[11px]">
                                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                        {solutionContent}
                                      </ReactMarkdown>
                                    </div>
                                  ) : (
                                    <div className="text-[11px] text-muted-foreground leading-relaxed">
                                      Review the reference architecture nodes, database relationships, and sequence flows.
                                    </div>
                                  )}
                                </div>

                                <div className="rounded-md border p-3 bg-card space-y-2">
                                  <div className="text-xs font-medium text-foreground">Reference Architecture</div>
                                  <p className="text-[11px] text-muted-foreground">
                                    Load the complete system design solution into the canvas tabs (HLD, Sequence, DBML, REST API).
                                  </p>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="w-full text-xs h-7"
                                    onClick={() => apply(referenceDesign ?? scenarioExample(slug))}
                                  >
                                    <Sparkles className="h-3 w-3 mr-1" />
                                    Load Reference Design
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* File Browser (Explorer) */}
                  {activeSidebarView === "explorer" && (
                    <div className="flex flex-col h-full min-h-0">
                      <div className="flex items-center justify-between px-3 py-2 text-[11px] uppercase tracking-wide text-muted-foreground border-b border-border/40 shrink-0">
                        <span className="font-semibold">Explorer · System Design</span>
                        <div className="flex items-center gap-1">
                          <button
                            title="New File"
                            onClick={() => {
                              setInlineTreeAction({ type: "new-file", folderPath: "" });
                              setOpenExplorerFolders((o) => ({ ...o, [""]: true, ["__root__"]: true }));
                            }}
                            className="grid h-5 w-5 place-items-center rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            <FilePlus className="h-3.5 w-3.5" />
                          </button>
                          <button
                            title="New Folder"
                            onClick={() => {
                              setInlineTreeAction({ type: "new-folder", folderPath: "" });
                              setOpenExplorerFolders((o) => ({ ...o, [""]: true, ["__root__"]: true }));
                            }}
                            className="grid h-5 w-5 place-items-center rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            <FolderPlus className="h-3.5 w-3.5" />
                          </button>
                          <button
                            title="Refresh Workspace"
                            onClick={() => {
                              toast.success("Workspace files refreshed");
                            }}
                            className="grid h-5 w-5 place-items-center rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer ml-0.5"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            title="Collapse Sidebar"
                            onClick={() => setActiveSidebarView(null)}
                            className="grid h-5 w-5 place-items-center rounded hover:bg-accent text-muted-foreground hover:text-foreground ml-1 cursor-pointer"
                          >
                            <PanelLeftClose className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex-1 overflow-auto px-1 py-1 min-h-0 text-xs">
                        <SystemDesignFileTree
                          rootLabel={currentProjectName}
                          paths={Object.keys(designFiles)}
                          activeFile={activeStudioFile || ""}
                          dirty={{}}
                          inlineAction={inlineTreeAction}
                          setInlineAction={setInlineTreeAction}
                          onOpenFile={(path) => handleOpenStudioFile(path)}
                          onCreateFile={(path, contents) => handleCreateStudioFile(path, contents)}
                          onRenameFile={(oldP, newP) => handleRenameStudioFile(oldP, newP)}
                          onDeleteFile={(p) => handleDeleteStudioFile(p)}
                          onDeleteFolder={(p) => handleDeleteStudioFolder(p)}
                          onFormatFile={(p) => handleFormatStudioFile(p)}
                          onCopyFilePath={(p) => {
                            if (navigator?.clipboard?.writeText) {
                              navigator.clipboard.writeText(p);
                              toast.success(`Copied file path: ${p}`);
                            }
                          }}
                          isFolderOpen={isExplorerFolderOpen}
                          toggleFolder={toggleExplorerFolder}
                        />
                      </div>
                    </div>
                  )}

                  {/* Search in Files */}
                  {activeSidebarView === "search" && (
                    <div className="flex flex-col h-full min-h-0">
                      <div className="flex items-center justify-between px-3 py-2 text-[11px] uppercase tracking-wide text-muted-foreground border-b border-border/40">
                        <span className="font-semibold">Search in Files</span>
                        <button
                          title="Collapse Sidebar"
                          onClick={() => setActiveSidebarView(null)}
                          className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <PanelLeftClose className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="p-3 border-b border-border/40 space-y-2">
                        <input
                          type="text"
                          value={searchInStudioQuery}
                          onChange={(e) => setSearchInStudioQuery(e.target.value)}
                          placeholder="Search architecture & plans..."
                          className="w-full rounded bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground border border-border focus:outline-none focus:ring-1 focus:ring-primary"
                        />
                      </div>
                      <div className="flex-1 overflow-y-auto p-2 text-xs space-y-1">
                        {searchInStudioQuery.trim() ? (
                          Object.entries(designFiles)
                            .filter(([path, content]) =>
                              path.toLowerCase().includes(searchInStudioQuery.toLowerCase()) ||
                              content.toLowerCase().includes(searchInStudioQuery.toLowerCase())
                            )
                            .map(([path]) => (
                              <div
                                key={path}
                                onClick={() => {
                                  if (path.includes("architecture")) setTab("hld");
                                  else if (path.includes("sequence")) setTab("sequence");
                                  else if (path.includes("schema")) setTab("schema");
                                  else if (path.includes("api")) setTab("api");
                                }}
                                className="p-2 rounded border border-border/60 hover:bg-accent cursor-pointer space-y-0.5"
                              >
                                <div className="font-semibold text-foreground flex items-center gap-1.5">
                                  <FileCode2 className="h-3.5 w-3.5 text-[#f7931e]" />
                                  {path}
                                </div>
                                <div className="text-[10px] text-muted-foreground truncate">
                                  Matched keyword "{searchInStudioQuery}"
                                </div>
                              </div>
                            ))
                        ) : (
                          <div className="text-center text-muted-foreground/60 py-6 text-[11px]">
                            Type to search components, endpoints, schema and plan markdown
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Source Control (Git) */}
                  {activeSidebarView === "git" && (
                    <div className="flex flex-col h-full min-h-0">
                      <div className="flex items-center justify-between px-3 py-2 text-[11px] uppercase tracking-wide text-muted-foreground border-b border-border/40">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold">Source Control</span>
                          <span className="rounded bg-primary/10 text-primary px-1.5 py-0.2 text-[10px] font-semibold">
                            git
                          </span>
                        </div>
                        <button
                          title="Collapse Sidebar"
                          onClick={() => setActiveSidebarView(null)}
                          className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <PanelLeftClose className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="p-3 border-b border-border/40 space-y-2">
                        {activeRepoUrl ? (
                          <a
                            href={activeRepoUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between gap-2 rounded-md border border-border bg-accent/40 px-2.5 py-1.5 text-[11px] font-mono text-foreground hover:bg-accent transition"
                          >
                            <span className="inline-flex items-center gap-1.5 truncate">
                              <Github className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{activeRepoName || activeRepoUrl}</span>
                            </span>
                            <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                          </a>
                        ) : null}
                        <button
                          onClick={() => setIsCommitDialogOpen(true)}
                          className="w-full flex items-center justify-center gap-1.5 rounded-md bg-[#f7931e] py-1.5 text-xs font-medium text-white hover:bg-[#e5820f] transition-colors cursor-pointer"
                        >
                          <Github className="h-3.5 w-3.5" />
                          {activeRepoUrl ? "Commit & Push to GitHub" : "Connect & Push to GitHub"}
                        </button>
                      </div>
                      <div className="p-3 text-xs space-y-2 overflow-y-auto">
                        <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                          Changes (4 tabs)
                        </div>
                        {[
                          { file: "high_level_design.json", status: "M", label: `${nodes.length} nodes` },
                          { file: "sequence_diagram.mmd", status: "M", label: "Mermaid sequence" },
                          { file: "db_schema.dbml", status: "M", label: "DBML schema" },
                          { file: "rest_api.json", status: "M", label: `${apis.length} endpoints` },
                        ].map((item) => (
                          <div key={item.file} className="flex items-center justify-between p-1.5 rounded hover:bg-accent text-foreground">
                            <span className="truncate">{item.file}</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-muted-foreground">{item.label}</span>
                              <span className="text-amber-500 font-mono font-bold text-[10px]">M</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </aside>

                {/* Draggable resize handle */}
                <div
                  onMouseDown={startResize}
                  className="w-1 cursor-col-resize hover:bg-primary/50 transition-colors shrink-0 z-10"
                  title="Drag to resize sidebar"
                />
              </>
            )}

            {/* Right side: Studio navigation and canvas/editors */}
            <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">


              {/* Active Tool Area or File Editor */}
              <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
                {/* If a file tab is opened from Explorer, show file tabs bar */}
                {openStudioTabs.length > 0 && (
                  <div className="flex items-center gap-1 border-b px-2 py-0.5 bg-muted/20 shrink-0 overflow-x-auto">
                    {openStudioTabs.map((fPath) => {
                      const fName = fPath.split("/").pop() || fPath;
                      const isActive = activeStudioFile === fPath;
                      return (
                        <ContextMenu key={fPath}>
                          <ContextMenuTrigger asChild>
                            <div
                              onClick={() => setActiveStudioFile(fPath)}
                              className={`group flex items-center gap-1.5 px-2.5 py-1 rounded text-xs cursor-pointer border transition-colors select-none ${isActive
                                ? "bg-card border-border text-foreground font-medium shadow-2xs"
                                : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                                }`}
                            >
                              <FileCode2 className="h-3.5 w-3.5 text-[#f7931e]" />
                              <span className="truncate max-w-[150px]">{fName}</span>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleCloseStudioTab(fPath);
                                }}
                                className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-accent text-muted-foreground hover:text-foreground ml-0.5 cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </ContextMenuTrigger>
                          <ContextMenuContent className="w-48 text-xs">
                            <ContextMenuItem onSelect={() => setActiveStudioFile(fPath)}>
                              Select Tab
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem onSelect={() => handleFormatStudioFile(fPath)}>
                              <Wand2 className="mr-2 h-3.5 w-3.5 text-primary" />
                              Format Document
                            </ContextMenuItem>
                            <ContextMenuItem
                              onSelect={() => {
                                if (navigator?.clipboard?.writeText) {
                                  navigator.clipboard.writeText(fPath);
                                  toast.success(`Copied file path: ${fPath}`);
                                }
                              }}
                            >
                              <Copy className="mr-2 h-3.5 w-3.5" />
                              Copy File Path
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem onSelect={() => handleCloseStudioTab(fPath)}>
                              Close
                            </ContextMenuItem>
                            <ContextMenuItem
                              onSelect={() => {
                                setOpenStudioTabs([fPath]);
                                setActiveStudioFile(fPath);
                              }}
                            >
                              Close Others
                            </ContextMenuItem>
                            <ContextMenuItem
                              onSelect={() => {
                                const idx = openStudioTabs.indexOf(fPath);
                                if (idx !== -1) {
                                  const remaining = openStudioTabs.slice(0, idx + 1);
                                  setOpenStudioTabs(remaining);
                                  if (!remaining.includes(activeStudioFile || "")) {
                                    setActiveStudioFile(fPath);
                                  }
                                }
                              }}
                            >
                              Close to the Right
                            </ContextMenuItem>
                            <ContextMenuItem
                              onSelect={() => {
                                const idx = openStudioTabs.indexOf(fPath);
                                if (idx !== -1) {
                                  const remaining = openStudioTabs.slice(idx);
                                  setOpenStudioTabs(remaining);
                                  if (!remaining.includes(activeStudioFile || "")) {
                                    setActiveStudioFile(fPath);
                                  }
                                }
                              }}
                            >
                              Close to the Left
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem
                              onSelect={() => {
                                setOpenStudioTabs([]);
                                setActiveStudioFile(null);
                              }}
                            >
                              Close All
                            </ContextMenuItem>
                          </ContextMenuContent>
                        </ContextMenu>
                      );
                    })}

                    {/* Right side tab controls: raw / preview or raw / design toggle icon */}
                    <div className="ml-auto flex items-center gap-1.5 pr-2">
                      {/* For Markdown files: Toggle between Raw and Preview */}
                      {activeStudioFile && activeStudioFile.endsWith(".md") && (
                        <button
                          onClick={() => setFileViewMode((m) => (m === "raw" ? "preview" : "raw"))}
                          title={fileViewMode === "raw" ? "Switch to Preview" : "Switch to Raw Editor"}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-border/60 hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                        >
                          {fileViewMode === "raw" ? (
                            <>
                              <Eye className="h-3 w-3 text-[#f7931e]" />
                              <span>Preview</span>
                            </>
                          ) : (
                            <>
                              <Code2 className="h-3 w-3 text-[#f7931e]" />
                              <span>Raw</span>
                            </>
                          )}
                        </button>
                      )}

                      {/* For HLD, DB Schema, Sequence Diagram, REST API files: Toggle between Raw and Design */}
                      {activeStudioFile && ["high_level_design.json", "sequence_diagram.mmd", "db_schema.dbml", "rest_api.json"].includes(activeStudioFile) && (
                        <button
                          onClick={() => {
                            if (activeStudioFile === "high_level_design.json") setTab("hld");
                            else if (activeStudioFile === "sequence_diagram.mmd") setTab("sequence");
                            else if (activeStudioFile === "db_schema.dbml") setTab("schema");
                            else if (activeStudioFile === "rest_api.json") setTab("api");
                            setActiveStudioFile(null);
                          }}
                          title="Switch to Visual Design mode"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-[#f7931e]/40 bg-[#f7931e]/10 hover:bg-[#f7931e]/20 text-[#f7931e] cursor-pointer transition-colors"
                        >
                          <Boxes className="h-3 w-3 text-[#f7931e]" />
                          <span>Design Mode</span>
                        </button>
                      )}

                      {/* When viewing visual design mode: Allow switching to Raw code mode */}
                      {!activeStudioFile && (
                        <button
                          onClick={() => {
                            handleOpenStudioFile(activeDesignFile);
                          }}
                          title="Switch to Raw file editor"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-border/60 hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                        >
                          <Code2 className="h-3 w-3 text-[#f7931e]" />
                          <span>Raw Mode</span>
                        </button>
                      )}

                      {activeStudioFile && (
                        <button
                          onClick={() => handleCloseStudioTab(activeStudioFile)}
                          title="Close file viewer"
                          className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="min-h-0 flex-1 relative flex flex-col">
                  {activeStudioFile ? (
                    /* Raw text/code file editor/viewer for arbitrary files without rendering system design UI */
                    <div className="flex flex-col h-full bg-card min-h-0 overflow-hidden">
                      <div className="flex-1 min-h-0 overflow-auto">
                        {activeStudioFile.endsWith(".md") && fileViewMode === "preview" ? (
                          <div className="p-6 prose prose-sm dark:prose-invert max-w-none leading-relaxed overflow-auto h-full">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {designFiles[activeStudioFile] ?? "(Empty markdown file)"}
                            </ReactMarkdown>
                          </div>
                        ) : (
                          <textarea
                            value={designFiles[activeStudioFile] ?? ""}
                            onChange={(e) => handleSaveStudioFileContent(activeStudioFile, e.target.value)}
                            spellCheck={false}
                            className="h-full w-full resize-none bg-background p-4 font-mono text-[13px] leading-relaxed text-foreground outline-none border-none"
                            placeholder="Empty file..."
                          />
                        )}
                      </div>


                    </div>
                  ) : (
                    /* Visual Studio tabs */
                    <>
                      {tab === "hld" && (
                        <HldEditor
                          nodes={nodes}
                          edges={edges}
                          setNodes={setNodes}
                          setEdges={setEdges}
                          sel={selectedElement}
                          setSel={setSelectedElement}
                          onClearBoard={() => setShowClearBoardDialog(true)}
                          onOpenExamples={() => setShowEx(true)}
                        />
                      )}
                      {tab === "sequence" && (
                        <SplitEditor
                          value={seq}
                          onChange={setSeq}
                          hint="Mermaid sequenceDiagram — live preview"
                          preview={seq.trim() ? <MermaidView code={seq} /> : empty("a sequenceDiagram")}
                          onOpenExamples={() => setShowEx(true)}
                        />
                      )}
                      {tab === "schema" && (
                        <SplitEditor
                          value={schema}
                          onChange={setSchema}
                          hint="dbdiagram.io-style DBML: Table name { col type [pk, unique, ref: > other.id] }"
                          preview={schema.trim() ? <ErdBoard src={schema} /> : empty("tables in DBML")}
                          onOpenExamples={() => setShowEx(true)}
                        />
                      )}
                      {tab === "api" && (
                        <ApiDesigner
                          key={apis.map((a) => a.id).join() ? "has" : "none"}
                          apis={apis}
                          setApis={setApis}
                          onOpenExamples={() => setShowEx(true)}
                        />
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Collapsible Solution & AI Mentor Plan Panel (covers entire left area including activity bar & sidebar) */}
          <SystemDesignBottomPanel
            isOpen={isBottomPanelOpen}
            onToggle={() => setIsBottomPanelOpen((v) => !v)}
            activeTab={tab}
            notes={notes}
            onNotesChange={(noteTab, val) => setNotes((prev) => ({ ...prev, [noteTab]: val }))}
            planContent={sessionPlanFiles[activeSelectedPlanPath] || planContent}
            onPlanContentChange={(newC) => {
              setPlanContent(newC);
              setSessionPlanFiles((prev) => ({ ...prev, [activeSelectedPlanPath]: newC }));
            }}
            onStartPlanTask={handleStartPlanTask}
            taskStatuses={taskStatuses}
            onTogglePlanCheckbox={handleTogglePlanCheckbox}
            onRequestGeneratePlan={handleRequestGeneratePlan}
            planFiles={sessionPlanFiles}
            activePlanFile={activeSelectedPlanPath}
            defaultSubTab="plan"
            showTabsInPlanOrder={true}
            onViewSession={handleViewSession}
            onSelectPlanFile={(path) => {
              setActiveSelectedPlanPath(path);
              if (sessionPlanFiles[path]) setPlanContent(sessionPlanFiles[path]);
              if (path.includes("hld")) setTab("hld");
              else if (path.includes("sequence")) setTab("sequence");
              else if (path.includes("schema")) setTab("schema");
              else if (path.includes("api")) setTab("api");
            }}
          />
        </div>

        {/* AI Mentor side panel */}
        {isAiMentorAllowed && showAiMentor && (
          <>
            <div
              role="separator"
              onMouseDown={startMentorResize}
              className="w-[2px] cursor-col-resize bg-border/60 hover:bg-[#f7931e] transition-colors shrink-0"
              title="Drag to resize AI Mentor"
            />
            <aside
              className="flex flex-col bg-card border-l border-border/40 min-w-0 min-h-0 overflow-hidden"
              style={{ flex: `0 0 ${mentorWidth}px` }}
            >
              <div className="flex-1 overflow-hidden p-0 min-w-0 min-h-0 flex flex-col">
                <AIMentor
                  chatTitle={`${currentProjectName || taskTitle || "System Design"} - System Design`}
                  persistenceKey={`sds-${slug}-${currentProjectId || ticketId || "standalone"}`}
                  planFolder={planFolderForTab}
                  activePlanFile={activeSelectedPlanPath}
                  activeFile={activeDesignFile}
                  tasks={Array.isArray(ticketData?.tasks) ? ticketData.tasks : []}
                  contextGetter={() => {
                    const activeTabName =
                      tab === "hld"
                        ? "High Level Architecture (HLD)"
                        : tab === "sequence"
                          ? "Sequence Diagram"
                          : tab === "schema"
                            ? "Database Schema"
                            : "REST APIs";

                    return `System Design Studio — Project: ${currentProjectName || "Ecommerce Platform"}
Selected Active Section: ${activeTabName} (File: ${activeDesignFile})

[CROSS-SECTION DESIGN CONTEXT]:
The following data reflects the existing state of other sections in the system design. Use this context to inform and align your work, but ONLY generate the implementation plan / changes for the active section "${activeTabName}".

1. HLD Nodes & Edges (${nodes.length} nodes, ${edges.length} connections):
${nodes.length > 0 ? JSON.stringify({ nodes, edges }, null, 2) : "(Empty HLD)"}

2. Sequence Diagram:
\`\`\`mermaid
${seq || "(No sequence diagram yet)"}
\`\`\`

3. Database Schema (DBML):
\`\`\`dbml
${schema || "(No schema tables yet)"}
\`\`\`

4. REST APIs:
${apis && apis.length > 0 ? JSON.stringify(apis, null, 2) : "(No API endpoints yet)"}

5. Architectural Notes:
${JSON.stringify(notes, null, 2)}
`.trim();
                  }}
                  evalResult={
                    (evaluation as any)?.breakdown
                      ? Object.fromEntries(
                        (evaluation as any).breakdown.map((b: any) => [
                          b.title,
                          { passed: b.score >= b.maxScore, reason: b.feedback },
                        ])
                      )
                      : undefined
                  }
                  files={designFiles}
                  onApplyCode={handleApplyMentorCode}
                  onApplyFiles={handleApplyMentorFiles}
                  onSaveFile={handleSaveFile}
                  taskStatuses={taskStatuses as any}
                  onTaskStatusesChange={setTaskStatuses as any}
                  activeSessionId={activeSessionId}
                  pendingTaskExecution={pendingTaskExecution}
                  requestedMode={requestedMentorMode}
                  onOpenBottomPanel={() => setIsBottomPanelOpen(true)}
                  onOpenFile={(filePath) => {
                    handleOpenStudioFile(filePath);
                  }}
                  onClose={() => setShowAiMentor(false)}
                />
              </div>
            </aside>
          </>
        )}
      </div>

      {/* Status Bar like Vitarka IDE */}
      <div className="flex items-center gap-3.5 border-t bg-card px-3 py-1 text-[11px] text-muted-foreground select-none shrink-0">
        <div className="flex items-center gap-3 font-mono text-[11px] select-none text-foreground">
          <span className="font-medium text-[#f7931e] truncate max-w-[280px] inline-flex items-center gap-1.5" title={activeStudioFile || activeDesignFile}>
            <FileCode2 className="h-3.5 w-3.5 text-[#f7931e]" />
            {activeStudioFile || activeDesignFile}
          </span>
          <span className="text-muted-foreground border-l border-border/60 pl-3">
            {tabLabel(tab)}
          </span>
          <span className="text-muted-foreground border-l border-border/60 pl-3">
            {nodes.length} {nodes.length === 1 ? "component" : "components"}
          </span>
          <span className="text-muted-foreground">
            {edges.length} {edges.length === 1 ? "connection" : "connections"}
          </span>
          <span className="text-muted-foreground border-l border-border/60 pl-3">
            {apis.length} {apis.length === 1 ? "API endpoint" : "API endpoints"}
          </span>
          <span className="inline-flex items-center gap-1 text-muted-foreground border-l border-border/60 pl-3">
            <GitBranch className="h-3 w-3 text-muted-foreground" /> main
          </span>
        </div>

        {/* Right side: AI Credits positioned safely away from the floating Feedback button */}
        <div className="ml-auto flex items-center pr-28 select-none text-[11px]">
          <WalletBalanceBadge variant="minimal" className="!text-[11px] !text-[#f7931e] font-mono cursor-pointer" />
        </div>
      </div>

      {/* Clear Architecture Board Dialog */}
      <AlertDialog open={showClearBoardDialog} onOpenChange={setShowClearBoardDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Clear Architecture Canvas?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground leading-relaxed">
              This will remove all components and connections from the architecture board. Your Sequence diagrams, DBML schema, REST APIs, and Notes will not be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setNodes(() => []);
                setEdges(() => []);
                setSelectedElement(null);
                setShowClearBoardDialog(false);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Clear Board
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {showEx && <ExamplesDialog tab={tab} scenario={scenarioExample(slug)} subject={subject} onClose={() => setShowEx(false)}
        onUseTab={useTab} onLoadAll={d => { apply(d); setShowEx(false); }} />}
      <EvaluationResults
        report={evaluation}
        loading={running}
        open={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        context={evaluationContext}
        onSubmit={handleSubmit}
        submitting={submitting}
      />

      {/* Clear Workspace Dialog */}
      <AlertDialog open={showClearWorkspaceDialog} onOpenChange={setShowClearWorkspaceDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Clear Entire Workspace?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground leading-relaxed">
              This will remove all components from your HLD architecture canvas, Sequence diagrams, DBML schema, REST API endpoints, and notes. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmClearWorkspace}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Clear Everything
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* GitHub Repository & Commit Dialog */}
      <GitHubRepoModal
        open={isCommitDialogOpen}
        onOpenChange={setIsCommitDialogOpen}
        title="Save System Design to GitHub"
        subtitle="Create a new GitHub repository, link an existing one, or commit and push your architecture, sequence diagram, DBML schema, REST APIs, and plans."
        user={user}
        projectName={currentProjectName}
        projectKey={currentProjectId || "sd_studio_default"}
        repoUrl={activeRepoUrl}
        repoName={activeRepoName}
        branch={activeRepoBranch}
        defaultCommitMessage={
          !isPureStudio
            ? `Update ${tabLabel(tab)} architecture for ${ticketData?.title || "system design"}`
            : `Update ${tabLabel(tab)} architecture for ${currentProjectName}`
        }
        createEndpoint="/lab/system-designs/create-github-repo/"
        linkEndpoint="/lab/system-designs/link-github-repo/"
        extraEndpointPayload={
          !isPureStudio
            ? { lab_id: realLabId || slug, ticket_id: ticketId }
            : { project_key: currentProjectId || "sd_studio_default", title: currentProjectName }
        }
        onRepoLinked={updateActiveProjectRepoMeta}
        onCommitAndPush={handleCommitToGithub}
        extraInfo={
          <div className="rounded-lg border bg-accent/20 p-3 text-xs space-y-2">
            <div className="font-medium text-muted-foreground text-[11px] uppercase tracking-wider">
              Files generated & pushed
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
              <div className="flex items-center gap-1.5 text-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />
                <span className="truncate">high_level_design.json</span>
              </div>
              <div className="flex items-center gap-1.5 text-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-500 shrink-0" />
                <span className="truncate">sequence_diagram.mmd</span>
              </div>
              <div className="flex items-center gap-1.5 text-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
                <span className="truncate">db_schema.dbml</span>
              </div>
              <div className="flex items-center gap-1.5 text-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-purple-500 shrink-0" />
                <span className="truncate">rest_api.json</span>
              </div>
              <div className="flex items-center gap-1.5 text-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 shrink-0" />
                <span className="truncate">README.md</span>
              </div>
              {Object.keys(sessionPlanFiles).length + Object.keys(customFiles).length > 0 && (
                <div className="flex items-center gap-1.5 text-foreground">
                  <span className="h-1.5 w-1.5 rounded-full bg-cyan-500 shrink-0" />
                  <span className="truncate">
                    {Object.keys(sessionPlanFiles).length + Object.keys(customFiles).length} plan/custom file(s)
                  </span>
                </div>
              )}
            </div>
            <div className="text-[10px] text-muted-foreground border-t pt-1.5 mt-1.5">
              Archived under{" "}
              <code className="bg-muted px-1 py-0.5 rounded text-[10px]">
                designs/{ticketData?.ticket_slug || ticketId || currentProjectName || "sd-spec"}/
              </code>
            </div>
          </div>
        }
      />

      {/* Reset Progress Dialog */}
      <AlertDialog open={showResetProgressDialog} onOpenChange={setShowResetProgressDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <RotateCcw className="h-5 w-5" />
              Reset Progress
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to reset your progress? This will delete all your design components, sequence diagram, database schema, REST APIs, and restart the ticket.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleResetProgress}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Reset Progress
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* New Project / Existing Projects Modal for System Design Studio */}
      {isProjectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div className="relative w-full max-w-xl bg-background border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/20">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#f7931e]/15 text-[#f7931e] flex items-center justify-center font-bold">
                  {projectModalTab === "existing" ? (
                    <FolderKanban className="w-4 h-4" />
                  ) : projectModalTab === "git" ? (
                    <Github className="w-4 h-4 text-primary" />
                  ) : (
                    <Boxes className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h2 className="text-base font-semibold text-foreground">
                    {projectModalTab === "existing"
                      ? "Existing Projects"
                      : projectModalTab === "git"
                        ? "New Git Project"
                        : "Create New Project"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {projectModalTab === "existing"
                      ? "Select or delete your saved architecture projects"
                      : projectModalTab === "git"
                        ? "Clone and initialize architecture diagrams from GitHub"
                        : "Enter a project name to start a new architecture design"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsProjectModalOpen(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {projectModalTab === "git" ? (
              <div className="p-6 space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <span>Git Repository URL</span>
                      <span className="text-red-500 font-bold">*</span>
                    </span>
                    <span className="text-[10px] text-muted-foreground font-normal">
                      GitHub repository containing system architecture
                    </span>
                  </label>
                  <input
                    type="text"
                    value={gitStudioRepoUrl}
                    onChange={(e) => {
                      setGitStudioRepoUrl(e.target.value);
                      if (e.target.value.trim()) setProjectError("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleCreateGitStudioProject();
                      }
                    }}
                    placeholder="https://github.com/organization/my-architecture.git"
                    className={`w-full px-3 py-2 text-xs bg-muted/50 border rounded-lg focus:outline-none focus:ring-1 text-foreground placeholder:text-muted-foreground/60 transition-all font-mono ${projectError
                      ? "border-red-500 focus:ring-red-500 bg-red-500/5"
                      : "border-border focus:ring-[#f7931e] focus:border-[#f7931e]"
                      }`}
                    autoFocus
                  />
                  {projectError && (
                    <span className="text-[11px] text-red-500 font-medium">
                      {projectError}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span>Default Branch</span>
                    <span className="text-[10px] text-muted-foreground font-normal">
                      Branch name
                    </span>
                  </label>
                  <input
                    type="text"
                    value={gitStudioBranch}
                    onChange={(e) => setGitStudioBranch(e.target.value)}
                    placeholder="main"
                    className="w-full px-3 py-1.5 text-xs bg-muted/50 border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-[#f7931e] focus:border-[#f7931e] text-foreground font-mono"
                  />
                </div>

                <div className="rounded-lg bg-muted/30 border border-border/60 p-3 text-xs space-y-1 text-muted-foreground">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <Github className="w-3.5 h-3.5 text-primary" />
                    <span>Link Git System Architecture</span>
                  </div>
                  <p className="text-[11px]">
                    Creates a dedicated architecture project linked to this Git repository for version control, commits, and diagram syncing.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setIsProjectModalOpen(false)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-border bg-background hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateGitStudioProject}
                    disabled={isGitCloning}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#f7931e] hover:bg-[#e5820f] active:bg-[#d6750d] text-white flex items-center gap-1.5 shadow-sm cursor-pointer transition-all disabled:opacity-50"
                  >
                    {isGitCloning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Github className="w-3.5 h-3.5" />}
                    <span>{isGitCloning ? "Cloning..." : "Clone & Open Project"}</span>
                  </button>
                </div>
              </div>
            ) : projectModalTab === "existing" ? (
              <div className="p-6 max-h-[50vh] overflow-y-auto space-y-3">
                {savedProjects.length === 0 ? (
                  <div className="py-12 flex flex-col items-center justify-center text-center space-y-3">
                    <div className="w-12 h-12 rounded-xl bg-muted/60 text-muted-foreground flex items-center justify-center">
                      <FolderKanban className="w-6 h-6 opacity-60" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-foreground">No saved projects yet</h4>
                      <p className="text-xs text-muted-foreground max-w-sm">
                        Create your first system design project to switch between architectures seamlessly.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setProjectModalTab("new")}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#f7931e] hover:bg-[#e5820f] text-white flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create Project</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {savedProjects.map((p) => {
                      const isCurrent = currentProjectId === p.id;
                      return (
                        <div
                          key={p.id}
                          onClick={() => handleOpenStudioProject(p)}
                          className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all flex flex-col justify-between group ${isCurrent
                            ? "border-[#f7931e] bg-[#f7931e]/10 shadow-xs ring-1 ring-[#f7931e]/40"
                            : "border-border/70 bg-card/60 hover:bg-muted/40 hover:border-border"
                            }`}
                        >
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-xs font-semibold text-foreground truncate max-w-[170px]">
                                {p.name}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => handleDeleteStudioProject(p.id, e)}
                                className="w-5 h-5 rounded flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors opacity-0 group-hover:opacity-100 cursor-pointer"
                                title="Delete project"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {p.design?.nodes?.length || 0} nodes · {p.design?.apis?.length || 0} APIs
                            </p>
                            <p className="text-[10px] text-muted-foreground/70 font-mono mt-0.5">
                              {new Date(p.createdAt).toLocaleDateString()}
                            </p>
                          </div>

                          <div className="pt-2.5 border-t border-border/40 mt-2.5 flex items-center justify-between text-[11px]">
                            <span className="text-muted-foreground font-mono text-[10px]">
                              {isCurrent ? "Active Project" : "Click to load"}
                            </span>
                            <span className={`font-semibold text-xs flex items-center gap-1 ${isCurrent ? "text-emerald-500" : "text-[#f7931e]"
                              }`}>
                              {isCurrent ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  <span>Active</span>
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
              <div className="p-6 space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <span>Project Name</span>
                      <span className="text-red-500 font-bold">*</span>
                    </span>
                    <span className="text-[10px] text-muted-foreground font-normal">
                      Name of the system design architecture
                    </span>
                  </label>
                  <input
                    type="text"
                    value={newProjectName}
                    onChange={(e) => {
                      setNewProjectName(e.target.value);
                      if (e.target.value.trim()) setProjectError("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleCreateNewStudioProject();
                      }
                    }}
                    placeholder="e.g. ecommerce_order_platform, ride_sharing_system..."
                    className={`w-full px-3 py-2 text-xs bg-muted/50 border rounded-lg focus:outline-none focus:ring-1 text-foreground placeholder:text-muted-foreground/60 transition-all ${projectError
                      ? "border-red-500 focus:ring-red-500 bg-red-500/5"
                      : "border-border focus:ring-[#f7931e] focus:border-[#f7931e]"
                      }`}
                    autoFocus
                  />
                  {projectError && (
                    <span className="text-[11px] text-red-500 font-medium">
                      {projectError}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setIsProjectModalOpen(false)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-border bg-background hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateNewStudioProject}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#f7931e] hover:bg-[#e5820f] active:bg-[#d6750d] text-white flex items-center gap-1.5 shadow-sm cursor-pointer transition-all"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Create Project</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

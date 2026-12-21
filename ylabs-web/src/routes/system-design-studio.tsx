import { getSystemDesignLab, getSystemDesignCriteria, SYSTEM_DESIGN_SPRINTS } from "@/lib/systemDesign";
import { labs, tickets, type Status } from "@/lib/dummy";
import { invalidateStudentStats } from "@/lib/studentStats";
import { Button } from "@/components/ui/button";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import restApiAuthUtil, { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import { toast } from "sonner";
import {
  ArrowRight,
  Boxes,
  BookOpen,
  ChevronDown,
  Clock,
  Code2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FilePlus,
  FileText,
  FolderKanban,
  FolderPlus,
  GitBranch,
  GitCompare,
  Github,
  Globe,
  Key,
  Lightbulb,
  Loader2,
  Lock,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Wand2,
  X,
  AlertTriangle,
  Check,
} from "lucide-react";
import { SystemDesignFileTree } from "@/components/sysdesign/SystemDesignFileTree";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/hooks/use-theme";
import { GitHubRepoModal, type GitHubRepoMeta } from "@/components/common/GitHubRepoModal";
import { DiffViewer } from "@/components/recruiter/wizard/DiffViewer";
import { BYOKModal } from "@/components/common/ai-buddy/BYOKModal";
import { userKeysService, type UserAIKeyItem, BYOK_KEYS_UPDATED_EVENT } from "@/services/userKeysService";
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
import { MarkdownPreview } from "@/components/sysdesign/MarkdownNotes";
import { DiagramBoard, HldPalette, type SDNode, type SDEdge, type Sel } from "@/components/sysdesign/DesignCanvas";
import { ExamplesButton } from "@/components/sysdesign/ExamplesButton";
import { useCreditWallet } from "@/context/CreditWalletContext";
import { WalletBalanceBadge } from "@/components/credits/WalletBalanceBadge";
import { type PlanTask } from "@/components/common/ai-buddy/AIMentor";
import { AdminShell } from "@/components/admin/AdminShell";
import NewSystemDesignStudio, {
  type AISession,
  type ChatMessage,
  type DesignView,
  type MentorHistoryItem,
  type MentorMode,
  type Plan,
  type PlanStep,
} from "@/features/system-design-studio/SystemDesignStudio";
import {
  buildSystemDesignContext,
  createRealStudioApi,
  loadPlanFromFiles,
  runAIRequest,
  type BackendAgent,
  type BoardSnapshot,
  type ChatHistorySession,
  type ChatTranscriptMessage,
} from "@/features/system-design-studio/studioApi";

export const Route = createFileRoute("/system-design-studio")({
  head: () => ({ meta: [{ title: "System Design Studio · Yuvro Labs" }] }),
  component: Studio,
});

type Tab = "hld" | "sequence" | "schema" | "api";
type Notes = Partial<Record<Tab, string>>;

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
let mermaidLoader: Promise<typeof import("mermaid").default> | null = null;
let mermaidLastTheme: string | null = null;
async function getMermaid(dark: boolean) {
  if (!mermaidLoader) mermaidLoader = import("mermaid").then((m) => m.default);
  const mm = await mermaidLoader;
  const targetTheme = dark ? "dark" : "default";
  if (mermaidLastTheme !== targetTheme) {
    mm.initialize({ startOnLoad: false, theme: targetTheme, securityLevel: "strict" });
    mermaidLastTheme = targetTheme;
  }
  return mm;
}
let rid = 0;
function MermaidView({ code }: { code: string }) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [svg, setSvg] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const mm = await getMermaid(isDark);
        await mm.parse(code);
        const { svg } = await mm.render(`mmd-${++rid}`, code);
        if (alive) { setSvg(svg); setErr(""); }
      } catch (e) { if (alive) setErr(e instanceof Error ? e.message.split("\n").slice(0, 3).join("\n") : String(e)); }
    }, 350);
    return () => { alive = false; clearTimeout(t); };
  }, [code, isDark]);
  return (
    <div className="relative h-full overflow-auto p-6 bg-slate-50">
      {err && <pre className="mb-3 whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/10 p-2 text-[11px] text-destructive">{err}</pre>}
      <div className="flex justify-center [&_svg]:max-w-full [&_svg]:h-auto" dangerouslySetInnerHTML={{ __html: svg }} />
    </div>
  );
}

function SplitEditor({ value, onChange, preview, hint, onOpenExamples, triggerKey }: {
  value: string;
  onChange: (v: string) => void;
  preview: React.ReactNode;
  hint: string;
  onOpenExamples?: () => void;
  triggerKey?: string;
}) {
  const [splitPct, setSplitPct] = useState(40);
  const containerRef = useRef<HTMLDivElement>(null);

  const onDragSplit = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    const onMove = (ev: PointerEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.max(25, Math.min(75, Math.round(pct))));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col md:flex-row">
      <div style={{ width: `${splitPct}%` }} className="flex min-h-0 min-w-[240px] flex-col border-b md:border-b-0 md:border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-3 py-1.5 text-[11px] text-slate-500 bg-slate-50/70 flex items-center justify-between gap-1">
          <span className="truncate">{hint}</span>
          {onOpenExamples && <ExamplesButton onClick={onOpenExamples} triggerKey={triggerKey} />}
        </div>
        <textarea value={value} onChange={e => onChange(e.target.value)} spellCheck={false}
          className="min-h-[300px] flex-1 resize-none bg-white p-3 font-mono text-[12.5px] leading-relaxed text-slate-800 outline-none" />
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={onDragSplit}
        className="hidden md:block w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#3B6FD4]/50"
        title="Drag to resize editor"
      />
      <div className="min-h-0 flex-1 bg-white">{preview}</div>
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
    <div className="studio-theme fixed inset-0 z-[60] flex flex-col bg-slate-900/20" onClick={onClose}>
      <div className="flex h-full w-full flex-col overflow-hidden bg-white border border-slate-200" onClick={ev => ev.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3 bg-slate-50/70">
          <BookOpen className="h-4 w-4 text-slate-500" />
          <div className="text-sm font-semibold text-slate-900">Example · {label}</div>
          <div className="ml-2 inline-flex rounded-md border border-slate-200 p-0.5 text-xs bg-white">
            <button onClick={() => setSrc("scenario")} className={`rounded px-2.5 py-1 transition-colors ${src === "scenario" ? "bg-[#3B6FD4] text-white font-medium" : "text-slate-600 hover:text-slate-900"}`}>{subject}</button>
            <button onClick={() => setSrc("users")} className={`rounded px-2.5 py-1 transition-colors ${src === "users" ? "bg-[#3B6FD4] text-white font-medium" : "text-slate-600 hover:text-slate-900"}`}>users & user_tasks</button>
          </div>
          <button onClick={onClose} className="ml-auto rounded p-1 hover:bg-[#EEF3FC] text-slate-500 hover:text-[#3B6FD4] transition-colors" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(360px,35%)_1fr]">
          <div className="flex min-h-0 flex-col border-r border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-3 py-1.5 text-[11px] text-slate-500 bg-slate-50/70 font-medium">{tab === "hld" ? "Components & connections" : "Code"}</div>
            <pre className="min-h-0 flex-1 overflow-auto bg-white p-3 font-mono text-[12px] leading-relaxed text-slate-800">{code}</pre>
          </div>
          <div className="min-h-0 bg-white flex flex-col">
            {tab === "hld" ? <DiagramBoard key={src} nodes={d.nodes} edges={d.edges} readOnly />
              : tab === "schema" ? <ErdBoard key={src} src={d.schema} />
                : tab === "api" ? <ApiDocs apis={d.apis} />
                  : <MermaidView code={d.seq} />}
          </div>
          {d.notes[tab] && <div className="max-h-40 overflow-auto border-t border-slate-200 bg-white p-3 md:col-span-2"><div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Solution notes</div><MarkdownPreview src={d.notes[tab]!} /></div>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-4 py-3 bg-slate-50/50">
          <Button size="sm" onClick={() => onUseTab(d)} className="bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white transition-colors">
            Load in Editor
          </Button>
        </div>
      </div>
    </div>
  );
}



function Studio() {
  const { user, isLoading: authLoading } = useAuth();
  const { wallet, refreshWallet } = useCreditWallet();
  const [solutionNotesMode, setSolutionNotesMode] = useState<"write" | "preview">("write");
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

  const { user, isLoading: authLoading } = useAuth();
  const { wallet, refreshWallet } = useCreditWallet();
  const [solutionNotesMode, setSolutionNotesMode] = useState<"write" | "preview">("write");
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

  const subject = design?.subject ?? "System Design";
  const taskTitle = taskOverride?.title ?? ticketData?.title ?? task?.title ?? `Design ${subject}`;
  const sanitizeTicketPlan = (parsed: Plan | null, preferredName?: string): Plan | null => {
    if (!parsed || isPureStudio) return parsed;
    if (parsed.name !== "cvt" && !parsed.versions.some((v) => v.markdownOverride?.startsWith("# cvt"))) {
      return parsed;
    }
    const candidate = preferredName || (taskTitle !== "Design System Design" ? taskTitle : "Implementation Plan");
    return {
      ...parsed,
      name: parsed.name === "cvt" ? candidate : parsed.name,
      versions: parsed.versions.map((v) => ({
        ...v,
        markdownOverride: v.markdownOverride?.replace(/^#\s+cvt\b/m, `# ${candidate}`),
      })),
    };
  };
  const taskDescription = taskOverride?.description ?? ticketData?.description ?? task?.description;
  const labDisplayName = lab?.name ?? realLabTitle ?? "System Design Lab";
  const [tab, setTab] = useState<Tab>("hld");
  const [nodes, setNodes] = useState<SDNode[]>(EMPTY.nodes);
  const [edges, setEdges] = useState<SDEdge[]>(EMPTY.edges);
  const [seq, setSeq] = useState<string>("");
  const [schema, setSchema] = useState<string>("");
  const [apis, setApis] = useState<ApiEndpoint[]>([]);
  const [notes, setNotes] = useState<Notes>({});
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

  const [elapsed, setElapsed] = useState<number>(0);
  const elapsedRef = useRef<number>(0);
  elapsedRef.current = elapsed;
  const lastSyncedElapsedRef = useRef<number>(0);

  const syncTimerToBackend = useCallback(
    (secondsVal: number, keepalive = false, force = false) => {
      if (!ticketId || isPureStudio || isLandingPage) return;
      const clamped = Math.max(0, Math.floor(secondsVal));
      if (!force && clamped === lastSyncedElapsedRef.current) return;
      lastSyncedElapsedRef.current = clamped;
      void restApiAuthUtil
        .post(
          `/lab/tickets/${ticketId}/system-design/`,
          {
            action: "sync_timer",
            elapsed_seconds: clamped,
          },
          keepalive ? { keepalive: true } : undefined
        )
        .catch(() => { });
    },
    [ticketId, isPureStudio, isLandingPage]
  );

  useEffect(() => {
    if (!ticketId || isPureStudio || isLandingPage || !hasInitialized) return;
    const tickInterval = setInterval(() => {
      setElapsed((prev) => {
        const next = prev + 1;
        elapsedRef.current = next;
        return next;
      });
    }, 1000);
    const syncInterval = setInterval(() => {
      syncTimerToBackend(elapsedRef.current);
    }, 5000);
    const flushTimer = () => {
      syncTimerToBackend(elapsedRef.current, true);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushTimer();
      }
    };
    window.addEventListener("pagehide", flushTimer);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      clearInterval(tickInterval);
      clearInterval(syncInterval);
      window.removeEventListener("pagehide", flushTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      syncTimerToBackend(elapsedRef.current, true);
    };
  }, [ticketId, isPureStudio, isLandingPage, hasInitialized, syncTimerToBackend]);

  const timeStr = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  // Sidebar state (Problem, Explorer, Search, Git)
  type SidebarActivity = "problem" | "explorer" | "search" | "git" | null;
  const [activeSidebarView, setActiveSidebarView] = useState<SidebarActivity>(
    isLandingPage ? null : isPureStudio ? "explorer" : "problem"
  );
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
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [projectModalTab, setProjectModalTab] = useState<"new" | "existing" | "git">("new");
  const [newProjectName, setNewProjectName] = useState("");
  const [newRepoIsPrivate, setNewRepoIsPrivate] = useState(true);
  const [isCreatingRepoProject, setIsCreatingRepoProject] = useState(false);
  const [gitStudioRepoUrl, setGitStudioRepoUrl] = useState("");
  const [gitStudioBranch, setGitStudioBranch] = useState("main");
  const [projectError, setProjectError] = useState("");
  const [isGitCloning, setIsGitCloning] = useState(false);
  const isGithubConnected = Boolean(user && (user.github_username || (user as any).github_connected));
  const [connectedGithubRepos, setConnectedGithubRepos] = useState<Array<{
    id: number;
    name: string;
    full_name: string;
    url: string;
    clone_url?: string;
    default_branch: string;
    private: boolean;
    owner?: string;
  }>>([]);
  const [isLoadingGithubRepos, setIsLoadingGithubRepos] = useState(false);
  const [githubReposError, setGithubReposError] = useState("");
  const [gitRepoInputMode, setGitRepoInputMode] = useState<"select" | "url">("select");
  const fetchConnectedGithubRepos = useCallback(async () => {
    if (!user || !isGithubConnected) return;
    setIsLoadingGithubRepos(true);
    setGithubReposError("");
    try {
      const res: any = await restApiAuthUtil.get("/lab/system-designs/github-repos/");
      const repos = Array.isArray(res?.repos) ? res.repos : [];
      setConnectedGithubRepos(repos);
      if (repos.length > 0) {
        setGitStudioRepoUrl((prev) => {
          if (prev && repos.some((r: any) => r.url === prev || r.full_name === prev)) return prev;
          return repos[0].url;
        });
        setGitStudioBranch((prev) => prev || repos[0].default_branch || "main");
      } else {
        setGitStudioRepoUrl("");
      }
    } catch (e: any) {
      setGithubReposError(e?.response?.data?.error || e?.message || "Failed to load GitHub repositories.");
      setConnectedGithubRepos([]);
    } finally {
      setIsLoadingGithubRepos(false);
    }
  }, [user, isGithubConnected]);
  useEffect(() => {
    if (isProjectModalOpen && projectModalTab === "git" && user && isGithubConnected) {
      void fetchConnectedGithubRepos();
    }
  }, [isProjectModalOpen, projectModalTab, user, isGithubConnected, fetchConnectedGithubRepos]);
  const [baselineFiles, setBaselineFiles] = useState<Record<string, string>>({});
  const [activeDiffFile, setActiveDiffFile] = useState<string | null>(null);

  const buildFilesSnapshotFromDesign = useCallback((d: any): Record<string, string> => {
    return {
      "high_level_design.json": JSON.stringify(
        {
          nodes: Array.isArray(d?.nodes) ? d.nodes : [],
          edges: Array.isArray(d?.edges) ? d.edges : [],
        },
        null,
        2
      ),
      "sequence_diagram.mmd": typeof d?.seq === "string" ? d.seq : "",
      "db_schema.dbml": typeof d?.schema === "string" ? d.schema : "",
      "rest_api.json": JSON.stringify(Array.isArray(d?.apis) ? d.apis : [], null, 2),
      ...(d?.plans && typeof d.plans === "object" ? d.plans : {}),
      ...(d?.customFiles && typeof d.customFiles === "object" ? d.customFiles : {}),
    };
  }, []);

  const handleConnectGithubForProject = async () => {
    try {
      if (typeof window !== "undefined") {
        sessionStorage.setItem("github_oauth_redirect", window.location.pathname + window.location.search);
      }
      const data = await yhubApiAuthUtil.get<{ authorization_url: string }>("/auth/github/connect/");
      if (data?.authorization_url) {
        window.location.href = data.authorization_url;
      }
    } catch (e: any) {
      toast.error(e?.message || "Failed to initiate GitHub connection");
    }
  };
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
  const [savedProjects, setSavedProjects] = useState<StudioProjectItem[]>([]);
  const savedProjectsRef = useRef<StudioProjectItem[]>([]);
  savedProjectsRef.current = savedProjects;
  const [standaloneRepoMeta, setStandaloneRepoMeta] = useState<GitHubRepoMeta>({
    githubRepoName: "",
    githubRepoUrl: "",
    githubBranch: "main",
  });
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(() => {
    if (typeof window !== "undefined" && isStandaloneStudio && !isLandingPage) {
      return new URLSearchParams(window.location.search).get("project") || null;
    }
    return null;
  });
  const standaloneProjectsLoadedRef = useRef<boolean>(false);

  const selectProjectId = useCallback(
    (projId: string | null) => {
      setCurrentProjectId(projId);
      if (typeof window !== "undefined" && isStandaloneStudio && !isLandingPage) {
        const url = new URL(window.location.href);
        if (projId) {
          url.searchParams.set("project", projId);
        } else {
          url.searchParams.delete("project");
        }
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
      }
    },
    [isStandaloneStudio, isLandingPage]
  );

  const needsProjectSelection = isStandaloneStudio && !isLandingPage && Boolean(user) && !currentProjectId;

  const activeSavedProject = useMemo(
    () => (isPureStudio && currentProjectId ? savedProjects.find((p) => p.id === currentProjectId) || null : null),
    [isPureStudio, savedProjects, currentProjectId]
  );

  const activeRepoUrl = !isPureStudio
    ? userEnrollment?.github_repo_url || ""
    : currentProjectId
      ? activeSavedProject?.githubRepoUrl || activeSavedProject?.gitUrl || ""
      : standaloneRepoMeta.githubRepoUrl || "";
  const activeRepoName = !isPureStudio
    ? userEnrollment?.github_repo_name || ""
    : currentProjectId
      ? activeSavedProject?.githubRepoName || ""
      : standaloneRepoMeta.githubRepoName || "";
  const activeRepoBranch = !isPureStudio
    ? userEnrollment?.github_branch || "main"
    : currentProjectId
      ? activeSavedProject?.githubBranch || activeSavedProject?.branch || "main"
      : standaloneRepoMeta.githubBranch || "main";

  const currentProjectName = useMemo(() => {
    if (isStandaloneStudio && !isLandingPage) {
      if (!user) return "System Design";
      if (activeSavedProject?.name) return activeSavedProject.name;
      if (currentProjectId) return "Loading project...";
      return "No project selected";
    }
    if (activeSavedProject?.name) return activeSavedProject.name;
    if (taskTitle && taskTitle !== "Design System Design") return taskTitle;
    return "project";
  }, [isStandaloneStudio, isLandingPage, user, activeSavedProject, currentProjectId, taskTitle]);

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
      // Ignore backend sync errors when unauthenticated/offline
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
      const existing = savedProjectsRef.current.find((p) => p.id === currentProjectId);
      const updatedProj: StudioProjectItem = existing
        ? {
            ...existing,
            githubRepoName: meta.githubRepoName,
            githubRepoUrl: meta.githubRepoUrl,
            githubBranch: meta.githubBranch || "main",
            gitUrl: meta.githubRepoUrl,
            branch: meta.githubBranch || "main",
            updatedAt: new Date().toISOString(),
          }
        : {
            id: currentProjectId,
            name: currentProjectName,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            design: { ...designRef.current, plans: sessionPlanFiles, customFiles },
            notes: designRef.current.notes || {},
            githubRepoName: meta.githubRepoName,
            githubRepoUrl: meta.githubRepoUrl,
            githubBranch: meta.githubBranch || "main",
            gitUrl: meta.githubRepoUrl,
            branch: meta.githubBranch || "main",
          };
      setSavedProjects((prev) =>
        prev.some((p) => p.id === currentProjectId)
          ? prev.map((p) => (p.id === currentProjectId ? updatedProj : p))
          : [updatedProj, ...prev]
      );
      void syncSystemDesignProjectToDb(updatedProj);
      return;
    }

    setStandaloneRepoMeta(meta);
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
    if (
      !authLoading &&
      !user &&
      isStandaloneStudio &&
      !isLandingPage &&
      currentProjectId &&
      !savedProjectsRef.current.some((p) => p.id === currentProjectId)
    ) {
      selectProjectId(null);
    }
  }, [authLoading, user, isStandaloneStudio, isLandingPage, currentProjectId, selectProjectId]);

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

        const sortedRemote = [...remoteProjects].sort(
          (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
        );
        setSavedProjects(sortedRemote);

        const applyRemoteDesignToCanvas = (d: any) => {
          setNodes(d?.nodes || []);
          setEdges(d?.edges || []);
          setSeq(d?.seq || "");
          setSchema(d?.schema || "");
          setApis(d?.apis || []);
          setNotes(d?.notes && typeof d.notes === "object" ? d.notes : {});
          if (d?.plans && typeof d.plans === "object") {
            const migratedPlans: Record<string, string> = {};
            for (const [k, v] of Object.entries(d.plans as Record<string, string>)) {
              const newKey = k.replace(/^\.yuvro-developer\/plan\/hld\b/, ".yuvro-developer/plan/high-level-design");
              migratedPlans[newKey] = v;
            }
            setSessionPlanFiles(migratedPlans);
            const remotePlan = sanitizeTicketPlan(loadPlanFromFiles(migratedPlans));
            setLoadedPlan(remotePlan);
            planRef.current = remotePlan;
          } else {
            setSessionPlanFiles({});
            setLoadedPlan(null);
            planRef.current = null;
          }
          setCustomFiles(d?.customFiles && typeof d.customFiles === "object" ? d.customFiles : {});
          setBaselineFiles(buildFilesSnapshotFromDesign(d));
          setActiveDiffFile(null);
        };

        // Hydrate ONLY the explicitly selected project (?project=<id>) strictly scoped to this user (IDOR safe)
        const requestedProjectId =
          (typeof window !== "undefined" && isStandaloneStudio && !isLandingPage
            ? new URLSearchParams(window.location.search).get("project")
            : null) || currentProjectId;

        if (requestedProjectId) {
          return restApiAuthUtil
            .get<any>(`/lab/system-designs/by-key/`, {
              params: { project_key: requestedProjectId },
            })
            .then((ownedRow) => {
              if (!active) return;
              const activeRemote = remoteProjects.find((p) => p.id === (ownedRow?.project_key || requestedProjectId));
              if (activeRemote && ownedRow?.project_key) {
                selectProjectId(activeRemote.id);
                applyRemoteDesignToCanvas(activeRemote.design);
              } else {
                selectProjectId(null);
                apply(EMPTY);
                setSessionPlanFiles({});
                setCustomFiles({});
                setLoadedPlan(null);
                planRef.current = null;
                toast.error("Project not found or you do not have access to it.");
              }
            })
            .catch(() => {
              if (!active) return;
              if (isStandaloneStudio && !isLandingPage) {
                selectProjectId(null);
                apply(EMPTY);
                setSessionPlanFiles({});
                setCustomFiles({});
                setLoadedPlan(null);
                planRef.current = null;
                toast.error("Project not found or you do not have access to it.");
              }
            });
        }
      })
      .catch(() => { })
      .finally(() => {
        if (active) standaloneProjectsLoadedRef.current = true;
      });
    return () => {
      active = false;
    };
  }, [user, isPureStudio, isLandingPage]);

  const handleCreateNewStudioProject = async () => {
    const trimmed = newProjectName.trim();
    if (!trimmed) {
      setProjectError("Project / repository name is required.");
      return;
    }
    if (user && !isGithubConnected) {
      setProjectError("Please connect your GitHub account first.");
      return;
    }
    setProjectError("");
    setIsCreatingRepoProject(true);
    const projId = `sd_proj_${Date.now()}`;
    const initialPlans: Record<string, string> = {
      ".yuvro-developer/plan/high-level-design/1_plan_initial.md": "",
      ".yuvro-developer/plan/sequence-diagram/1_plan_initial.md": "",
      ".yuvro-developer/plan/db-schema/1_plan_initial.md": "",
      ".yuvro-developer/plan/rest-api/1_plan_initial.md": "",
    };
    const emptyDesign: Design = {
      nodes: [],
      edges: [],
      seq: "",
      schema: "",
      apis: [],
      notes: {},
      plans: initialPlans,
      customFiles: {},
    };

    try {
      let createdMeta: GitHubRepoMeta = {
        githubRepoName: "",
        githubRepoUrl: "",
        githubBranch: "main",
      };
      if (user) {
        const res: any = await restApiAuthUtil.post("/lab/system-designs/create-github-repo/", {
          repo_name: trimmed,
          private: newRepoIsPrivate,
          project_key: projId,
          title: trimmed,
          design: emptyDesign,
        });
        createdMeta = {
          githubRepoName: res?.github_repo_name || trimmed,
          githubRepoUrl: res?.github_repo_url || "",
          githubBranch: res?.default_branch || "main",
        };
      }

      const newProj: StudioProjectItem = {
        id: projId,
        name: trimmed,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        design: emptyDesign,
        notes: {},
        ...createdMeta,
      };

      standaloneProjectsLoadedRef.current = true;
      setSavedProjects((prev) => [newProj, ...prev]);

      selectProjectId(projId);
      setActiveStudioFile(null);
      setActiveDiffFile(null);
      setOpenStudioTabs([]);
      setNodes([]);
      setEdges([]);
      setSeq("");
      setSchema("");
      setApis([]);
      setNotes({});
      setPlanContent("");
      setSessionPlanFiles(initialPlans);
      setLoadedPlan(null);
      planRef.current = null;
      setCustomFiles({});
      setBaselineFiles(buildFilesSnapshotFromDesign(emptyDesign));
      setIsProjectModalOpen(false);
      setNewProjectName("");
      void syncSystemDesignProjectToDb(newProj);
      toast.success(
        createdMeta.githubRepoName
          ? `Created GitHub repo "${createdMeta.githubRepoName}" and opened project`
          : `Created project "${trimmed}"`
      );
    } catch (e: any) {
      setProjectError(e?.response?.data?.error || e?.message || "Failed to create GitHub repository.");
    } finally {
      setIsCreatingRepoProject(false);
    }
  };

  const handleCreateGitStudioProject = async () => {
    const trimmedUrl = gitStudioRepoUrl.trim();
    if (!trimmedUrl) {
      setProjectError(
        gitRepoInputMode === "url"
          ? "Git repository URL is required."
          : "Please select a repository from your connected GitHub account."
      );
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

      standaloneProjectsLoadedRef.current = true;
      setSavedProjects((prev) => [newProj, ...prev]);

      selectProjectId(projId);
      setActiveStudioFile(null);
      setOpenStudioTabs([]);
      setNodes(importedDesign.nodes || []);
      setEdges(importedDesign.edges || []);
      setSeq(importedDesign.seq || "");
      setSchema(importedDesign.schema || "");
      setApis(importedDesign.apis || []);
      setNotes(importedDesign.notes || {});
      setPlanContent("");
      setSessionPlanFiles(importedDesign.plans || initialPlans);
      setCustomFiles(importedDesign.customFiles || {});
      setBaselineFiles(buildFilesSnapshotFromDesign(importedDesign));
      setActiveDiffFile(null);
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
    standaloneProjectsLoadedRef.current = true;
    selectProjectId(proj.id);
    setActiveStudioFile(null);
    setOpenStudioTabs([]);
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
        const remotePlan = sanitizeTicketPlan(loadPlanFromFiles(migratedPlans));
        setLoadedPlan(remotePlan);
        planRef.current = remotePlan;
      } else {
        setSessionPlanFiles(initialPlans);
        setLoadedPlan(null);
        planRef.current = null;
      }
      setCustomFiles(proj.design.customFiles || {});
    }
    if (proj.notes) setNotes(proj.notes);
    setBaselineFiles(buildFilesSnapshotFromDesign(proj.design || {}));
    setActiveDiffFile(null);
    setIsProjectModalOpen(false);
    toast.success(`Loaded project "${proj.name}"`);
  };

  const handleDeleteStudioProject = (projId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSavedProjects((prev) => prev.filter((p) => p.id !== projId));
    if (currentProjectId === projId) {
      selectProjectId(null);
      apply(EMPTY);
      setSessionPlanFiles({});
      setCustomFiles({});
      setLoadedPlan(null);
      planRef.current = null;
      setOpenStudioTabs([]);
      setActiveStudioFile(null);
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
  const [customFiles, setCustomFiles] = useState<Record<string, string>>({});
  const [sessionPlanFiles, setSessionPlanFiles] = useState<Record<string, string>>({});
  const [loadedPlan, setLoadedPlan] = useState<Plan | null>(null);
  const planRef = useRef<Plan | null>(loadedPlan);

  // State for file viewer/editor in System Design Studio
  const [activeStudioFile, setActiveStudioFile] = useState<string | null>(null);
  const [activeSelectedPlanPath, setActiveSelectedPlanPath] = useState<string>(".yuvro-developer/plan/high-level-design/1_plan_initial.md");
  const [fileViewMode, setFileViewMode] = useState<"raw" | "preview">("preview");
  const [designFileMode, setDesignFileMode] = useState<Record<string, "design" | "raw">>({});
  const [openStudioTabs, setOpenStudioTabs] = useState<string[]>([]);
  const [inlineTreeAction, setInlineTreeAction] = useState<any>(null);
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

  const changedFiles = useMemo<Array<{ path: string; status: "A" | "M" | "D" }>>(() => {
    const keys = new Set([...Object.keys(baselineFiles), ...Object.keys(designFiles)]);
    const list: Array<{ path: string; status: "A" | "M" | "D" }> = [];
    for (const k of Array.from(keys).sort()) {
      const hasBase = Object.prototype.hasOwnProperty.call(baselineFiles, k);
      const hasCurr = Object.prototype.hasOwnProperty.call(designFiles, k);
      if (!hasBase && hasCurr) {
        if ((designFiles[k] || "").trim().length > 0) list.push({ path: k, status: "A" });
      } else if (hasBase && !hasCurr) {
        if ((baselineFiles[k] || "").trim().length > 0) list.push({ path: k, status: "D" });
      } else if (baselineFiles[k] !== designFiles[k]) {
        list.push({ path: k, status: "M" });
      }
    }
    return list;
  }, [baselineFiles, designFiles]);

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

  const handleApplyMentorCode = (code: string, targetFile?: string): boolean => {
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

          designRef.current = { ...designRef.current, nodes: normalizedNodes, edges: normalizedEdges };
          setNodes(normalizedNodes);
          setEdges(normalizedEdges);
          setTab("hld");
          toast.success(`Applied HLD Architecture (${normalizedNodes.length} nodes, ${normalizedEdges.length} connections)`);
          return true;
        } else {
          toast.warning("No nodes or edges found in HLD response");
          return false;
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
        designRef.current = { ...designRef.current, seq: seqText };
        setSeq(seqText);
        setTab("sequence");
        toast.success("Applied Sequence Diagram changes");
        return Boolean(seqText);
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
        designRef.current = { ...designRef.current, schema: dbmlText };
        setSchema(dbmlText);
        setTab("schema");
        toast.success("Applied DBML Schema changes");
        return Boolean(dbmlText);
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

          designRef.current = { ...designRef.current, apis: normalizedApis };
          setApis(normalizedApis);
          setTab("api");
          toast.success(`Applied REST API changes (${normalizedApis.length} endpoints)`);
          return true;
        } else {
          toast.warning("No REST API endpoints found in response");
          return false;
        }
      } else if (file.includes("plan") || file.endsWith(".md")) {
        setPlanContent(cleanCode);
        setSessionPlanFiles((prev) => ({ ...prev, [file]: cleanCode }));
        toast.success("Updated System Design Plan");
        return false;
      } else {
        // Save to custom files
        setCustomFiles((prev) => ({ ...prev, [file]: cleanCode }));
        toast.info("Saved file " + file);
        return false;
      }
    } catch (e: any) {
      console.error("Failed to parse and apply changes:", e, "Code was:", cleanCode);
      toast.error("Failed to parse and apply changes: " + e.message);
      return false;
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
          elapsed_seconds: elapsedRef.current,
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
          elapsed_seconds: elapsedRef.current,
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
        setBaselineFiles(buildFilesSnapshotFromDesign(designPayload));
        setActiveDiffFile(null);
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
            setSessionPlanFiles(migratedPlans);
            const remotePlan = sanitizeTicketPlan(loadPlanFromFiles(migratedPlans), res.title || undefined);
            if (remotePlan && !planRef.current) setLoadedPlan(remotePlan);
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
        const remoteElapsed = Number(res.elapsed_seconds ?? res.user_design?.elapsed_seconds ?? 0);
        if (Number.isFinite(remoteElapsed) && remoteElapsed >= 0) {
          const initialSec = Math.floor(remoteElapsed);
          setElapsed(initialSec);
          elapsedRef.current = initialSec;
          lastSyncedElapsedRef.current = initialSec;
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

  // Debounced auto-save to backend
  useEffect(() => {
    if (!hasInitialized) return;
    if (isStandaloneStudio && !isLandingPage && !currentProjectId) return;
    if (isStandaloneStudio && !isLandingPage && user && !standaloneProjectsLoadedRef.current) return;
    const t = setTimeout(() => {
      const designPayload = { nodes, edges, seq, schema, apis, notes, plans: sessionPlanFiles, customFiles };

      // Also persist to current saved project if one is selected
      if (currentProjectId) {
        const existing = savedProjectsRef.current.find((p) => p.id === currentProjectId);
        const updatedProj: StudioProjectItem | null = existing
          ? { ...existing, updatedAt: new Date().toISOString(), design: designPayload, notes }
          : null;
        if (updatedProj) {
          setSavedProjects((prev) => prev.map((p) => (p.id === currentProjectId ? updatedProj : p)));
          if (isPureStudio && user && !isLandingPage) {
            void syncSystemDesignProjectToDb(updatedProj);
          }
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
        const syncedElapsed = elapsedRef.current;
        lastSyncedElapsedRef.current = syncedElapsed;
        restApiAuthUtil
          .post(`/lab/tickets/${ticketId}/system-design/`, {
            ...designPayload,
            elapsed_seconds: syncedElapsed,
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
  }, [nodes, edges, seq, schema, apis, notes, sessionPlanFiles, customFiles, ticketId, hasInitialized, currentProjectId]);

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

    const createProjectForImportIfNeeded = (partialDesign: Partial<Design>) => {
      if (!needsProjectSelection) return;
      const baseName = file.name.replace(/\.[^.]+$/, "").trim() || "imported-design";
      const projId = `sd_proj_${Date.now()}`;
      const newProj: StudioProjectItem = {
        id: projId,
        name: baseName,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        design: {
          nodes: partialDesign.nodes ?? nodes,
          edges: partialDesign.edges ?? edges,
          seq: partialDesign.seq ?? seq,
          schema: partialDesign.schema ?? schema,
          apis: partialDesign.apis ?? apis,
          notes: partialDesign.notes ?? notes,
          plans: sessionPlanFiles,
          customFiles,
        },
        notes: partialDesign.notes ?? notes,
      };
      standaloneProjectsLoadedRef.current = true;
      setSavedProjects((prev) => [newProj, ...prev]);
      selectProjectId(projId);
      void syncSystemDesignProjectToDb(newProj);
    };

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = (event.target?.result as string) || "";

        if (effectiveTarget === "sequence") {
          let finalSeq = text;
          try {
            const parsed = JSON.parse(text);
            const raw = parsed.tabs?.sequence?.code || parsed.sequence?.code || parsed.seq || parsed.sequence || text;
            finalSeq = typeof raw === "string" ? raw : text;
          } catch { }
          setSeq(finalSeq);
          createProjectForImportIfNeeded({ seq: finalSeq });
          toast.success("Sequence diagram imported successfully into active tab");
          return;
        }

        if (effectiveTarget === "schema") {
          let finalSchema = text;
          try {
            const parsed = JSON.parse(text);
            const raw = parsed.tabs?.schema?.dbml || parsed.schema?.dbml || parsed.schema || parsed.db_schema || text;
            finalSchema = typeof raw === "string" ? raw : text;
          } catch { }
          setSchema(finalSchema);
          createProjectForImportIfNeeded({ schema: finalSchema });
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
            createProjectForImportIfNeeded({ apis: raw });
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
          createProjectForImportIfNeeded({ nodes: newNodes, edges: newEdges });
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
        createProjectForImportIfNeeded(importedDesign);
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

  const getExportFilename = (suffix: string) => {
    const rawName = isPureStudio
      ? activeSavedProject?.name || (taskTitle !== "Design System Design" ? taskTitle : "") || "system-design"
      : ticketData?.ticket_slug ||
        ticketData?.title ||
        (taskTitle !== "Design System Design" ? taskTitle : "") ||
        slug ||
        "system-design";
    const baseSlug =
      rawName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "system-design";
    return `${baseSlug}-${suffix}`;
  };

  const triggerBlobDownload = (content: string, mimeType: string, filename: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Export All 4 Tabs at Once
  const exportAll4 = () => {
    const payload = {
      version: "1.0",
      exported_at: new Date().toISOString(),
      project: currentProjectName,
      slug: isPureStudio ? (activeSavedProject?.name || slug) : (ticketData?.ticket_slug || slug),
      title: activeSavedProject?.name || taskTitle || "System Design",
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
    triggerBlobDownload(JSON.stringify(payload, null, 2), "application/json", getExportFilename("complete-all-4-tabs.json"));
    toast.success("Exported all 4 tabs at once (HLD, Sequence, DB Schema, REST APIs) as JSON");
  };

  const exportHld = () => {
    const payload = { nodes, edges, notes: notes.hld ?? "" };
    triggerBlobDownload(JSON.stringify(payload, null, 2), "application/json", getExportFilename("hld-architecture.json"));
    toast.success("Exported HLD Architecture as JSON");
  };

  const exportSequence = () => {
    triggerBlobDownload(seq || "// No sequence diagram defined", "text/plain", getExportFilename("sequence.mmd"));
    toast.success("Exported Mermaid Sequence Diagram (.mmd)");
  };

  const exportSchema = () => {
    triggerBlobDownload(schema || "// No DBML schema defined", "text/plain", getExportFilename("schema.dbml"));
    toast.success("Exported DBML Schema (.dbml)");
  };

  const exportApis = () => {
    const payload = { endpoints: apis, notes: notes.api ?? "" };
    triggerBlobDownload(JSON.stringify(payload, null, 2), "application/json", getExportFilename("apis.json"));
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
      setElapsed(0);
      elapsedRef.current = 0;
      lastSyncedElapsedRef.current = 0;
      apply(EMPTY);
      setSessionPlanFiles({});
      setLoadedPlan(null);
      planRef.current = null;
      setTicketStatus("backlog");
      setEvaluation(null);
      setIsDrawerOpen(false);
      if (ticketId && !isLandingPage) {
        restApiAuthUtil
          .post(`/lab/tickets/${ticketId}/system-design/`, {
            ...EMPTY,
            elapsed_seconds: 0,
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
    apply(EMPTY);
    if (ticketId && !isLandingPage) {
      restApiAuthUtil
        .post(`/lab/tickets/${ticketId}/system-design/`, {
          ...EMPTY,
          elapsed_seconds: elapsedRef.current,
          is_submitted: false,
        })
        .catch(() => { });
    }
    setShowClearWorkspaceDialog(false);
    toast.success("Workspace reset to blank canvas");
  };
  const empty = (what: string) => <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground"><div>Nothing to preview yet.<br />Write {what} on the left, or click <b>Examples</b>.</div></div>;

  const handleExitStudio = () => {
    if (isStandaloneStudio) {
      navigate({ to: "/student/dashboard" });
      return;
    }
    if (isFromWeeklyTask) {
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
      return;
    }
    navigate({ to: "/student/lab/$slug", params: { slug } });
  };

  const addPaletteItem = (it: { kind: string; label: string; icon: string; tag?: string }) => {
    const id = `n${Date.now()}`;
    setNodes((ns) => [
      ...ns,
      { id, kind: it.kind, label: it.label, icon: it.icon, tag: it.tag, x: 60 + (ns.length % 5) * 190, y: 60 + Math.floor(ns.length / 5) * 110 },
    ]);
    setSelectedElement({ type: "node", id });
  };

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
    const cur = notes[tab] ?? "";
    setNote(cur ? `${cur}\n\n${template}` : template);
  };

  const problemPanelNode = (
    <div className="flex flex-col h-full">
      <div className="grid w-full grid-cols-3 items-stretch border-b bg-slate-50/70 px-1 text-[11.5px] shrink-0">
        <button
          type="button"
          onClick={() => setSidebarTab("problem")}
          className={`inline-flex min-w-0 items-center justify-center gap-1 px-1.5 py-2 border-b-2 font-medium whitespace-nowrap transition-colors cursor-pointer ${
            sidebarTab === "problem"
              ? "border-[#5E7DD5] text-slate-900 bg-white"
              : "border-transparent text-slate-500 hover:text-[#4F6CC4]"
          }`}
        >
          <BookOpen className="h-3 w-3 shrink-0" />
          <span>Problem</span>
        </button>
        <button
          type="button"
          onClick={() => setSidebarTab("hints")}
          className={`inline-flex min-w-0 items-center justify-center gap-1 px-1.5 py-2 border-b-2 font-medium whitespace-nowrap transition-colors cursor-pointer ${
            sidebarTab === "hints"
              ? "border-[#5E7DD5] text-slate-900 bg-white"
              : "border-transparent text-slate-500 hover:text-[#4F6CC4]"
          }`}
        >
          <Lightbulb className="h-3 w-3 shrink-0" />
          <span>Hints</span>
          {hints.length > 0 && (
            <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-600 font-mono">
              {hints.length}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSidebarTab("solution")}
          className={`inline-flex min-w-0 items-center justify-center gap-1 px-1.5 py-2 border-b-2 font-medium whitespace-nowrap transition-colors cursor-pointer ${
            sidebarTab === "solution"
              ? "border-[#5E7DD5] text-slate-900 bg-white"
              : "border-transparent text-slate-500 hover:text-[#4F6CC4]"
          }`}
        >
          <Key className="h-3 w-3 shrink-0" />
          <span>Solution</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 text-xs space-y-4">
        {sidebarTab === "problem" && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900 leading-snug">
              {taskTitle}
            </h2>

            <div className="text-slate-600 leading-relaxed prose prose-xs max-w-none [&>h3]:text-slate-900 [&>h3]:font-semibold [&>h3]:text-sm [&>h3]:mt-3 [&>h3]:mb-1 [&>p]:mb-2 [&>ul]:list-disc [&>ul]:pl-4 [&>ul]:mb-2 [&>ol]:list-decimal [&>ol]:pl-4 [&>ol]:mb-2 [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-[11px] [&_code]:font-mono">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {taskDescription || design?.description || "Design a robust, scalable system fulfilling the architecture requirements."}
              </ReactMarkdown>
            </div>
          </div>
        )}

        {sidebarTab === "hints" && (
          <div className="space-y-3">
            <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
              System Design Hints
            </div>
            {hints.length === 0 ? (
              <p className="text-slate-500 italic text-xs">No hints available for this lab.</p>
            ) : (
              hints.map((h: string, idx: number) => (
                <div key={idx} className="rounded-md border border-slate-200 p-3 bg-slate-50/70 space-y-1">
                  <span className="font-semibold text-[#4F6CC4] text-[11px]">Hint {idx + 1}</span>
                  <p className="text-slate-600 text-xs leading-relaxed">{h}</p>
                </div>
              ))
            )}
          </div>
        )}

        {sidebarTab === "solution" && (
          <div>
            {!solutionRevealed ? (
              <div className="rounded-md border border-dashed border-slate-300 p-4 text-center space-y-3">
                <Lock className="h-6 w-6 text-slate-400 mx-auto" />
                <div>
                  <div className="font-semibold text-slate-900">Solution Hidden</div>
                  <p className="text-slate-500 text-[11px] mt-1">
                    Attempt solving the design first. Revealing the solution will mark this ticket as referenced.
                  </p>
                </div>
                <Button size="sm" onClick={() => setSolutionRevealed(true)} className="h-7 text-xs bg-[#5E7DD5] hover:bg-[#4F6CC4] text-white">
                  Reveal Solution
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <Key className="h-3.5 w-3.5 text-[#5E7DD5]" />
                      Solution Architecture
                    </span>
                    <span className="text-[10px] text-green-700 font-medium">Revealed</span>
                  </div>
                  {solutionContent ? (
                    <div className="prose prose-xs max-w-none text-slate-600 text-[11px]">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {solutionContent}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-600 leading-relaxed">
                      Review the reference architecture nodes, database relationships, and sequence flows.
                    </div>
                  )}
                </div>

                <div className="rounded-md border border-slate-200 p-3 bg-white space-y-2">
                  <div className="text-xs font-medium text-slate-900">Reference Architecture</div>
                  <p className="text-[11px] text-slate-500">
                    Load the complete system design solution into the canvas tabs (HLD, Sequence, DBML, REST API).
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full text-xs h-7"
                    onClick={() => apply(referenceDesign ?? scenarioExample(slug))}
                  >
                    Load Reference Design
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  const activityBarNode = isLandingPage ? null : (
    <div
      role="navigation"
      aria-label="Studio sidebar views"
      className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-slate-200 bg-white py-2 text-slate-500"
    >
      {!isPureStudio && (
        <button
          type="button"
          onClick={() => setActiveSidebarView((v) => (v === "problem" ? null : "problem"))}
          title={activeSidebarView === "problem" ? "Hide Problem Statement" : "Show Problem Statement"}
          className={`grid h-8 w-8 place-items-center rounded-lg transition-colors cursor-pointer ${
            activeSidebarView === "problem"
              ? "bg-[#EEF3FC] text-[#3B6FD4]"
              : "text-slate-500 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
          }`}
        >
          <BookOpen className="h-4 w-4" />
        </button>
      )}
      <button
        type="button"
        onClick={() => setActiveSidebarView((v) => (v === "explorer" ? null : "explorer"))}
        title={activeSidebarView === "explorer" ? "Hide File Explorer" : "Show File Explorer"}
        className={`grid h-8 w-8 place-items-center rounded-lg transition-colors cursor-pointer ${
          activeSidebarView === "explorer"
            ? "bg-[#EEF3FC] text-[#3B6FD4]"
            : "text-slate-500 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
        }`}
      >
        <FileCode2 className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => setActiveSidebarView((v) => (v === "search" ? null : "search"))}
        title={activeSidebarView === "search" ? "Hide Search" : "Search in Files"}
        className={`grid h-8 w-8 place-items-center rounded-lg transition-colors cursor-pointer ${
          activeSidebarView === "search"
            ? "bg-[#EEF3FC] text-[#3B6FD4]"
            : "text-slate-500 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
        }`}
      >
        <Search className="h-4 w-4" />
      </button>
      {(!isPureStudio || Boolean(user)) && (
        <button
          type="button"
          onClick={() => setActiveSidebarView((v) => (v === "git" ? null : "git"))}
          title={activeSidebarView === "git" ? "Hide Source Control" : "Source Control"}
          className={`grid h-8 w-8 place-items-center rounded-lg transition-colors cursor-pointer ${
            activeSidebarView === "git"
              ? "bg-[#EEF3FC] text-[#3B6FD4]"
              : "text-slate-500 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
          }`}
        >
          <GitBranch className="h-4 w-4" />
        </button>
      )}
    </div>
  );

  const sidePanelNode = isLandingPage || activeSidebarView === null ? null : activeSidebarView === "problem" ? (
    problemPanelNode
  ) : activeSidebarView === "explorer" ? (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500">
        <span>Explorer · Files</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="New File"
            onClick={() => {
              setInlineTreeAction({ type: "new-file", folderPath: "" });
              setOpenExplorerFolders((o) => ({ ...o, "": true, __root__: true }));
            }}
            className="grid h-5 w-5 place-items-center rounded text-slate-500 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer"
          >
            <FilePlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="New Folder"
            onClick={() => {
              setInlineTreeAction({ type: "new-folder", folderPath: "" });
              setOpenExplorerFolders((o) => ({ ...o, "": true, __root__: true }));
            }}
            className="grid h-5 w-5 place-items-center rounded text-slate-500 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Refresh Workspace"
            onClick={() => toast.success("Workspace files refreshed")}
            className="grid h-5 w-5 place-items-center rounded text-slate-500 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Collapse Sidebar"
            onClick={() => setActiveSidebarView(null)}
            className="grid h-5 w-5 place-items-center rounded text-slate-500 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-1.5 py-1.5 text-xs">
        {needsProjectSelection ? (
          <div className="flex h-full flex-col items-center justify-center p-4 text-center space-y-3">
            <div className="w-9 h-9 rounded-lg border border-slate-200 bg-slate-50 text-slate-400 flex items-center justify-center">
              <FolderKanban className="w-4 h-4" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-800">No project selected</p>
              <p className="text-[11px] text-slate-500">
                Create a new project or open an existing one to view files.
              </p>
            </div>
            <div className="flex flex-col gap-1.5 w-full max-w-[180px]">
              <button
                type="button"
                onClick={() => {
                  setProjectModalTab("new");
                  setNewProjectName("");
                  setProjectError("");
                  setIsProjectModalOpen(true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#5E7DD5] hover:bg-[#4F6CC4] px-3 py-1.5 text-xs font-medium text-white cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create New Project</span>
              </button>
              {savedProjects.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setProjectModalTab("existing");
                    setIsProjectModalOpen(true);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-[#EEF3FC] hover:text-[#3B6FD4] px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer transition-colors"
                >
                  <FolderKanban className="w-3.5 h-3.5" />
                  <span>Existing Projects ({savedProjects.length})</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <SystemDesignFileTree
            accent="blue"
            rootLabel={currentProjectName || "project"}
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
        )}
      </div>
    </div>
  ) : activeSidebarView === "search" ? (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500">
        <span>Search in Files</span>
        <button
          type="button"
          title="Collapse Sidebar"
          onClick={() => setActiveSidebarView(null)}
          className="grid h-5 w-5 place-items-center rounded text-slate-500 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer"
        >
          <PanelLeftClose className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="border-b border-slate-200 p-3">
        <input
          type="text"
          value={searchInStudioQuery}
          onChange={(e) => setSearchInStudioQuery(e.target.value)}
          placeholder="Search architecture & plans..."
          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#5E7DD5] focus:outline-none"
        />
      </div>
      <div className="flex-1 space-y-1.5 overflow-y-auto p-2 text-xs">
        {searchInStudioQuery.trim() ? (
          Object.entries(designFiles)
            .filter(([path, content]) =>
              path.toLowerCase().includes(searchInStudioQuery.toLowerCase()) ||
              content.toLowerCase().includes(searchInStudioQuery.toLowerCase())
            )
            .map(([path]) => (
              <button
                key={path}
                type="button"
                onClick={() => handleOpenStudioFile(path)}
                className="w-full rounded-lg border border-slate-200 p-2 text-left hover:border-[#BFD0F2] hover:bg-[#EEF3FC]/60 cursor-pointer space-y-0.5"
              >
                <div className="flex items-center gap-1.5 font-medium text-slate-900">
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#5E7DD5]" />
                  <span className="truncate font-mono text-[11px]">{path}</span>
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  Matched "{searchInStudioQuery}"
                </div>
              </button>
            ))
        ) : (
          <div className="py-6 text-center text-[11px] text-slate-400">
            Type to search components, endpoints, schema and plan files
          </div>
        )}
      </div>
    </div>
  ) : (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500">
        <div className="flex items-center gap-1.5">
          <span>Source Control</span>
          <span className="rounded bg-[#E3EBFA] px-1.5 py-0.5 text-[10px] font-semibold text-[#2A4F9A] normal-case">
            {activeRepoBranch || "main"}
          </span>
        </div>
        <button
          type="button"
          title="Collapse Sidebar"
          onClick={() => setActiveSidebarView(null)}
          className="grid h-5 w-5 place-items-center rounded text-slate-500 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] cursor-pointer"
        >
          <PanelLeftClose className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="space-y-2 border-b border-slate-200 p-3">
        {activeRepoUrl && (
          <a
            href={activeRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 hover:bg-[#EEF3FC] hover:text-[#4F6CC4]"
          >
            <span className="inline-flex items-center gap-1.5 truncate">
              <Github className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{activeRepoName || activeRepoUrl}</span>
            </span>
            <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" />
          </a>
        )}
        <button
          type="button"
          onClick={() => {
            if (needsProjectSelection) {
              toast.info("Create or select a project first.");
              setProjectModalTab("new");
              setNewProjectName("");
              setProjectError("");
              setIsProjectModalOpen(true);
              return;
            }
            setIsCommitDialogOpen(true);
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#3B6FD4] py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#2E5BC0] cursor-pointer"
        >
          <Github className="h-3.5 w-3.5" />
          {activeRepoUrl ? "Commit & Push to GitHub" : "Connect & Push to GitHub"}
        </button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
        <div className="flex items-center justify-between">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500">
            Changes {changedFiles.length > 0 ? `(${changedFiles.length})` : ""}
          </div>
          {changedFiles.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setActiveStudioFile(null);
                setActiveDiffFile(changedFiles[0].path);
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#3B6FD4] hover:bg-[#EEF3FC] cursor-pointer"
            >
              <GitCompare className="h-3 w-3" />
              View diff
            </button>
          )}
        </div>
        {changedFiles.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-4 text-center text-[11px] text-slate-500">
            No uncommitted changes
          </div>
        ) : (
          changedFiles.map((item) => (
            <button
              key={item.path}
              type="button"
              onClick={() => {
                setActiveStudioFile(null);
                setActiveDiffFile(item.path);
              }}
              className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors cursor-pointer ${
                activeDiffFile === item.path
                  ? "bg-[#EEF3FC] text-[#3B6FD4]"
                  : "text-slate-700 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
              }`}
              title={`Open git diff for ${item.path}`}
            >
              <span className="truncate font-mono text-[11px]">{item.path}</span>
              <span
                className={`ml-2 shrink-0 font-mono text-[10px] font-bold ${
                  item.status === "A"
                    ? "text-emerald-600"
                    : item.status === "D"
                      ? "text-red-600"
                      : "text-[#3B6FD4]"
                }`}
              >
                {item.status}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );

  const fileTabsNode = openStudioTabs.length > 0 ? (
    <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-2 py-1">
      {openStudioTabs.map((fPath) => {
        const fName = fPath.split("/").pop() || fPath;
        const isActive = activeStudioFile === fPath;
        return (
          <ContextMenu key={fPath}>
            <ContextMenuTrigger asChild>
              <div
                onClick={() => setActiveStudioFile(fPath)}
                className={`group flex cursor-pointer select-none items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                  isActive
                    ? "border-slate-200 bg-white font-medium text-[#3B6FD4]"
                    : "border-transparent text-slate-600 hover:bg-white/70 hover:text-slate-900"
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                <span className="max-w-[160px] truncate font-mono text-[11px]">{fName}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseStudioTab(fPath);
                  }}
                  className="ml-0.5 rounded p-0.5 text-slate-400 opacity-0 hover:bg-slate-100 hover:text-slate-700 group-hover:opacity-100 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent className="studio-theme w-48 border-slate-200 bg-white text-xs shadow-sm">
              <ContextMenuItem onSelect={() => setActiveStudioFile(fPath)}>Select Tab</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => handleFormatStudioFile(fPath)}>
                <Wand2 className="mr-2 h-3.5 w-3.5 text-slate-600" />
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
                <Copy className="mr-2 h-3.5 w-3.5 text-slate-600" />
                Copy File Path
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => handleCloseStudioTab(fPath)}>Close</ContextMenuItem>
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
                    if (!remaining.includes(activeStudioFile || "")) setActiveStudioFile(fPath);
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
                    if (!remaining.includes(activeStudioFile || "")) setActiveStudioFile(fPath);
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

      <div className="ml-auto flex shrink-0 items-center gap-1.5 pr-1">
        {activeStudioFile && activeStudioFile.endsWith(".md") && (
          <button
            type="button"
            onClick={() => setFileViewMode((m) => (m === "raw" ? "preview" : "raw"))}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
          >
            {fileViewMode === "raw" ? (
              <>
                <Eye className="h-3 w-3 text-slate-600" />
                <span>Preview</span>
              </>
            ) : (
              <>
                <Code2 className="h-3 w-3 text-slate-600" />
                <span>Raw</span>
              </>
            )}
          </button>
        )}

        {activeStudioFile &&
          ["high_level_design.json", "sequence_diagram.mmd", "db_schema.dbml", "rest_api.json"].includes(activeStudioFile) && (
            <button
              type="button"
              onClick={() => {
                if (activeStudioFile === "high_level_design.json") setTab("hld");
                else if (activeStudioFile === "sequence_diagram.mmd") setTab("sequence");
                else if (activeStudioFile === "db_schema.dbml") setTab("schema");
                else if (activeStudioFile === "rest_api.json") setTab("api");
                setActiveStudioFile(null);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[#C8D8F8] bg-[#EEF3FC] px-2 py-0.5 text-[11px] font-medium text-[#3B6FD4] hover:bg-[#E0EAFC] cursor-pointer"
            >
              <Boxes className="h-3 w-3 text-slate-500" />
              <span>Design Mode</span>
            </button>
          )}

        {!activeStudioFile && (
          <button
            type="button"
            onClick={() => handleOpenStudioFile(activeDesignFile)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
          >
            <Code2 className="h-3 w-3 text-slate-600" />
            <span>Raw Mode</span>
          </button>
        )}

        {activeStudioFile && (
          <button
            type="button"
            onClick={() => setActiveStudioFile(null)}
            title="Return to visual designer"
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
          >
            <X className="h-3 w-3 text-slate-600" />
            <span>Canvas</span>
          </button>
        )}
      </div>
    </div>
  ) : null;

  const activeFileViewerNode = activeDiffFile ? (
    <div className="flex h-full min-h-0 flex-col bg-white overflow-hidden">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-3 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <GitCompare className="h-3.5 w-3.5 shrink-0 text-[#3B6FD4]" />
          <span className="font-medium text-slate-900">Git Diff</span>
          <span className="truncate font-mono text-[11px] text-slate-600">{activeDiffFile}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              const fileToOpen = activeDiffFile;
              setActiveDiffFile(null);
              handleOpenStudioFile(fileToOpen);
            }}
            className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
          >
            Open File
          </button>
          <button
            type="button"
            onClick={() => setActiveDiffFile(null)}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
          >
            <X className="h-3 w-3" />
            Close Diff
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        <DiffViewer
          filename={activeDiffFile}
          oldContent={baselineFiles[activeDiffFile] ?? ""}
          newContent={designFiles[activeDiffFile] ?? ""}
        />
      </div>
    </div>
  ) : activeStudioFile ? (
    <div className="flex h-full min-h-0 flex-col bg-white overflow-hidden">
      <div className="min-h-0 flex-1 overflow-auto">
        {activeStudioFile.endsWith(".md") && fileViewMode === "preview" ? (
          <div className="prose prose-sm max-w-none p-6 leading-relaxed">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {designFiles[activeStudioFile] ?? "(Empty markdown file)"}
            </ReactMarkdown>
          </div>
        ) : (
          <textarea
            value={designFiles[activeStudioFile] ?? ""}
            onChange={(e) => handleSaveStudioFileContent(activeStudioFile, e.target.value)}
            spellCheck={false}
            className="h-full w-full resize-none border-none bg-[#FCFCFD] p-4 font-mono text-[13px] leading-relaxed text-slate-800 outline-none"
            placeholder="Empty file..."
          />
        )}
      </div>
    </div>
  ) : null;

  const headerBadgesNode = isLandingPage ? (
    <span className="inline-flex items-center rounded-md border border-emerald-500/20 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
      Live Sandbox
    </span>
  ) : !isPureStudio ? (
    <div className="hidden xl:flex items-center gap-1.5 text-xs">
      <span className="inline-flex items-center gap-1 text-slate-500">
        <Clock className="h-3 w-3" />
        <span className="font-mono text-slate-700">{timeStr}</span>
      </span>
    </div>
  ) : null;

  const repoBadgeNode = isPureStudio && !isLandingPage && activeRepoUrl ? (
    <a
      href={activeRepoUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="hidden md:inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-600 hover:bg-[#EEF3FC] hover:text-[#4F6CC4] transition"
      title="Open linked GitHub repository"
    >
      <Github className="h-3 w-3" />
      <span className="max-w-[110px] truncate">{activeRepoName || "GitHub"}</span>
      <ExternalLink className="h-2.5 w-2.5" />
    </a>
  ) : null;

  const headerExtraRightNode = isLandingPage ? (
    <Link
      to="/system-design-studio"
      className="inline-flex h-7 items-center gap-1 rounded-md bg-[#5E7DD5] px-2.5 text-xs font-semibold text-white hover:bg-[#4F6CC4] transition-colors"
      title="Open dedicated full-screen System Design Studio"
    >
      <span>Full Screen</span>
      <ArrowRight className="h-3.5 w-3.5" />
    </Link>
  ) : null;

  const componentPaletteNode = (
    <HldPalette onAddItem={addPaletteItem} onOpenExamples={() => setShowEx(true)} />
  );

  const renderCanvas = (activeTab: DesignView) => {
    if (needsProjectSelection) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-slate-50/50 p-6">
          <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#BFD0F2] bg-[#EEF3FC] text-[#4F6CC4]">
              <Boxes className="h-5 w-5" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-slate-900">Create new project</h2>
              <p className="text-xs leading-relaxed text-slate-500">
                No project is currently selected. Create a new project to start designing your architecture, database schema, sequence diagrams, and REST APIs.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setProjectModalTab("new");
                  setNewProjectName("");
                  setProjectError("");
                  setIsProjectModalOpen(true);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#5E7DD5] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#4F6CC4] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create New Project</span>
              </button>
              {savedProjects.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setProjectModalTab("existing");
                    setIsProjectModalOpen(true);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
                >
                  <FolderKanban className="h-3.5 w-3.5" />
                  <span>Existing Projects ({savedProjects.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setProjectModalTab("git");
                  setGitStudioRepoUrl("");
                  setProjectError("");
                  setIsProjectModalOpen(true);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
              >
                <Github className="h-3.5 w-3.5" />
                <span>Clone Git Project</span>
              </button>
            </div>
          </div>
        </div>
      );
    }
    if (activeTab === "hld") {
      return (
        <DiagramBoard
          nodes={nodes}
          edges={edges}
          setNodes={setNodes}
          setEdges={setEdges}
          sel={selectedElement}
          setSel={setSelectedElement}
          onClearBoard={() => setShowClearBoardDialog(true)}
          emptyHint={
            <div>
              <div className="mb-1 text-base font-medium text-foreground">Your board is empty</div>
              Drag components from the left, or open <b>Examples</b> to start from a sample.
            </div>
          }
        />
      );
    }
    if (activeTab === "sequence") {
      return (
        <SplitEditor
          key="sequence"
          triggerKey="sequence"
          value={seq}
          onChange={setSeq}
          hint="Mermaid sequenceDiagram — live preview"
          preview={seq.trim() ? <MermaidView code={seq} /> : empty("a sequenceDiagram")}
          onOpenExamples={() => setShowEx(true)}
        />
      );
    }
    if (activeTab === "schema") {
      return (
        <SplitEditor
          key="schema"
          triggerKey="schema"
          value={schema}
          onChange={setSchema}
          hint="dbdiagram.io-style DBML: Table name { col type [pk, unique, ref: > other.id] }"
          preview={schema.trim() ? <ErdBoard src={schema} /> : empty("tables in DBML")}
          onOpenExamples={() => setShowEx(true)}
        />
      );
    }
    return (
      <ApiDesigner
        key={apis.map((a) => a.id).join() ? "has" : "none"}
        apis={apis}
        setApis={setApis}
        onOpenExamples={() => setShowEx(true)}
      />
    );
  };

  const currentNote = notes[tab] ?? "";
  const solutionEditorNode = (
    <div className="flex flex-col h-full min-h-[200px]">
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5 bg-slate-50/60 shrink-0">
        <span className="text-[11px] font-medium text-slate-600">
          User Solution — Approach, Assumptions, Trade-offs ({tabLabel(tab)})
        </span>
        <div className="flex items-center gap-2">
          {!currentNote.trim() && (
            <button
              type="button"
              onClick={insertSolutionTemplate}
              className="text-[11px] text-[#4F6CC4] hover:underline font-medium cursor-pointer"
            >
              Insert Template
            </button>
          )}
          <div className="inline-flex rounded-md border border-slate-200 p-0.5 bg-white">
            <button
              type="button"
              onClick={() => setSolutionNotesMode("write")}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer ${
                solutionNotesMode === "write" ? "bg-[#5E7DD5] text-white font-medium" : "text-slate-600 hover:text-[#4F6CC4]"
              }`}
            >
              <Pencil className="h-3 w-3" />
              Write
            </button>
            <button
              type="button"
              onClick={() => setSolutionNotesMode("preview")}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] cursor-pointer ${
                solutionNotesMode === "preview" ? "bg-[#5E7DD5] text-white font-medium" : "text-slate-600 hover:text-[#4F6CC4]"
              }`}
            >
              <Eye className="h-3 w-3" />
              Preview
            </button>
          </div>
        </div>
      </div>
      {solutionNotesMode === "write" ? (
        <textarea
          value={currentNote}
          onChange={(e) => setNote(e.target.value)}
          spellCheck={false}
          placeholder={`## Approach\n- High-level architecture and request flow.\n\n## Assumptions\n- Peak QPS: 10,000, 99.99% availability.\n\n## Trade-offs\n- Relational DB vs NoSQL, Async queues vs Sync HTTP.`}
          className="min-h-0 flex-1 w-full resize-none bg-white p-3 font-mono text-xs text-slate-800 outline-none"
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-3 text-xs bg-white">
          <MarkdownPreview src={currentNote} empty="No solution notes yet." />
        </div>
      )}
    </div>
  );

  const realProblemId = ticketId || currentProjectId || slug || "url-shortener";
  const realProblemName =
    currentProjectName && currentProjectName !== "project"
      ? currentProjectName
      : taskTitle || "System Design";
  const realScore =
    evaluation?.score !== null && evaluation?.score !== undefined
      ? Math.round(evaluation.score)
      : 0;

  // Live refs for StudioApi so board checks and persistence always inspect real state
  const designRef = useRef<BoardSnapshot>({ nodes, edges, seq, schema, apis, notes });
  designRef.current = { nodes, edges, seq, schema, apis, notes };
  const activeTabRef = useRef<DesignView>(tab);
  activeTabRef.current = tab;
  const planPromptRef = useRef<string | null>(null);
  const [customPrompt, setCustomPrompt] = useState<string>("");
  const customPromptRef = useRef<string>("");
  customPromptRef.current = customPrompt;

  // Real AI agents (models), BYOK state, and chat history
  const [agents, setAgents] = useState<BackendAgent[]>([]);
  const [selectedModelName, setSelectedModelName] = useState<string>("DeepSeek Flash");
  const [byokKeys, setByokKeys] = useState<UserAIKeyItem[]>([]);
  const [byokEnabled, setByokEnabled] = useState<boolean>(false);
  const [isBYOKModalOpen, setIsBYOKModalOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<MentorHistoryItem[]>([]);
  const chatSessionIdsRef = useRef<Partial<Record<MentorMode, string | null>>>({});
  const lastAgentSessionIdRef = useRef<string | null>(null);

  // Session viewer state
  const [sessionViewer, setSessionViewer] = useState<{
    open: boolean;
    session: AISession | null;
    step: PlanStep | null;
    loading: boolean;
    title: string;
    messages: ChatTranscriptMessage[];
  }>({ open: false, session: null, step: null, loading: false, title: "", messages: [] });

  useEffect(() => {
    if (!user) return;
    yhubApiAuthUtil
      .get<BackendAgent[]>("/agents/")
      .then((list) => {
        if (!Array.isArray(list) || list.length === 0) return;
        setAgents(list);
        const preferred =
          list.find((a) => a.provider === "deepseek" && (a.model_name === "deepseek-chat" || a.model_name === "deepseek-flash")) ||
          list.find((a) => a.provider === "deepseek") ||
          list[0];
        if (preferred?.name) setSelectedModelName(preferred.name);
      })
      .catch(() => { });
  }, [user]);

  const fetchByokKeys = useCallback(async () => {
    if (!user) return;
    const list = await userKeysService.getKeys();
    setByokKeys(list);
  }, [user]);

  useEffect(() => {
    void fetchByokKeys();
    const handler = () => void fetchByokKeys();
    window.addEventListener(BYOK_KEYS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(BYOK_KEYS_UPDATED_EVENT, handler);
  }, [fetchByokKeys]);

  const activeAgent = useMemo<BackendAgent | null>(() => {
    return agents.find((a) => a.name === selectedModelName) || agents[0] || null;
  }, [agents, selectedModelName]);

  const activeAgentRef = useRef<BackendAgent | null>(activeAgent);
  activeAgentRef.current = activeAgent;
  const byokEnabledRef = useRef<boolean>(byokEnabled);
  byokEnabledRef.current = byokEnabled;

  const handleByokToggle = () => {
    const next = !byokEnabled;
    setByokEnabled(next);
    if (next) {
      setIsBYOKModalOpen(true);
    }
  };

  const applyAgentResponseBlocks = useCallback(
    (raw: string, targetView: DesignView): boolean => {
      const blocks: Array<{ fileHint?: string; code: string }> = [];
      const fenceRe = /```([a-zA-Z0-9_-]*)(?:[^\n]*?(?:file|path)=["']?([^"'\s]+)["']?)?[^\n]*\n([\s\S]*?)```/gi;
      let match: RegExpExecArray | null;
      while ((match = fenceRe.exec(raw)) !== null) {
        blocks.push({ fileHint: match[2] || match[1], code: match[3].trim() });
      }
      if (blocks.length === 0) {
        const fallbackFile =
          targetView === "hld"
            ? "high_level_design.json"
            : targetView === "schema"
              ? "db_schema.dbml"
              : targetView === "sequence"
                ? "sequence_diagram.mmd"
                : "rest_api.json";
        if (raw.includes('"nodes"') || raw.includes("Table ") || raw.includes("sequenceDiagram") || raw.includes('"path"')) {
          return handleApplyMentorCode(raw, fallbackFile);
        }
        return false;
      }
      let anyApplied = false;
      for (const blk of blocks) {
        const fileTarget =
          blk.fileHint && blk.fileHint.includes(".")
            ? blk.fileHint
            : blk.fileHint === "mermaid" || blk.code.includes("sequenceDiagram")
              ? "sequence_diagram.mmd"
              : blk.fileHint === "dbml" || blk.code.includes("Table ")
                ? "db_schema.dbml"
                : blk.code.includes('"nodes"')
                  ? "high_level_design.json"
                  : blk.code.includes('"path"')
                    ? "rest_api.json"
                    : undefined;
        if (fileTarget && handleApplyMentorCode(blk.code, fileTarget)) {
          anyApplied = true;
        }
      }
      return anyApplied;
    },
    [activeDesignFile, tab]
  );

  const persistPlanFiles = useCallback(
    async (plan: Plan | null, files: Record<string, string>) => {
      planRef.current = plan;
      setSessionPlanFiles(files);
      const board = designRef.current;
      const designPayload = { ...board, plans: files, customFiles };

      if (ticketId && !isLandingPage) {
        const syncedElapsed = elapsedRef.current;
        lastSyncedElapsedRef.current = syncedElapsed;
        await restApiAuthUtil
          .post(`/lab/tickets/${ticketId}/system-design/`, {
            ...designPayload,
            elapsed_seconds: syncedElapsed,
            is_submitted: false,
          })
          .catch(() => { });
      } else if (isPureStudio && user && !isLandingPage) {
        await syncSystemDesignProjectToDb({
          id: currentProjectId || "sd_studio_default",
          name: currentProjectName,
          createdAt: activeSavedProject?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          design: designPayload,
          notes: board.notes,
          githubRepoName: activeRepoName,
          githubRepoUrl: activeRepoUrl,
          githubBranch: activeRepoBranch,
        });
      }
    },
    [ticketId, isLandingPage, isPureStudio, user, currentProjectId, currentProjectName, activeSavedProject, activeRepoName, activeRepoUrl, activeRepoBranch, customFiles]
  );

  const studioApi = useMemo(
    () =>
      createRealStudioApi({
        problemName: realProblemName,
        getBoard: () => designRef.current,
        getPlan: () => planRef.current,
        getActiveTab: () => activeTabRef.current,
        getSelectedAgent: () => activeAgentRef.current,
        getByokEnabled: () => byokEnabledRef.current,
        getPlanPromptHint: () => planPromptRef.current,
        getCustomPromptHint: () => customPromptRef.current,
        applyAgentResponse: applyAgentResponseBlocks,
        persistPlanFiles,
      }),
    [realProblemName, applyAgentResponseBlocks, persistPlanFiles]
  );

  const handleMentorSend = async (
    text: string,
    activeMode: MentorMode,
    modelName: string,
    useByokFlag: boolean,
    onToken: (accumulated: string) => void
  ): Promise<string> => {
    const agent = agents.find((a) => a.name === modelName) || activeAgentRef.current;
    const backendMode = activeMode === "fix" ? "bugfix" : activeMode;
    const context = buildSystemDesignContext(realProblemName, tab, designRef.current);
    const trimmedCustom = customPromptRef.current.trim();
    const customPromptOverride = trimmedCustom ? `\n\n[USER CUSTOM PROMPT OVERRIDE]:\n${trimmedCustom}` : "";
    const res = await runAIRequest({
      prompt: text,
      pageContent: `${context}\n\n[MODE: ${activeMode.toUpperCase()}]${customPromptOverride}`,
      mode: backendMode,
      title: `${realProblemName} · ${activeMode}`,
      agent,
      byok: useByokFlag,
      sessionId: chatSessionIdsRef.current[activeMode] || null,
      onToken,
    });
    if (res.sessionId) {
      chatSessionIdsRef.current[activeMode] = res.sessionId;
      if (activeMode === "agent") {
        lastAgentSessionIdRef.current = res.sessionId;
      }
    }
    if (activeMode === "agent" || activeMode === "fix") {
      applyAgentResponseBlocks(res.content, tab);
    }
    if (!useByokFlag) {
      void refreshWallet(false);
    }
    return res.content;
  };

  const handleLoadChatHistory = async (activeMode: MentorMode) => {
    if (!user) return;
    const backendMode = activeMode === "fix" ? "bugfix" : activeMode;
    try {
      const list = await yhubApiAuthUtil.get<ChatHistorySession[]>(
        `/sessions/?mode=${encodeURIComponent(backendMode)}`
      );
      if (Array.isArray(list)) {
        setHistoryItems(
          list.map((s) => ({
            id: s.id,
            title: s.title || "Chat session",
            createdAt: s.created_at,
            mode: s.metadata?.mode || s.extra_params?.mode || s.mode || activeMode,
            messageCount: s.message_count,
          }))
        );
      }
    } catch { }
  };

  const handleSelectChatHistory = async (sessionId: string, activeMode: MentorMode): Promise<ChatMessage[]> => {
    chatSessionIdsRef.current[activeMode] = sessionId;
    const data = await yhubApiAuthUtil.get<{ id: string; messages: ChatTranscriptMessage[] }>(
      `/sessions/${sessionId}/`
    );
    return (data?.messages || []).map((m) => ({
      id: m.id,
      role: m.message_type === "user" ? "user" : "mentor",
      text: m.content,
    }));
  };

  const handleOpenStepSession = async (session: AISession, step: PlanStep) => {
    setSessionViewer({
      open: true,
      session,
      step,
      loading: !session.id.startsWith("local-") && session.id.length > 8,
      title: `Step ${step.number}: ${step.title}`,
      messages: [],
    });
    if (!session.id.startsWith("local-") && session.id.length > 8 && user) {
      try {
        const data = await yhubApiAuthUtil.get<{ title?: string; messages?: ChatTranscriptMessage[] }>(
          `/sessions/${session.id}/`
        );
        setSessionViewer((prev) => ({
          ...prev,
          loading: false,
          title: data?.title || prev.title,
          messages: Array.isArray(data?.messages) ? data.messages : [],
        }));
      } catch {
        setSessionViewer((prev) => ({ ...prev, loading: false }));
      }
    } else {
      setSessionViewer((prev) => ({ ...prev, loading: false }));
    }
  };

  const fileMenuNode = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-transparent px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
        >
          File ▾
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="studio-theme w-56 border-slate-200 bg-white shadow-sm">
        <DropdownMenuItem
          onClick={() => {
            setProjectModalTab("new");
            setNewProjectName("");
            setProjectError("");
            setIsProjectModalOpen(true);
          }}
          className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
        >
          <FolderPlus className="w-3.5 h-3.5 text-slate-600" />
          <div className="flex flex-col">
            <span className="font-medium text-slate-900">New Project</span>
            <span className="text-[10px] text-slate-500">Create or clone a GitHub repo</span>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            setProjectModalTab("existing");
            setIsProjectModalOpen(true);
          }}
          className="cursor-pointer text-xs flex items-center gap-2 py-1.5"
        >
          <FolderKanban className="w-3.5 h-3.5 text-slate-600" />
          <div className="flex items-center justify-between flex-1">
            <span className="text-slate-900">Existing Projects</span>
            {savedProjects.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-slate-100 text-slate-600">
                {savedProjects.length}
              </span>
            )}
          </div>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => setShowResetProgressDialog(true)}
          className="cursor-pointer text-xs flex items-center gap-2 py-1.5 text-slate-700 hover:text-red-600 focus:text-red-600"
        >
          <RotateCcw className="w-3.5 h-3.5 text-slate-600" />
          <span>Reset Progress</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const importMenuNode = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4] cursor-pointer"
          title="Import system design files"
        >
          <Upload className="h-3.5 w-3.5 text-slate-500" />
          <span>Import ▾</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="studio-theme w-72 border-slate-200 bg-white shadow-sm">
        <DropdownMenuLabel className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
          Import Options
        </DropdownMenuLabel>
        <DropdownMenuItem onClick={() => triggerImport("all")} className="cursor-pointer flex flex-col items-start py-2">
          <span className="font-semibold text-xs flex items-center gap-1.5 text-slate-900">
            <Boxes className="h-3.5 w-3.5 text-slate-600" />
            Import All 4 Tabs at Once
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5">
            Loads HLD, Sequence, DBML & REST APIs simultaneously from a full design JSON
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => triggerImport("current")} className="cursor-pointer flex flex-col items-start py-2">
          <span className="font-medium text-xs flex items-center gap-1.5 text-slate-900">
            <FileCode2 className="h-3.5 w-3.5 text-slate-600" />
            Import Active Tab Only ({tabLabel(tab)})
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5">
            Updates only {tabLabel(tab)}, leaves other 3 tabs untouched
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => triggerImport("hld")} className="text-xs cursor-pointer py-1.5 text-slate-700">
          <Boxes className="h-3.5 w-3.5 mr-2 text-slate-600" />
          Import HLD Architecture (.json)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => triggerImport("sequence")} className="text-xs cursor-pointer py-1.5 text-slate-700">
          <GitBranch className="h-3.5 w-3.5 mr-2 text-slate-600" />
          Import Sequence Diagram (.mmd, .txt)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => triggerImport("schema")} className="text-xs cursor-pointer py-1.5 text-slate-700">
          <Database className="h-3.5 w-3.5 mr-2 text-slate-600" />
          Import DB Schema (.dbml, .sql, .txt)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => triggerImport("api")} className="text-xs cursor-pointer py-1.5 text-slate-700">
          <FileText className="h-3.5 w-3.5 mr-2 text-slate-600" />
          Import REST APIs (.json)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const exportMenuNode = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
        >
          Export ▾
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="studio-theme w-72 border-slate-200 bg-white shadow-sm">
        <DropdownMenuLabel className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
          Export Options
        </DropdownMenuLabel>
        <DropdownMenuItem onClick={exportAll4} className="cursor-pointer flex flex-col items-start py-2">
          <span className="font-semibold text-xs flex items-center gap-1.5 text-slate-900">
            <Boxes className="h-3.5 w-3.5 text-slate-600" />
            Export All 4 Tabs at Once
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5">
            Downloads complete JSON with HLD, Sequence, DBML Schema & REST APIs
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={exportCurrentTab} className="cursor-pointer flex flex-col items-start py-2">
          <span className="font-medium text-xs flex items-center gap-1.5 text-slate-900">
            <FileCode2 className="h-3.5 w-3.5 text-slate-600" />
            Export Active Tab Only ({tabLabel(tab)})
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={exportHld} className="text-xs cursor-pointer py-1.5 text-slate-700">
          <Boxes className="h-3.5 w-3.5 mr-2 text-slate-600" />
          Export HLD Architecture (.json)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={exportSequence} className="text-xs cursor-pointer py-1.5 text-slate-700">
          <GitBranch className="h-3.5 w-3.5 mr-2 text-slate-600" />
          Export Sequence Diagram (.mmd)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={exportSchema} className="text-xs cursor-pointer py-1.5 text-slate-700">
          <Database className="h-3.5 w-3.5 mr-2 text-slate-600" />
          Export DB Schema (.dbml)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={exportApis} className="text-xs cursor-pointer py-1.5 text-slate-700">
          <FileText className="h-3.5 w-3.5 mr-2 text-slate-600" />
          Export REST APIs (.json)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className={isLandingPage ? "studio-theme h-full w-full overflow-hidden" : "studio-theme h-screen w-full overflow-hidden"}>
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileImport}
        className="hidden"
      />
      <NewSystemDesignStudio
        className="h-full"
        renderMentorMarkdown={(md) => (
          <div className="prose prose-xs max-w-none text-[13px] leading-relaxed text-slate-800 [&>h1]:text-base [&>h1]:font-semibold [&>h1]:mt-2 [&>h1]:mb-1 [&>h2]:text-sm [&>h2]:font-semibold [&>h2]:mt-2.5 [&>h2]:mb-1 [&>h3]:text-[13px] [&>h3]:font-semibold [&>h3]:mt-2 [&>h3]:mb-1 [&>p]:mb-2 [&>p:last-child]:mb-0 [&>ul]:list-disc [&>ul]:pl-4 [&>ul]:mb-2 [&>ol]:list-decimal [&>ol]:pl-4 [&>ol]:mb-2 [&>pre]:my-2 [&>pre]:overflow-x-auto [&>pre]:rounded-lg [&>pre]:border [&>pre]:border-slate-200 [&>pre]:bg-slate-50 [&>pre]:p-2.5 [&>pre]:font-mono [&>pre]:text-[11.5px] [&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[11.5px] [&>pre_code]:bg-transparent [&>pre_code]:p-0 [&>blockquote]:border-l-2 [&>blockquote]:border-[#3B6FD4] [&>blockquote]:pl-3 [&>blockquote]:text-slate-600 [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-slate-200 [&_th]:bg-slate-50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:border-slate-200 [&_td]:px-2 [&_td]:py-1">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{md}</ReactMarkdown>
          </div>
        )}
        activityBar={activityBarNode}
        sidePanel={sidePanelNode}
        problemPanel={isPureStudio ? undefined : problemPanelNode}
        componentPalette={componentPaletteNode}
        showPalette={!activeStudioFile && !needsProjectSelection}
        fileTabsSlot={fileTabsNode}
        activeFileViewer={activeFileViewerNode}
        renderCanvas={renderCanvas}
        solutionEditor={solutionEditorNode}
        initialPlan={loadedPlan}
        api={studioApi}
        status={{
          activeFile: activeStudioFile || (needsProjectSelection ? "No project selected" : activeDesignFile),
          activeTabLabel: tabLabel(tab),
          components: nodes.length,
          connections: edges.length,
          apiEndpoints: apis.length,
          branch: activeRepoBranch || "main",
          aiCredits: wallet?.total_available ?? 0,
        }}
        score={realScore}
        onScoreClick={() => setIsDrawerOpen(true)}
        problem={{ id: realProblemId, name: realProblemName }}
        onExit={handleExitStudio}
        onTabChange={(nextTab) => {
          setTab(nextTab);
          setActiveStudioFile(null);
        }}
        onPlanChange={(p) => {
          planRef.current = p;
        }}
        onPlanPromptChange={(promptText) => {
          planPromptRef.current = promptText;
        }}
        customPrompt={customPrompt}
        onCustomPromptChange={setCustomPrompt}
        onMentorSend={handleMentorSend}
        onNewChat={(activeMode) => {
          chatSessionIdsRef.current[activeMode] = null;
        }}
        historyItems={historyItems}
        onLoadHistory={handleLoadChatHistory}
        onSelectHistory={handleSelectChatHistory}
        onViewSession={handleOpenStepSession}
        getLastAgentSessionId={() => lastAgentSessionIdRef.current}
        models={agents.length ? agents.map((a) => a.name) : undefined}
        model={selectedModelName}
        onModelChange={setSelectedModelName}
        byokOn={byokEnabled}
        onByokToggle={handleByokToggle}
        tagFiles={Object.keys(designFiles)}
        fileMenuSlot={fileMenuNode}
        importMenuSlot={importMenuNode}
        exportMenuSlot={exportMenuNode}
        headerBadgesSlot={headerBadgesNode}
        repoBadge={repoBadgeNode}
        headerExtraRightSlot={headerExtraRightNode}
        showExit={!isLandingPage}
        showFileMenu={isPureStudio && Boolean(user)}
        showScore={!isPureStudio}
        showCommit={!isLandingPage && (!isPureStudio || Boolean(user))}
        commitLabel={activeRepoUrl ? "Commit & Push" : "Commit"}
        showRun={!isPureStudio}
        showSubmit={!isPureStudio}
        showLayoutControls={!isLandingPage}
        showMentorPanel={!isLandingPage && Boolean(user) && !needsProjectSelection}
        showBottomPanel={!isLandingPage && Boolean(user) && !needsProjectSelection}
        aiCreditsSlot={
          <WalletBalanceBadge
            variant="minimal"
            accent="blue"
            className="!text-[11px] font-mono cursor-pointer"
          />
        }
        onCommit={() => {
          if (needsProjectSelection) {
            toast.info("Create or select a project first.");
            setProjectModalTab("new");
            setNewProjectName("");
            setProjectError("");
            setIsProjectModalOpen(true);
            return;
          }
          setIsCommitDialogOpen(true);
        }}
        committing={isCommitting}
        onRun={handleRun}
        running={running}
        onSubmit={handleSubmit}
        submitting={submitting}
        onStatusNotice={(msg, kind) => {
          if (kind === "error") toast.error(msg);
          else toast.info(msg);
        }}
      />

      {/* BYOK API-Key Settings Modal */}
      <BYOKModal
        isOpen={isBYOKModalOpen}
        onClose={() => setIsBYOKModalOpen(false)}
        agents={agents}
        initialProvider={activeAgent?.provider ?? null}
        onKeysChanged={() => void fetchByokKeys()}
      />

      {/* Session Viewer Modal */}
      <Dialog
        open={sessionViewer.open}
        onOpenChange={(open) => setSessionViewer((prev) => ({ ...prev, open }))}
      >
        <DialogContent className="studio-theme max-w-2xl max-h-[80vh] flex flex-col bg-white text-slate-900 border-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              {sessionViewer.title || "AI Session Details"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {sessionViewer.session
                ? `${sessionViewer.session.type} · ${sessionViewer.session.time} · ${sessionViewer.session.durationSec}s · ${sessionViewer.session.model}${
                    sessionViewer.session.type === "Agent"
                      ? sessionViewer.session.boardChanged
                        ? " · Board updated"
                        : " · No board change"
                      : ""
                  }`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto space-y-3 py-2">
            {sessionViewer.loading ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading session transcript…
              </div>
            ) : sessionViewer.messages.length > 0 ? (
              sessionViewer.messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg p-3 text-xs leading-relaxed ${
                    m.message_type === "user"
                      ? "bg-slate-100 text-slate-900 ml-8"
                      : "bg-[#EEF3FC]/60 border border-[#BFD0F2] text-slate-800 mr-4"
                  }`}
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    {m.message_type === "user" ? "You" : "AI Mentor"}
                  </div>
                  <div className="whitespace-pre-wrap">{m.content}</div>
                </div>
              ))
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                Session recorded at {sessionViewer.session?.time} using {sessionViewer.session?.model}.
                {sessionViewer.session?.type === "Agent" && !sessionViewer.session?.boardChanged
                  ? " The Agent run did not modify the board."
                  : ""}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSessionViewer((prev) => ({ ...prev, open: false }))}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Clear Architecture Board Dialog */}
      <AlertDialog open={showClearBoardDialog} onOpenChange={setShowClearBoardDialog}>
        <AlertDialogContent className="studio-theme bg-white text-slate-900 border-slate-200">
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
        <AlertDialogContent className="studio-theme bg-white text-slate-900 border-slate-200">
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
        redirectPath={
          typeof window !== "undefined"
            ? window.location.pathname + window.location.search
            : "/system-design-studio"
        }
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
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-2">
            <div className="font-medium text-slate-500 text-[11px] uppercase tracking-wider">
              Files generated & pushed
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
              <div className="flex items-center gap-1.5 text-slate-700">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400 shrink-0" />
                <span className="truncate">high_level_design.json</span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-700">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400 shrink-0" />
                <span className="truncate">sequence_diagram.mmd</span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-700">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400 shrink-0" />
                <span className="truncate">db_schema.dbml</span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-700">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400 shrink-0" />
                <span className="truncate">rest_api.json</span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-700">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400 shrink-0" />
                <span className="truncate">README.md</span>
              </div>
              {Object.keys(sessionPlanFiles).length + Object.keys(customFiles).length > 0 && (
                <div className="flex items-center gap-1.5 text-slate-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-400 shrink-0" />
                  <span className="truncate">
                    {Object.keys(sessionPlanFiles).length + Object.keys(customFiles).length} plan/custom file(s)
                  </span>
                </div>
              )}
            </div>
            <div className="text-[10px] text-slate-500 border-t border-slate-200 pt-1.5 mt-1.5">
              Archived under{" "}
              <code className="bg-slate-100 px-1 py-0.5 rounded text-[10px] text-slate-700">
                designs/{ticketData?.ticket_slug || ticketId || currentProjectName || "sd-spec"}/
              </code>
            </div>
          </div>
        }
      />

      {/* Reset Progress Dialog */}
      <AlertDialog open={showResetProgressDialog} onOpenChange={setShowResetProgressDialog}>
        <AlertDialogContent className="studio-theme bg-white text-slate-900 border-slate-200">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/25 p-4 animate-in fade-in duration-150">
          <div className="studio-theme relative w-full max-w-xl bg-white text-slate-900 border border-slate-200 rounded-xl shadow-sm flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-500 flex items-center justify-center">
                  {projectModalTab === "existing" ? (
                    <FolderKanban className="w-4 h-4" />
                  ) : projectModalTab === "git" ? (
                    <Github className="w-4 h-4" />
                  ) : (
                    <Boxes className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {projectModalTab === "existing"
                      ? "Existing Projects"
                      : projectModalTab === "git"
                        ? "New Git Project"
                        : "Create New Project"}
                  </h2>
                  <p className="text-xs text-slate-500">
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
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(projectModalTab === "new" || projectModalTab === "git") && user && !isGithubConnected ? (
              <div className="p-6 space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-600 flex items-center justify-center shrink-0">
                      <Github className="w-4 h-4" />
                    </div>
                    <div className="text-xs space-y-1">
                      <p className="font-semibold text-slate-900">Connect GitHub to create or clone projects</p>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Every System Design Studio project is backed by a GitHub repository. Connect your GitHub account first to create a new repository or clone an existing one.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/80">
                    <button
                      type="button"
                      onClick={() => setIsProjectModalOpen(false)}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConnectGithubForProject}
                      className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Github className="w-3.5 h-3.5" />
                      <span>Connect GitHub</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : projectModalTab === "git" ? (
              <div className="flex flex-col">
                <div className="p-6 space-y-5">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex p-1 rounded-lg bg-slate-100 border border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => {
                            setProjectModalTab("new");
                            setProjectError("");
                          }}
                          className="px-3 py-1.5 rounded-md text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                        >
                          Create New
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setProjectModalTab("git");
                            setProjectError("");
                          }}
                          className="px-3 py-1.5 rounded-md text-xs font-semibold bg-white text-[#3B6FD4] shadow-xs border border-slate-200/80 cursor-pointer"
                        >
                          Clone Existing
                        </button>
                      </div>
                      {user && isGithubConnected && (
                        <span className="px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-600 truncate max-w-[160px]">
                          @{user?.github_username || (user as any)?.username}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-800 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1">
                        <span>{gitRepoInputMode === "url" ? "Git Repository URL" : "Repository"}</span>
                        <span className="text-red-500 font-bold">*</span>
                        {gitRepoInputMode === "select" && connectedGithubRepos.length > 0 && (
                          <span className="ml-1 text-[10px] font-normal text-slate-400">
                            ({connectedGithubRepos.length})
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setGitRepoInputMode((m) => (m === "select" ? "url" : "select"));
                          setProjectError("");
                          if (gitRepoInputMode === "select") {
                            setGitStudioRepoUrl("");
                          } else if (connectedGithubRepos.length > 0) {
                            setGitStudioRepoUrl(connectedGithubRepos[0].url);
                            setGitStudioBranch(connectedGithubRepos[0].default_branch || "main");
                          }
                        }}
                        className="text-[11px] text-[#3B6FD4] hover:text-[#2E5BC0] hover:underline font-medium cursor-pointer"
                      >
                        {gitRepoInputMode === "select" ? "Or enter URL" : "Choose from account"}
                      </button>
                    </label>

                    {gitRepoInputMode === "url" ? (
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
                        className={`w-full h-9 px-3 text-xs bg-white border rounded-lg focus:outline-none focus:ring-2 text-slate-900 placeholder:text-slate-400 transition-all font-mono ${projectError
                          ? "border-red-400 focus:ring-red-100 bg-red-50/40"
                          : "border-slate-200 focus:ring-[#3B6FD4]/20 focus:border-[#3B6FD4]"
                          }`}
                        autoFocus
                      />
                    ) : isLoadingGithubRepos ? (
                      <div className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-500 flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B6FD4]" />
                        <span>Loading repositories...</span>
                      </div>
                    ) : githubReposError ? (
                      <div className="w-full px-3 py-2.5 text-xs bg-red-50 border border-red-200 rounded-lg text-red-600 flex items-center justify-between gap-2">
                        <span className="truncate">{githubReposError}</span>
                        <button
                          type="button"
                          onClick={() => void fetchConnectedGithubRepos()}
                          className="shrink-0 text-[11px] font-medium text-red-700 hover:underline cursor-pointer"
                        >
                          Retry
                        </button>
                      </div>
                    ) : connectedGithubRepos.length === 0 ? (
                      <div className="w-full px-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-500 leading-relaxed">
                        No repositories found on your connected GitHub account.{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setProjectModalTab("new");
                            setProjectError("");
                          }}
                          className="text-[#3B6FD4] font-medium hover:underline cursor-pointer"
                        >
                          Create a new repo
                        </button>{" "}
                        or{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setGitRepoInputMode("url");
                            setGitStudioRepoUrl("");
                            setProjectError("");
                          }}
                          className="text-[#3B6FD4] font-medium hover:underline cursor-pointer"
                        >
                          enter a URL
                        </button>
                        .
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <select
                            value={gitStudioRepoUrl}
                            onChange={(e) => {
                              const selectedUrl = e.target.value;
                              if (selectedUrl === "__custom_url__") {
                                setGitRepoInputMode("url");
                                setGitStudioRepoUrl("");
                                setProjectError("");
                                return;
                              }
                              setGitStudioRepoUrl(selectedUrl);
                              if (selectedUrl.trim()) setProjectError("");
                              const matched = connectedGithubRepos.find((r) => r.url === selectedUrl);
                              if (matched?.default_branch) {
                                setGitStudioBranch(matched.default_branch);
                              }
                            }}
                            className={`w-full h-9 pl-3 pr-9 appearance-none text-xs bg-white border rounded-lg focus:outline-none focus:ring-2 text-slate-900 transition-all font-mono cursor-pointer truncate ${projectError
                              ? "border-red-400 focus:ring-red-100 bg-red-50/40"
                              : "border-slate-200 focus:ring-[#3B6FD4]/20 focus:border-[#3B6FD4]"
                              }`}
                            autoFocus
                          >
                            <option value="">Select a repository...</option>
                            {connectedGithubRepos.map((repo) => (
                              <option key={repo.id || repo.full_name} value={repo.url}>
                                {repo.full_name} ({repo.private ? "Private" : "Public"})
                              </option>
                            ))}
                            <option value="__custom_url__">+ Enter custom GitHub URL...</option>
                          </select>
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        </div>
                        <button
                          type="button"
                          onClick={() => void fetchConnectedGithubRepos()}
                          disabled={isLoadingGithubRepos}
                          title="Refresh repositories"
                          aria-label="Refresh repositories"
                          className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:border-[#3B6FD4]/60 text-slate-500 hover:text-[#3B6FD4] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isLoadingGithubRepos ? "animate-spin" : ""}`} />
                        </button>
                      </div>
                    )}

                    {projectError && (
                      <p className="text-[11px] text-red-500 font-medium">{projectError}</p>
                    )}

                    {gitRepoInputMode === "select" && (() => {
                      const selectedRepo = connectedGithubRepos.find((r) => r.url === gitStudioRepoUrl);
                      if (!selectedRepo) return null;
                      return (
                        <div className="flex items-center gap-2 pt-0.5 text-[11px] text-slate-500">
                          <span className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600 font-medium">
                            {selectedRepo.private ? "Private" : "Public"}
                          </span>
                          <span className="truncate font-mono text-[10px] text-slate-400">
                            {selectedRepo.full_name}
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-800 flex items-center justify-between">
                      <span>Default Branch</span>
                      <span className="text-[10px] text-slate-400 font-normal">
                        Auto-detected from repo
                      </span>
                    </label>
                    <input
                      type="text"
                      value={gitStudioBranch}
                      onChange={(e) => setGitStudioBranch(e.target.value)}
                      placeholder="main"
                      className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#3B6FD4]/20 focus:border-[#3B6FD4] text-slate-900 font-mono transition-all"
                    />
                  </div>

                  <div className="rounded-lg bg-[#EEF3FC]/60 border border-[#3B6FD4]/20 px-3.5 py-2.5 text-[11px] text-slate-600">
                    Links this repository for version control, diffs, commits, and diagram syncing.
                  </div>
                </div>

                <div className="px-6 py-3.5 bg-slate-50/70 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsProjectModalOpen(false)}
                    className="h-8 px-3.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateGitStudioProject}
                    disabled={isGitCloning}
                    className="h-8 px-4 rounded-lg text-xs font-semibold bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white flex items-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
                  >
                    {isGitCloning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{isGitCloning ? "Cloning..." : "Clone & Open"}</span>
                  </button>
                </div>
              </div>
            ) : projectModalTab === "existing" ? (
              <div className="p-6 max-h-[50vh] overflow-y-auto space-y-3">
                {savedProjects.length === 0 ? (
                  <div className="py-12 flex flex-col items-center justify-center text-center space-y-3">
                    <div className="w-12 h-12 rounded-xl border border-slate-200 bg-slate-50 text-slate-400 flex items-center justify-center">
                      <FolderKanban className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-slate-900">No saved projects yet</h4>
                      <p className="text-xs text-slate-500 max-w-sm">
                        Create your first system design project to switch between architectures seamlessly.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setProjectModalTab("new")}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white flex items-center gap-1.5 cursor-pointer"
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
                            ? "border-[#3B6FD4] bg-[#EEF3FC]"
                            : "border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300"
                            }`}
                        >
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-xs font-semibold text-slate-900 truncate max-w-[170px]">
                                {p.name}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => handleDeleteStudioProject(p.id, e)}
                                className="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors opacity-0 group-hover:opacity-100 cursor-pointer"
                                title="Delete project"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              {p.design?.nodes?.length || 0} nodes · {p.design?.apis?.length || 0} APIs
                            </p>
                            <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                              {new Date(p.createdAt).toLocaleDateString()}
                            </p>
                          </div>

                          <div className="pt-2.5 border-t border-slate-200/70 mt-2.5 flex items-center justify-between text-[11px]">
                            <span className="text-slate-500 font-mono text-[10px]">
                              {isCurrent ? "Active Project" : "Click to load"}
                            </span>
                            <span className={`font-semibold text-xs flex items-center gap-1 ${isCurrent ? "text-emerald-600" : "text-[#3B6FD4]"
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
              <div className="flex flex-col">
                <div className="p-6 space-y-5">
                  {user && isGithubConnected && (
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex p-1 rounded-lg bg-slate-100 border border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => {
                            setProjectModalTab("new");
                            setProjectError("");
                          }}
                          className="px-3 py-1.5 rounded-md text-xs font-semibold bg-white text-[#3B6FD4] shadow-xs border border-slate-200/80 cursor-pointer"
                        >
                          Create New
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setProjectModalTab("git");
                            setProjectError("");
                          }}
                          className="px-3 py-1.5 rounded-md text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                        >
                          Clone Existing
                        </button>
                      </div>
                      <span className="px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-600 truncate max-w-[160px]">
                        @{user?.github_username || (user as any)?.username}
                      </span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-800 flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <span>Repository / Project Name</span>
                        <span className="text-red-500 font-bold">*</span>
                      </span>
                      <span className="text-[10px] text-slate-400 font-normal">
                        New GitHub repository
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
                        if (e.key === "Enter" && !isCreatingRepoProject) {
                          e.preventDefault();
                          void handleCreateNewStudioProject();
                        }
                      }}
                      placeholder="e.g. ecommerce-order-platform"
                      className={`w-full h-9 px-3 text-xs font-mono bg-white border rounded-lg focus:outline-none focus:ring-2 text-slate-900 placeholder:text-slate-400 transition-all ${projectError
                        ? "border-red-400 focus:ring-red-100 bg-red-50/40"
                        : "border-slate-200 focus:ring-[#3B6FD4]/20 focus:border-[#3B6FD4]"
                        }`}
                      autoFocus
                    />
                    {projectError && (
                      <p className="text-[11px] text-red-500 font-medium">{projectError}</p>
                    )}
                  </div>

                  {user && isGithubConnected && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-800">Visibility</label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setNewRepoIsPrivate(true)}
                          className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                            newRepoIsPrivate
                              ? "border-[#3B6FD4] bg-[#EEF3FC] text-[#3B6FD4]"
                              : "border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                          }`}
                        >
                          <Lock className="w-3.5 h-3.5" /> Private
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewRepoIsPrivate(false)}
                          className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                            !newRepoIsPrivate
                              ? "border-[#3B6FD4] bg-[#EEF3FC] text-[#3B6FD4]"
                              : "border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                          }`}
                        >
                          <Globe className="w-3.5 h-3.5" /> Public
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="rounded-lg bg-[#EEF3FC]/60 border border-[#3B6FD4]/20 px-3.5 py-2.5 text-[11px] text-slate-600">
                    Creates a new GitHub repository and initializes your architecture workspace.
                  </div>
                </div>

                <div className="px-6 py-3.5 bg-slate-50/70 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsProjectModalOpen(false)}
                    className="h-8 px-3.5 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isCreatingRepoProject}
                    onClick={() => void handleCreateNewStudioProject()}
                    className="h-8 px-4 rounded-lg text-xs font-semibold bg-[#3B6FD4] hover:bg-[#2E5BC0] text-white flex items-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
                  >
                    {isCreatingRepoProject && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{isCreatingRepoProject ? "Creating Repo..." : "Create & Open"}</span>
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

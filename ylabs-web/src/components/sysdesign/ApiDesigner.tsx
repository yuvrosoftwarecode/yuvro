import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ExamplesButton } from "@/components/sysdesign/ExamplesButton";

export type ApiEndpoint = { id: string; method: string; path: string; summary?: string; request?: string; status?: string; response?: string };
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const METHOD_CLS: Record<string, string> = {
  GET: "bg-[#EEF3FC] text-[#3B6FD4]", POST: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  PUT: "bg-[#EEF3FC] text-[#3B6FD4]", PATCH: "bg-[#EEF3FC] text-[#3B6FD4]",
  DELETE: "bg-red-500/15 text-red-600 dark:text-red-400",
};
export const MethodBadge = ({ m }: { m: string }) => <span className={`inline-block w-14 shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-[10px] font-bold ${METHOD_CLS[m] ?? "bg-muted"}`}>{m}</span>;

function jsonError(s?: string) {
  if (!s?.trim()) return "";
  try { JSON.parse(s); return ""; } catch { return "Not valid JSON (allowed, but check it)"; }
}

/** Read-only API reference view. */
export function ApiDocs({ apis }: { apis: ApiEndpoint[] }) {
  if (!apis.length) return <div className="grid h-full place-items-center bg-slate-50 text-sm text-slate-500">No endpoints yet.</div>;
  return (
    <div className="h-full space-y-3 overflow-auto bg-slate-50 p-4 text-slate-900">
      {apis.map(a => (
        <div key={a.id} className="rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2"><MethodBadge m={a.method} /><code className="font-mono text-xs text-slate-900">{a.path}</code><span className="ml-2 truncate text-xs text-slate-500">{a.summary}</span></div>
          <div className="grid gap-2 p-3 md:grid-cols-2">
            <div><div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Request</div><pre className="overflow-auto rounded bg-slate-50 border border-slate-200 p-2 font-mono text-[11px] text-slate-900">{a.request?.trim() || "—"}</pre></div>
            <div><div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Response {a.status && `· ${a.status}`}</div><pre className="overflow-auto rounded bg-slate-50 border border-slate-200 p-2 font-mono text-[11px] text-slate-900">{a.response?.trim() || "—"}</pre></div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ApiDesigner({ apis, setApis, onOpenExamples }: {
  apis: ApiEndpoint[];
  setApis: (f: (a: ApiEndpoint[]) => ApiEndpoint[]) => void;
  onOpenExamples?: () => void;
}) {
  const [selId, setSelId] = useState<string | null>(apis[0]?.id ?? null);
  const [listWidth, setListWidth] = useState(296);
  const sel = apis.find(a => a.id === selId) ?? apis[0];
  const upd = (patch: Partial<ApiEndpoint>) => sel && setApis(as => as.map(a => a.id === sel.id ? { ...a, ...patch } : a));
  const add = () => { const id = `api${Date.now()}`; setApis(as => [...as, { id, method: "GET", path: "/api/v1/", summary: "", status: "200 OK" }]); setSelId(id); };
  const field = "w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 outline-none focus:border-[#5E7DD5]";
  const code = "min-h-[120px] w-full flex-1 resize-none rounded-md border border-slate-200 bg-white p-2 font-mono text-[12px] text-slate-900 outline-none focus:border-[#5E7DD5]";

  const onResizeList = (e: { preventDefault: () => void; clientX: number }) => {
    e.preventDefault();
    const startX = e.clientX;
    const init = listWidth;
    const onMove = (ev: PointerEvent) => {
      setListWidth(Math.max(230, Math.min(460, Math.round(init + (ev.clientX - startX)))));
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
    <div className="flex h-full min-h-0 bg-slate-50 text-slate-900">
      <aside style={{ width: listWidth }} className="flex min-h-0 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2 text-[11px] text-slate-500 gap-1.5">
          <span className="truncate">{apis.length} endpoints</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenExamples && <ExamplesButton onClick={onOpenExamples} triggerKey="api" />}
            <Button size="sm" variant="outline" className="h-7 px-2 text-xs bg-white text-slate-700 border-slate-200 hover:bg-slate-50" onClick={add}><Plus className="h-3 w-3" />Add</Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {!apis.length && <p className="p-2 text-xs text-slate-500">No endpoints. Click <b>Add</b>, or open <b>Examples</b>.</p>}
          {apis.map(a => (
            <button key={a.id} onClick={() => setSelId(a.id)} className={`mb-1 flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left ${sel?.id === a.id ? "border-[#5E7DD5] bg-[#EEF3FC]" : "border-slate-200 hover:bg-slate-50"}`}>
              <MethodBadge m={a.method} /><span className="truncate font-mono text-[11px] text-slate-900">{a.path || "/"}</span>
            </button>
          ))}
        </div>
      </aside>
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={onResizeList}
        className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#3B6FD4]/50"
        title="Drag to resize endpoints list"
      />
      <div className="flex min-w-0 flex-1 flex-col bg-slate-50">
      {sel ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          <div className="flex gap-2">
            <select value={sel.method} onChange={e => upd({ method: e.target.value })} className={`${field} w-28 font-mono font-semibold`}>
              {METHODS.map(m => <option key={m} value={m} className="bg-white text-slate-900">{m}</option>)}
            </select>
            <input value={sel.path} onChange={e => upd({ path: e.target.value })} placeholder="/api/v1/resource/{id}" className={`${field} font-mono`} />
            <Button variant="outline" size="sm" className="text-red-600 border-slate-200 bg-white hover:bg-red-50" onClick={() => { setApis(as => as.filter(a => a.id !== sel.id)); setSelId(null); }} aria-label="Delete endpoint"><Trash2 className="h-3.5 w-3.5" /></Button>
          </div>
          <input value={sel.summary ?? ""} onChange={e => upd({ summary: e.target.value })} placeholder="Summary, e.g. Create a short URL" className={field} />
          <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-2">
            <div className="flex min-h-0 flex-col gap-1">
              <div className="text-[11px] text-slate-500">Request body / query <span className="opacity-70">(optional)</span></div>
              <textarea value={sel.request ?? ""} onChange={e => upd({ request: e.target.value })} spellCheck={false} placeholder={'{\n  "field": "value"\n}'} className={code} />
              {jsonError(sel.request) && <div className="text-[10px] text-slate-500">{jsonError(sel.request)}</div>}
            </div>
            <div className="flex min-h-0 flex-col gap-1">
              <div className="flex items-center gap-2 text-[11px] text-slate-500">Response <span className="opacity-70">(optional)</span>
                <input value={sel.status ?? ""} onChange={e => upd({ status: e.target.value })} placeholder="200 OK" className="ml-auto w-28 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-900 outline-none" />
              </div>
              <textarea value={sel.response ?? ""} onChange={e => upd({ response: e.target.value })} spellCheck={false} placeholder={'{\n  "id": 1\n}'} className={code} />
              {jsonError(sel.response) && <div className="text-[10px] text-slate-500">{jsonError(sel.response)}</div>}
            </div>
          </div>
        </div>
      ) : <div className="grid flex-1 place-items-center text-sm text-slate-500">Add an endpoint to start designing your REST API.</div>}
      </div>
    </div>
  );
}

import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Download,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cleanDescription, type EvaluationContext, type EvaluationReport } from "@/lib/evaluation";

const marks = (n?: number | null) => (typeof n === "number" && !isNaN(n) ? Number(n.toFixed(2)) : 0);

export interface EvaluationDrawerProps {
  report: EvaluationReport | null;
  open: boolean;
  onClose: () => void;
  loading?: boolean;
  context?: EvaluationContext;
  onSubmit?: () => void;
  submitting?: boolean;
}

export function EvaluationDrawer({
  report,
  open,
  onClose,
  loading = false,
  context: fallbackContext,
  onSubmit,
  submitting = false,
}: EvaluationDrawerProps) {
  const context = report?.context || fallbackContext;

  const download = () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${report.context.ticketId}-evaluation.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const strengths = report ? report.checks.filter(c => c.status === "passed") : [];
  const improvements = report ? report.checks.filter(c => c.status === "failed") : [];
  const isPassed = report ? report.completion >= 70 : false;
  const cleanScenario = context?.description ? cleanDescription(context.description) : "";

  return (
    <Sheet open={open} onOpenChange={v => { if (!v && !loading) onClose(); }}>
      <SheetContent
        side="right"
        overlayClassName="z-[65] bg-slate-900/15"
        className="z-[70] flex h-dvh w-full flex-col gap-0 overflow-visible !border-0 bg-transparent p-0 shadow-none sm:w-[45vw] sm:max-w-none ease-[cubic-bezier(0.22,1,0.36,1)] data-[state=open]:duration-[450ms] data-[state=closed]:duration-300 motion-reduce:animate-none motion-reduce:transition-none"
      >
        <div className="studio-theme mentor-glow-panel relative flex h-full w-full flex-col overflow-hidden bg-[#F4F8FF] text-slate-900">
          <span aria-hidden="true" className="mentor-glow-beam" />
          {/* Header */}
          <header className="shrink-0 border-b border-[#E2EBFC] px-5 py-5 pr-12 bg-transparent">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="size-4 text-[#5E7DD5]" />
              <SheetTitle className="text-base font-semibold text-slate-900">Ticket Evaluation</SheetTitle>
            </div>
            {context && (
              <>
                <SheetDescription className="mt-1.5 text-xs text-slate-500">
                  {context.project}
                  {context.sprint ? ` / ${context.sprint}` : ""}
                </SheetDescription>
                <p className="mt-1.5 text-sm font-medium text-slate-900">{context.title}</p>
              </>
            )}

          {loading ? (
            <div className="mt-2.5 flex items-center gap-2 text-xs text-[#3B6FD4]">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#5E7DD5] opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#3B6FD4]"></span>
              </span>
              <span className="font-medium">Evaluating architecture with AI…</span>
            </div>
          ) : report ? (
            <div className="mt-2.5 inline-flex items-center gap-1.5 text-xs">
              <span
                className={`size-2 rounded-full ${
                  isPassed ? "bg-emerald-500" : "bg-[#5E7DD5]"
                }`}
              />
              <span
                className={`font-semibold ${
                  isPassed ? "text-emerald-700" : "text-[#3B6FD4]"
                }`}
              >
                {report.status} ({report.completion}%)
              </span>
            </div>
          ) : null}
        </header>

        {/* Body */}
        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center space-y-6 animate-in fade-in duration-200">
            {/* Blinking Yuvro Logo */}
            <div className="relative">
              <div className="h-24 w-24 rounded-3xl bg-white border-2 border-[#C8D8F8] flex items-center justify-center shadow-lg p-4 animate-pulse">
                <img src="/logo.png" alt="Yuvro" className="h-full w-full object-contain" />
              </div>
              <span className="absolute -bottom-1 -right-1 flex h-5 w-5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#5E7DD5] opacity-75"></span>
                <span className="relative inline-flex rounded-full h-5 w-5 bg-[#3B6FD4] border-2 border-white"></span>
              </span>
            </div>

            <div className="space-y-2 max-w-sm">
              <h3 className="text-base font-semibold text-slate-900">Evaluating Architecture with AI…</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                DeepSeek AI is analyzing your High-Level Design, Sequence Flows, Database Schema, and REST APIs against ticket requirements.
              </p>
            </div>

            {/* Analysis Pipeline Step Pulses */}
            <div className="w-full max-w-xs space-y-2 pt-2 text-[11px] text-slate-600 text-left">
              <div className="flex items-center gap-2.5 rounded-lg border border-[#DCE7FA] bg-white px-3 py-2 animate-pulse">
                <span className="h-2 w-2 rounded-full bg-[#5E7DD5] shrink-0" />
                <span>Checking architectural nodes &amp; component routing…</span>
              </div>
              <div
                className="flex items-center gap-2.5 rounded-lg border border-[#DCE7FA] bg-white px-3 py-2 animate-pulse"
                style={{ animationDelay: "200ms" }}
              >
                <span className="h-2 w-2 rounded-full bg-[#5E7DD5] shrink-0" />
                <span>Validating database models &amp; caching layers…</span>
              </div>
              <div
                className="flex items-center gap-2.5 rounded-lg border border-[#DCE7FA] bg-white px-3 py-2 animate-pulse"
                style={{ animationDelay: "400ms" }}
              >
                <span className="h-2 w-2 rounded-full bg-[#5E7DD5] shrink-0" />
                <span>Scoring acceptance criteria &amp; architectural trade-offs…</span>
              </div>
            </div>
          </div>
        ) : report ? (
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
            {/* Overall Score */}
            <section className="space-y-4 border-b border-[#E2EBFC] pb-5">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                    Overall score
                  </p>
                  <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">
                    {report.score === null
                      ? "Awaiting review"
                      : `${marks(report.score)} / ${marks(report.maxMarks)}`}
                    <span className="ml-1 text-xs font-normal text-slate-500">
                      {report.score === null ? "" : "pts"}
                    </span>
                  </p>
                </div>
                <div className="text-right">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      isPassed
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : "bg-[#EEF3FC] text-[#3B6FD4] border border-[#BFD0F2]"
                    }`}
                  >
                    {report.completion}% verified
                  </span>
                </div>
              </div>

              {/* 3-Column Stats Box */}
              <div className="grid grid-cols-3 divide-x divide-slate-200 border border-slate-200 py-3 bg-white rounded-xl">
                <div className="text-center">
                  <p className="text-xl font-bold tabular-nums text-emerald-600">
                    {report.passed}
                  </p>
                  <p className="text-[11px] text-slate-500 font-medium">Passed</p>
                </div>
                <div className="text-center">
                  <p className="text-xl font-bold tabular-nums text-rose-600">
                    {report.failed}
                  </p>
                  <p className="text-[11px] text-slate-500 font-medium">Needs Work</p>
                </div>
                <div className="text-center">
                  <p className="text-xl font-bold tabular-nums text-slate-900">
                    {report.checks.length}
                  </p>
                  <p className="text-[11px] text-slate-500 font-medium">Total Checks</p>
                </div>
              </div>

              {/* Clean Scenario (no raw markdown dump) */}
              {cleanScenario && (
                <p className="text-xs leading-relaxed text-slate-600">{cleanScenario}</p>
              )}

              {/* Architecture Deliverables Metrics */}
              {report.metrics && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-900">{report.metrics.nodeCount}</span> Nodes
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-900">{report.metrics.edgeCount}</span> Edges
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600">
                    Sequence:{" "}
                    <span className="font-semibold text-slate-900">
                      {report.metrics.hasSequence ? "Yes" : "No"}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600">
                    Schema:{" "}
                    <span className="font-semibold text-slate-900">
                      {report.metrics.hasSchema ? "Yes" : "No"}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-900">{report.metrics.apiCount}</span> APIs
                  </span>
                </div>
              )}
            </section>

            {/* Acceptance Criteria */}
            <section className="space-y-3">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Acceptance criteria · {report.checks.length} checks
              </h2>
              <div className="space-y-2.5">
                {report.checks.map((c) => {
                  const passed = c.status === "passed";
                  return (
                    <details
                      key={c.id}
                      className="group rounded-xl border border-slate-200 bg-white transition-colors hover:border-slate-300"
                      open={!passed}
                    >
                      <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3.5 py-3 [&::-webkit-details-marker]:hidden">
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                            passed
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-rose-50 text-rose-700 border-rose-200"
                          }`}
                        >
                          {passed ? "PASSED" : "NEEDS WORK"}
                        </span>
                        <span className="min-w-0 flex-1 text-xs font-semibold leading-snug text-slate-900">
                          {c.title}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-slate-500">
                          {c.marks !== null
                            ? `${marks(c.marks)}/${marks(c.maxMarks)} pts`
                            : `${marks(c.maxMarks)} pts`}
                        </span>
                        <ChevronDown className="size-3.5 shrink-0 text-slate-500 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="space-y-2 border-t border-slate-100 px-3.5 py-3 text-xs leading-relaxed bg-[#FCFCFD]">
                        {c.description && c.description !== c.title && (
                          <p className="text-slate-600">{c.description}</p>
                        )}
                        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                            Evaluation Feedback
                          </p>
                          <p className="text-xs text-slate-800 leading-relaxed">{c.feedback}</p>
                        </div>
                      </div>
                    </details>
                  );
                })}
              </div>
            </section>

            {/* Evaluation Summary */}
            <section className="space-y-4 border-t border-[#E2EBFC] pt-4 text-xs leading-relaxed">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Evaluation summary
              </h2>

              {/* Strengths */}
              {strengths.length > 0 && (
                <div>
                  <h3 className="mb-2 font-semibold text-xs text-slate-900 flex items-center gap-1.5">
                    <CheckCircle2 className="size-3.5 text-emerald-600" />
                    <span>Strengths ({strengths.length})</span>
                  </h3>
                  <div className="space-y-1.5">
                    {strengths.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        {c.title}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Areas requiring improvement */}
              {improvements.length > 0 && (
                <div>
                  <h3 className="mb-2 font-semibold text-xs text-slate-900 flex items-center gap-1.5">
                    <AlertCircle className="size-3.5 text-[#5E7DD5]" />
                    <span>Areas Requiring Improvement ({improvements.length})</span>
                  </h3>
                  <div className="space-y-1.5">
                    {improvements.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-lg border border-[#DCE7FA] bg-white p-2.5 text-xs"
                      >
                        <p className="font-medium text-slate-900">{c.title}</p>
                        <p className="mt-1 text-slate-600 text-[11px] leading-relaxed">
                          {c.feedback}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* All criteria satisfied */}
              {report.completion >= 100 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  <p className="font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="size-4 text-emerald-600" />
                    All acceptance criteria satisfied!
                  </p>
                  <p className="mt-1 text-[11px] opacity-90">
                    Your architecture meets all requirements. You can submit your solution.
                  </p>
                </div>
              )}
            </section>
          </div>
        ) : null}

        {/* Footer */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#E2EBFC] px-4 py-3 bg-transparent">
          <Button
            variant="ghost"
            size="sm"
            onClick={download}
            disabled={!report || loading}
            className="text-xs text-slate-700 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
          >
            <Download className="size-3.5 mr-1" />
            Download report
          </Button>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={loading}
              className="text-xs bg-white border-slate-200 text-slate-700 hover:bg-[#EEF3FC] hover:text-[#3B6FD4]"
            >
              Continue working
            </Button>
            {onSubmit && report && (
              <Button
                size="sm"
                disabled={submitting || loading}
                onClick={onSubmit}
                className={`text-xs text-white ${
                  isPassed ? "bg-emerald-600 hover:bg-emerald-700" : "bg-[#5E7DD5] hover:bg-[#4F6CC4]"
                }`}
              >
                {submitting ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin mr-1" />
                    Submitting…
                  </>
                ) : (
                  <>
                    <span>{isPassed ? "Submit Solution" : "Submit"}</span>
                    <ArrowRight className="size-3.5 ml-1" />
                  </>
                )}
              </Button>
            )}
          </div>
        </footer>
        </div>
      </SheetContent>
    </Sheet>
  );
}

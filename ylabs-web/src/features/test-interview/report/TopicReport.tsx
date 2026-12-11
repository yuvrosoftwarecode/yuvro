// TEST mock interview: the learner's report, laid out as the approved report design canvas
// (Main page, Feedback & learning plan, Question analysis, Transcript, All attempts).
// Every number comes from the backend's code (Scoring Engine); this component only shows it.
import { useEffect, useState, type ReactNode } from "react";
import { fetchTopicReport } from "@/services/testMockInterviewService";

const C = {
  // The application's own theme colours (styles.css), so the report looks like the rest of Yuvro.
  bg: "var(--background)",
  card: "var(--card)",
  line: "var(--border)",
  soft: "var(--border)",
  ink: "var(--foreground)",
  muted: "var(--muted-foreground)",
  body: "var(--foreground)",
  blue: "var(--primary)",
};
const col = (s: number | null | undefined) =>
  s == null ? "#b9bfcc" : s >= 8.5 ? "#1f6b46" : s >= 6.5 ? "#2f7d55" : s >= 4.5 ? "#a8650a" : "#b8471f";
const BAND_CHIP: Record<string, { bg: string; fg: string }> = {
  strong: { bg: "#d7efdf", fg: "#134a2e" },
  meets: { bg: "#e5f4e4", fg: "#1e5a3a" },
  close: { bg: "#f9eeda", fg: "#6b4206" },
  below: { bg: "#fbebeb", fg: "#8a2c14" },
};
const RATING: Record<string, { label: string; bg: string; fg: string }> = {
  strong: { label: "Strong", bg: "#d7efdf", fg: "#134a2e" },
  correct: { label: "Correct", bg: "#e5f4e4", fg: "#1e5a3a" },
  partial: { label: "Partial", bg: "#f9eeda", fg: "#6b4206" },
  weak: { label: "Weak", bg: "#fbebeb", fg: "#8a2c14" },
  none: { label: "None", bg: "#f0efec", fg: "#3f4555" },
};
const LABELS: Record<string, string> = {
  too_short: "Too short to score",
  partial_interview: "Partial interview",
  topics_not_reached: "Topics not reached",
  stopped_early: "Stopped early",
  marking_incomplete: "Some answers are still being marked",
};
const READ_OUT =
  "Some answers sounded read out rather than explained in your own words. We haven't reduced your score, as this is for practice, but answering in your own words will prepare you better for real interviews.";

const card: React.CSSProperties = {
  background: C.card,
  border: `1px solid ${C.line}`,
  borderRadius: 14,
  padding: 24,
  display: "flex",
  flexDirection: "column",
  gap: 18,
  minWidth: 0,
};
const eyebrow = (color = C.muted): React.CSSProperties => ({ fontSize: 12, letterSpacing: "0.08em", fontWeight: 600, color });
const btn = (primary = false): React.CSSProperties => ({
  minHeight: 44,
  padding: primary ? "0 20px" : "0 16px",
  border: primary ? 0 : `1px solid ${C.line}`,
  background: primary ? C.blue : C.card,
  borderRadius: 8,
  fontWeight: primary ? 600 : 500,
  fontSize: 14,
  color: primary ? "#fff" : C.ink,
  cursor: "pointer",
});

function Bar({ score, h = 6 }: { score: number | null | undefined; h?: number }) {
  return (
    <div style={{ height: h, background: C.soft, borderRadius: 99 }}>
      {score != null ? (
        <div style={{ width: `${Math.max(2, score * 10)}%`, height: h, background: col(score), borderRadius: 99 }} />
      ) : null}
    </div>
  );
}
const fmt = (s: number | null | undefined) => (s == null ? "–" : s.toFixed(1));
const dateText = (d?: string) => {
  if (!d) return "";
  const t = new Date(`${d}Z`);
  return isNaN(t.getTime()) ? d.replace("T", " ") : t.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
};

/** Question type tags, as in the design: CORE, FOLLOW-UP 1/2, CONCEPT QUESTION 1/2, EASIER VERSION. */
function tagsFor(qs: any[]): string[] {
  let fu = 0;
  let cq = 0;
  return qs.map((q) => {
    if (q.kind === "follow_up") return `FOLLOW-UP ${++fu}`;
    if (q.kind === "concept") return `CONCEPT QUESTION ${++cq}`;
    if (q.kind === "easier") {
      cq += q.replaces && q.replaces.startsWith("q") ? 1 : 0;
      return "EASIER VERSION";
    }
    return "CORE";
  });
}

type LogLine = { who: "ai" | "me"; text: string; local?: string; hidden?: boolean; fixed?: number[][]; heard?: string };

/** The learner's line with words corrected after the interview underlined (hover shows what was heard). */
function FixedText({ m }: { m: LogLine }) {
  if (!m.fixed?.length) return <>{m.text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  m.fixed.forEach(([a, b], k) => {
    if (a < at || b > m.text.length) return;
    if (a > at) parts.push(m.text.slice(at, a));
    parts.push(
      <span key={k} title={m.heard ? `Heard as: ${m.heard}` : "Corrected after the interview"} style={{ textDecoration: "underline dotted", textUnderlineOffset: 3 }}>
        {m.text.slice(a, b)}
      </span>,
    );
    at = b;
  });
  parts.push(m.text.slice(at));
  return <>{parts}</>;
}

export function TopicReport({
  interviewId,
  sessionId,
  interviewName,
  log,
  onPractiseAgain,
  onBack,
  fallback,
}: {
  interviewId: string;
  sessionId: string;
  interviewName: string;
  log: LogLine[];
  onPractiseAgain: () => void;
  onBack: () => void;
  /** Shown when this interview has no scored topics (no blueprint). */
  fallback: ReactNode;
}) {
  const [data, setData] = useState<any | null>(null);
  const [error, setError] = useState("");
  const [slow, setSlow] = useState(false);
  const [tab, setTab] = useState<"feedback" | "questions" | "transcript" | "attempts">("feedback");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (tries: number) =>
      fetchTopicReport(interviewId, sessionId)
        .then((d) => {
          if (!alive) return;
          setData(d);
          // The end may still be saving, or the last topic still being marked: ask again.
          if (d?.status === "running" || d?.status === "scoring") {
            if (tries > 0) timer = setTimeout(() => load(tries - 1), 3000);
            else setSlow(true);
          }
        })
        .catch(() => alive && setError("Could not load your report. Please refresh the page in a moment."));
    load(70); // up to about 3.5 minutes: the last topic can take a while to mark
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [interviewId, sessionId]);

  const page = (children: ReactNode) => (
    <div id="yuvro-report" style={{ background: C.bg, color: C.ink, fontFamily: "inherit" }}>
      {/* Download PDF = print: only the report, without the site navigation, buttons or the review panel. */}
      <style>{`@media print {
        body * { visibility: hidden !important; }
        #yuvro-report, #yuvro-report * { visibility: visible !important; }
        #yuvro-report { position: absolute; left: 0; top: 0; width: 100%; }
        #yuvro-report .no-print { display: none !important; }
      }`}</style>
      <div style={{ boxSizing: "border-box", maxWidth: 1240, margin: "0 auto", padding: "32px 24px 56px", display: "flex", flexDirection: "column", gap: 24 }}>
        {children}
      </div>
    </div>
  );

  if (data?.status === "no_topics") return <>{fallback}</>;
  if (error || !data || data.status === "running" || data.status === "scoring")
    return page(
      <div style={{ ...card, alignItems: "center", textAlign: "center", padding: 48 }}>
        <div style={{ fontSize: 18, fontWeight: 600 }}>{error ? "Report not available yet" : "Preparing your report…"}</div>
        <div style={{ fontSize: 14, color: C.muted }}>
          {error || (slow ? "Your report is taking longer than usual. Please refresh this page in a minute." : "This usually takes a few seconds.")}
        </div>
      </div>
    );

  const r = data.report || {};
  // The server's transcript (background speech and unclear fragments left out, misheard words corrected) when it has
  // one; otherwise what this page recorded, without the hidden lines.
  const lines: LogLine[] = (data.transcript?.length ? data.transcript : log).filter((m: LogLine) => !m.hidden);
  const text = r.text || {};
  const topics: any[] = r.topics || [];
  const reached = topics.filter((t) => t.reached);
  const strongest = topics.find((t) => t.name === r.strongest_topic);
  const focus = topics.find((t) => t.name === r.focus_topic);
  const attemptsCount = (r.attempts || []).length + 1;
  const chip = BAND_CHIP[r.band] || { bg: "#f0efec", fg: "#3f4555" };
  const copyLink = () => {
    // A link to this exact attempt's report (only its owner can open it).
    const u = new URL(window.location.href);
    u.searchParams.set("report", "true");
    u.searchParams.set("session", sessionId);
    navigator.clipboard?.writeText(u.toString()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const tabs = (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 28, borderBottom: `1px solid ${C.line}` }}>
      {(
        [
          ["feedback", "Feedback & learning plan"],
          ["questions", "Question analysis"],
          ["transcript", "Transcript"],
          ["attempts", `All attempts (${attemptsCount})`],
        ] as const
      ).map(([k, label]) => (
        <button
          key={k}
          onClick={() => setTab(k)}
          style={{
            padding: "12px 0",
            fontSize: 16,
            fontWeight: tab === k ? 600 : 500,
            color: tab === k ? C.ink : C.muted,
            background: "none",
            border: 0,
            borderBottom: tab === k ? `3px solid ${C.blue}` : "3px solid transparent",
            cursor: "pointer",
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );

  return page(
    <>
      {/* Header */}
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: 16 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <button onClick={onBack} style={{ fontSize: 14, color: C.muted, background: "none", border: 0, padding: 0, textAlign: "left", cursor: "pointer" }}>
            ← Back to interviews
          </button>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 600, letterSpacing: "-0.01em" }}>{interviewName || r.interview}</h1>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", fontSize: 14, color: C.muted }}>
            <span>
              {r.duration_min ? `${r.duration_min} min · ` : ""}
              {dateText(r.date)}
            </span>
            <span style={{ background: "#e7f1fb", color: "#1f4f8f", borderRadius: 999, padding: "4px 10px", fontWeight: 600, fontSize: 12, letterSpacing: "0.04em" }}>
              ATTEMPT #{r.attempt}
              {r.overall != null ? ` · ${fmt(r.overall)} / 10` : ""}
            </span>
          </div>
        </div>
        <div className="no-print" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <button style={btn()} onClick={copyLink}>
            {copied ? "Link copied" : "Copy link"}
          </button>
          <button style={btn()} onClick={() => window.print()}>
            Download PDF
          </button>
          <button style={btn(true)} onClick={onPractiseAgain}>
            Practise again
          </button>
        </div>
      </div>

      {/* Score card + summary */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
        <div style={{ ...card, flex: "1 1 320px", gap: 14 }}>
          <div style={eyebrow()}>OVERALL SCORE</div>
          {r.overall != null ? (
            <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
              <span style={{ fontSize: 48, fontWeight: 600, lineHeight: 1 }}>{fmt(r.overall)}</span>
              <span style={{ fontSize: 20, color: C.muted }}>/ 10</span>
            </div>
          ) : (
            <div style={{ fontSize: 18, fontWeight: 600 }}>Not enough answers to score this interview.</div>
          )}
          <Bar score={r.overall} h={8} />
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            {r.band_label ? (
              <span style={{ background: chip.bg, color: chip.fg, borderRadius: 999, padding: "5px 12px", fontWeight: 600, fontSize: 14 }}>{r.band_label}</span>
            ) : null}
            <span style={{ fontSize: 12, color: C.muted }}>Below &lt;4.5 · Close 4.5–6.4 · Meets 6.5–8.4 · Strong 8.5+</span>
          </div>
          <div style={{ borderTop: `1px solid ${C.soft}`, paddingTop: 14, display: "flex", flexDirection: "column", gap: 10, fontSize: 14 }}>
            {r.duration_min ? (
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: C.muted }}>Duration</span>
                <span style={{ fontWeight: 600 }}>{r.duration_min} min</span>
              </div>
            ) : null}
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span style={{ color: C.muted }}>Questions answered</span>
              <span style={{ fontWeight: 600 }}>
                {r.questions_answered} of {r.questions_scored}
              </span>
            </div>
          </div>
          {(r.labels || []).length ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {r.labels.map((l: string) => (
                <span key={l} style={{ border: "1px dashed #b9bfcc", borderRadius: 999, padding: "3px 9px", fontSize: 12, color: C.muted }}>
                  {LABELS[l] || l}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div style={{ ...card, flex: "999 1 560px" }}>
          <div style={eyebrow()}>SUMMARY</div>
          {text.summary ? <p style={{ margin: 0, fontSize: 16, lineHeight: 1.7 }}>{text.summary}</p> : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
            {strongest ? (
              <div style={{ flex: "1 1 240px", background: "#eef7ef", borderRadius: 12, padding: 18, display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={eyebrow("#1e5a3a")}>STRONGEST TOPIC</div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 600, fontSize: 16 }}>
                  <span>{strongest.name}</span>
                  <span>{fmt(strongest.score)} / 10</span>
                </div>
                {text.strongest_line ? <div style={{ fontSize: 14, lineHeight: 1.5, color: C.body }}>{text.strongest_line}</div> : null}
              </div>
            ) : null}
            {focus ? (
              <div style={{ flex: "1 1 240px", background: "#fbf1e3", borderRadius: 12, padding: 18, display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={eyebrow("#7a4a0c")}>FOCUS NEXT</div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 600, fontSize: 16 }}>
                  <span>{focus.name}</span>
                  <span>{fmt(focus.score)} / 10</span>
                </div>
                {text.focus_line ? <div style={{ fontSize: 14, lineHeight: 1.5, color: C.body }}>{text.focus_line}</div> : null}
              </div>
            ) : null}
          </div>
          <button onClick={() => setTab("feedback")} style={{ fontSize: 15, fontWeight: 600, color: C.blue, background: "none", border: 0, padding: 0, textAlign: "left", cursor: "pointer" }}>
            See full feedback and your learning plan →
          </button>
        </div>
      </div>

      {/* Skills + topic scores */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
        <div style={{ ...card, flex: "1 1 480px" }}>
          <div>
            <div style={eyebrow()}>SKILLS AT A GLANCE</div>
            <div style={{ fontSize: 14, color: C.muted }}>Five views of the same answers</div>
          </div>
          {(r.skills || []).map((s: any) => (
            <div key={s.area} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 15, fontWeight: 600 }}>
                <span>{s.label}</span>
                <span style={{ color: s.measured ? C.ink : C.muted, fontWeight: s.measured ? 600 : 400 }}>
                  {s.measured ? `${fmt(s.score)} / 10` : "Not measured this time"}
                </span>
              </div>
              {s.measured ? <Bar score={s.score} /> : null}
              <div style={{ fontSize: 13, color: C.muted }}>{s.meaning}</div>
            </div>
          ))}
          <div style={{ fontSize: 12, color: C.muted, borderTop: `1px solid ${C.soft}`, paddingTop: 12 }}>
            Worked out from the same marks as your overall score. They never change it. Communication is never about accent, grammar or fluency.
          </div>
        </div>
        <div style={{ ...card, flex: "1 1 480px" }}>
          <div>
            <div style={eyebrow()}>TOPIC SCORES</div>
            <div style={{ fontSize: 14, color: C.muted }}>The {topics.length} topics for your level, scored out of 10</div>
          </div>
          {topics.map((t) => (
            <div key={t.name} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, fontSize: 15 }}>
                <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 600 }}>{t.name}</span>
                  <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.05em", color: "#4a5266", background: "#f0efec", borderRadius: 6, padding: "2px 6px" }}>
                    {String(t.type || "").toUpperCase()}
                  </span>
                </span>
                <span style={{ fontWeight: 600, whiteSpace: "nowrap", color: t.reached ? C.ink : C.muted }}>{t.reached ? `${fmt(t.score)} / 10` : "Not reached"}</span>
              </div>
              {t.reached ? <Bar score={t.score} /> : null}
              {t.feedback?.note ? <div style={{ fontSize: 13, color: C.muted }}>{t.feedback.note}</div> : null}
            </div>
          ))}
          <div style={{ fontSize: 12, color: C.muted, borderTop: `1px solid ${C.soft}`, paddingTop: 12 }}>
            A topic not reached shows "Not reached" instead of a score and is left out of the total.
          </div>
        </div>
      </div>

      {r.read_out_note ? (
        <div style={{ background: C.card, border: "1px dashed #c9ceda", borderRadius: 14, padding: "20px 24px", fontSize: 15, lineHeight: 1.55 }}>{READ_OUT}</div>
      ) : null}

      {tabs}

      {/* Feedback & learning plan */}
      {tab === "feedback" ? (
        <>
          {r.progress ? (
            <div style={{ ...card, gap: 20 }}>
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
                <div>
                  <div style={eyebrow()}>YOUR PROGRESS · SINCE YOUR LAST ATTEMPT</div>
                  <div style={{ fontSize: 14, color: C.muted }}>Compared with your earlier attempts at the same level</div>
                </div>
                {r.progress.previous_overall != null && r.overall != null ? (
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
                    <span style={{ fontSize: 18, color: C.muted }}>{fmt(r.progress.previous_overall)}</span>
                    <span style={{ fontSize: 18, color: C.muted }}>→</span>
                    <span style={{ fontSize: 24, fontWeight: 600 }}>{fmt(r.overall)}</span>
                    {(() => {
                      const d = Math.round((r.overall - r.progress.previous_overall) * 10) / 10;
                      const up = d > 0;
                      return d === 0 ? null : (
                        <span style={{ background: up ? "#e5f4e4" : "#fbebeb", color: up ? "#1e5a3a" : "#8a2c14", borderRadius: 999, padding: "3px 10px", fontWeight: 600, fontSize: 13 }}>
                          {up ? "up" : "down"} {Math.abs(d).toFixed(1)}
                        </span>
                      );
                    })()}
                  </div>
                ) : null}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
                {[
                  ["improved", "IMPROVED", "#eef7ef", "#1e5a3a"],
                  ["dropped", "DROPPED", "#fbf1e3", "#7a4a0c"],
                ].map(([kind, title, bg, fg]) => {
                  const items = r.progress.topics.filter((c: any) => c.change === kind);
                  const same = r.progress.topics.some((c: any) => c.change === "same");
                  if (!items.length && (kind === "improved" || !same)) return null; // nothing to show in this box
                  return (
                    <div key={kind} style={{ background: bg, borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={eyebrow(fg)}>{title}</div>
                      {items.length ? (
                        items.map((c: any) => (
                          <div key={c.topic} style={{ fontSize: 14, lineHeight: 1.5 }}>
                            <span style={{ fontWeight: 600 }}>
                              {c.topic} {fmt(c.before)} → {fmt(c.now)}
                            </span>
                          </div>
                        ))
                      ) : (
                        <div style={{ fontSize: 14, color: C.muted }}>None this time</div>
                      )}
                      {kind === "dropped" && r.progress.topics.some((c: any) => c.change === "same") ? (
                        <div style={{ fontSize: 13, color: C.muted }}>
                          About the same (within 0.5): {r.progress.topics.filter((c: any) => c.change === "same").map((c: any) => c.topic).join(", ")}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
            <div style={{ ...card, flex: "1 1 480px", gap: 16 }}>
              <div style={eyebrow("#1e5a3a")}>WHAT YOU DID WELL</div>
              {(text.did_well || []).length ? (
                text.did_well.map((w: any, i: number) => (
                  <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 14, borderBottom: `1px solid ${C.soft}` }}>
                    <div style={{ fontWeight: 600, fontSize: 15 }}>{w.title}</div>
                    <div style={{ fontSize: 14, lineHeight: 1.5, color: C.body }}>{w.text}</div>
                    {w.quote ? <div style={{ fontSize: 13, color: C.muted, fontStyle: "italic" }}>You said: "{w.quote}"</div> : null}
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 14, color: C.muted }}>You were honest about what you don't know yet; that is the right start.</div>
              )}
            </div>
            <div style={{ ...card, flex: "1 1 480px", gap: 16 }}>
              <div style={eyebrow("#7a4a0c")}>WHAT TO IMPROVE</div>
              {(text.to_improve || []).map((f: any, i: number) => (
                <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 14, borderBottom: `1px solid ${C.soft}` }}>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{f.title}</div>
                  <div style={{ fontSize: 14, lineHeight: 1.5, color: C.body }}>{f.text}</div>
                  {f.good_answer ? <div style={{ fontSize: 13, color: C.muted }}>A good answer: {f.good_answer}</div> : null}
                </div>
              ))}
            </div>
          </div>

          <div style={card}>
            <div>
              <div style={eyebrow()}>TOPIC BY TOPIC</div>
              <div style={{ fontSize: 14, color: C.muted }}>Every line below comes from your marks and your own words</div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 16 }}>
              {topics.map((t) => (
                <div key={t.name} style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 16 }}>{t.name}</span>
                    <span style={{ fontWeight: 600, whiteSpace: "nowrap", color: t.reached ? col(t.score) : C.muted }}>{t.reached ? `${fmt(t.score)} / 10` : "Not reached"}</span>
                  </div>
                  {t.reached ? (
                    <>
                      <Bar score={t.score} />
                      {t.feedback?.did_well ? (
                        <div style={{ fontSize: 14, lineHeight: 1.5 }}>
                          <span style={{ fontWeight: 600, color: "#1e5a3a" }}>Did well: </span>
                          {t.feedback.did_well}
                        </div>
                      ) : null}
                      {t.feedback?.missed ? (
                        <div style={{ fontSize: 14, lineHeight: 1.5 }}>
                          <span style={{ fontWeight: 600, color: "#7a4a0c" }}>Missed: </span>
                          {t.feedback.missed}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  <div style={{ fontSize: 12, color: C.muted }}>
                    {t.type === "concept" ? "Concept" : "Scenario"} · {(t.questions || []).length} question{(t.questions || []).length === 1 ? "" : "s"}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={card}>
            <div>
              <div style={eyebrow()}>YOUR LEARNING PLAN</div>
              <div style={{ fontSize: 14, color: C.muted }}>Weakest topic first, from the points you missed today.</div>
            </div>
            {(text.plan || []).map((p: any, i: number) => (
              <div key={i} style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
                <div style={{ flex: "none", width: 32, height: 32, borderRadius: 99, background: "#e7f1fb", color: "#1f4f8f", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  {i + 1}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{p.title}</div>
                  <div style={{ fontSize: 14, lineHeight: 1.5, color: C.body }}>{p.text}</div>
                  {p.from ? <div style={{ fontSize: 13, color: C.muted }}>From: {p.from}</div> : null}
                </div>
              </div>
            ))}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", borderTop: `1px solid ${C.soft}`, paddingTop: 16 }}>
              <button style={btn(true)} onClick={onPractiseAgain}>
                Practise again
              </button>
              <span style={{ fontSize: 13, color: C.muted }}>New scenarios each attempt, same level and topics, so your scores stay comparable.</span>
            </div>
          </div>
        </>
      ) : null}

      {/* Question analysis */}
      {tab === "questions" ? (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", fontSize: 13, color: C.muted }}>
            <span>Ratings:</span>
            {(["strong", "correct", "partial", "weak", "none"] as const).map((k) => (
              <span key={k} style={{ background: RATING[k].bg, color: RATING[k].fg, borderRadius: 999, padding: "3px 10px", fontWeight: 600 }}>
                {RATING[k].label} {{ strong: 5, correct: 3.5, partial: 2, weak: 0, none: 0 }[k]}
              </span>
            ))}
            <span>points out of 5 per question (easier version: at most 2)</span>
          </div>
          <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 14, padding: "16px 22px", display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontWeight: 600 }}>Warm-up: introduction and projects</span>
            <span style={{ fontSize: 13, color: C.muted }}>Not scored. Used only to set your level and framework.</span>
          </div>
          {topics.map((t, ti) => {
            const qs: any[] = t.questions || [];
            const tags = tagsFor(qs);
            return (
              <div key={t.name} style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 14, overflow: "hidden" }}>
                <div style={{ padding: "18px 24px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", background: "#fafbfd", borderBottom: qs.length ? `1px solid ${C.line}` : 0 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                    <span style={{ fontWeight: 600, fontSize: 17 }}>
                      Topic {ti + 1} · {t.name}
                    </span>
                    {t.scenario ? <span style={{ fontSize: 13, color: C.muted }}>Scenario: {t.scenario}</span> : null}
                  </div>
                  <span style={{ fontWeight: 600, fontSize: 17, color: t.reached ? col(t.score) : C.muted }}>{t.reached ? `${fmt(t.score)} / 10` : "Not reached"}</span>
                </div>
                {qs.map((q, qi) => {
                  const id = `${t.name}:${qi}`;
                  const isOpen = !!open[id];
                  const rt = RATING[q.rating] || RATING.none;
                  return (
                    <div key={id} style={{ padding: isOpen ? "20px 24px" : "16px 24px", display: "flex", flexDirection: "column", gap: 18, borderBottom: `1px solid ${C.soft}` }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: "#4a5266", background: "#f0efec", borderRadius: 6, padding: "2px 8px" }}>{tags[qi]}</span>
                          <span style={{ fontSize: 15, fontWeight: isOpen ? 600 : 400 }}>{q.text}</span>
                        </div>
                        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
                          <span style={{ background: rt.bg, color: rt.fg, borderRadius: 999, padding: "4px 12px", fontWeight: 600, fontSize: 13 }}>
                            {rt.label} · {q.points}
                          </span>
                          <button onClick={() => setOpen((o) => ({ ...o, [id]: !isOpen }))} style={{ fontSize: 14, fontWeight: 600, color: C.blue, background: "none", border: 0, cursor: "pointer" }}>
                            {isOpen ? "Hide" : "Show"}
                          </button>
                        </div>
                      </div>
                      {isOpen ? (
                        <>
                          {q.kind === "easier" ? (
                            <div style={{ fontSize: 13, color: C.muted }}>
                              You said you didn't know the first version (or asked to move on), so you got an easier one (maximum 2 points).
                            </div>
                          ) : null}
                          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            <div style={eyebrow()}>YOUR ANSWER</div>
                            <div style={{ background: "#f1f3fa", borderRadius: 10, padding: "14px 16px", fontSize: 15, lineHeight: 1.6 }}>
                              {q.answer || (q.answer_type === "dont_know" ? "You said you didn't know, or asked to move on." : "No answer recorded.")}
                            </div>
                          </div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
                            <div style={{ flex: "1 1 340px", minWidth: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                              <div style={eyebrow("#1e5a3a")}>WHAT YOU GOT</div>
                              {(q.got || []).length ? (
                                q.got.map((g: any, k: number) => (
                                  <div key={k} style={{ fontSize: 14, lineHeight: 1.5 }}>
                                    <span style={{ fontWeight: 600 }}>
                                      {g.mark >= 1 ? "✓" : "½"} {g.point}
                                    </span>
                                    {g.quote ? (
                                      <>
                                        <br />
                                        <span style={{ color: C.muted, fontStyle: "italic" }}>"{g.quote}"</span>
                                      </>
                                    ) : null}
                                    {g.mark < 1 && g.note ? (
                                      <>
                                        <br />
                                        <span style={{ color: C.muted }}>{g.note}</span>
                                      </>
                                    ) : null}
                                  </div>
                                ))
                              ) : (
                                <div style={{ fontSize: 14, color: C.muted }}>No key point shown in this answer.</div>
                              )}
                            </div>
                            <div style={{ flex: "1 1 340px", minWidth: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                              <div style={eyebrow("#7a4a0c")}>WHAT YOU MISSED</div>
                              {!(q.missed || []).length ? <div style={{ fontSize: 14, color: C.muted }}>Nothing missed in this answer.</div> : null}
                              {(q.missed || []).map((g: any, k: number) => (
                                <div key={k} style={{ fontSize: 14, lineHeight: 1.5 }}>
                                  <span style={{ fontWeight: 600 }}>{g.depth ? "Depth (for Strong)" : `✗ ${g.point}`}</span>
                                  <br />
                                  <span style={{ color: C.muted }}>{g.depth ? g.point : g.note}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                          {(q.good_answer || []).length ? (
                            <div style={{ background: "#fafbfd", border: `1px solid ${C.soft}`, borderRadius: 10, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 6 }}>
                              <div style={eyebrow()}>A GOOD ANSWER COVERS</div>
                              <div style={{ fontSize: 14, lineHeight: 1.6 }}>{q.good_answer.join(" · ")}</div>
                            </div>
                          ) : null}
                          <div style={{ fontSize: 13, color: C.muted }}>
                            Why {rt.label}: {q.why}.
                          </div>
                        </>
                      ) : null}
                    </div>
                  );
                })}
                {t.skipped_follow_ups ? (
                  <div style={{ padding: "12px 24px", fontSize: 13, color: C.muted }}>
                    Follow-ups not asked ({t.skipped_follow_ups}), counted as 0, because the main question was not answered.
                  </div>
                ) : null}
              </div>
            );
          })}
          <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.6 }}>
            Shown per question: the question as asked, its type, rating and points, your answer, what you got with your own words as proof, what you missed, and what a good answer covers.
          </div>
        </>
      ) : null}

      {/* Transcript */}
      {tab === "transcript" ? (
        <div style={{ ...card, gap: 12 }}>
          {lines.length === 0 ? (
            <div style={{ fontSize: 14, color: C.muted }}>No conversation recorded.</div>
          ) : (
            <>
            {data.voice && (data.voice.dropped || data.voice.flagged) ? (
              <div style={{ background: "#fff8ec", border: "1px solid #f3d29a", borderRadius: 12, padding: "12px 14px", fontSize: 13, lineHeight: 1.5 }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Other voices</div>
                {data.voice.dropped ? (
                  <div>
                    {data.voice.dropped} {data.voice.dropped === 1 ? "line was" : "lines were"} not counted because {data.voice.dropped === 1 ? "it" : "they"} didn't sound like you or your lips weren't moving.
                  </div>
                ) : null}
                {data.voice.flagged ? (
                  <div>
                    {data.voice.flagged} {data.voice.flagged === 1 ? "line was" : "lines were"} counted but sounded different from your voice.
                  </div>
                ) : null}
                {(data.voice.lines || []).map((l: any, i: number) => (
                  <div key={i} style={{ color: C.muted, marginTop: 4 }}>
                    {l.action === "dropped" ? "Not counted" : "Flagged"}: "{l.text}"
                  </div>
                ))}
              </div>
            ) : null}
            {lines.some((m) => m.fixed?.length) ? (
              <div style={{ fontSize: 12, color: C.muted }}>Words with a dotted underline were misheard by speech-to-text and corrected after the interview.</div>
            ) : null}
            {lines.map((m, k) => (
              <div key={k} style={{ display: "flex", justifyContent: m.who === "ai" ? "flex-start" : "flex-end" }}>
                <div style={{ maxWidth: "75%", background: m.who === "ai" ? "#f1f3fa" : "#e7f1fb", borderRadius: 12, padding: "10px 14px", fontSize: 14, lineHeight: 1.55 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: C.muted, marginBottom: 2 }}>{m.who === "ai" ? "Alex" : "You"}</div>
                  <div style={{ whiteSpace: "pre-wrap" }}>
                    <FixedText m={m} />
                  </div>
                </div>
              </div>
            ))}
            </>
          )}
        </div>
      ) : null}

      {/* All attempts */}
      {tab === "attempts" ? (
        <div style={card}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 24, fontSize: 14 }}>
            {(() => {
              const all = [r.overall, ...(r.attempts || []).map((a: any) => a.overall)].filter((x: any) => x != null);
              return (
                <>
                  <span>
                    <span style={{ color: C.muted }}>Attempts at this level </span>
                    <b>{attemptsCount}</b>
                  </span>
                  {all.length ? (
                    <>
                      <span>
                        <span style={{ color: C.muted }}>Best </span>
                        <b>{fmt(Math.max(...all))}</b>
                      </span>
                      <span>
                        <span style={{ color: C.muted }}>Average </span>
                        <b>{fmt(all.reduce((a: number, b: number) => a + b, 0) / all.length)}</b>
                      </span>
                    </>
                  ) : null}
                </>
              );
            })()}
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", color: C.muted, fontSize: 12 }}>
                <th style={{ padding: "8px 0" }}>Attempt</th>
                <th>Date</th>
                <th>Score</th>
                <th>Band</th>
              </tr>
            </thead>
            <tbody>
              {[{ ...r, current: true }, ...(r.attempts || [])].map((a: any, i: number) => (
                <tr key={i} style={{ borderTop: `1px solid ${C.soft}`, fontWeight: a.current ? 600 : 400 }}>
                  <td style={{ padding: "10px 0" }}>
                    #{r.attempt - i}
                    {a.current ? " (current)" : ""}
                  </td>
                  <td>{dateText(a.date)}</td>
                  <td>{a.overall != null ? `${fmt(a.overall)} / 10` : "–"}</td>
                  <td>{a.band ? (BAND_CHIP[a.band] ? { strong: "Strong for level", meets: "Meets level", close: "Close to level", below: "Below level" }[a.band as "strong"] : a.band) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {reached.length === 0 ? null : (
            <div style={{ fontSize: 13, color: C.muted }}>Only attempts at the same level are compared, so the scores stay fair.</div>
          )}
        </div>
      ) : null}
    </>
  );
}

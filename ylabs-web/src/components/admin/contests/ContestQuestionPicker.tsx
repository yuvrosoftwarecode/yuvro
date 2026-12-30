import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/admin/AdminShell";
import {
  CheckCircle2,
  Circle,
  FileText,
  FlaskConical,
  Layers,
  Loader2,
  Search,
  X,
} from "lucide-react";
import {
  contestService,
  type QuestionsConfig,
  type YCodeQuestion,
} from "@/services/contestService";
import {
  getQuestionAvailabilityLabel,
  getQuestionAvailabilityBadgeClass,
} from "@/services/questionBankService";

interface ContestQuestionPickerProps {
  questionsConfig: QuestionsConfig;
  onChange: (next: QuestionsConfig) => void;
}

const QUESTION_TYPE_TABS: Array<{
  key: keyof QuestionsConfig;
  label: string;
}> = [
  { key: "lab", label: "Engineering Lab" },
  { key: "knowledge", label: "Knowledge Assessment" },
  { key: "system_design", label: "System Design" },
];

export function ContestQuestionPicker({
  questionsConfig,
  onChange,
}: ContestQuestionPickerProps) {
  const [activeType, setActiveType] = useState<keyof QuestionsConfig>("lab");
  const [search, setSearch] = useState("");
  const [courseFilter, setCourseFilter] = useState("all");
  const [formatFilter, setFormatFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [courses, setCourses] = useState<{ id: string; name?: string; title?: string }[]>([]);
  const [questions, setQuestions] = useState<YCodeQuestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [questionCache, setQuestionCache] = useState<Record<string, YCodeQuestion>>({});

  const allSelectedIds = useMemo(
    () => [
      ...(questionsConfig.lab || []),
      ...(questionsConfig.knowledge || []),
      ...(questionsConfig.system_design || []),
    ],
    [questionsConfig],
  );

  const selectedSet = useMemo(() => new Set(allSelectedIds.map(String)), [allSelectedIds]);

  useEffect(() => {
    contestService
      .getCourses()
      .then(setCourses)
      .catch(() => setCourses([]));
  }, []);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const list = await contestService.getQuestions({
          type: activeType,
          search: search.trim() || undefined,
          course:
            activeType === "knowledge" && courseFilter !== "all"
              ? courseFilter
              : undefined,
          format:
            activeType === "knowledge" && formatFilter !== "all"
              ? formatFilter
              : undefined,
          categories:
            activeType === "knowledge" && categoryFilter !== "all"
              ? categoryFilter
              : undefined,
        });
        if (!active) return;
        setQuestions(list);
        setQuestionCache((prev) => {
          const next = { ...prev };
          list.forEach((q) => {
            next[String(q.id)] = q;
          });
          return next;
        });
      } catch {
        if (active) setQuestions([]);
      } finally {
        if (active) setLoading(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [activeType, search, courseFilter, formatFilter, categoryFilter]);

  useEffect(() => {
    const missing = allSelectedIds.filter((id) => !questionCache[String(id)]);
    if (missing.length === 0) return;

    let active = true;
    Promise.all(
      missing.map((id) => contestService.getQuestionById(String(id)).catch(() => null)),
    ).then((fetched) => {
      if (!active) return;
      const updates: Record<string, YCodeQuestion> = {};
      fetched.forEach((q) => {
        if (q && q.id) updates[String(q.id)] = q;
      });
      if (Object.keys(updates).length > 0) {
        setQuestionCache((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      active = false;
    };
  }, [allSelectedIds, questionCache]);

  const resolveCategoryKey = (q: YCodeQuestion): keyof QuestionsConfig => {
    if (q.category === "lab" || q.type === "lab") return "lab";
    if (q.category === "system_design" || q.type === "system_design") return "system_design";
    if (q.category === "knowledge" || q.type === "knowledge") return "knowledge";
    return activeType;
  };

  const toggleQuestion = (q: YCodeQuestion) => {
    const idStr = String(q.id);
    const targetKey = resolveCategoryKey(q);
    const isSelected = selectedSet.has(idStr);
    if (isSelected) {
      onChange({
        lab: (questionsConfig.lab || []).filter((id) => String(id) !== idStr),
        knowledge: (questionsConfig.knowledge || []).filter((id) => String(id) !== idStr),
        system_design: (questionsConfig.system_design || []).filter((id) => String(id) !== idStr),
      });
    } else {
      onChange({
        ...questionsConfig,
        [targetKey]: [...(questionsConfig[targetKey] || []), idStr],
      });
    }
  };

  const removeSelectedId = (idStr: string) => {
    onChange({
      lab: (questionsConfig.lab || []).filter((id) => String(id) !== idStr),
      knowledge: (questionsConfig.knowledge || []).filter((id) => String(id) !== idStr),
      system_design: (questionsConfig.system_design || []).filter((id) => String(id) !== idStr),
    });
  };

  const clearAll = () => {
    onChange({
      lab: [],
      knowledge: [],
      system_design: [],
    });
  };

  const categoryLabel = (qOrKey: YCodeQuestion | string) => {
    const key =
      typeof qOrKey === "string"
        ? qOrKey
        : qOrKey.category || (qOrKey.type === "lab" || qOrKey.type === "system_design" ? qOrKey.type : "knowledge");
    switch (key) {
      case "lab":
        return "Engineering Lab";
      case "system_design":
        return "System Design";
      case "knowledge":
        return "Knowledge Assessment";
      case "mcq_single":
        return "MCQ Single";
      case "mcq_multiple":
        return "MCQ Multi";
      case "coding":
        return "Coding";
      case "descriptive":
        return "Descriptive";
      default:
        return key;
    }
  };

  const CategoryIcon = ({ q }: { q: YCodeQuestion }) => {
    const key = q.category || q.type;
    if (key === "lab") return <FlaskConical className="h-3 w-3" />;
    if (key === "system_design") return <Layers className="h-3 w-3" />;
    return <FileText className="h-3 w-3" />;
  };

  const diffTone = (d?: string) => {
    const lower = String(d || "").toLowerCase();
    if (lower === "hard") return "destructive";
    if (lower === "medium") return "warning";
    return "success";
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 border border-border rounded-xl overflow-hidden bg-white h-[540px]">
      {/* Left: Selected Questions */}
      <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-border bg-neutral-50/70 flex flex-col min-h-0">
        <div className="px-4 py-3 border-b border-border bg-white flex items-center justify-between shrink-0">
          <div className="text-xs font-semibold text-neutral-900">
            Selected Questions ({allSelectedIds.length})
          </div>
          {allSelectedIds.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="text-[11px] px-2.5 py-1 rounded-md border border-red-200 text-red-600 bg-white hover:bg-red-50 inline-flex items-center gap-1 transition-colors"
            >
              <X className="h-3 w-3" /> Clear All
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
          {allSelectedIds.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-neutral-400 p-6">
              <FileText className="h-7 w-7 mb-2" />
              <div className="text-xs font-medium text-neutral-600">
                No specific questions selected
              </div>
              <div className="text-[11px] mt-0.5">
                Pick questions from the right panel or configure random pools above.
              </div>
            </div>
          ) : (
            allSelectedIds.map((id) => {
              const q = questionCache[String(id)];
              return (
                <div
                  key={id}
                  className="bg-white p-2.5 rounded-lg border border-border/80 flex items-start justify-between gap-2 shadow-2xs"
                >
                  <div className="min-w-0 flex-1">
                    {q ? (
                      <>
                        <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                          <Badge tone="primary">{categoryLabel(q)}</Badge>
                          <Badge tone={diffTone(q.difficulty)}>{q.difficulty}</Badge>
                          <span className="text-[10px] text-neutral-500">
                            {q.marks} pts · {q.duration}m
                          </span>
                        </div>
                        <div className="text-xs font-medium text-neutral-900 line-clamp-2">
                          {q.title}
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-neutral-500">Question #{id}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeSelectedId(String(id))}
                    className="p-1 text-neutral-400 hover:text-red-600 rounded hover:bg-red-50 transition-colors shrink-0"
                    title="Remove question"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Question Bank Browser */}
      <div className="lg:col-span-7 flex flex-col min-h-0 bg-white">
        <div className="p-3 border-b border-border space-y-2.5 shrink-0">
          <div className="grid grid-cols-3 gap-1 bg-neutral-100 p-1 rounded-lg">
            {QUESTION_TYPE_TABS.map((tab) => {
              const count = (questionsConfig[tab.key] || []).length;
              const active = activeType === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveType(tab.key)}
                  className={`text-[11px] py-1.5 px-2 rounded-md font-medium transition-colors ${
                    active
                      ? "bg-white text-neutral-900 shadow-2xs"
                      : "text-neutral-600 hover:text-neutral-900"
                  }`}
                >
                  {tab.label}
                  {count > 0 ? ` (${count})` : ""}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search questions by title, domain, or description..."
                className="w-full text-xs pl-8 pr-3 py-1.5 rounded-lg border border-border bg-neutral-50/50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            {activeType === "knowledge" && (
              <>
                <select
                  value={formatFilter}
                  onChange={(e) => setFormatFilter(e.target.value)}
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-border bg-neutral-50/50 focus:bg-white text-neutral-700"
                >
                  <option value="all">All Formats</option>
                  <option value="mcq_single">MCQ Single</option>
                  <option value="mcq_multiple">MCQ Multiple</option>
                  <option value="coding">Coding</option>
                  <option value="descriptive">Descriptive</option>
                </select>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-border bg-neutral-50/50 focus:bg-white text-neutral-700"
                >
                  <option value="all">All Categories</option>
                  <option value="contest">Contest</option>
                  <option value="ylabs_evaluation">YLabs Evaluation</option>
                  <option value="skill_test">Skill Test</option>
                  <option value="practice">Practice</option>
                  <option value="learn">Learn</option>
                </select>
                <select
                  value={courseFilter}
                  onChange={(e) => setCourseFilter(e.target.value)}
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-border bg-neutral-50/50 focus:bg-white text-neutral-700 max-w-[180px]"
                >
                  <option value="all">All Courses</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || c.title}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
          {loading ? (
            <div className="py-12 flex justify-center text-neutral-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : questions.length === 0 ? (
            <div className="py-12 text-center text-xs text-neutral-500">
              No {categoryLabel(activeType)} questions found.
            </div>
          ) : (
            questions.map((q) => {
              const selected = selectedSet.has(String(q.id));
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => toggleQuestion(q)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors flex items-start justify-between gap-3 ${
                    selected
                      ? "bg-[#fff8ee] border-[#f7931e]"
                      : "bg-white border-border hover:bg-neutral-50"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                      <Badge tone="primary">
                        <span className="inline-flex items-center gap-1">
                          <CategoryIcon q={q} />
                          {q.category === "knowledge" && q.type !== "knowledge"
                            ? `${categoryLabel("knowledge")} · ${categoryLabel(q.type)}`
                            : categoryLabel(q)}
                        </span>
                      </Badge>
                      <Badge tone={diffTone(q.difficulty)}>{q.difficulty}</Badge>
                      {q.source === "ycode" && (
                        <span className="inline-flex items-center rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                          YCode
                        </span>
                      )}
                      {q.source === "ycode" ? (
                        (q.categories || []).slice(0, 2).map((cat) => (
                          <span
                            key={cat}
                            className="inline-flex items-center rounded-full border border-border bg-neutral-100 px-2 py-0.5 text-[10px] font-medium text-neutral-700 capitalize"
                          >
                            {cat.replace(/_/g, " ")}
                          </span>
                        ))
                      ) : (
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${getQuestionAvailabilityBadgeClass(
                            q.categories,
                          )}`}
                        >
                          {getQuestionAvailabilityLabel(q.categories)}
                        </span>
                      )}
                      <span className="text-[11px] text-neutral-500">
                        {q.marks} marks · {q.duration} min
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-neutral-900 line-clamp-1">
                      {q.title}
                    </div>
                    {q.content && (
                      <div className="text-[11px] text-neutral-500 line-clamp-2 mt-0.5">
                        {q.content.replace(/<[^>]*>/g, "")}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 pt-0.5">
                    {selected ? (
                      <CheckCircle2 className="h-4 w-4 text-[#f7931e]" />
                    ) : (
                      <Circle className="h-4 w-4 text-neutral-300" />
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

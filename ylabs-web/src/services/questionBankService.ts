import { restApiAuthUtil } from "../utils/RestApiAuthUtil";

export type QuestionCategoryValue = "contest" | "evaluation";
export type QuestionAvailabilityKey = "contest_only" | "contest_evaluation" | "evaluation_only";

export const QUESTION_AVAILABILITY_OPTIONS: ReadonlyArray<{
  key: QuestionAvailabilityKey;
  label: string;
  description: string;
  categories: QuestionCategoryValue[];
}> = [
  {
    key: "contest_only",
    label: "Contest only",
    description: "Available exclusively in contests",
    categories: ["contest"],
  },
  {
    key: "contest_evaluation",
    label: "Contest + Evaluation",
    description: "Available in both contests and recruiter evaluations",
    categories: ["contest", "evaluation"],
  },
  {
    key: "evaluation_only",
    label: "Evaluation only",
    description: "Available exclusively in recruiter evaluations",
    categories: ["evaluation"],
  },
];

export function normalizeQuestionCategories(categories?: unknown): QuestionCategoryValue[] {
  if (!Array.isArray(categories) || categories.length === 0) {
    return ["contest", "evaluation"];
  }
  const normalized = categories
    .map((c) => String(c).trim().toLowerCase())
    .filter((c): c is QuestionCategoryValue => c === "contest" || c === "evaluation");
  return normalized.length > 0 ? Array.from(new Set(normalized)) : ["contest", "evaluation"];
}

export function getQuestionAvailabilityKey(categories?: unknown): QuestionAvailabilityKey {
  const cats = normalizeQuestionCategories(categories);
  const hasContest = cats.includes("contest");
  const hasEval = cats.includes("evaluation");
  if (hasContest && hasEval) return "contest_evaluation";
  if (hasContest) return "contest_only";
  return "evaluation_only";
}

export function getQuestionAvailabilityLabel(categories?: unknown): string {
  const key = getQuestionAvailabilityKey(categories);
  return QUESTION_AVAILABILITY_OPTIONS.find((o) => o.key === key)?.label || "Contest + Evaluation";
}

export function getQuestionAvailabilityBadgeClass(categories?: unknown): string {
  const key = getQuestionAvailabilityKey(categories);
  if (key === "contest_only") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  }
  if (key === "evaluation_only") {
    return "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300";
  }
  return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
}

export function matchesQuestionAvailabilityFilter(
  categories: unknown,
  filterValue: string,
): boolean {
  if (!filterValue || filterValue === "ALL") return true;
  const cats = normalizeQuestionCategories(categories);
  if (filterValue === "contest_only") {
    return cats.includes("contest") && !cats.includes("evaluation");
  }
  if (filterValue === "evaluation_only") {
    return cats.includes("evaluation") && !cats.includes("contest");
  }
  if (filterValue === "contest_evaluation") {
    return cats.includes("contest") && cats.includes("evaluation");
  }
  if (filterValue === "contest") return cats.includes("contest");
  if (filterValue === "evaluation") return cats.includes("evaluation");
  return true;
}

function buildQuestionQuery(source?: string, categories?: string): string {
  const params = new URLSearchParams();
  if (source) params.set("source", source);
  if (categories && categories !== "ALL") params.set("categories", categories);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const questionBankService = {
  async getLabQuestions(source?: string, categories?: string): Promise<any[]> {
    const query = buildQuestionQuery(source, categories);
    return restApiAuthUtil.get(`/skill_evaluation/lab-questions/${query}`);
  },
  
  async getLabQuestion(id: string): Promise<any> {
    return restApiAuthUtil.get(`/skill_evaluation/lab-questions/${id}/`);
  },

  async createLabQuestion(data: any): Promise<any> {
    return restApiAuthUtil.post(`/skill_evaluation/lab-questions/`, data);
  },

  async updateLabQuestion(id: string, data: any): Promise<any> {
    return restApiAuthUtil.put(`/skill_evaluation/lab-questions/${id}/`, data);
  },

  async deleteLabQuestion(id: string): Promise<any> {
    return restApiAuthUtil.delete(`/skill_evaluation/lab-questions/${id}/`);
  },

  async verifyLabQuestion(data: any): Promise<any> {
    return restApiAuthUtil.post(`/skill_evaluation/lab-questions/verify/`, data);
  },

  async exportFixture(id: string): Promise<any> {
    return restApiAuthUtil.post(`/skill_evaluation/lab-questions/${id}/export-fixture/`);
  },

  async getKnowledgeQuestions(source?: string, categories?: string): Promise<any[]> {
    const query = buildQuestionQuery(source, categories);
    const data: any = await restApiAuthUtil.get(`/skill_evaluation/knowledge-questions/${query}`);
    return Array.isArray(data) ? data : data?.results || [];
  },

  async getKnowledgeQuestion(id: string): Promise<any> {
    return restApiAuthUtil.get(`/skill_evaluation/knowledge-questions/${id}/`);
  },

  async createKnowledgeQuestion(data: any): Promise<any> {
    return restApiAuthUtil.post(`/skill_evaluation/knowledge-questions/`, data);
  },

  async updateKnowledgeQuestion(id: string, data: any): Promise<any> {
    return restApiAuthUtil.put(`/skill_evaluation/knowledge-questions/${id}/`, data);
  },

  async deleteKnowledgeQuestion(id: string): Promise<any> {
    return restApiAuthUtil.delete(`/skill_evaluation/knowledge-questions/${id}/`);
  },

  async getSystemDesignQuestions(source?: string, categories?: string): Promise<any[]> {
    const query = buildQuestionQuery(source, categories);
    const data: any = await restApiAuthUtil.get(`/skill_evaluation/system-design-questions/${query}`);
    return Array.isArray(data) ? data : data?.results || [];
  },

  async getSystemDesignQuestion(id: string): Promise<any> {
    return restApiAuthUtil.get(`/skill_evaluation/system-design-questions/${id}/`);
  },

  async createSystemDesignQuestion(data: any): Promise<any> {
    return restApiAuthUtil.post(`/skill_evaluation/system-design-questions/`, data);
  },

  async updateSystemDesignQuestion(id: string, data: any): Promise<any> {
    return restApiAuthUtil.put(`/skill_evaluation/system-design-questions/${id}/`, data);
  },

  async deleteSystemDesignQuestion(id: string): Promise<any> {
    return restApiAuthUtil.delete(`/skill_evaluation/system-design-questions/${id}/`);
  }
};


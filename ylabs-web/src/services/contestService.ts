import { restApiAuthUtil, ycodeApiAuthUtil } from "@/utils/RestApiAuthUtil";

export interface QuestionsConfig {
  lab: string[];
  knowledge: string[];
  system_design: string[];
}

export interface QuestionsRandomConfig {
  lab: number;
  knowledge: number;
  system_design: number;
}

export interface BackendContest {
  id: string;
  title: string;
  organizer: string;
  type: "company" | "college" | "weekly" | "monthly" | string;
  status: "upcoming" | "ongoing" | "past" | string;
  publish_status?: "draft" | "active" | "inactive" | "archived" | string;
  visibility?: "public" | "selected_colleges";
  club?: string | null;
  club_name?: string | null;
  created_by_name?: string | null;
  created_by_email?: string | null;
  created_by_role?: string | null;
  can_manage?: boolean;
  referral_registrations_count?: number;
  start_datetime: string;
  end_datetime: string;
  registration_start_datetime?: string | null;
  registration_end_datetime?: string | null;
  allow_late_entry?: boolean;
  duration?: number;
  prize?: string | null;
  payment_type?: "paid" | "unpaid";
  amount?: string | number | null;
  difficulty: string;
  description: string;
  instructions?: string;
  total_marks?: number;
  passing_marks?: number;
  enable_proctoring?: boolean;
  tab_switch_threshold?: number;
  violation_threshold?: number;
  questions_config: QuestionsConfig;
  questions_random_config: QuestionsRandomConfig;
  participants_count: number;
  unique_candidates_count?: number;
  completed_count?: number;
  attempted_count?: number;
  is_registered?: boolean;
  my_submission_status?: string | null;
  my_submission_id?: string | null;
  my_submission_marks?: number | null;
  my_submission_is_passed?: boolean | null;
  my_submission_time_spent?: number | null;
  my_submission_answered_count?: number | null;
  my_submission_correct_count?: number | null;
  my_submission_total_questions?: number | null;
  my_submission_rank?: number | null;
  my_submission_violations?: number | null;
  total_questions_count?: number;
  questions_breakdown?: {
    lab: number;
    knowledge: number;
    system_design: number;
  };
  open_for_all_colleges?: boolean;
  allowed_colleges?: string[];
  allowed_colleges_details?: { id: string; name: string }[];
  open_for_all_departments?: boolean;
  allowed_departments?: string[];
  allowed_departments_details?: { id: string; name: string }[];
  require_student_id?: boolean;
  public_registrations?: Array<{
    fullName?: string;
    email?: string;
    college?: string;
    department?: string;
    registered_at?: string;
  }>;
  created_by?: string | number;
  created_at?: string;
  updated_at?: string;
}

export type ContestPayload = Omit<
  Partial<BackendContest>,
  | "id"
  | "participants_count"
  | "unique_candidates_count"
  | "completed_count"
  | "attempted_count"
  | "created_by"
  | "created_at"
  | "updated_at"
  | "public_registrations"
>;

export interface ContestFormModel {
  id: string;
  title: string;
  organizer: string;
  type: "company" | "college";
  status: "upcoming" | "ongoing" | "past";
  startDate: string;
  endDate: string;
  duration: string;
  participants: number;
  prize: string;
  payment_type: "paid" | "unpaid";
  amount: string;
  difficulty: "Easy" | "Medium" | "Hard";
  description: string;
  registrationStartDate: string;
  registrationEndDate: string;
  allowLateEntry: boolean;
  questions_config: QuestionsConfig;
  questions_random_config: QuestionsRandomConfig;
  open_for_all_colleges: boolean;
  visibility: "public" | "selected_colleges";
  club: string | null;
  club_name?: string | null;
  can_manage?: boolean;
  referral_registrations_count?: number;
  allowed_colleges: string[];
  open_for_all_departments: boolean;
  allowed_departments: string[];
  require_student_id: boolean;
  publish_status: "draft" | "active" | "inactive" | "archived";
  instructions: string;
  total_marks: string;
  passing_marks: string;
  enable_proctoring: boolean;
  tabSwitchThreshold: number;
  violationThreshold: number;
  public_registrations?: BackendContest["public_registrations"];
  unique_candidates_count?: number;
  completed_count?: number;
  attempted_count?: number;
}

export interface YCodeQuestion {
  id: string;
  category?: "lab" | "knowledge" | "system_design";
  source?: "ylabs" | "ycode";
  type: "lab" | "knowledge" | "system_design" | "mcq_single" | "mcq_multiple" | "coding" | "descriptive";
  title: string;
  content: string;
  difficulty: "easy" | "medium" | "hard" | string;
  marks: number;
  duration: number;
  course?: string;
  topic?: string;
  domain?: string;
  lab_type?: string;
  categories?: string[];
}

export interface CollegeOption {
  id: string;
  name: string;
  verification_status: string;
}

export interface DepartmentOption {
  id: string;
  name: string;
  verification_status: string;
}

function normalizeListResponse<T>(data: any): T[] {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.results)) return data.results;
  if (data && Array.isArray(data.questions)) return data.questions;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

export function mapContestFromBackend(c: any): ContestFormModel {
  const diffRaw = String(c.difficulty || "medium").toLowerCase();
  const difficulty: "Easy" | "Medium" | "Hard" =
    diffRaw === "easy" ? "Easy" : diffRaw === "hard" ? "Hard" : "Medium";

  const typeRaw = String(c.type || "company").toLowerCase();
  const type: "company" | "college" = typeRaw === "college" ? "college" : "company";

  const pubRaw = String(c.publish_status || "draft").toLowerCase();
  const publish_status: ContestFormModel["publish_status"] =
    pubRaw === "active" || pubRaw === "inactive" || pubRaw === "archived"
      ? pubRaw
      : "draft";

  return {
    id: String(c.id),
    title: c.title || "",
    organizer: c.organizer || "",
    type,
    status: (c.status as ContestFormModel["status"]) || "upcoming",
    startDate: c.start_datetime || c.start_date || "",
    endDate: c.end_datetime || c.end_date || "",
    duration: c.duration ? String(Math.round(Number(c.duration))) : "",
    participants: c.participants_count ?? 0,
    prize: c.prize ?? "",
    payment_type: c.payment_type === "paid" ? "paid" : "unpaid",
    amount: c.amount !== null && c.amount !== undefined ? String(c.amount) : "",
    difficulty,
    description: c.description ?? "",
    registrationStartDate: c.registration_start_datetime || c.registration_start_date || "",
    registrationEndDate: c.registration_end_datetime || c.registration_end_date || "",
    allowLateEntry: Boolean(c.allow_late_entry),
    questions_config: (() => {
      const cfg = c.questions_config || {};
      const legacyKnowledge = [
        ...(Array.isArray(cfg.mcq_single) ? cfg.mcq_single : []),
        ...(Array.isArray(cfg.mcq_multiple) ? cfg.mcq_multiple : []),
        ...(Array.isArray(cfg.coding) ? cfg.coding : []),
        ...(Array.isArray(cfg.descriptive) ? cfg.descriptive : []),
      ];
      const knowledge = Array.from(
        new Set([
          ...(Array.isArray(cfg.knowledge) ? cfg.knowledge.map(String) : []),
          ...legacyKnowledge.map(String),
        ]),
      );
      return {
        lab: Array.isArray(cfg.lab) ? cfg.lab.map(String) : [],
        knowledge,
        system_design: Array.isArray(cfg.system_design) ? cfg.system_design.map(String) : [],
      };
    })(),
    questions_random_config: (() => {
      const rcfg = c.questions_random_config || {};
      const legacyKnowledgeCount =
        (Number(rcfg.mcq_single) || 0) +
        (Number(rcfg.mcq_multiple) || 0) +
        (Number(rcfg.coding) || 0) +
        (Number(rcfg.descriptive) || 0);
      return {
        lab: Number(rcfg.lab) || 0,
        knowledge: (Number(rcfg.knowledge) || 0) + legacyKnowledgeCount,
        system_design: Number(rcfg.system_design) || 0,
      };
    })(),
    open_for_all_colleges: c.open_for_all_colleges ?? true,
    visibility:
      c.visibility === "selected_colleges" || c.open_for_all_colleges === false
        ? "selected_colleges"
        : "public",
    club: c.club ? String(c.club) : null,
    club_name: c.club_name || null,
    can_manage: Boolean(c.can_manage),
    referral_registrations_count: c.referral_registrations_count ?? 0,
    allowed_colleges: (c.allowed_colleges ?? []).map(String),
    open_for_all_departments: c.open_for_all_departments ?? true,
    allowed_departments: (c.allowed_departments ?? []).map(String),
    require_student_id: Boolean(c.require_student_id),
    publish_status,
    instructions: c.instructions ?? "",
    total_marks: c.total_marks !== null && c.total_marks !== undefined ? String(c.total_marks) : "100",
    passing_marks: c.passing_marks !== null && c.passing_marks !== undefined ? String(c.passing_marks) : "60",
    enable_proctoring: c.enable_proctoring ?? true,
    tabSwitchThreshold: c.tab_switch_threshold ?? 3,
    violationThreshold: c.violation_threshold ?? 5,
    public_registrations: c.public_registrations ?? [],
    unique_candidates_count: c.unique_candidates_count,
    completed_count: c.completed_count,
    attempted_count: c.attempted_count,
  };
}

export function extractContestApiError(err: any, fallback: string): string {
  const data = err?.details || err?.response?.data || err?.data;
  if (data) {
    if (typeof data === "string") return data;
    if (data.detail) return String(data.detail);
    if (data.error) return String(data.error);
    if (typeof data === "object") {
      const msgs = Object.entries(data)
        .map(([field, val]) => `${field}: ${Array.isArray(val) ? val.join(", ") : String(val)}`)
        .join(" | ");
      if (msgs) return msgs;
    }
  }
  return err?.message || fallback;
}

export interface RegisterContestResponse {
  status: string;
  registered: boolean;
  created?: boolean;
  is_late_entry?: boolean;
  remaining_time_minutes?: number | null;
  registration?: any;
}

export interface StartContestQuestion {
  id: string;
  category?: "lab" | "knowledge" | "system_design";
  type: "lab" | "knowledge" | "system_design" | "mcq_single" | "mcq_multiple" | "coding" | "descriptive";
  title: string;
  content: string;
  difficulty: string;
  marks: number;
  duration: number;
  course?: string;
  topic?: string;
  domain?: string;
  tag?: string;
  lab_type?: string;
  ticket_type?: string;
  backend_frameworks?: string[];
  programming_languages?: string[];
  databases?: string[];
  startup_command?: string;
  test_command?: string;
  connection_url?: string;
  git_repo_starter_url?: string;
  git_repo_starter_branch?: string;
  solution?: Record<string, any>;
  solution_files?: Record<string, any>;
  scenario_type?: string;
  system_slug?: string;
  starter_design?: any;
  solution_design?: any;
  mcq_options?: { text: string }[];
  test_cases?: Array<{ input?: string; expected_output?: string; description?: string }>;
  tasks?: Array<{
    id?: string;
    title?: string;
    description?: string;
    difficulty?: string;
    marks?: number;
    duration_minutes?: number;
    scoring_rules?: Record<string, any>;
    solution?: Record<string, any>;
    expected_output?: Record<string, any>;
    parent_task_id?: string | null;
    order_index?: number;
  }>;
  constraints?: string[];
  hints?: any[];
}

export interface StartContestResponse {
  submission_id: string;
  contest_title?: string;
  duration: number;
  remaining_seconds: number;
  questions: StartContestQuestion[];
  answers?: Record<string, any>;
  explanations?: Record<string, string>;
  is_late_entry?: boolean;
  enable_proctoring: boolean;
  tab_switch_threshold?: number;
  violation_threshold?: number;
  violation_count?: number;
  tab_switch_count?: number;
  started_at?: string;
  submission?: any;
}

export interface ContestLeaderboardEntry {
  rank: number;
  user_id: string;
  user: string;
  user_name?: string;
  avatar: string | null;
  college?: string;
  score: number;
  marks?: number;
  time_taken: string | null;
  status?: string;
  submitted_at?: string | null;
}

export interface ContestLeaderboardResponse {
  count: number;
  next: string | null;
  previous: string | null;
  results: ContestLeaderboardEntry[];
}

export interface ContestReferralLink {
  id: string;
  contest: string;
  shared_by: string;
  shared_by_name: string;
  shared_by_email: string;
  shared_by_role: string;
  code: string;
  clicks_count: number;
  registrations_count: number;
  created_at: string;
  share_path?: string;
}

export interface ContestReferralStatsResponse {
  contest_id: string;
  contest_title: string;
  total_registrations: number;
  total_referral_registrations: number;
  my_link: ContestReferralLink | null;
  links: ContestReferralLink[];
}

export function getPublicContestUrl(contestId: string, refCode?: string): string {
  const suffix = refCode ? `?ref=${encodeURIComponent(refCode)}` : "";
  const configured =
    typeof import.meta !== "undefined" ? import.meta.env?.VITE_YLABS_FRONTEND_URL : undefined;
  if (configured) {
    return `${String(configured).replace(/\/$/, "")}/student/contests/${contestId}${suffix}`;
  }
  if (typeof window !== "undefined") {
    return `${window.location.origin}/student/contests/${contestId}${suffix}`;
  }
  return `/student/contests/${contestId}${suffix}`;
}

function mapYCodeQuestionToContestItem(q: any): YCodeQuestion {
  return {
    id: String(q.id),
    category: "knowledge",
    source: "ycode",
    type: q.type || "mcq_single",
    title: q.title || "Untitled Question",
    content: q.content || q.description || "",
    difficulty: String(q.difficulty || "medium").toLowerCase(),
    marks: Number(q.marks) || 0,
    duration: Number(q.duration ?? q.duration_minutes) || 0,
    course: q.course_name || q.course || "",
    topic: q.topic_name || q.topic || "",
    domain: "",
    categories: Array.isArray(q.categories) ? q.categories : [],
  };
}

export const contestService = {
  async getAllContests(params?: { scope?: string; visibility?: string; status?: string }): Promise<BackendContest[]> {
    const query = new URLSearchParams();
    if (params?.scope) query.set("scope", params.scope);
    if (params?.visibility && params.visibility !== "all") query.set("visibility", params.visibility);
    if (params?.status && params.status !== "all") query.set("status", params.status);
    const qs = query.toString();
    const res = await restApiAuthUtil.get<any>(`/assessment/contests/${qs ? `?${qs}` : ""}`);
    return normalizeListResponse<BackendContest>(res);
  },

  async getContest(contestId: string, refCode?: string): Promise<BackendContest> {
    const qs = refCode ? `?ref=${encodeURIComponent(refCode)}` : "";
    return restApiAuthUtil.get<BackendContest>(`/assessment/contests/${contestId}/${qs}`);
  },

  async createContest(data: ContestPayload): Promise<BackendContest> {
    return restApiAuthUtil.post<BackendContest>("/assessment/contests/", data);
  },

  async updateContest(contestId: string, data: ContestPayload): Promise<BackendContest> {
    return restApiAuthUtil.patch<BackendContest>(`/assessment/contests/${contestId}/`, data);
  },

  async deleteContest(contestId: string): Promise<void> {
    await restApiAuthUtil.delete(`/assessment/contests/${contestId}/`);
  },

  async registerContest(
    contestId: string,
    payload?: {
      student_id?: string;
      payment_confirmed?: boolean;
      payment_id?: string;
      referral_code?: string;
    },
  ): Promise<RegisterContestResponse> {
    return restApiAuthUtil.post<RegisterContestResponse>(
      `/assessment/contests/${contestId}/register/`,
      payload || {},
    );
  },

  async getOrCreateShareLink(contestId: string): Promise<ContestReferralLink> {
    return restApiAuthUtil.post<ContestReferralLink>(
      `/assessment/contests/${contestId}/share-link/`,
      {},
    );
  },

  async getReferralStats(contestId: string): Promise<ContestReferralStatsResponse> {
    return restApiAuthUtil.get<ContestReferralStatsResponse>(
      `/assessment/contests/${contestId}/referral-stats/`,
    );
  },

  async startContest(contestId: string): Promise<StartContestResponse> {
    return restApiAuthUtil.post<StartContestResponse>(`/assessment/contests/${contestId}/start/`, {});
  },

  async saveContestProgress(
    contestId: string,
    answers: Record<string, any>,
    explanations?: Record<string, string>,
  ): Promise<any> {
    return restApiAuthUtil.post(`/assessment/contests/${contestId}/save-progress/`, {
      answers,
      ...(explanations ? { explanations } : {}),
    });
  },

  async logContestActivity(
    contestId: string,
    activityType: string,
    meta?: Record<string, any>,
    imageBlob?: Blob | null,
    screenBlob?: Blob | null,
  ): Promise<any> {
    if (imageBlob || screenBlob) {
      const formData = new FormData();
      formData.append("activity_type", activityType);
      if (meta?.question_id) formData.append("question_id", String(meta.question_id));
      formData.append("meta_data", JSON.stringify(meta || {}));
      if (imageBlob) formData.append("image", imageBlob, "snapshot.jpg");
      if (screenBlob) formData.append("screen_image", screenBlob, "screen.jpg");
      return restApiAuthUtil.post(`/assessment/contests/${contestId}/log-activity/`, formData);
    }
    return restApiAuthUtil.post(`/assessment/contests/${contestId}/log-activity/`, {
      activity_type: activityType,
      question_id: meta?.question_id || null,
      meta_data: meta || {},
    });
  },

  async submitContest(
    contestId: string,
    answers: Record<string, any>,
    timeSpent?: Record<string, number>,
    explanations?: Record<string, string>,
  ): Promise<any> {
    return restApiAuthUtil.post(`/assessment/contests/${contestId}/submit/`, {
      answers,
      time_spent: timeSpent || {},
      explanations: explanations || {},
    });
  },

  async startContestLab(contestId: string, labId: string): Promise<any> {
    return restApiAuthUtil.post(`/assessment/contests/${contestId}/start-lab/`, {
      lab_id: labId,
    });
  },

  async submitContestLab(
    contestId: string,
    labId: string,
    payload: {
      status?: string;
      score?: number;
      seconds_solved?: number;
      minutes_solved?: number;
      started_at?: string;
      submitted_at?: string;
    },
  ): Promise<any> {
    return restApiAuthUtil.post(`/assessment/contests/${contestId}/submit-lab/`, {
      lab_id: labId,
      ...payload,
    });
  },

  async submitContestSystemDesign(
    contestId: string,
    payload: {
      section_id?: string;
      question_id: string;
      design: any;
    },
  ): Promise<any> {
    return restApiAuthUtil.post(`/assessment/contests/${contestId}/submit-system-design/`, {
      ...payload,
    });
  },

  async getContestLeaderboard(
    contestId: string,
    page: number = 1,
  ): Promise<ContestLeaderboardResponse> {
    return restApiAuthUtil.get<ContestLeaderboardResponse>(
      `/assessment/contests/${contestId}/leaderboard/?page=${page}`,
    );
  },

  async getContestSubmissions(contestId: string): Promise<any[]> {
    const res = await restApiAuthUtil.get<any>(
      `/assessment/contest/submissions/?contest=${encodeURIComponent(contestId)}`,
    );
    return normalizeListResponse<any>(res);
  },

  async getContestSubmission(submissionId: string): Promise<any> {
    return restApiAuthUtil.get<any>(`/assessment/contest/submissions/${submissionId}/`);
  },

  async getContestParticipants(contestId: string): Promise<any[]> {
    const res = await restApiAuthUtil.get<any>(
      `/assessment/contests/${contestId}/participants/`,
    );
    return normalizeListResponse<any>(res);
  },

  async getContestReport(contestId: string, includeAI: boolean = true): Promise<any> {
    const params = new URLSearchParams();
    params.set("include_ai_insights", String(includeAI));
    return restApiAuthUtil.get<any>(
      `/assessment/contests/${contestId}/report/?${params.toString()}`,
    );
  },

  async getStudentAnalytics(
    contestId: string,
    includeAI: boolean = true,
    userId?: string,
  ): Promise<any> {
    const params = new URLSearchParams();
    params.set("include_ai_insights", String(includeAI));
    if (userId) params.set("user_id", userId);
    return restApiAuthUtil.get<any>(
      `/assessment/contests/${contestId}/student_analytics/?${params.toString()}`,
    );
  },

  async getCollegeAnalytics(
    contestId: string,
    collegeId: string,
    includeAI: boolean = true,
  ): Promise<any> {
    const params = new URLSearchParams();
    params.set("college_id", collegeId);
    params.set("include_ai_insights", String(includeAI));
    return restApiAuthUtil.get<any>(
      `/assessment/contests/${contestId}/college_analytics/?${params.toString()}`,
    );
  },

  async getColleges(status: string = "approved"): Promise<CollegeOption[]> {
    const qs = status ? `?verification_status=${encodeURIComponent(status)}` : "";
    const res = await restApiAuthUtil.get<any>(`/auth/colleges/${qs}`);
    return normalizeListResponse<CollegeOption>(res);
  },

  async getDepartments(status: string = "approved"): Promise<DepartmentOption[]> {
    const qs = status ? `?verification_status=${encodeURIComponent(status)}` : "";
    const res = await restApiAuthUtil.get<any>(`/auth/departments/${qs}`);
    return normalizeListResponse<DepartmentOption>(res);
  },

  async getStudentProfileDetail(): Promise<any> {
    return restApiAuthUtil.get<any>("/auth/profile/detail/");
  },

  async updateStudentProfileDetail(payload: {
    college?: string;
    department?: string;
    student_id?: string;
  }): Promise<any> {
    return restApiAuthUtil.patch<any>("/auth/profile/detail/", payload);
  },

  async getQuestions(filters?: {
    type?: string;
    search?: string;
    course?: string;
    difficulty?: string;
    format?: string;
    categories?: string;
  }): Promise<YCodeQuestion[]> {
    const qType = filters?.type || "all";

    if (qType === "knowledge") {
      // Fetch Knowledge Assessment questions from ycode (+ merge any native YLabs knowledge questions)
      const ycParams = new URLSearchParams();
      ycParams.set("page_size", "100");
      if (filters?.format && filters.format !== "all") ycParams.set("type", filters.format);
      if (filters?.search) ycParams.set("search", filters.search);
      if (filters?.course && filters.course !== "all") ycParams.set("course", filters.course);
      if (filters?.difficulty && filters.difficulty !== "all") {
        ycParams.set("difficulty", filters.difficulty.toLowerCase());
      }
      if (filters?.categories && filters.categories !== "all") {
        ycParams.set("categories", filters.categories);
      }

      const ylParams = new URLSearchParams();
      ylParams.set("type", filters?.format && filters.format !== "all" ? filters.format : "knowledge");
      if (filters?.search) ylParams.set("search", filters.search);
      if (filters?.course && filters.course !== "all") ylParams.set("course", filters.course);
      if (filters?.difficulty && filters.difficulty !== "all") {
        ylParams.set("difficulty", filters.difficulty);
      }

      const [ycRes, ylRes] = await Promise.all([
        ycodeApiAuthUtil.get<any>(`/course/questions/?${ycParams.toString()}`).catch(() => null),
        restApiAuthUtil.get<any>(`/assessment/questions/?${ylParams.toString()}`).catch(() => null),
      ]);

      const merged: YCodeQuestion[] = [];
      const seen = new Set<string>();

      for (const raw of normalizeListResponse<any>(ycRes)) {
        if (!raw?.id) continue;
        const item = mapYCodeQuestionToContestItem(raw);
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }

      for (const raw of normalizeListResponse<YCodeQuestion>(ylRes)) {
        const id = String(raw?.id || "");
        if (!id || seen.has(id)) continue;
        seen.add(id);
        merged.push({ ...raw, id, category: "knowledge" });
      }

      return merged;
    }

    const params = new URLSearchParams();
    if (qType !== "all") params.set("type", qType);
    if (filters?.search) params.set("search", filters.search);
    if (filters?.course && filters.course !== "all") params.set("course", filters.course);
    if (filters?.difficulty && filters.difficulty !== "all") {
      params.set("difficulty", filters.difficulty);
    }
    const qs = params.toString();
    const res = await restApiAuthUtil.get<any>(
      qs ? `/assessment/questions/?${qs}` : "/assessment/questions/",
    );
    return normalizeListResponse<YCodeQuestion>(res);
  },

  async getQuestionById(id: string): Promise<YCodeQuestion> {
    try {
      return await restApiAuthUtil.get<YCodeQuestion>(`/assessment/questions/${id}/`);
    } catch {
      const yc = await ycodeApiAuthUtil.get<any>(`/course/questions/${id}/`);
      return mapYCodeQuestionToContestItem(yc);
    }
  },

  async getCourses(): Promise<{ id: string; name?: string; title?: string }[]> {
    try {
      const ycRes = await ycodeApiAuthUtil.get<any>("/course/courses/?basic=true");
      const ycList = normalizeListResponse<{ id: string; name?: string; title?: string }>(ycRes);
      if (ycList.length > 0) return ycList;
    } catch {
      // fall through to YLabs endpoint
    }
    const res = await restApiAuthUtil.get<any>("/assessment/courses/");
    return normalizeListResponse<{ id: string; name?: string; title?: string }>(res);
  },
};

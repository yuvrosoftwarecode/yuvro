import { restApiAuthUtil } from "@/utils/RestApiAuthUtil";

export interface QuestionsConfig {
  mcq_single: string[];
  mcq_multiple: string[];
  coding: string[];
  descriptive: string[];
}

export interface QuestionsRandomConfig {
  mcq_single: number;
  mcq_multiple: number;
  coding: number;
  descriptive: number;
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
  type: "mcq_single" | "mcq_multiple" | "coding" | "descriptive";
  title: string;
  content: string;
  difficulty: "easy" | "medium" | "hard" | string;
  marks: number;
  duration: number;
  course?: string;
  topic?: string;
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
    questions_config: {
      mcq_single: Array.isArray(c.questions_config?.mcq_single) ? c.questions_config.mcq_single.map(String) : [],
      mcq_multiple: Array.isArray(c.questions_config?.mcq_multiple) ? c.questions_config.mcq_multiple.map(String) : [],
      coding: Array.isArray(c.questions_config?.coding) ? c.questions_config.coding.map(String) : [],
      descriptive: Array.isArray(c.questions_config?.descriptive) ? c.questions_config.descriptive.map(String) : [],
    },
    questions_random_config: {
      mcq_single: Number(c.questions_random_config?.mcq_single) || 0,
      mcq_multiple: Number(c.questions_random_config?.mcq_multiple) || 0,
      coding: Number(c.questions_random_config?.coding) || 0,
      descriptive: Number(c.questions_random_config?.descriptive) || 0,
    },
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
  type: "mcq_single" | "mcq_multiple" | "coding" | "descriptive";
  title: string;
  content: string;
  difficulty: string;
  marks: number;
  duration: number;
  course?: string;
  topic?: string;
  mcq_options?: { text: string }[];
  test_cases?: Array<{ input?: string; expected_output?: string; description?: string }>;
  hints?: any[];
}

export interface StartContestResponse {
  submission_id: string;
  contest_title?: string;
  duration: number;
  remaining_seconds: number;
  questions: StartContestQuestion[];
  answers?: Record<string, any>;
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

  async saveContestProgress(contestId: string, answers: Record<string, any>): Promise<any> {
    return restApiAuthUtil.post(`/assessment/contests/${contestId}/save-progress/`, { answers });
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
  ): Promise<any> {
    return restApiAuthUtil.post(`/assessment/contests/${contestId}/submit/`, {
      answers,
      time_spent: timeSpent || {},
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
  }): Promise<YCodeQuestion[]> {
    const params = new URLSearchParams();
    if (filters?.type && filters.type !== "all") params.set("type", filters.type);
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
    return restApiAuthUtil.get<YCodeQuestion>(`/assessment/questions/${id}/`);
  },

  async getCourses(): Promise<{ id: string; name?: string; title?: string }[]> {
    const res = await restApiAuthUtil.get<any>("/assessment/courses/");
    return normalizeListResponse<{ id: string; name?: string; title?: string }>(res);
  },
};

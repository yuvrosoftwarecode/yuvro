import { restApiAuthUtil } from "@/utils/RestApiAuthUtil";
import type { StudentClub, ClubMember } from "@/services/clubService";

export type CollegeRole =
  | "college_admin"
  | "college_club_head"
  | "college_club_member";

export interface CollegeRecord {
  id: string;
  name: string;
  college_email_regex: string;
  verification_status: "pending" | "approved" | "rejected";
  admins_count: number;
  clubs_count: number;
  students_count: number;
  created_at: string;
  updated_at: string;
}

export interface CollegeMemberRecord {
  id: string;
  user: string;
  user_id: string;
  email: string;
  username: string;
  first_name: string;
  last_name: string;
  full_name: string;
  college: string;
  college_name: string;
  role: CollegeRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MyCollegeOverview {
  college: CollegeRecord;
  membership: CollegeMemberRecord | null;
  stats: {
    clubs_count: number;
    club_heads_count: number;
    club_members_count: number;
    contests_count: number;
    referral_registrations_count: number;
  };
}

export interface EligibleCollegeUser {
  id: string;
  email: string;
  username: string;
  first_name: string;
  last_name: string;
  full_name: string;
  role: string;
}

export interface ProvisionCollegeUserPayload {
  email: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  password?: string;
  role?: CollegeRole;
}

function normalizeList<T>(data: any): T[] {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.results)) return data.results;
  return [];
}

export const collegeService = {
  async listColleges(params?: {
    search?: string;
    verification_status?: string;
  }): Promise<CollegeRecord[]> {
    const query = new URLSearchParams();
    if (params?.search) query.set("search", params.search);
    if (params?.verification_status && params.verification_status !== "all") {
      query.set("verification_status", params.verification_status);
    }
    const qs = query.toString();
    const res = await restApiAuthUtil.get<any>(
      `/auth/colleges/${qs ? `?${qs}` : ""}`,
    );
    return normalizeList<CollegeRecord>(res);
  },

  async getCollege(id: string): Promise<CollegeRecord> {
    return restApiAuthUtil.get<CollegeRecord>(`/auth/colleges/${id}/`);
  },

  async createCollege(payload: {
    name: string;
    college_email_regex?: string;
    verification_status?: "pending" | "approved" | "rejected";
  }): Promise<CollegeRecord> {
    return restApiAuthUtil.post<CollegeRecord>("/auth/colleges/", payload);
  },

  async updateCollege(
    id: string,
    payload: Partial<{
      name: string;
      college_email_regex: string;
      verification_status: "pending" | "approved" | "rejected";
    }>,
  ): Promise<CollegeRecord> {
    return restApiAuthUtil.patch<CollegeRecord>(
      `/auth/colleges/${id}/`,
      payload,
    );
  },

  async deleteCollege(id: string): Promise<void> {
    await restApiAuthUtil.delete(`/auth/colleges/${id}/`);
  },

  async approveCollege(id: string): Promise<void> {
    await restApiAuthUtil.post(`/auth/colleges/${id}/approve/`, {});
  },

  async rejectCollege(id: string): Promise<void> {
    await restApiAuthUtil.post(`/auth/colleges/${id}/reject/`, {});
  },

  async listCollegeAdmins(collegeId: string): Promise<CollegeMemberRecord[]> {
    const res = await restApiAuthUtil.get<any>(
      `/auth/colleges/${collegeId}/admins/`,
    );
    return normalizeList<CollegeMemberRecord>(res);
  },

  async createCollegeAdmin(
    collegeId: string,
    payload: Omit<ProvisionCollegeUserPayload, "role">,
  ): Promise<CollegeMemberRecord> {
    return restApiAuthUtil.post<CollegeMemberRecord>(
      `/auth/colleges/${collegeId}/admins/`,
      payload,
    );
  },

  async removeCollegeAdmin(collegeId: string, memberId: string): Promise<void> {
    await restApiAuthUtil.delete(
      `/auth/colleges/${collegeId}/admins/${memberId}/`,
    );
  },

  async listCollegeMembers(
    collegeId: string,
    params?: { role?: string; search?: string },
  ): Promise<CollegeMemberRecord[]> {
    const query = new URLSearchParams();
    if (params?.role && params.role !== "all") query.set("role", params.role);
    if (params?.search) query.set("search", params.search);
    const qs = query.toString();
    const res = await restApiAuthUtil.get<any>(
      `/auth/colleges/${collegeId}/members/${qs ? `?${qs}` : ""}`,
    );
    return normalizeList<CollegeMemberRecord>(res);
  },

  async provisionCollegeMember(
    collegeId: string,
    payload: ProvisionCollegeUserPayload,
  ): Promise<CollegeMemberRecord> {
    return restApiAuthUtil.post<CollegeMemberRecord>(
      `/auth/colleges/${collegeId}/members/`,
      payload,
    );
  },

  async removeCollegeMember(
    collegeId: string,
    memberId: string,
  ): Promise<void> {
    await restApiAuthUtil.delete(
      `/auth/colleges/${collegeId}/members/${memberId}/`,
    );
  },

  async getMyCollegeOverview(): Promise<MyCollegeOverview> {
    return restApiAuthUtil.get<MyCollegeOverview>("/auth/colleges/my-college/");
  },

  async listCollegeClubs(params?: {
    college_id?: string;
    search?: string;
  }): Promise<StudentClub[]> {
    const query = new URLSearchParams();
    if (params?.college_id) query.set("college_id", params.college_id);
    if (params?.search) query.set("search", params.search);
    query.set("scope", "college");
    const qs = query.toString();
    const res = await restApiAuthUtil.get<any>(`/clubs/?${qs}`);
    return normalizeList<StudentClub>(res);
  },

  async createCollegeClub(payload: {
    name: string;
    description?: string;
    is_active?: boolean;
    college?: string;
  }): Promise<StudentClub> {
    return restApiAuthUtil.post<StudentClub>("/clubs/", payload);
  },

  async updateCollegeClub(
    clubId: string,
    payload: Partial<{
      name: string;
      description: string;
      is_active: boolean;
    }>,
  ): Promise<StudentClub> {
    return restApiAuthUtil.patch<StudentClub>(`/clubs/${clubId}/`, payload);
  },

  async deleteCollegeClub(clubId: string): Promise<void> {
    await restApiAuthUtil.delete(`/clubs/${clubId}/`);
  },

  async assignClubMember(
    clubId: string,
    payload: {
      email: string;
      role: "college_club_head" | "college_club_member";
      first_name?: string;
      last_name?: string;
      password?: string;
    },
  ): Promise<{ created_user: boolean; member: ClubMember }> {
    return restApiAuthUtil.post<{ created_user: boolean; member: ClubMember }>(
      `/clubs/${clubId}/assign-college-member/`,
      payload,
    );
  },

  async assignClubHead(
    clubId: string,
    payload: {
      email: string;
      first_name?: string;
      last_name?: string;
      password?: string;
    },
  ): Promise<{ created_user: boolean; member: ClubMember }> {
    return restApiAuthUtil.post<{ created_user: boolean; member: ClubMember }>(
      `/clubs/${clubId}/assign-club-head/`,
      payload,
    );
  },

  async assignClubMembers(
    clubId: string,
    members: Array<{
      email: string;
      first_name?: string;
      last_name?: string;
      password?: string;
    }>,
  ): Promise<{
    added_count: number;
    members: ClubMember[];
    errors: Array<{ email: string; error: string }>;
  }> {
    return restApiAuthUtil.post(
      `/clubs/${clubId}/assign-club-members/`,
      { members },
    );
  },

  async listEligibleCollegeUsers(
    collegeId: string,
    search?: string,
  ): Promise<EligibleCollegeUser[]> {
    const qs = search?.trim()
      ? `?search=${encodeURIComponent(search.trim())}`
      : "";
    const res = await restApiAuthUtil.get<any>(
      `/auth/colleges/${collegeId}/eligible-users/${qs}`,
    );
    return normalizeList<EligibleCollegeUser>(res);
  },
};

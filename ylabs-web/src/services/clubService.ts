import { restApiAuthUtil } from "@/utils/RestApiAuthUtil";

export interface StudentClub {
  id: string;
  college?: string | null;
  college_name?: string | null;
  name: string;
  slug: string;
  description: string;
  is_active: boolean;
  member_count: number;
  head_count?: number;
  club_member_count?: number;
  pending_invitations_count: number;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClubSummary {
  total_clubs: number;
  active_clubs: number;
  total_members: number;
  pending_invitations: number;
}

export interface ClubUserSummary {
  id: string;
  email: string;
  username: string;
  first_name: string;
  last_name: string;
  full_name: string;
  role: string;
  college: string | null;
}

export interface ClubMember {
  id: string;
  club: string;
  role?: string;
  user: ClubUserSummary;
  added_by_email: string | null;
  joined_at: string;
}

export type ClubInvitationStatus = "pending" | "accepted" | "declined" | "revoked" | "expired";

export interface ClubInvitation {
  id: string;
  club: string;
  club_name: string;
  club_description: string;
  email: string;
  invited_user: string | null;
  invited_user_summary: ClubUserSummary | null;
  invited_by: string;
  invited_by_name: string | null;
  token: string;
  status: ClubInvitationStatus;
  is_expired: boolean;
  expires_at: string;
  responded_at: string | null;
  created_at: string;
  email_sent?: boolean;
  email_warning?: string;
}

export interface InviteEmailCheckResult {
  email: string;
  account_exists: boolean;
  eligible: boolean;
  code: string;
  message: string;
  signup_url: string;
  user: ClubUserSummary | null;
}

export interface MyClubMembership {
  membership_id: string;
  joined_at: string;
  club: {
    id: string;
    name: string;
    slug: string;
    description: string;
    member_count: number;
  };
}

export interface AdminStudentListItem {
  id: string;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  role: string;
}

export interface ApiErrorPayload {
  detail?: string;
  code?: string;
  signup_url?: string;
  name?: string[];
}

export interface ApiErrorShape {
  details?: ApiErrorPayload;
  data?: ApiErrorPayload;
  message?: string;
}

export function getApiErrorPayload(err: unknown): ApiErrorPayload | undefined {
  const e = err as ApiErrorShape | undefined;
  return e?.details ?? e?.data;
}

export function getApiErrorMessage(err: unknown, fallback: string): string {
  const payload = getApiErrorPayload(err);
  const e = err as ApiErrorShape | undefined;
  return payload?.name?.[0] || payload?.detail || e?.message || fallback;
}

class ClubService {
  async getSummary(): Promise<ClubSummary> {
    return restApiAuthUtil.get<ClubSummary>("/clubs/summary/");
  }

  async listClubs(search = ""): Promise<StudentClub[]> {
    const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
    return restApiAuthUtil.get<StudentClub[]>(`/clubs/${query}`);
  }

  async getClub(id: string): Promise<StudentClub> {
    return restApiAuthUtil.get<StudentClub>(`/clubs/${id}/`);
  }

  async createClub(payload: { name: string; description?: string }): Promise<StudentClub> {
    return restApiAuthUtil.post<StudentClub>("/clubs/", payload);
  }

  async updateClub(
    id: string,
    payload: Partial<Pick<StudentClub, "name" | "description" | "is_active">>,
  ): Promise<StudentClub> {
    return restApiAuthUtil.patch<StudentClub>(`/clubs/${id}/`, payload);
  }

  async deleteClub(id: string): Promise<void> {
    await restApiAuthUtil.delete(`/clubs/${id}/`);
  }

  async listMembers(clubId: string, search = ""): Promise<ClubMember[]> {
    const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
    return restApiAuthUtil.get<ClubMember[]>(`/clubs/${clubId}/members/${query}`);
  }

  async addMembers(
    clubId: string,
    payload: { user_id?: string; user_ids?: string[]; email?: string },
  ): Promise<{ added_count: number; skipped_count: number; members: ClubMember[] }> {
    return restApiAuthUtil.post(`/clubs/${clubId}/members/`, payload);
  }

  async removeMember(clubId: string, memberId: string): Promise<void> {
    await restApiAuthUtil.delete(`/clubs/${clubId}/members/${memberId}/`);
  }

  async listInvitations(clubId: string, statusFilter = "all"): Promise<ClubInvitation[]> {
    const query =
      statusFilter && statusFilter !== "all" ? `?status=${encodeURIComponent(statusFilter)}` : "";
    return restApiAuthUtil.get<ClubInvitation[]>(`/clubs/${clubId}/invitations/${query}`);
  }

  async checkInviteEmail(email: string): Promise<InviteEmailCheckResult> {
    return restApiAuthUtil.get<InviteEmailCheckResult>(
      `/clubs/check-invite-email/?email=${encodeURIComponent(email.trim().toLowerCase())}`,
    );
  }

  async inviteMember(clubId: string, email: string): Promise<ClubInvitation> {
    return restApiAuthUtil.post<ClubInvitation>(`/clubs/${clubId}/invitations/`, {
      email: email.trim().toLowerCase(),
    });
  }

  async resendInvitation(clubId: string, inviteId: string): Promise<ClubInvitation> {
    return restApiAuthUtil.post<ClubInvitation>(
      `/clubs/${clubId}/invitations/${inviteId}/resend/`,
      {},
    );
  }

  async revokeInvitation(clubId: string, inviteId: string): Promise<void> {
    await restApiAuthUtil.delete(`/clubs/${clubId}/invitations/${inviteId}/`);
  }

  // Student endpoints
  async getMyClubs(): Promise<MyClubMembership[]> {
    return restApiAuthUtil.get<MyClubMembership[]>("/clubs/my-clubs/");
  }

  async getMyInvitations(): Promise<ClubInvitation[]> {
    return restApiAuthUtil.get<ClubInvitation[]>("/clubs/my-invitations/");
  }

  async getInvitationByToken(token: string): Promise<ClubInvitation> {
    return restApiAuthUtil.get<ClubInvitation>(`/clubs/invitations/${token}/`);
  }

  async acceptInvitation(token: string): Promise<ClubInvitation> {
    return restApiAuthUtil.post<ClubInvitation>(`/clubs/invitations/${token}/accept/`, {});
  }

  async declineInvitation(token: string): Promise<ClubInvitation> {
    return restApiAuthUtil.post<ClubInvitation>(`/clubs/invitations/${token}/decline/`, {});
  }
}

export const clubService = new ClubService();

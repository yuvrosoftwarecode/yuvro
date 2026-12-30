import { redirect } from "@tanstack/react-router";

export const COLLEGE_ROLES = [
  "college_admin",
  "college_club_head",
  "college_club_member",
] as const;

export function getUserRole(user: any): string {
  const role = user?.roles?.ylabs || user?.roles?.ycode || user?.role || "";
  return String(role).toLowerCase();
}

export function isCollegeRole(role?: string | null): boolean {
  const r = String(role || "").toLowerCase();
  return COLLEGE_ROLES.includes(r as (typeof COLLEGE_ROLES)[number]);
}

export function getDefaultDashboardForRole(role?: string | null): string {
  const r = String(role || "").toLowerCase();
  if (r === "admin") return "/admin";
  if (r === "recruiter") return "/recruiter/dashboard";
  if (isCollegeRole(r)) return "/college/dashboard";
  return "/student/dashboard";
}

export function requireStudentAuth(currentUrl?: string) {
  if (typeof window !== "undefined") {
    const searchParams: any = { tab: "signin" };
    if (currentUrl && currentUrl !== "/" && !currentUrl.includes("/auth")) {
      searchParams.redirect = currentUrl;
    }

    const token = localStorage.getItem("access");
    if (!token) {
      throw redirect({ to: "/auth", search: searchParams });
    }
    const userStr = localStorage.getItem("user");
    if (userStr) {
      let user;
      try {
        user = JSON.parse(userStr);
      } catch (e) {
        throw redirect({ to: "/auth", search: searchParams });
      }

      if (user) {
        const role = user.roles?.ylabs || user.roles?.ycode || user.role;
        const r = role?.toLowerCase();
        if (r === "admin") {
          const isAllowedForAdmin =
            window.location.pathname.startsWith("/student/lab") ||
            window.location.pathname.startsWith("/student/weekly-task") ||
            window.location.pathname.startsWith("/student/dashboard") ||
            window.location.pathname.startsWith("/student/vitarka-ide") ||
            (currentUrl &&
              (currentUrl.includes("/student/lab") ||
                currentUrl.includes("/student/weekly-task") ||
                currentUrl.includes("/student/dashboard") ||
                currentUrl.includes("/student/vitarka-ide")));
          if (!isAllowedForAdmin) {
            throw redirect({ to: "/admin" });
          }
        } else if (r === "recruiter" || isCollegeRole(r)) {
          throw redirect({ to: getDefaultDashboardForRole(r) });
        }
      }
    } else {
      throw redirect({ to: "/auth", search: searchParams });
    }
  }
}

export function requireAdminAuth(currentUrl?: string) {
  if (typeof window !== "undefined") {
    const searchParams: any = { tab: "signin" };
    if (currentUrl && currentUrl !== "/" && !currentUrl.includes("/auth")) {
      searchParams.redirect = currentUrl;
    }

    const token = localStorage.getItem("access");
    if (!token) {
      throw redirect({ to: "/auth", search: searchParams });
    }
    const userStr = localStorage.getItem("user");
    if (userStr) {
      let user;
      try {
        user = JSON.parse(userStr);
      } catch (e) {
        throw redirect({ to: "/auth", search: searchParams });
      }

      if (user) {
        const role = user.roles?.ylabs || user.roles?.ycode || user.role;
        const r = role?.toLowerCase();
        if (r !== "admin") {
          throw redirect({ to: getDefaultDashboardForRole(r) });
        }
      }
    } else {
      throw redirect({ to: "/auth", search: searchParams });
    }
  }
}

export function requireRecruiterAuth(currentUrl?: string) {
  if (typeof window !== "undefined") {
    const searchParams: any = {};
    if (currentUrl && currentUrl !== "/" && !currentUrl.includes("/recruiter-login")) {
      searchParams.redirect = currentUrl;
    }

    const token = localStorage.getItem("access");
    if (!token) {
      throw redirect({ to: "/recruiter-login", search: searchParams });
    }
    const userStr = localStorage.getItem("user");
    if (userStr) {
      let user;
      try {
        user = JSON.parse(userStr);
      } catch (e) {
        throw redirect({ to: "/recruiter-login", search: searchParams });
      }

      if (user) {
        const role = user.roles?.ylabs || user.roles?.ycode || user.role;
        const r = role?.toLowerCase();
        if (r !== "recruiter") {
          throw redirect({ to: getDefaultDashboardForRole(r) });
        }
      }
    } else {
      throw redirect({ to: "/recruiter-login", search: searchParams });
    }
  }
}

export function requireCollegeAuth(currentUrl?: string) {
  if (typeof window !== "undefined") {
    const searchParams: any = {};
    if (currentUrl && currentUrl !== "/" && !currentUrl.includes("/college-login")) {
      searchParams.redirect = currentUrl;
    }

    const token = localStorage.getItem("access");
    if (!token) {
      throw redirect({ to: "/college-login", search: searchParams });
    }
    const userStr = localStorage.getItem("user");
    if (userStr) {
      let user;
      try {
        user = JSON.parse(userStr);
      } catch (e) {
        throw redirect({ to: "/college-login", search: searchParams });
      }

      if (user) {
        const r = getUserRole(user);
        if (!isCollegeRole(r)) {
          throw redirect({ to: getDefaultDashboardForRole(r) });
        }
      }
    } else {
      throw redirect({ to: "/college-login", search: searchParams });
    }
  }
}

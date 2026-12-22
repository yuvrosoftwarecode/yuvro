import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  getDefaultDashboardForRole,
  getUserRole,
  isCollegeRole,
  requireStudentAuth,
} from "@/utils/authGuards";
import { ClientOnly } from "@/components/ClientOnly";
import { useAuth } from "@/lib/auth";
import { useEffect } from "react";
import { TopNav } from "@/components/TopNav";

export const Route = createFileRoute("/student")({
  beforeLoad: ({ location }) => {
    if (
      location.pathname === "/student/dashboard" ||
      location.pathname === "/student/weekly-task" ||
      location.pathname === "/student/vitarka-ide"
    )
      return;
    requireStudentAuth(location.href);
  },
  component: StudentLayout,
});

function StudentLayout() {
  const { user } = useAuth();
  const nav = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const isWorkspace =
    (pathname.includes("/ticket/") && !pathname.includes("/review")) ||
    (pathname.includes("/collaboration/") && pathname.includes("/workspace")) ||
    (pathname.includes("/contests/") && pathname.includes("/attempt")) ||
    pathname.includes("/vitarka-ide");

  useEffect(() => {
    if (typeof window !== "undefined") {
      if (
        window.location.pathname === "/student/dashboard" ||
        window.location.pathname === "/student/weekly-task" ||
        window.location.pathname.startsWith("/student/lab") ||
        window.location.pathname.startsWith("/student/vitarka-ide")
      )
        return;
      const token = localStorage.getItem("access");
      if (!token) {
        nav({ to: "/auth", search: { tab: "signin", redirect: window.location.pathname } });
        return;
      }
      if (user) {
        const role = getUserRole(user);
        if (role === "admin" || role === "recruiter" || isCollegeRole(role)) {
          nav({ to: getDefaultDashboardForRole(role) });
        }
      }
    }
  }, [user, nav]);

  return (
    <ClientOnly>
      {!isWorkspace && <TopNav />}
      <Outlet />
    </ClientOnly>
  );
}

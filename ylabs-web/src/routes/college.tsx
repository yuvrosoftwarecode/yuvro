import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { ClientOnly } from "@/components/ClientOnly";
import { useAuth } from "@/lib/auth";
import {
  getDefaultDashboardForRole,
  getUserRole,
  isCollegeRole,
  requireCollegeAuth,
} from "@/utils/authGuards";

export const Route = createFileRoute("/college")({
  beforeLoad: ({ location }) => requireCollegeAuth(location.href),
  component: CollegeLayout,
});

function CollegeLayout() {
  const { user } = useAuth();
  const nav = useNavigate();

  useEffect(() => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("access");
      if (!token) {
        nav({
          to: "/college-login",
          search: { redirect: window.location.pathname },
        });
        return;
      }
      if (user) {
        const role = getUserRole(user);
        if (!isCollegeRole(role)) {
          nav({ to: getDefaultDashboardForRole(role) });
        }
      }
    }
  }, [user, nav]);

  return (
    <ClientOnly>
      <Outlet />
    </ClientOnly>
  );
}

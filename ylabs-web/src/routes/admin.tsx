import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";

import { getDefaultDashboardForRole, getUserRole, requireAdminAuth } from "@/utils/authGuards";
import { ClientOnly } from "@/components/ClientOnly";
import { useAuth } from "@/lib/auth";
import { useEffect } from "react";

export const Route = createFileRoute("/admin")({
  beforeLoad: ({ location }) => requireAdminAuth(location.href),
  component: AdminLayout,
});

function AdminLayout() {
  const { user } = useAuth();
  const nav = useNavigate();

  useEffect(() => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("access");
      if (!token) {
        nav({ to: "/auth", search: { tab: "signin", redirect: window.location.pathname } });
        return;
      }
      if (user) {
        const role = getUserRole(user);
        if (role !== "admin") {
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

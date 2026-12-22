import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import {
  Building2,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Trophy,
  UsersRound,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { DeployInfo } from "@/components/common/DeployInfo";
import { getUserRole } from "@/utils/authGuards";

interface CollegeShellProps {
  title: string;
  subtitle?: string;
  breadcrumb?: string[];
  actions?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
}

const ROLE_LABELS: Record<string, string> = {
  college_admin: "College Admin",
  college_club_head: "Club Head",
  college_club_member: "Club Member",
};

export function CollegeShell({
  title,
  subtitle,
  breadcrumb,
  actions,
  right,
  children,
}: CollegeShellProps) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [collapsed, setCollapsed] = useState(false);

  const role = getUserRole(user);
  const roleLabel = ROLE_LABELS[role] || "College Portal";
  const collegeName = user?.college_name || "College Workspace";

  const navItems = [
    { to: "/college/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { to: "/college/clubs", label: "Clubs & Roles", icon: UsersRound },
    { to: "/college/contests", label: "Contests", icon: Trophy },
  ];

  const handleLogout = () => {
    logout();
    nav({ to: "/college-login", search: {} });
  };

  return (
    <div className="min-h-screen bg-[#f5f5f5] text-foreground flex">
      <aside
        className={`hidden md:flex shrink-0 flex-col bg-white border-r border-border transition-all duration-200 ${
          collapsed ? "w-[68px]" : "w-[248px]"
        }`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-border/60 shrink-0">
          {!collapsed && (
            <Link to="/college/dashboard" className="flex items-center gap-2 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-[#fff4e6] border border-[#f7931e]/25 flex items-center justify-center shrink-0">
                <Building2 className="h-4 w-4 text-[#f7931e]" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-bold tracking-tight truncate">
                  {collegeName}
                </div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#f7931e]">
                  {roleLabel}
                </div>
              </div>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="p-1.5 rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.to === "/college/dashboard"
                ? pathname === "/college/dashboard" || pathname === "/college"
                : pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                title={collapsed ? item.label : undefined}
                className={`flex items-center gap-2.5 rounded-lg text-[13px] font-medium transition-colors ${
                  collapsed ? "justify-center px-2 py-2.5" : "px-3 py-2"
                } ${
                  active
                    ? "bg-[#fff4e6] text-[#d97706] font-semibold"
                    : "text-neutral-700 hover:bg-neutral-100 hover:text-neutral-950"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? "text-[#f7931e]" : "text-neutral-500"
                  }`}
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-border/60 shrink-0 space-y-2">
          {!collapsed && user && (
            <div className="px-2 py-1.5 rounded-lg bg-neutral-50 border border-border/60">
              <div className="text-xs font-semibold text-neutral-900 truncate">
                {[user.first_name, user.last_name].filter(Boolean).join(" ") ||
                  user.username}
              </div>
              <div className="text-[11px] text-neutral-500 truncate">{user.email}</div>
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className={`w-full flex items-center gap-2 rounded-lg text-xs font-medium text-neutral-600 hover:bg-red-50 hover:text-red-600 transition-colors ${
              collapsed ? "justify-center p-2" : "px-3 py-2"
            }`}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!collapsed && <span>Sign out</span>}
          </button>
          {!collapsed && <DeployInfo />}
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-border px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            {breadcrumb && breadcrumb.length > 0 && (
              <div className="flex items-center gap-1 text-[11px] text-neutral-500 mb-0.5">
                <span>College</span>
                {breadcrumb.map((part, idx) => (
                  <span key={`${part}-${idx}`} className="inline-flex items-center gap-1">
                    <ChevronRight className="h-3 w-3" />
                    <span>{part}</span>
                  </span>
                ))}
              </div>
            )}
            <h1 className="text-lg font-bold tracking-tight text-neutral-900 truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs text-neutral-500 truncate mt-0.5">{subtitle}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {actions}
            {right}
          </div>
        </header>

        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}

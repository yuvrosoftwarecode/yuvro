import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import {
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import authService from "@/services/authService";
import { analytics, GA4_EVENTS } from "@/services/analytics";
import {
  getDefaultDashboardForRole,
  getUserRole,
  isCollegeRole,
} from "@/utils/authGuards";

const searchSchema = z.object({
  redirect: z.string().optional(),
});

export const Route = createFileRoute("/college-login")({
  validateSearch: (search) => searchSchema.parse(search),
  beforeLoad: () => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("access");
      const userStr = localStorage.getItem("user");
      if (token && userStr) {
        try {
          const u = JSON.parse(userStr);
          const role = getUserRole(u);
          if (isCollegeRole(role)) {
            throw redirect({ to: "/college/dashboard" });
          }
        } catch (err) {
          if (err && typeof err === "object" && "to" in err) throw err;
        }
      }
    }
  },
  head: () => ({
    meta: [
      { title: "College Portal Login — Yuvro Labs" },
      {
        name: "description",
        content:
          "Sign in for college admins, club heads, and club members on Yuvro Labs.",
      },
    ],
  }),
  component: CollegeLoginPage,
});

function CollegeLoginPage() {
  const { login, logout } = useAuth();
  const nav = useNavigate();
  const search = Route.useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("Please enter both email and password.");
      return;
    }

    try {
      setLoading(true);
      setError("");
      const response = await authService.login(trimmedEmail, password);
      const role = getUserRole(response.user);

      if (!isCollegeRole(role)) {
        logout();
        setError(
          role === "admin" || role === "recruiter" || role === "student"
            ? `This account has role "${role}". Please sign in using the standard portal instead of College Login.`
            : "This account is not authorized for the College Portal. Contact your college administrator.",
        );
        return;
      }

      analytics.trackEvent(GA4_EVENTS.LOGIN, { method: "email", role });
      login(response.user, response.access);

      const isSafeRedirect =
        search?.redirect &&
        search.redirect.startsWith("/college") &&
        !search.redirect.includes("/college-login");
      const target = isSafeRedirect
        ? search.redirect!
        : getDefaultDashboardForRole(role);
      nav({ to: target });
    } catch (err: any) {
      setError(
        err?.response?.data?.detail ||
          err?.response?.data?.error ||
          err?.message ||
          "Invalid credentials. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen bg-[#FAFAF8] text-[#0A0A0A]"
      style={{ fontFamily: "'Inter Tight', Inter, system-ui, sans-serif" }}
    >
      <header className="border-b border-black/10">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link to="/" className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-md">
              <img
                src="/logo.png"
                alt="Yuvro"
                className="h-full w-full object-contain"
              />
            </div>
            <span className="text-[15px] font-semibold tracking-tight">
              Yuvro Labs
            </span>
          </Link>
          <Link
            to="/"
            className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#6B6B6B] hover:text-[#0A0A0A]"
          >
            ← Back
          </Link>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-12 px-6 py-8 lg:grid-cols-2 lg:py-12">
        {/* Left — editorial copy matching Recruiter Login */}
        <section className="flex flex-col justify-center">
          <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-[#6B6B6B]">
            <Building2 className="h-3.5 w-3.5 text-[#f7931e]" />
            College Workspace
          </div>
          <h1 className="mt-4 text-[44px] font-semibold leading-[1.05] tracking-[-0.02em] lg:text-[56px]">
            Sign in to your
            <br />
            <span className="relative inline-block">campus contest hub</span>
          </h1>
          <p className="mt-6 max-w-md text-[15px] leading-relaxed text-[#4A4A4A]">
            Manage college clubs, assign club heads and members, launch campus
            or inter-college coding contests, and track referral registrations
            in real time.
          </p>
          <ul className="mt-8 space-y-3 text-[13px] text-[#4A4A4A]">
            {[
              "College Admins · Manage clubs & assign club heads and members",
              "Club Heads · Create public or college-scoped coding contests",
              "Club Members · Share tracked contest invite links & referrals",
            ].map((t) => (
              <li key={t} className="flex items-center gap-3">
                <span className="h-1.5 w-1.5 rounded-full bg-[#F5A623]" />
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Right — login card */}
        <section className="flex items-center">
          <div className="w-full rounded-2xl border border-black/10 bg-white p-6">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#6B6B6B]">
                  Sign in
                </div>
                <h2 className="mt-1 text-[22px] font-semibold tracking-tight">
                  College access
                </h2>
              </div>
              <div className="grid h-10 w-10 place-items-center rounded-lg border border-black/10">
                <ShieldCheck className="h-4 w-4 text-[#0A0A0A]" />
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-orange-200 bg-orange-50/70 px-4 py-3 text-[12.5px] text-orange-950">
              Authorized for <strong>College Admins</strong>,{" "}
              <strong>Club Heads</strong>, and <strong>Club Members</strong>.
            </div>

            <form onSubmit={submit} className="mt-5 space-y-3">
              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-100 bg-red-50 p-2.5 text-sm text-red-600"
                >
                  {error}
                </div>
              )}

              <div>
                <label className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#6B6B6B]">
                  College Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@college.edu"
                  required
                  className="mt-1.5 w-full rounded-md border border-black/10 bg-white px-3 py-2 text-[14px] outline-none transition placeholder:text-[#9A9A9A] focus:border-[#0A0A0A]"
                />
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#6B6B6B]">
                  Password
                </label>
                <div className="relative mt-1.5">
                  <input
                    type={show ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="w-full rounded-md border border-black/10 bg-white px-3 py-2 pr-9 text-[14px] outline-none transition placeholder:text-[#9A9A9A] focus:border-[#0A0A0A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShow((s) => !s)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-[#6B6B6B] hover:text-[#0A0A0A]"
                    aria-label="Toggle password visibility"
                  >
                    {show ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#0A0A0A] px-4 py-2.5 text-[14px] font-medium text-white transition hover:bg-[#1f1f1f] disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Signing in...
                  </>
                ) : (
                  <>
                    Sign In
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>

              <div className="pt-2 text-center">
                <span className="text-[13px] text-[#6B6B6B]">
                  Student or platform user?{" "}
                </span>
                <Link
                  to="/auth"
                  search={{ tab: "signin" }}
                  className="text-[13px] font-medium text-[#f7931e] hover:underline"
                >
                  Standard login
                </Link>
              </div>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}

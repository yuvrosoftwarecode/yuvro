import { createFileRoute, Link } from "@tanstack/react-router";
import { ContestFormView } from "@/components/admin/contests/ContestFormView";
import { CollegeShell } from "@/components/college/CollegeShell";
import { useAuth } from "@/lib/auth";
import { getUserRole } from "@/utils/authGuards";

export const Route = createFileRoute("/college/contests/new")({
  component: CollegeCreateContestPage,
});

function CollegeCreateContestPage() {
  const { user } = useAuth();
  const role = getUserRole(user);

  if (role && role !== "college_club_head" && role !== "college_admin") {
    return (
      <CollegeShell
        title="Permission Required"
        breadcrumb={["Contests", "New"]}
      >
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
          Only <strong>College Admins</strong> and <strong>College Club Heads</strong> can create
          contests from the College Portal.{" "}
          <Link to="/college/contests" className="font-semibold underline">
            Back to Contests
          </Link>
        </div>
      </CollegeShell>
    );
  }

  return <ContestFormView portalMode="college" />;
}

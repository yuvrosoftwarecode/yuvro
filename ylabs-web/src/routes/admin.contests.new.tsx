import { createFileRoute, useRouterState } from "@tanstack/react-router";
import { ContestFormView } from "@/components/admin/contests/ContestFormView";

function AdminCreateContestPage() {
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const params = new URLSearchParams(searchStr || "");
  const collegeId = params.get("collegeId")?.trim() || undefined;
  const rawReturnTo = params.get("returnTo")?.trim() || undefined;
  const returnTo = rawReturnTo && rawReturnTo.startsWith("/") ? rawReturnTo : undefined;

  return <ContestFormView initialCollegeId={collegeId} returnTo={returnTo} />;
}

export const Route = createFileRoute("/admin/contests/new")({
  component: AdminCreateContestPage,
});

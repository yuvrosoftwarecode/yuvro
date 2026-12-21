import { createFileRoute } from "@tanstack/react-router";
import { ContestFormView } from "@/components/admin/contests/ContestFormView";

export const Route = createFileRoute("/college/contests/$id/edit")({
  component: CollegeEditContestPage,
});

function CollegeEditContestPage() {
  const { id } = Route.useParams();
  return <ContestFormView contestId={id} portalMode="college" />;
}

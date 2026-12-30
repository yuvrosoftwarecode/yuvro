import { createFileRoute } from "@tanstack/react-router";
import { ContestFormView } from "@/components/admin/contests/ContestFormView";

export const Route = createFileRoute("/admin/contests/$id/edit")({
  component: EditContestPage,
});

function EditContestPage() {
  const { id } = Route.useParams();
  return <ContestFormView contestId={id} />;
}

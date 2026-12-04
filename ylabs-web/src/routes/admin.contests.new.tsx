import { createFileRoute } from "@tanstack/react-router";
import { ContestFormView } from "@/components/admin/contests/ContestFormView";

export const Route = createFileRoute("/admin/contests/new")({
  component: () => <ContestFormView />,
});

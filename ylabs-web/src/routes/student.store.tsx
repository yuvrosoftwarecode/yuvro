import { createFileRoute } from "@tanstack/react-router";
import { YcoinStorePage } from "@/components/store/YcoinStorePage";

export const Route = createFileRoute("/student/store")({
  head: () => ({
    meta: [
      { title: "Ycoin Store — Yuvro Labs" },
      {
        name: "description",
        content:
          "Spend the Ycoins you earn from contests and streaks on shopping vouchers, mock interviews, AI credits, and premium job features.",
      },
    ],
  }),
  component: YcoinStorePage,
});

import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, Download, Loader2 } from "lucide-react";
import { StudentContestReportContent } from "@/components/student/contests/StudentContestReportContent";
import {
  contestService,
  extractContestApiError,
} from "@/services/contestService";

export const Route = createFileRoute("/student/contests/$contestId/analytics")({
  component: StudentContestAnalyticsPage,
});

function StudentContestAnalyticsPage() {
  const { contestId } = Route.useParams();
  const [analytics, setAnalytics] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    contestService
      .getStudentAnalytics(contestId, true)
      .then((data) => {
        if (active) setAnalytics(data);
      })
      .catch((err) => {
        if (active) {
          setError(extractContestApiError(err, "Failed to load contest analytics"));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [contestId]);

  if (loading) {
    return (
      <div className="min-h-screen">
        <main className="mx-auto max-w-[1200px] px-4 py-16 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#f7931e]" />
        </main>
      </div>
    );
  }

  if (error || !analytics) {
    return (
      <div className="min-h-screen">
        <main className="mx-auto max-w-[1200px] px-4 py-16 text-center space-y-4">
          <AlertCircle className="h-10 w-10 text-rose-500 mx-auto" />
          <h2 className="text-lg font-semibold">Analytics Unavailable</h2>
          <p className="text-xs text-muted-foreground">{error}</p>
          <Link
            to="/student/contests"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-4 py-2 text-xs font-medium hover:bg-muted/40"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Contests
          </Link>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <main className="mx-auto max-w-[1200px] px-4 py-8 space-y-6">
        <div className="flex items-center justify-between gap-4 print:hidden">
          <Link
            to="/student/contests"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted/40"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Contests
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#f7931e] hover:bg-[#e07d0d] text-white px-4 py-1.5 text-xs font-medium shadow-xs"
          >
            <Download className="h-3.5 w-3.5" /> Download PDF
          </button>
        </div>

        <StudentContestReportContent analytics={analytics} />
      </main>
    </div>
  );
}

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Clock, Crown, Loader2, Trophy } from "lucide-react";
import {
  contestService,
  type ContestLeaderboardEntry,
} from "@/services/contestService";

interface ContestLeaderboardProps {
  contestId: string;
  contestTitle?: string;
}

export function ContestLeaderboard({
  contestId,
  contestTitle,
}: ContestLeaderboardProps) {
  const [data, setData] = useState<ContestLeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [hasPrevious, setHasPrevious] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    contestService
      .getContestLeaderboard(String(contestId), currentPage)
      .then((res) => {
        if (!active) return;
        if (res && Array.isArray(res.results)) {
          setData(res.results);
          setTotalCount(res.count || res.results.length);
          setHasNext(Boolean(res.next));
          setHasPrevious(Boolean(res.previous));
        } else if (Array.isArray(res)) {
          setData(res as any);
          setTotalCount((res as any).length);
          setHasNext(false);
          setHasPrevious(false);
        } else {
          setData([]);
          setTotalCount(0);
        }
      })
      .catch(() => {
        if (active) setData([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [contestId, currentPage]);

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-[#f7931e]" />
        Loading rankings...
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <div className="px-5 py-4 border-b border-border/60 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-[#f7931e]" />
          <h3 className="text-sm font-semibold text-foreground">
            Leaderboard{contestTitle ? ` · ${contestTitle}` : ""}
          </h3>
        </div>
        {totalCount > 0 && (
          <span className="text-[11px] text-muted-foreground">
            {totalCount} ranked
          </span>
        )}
      </div>

      {data.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-muted-foreground">
          No submissions yet. Be the first!
        </div>
      ) : (
        <>
          {currentPage === 1 && data.length >= 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-4 border-b border-border/50 bg-muted/20">
              {data.slice(0, 3).map((entry) => (
                <div
                  key={entry.user_id}
                  className={`rounded-lg border p-3 text-center bg-card ${
                    entry.rank === 1 ? "border-[#f7931e]/60 shadow-xs" : "border-border/70"
                  }`}
                >
                  <div className="flex items-center justify-center gap-1 text-xs font-semibold text-[#f7931e]">
                    {entry.rank === 1 && <Crown className="h-3.5 w-3.5" />}
                    <span>#{entry.rank}</span>
                  </div>
                  <div className="mt-1 text-xs font-semibold text-foreground truncate">
                    {entry.user_name || entry.user}
                  </div>
                  {entry.college && entry.college !== "N/A" && (
                    <div className="text-[10px] text-muted-foreground truncate">
                      {entry.college}
                    </div>
                  )}
                  <div className="mt-1.5 text-sm font-bold text-foreground">
                    {entry.score} pts
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="divide-y divide-border/50">
            {data.map((entry) => (
              <div
                key={`${entry.rank}-${entry.user_id}`}
                className="px-5 py-3 flex items-center justify-between gap-3 text-xs hover:bg-muted/20 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-7 text-center font-mono font-semibold text-muted-foreground shrink-0">
                    #{entry.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="font-medium text-foreground truncate">
                      {entry.user_name || entry.user}
                    </div>
                    {entry.college && entry.college !== "N/A" && (
                      <div className="text-[11px] text-muted-foreground truncate">
                        {entry.college}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  {entry.time_taken && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Clock className="h-3 w-3" />
                      {entry.time_taken}
                    </span>
                  )}
                  <span className="font-semibold text-[#f7931e] min-w-[52px] text-right">
                    {entry.score} pts
                  </span>
                </div>
              </div>
            ))}
          </div>

          {(hasPrevious || hasNext) && (
            <div className="px-5 py-3 border-t border-border/60 flex items-center justify-between text-xs text-muted-foreground">
              <button
                type="button"
                disabled={!hasPrevious}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border hover:bg-muted/40 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <span>Page {currentPage}</span>
              <button
                type="button"
                disabled={!hasNext}
                onClick={() => setCurrentPage((p) => p + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border hover:bg-muted/40 disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

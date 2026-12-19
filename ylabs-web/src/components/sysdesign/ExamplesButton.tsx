import { useEffect, useState } from "react";
import { BookOpen } from "lucide-react";

/**
 * Examples trigger that renders label + icon with a running glowing border
 * for 1.8s on page/tab open, then smoothly collapses down to the icon alone.
 */
export function ExamplesButton({
  onClick,
  triggerKey,
  className = "",
}: {
  onClick: () => void;
  triggerKey?: string;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    setExpanded(true);
    const timer = window.setTimeout(() => {
      setExpanded(false);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [triggerKey]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="View Examples"
      title="View Examples"
      className={`group relative inline-flex h-7 shrink-0 items-center justify-center overflow-hidden rounded-md border transition-all duration-300 ease-out cursor-pointer ${
        expanded
          ? "border-[#BFD0F2] bg-[#EEF3FC] px-2 text-[#2E5BC0]"
          : "border-slate-200 bg-white px-1.5 text-slate-500 hover:border-[#BFD0F2] hover:bg-[#EEF3FC] hover:px-2 hover:text-[#3B6FD4]"
      } ${className}`}
    >
      {expanded && (
        <span key={triggerKey ?? "init"} aria-hidden="true" className="examples-glow-beam" />
      )}
      <BookOpen className="relative z-10 h-3.5 w-3.5 shrink-0" />
      <span
        className={`relative z-10 overflow-hidden whitespace-nowrap text-[11px] font-medium transition-all duration-300 ease-out ${
          expanded
            ? "ml-1 max-w-[60px] opacity-100"
            : "ml-0 max-w-0 opacity-0 group-hover:ml-1 group-hover:max-w-[60px] group-hover:opacity-100"
        }`}
      >
        Examples
      </span>
    </button>
  );
}

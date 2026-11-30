import * as React from "react";
import * as P from "@radix-ui/react-progress";
import { cn } from "@/lib/utils";

export const Progress = ({ value, className }: { value: number; className?: string }) => (
  <P.Root
    className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
    value={value}
  >
    <P.Indicator
      className="h-full rounded-full bg-[#C58500] transition-all"
      style={{ width: `${value}%` }}
    />
  </P.Root>
);

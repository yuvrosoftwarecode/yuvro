import * as React from "react";
import * as G from "@radix-ui/react-toggle-group";
import { cn } from "@/lib/utils";

export const ToggleGroup = React.forwardRef<
  React.ElementRef<typeof G.Root>,
  React.ComponentPropsWithoutRef<typeof G.Root>
>(({ className, ...props }, ref) => (
  <G.Root
    ref={ref}
    type="single"
    className={cn("grid gap-2", className)}
    {...props}
  />
));
ToggleGroup.displayName = "StoreToggleGroup";

export const ToggleItem = React.forwardRef<
  React.ElementRef<typeof G.Item>,
  React.ComponentPropsWithoutRef<typeof G.Item>
>(({ className, ...props }, ref) => (
  <G.Item
    ref={ref}
    className={cn(
      "rounded-md border border-border bg-card px-2 py-2 text-sm font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground data-[state=on]:border-foreground data-[state=on]:bg-muted data-[state=on]:text-foreground cursor-pointer text-center",
      className
    )}
    {...props}
  />
));
ToggleItem.displayName = "StoreToggleItem";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-md text-[14.5px] font-medium transition-colors disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground cursor-pointer disabled:cursor-not-allowed",
  {
    variants: {
      variant: {
        default: "bg-[#F7931E] text-white hover:bg-[#E5820F]",
        outline:
          "border border-foreground bg-transparent text-foreground hover:bg-foreground hover:text-background disabled:border-border",
        link: "bg-transparent px-0 text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:bg-transparent",
      },
      size: {
        default: "h-10 px-5",
        sm: "h-9 px-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), variant === "link" && "h-auto", className)}
      {...props}
    />
  )
);
Button.displayName = "StoreButton";

import React from "react";
import { Coin } from "./Coin";
import { Progress } from "./ui/progress";
import { fmt } from "./AnimatedNumber";

export const Price = ({ value, className = "" }: { value: number; className?: string }) => (
  <span className={"num inline-flex items-center gap-1.5 text-[17px] font-semibold " + className}>
    <Coin className="h-5 w-5" />
    {fmt(value)}
  </span>
);

export function Shortfall({ price, balance }: { price: number; balance: number }) {
  if (balance >= price) return null;
  return (
    <div className="space-y-1.5">
      <div className="num text-[13px] text-muted-foreground">
        {fmt(price - balance)} more Ycoins to go
      </div>
      <Progress value={Math.max(2, Math.min(100, (balance / price) * 100))} />
    </div>
  );
}

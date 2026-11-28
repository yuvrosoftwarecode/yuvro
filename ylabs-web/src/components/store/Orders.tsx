import React from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import { Button } from "./ui/button";
import { Coin } from "./Coin";
import { fmt } from "./AnimatedNumber";

export interface Order {
  id: string;
  name: string;
  price: number;
  status: string;
  date?: string;
}

export function Orders({
  open,
  orders,
  onClose,
}: {
  open: boolean;
  orders: Order[];
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[520px]">
        <DialogTitle>My orders</DialogTitle>
        <DialogDescription className="mt-1">
          {orders.length
            ? "Everything you have redeemed in this session."
            : "You have not redeemed anything yet."}
        </DialogDescription>
        {orders.length > 0 && (
          <ul className="mt-5 max-h-[320px] divide-y divide-border overflow-auto">
            {orders.map((o) => (
              <li key={o.id} className="flex items-start justify-between gap-4 py-3">
                <div>
                  <div className="text-[14.5px] font-medium text-foreground">{o.name}</div>
                  <div className="num text-[13px] text-muted-foreground">
                    Order {o.id} · {o.status}
                  </div>
                </div>
                <span className="num inline-flex shrink-0 items-center gap-1.5 text-[14.5px] font-semibold text-foreground">
                  <Coin className="h-4 w-4" />
                  {fmt(o.price)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-5 flex justify-end">
          <Button onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

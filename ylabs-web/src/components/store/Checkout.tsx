import React, { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import { Button } from "./ui/button";
import { Coin } from "./Coin";
import { fmt } from "./AnimatedNumber";
import { RedeemItemPayload } from "./Vouchers";

const SUB = {
  voucher: "The voucher code is emailed to you within 24 hours.",
  digital: "Added to your Yuvro account as soon as you confirm.",
};

export function Checkout({
  item,
  balance,
  defaultEmail = "",
  onConfirm,
  onClose,
}: {
  item: RedeemItemPayload | null;
  balance: number;
  defaultEmail?: string;
  onConfirm: (item: RedeemItemPayload, email: string) => Promise<string> | string;
  onClose: () => void;
}) {
  const [email, setEmail] = useState(defaultEmail);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setDone(null);
    setErr("");
    setEmail(defaultEmail);
  }, [item, defaultEmail]);

  const open = Boolean(item);

  const confirm = async () => {
    if (!item) return;
    if (item.kind === "voucher" && !/^\S+@\S+\.\S+$/.test(email)) {
      setErr("Enter a valid email address.");
      return;
    }
    setSubmitting(true);
    try {
      const orderId = await onConfirm(item, email);
      setDone(orderId);
    } catch (e: any) {
      setErr(e?.message || "Failed to complete redemption.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {item && !done && (
          <>
            <DialogTitle>Redeem {item.name}</DialogTitle>
            <DialogDescription className="mt-1">{SUB[item.kind]}</DialogDescription>
            <div className="num mt-5 space-y-2 rounded-md bg-muted p-4 text-[14.5px]">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Price</span>
                <b className="inline-flex items-center gap-1.5 text-foreground">
                  <Coin className="h-4 w-4" />
                  {fmt(item.price)}
                </b>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Balance after</span>
                <b className="inline-flex items-center gap-1.5 text-foreground">
                  <Coin className="h-4 w-4" />
                  {fmt(balance - item.price)}
                </b>
              </div>
            </div>
            {item.kind === "voucher" && (
              <div className="mt-4">
                <label htmlFor="em" className="mb-1.5 block text-[13.5px] font-medium text-foreground">
                  Send code to
                </label>
                <input
                  id="em"
                  type="email"
                  value={email}
                  placeholder="your.email@example.com"
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setErr("");
                  }}
                  className="h-10 w-full rounded-md border border-border bg-transparent px-3 text-foreground outline-none focus:border-foreground"
                />
                <p className="mt-1.5 min-h-[18px] text-[13px] text-destructive">{err}</p>
              </div>
            )}
            <div className="mt-5 flex items-center justify-end gap-5">
              <Button variant="link" onClick={onClose} disabled={submitting}>
                Cancel
              </Button>
              <Button onClick={confirm} disabled={submitting}>
                {submitting ? "Processing..." : "Confirm redeem"}
              </Button>
            </div>
          </>
        )}
        {item && done && (
          <>
            <DialogTitle>Done</DialogTitle>
            <DialogDescription className="mt-1">
              {item.kind === "voucher"
                ? `Your code will arrive at ${email} within 24 hours.`
                : `${item.name} is now on your account.`}
            </DialogDescription>
            <div className="mt-5 space-y-1 rounded-md bg-muted p-4 text-[14.5px]">
              <div className="font-medium text-foreground">{item.name}</div>
              <div className="num text-muted-foreground">Order {done}</div>
            </div>
            <div className="mt-5 flex justify-end">
              <Button onClick={onClose}>Close</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

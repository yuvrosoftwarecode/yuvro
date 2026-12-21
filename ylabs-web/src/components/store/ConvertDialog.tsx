import React, { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import { Button } from "./ui/button";
import { Coin } from "./Coin";
import { fmt } from "./AnimatedNumber";

export function ConvertDialog({
  open,
  onOpenChange,
  userYp = 0,
  onConvert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userYp?: number;
  onConvert: (ypAmount: number) => Promise<void>;
}) {
  const maxConvertible = Math.floor(Math.max(0, userYp) / 100) * 100;
  const [raw, setRaw] = useState(() => String(maxConvertible || 0));
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open) {
      setErr("");
      setRaw(String(Math.floor(Math.max(0, userYp) / 100) * 100));
    }
  }, [open, userYp]);

  const entered = Math.min(+raw.replace(/\D/g, "") || 0, 100000000);
  const ypUsed = Math.floor(entered / 100) * 100;
  const ycoinsEarned = (ypUsed / 100) * 10;
  const exceedsBalance = ypUsed > userYp;
  const canConvert = ypUsed >= 100 && !exceedsBalance && !submitting;

  const handleConvert = async () => {
    if (ypUsed < 100) {
      setErr("Enter at least 100 YP to convert.");
      return;
    }
    if (exceedsBalance) {
      setErr(`You only have ${fmt(userYp)} YP available.`);
      return;
    }
    setErr("");
    setSubmitting(true);
    try {
      await onConvert(ypUsed);
      onOpenChange(false);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed to convert YP to Ycoins.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !submitting && onOpenChange(o)}>
      <DialogContent className="max-w-[460px]">
        <DialogTitle>Convert YP to Ycoins</DialogTitle>
        <DialogDescription className="mt-1">
          100 YP = 10 Ycoins. YP converts in blocks of 100 and deducts from your YP balance.
        </DialogDescription>

        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-[13.5px]">
            <label htmlFor="convert-yp-input" className="font-medium text-foreground">
              YP to convert
            </label>
            <button
              type="button"
              onClick={() => {
                setRaw(String(maxConvertible));
                setErr("");
              }}
              disabled={maxConvertible < 100 || submitting}
              className="num text-[13px] font-medium text-[#F7931E] hover:underline disabled:text-muted-foreground disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
            >
              Use max ({fmt(maxConvertible)} YP)
            </button>
          </div>
          <input
            id="convert-yp-input"
            inputMode="numeric"
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setErr("");
            }}
            className="num h-10 w-full rounded-md border border-border bg-transparent px-3 text-foreground outline-none focus:border-foreground"
          />

          <div className="num mt-3 space-y-1.5 rounded-md bg-muted p-4 text-[14.5px]">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Converting</span>
              <b className="text-foreground">{fmt(ypUsed)} YP</b>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">You receive</span>
              <b className="inline-flex items-center gap-1.5 text-foreground">
                <Coin className="h-4 w-4" />
                {fmt(ycoinsEarned)} Ycoins
              </b>
            </div>
            <div className="flex items-center justify-between text-[13px] text-muted-foreground">
              <span>Remaining YP after</span>
              <span>{fmt(Math.max(0, userYp - ypUsed))} YP</span>
            </div>
          </div>

          <p className="mt-2 min-h-[18px] text-[13px] text-destructive">
            {err ||
              (exceedsBalance
                ? `Exceeds your available ${fmt(userYp)} YP.`
                : userYp < 100
                  ? `You have ${fmt(userYp)} YP available. Earn at least 100 YP to convert.`
                  : "")}
          </p>
        </div>

        <div className="mt-4 flex items-center justify-end gap-5">
          <Button variant="link" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleConvert} disabled={!canConvert}>
            {submitting ? "Converting..." : "Convert"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

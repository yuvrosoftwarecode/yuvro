import React, { useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import { Button } from "./ui/button";
import { AMOUNTS } from "./data";
import { fmt } from "./AnimatedNumber";

const STEPS = [
  ["Earn", "You earn YP and Ycoins by staying active on Yuvro."],
  ["Convert", "Convert your YP to Ycoins. 100 YP = 10 Ycoins."],
  ["Redeem", "Pick a voucher, press Redeem and confirm your email address."],
  ["Spend", "The code is emailed within 24 hours. Enter it at checkout on the retailer's app or website. It is valid for 12 months from the date it is issued."],
];

const H = ({ children }: { children: React.ReactNode }) => (
  <h4 className="mb-3 text-[13px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
    {children}
  </h4>
);

const Row = ({ a, b, c }: { a: string; b: string; c: string }) => (
  <div className="num grid grid-cols-3 gap-3 py-2 text-[14.5px]">
    <span>{a}</span>
    <span className="text-muted-foreground">{b}</span>
    <span className="text-right font-medium">{c}</span>
  </div>
);

export function HowItWorks({
  open,
  onOpenChange,
  userYp,
  onConvert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userYp?: number;
  onConvert?: (ypAmount: number) => Promise<void>;
}) {
  const [raw, setRaw] = useState(() => (userYp !== undefined ? String(userYp) : "0"));
  const [converting, setConverting] = useState(false);
  const [convertError, setConvertError] = useState("");

  React.useEffect(() => {
    if (userYp !== undefined) {
      setRaw(String(userYp));
    }
    setConvertError("");
  }, [userYp, open]);

  const yp = Math.min(+raw.replace(/\D/g, "") || 0, 100000000);
  const yc = Math.floor(yp / 100) * 10;
  const left = yp % 100;
  const ypToUse = yp - left;
  const availableYp = userYp ?? 0;
  const canConvert = Boolean(onConvert) && ypToUse >= 100 && ypToUse <= availableYp && !converting;

  const handleConvert = async () => {
    if (!onConvert) return;
    if (ypToUse < 100) {
      setConvertError("Minimum 100 YP is required to convert.");
      return;
    }
    if (ypToUse > availableYp) {
      setConvertError(`You only have ${fmt(availableYp)} YP available.`);
      return;
    }
    setConvertError("");
    setConverting(true);
    try {
      await onConvert(ypToUse);
    } catch (e: unknown) {
      setConvertError(e instanceof Error ? e.message : "Failed to convert YP.");
    } finally {
      setConverting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[540px]">
        <DialogTitle>How the store works</DialogTitle>
        <DialogDescription className="mt-1">From YP to a real shopping voucher.</DialogDescription>

        <ol className="mt-6 space-y-4">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="flex gap-4">
              <span className="num w-5 shrink-0 text-[15px] font-semibold text-muted-foreground">
                {i + 1}
              </span>
              <div>
                <div className="text-[15px] font-medium text-foreground">{t}</div>
                <p className="mt-0.5 text-sm text-muted-foreground">{d}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-8">
          <H>Convert YP to Ycoins</H>
          <p className="mb-3 text-sm text-muted-foreground">
            100 YP = 10 Ycoins. YP convert in blocks of 100.
          </p>
          <label htmlFor="yp" className="mb-1.5 block text-[13.5px] font-medium text-foreground">
            Your YP
          </label>
          <input
            id="yp"
            inputMode="numeric"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            className="h-10 w-full rounded-md border border-border bg-transparent px-3 text-foreground outline-none focus:border-foreground"
          />
          <div className="num mt-3 rounded-md bg-muted p-4 text-[14.5px]">
            <div className="text-foreground">
              <b>{fmt(yp - left)} YP</b> converts to <b>{fmt(yc)} Ycoins</b>
            </div>
            <div className="mt-0.5 text-muted-foreground">
              Worth ₹{fmt(yc / 10)} in vouchers{left ? ` · ${left} YP left over` : ""}
            </div>
          </div>
          {onConvert && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="min-h-[18px] text-[13px] text-destructive">
                {convertError || (ypToUse > availableYp ? `Exceeds your ${fmt(availableYp)} YP balance.` : "")}
              </span>
              <Button size="sm" onClick={handleConvert} disabled={!canConvert}>
                {converting ? "Converting..." : "Convert"}
              </Button>
            </div>
          )}
        </div>

        <div className="mt-8">
          <H>Voucher prices</H>
          <p className="mb-2 text-sm text-muted-foreground">
            10 Ycoins = ₹1, so 100 YP = ₹1 as well.
          </p>
          <div className="divide-y divide-border">
            <div className="num grid grid-cols-3 gap-3 pb-2 text-[12.5px] text-muted-foreground">
              <span>Voucher</span>
              <span>Ycoins</span>
              <span className="text-right">YP needed</span>
            </div>
            {AMOUNTS.map((a) => (
              <Row
                key={a}
                a={`₹${fmt(a)}`}
                b={fmt(a * 10)}
                c={fmt(a * 100)}
              />
            ))}
          </div>
        </div>

        <p className="mt-6 text-[12.5px] leading-[19px] text-muted-foreground">
          Vouchers are available to users in India. Brand names and logos belong to their owners.
        </p>
        <div className="mt-5 flex justify-end">
          <Button onClick={() => onOpenChange(false)}>Got it</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

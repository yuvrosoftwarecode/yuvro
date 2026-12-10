import React, { useState } from "react";
import { BRANDS, AMOUNTS, Brand } from "./data";
import { Price, Shortfall } from "./Price";
import { Section } from "./Section";
import { Button } from "./ui/button";
import { ToggleGroup, ToggleItem } from "./ui/toggle-group";
import { HowItWorks } from "./HowItWorks";
import { fmt } from "./AnimatedNumber";

export interface RedeemItemPayload {
  kind: "voucher" | "digital";
  name: string;
  price: number;
  itemType?: "ai_credits" | "mock_interview" | "voucher" | "job_account";
  itemId?: string;
  quantity?: number;
  amountInr?: number;
}

function Logo({ brand }: { brand: Brand }) {
  return (
    <div className="grid h-[120px] place-items-center rounded-md border border-border bg-white px-6">
      {brand.logo ? (
        <img src={brand.logo} alt={brand.name} className="max-h-[56px] max-w-[70%] object-contain" />
      ) : (
        <span className="text-[28px] font-bold tracking-tight text-neutral-800">{brand.name}</span>
      )}
    </div>
  );
}

function VoucherCard({
  brand,
  balance,
  onRedeem,
}: {
  brand: Brand;
  balance: number;
  onRedeem: (item: RedeemItemPayload) => void;
}) {
  const [amt, setAmt] = useState(500);
  const price = amt * 10;
  return (
    <article className="flex flex-col rounded-lg border border-border bg-card p-5">
      <Logo brand={brand} />
      <div className="mt-4 text-[13px] text-muted-foreground">{brand.site}</div>
      <ToggleGroup
        value={String(amt)}
        onValueChange={(v) => v && setAmt(+v)}
        className="mt-3 grid-cols-3"
        aria-label={brand.name + " amount"}
      >
        {AMOUNTS.map((a) => (
          <ToggleItem key={a} value={String(a)}>
            ₹{fmt(a)}
          </ToggleItem>
        ))}
      </ToggleGroup>
      <div className="mt-5 space-y-3">
        <Shortfall price={price} balance={balance} />
        <div className="flex items-center justify-between gap-3">
          <Price value={price} />
          <Button
            disabled={balance < price}
            onClick={() =>
              onRedeem({
                kind: "voucher",
                name: `${brand.name} ${brand.kind} · ₹${fmt(amt)}`,
                price,
                itemType: "voucher",
                itemId: brand.id,
                amountInr: amt,
              })
            }
          >
            Redeem
          </Button>
        </div>
      </div>
    </article>
  );
}

export function Vouchers({
  balance,
  userYp,
  onRedeem,
  onConvert,
}: {
  balance: number;
  userYp?: number;
  onRedeem: (item: RedeemItemPayload) => void;
  onConvert?: (ypAmount: number) => Promise<void>;
}) {
  const [how, setHow] = useState(false);
  return (
    <Section
      title="Shopping vouchers"
      note={
        <>
          India only · 10 Ycoins = ₹1 ·{" "}
          <button
            onClick={() => setHow(true)}
            className="font-medium text-foreground underline underline-offset-4 cursor-pointer"
          >
            How it works?
          </button>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        {BRANDS.map((b) => (
          <VoucherCard key={b.id} brand={b} balance={balance} onRedeem={onRedeem} />
        ))}
      </div>
      <HowItWorks open={how} onOpenChange={setHow} userYp={userYp} onConvert={onConvert} />
    </Section>
  );
}

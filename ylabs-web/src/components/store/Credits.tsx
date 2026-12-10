import React, { useEffect, useState } from "react";
import { CREDITS, CreditOption } from "./data";
import { Price, Shortfall } from "./Price";
import { Section } from "./Section";
import { Button } from "./ui/button";
import { fmt } from "./AnimatedNumber";
import { RedeemItemPayload } from "./Vouchers";
import { creditService } from "@/services/creditService";

export function Credits({
  balance,
  onRedeem,
}: {
  balance: number;
  onRedeem: (item: RedeemItemPayload) => void;
}) {
  const [packs, setPacks] = useState<CreditOption[]>(CREDITS);

  useEffect(() => {
    creditService
      .getPacks()
      .then((realPacks) => {
        const active = (realPacks || []).filter(
          (p) => !p.name?.toLowerCase().includes("free") && p.credits > 0 && p.price_inr > 0
        );
        if (active.length > 0) {
          const mapped: CreditOption[] = active.slice(0, 3).map((p) => ({
            id: p.id,
            credits: p.credits,
            price: Math.round(Number(p.price_inr) * 10),
          }));
          setPacks(mapped);
        }
      })
      .catch(() => {});
  }, []);

  return (
    <Section title="AI credits" note="Spend them on Vitarka AI">
      <div className="grid gap-6 md:grid-cols-3">
        {packs.map((c) => (
          <article key={c.id} className="flex flex-col rounded-lg border border-border bg-card p-6">
            <div className="num text-[44px] font-bold leading-none tracking-tight text-foreground">
              {fmt(c.credits)}
            </div>
            <div className="mt-1 text-sm text-muted-foreground">AI credits</div>
            <div className="num mt-4 text-[13px] text-muted-foreground">
              {(c.price / c.credits).toFixed(1)} Ycoins per credit
            </div>
            <div className="mt-auto space-y-3 pt-6">
              <Shortfall price={c.price} balance={balance} />
              <div className="flex items-center justify-between gap-3">
                <Price value={c.price} />
                <Button
                  disabled={balance < c.price}
                  onClick={() =>
                    onRedeem({
                      kind: "digital",
                      name: `${fmt(c.credits)} AI credits`,
                      price: c.price,
                      itemType: "ai_credits",
                      itemId: c.id,
                      quantity: c.credits,
                    })
                  }
                >
                  Redeem
                </Button>
              </div>
            </div>
          </article>
        ))}
      </div>
      <p className="mt-6 max-w-[620px] text-[13px] leading-5 text-muted-foreground">
        Credits are used for code review, hints inside labs and resume feedback. Unused credits stay on your account and do not expire.
      </p>
    </Section>
  );
}

import React, { useState } from "react";
import { JOB_PLANS } from "./data";
import { Price, Shortfall } from "./Price";
import { Section } from "./Section";
import { Button } from "./ui/button";
import { ToggleGroup, ToggleItem } from "./ui/toggle-group";
import { RedeemItemPayload } from "./Vouchers";

export function JobAccount({
  balance,
  onRedeem,
}: {
  balance: number;
  onRedeem: (item: RedeemItemPayload) => void;
}) {
  const [id, setId] = useState("job-3");
  const plan = JOB_PLANS.find((p) => p.id === id) || JOB_PLANS[1];

  return (
    <Section title="Premium job account" note="Applies to your Yuvro profile">
      <article className="grid gap-8 rounded-lg border border-border bg-card p-7 md:grid-cols-[1fr_380px]">
        <div>
          <h3 className="text-[22px] font-semibold tracking-tight text-foreground">
            Get found by companies that are hiring
          </h3>
          <p className="mt-1.5 max-w-[460px] text-[15px] text-muted-foreground">
            Upgrade your job profile for as long as you need it.
          </p>
          <p className="mt-5 max-w-[460px] text-[12.5px] leading-[19px] text-muted-foreground">
            Includes exclusive job calls from hiring companies, priority visibility to recruiters, early access to new openings and a verified skills summary on your profile.
          </p>
        </div>
        <div className="flex flex-col">
          <ToggleGroup
            value={id}
            onValueChange={(v) => v && setId(v)}
            className="grid-cols-3"
            aria-label="Duration"
          >
            {JOB_PLANS.map((p) => (
              <ToggleItem key={p.id} value={p.id} className="py-2.5">
                {p.label}
              </ToggleItem>
            ))}
          </ToggleGroup>
          <div className="mt-auto space-y-3 pt-6">
            <Shortfall price={plan.price} balance={balance} />
            <div className="flex items-center justify-between gap-3">
              <Price value={plan.price} />
              <Button
                disabled={balance < plan.price}
                onClick={() =>
                  onRedeem({
                    kind: "digital",
                    name: `Premium job account · ${plan.label}`,
                    price: plan.price,
                    itemType: "job_account",
                    itemId: plan.id,
                  })
                }
              >
                Redeem
              </Button>
            </div>
          </div>
        </div>
      </article>
    </Section>
  );
}

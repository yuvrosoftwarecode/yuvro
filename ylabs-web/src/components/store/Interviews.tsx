import React, { useEffect, useState } from "react";
import { ROLES, PACKS, packPrice, Role } from "./data";
import { Price, Shortfall } from "./Price";
import { Section } from "./Section";
import { Button } from "./ui/button";
import { ToggleGroup, ToggleItem } from "./ui/toggle-group";
import { RedeemItemPayload } from "./Vouchers";
import { fetchBackendMockInterviews } from "@/services/mockInterviewService";

function RoleCard({
  r,
  balance,
  onRedeem,
}: {
  r: Role;
  balance: number;
  onRedeem: (item: RedeemItemPayload) => void;
}) {
  const [n, setN] = useState(1);
  const pack = PACKS.find((p) => p.n === n) || PACKS[0];
  const price = packPrice(r.price, pack);
  const was = r.price * n;
  return (
    <article className="flex flex-col rounded-lg border border-border bg-card p-6">
      <h3 className="text-[19px] font-semibold tracking-tight text-foreground">{r.title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{r.blurb}</p>
      <div className="mt-3 text-[13px] text-muted-foreground">
        {r.mins} min each · AI interviewer · live code editor · scored report
      </div>
      <ToggleGroup
        value={String(n)}
        onValueChange={(v) => v && setN(+v)}
        className="mt-5 grid-cols-3"
        aria-label="Number of interviews"
      >
        {PACKS.map((p) => (
          <ToggleItem key={p.n} value={String(p.n)} className="py-2.5">
            <div className="font-medium">
              {p.n} {p.n === 1 ? "interview" : "interviews"}
            </div>
            <div className="mt-0.5 text-[12px] font-normal text-muted-foreground">
              {p.off ? `Save ${p.off}%` : "Single"}
            </div>
          </ToggleItem>
        ))}
      </ToggleGroup>
      <div className="mt-auto space-y-3 pt-6">
        <Shortfall price={price} balance={balance} />
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <Price value={price} />
            {pack.off > 0 && (
              <span className="num text-[13px] text-muted-foreground line-through">
                {was.toLocaleString("en-IN")}
              </span>
            )}
          </div>
          <Button
            disabled={balance < price}
            onClick={() =>
              onRedeem({
                kind: "digital",
                name: `${n} AI mock ${n === 1 ? "interview" : "interviews"}: ${r.title}`,
                price,
                itemType: "mock_interview",
                itemId: r.id,
                quantity: n,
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

export function Interviews({
  balance,
  onRedeem,
}: {
  balance: number;
  onRedeem: (item: RedeemItemPayload) => void;
}) {
  const [roles, setRoles] = useState<Role[]>(ROLES);

  useEffect(() => {
    fetchBackendMockInterviews("ylabs")
      .then((items) => {
        if (items && items.length > 0) {
          const realRoles: Role[] = items.slice(0, 4).map((it) => ({
            id: it.id || it.slug,
            title: it.title,
            blurb: it.description || "APIs, architecture, and live coding with instant evaluation.",
            mins: it.duration || 30,
            price: 2000,
          }));
          setRoles(realRoles);
        }
      })
      .catch(() => {});
  }, []);

  return (
    <Section title="AI mock interviews" note="Credits are added to your account instantly">
      <div className="grid gap-6 md:grid-cols-2">
        {roles.map((r) => (
          <RoleCard key={r.id} r={r} balance={balance} onRedeem={onRedeem} />
        ))}
      </div>
    </Section>
  );
}

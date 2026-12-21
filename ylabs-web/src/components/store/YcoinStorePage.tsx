import React, { useEffect, useState } from "react";
import { Toaster, toast } from "sonner";
import { CoinDefs, Coin } from "./Coin";
import { AnimatedNumber, fmt } from "./AnimatedNumber";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import { Vouchers, RedeemItemPayload } from "./Vouchers";
import { Interviews } from "./Interviews";
import { Credits } from "./Credits";
import { JobAccount } from "./JobAccount";
import { Checkout } from "./Checkout";
import { ConvertDialog } from "./ConvertDialog";
import { Orders, Order } from "./Orders";
import { Button } from "./ui/button";
import { convertYp, getStoreState, redeem } from "@/services/storeAdapter";
import { useCreditWallet } from "@/context/CreditWalletContext";
import "./store.css";

const TABS: Array<[string, string]> = [
  ["vouchers", "Vouchers"],
  ["interviews", "Mock interviews"],
  ["credits", "AI credits"],
  ["job", "Premium job account"],
];

export function YcoinStorePage() {
  const { refreshWallet } = useCreditWallet();
  const [balance, setBalance] = useState(0);
  const [userYp, setUserYp] = useState<number | undefined>(undefined);
  const [userEmail, setUserEmail] = useState("");
  const [tab, setTab] = useState("vouchers");
  const [item, setItem] = useState<RedeemItemPayload | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [showOrders, setShowOrders] = useState(false);
  const [showConvert, setShowConvert] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    getStoreState().then((state) => {
      setBalance(state.ycoins);
      setUserYp(state.yp);
      setUserEmail(state.email);
      setOrders(state.orders);
      setIsLoaded(true);
    }).catch(() => {
      setIsLoaded(true);
    });
  }, []);

  const confirm = async (it: RedeemItemPayload, targetEmail: string) => {
    const res = await redeem({
      itemId: it.itemId || it.name,
      itemName: it.name,
      itemType: it.itemType,
      kind: it.kind,
      price: it.price,
      quantity: it.quantity,
      amountInr: it.amountInr,
      email: targetEmail,
    });
    setBalance(res.ycoins);
    if (it.itemType === "ai_credits") {
      refreshWallet(true).catch(() => {});
    }
    setOrders((o) => [
      { id: res.orderId, name: it.name, price: it.price, status: res.status, date: new Date().toISOString() },
      ...o,
    ]);
    toast.success(
      it.kind === "voucher"
        ? "Redeemed. Check your email for the code."
        : "Redeemed. It is on your account."
    );
    return res.orderId;
  };

  const handleConvertYp = async (ypAmount: number) => {
    const res = await convertYp(ypAmount);
    setBalance(res.ycoins);
    setUserYp(res.ypLeft);
    toast.success(`Converted ${fmt(res.ypUsed)} YP to ${fmt(res.ycoinsEarned)} Ycoins.`);
  };

  return (
    <div className="store-root min-h-[calc(100vh-56px)] bg-background text-foreground">
      <CoinDefs />
      <main className="mx-auto max-w-[1200px] px-8 pb-24 pt-10">
        <div className="mb-10 flex flex-wrap items-center justify-between gap-8">
          <div>
            <h1 className="text-[36px] font-bold leading-[1.15] tracking-tight text-foreground">
              Ycoin Store
            </h1>
            <p className="mt-2 max-w-[520px] text-muted-foreground">
              Spend the Ycoins you earn from contests and streaks on things that move your career forward.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Coin className="coin-spin h-[72px] w-[72px]" />
            <div>
              <div className="text-[13px] text-muted-foreground">Your balance</div>
              <div className="num text-[30px] font-bold leading-tight tracking-tight text-foreground">
                <AnimatedNumber value={balance} /> Ycoins
              </div>
              <div className="num text-[13px] text-muted-foreground">
                Worth ₹{fmt(Math.floor(balance / 10))} in vouchers
                {userYp !== undefined ? ` · ${fmt(userYp)} YP available` : ""}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={!isLoaded}
              onClick={() => {
                setShowConvert(true);
                getStoreState()
                  .then((state) => {
                    setBalance(state.ycoins);
                    setUserYp(state.yp);
                  })
                  .catch(() => {});
              }}
            >
              Convert YP
            </Button>
          </div>
        </div>

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-10">
            {TABS.map(([v, l]) => (
              <TabsTrigger key={v} value={v}>
                {l}
              </TabsTrigger>
            ))}
            <span className="flex-1" />
            <button
              onClick={() => setShowOrders(true)}
              className="-mb-px pb-3 pt-2 text-[15px] font-medium text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
            >
              My orders{orders.length ? ` (${orders.length})` : ""}
            </button>
          </TabsList>
          <TabsContent value="vouchers" className="tab-fade-rise outline-none">
            <Vouchers balance={balance} userYp={userYp} onRedeem={setItem} onConvert={handleConvertYp} />
          </TabsContent>
          <TabsContent value="interviews" className="tab-fade-rise outline-none">
            <Interviews balance={balance} onRedeem={setItem} />
          </TabsContent>
          <TabsContent value="credits" className="tab-fade-rise outline-none">
            <Credits balance={balance} onRedeem={setItem} />
          </TabsContent>
          <TabsContent value="job" className="tab-fade-rise outline-none">
            <JobAccount balance={balance} onRedeem={setItem} />
          </TabsContent>
        </Tabs>
      </main>
      <Checkout
        item={item}
        balance={balance}
        defaultEmail={userEmail}
        onConfirm={confirm}
        onClose={() => setItem(null)}
      />
      <ConvertDialog
        open={showConvert}
        onOpenChange={setShowConvert}
        userYp={userYp ?? 0}
        onConvert={handleConvertYp}
      />
      <Orders open={showOrders} orders={orders} onClose={() => setShowOrders(false)} />
      <Toaster
        position="bottom-center"
        toastOptions={{ style: { fontFamily: "Inter, sans-serif" } }}
      />
    </div>
  );
}

export default YcoinStorePage;

import { invalidateStudentStats, loadStudentStats } from "@/lib/studentStats";
import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";
import { Order } from "@/components/store/Orders";

export interface StoreState {
  ycoins: number;
  yp: number;
  email: string;
  orders: Order[];
}

export interface RedeemPayload {
  itemId: string;
  itemName?: string;
  itemType?: "ai_credits" | "mock_interview" | "voucher" | "job_account";
  kind: "voucher" | "digital";
  price: number;
  quantity?: number;
  amountInr?: number;
  email?: string;
}

export interface RedeemResult {
  orderId: string;
  status: string;
  ycoins: number;
  aiCreditsTotalAvailable?: number | null;
  mockInterviewsAvailable?: number | null;
}

export interface ConvertYpResult {
  ycoins: number;
  ypUsed: number;
  ypLeft: number;
  ycoinsEarned: number;
}

interface WalletSummaryResponse {
  ycoins: number;
  balance: number;
  total_yp: number | null;
  yp_sync_available: boolean;
}

interface StoreOrderApiItem {
  id: string;
  order_code: string;
  item_type: string;
  item_id: string;
  item_name: string;
  quantity: number;
  price_ycoins: number;
  status: string;
  created_at: string;
}

interface RedeemApiResponse {
  order_id: string;
  status: string;
  ycoins: number;
  ai_credits_total_available?: number | null;
  mock_interviews_available?: number | null;
}

interface ConvertYpApiResponse {
  conversion_id: string;
  status: string;
  yp_used: number;
  yp_left: number;
  ycoins_earned: number;
  ycoins: number;
}

function makeIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function getUserEmail(): string {
  try {
    const rawUser = localStorage.getItem("user");
    if (rawUser) {
      const u = JSON.parse(rawUser);
      if (u?.email) return u.email;
    }
  } catch {
    /* ignore storage errors */
  }
  return "";
}

/**
 * Loads current store state (Ycoins balance, YP, email, and persisted orders from YHub).
 */
export async function getStoreState(): Promise<StoreState> {
  const email = getUserEmail();

  let ycoins = 0;
  let yp = 0;
  let hasYpFromWallet = false;
  let orders: Order[] = [];

  try {
    const [wallet, ordersResp] = await Promise.all([
      yhubApiAuthUtil.get<WalletSummaryResponse>("/coins/wallet/"),
      yhubApiAuthUtil.get<StoreOrderApiItem[]>("/coins/orders/").catch(() => []),
    ]);
    ycoins = typeof wallet.ycoins === "number" ? wallet.ycoins : wallet.balance || 0;
    if (typeof wallet.total_yp === "number") {
      yp = wallet.total_yp;
      hasYpFromWallet = true;
    }
    if (Array.isArray(ordersResp)) {
      orders = ordersResp.map((o) => ({
        id: o.order_code,
        name: o.item_name,
        price: o.price_ycoins,
        status: o.status,
        date: o.created_at,
      }));
    }
  } catch {
    /* ignore wallet errors */
  }

  if (!hasYpFromWallet) {
    try {
      const stats = await loadStudentStats();
      if (stats && typeof stats.total_yp === "number") {
        yp = stats.total_yp;
      }
    } catch {
      /* ignore stats errors */
    }
  }

  return {
    ycoins,
    yp,
    email,
    orders,
  };
}

/**
 * Redeems an item (AI credits, mock interview, voucher, or job account) atomically on YHub.
 */
export async function redeem(payload: RedeemPayload): Promise<RedeemResult> {
  const itemType = payload.itemType || (payload.kind === "voucher" ? "voucher" : "job_account");
  const res = await yhubApiAuthUtil.post<RedeemApiResponse>("/coins/redeem/", {
    item_type: itemType,
    item_id: payload.itemId,
    item_name: payload.itemName || payload.itemId,
    quantity: payload.quantity ?? 1,
    ...(payload.amountInr ? { amount_inr: payload.amountInr } : {}),
    ...(payload.email ? { email: payload.email } : {}),
    idempotency_key: makeIdempotencyKey("redeem"),
  });

  return {
    orderId: res.order_id,
    status: res.status,
    ycoins: res.ycoins,
    aiCreditsTotalAvailable: res.ai_credits_total_available,
    mockInterviewsAvailable: res.mock_interviews_available,
  };
}

/**
 * Converts YP to Ycoins on the backend. Enforces blocks of 100 (100 YP = 10 Ycoins).
 */
export async function convertYp(ypToConvert: number): Promise<ConvertYpResult> {
  const res = await yhubApiAuthUtil.post<ConvertYpApiResponse>("/coins/convert/", {
    yp_amount: Math.floor(Math.max(0, ypToConvert)),
    idempotency_key: makeIdempotencyKey("conv"),
  });

  invalidateStudentStats();

  return {
    ycoins: res.ycoins,
    ypUsed: res.yp_used,
    ypLeft: res.yp_left,
    ycoinsEarned: res.ycoins_earned,
  };
}

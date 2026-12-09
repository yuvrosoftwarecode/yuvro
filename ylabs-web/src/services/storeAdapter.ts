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
  kind: "voucher" | "digital";
  price: number;
  email?: string;
}

export interface RedeemResult {
  orderId: string;
  status: string;
  ycoins: number;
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

interface ConvertYpApiResponse {
  conversion_id: string;
  status: string;
  yp_used: number;
  yp_left: number;
  ycoins_earned: number;
  ycoins: number;
}

interface DeductYcoinsApiResponse {
  success: boolean;
  ycoins_deducted: number;
  ycoins: number;
}

const STORAGE_PREFIX = "yuvro_ycoin_store_";

function makeIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function getStorageKey(): string {
  try {
    const rawUser = localStorage.getItem("user");
    if (rawUser) {
      const u = JSON.parse(rawUser);
      if (u?.id || u?.email || u?.username) {
        return `${STORAGE_PREFIX}${u.id || u.email || u.username}`;
      }
    }
  } catch {
    /* ignore storage errors */
  }
  return `${STORAGE_PREFIX}default`;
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

function loadLocalOrders(): Order[] {
  try {
    const item = localStorage.getItem(getStorageKey());
    if (item) {
      const parsed = JSON.parse(item);
      if (Array.isArray(parsed?.orders)) {
        return parsed.orders;
      }
    }
  } catch {
    /* ignore storage errors */
  }
  return [];
}

function saveLocalOrders(orders: Order[]) {
  try {
    localStorage.setItem(getStorageKey(), JSON.stringify({ orders }));
  } catch {
    /* ignore storage errors */
  }
}

/**
 * Loads current store state (Ycoins balance from YHub wallet, YP from backend, email, orders).
 */
export async function getStoreState(): Promise<StoreState> {
  const email = getUserEmail();
  const orders = loadLocalOrders();

  let ycoins = 0;
  let yp = 0;
  let hasYpFromWallet = false;

  try {
    const wallet = await yhubApiAuthUtil.get<WalletSummaryResponse>("/coins/wallet/");
    ycoins = typeof wallet.ycoins === "number" ? wallet.ycoins : wallet.balance || 0;
    if (typeof wallet.total_yp === "number") {
      yp = wallet.total_yp;
      hasYpFromWallet = true;
    }
  } catch {
    /* ignore storage errors */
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
 * Redeems an item (voucher or digital product) by deducting Ycoins from YHub wallet.
 */
export async function redeem(payload: RedeemPayload): Promise<RedeemResult> {
  const res = await yhubApiAuthUtil.post<DeductYcoinsApiResponse>("/coins/deduct/", {
    amount: payload.price,
    description: `Store redeem: ${payload.itemId}`,
    idempotency_key: makeIdempotencyKey("redeem"),
    metadata: {
      item_id: payload.itemId,
      kind: payload.kind,
      ...(payload.email ? { email: payload.email } : {}),
    },
  });

  const orderId = "YV-" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const status = payload.kind === "voucher" ? "Code on its way" : "Active";
  const newOrder: Order = {
    id: orderId,
    name: payload.itemId,
    price: payload.price,
    status,
    date: new Date().toISOString(),
  };

  saveLocalOrders([newOrder, ...loadLocalOrders()]);

  return {
    orderId,
    status,
    ycoins: res.ycoins,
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

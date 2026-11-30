import { loadStudentStats } from "@/lib/studentStats";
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
}

const STORAGE_PREFIX = "yuvro_ycoin_store_";

function getStorageKey(): string {
  try {
    const rawUser = localStorage.getItem("user");
    if (rawUser) {
      const u = JSON.parse(rawUser);
      if (u?.id || u?.email || u?.username) {
        return `${STORAGE_PREFIX}${u.id || u.email || u.username}`;
      }
    }
  } catch {}
  return `${STORAGE_PREFIX}default`;
}

function getUserEmail(): string {
  try {
    const rawUser = localStorage.getItem("user");
    if (rawUser) {
      const u = JSON.parse(rawUser);
      if (u?.email) return u.email;
    }
  } catch {}
  return "";
}

/**
 * Loads current store state (Ycoins balance, real YP from stats, email, orders).
 */
export async function getStoreState(): Promise<StoreState> {
  const email = getUserEmail();
  let yp = 0;
  try {
    const stats = await loadStudentStats();
    if (stats && typeof stats.total_yp === "number") {
      yp = stats.total_yp;
    }
  } catch {}

  const key = getStorageKey();
  let stored: { ycoins?: number; orders?: Order[] } = {};
  try {
    const item = localStorage.getItem(key);
    if (item) {
      stored = JSON.parse(item);
    }
  } catch {}

  let ycoins = stored.ycoins;
  // Clean up any old dummy fallback (5000) and derive real balance directly from actual earned YP
  if (typeof ycoins !== "number" || (ycoins === 5000 && yp < 50000)) {
    ycoins = Math.floor(yp / 100) * 10;
    try {
      localStorage.setItem(key, JSON.stringify({ ycoins, orders: stored.orders || [] }));
    } catch {}
  }

  return {
    ycoins,
    yp,
    email,
    orders: stored.orders || [],
  };
}

/**
 * Redeems an item (voucher or digital product).
 */
export async function redeem(payload: RedeemPayload): Promise<RedeemResult> {
  const state = await getStoreState();
  if (state.ycoins < payload.price) {
    throw new Error("Insufficient Ycoins balance.");
  }

  const newBalance = state.ycoins - payload.price;
  const orderId = "YV-" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const status = payload.kind === "voucher" ? "Code on its way" : "Active";

  const newOrder: Order = {
    id: orderId,
    name: payload.itemId,
    price: payload.price,
    status,
    date: new Date().toISOString(),
  };

  const updatedOrders = [newOrder, ...state.orders];
  const key = getStorageKey();
  try {
    localStorage.setItem(key, JSON.stringify({ ycoins: newBalance, orders: updatedOrders }));
  } catch {}

  return {
    orderId,
    status,
    ycoins: newBalance,
  };
}

/**
 * Converts YP to Ycoins. Enforces blocks of 100 on the server / adapter.
 */
export async function convertYp(ypToConvert: number): Promise<ConvertYpResult> {
  const ypUsed = Math.floor(Math.max(0, ypToConvert) / 100) * 100;
  const ycoinsEarned = (ypUsed / 100) * 10;
  const ypLeft = Math.max(0, ypToConvert) % 100;

  const state = await getStoreState();
  const newYcoins = state.ycoins + ycoinsEarned;

  const key = getStorageKey();
  try {
    localStorage.setItem(key, JSON.stringify({ ycoins: newYcoins, orders: state.orders }));
  } catch {}

  return {
    ycoins: newYcoins,
    ypUsed,
    ypLeft,
  };
}

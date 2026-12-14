"use server";

import { getDb } from "@/lib/db";
import { placeOrder, type Shortage } from "@/lib/orders";

export type CheckoutResult =
  | { ok: true; code: string | null }
  | { ok: false; reason: "invalid"; message: string; fieldErrors: Record<string, string> }
  | { ok: false; reason: "unavailable"; message: string; variantIds: number[] }
  | { ok: false; reason: "stock"; message: string; shortages: Shortage[] }
  | { ok: false; reason: "error"; message: string };

/**
 * Places an order. The browser sends customer details, variant ids and
 * quantities; lib/orders.ts validates everything with zod and prices the
 * order from the database.
 */
export async function submitOrder(payload: unknown): Promise<CheckoutResult> {
  try {
    // Honeypot: a filled hidden field means a bot. Answer as if it worked and store nothing.
    const trap = payload && typeof payload === "object" ? (payload as Record<string, unknown>).website : undefined;
    if (typeof trap === "string" && trap.trim() !== "") return { ok: true, code: null };

    const result = await placeOrder(await getDb(), payload);
    if (result.ok) return { ok: true, code: result.code };
    return result;
  } catch (error) {
    console.error(`Checkout failed: ${error instanceof Error ? error.name : "unknown error"}`);
    return { ok: false, reason: "error", message: "We could not place your order just now. Nothing was charged or reserved; please try again." };
  }
}

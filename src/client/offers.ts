/**
 * Offers buyers make on your listings (shipping purchase requests).
 *
 *   GET   api/v3/delivery/seller/requests?buyer_user_hash=&item_hash=   requests from one buyer for one item
 *   GET   api/v3/delivery/seller/requests/{id}                          one request
 *   PATCH api/v3/delivery/seller/requests/{id} {status:"rejected"}      reject
 *   POST  api/v3/delivery/seller/requests/{id}/accept                   accept {drop_off_mode, carrier, transaction_id}
 */
import { randomUUID } from "node:crypto";
import { apiRequest } from "./httpClient.js";
import { WallapopError } from "../types.js";
import type { SessionManager } from "./auth.js";
import { getConversations } from "./chat.js";

export const DROP_OFF_MODES = ["CARRIER_OFFICE", "BUYER_ADDRESS", "FACE_TO_FACE", "CLICK_AND_COLLECT"] as const;

export interface OfferRequest {
  id: string;
  status?: string;
  amount?: number;
  currency?: string;
  itemId?: string;
  itemTitle?: string;
  buyer?: { id?: string; name?: string };
  conversationId?: string;
  createdAt?: string;
  raw: Record<string, unknown>;
}

function money(v: unknown): { amount?: number; currency?: string } {
  if (typeof v === "number") return { amount: v };
  const o = (v ?? {}) as Record<string, unknown>;
  const amount = typeof o.amount === "number" ? o.amount : typeof o.value === "number" ? o.value : undefined;
  return { amount, currency: typeof o.currency === "string" ? o.currency : undefined };
}

/** Wallapop's request objects differ a little between endpoints; keep the fields that matter and the raw object. */
export function normalizeRequest(raw: Record<string, unknown>): OfferRequest {
  const price = money(raw.offered_price ?? raw.seller_revenue ?? raw.item_price ?? raw.price ?? raw.amount);
  const created = raw.created_at ?? raw.request_date ?? raw.creation_date;
  return {
    id: String(raw.id ?? raw.request_id ?? ""),
    status: typeof raw.status === "string" ? raw.status : undefined,
    amount: price.amount,
    currency: price.currency,
    itemId: typeof raw.item_hash === "string" ? raw.item_hash : typeof raw.item_id === "string" ? raw.item_id : undefined,
    buyer: { id: typeof raw.buyer_user_hash === "string" ? raw.buyer_user_hash : typeof raw.buyer_id === "string" ? raw.buyer_id : undefined },
    createdAt: typeof created === "number" ? new Date(created > 1e12 ? created : created * 1000).toISOString() : typeof created === "string" ? created : undefined,
    raw,
  };
}

/** Pending and recent offers on your listings, found through your sales chats. */
export async function listReceivedOffers(
  session: SessionManager,
  opts: { itemId?: string; pendingOnly?: boolean; pages?: number } = {}
): Promise<OfferRequest[]> {
  const inbox = await getConversations(session, { pages: opts.pages ?? 2 });
  const chats = inbox.conversations.filter(
    (c) => (c.itemIsMine ?? c.sale?.sellerHash === inbox.userHash) && c.item?.hash && (!opts.itemId || c.item.hash === opts.itemId)
  );
  const out: OfferRequest[] = [];
  for (const c of chats.slice(0, 40)) {
    const res = await apiRequest({
      path: "/api/v3/delivery/seller/requests",
      query: { buyer_user_hash: c.withUser.hash, item_hash: c.item!.hash },
      ...session.authHeaders(),
    });
    const rows = Array.isArray(res.json) ? (res.json as Array<Record<string, unknown>>) : [];
    for (const r of rows) {
      const o = normalizeRequest(r);
      o.itemId ??= c.item!.hash;
      o.itemTitle = c.item!.title;
      o.buyer = { id: c.withUser.hash, name: c.withUser.name };
      o.conversationId = c.hash;
      if (!opts.pendingOnly || (o.status ?? "").toLowerCase() === "pending") out.push(o);
    }
  }
  return out;
}

export async function getOfferRequest(session: SessionManager, requestId: string): Promise<OfferRequest> {
  await session.ensureFreshToken();
  const res = await apiRequest({ path: `/api/v3/delivery/seller/requests/${encodeURIComponent(requestId)}`, ...session.authHeaders() });
  const raw = res.json as Record<string, unknown> | null;
  if (!raw) throw new WallapopError(`Offer ${requestId} not found`, "OFFER_NOT_FOUND");
  return normalizeRequest(raw);
}

export async function rejectOffer(session: SessionManager, requestId: string): Promise<{ rejected: true; requestId: string }> {
  await session.ensureFreshToken();
  await apiRequest({
    method: "PATCH",
    path: `/api/v3/delivery/seller/requests/${encodeURIComponent(requestId)}`,
    body: { status: "rejected" },
    noRetry: true,
    ...session.authHeaders(),
  });
  return { rejected: true, requestId };
}

export async function acceptOffer(
  session: SessionManager,
  requestId: string,
  dropOffMode: (typeof DROP_OFF_MODES)[number],
  carrier?: string
): Promise<{ accepted: true; requestId: string; response: unknown }> {
  if (!DROP_OFF_MODES.includes(dropOffMode)) {
    throw new WallapopError(`dropOffMode must be one of ${DROP_OFF_MODES.join(", ")}`, "INVALID_DROP_OFF");
  }
  await session.ensureFreshToken();
  const res = await apiRequest({
    method: "POST",
    path: `/api/v3/delivery/seller/requests/${encodeURIComponent(requestId)}/accept`,
    body: { drop_off_mode: dropOffMode, carrier: carrier ?? null, transaction_id: randomUUID() },
    noRetry: true,
    ...session.authHeaders(),
  });
  return { accepted: true, requestId, response: res.json };
}

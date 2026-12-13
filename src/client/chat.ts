import { apiRequest } from "./httpClient.js";
import { WallapopError } from "../types.js";
import type { SessionManager } from "./auth.js";
import { randomUUID } from "node:crypto";

const PUBNUB_PUB_KEY = "pub-c-255dc549-86f5-4abd-8b9e-921d5a02fde7";
const PUBNUB_SUB_KEY = "sub-c-89405e27-d4df-4d87-aca1-d6e9118f0a0d";
const PUBNUB_ORIGIN = "https://ps2.pndsn.com";

export interface ChatUser {
  hash: string;
  name: string;
  slug?: string;
  score?: number;
  ratingAverage?: number;
  reviewsCount?: number;
  location?: { latitude?: number; longitude?: number };
}

export interface ChatItem {
  hash: string;
  title: string;
  slug?: string;
  price?: number;
  status?: string;
  imageUrl?: string;
}

export interface ChatMessage {
  id: string;
  fromSelf: boolean;
  text: string;
  timestamp: number;
  status?: string;
  type?: string;
  timeToken?: string;
  payload?: string | null;
}

export interface Conversation {
  hash: string;
  withUser: ChatUser;
  item?: ChatItem | null;
  messages: ChatMessage[];
  unread: number;
  channel: string;
  topicId?: string;
  sale?: { sellerHash?: string; buyerHash?: string };
  /** True when the listing belongs to you, i.e. you are the seller in this chat. */
  itemIsMine?: boolean;
}

interface InboxResponse {
  user_hash: string;
  unread_messages: number;
  next_from?: string | null;
  conversations: Array<Record<string, unknown>>;
}

interface PnTokenResponse {
  token: string;
  channels: string[];
}

function convFromRaw(raw: Record<string, unknown>): Conversation {
  const withUserRaw = (raw.with_user ?? {}) as Record<string, unknown>;
  const itemRaw = (raw.item ?? null) as Record<string, unknown> | null;
  const msgsRaw = ((raw.messages as Record<string, unknown> | null)?.messages ?? []) as Array<Record<string, unknown>>;
  const saleRaw = (raw.sale ?? null) as Record<string, unknown> | null;
  const sellerRaw = (saleRaw?.seller ?? null) as Record<string, unknown> | null;
  const buyerRaw = (saleRaw?.buyer ?? null) as Record<string, unknown> | null;
  const locRaw = (withUserRaw.location ?? null) as Record<string, unknown> | null;
  return {
    hash: String(raw.hash ?? ""),
    withUser: {
      hash: String(withUserRaw.hash ?? ""),
      name: String(withUserRaw.name ?? ""),
      slug: typeof withUserRaw.slug === "string" ? withUserRaw.slug : undefined,
      score: typeof withUserRaw.score === "number" ? withUserRaw.score : undefined,
      ratingAverage: typeof withUserRaw.rating_average === "number" ? withUserRaw.rating_average : undefined,
      reviewsCount: typeof withUserRaw.reviews_count === "number" ? withUserRaw.reviews_count : undefined,
      location:
        locRaw && typeof locRaw.latitude === "number"
          ? { latitude: locRaw.latitude, longitude: typeof locRaw.longitude === "number" ? locRaw.longitude : undefined }
          : undefined,
    },
    item: itemRaw
      ? {
          hash: String(itemRaw.hash ?? ""),
          title: String(itemRaw.title ?? ""),
          slug: typeof itemRaw.slug === "string" ? itemRaw.slug : undefined,
          price:
            typeof itemRaw.price === "number"
              ? itemRaw.price
              : typeof ((itemRaw.price as Record<string, unknown> | null)?.amount) === "number"
                ? ((itemRaw.price as Record<string, unknown>).amount as number)
                : undefined,
          status: typeof itemRaw.status === "string" ? itemRaw.status : undefined,
          imageUrl: typeof itemRaw.image_url === "string" ? itemRaw.image_url : undefined,
        }
      : null,
    messages: msgsRaw.map((m) => ({
      id: String(m.id ?? ""),
      fromSelf: Boolean(m.from_self),
      text: String(m.text ?? ""),
      timestamp: typeof m.timestamp === "number" ? m.timestamp : Number(m.timestamp ?? 0),
      status: typeof m.status === "string" ? m.status : undefined,
      type: typeof m.type === "string" ? m.type : undefined,
      timeToken: typeof m.time_token === "string" ? m.time_token : undefined,
      payload: typeof m.payload === "string" ? m.payload : null,
    })),
    unread: typeof raw.unread_messages === "number" ? raw.unread_messages : Number(raw.unread_messages ?? 0),
    channel: String(raw.channel ?? ""),
    topicId: typeof raw.topic_id === "string" ? raw.topic_id : undefined,
    sale: {
      sellerHash: sellerRaw ? String(sellerRaw.hash ?? "") : undefined,
      buyerHash: buyerRaw ? String(buyerRaw.hash ?? "") : undefined,
    },
    itemIsMine: typeof itemRaw?.is_mine === "boolean" ? itemRaw.is_mine : undefined,
  };
}

async function getInbox(session: SessionManager, from?: string): Promise<InboxResponse> {
  const res = await apiRequest({
    path: "/bff/messaging/inbox",
    query: { page_size: 30, max_messages: 30, t: Date.now(), from },
    ...session.authHeaders(),
  });
  return res.json as InboxResponse;
}

/** Reads up to `pages` inbox pages of 30 chats each, newest first. */
async function getInboxPages(session: SessionManager, pages: number, stopWhen?: (c: Record<string, unknown>) => boolean): Promise<InboxResponse> {
  const first = await getInbox(session);
  const all = [...(first.conversations ?? [])];
  let next = first.next_from ?? undefined;
  for (let p = 1; p < Math.max(1, Math.min(pages, 10)) && next; p++) {
    if (stopWhen && all.some(stopWhen)) break;
    const page = await getInbox(session, next);
    all.push(...(page.conversations ?? []));
    next = page.next_from ?? undefined;
  }
  return { ...first, conversations: all, next_from: next ?? null };
}

/** Finds a conversation by id, looking through up to 5 inbox pages (150 chats). */
async function findRawConversation(session: SessionManager, hash: string): Promise<{ inbox: InboxResponse; conv?: Record<string, unknown> }> {
  const inbox = await getInboxPages(session, 5, (c) => String(c.hash) === hash);
  return { inbox, conv: inbox.conversations.find((c) => String(c.hash) === hash) };
}

async function getPnToken(session: SessionManager): Promise<PnTokenResponse> {
  const res = await apiRequest({
    path: "/api/v3/instant-messaging/token",
    ...session.authHeaders(),
  });
  const body = res.json as PnTokenResponse | null;
  if (!body || typeof body.token !== "string" || body.token.length === 0) {
    throw new WallapopError("PubNub messaging token response missing 'token'", "PN_TOKEN");
  }
  return body;
}

export async function getConversations(
  session: SessionManager,
  opts: { pages?: number } = {}
): Promise<{
  userHash: string;
  unread: number;
  conversations: Conversation[];
  more: boolean;
}> {
  await session.ensureFreshToken();
  const inbox = await getInboxPages(session, opts.pages ?? 1);
  return {
    userHash: inbox.user_hash,
    unread: inbox.unread_messages,
    conversations: (inbox.conversations ?? []).map(convFromRaw),
    more: Boolean(inbox.next_from),
  };
}

export async function getConversationMessages(session: SessionManager, conversationHash: string): Promise<Conversation | null> {
  await session.ensureFreshToken();
  const { conv } = await findRawConversation(session, conversationHash);
  return conv ? convFromRaw(conv) : null;
}

export async function sendMessage(session: SessionManager, conversationHash: string, text: string): Promise<boolean> {
  await session.ensureFreshToken();
  const { inbox, conv } = await findRawConversation(session, conversationHash);
  if (!conv) {
    throw new WallapopError(`Conversation not found: ${conversationHash}`, "CONV_NOT_FOUND");
  }
  const channel = String(conv.channel ?? "");
  if (!channel) {
    throw new WallapopError("Conversation has no PubNub channel", "CONV_NO_CHANNEL");
  }
  const toUserHash = String(((conv.with_user as Record<string, unknown> | null)?.hash ?? ""));
  const fromUserHash = inbox.user_hash;
  const pn = await getPnToken(session);
  await publishMessage(pn.token, channel, fromUserHash, toUserHash, conversationHash, text);
  return true;
}

export interface PendingConversation {
  conversationId: string;
  withUser: ChatUser;
  item?: ChatItem | null;
  unread: number;
  awaitingYourReply: boolean;
  lastMessageAt?: number;
  recentMessages: Array<{ fromSelf: boolean; text: string; timestamp: number; type?: string }>;
}

/**
 * Conversations that need attention: unread messages, or (optionally) the other person
 * spoke last. Reading the inbox does not mark anything as read.
 */
export async function getPendingConversations(
  session: SessionManager,
  opts: { includeAwaitingReply?: boolean; sinceHours?: number; recent?: number; pages?: number } = {}
): Promise<{ totalUnread: number; conversations: PendingConversation[] }> {
  const { conversations } = await getConversations(session, { pages: opts.pages ?? 2 });
  const since = opts.sinceHours ? Date.now() - opts.sinceHours * 3600_000 : 0;
  const recent = Math.max(1, Math.min(opts.recent ?? 3, 10));
  const out: PendingConversation[] = [];
  for (const c of conversations) {
    const msgs = [...c.messages].sort((a, b) => a.timestamp - b.timestamp);
    const last = msgs[msgs.length - 1];
    const awaiting = Boolean(last && !last.fromSelf);
    if (!(c.unread > 0 || (opts.includeAwaitingReply && awaiting))) continue;
    if (since && (!last || last.timestamp < since)) continue;
    out.push({
      conversationId: c.hash,
      withUser: c.withUser,
      item: c.item,
      unread: c.unread,
      awaitingYourReply: awaiting,
      lastMessageAt: last?.timestamp,
      recentMessages: msgs.slice(-recent).map((m) => ({ fromSelf: m.fromSelf, text: m.text, timestamp: m.timestamp, type: m.type })),
    });
  }
  out.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
  return { totalUnread: out.reduce((s, c) => s + c.unread, 0), conversations: out };
}

export interface StartedConversation {
  conversationId: string;
  itemId: string;
  otherUserId: string;
  channel: string;
  createdDate?: number;
  messageSent: boolean;
}

/**
 * Open (or reuse) the buyer conversation for an item and send the first message.
 * Mirrors the web chat: POST api/v3/instant-messaging/conversation {item_hash_id}
 * returns the conversation id, the seller id and the PubNub channel.
 */
export async function startConversation(
  session: SessionManager,
  itemHash: string,
  text: string
): Promise<StartedConversation> {
  await session.ensureFreshToken();
  const res = await apiRequest({
    method: "POST",
    path: "/api/v3/instant-messaging/conversation",
    body: { item_hash_id: itemHash },
    ...session.authHeaders(),
  });
  const body = (res.json ?? {}) as Record<string, unknown>;
  const data = (body.data ?? body) as Record<string, unknown>;
  const conversationId = String(data.conversation_id ?? data.conversationId ?? "");
  const channel = String(data.channel ?? "");
  const otherUserId = String(data.other_user_id ?? data.otherUserId ?? "");
  if (!conversationId || !channel || !otherUserId) {
    throw new WallapopError(
      `Unexpected response when opening the conversation: ${JSON.stringify(body).slice(0, 300)}`,
      "CONV_CREATE"
    );
  }
  const inbox = await getInbox(session);
  const pn = await getPnToken(session);
  await publishMessage(pn.token, channel, inbox.user_hash, otherUserId, conversationId, text);
  return {
    conversationId,
    itemId: String(data.item_id ?? itemHash),
    otherUserId,
    channel,
    createdDate: typeof data.created_date === "number" ? data.created_date : undefined,
    messageSent: true,
  };
}

export interface OfferResult {
  offerId: string;
  itemIds: string[];
  amount: number;
  currency: string;
}

export interface OfferEvaluation {
  ok: boolean;
  reason?: string;
  shippable: boolean;
  pickupDistanceKm?: number;
  pickupOk: boolean;
  estimatedTotal: number;
  breakdown: {
    offer: number;
    protection: number;
    shipping: number;
    total: number;
  };
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function evaluateOfferTarget(
  amount: number,
  opts: {
    shippable?: boolean;
    itemLat?: number;
    itemLng?: number;
    pickupLat?: number;
    pickupLng?: number;
    pickupRadiusKm?: number;
    protectionPct?: number;
    shippingFeeEur?: number;
  }
): OfferEvaluation {
  const protectionPct = opts.protectionPct ?? 8;
  const shippingFee = opts.shippingFeeEur ?? 3;
  const shippable = opts.shippable === true;
  let pickupDistanceKm: number | undefined;
  if (
    opts.itemLat !== undefined &&
    opts.itemLng !== undefined &&
    opts.pickupLat !== undefined &&
    opts.pickupLng !== undefined
  ) {
    pickupDistanceKm = haversineKm(opts.itemLat, opts.itemLng, opts.pickupLat, opts.pickupLng);
  }
  const pickupOk =
    pickupDistanceKm !== undefined &&
    opts.pickupRadiusKm !== undefined &&
    pickupDistanceKm <= opts.pickupRadiusKm;
  const usesShipping = shippable && !pickupOk;
  const protection = usesShipping ? Math.round(amount * (protectionPct / 100) * 100) / 100 : 0;
  const shipping = usesShipping ? shippingFee : 0;
  const total = Math.round((amount + protection + shipping) * 100) / 100;
  let ok = true;
  let reason: string | undefined;
  if (!shippable && !pickupOk) {
    ok = false;
    reason = pickupDistanceKm !== undefined
      ? `Seller only ships by pickup (no Wallapop shipping) and the item is ${Math.round(pickupDistanceKm)} km from your pickup location (radius ${opts.pickupRadiusKm ?? "?"} km).`
      : "Seller only does in-person pickup and no pickup location is configured.";
  }
  return {
    ok,
    reason,
    shippable,
    pickupDistanceKm,
    pickupOk,
    estimatedTotal: total,
    breakdown: { offer: amount, protection, shipping, total },
  };
}

export async function makeOffer(
  session: SessionManager,
  itemHash: string,
  amount: number,
  currency: string = "EUR"
): Promise<OfferResult> {
  await session.ensureFreshToken();
  const offerId = randomUUID();
  const res = await apiRequest({
    path: "/api/v3/delivery/buyer/offers",
    method: "POST",
    body: {
      offer_id: offerId,
      offer_price_amount: amount,
      offer_price_currency: currency,
      item_ids: [itemHash],
    },
    ...session.authHeaders(),
  });
  return { offerId, itemIds: [itemHash], amount, currency };
}

async function publishMessage(
  pnToken: string,
  channel: string,
  fromUserHash: string,
  toUserHash: string,
  conversationHash: string,
  text: string
): Promise<void> {
  const id = randomUUID();
  const payload = JSON.stringify({ id, payload: { text } });
  const meta = JSON.stringify({
    type: "text",
    sender: { platform: { app_version: "8.2616.0", os_version: "0" } },
    to_user_hash: toUserHash,
    from_user_hash: fromUserHash,
    conversation_hash: conversationHash,
  });
  const url =
    `${PUBNUB_ORIGIN}/publish/${PUBNUB_PUB_KEY}/${PUBNUB_SUB_KEY}/0/${channel}/0/` +
    `${encodeURIComponent(payload)}` +
    `?meta=${encodeURIComponent(meta)}` +
    `&uuid=${encodeURIComponent(fromUserHash)}` +
    `&requestid=${randomUUID()}` +
    `&pnsdk=${encodeURIComponent("PubNub-JS-Web/10.2.6")}` +
    `&auth=${encodeURIComponent(pnToken)}`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "*/*",
      "Accept-Language": "es-ES,es;q=0.9",
      Origin: "https://es.wallapop.com",
      Referer: "https://es.wallapop.com/app/chat",
    },
  });
  const bodyText = await res.text();
  if (res.status !== 200 || !/^\[1,/.test(bodyText.trim())) {
    throw new WallapopError(`PubNub publish failed (${res.status}): ${bodyText.slice(0, 300)}`, "PN_PUBLISH");
  }
}
// ---------- real time ----------

export interface IncomingEvent {
  channel: string;
  conversationId?: string;
  fromUser?: string;
  text?: string;
  type?: string;
  at?: string;
}

/** Pulls the useful fields out of a PubNub envelope; Wallapop's payloads vary by event type. */
export function parsePubnubMessage(channel: string, payload: unknown, meta?: unknown): IncomingEvent {
  const p = (payload ?? {}) as Record<string, unknown>;
  const m = (meta ?? {}) as Record<string, unknown>;
  const pick = (...vals: unknown[]) => vals.find((v) => typeof v === "string" && v.length > 0) as string | undefined;
  return {
    channel,
    conversationId: pick(m.conversation_hash, p.conversation_hash, p.conversationHash, p.thread, p.conversation_id),
    fromUser: pick(m.from_user_hash, m.sender, p.from, p.from_user_hash, p.sender),
    text: pick(p.text, p.message, (p.payload as Record<string, unknown> | undefined)?.text, typeof payload === "string" ? payload : undefined),
    type: pick(m.type, p.type),
  };
}

/**
 * Waits for new chat activity using Wallapop's real-time channel (PubNub long-poll).
 * Returns as soon as something arrives, or when the timeout ends. Survives short network cuts.
 */
export async function waitForMessages(
  session: SessionManager,
  opts: { timeoutSeconds?: number } = {}
): Promise<{ events: IncomingEvent[]; waitedSeconds: number; networkErrors: number }> {
  const timeoutMs = Math.max(5, Math.min(opts.timeoutSeconds ?? 120, 280)) * 1000;
  const started = Date.now();
  await session.ensureFreshToken();
  const pn = await getPnToken(session);
  const inbox = await getInbox(session);
  const me = inbox.user_hash;
  const channels = pn.channels.length ? pn.channels : [`inbox.${me}`];
  const base = `${PUBNUB_ORIGIN}/v2/subscribe/${PUBNUB_SUB_KEY}/${encodeURIComponent(channels.join(","))}/0`;
  const auth = `uuid=${encodeURIComponent(me)}&auth=${encodeURIComponent(pn.token)}`;
  let tt = "0";
  let tr: string | number | undefined;
  let networkErrors = 0;
  const events: IncomingEvent[] = [];
  while (Date.now() - started < timeoutMs) {
    const left = timeoutMs - (Date.now() - started);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), left);
    try {
      const url = `${base}?tt=${tt}${tr !== undefined ? `&tr=${tr}` : ""}&${auth}`;
      const res = await fetch(url, { signal: ac.signal });
      const body = (await res.json()) as { t?: { t: string; r: number }; m?: Array<{ c: string; d: unknown; u?: unknown; p?: { t: string } }> };
      if (body.t) {
        tt = body.t.t;
        tr = body.t.r;
      }
      for (const msg of body.m ?? []) {
        const ev = parsePubnubMessage(msg.c, msg.d, msg.u);
        if (msg.p?.t) ev.at = new Date(Number(BigInt(msg.p.t) / 10000n)).toISOString();
        if (ev.fromUser !== me) events.push(ev);
      }
      if (events.length) break;
    } catch (err) {
      if ((err as Error).name === "AbortError") break;
      networkErrors++;
      await new Promise((r) => setTimeout(r, Math.min(2000 * networkErrors, 15000)));
    } finally {
      clearTimeout(timer);
    }
  }
  return { events, waitedSeconds: Math.round((Date.now() - started) / 1000), networkErrors };
}

export interface ArchiveResult {
  archived: boolean;
  conversationIds: string[];
  /** True when Wallapop answered 409: the chats were already in that state. */
  alreadyInThatState?: boolean;
}

/**
 * Builds the request the web chat sends to archive or unarchive chats:
 * PUT api/v3/instant-messaging/conversations/{archive|unarchive} {conversation_ids}.
 */
export function buildArchiveRequest(conversationIds: string[], archive: boolean): { method: string; path: string; body: { conversation_ids: string[] } } {
  const ids = [...new Set(conversationIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) throw new WallapopError("Give at least one conversation id.", "NO_CONVERSATION");
  if (ids.length > 50) throw new WallapopError("Archive at most 50 conversations per call.", "TOO_MANY");
  return {
    method: "PUT",
    path: `/api/v3/instant-messaging/conversations/${archive ? "archive" : "unarchive"}`,
    body: { conversation_ids: ids },
  };
}

/**
 * Archive (hide from the inbox) or unarchive chats. The other user is not notified,
 * and a new message in an archived chat brings it back to the inbox.
 */
export async function setConversationsArchived(session: SessionManager, conversationIds: string[], archive = true): Promise<ArchiveResult> {
  const req = buildArchiveRequest(conversationIds, archive);
  await session.ensureFreshToken();
  try {
    await apiRequest({ ...req, ...session.authHeaders() });
    return { archived: archive, conversationIds: req.body.conversation_ids };
  } catch (err) {
    if ((err as { status?: number }).status === 409) {
      return { archived: archive, conversationIds: req.body.conversation_ids, alreadyInThatState: true };
    }
    throw err;
  }
}

/**
 * Negotiation tracker for things you want to buy: target and maximum price per listing,
 * what has been offered, and who should write next. Stored in ~/.wallapop-mcp/negotiations.json.
 */
import { randomUUID } from "node:crypto";
import { WallapopError } from "../types.js";
import type { SessionManager } from "./auth.js";
import { getConversations, type Conversation } from "./chat.js";
import { readStore, storePath, writeStore } from "./store.js";

export type NegotiationStatus = "open" | "agreed" | "bought" | "lost" | "paused";

export interface NegotiationEvent {
  at: string;
  kind: "offer" | "counter" | "seller_price" | "note";
  amount?: number;
  text?: string;
}

export interface Negotiation {
  id: string;
  itemId: string;
  title?: string;
  city?: string;
  listedPrice?: number;
  target?: number;
  maxPrice?: number;
  conversationId?: string;
  status: NegotiationStatus;
  group?: string;
  history: NegotiationEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface NegotiationView extends Negotiation {
  lastOffer?: number;
  chat?: {
    lastFrom: "you" | "seller";
    lastText: string;
    lastAt: string;
    hoursSinceLast: number;
    unread: number;
  };
  /** What to do now: reply to the seller, send a reminder, or wait. */
  next: "reply" | "remind" | "wait" | "closed" | "no_chat";
  warnings: string[];
}

export function negotiationsPath(): string {
  return storePath("negotiations.json");
}

export function loadNegotiations(file = negotiationsPath()): Negotiation[] {
  return readStore<Negotiation[]>(file, []);
}

function save(list: Negotiation[], file = negotiationsPath()): void {
  writeStore(file, list);
}

export interface TrackInput {
  itemId: string;
  title?: string;
  city?: string;
  listedPrice?: number;
  target?: number;
  maxPrice?: number;
  conversationId?: string;
  group?: string;
  status?: NegotiationStatus;
  event?: Omit<NegotiationEvent, "at">;
}

/** Creates or updates the negotiation for a listing; an event is appended to its history. */
export function trackNegotiation(input: TrackInput, file = negotiationsPath()): Negotiation {
  const list = loadNegotiations(file);
  const now = new Date().toISOString();
  let n = list.find((x) => x.itemId === input.itemId);
  if (!n) {
    n = { id: randomUUID().slice(0, 8), itemId: input.itemId, status: "open", history: [], createdAt: now, updatedAt: now };
    list.push(n);
  }
  for (const k of ["title", "city", "listedPrice", "target", "maxPrice", "conversationId", "group", "status"] as const) {
    if (input[k] !== undefined) (n as unknown as Record<string, unknown>)[k] = input[k];
  }
  if (input.event) {
    if (input.event.amount !== undefined && n.maxPrice !== undefined && input.event.kind !== "seller_price" && input.event.amount > n.maxPrice) {
      throw new WallapopError(`${input.event.amount} € is above the maximum of ${n.maxPrice} € for this listing.`, "ABOVE_MAX");
    }
    n.history.push({ at: now, ...input.event });
  }
  n.updatedAt = now;
  save(list, file);
  return n;
}

export function removeNegotiation(id: string, file = negotiationsPath()): Negotiation {
  const list = loadNegotiations(file);
  const i = list.findIndex((x) => x.id === id || x.itemId === id);
  if (i < 0) throw new WallapopError(`Negotiation not found: ${id}`, "NEGOTIATION_NOT_FOUND");
  const [n] = list.splice(i, 1);
  save(list, file);
  return n;
}

export function viewNegotiation(n: Negotiation, chat: Conversation | undefined, opts: { remindAfterHours?: number; now?: number } = {}): NegotiationView {
  const now = opts.now ?? Date.now();
  const remindAfter = opts.remindAfterHours ?? 24;
  const offers = n.history.filter((e) => (e.kind === "offer" || e.kind === "counter") && e.amount !== undefined);
  const lastOffer = offers.length ? offers[offers.length - 1].amount : undefined;
  const warnings: string[] = [];
  if (n.maxPrice !== undefined && offers.some((e) => e.amount! > n.maxPrice!)) warnings.push("an offer in the history is above the maximum");
  if (n.target !== undefined && n.maxPrice !== undefined && n.target > n.maxPrice) warnings.push("target is above the maximum");
  const view: NegotiationView = { ...n, lastOffer, next: "no_chat", warnings };
  if (["agreed", "bought", "lost"].includes(n.status)) view.next = "closed";
  const texts = chat ? [...chat.messages].filter((m) => !m.type || m.type === "text").sort((a, b) => a.timestamp - b.timestamp) : [];
  const last = texts[texts.length - 1];
  if (last) {
    const hours = (now - last.timestamp) / 3_600_000;
    view.chat = {
      lastFrom: last.fromSelf ? "you" : "seller",
      lastText: last.text,
      lastAt: new Date(last.timestamp).toISOString(),
      hoursSinceLast: Math.round(hours * 10) / 10,
      unread: chat!.unread,
    };
    if (view.next !== "closed" && n.status !== "paused") view.next = last.fromSelf ? (hours >= remindAfter ? "remind" : "wait") : "reply";
  } else if (view.next !== "closed" && n.status === "paused") {
    view.next = "wait";
  }
  return view;
}

export async function listNegotiations(
  session: SessionManager,
  opts: { status?: NegotiationStatus | "all"; group?: string; remindAfterHours?: number } = {}
): Promise<NegotiationView[]> {
  const list = loadNegotiations().filter(
    (n) => (!opts.status || opts.status === "all" ? n.status !== "lost" || opts.status === "all" : n.status === opts.status) && (!opts.group || n.group === opts.group)
  );
  if (!list.length) return [];
  const inbox = await getConversations(session, { pages: 3 });
  const byId = new Map(inbox.conversations.map((c) => [c.hash, c]));
  const byItem = new Map(inbox.conversations.filter((c) => !c.itemIsMine).map((c) => [c.item?.hash, c]));
  const order: Record<NegotiationView["next"], number> = { reply: 0, remind: 1, wait: 2, no_chat: 3, closed: 4 };
  return list
    .map((n) => {
      const chat = (n.conversationId && byId.get(n.conversationId)) || byItem.get(n.itemId);
      if (chat && !n.conversationId) n.conversationId = chat.hash;
      return viewNegotiation(n, chat, opts);
    })
    .sort((a, b) => order[a.next] - order[b.next]);
}

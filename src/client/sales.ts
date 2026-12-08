/**
 * Sales assistant: helps a seller answer the people who write about their listings.
 *
 * Nothing here sends a message on its own. The flow is:
 *   get_sales_inbox  -> the client drafts replies following the seller's rules
 *   save_reply_draft -> drafts wait in a local queue (~/.wallapop-mcp/sales-drafts.json)
 *   send_reply_draft -> only after the seller approves; refuses if the buyer wrote again since
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { configDir } from "../config.js";
import { WallapopError } from "../types.js";
import type { SessionManager } from "./auth.js";
import { getConversations, getConversationMessages, sendMessage, type Conversation } from "./chat.js";

// ---------- rules ----------

export interface SalesRules {
  /** Lowest price you accept, in EUR. */
  minPrice?: number;
  /** Lowest price as a percentage of the listed price, used when minPrice is not set. */
  minPricePct?: number;
  negotiable?: boolean;
  /** Wallapop shipping allowed. */
  shipping?: boolean;
  /** Where you hand it over in person, e.g. "Pamplona, zona Iturrama". Empty = no pickup. */
  pickup?: string;
  /** When you can meet or ship, e.g. "tardes entre semana". */
  availability?: string;
  /** Facts the assistant may use to answer questions: condition, invoice, what is included... */
  facts?: string[];
  /** How replies should sound, e.g. "cercano, breve, tuteando". */
  tone?: string;
  /** Anything else the assistant must follow. */
  notes?: string;
  /** Title of the listing, stored for readability. */
  title?: string;
}

export interface SalesRulesFile {
  defaults: SalesRules;
  items: Record<string, SalesRules>;
}

export interface EffectiveRules extends SalesRules {
  /** Floor computed from minPrice or minPricePct; undefined means the seller has not said. */
  floor?: number;
  listedPrice?: number;
  hasItemRules: boolean;
}

const RULE_KEYS: (keyof SalesRules)[] = [
  "minPrice", "minPricePct", "negotiable", "shipping", "pickup", "availability", "facts", "tone", "notes", "title",
];

export function rulesPath(): string {
  return path.join(configDir, "sales-rules.json");
}

export function draftsPath(): string {
  return path.join(configDir, "sales-drafts.json");
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
}

export function loadRules(file = rulesPath()): SalesRulesFile {
  const raw = readJson<Partial<SalesRulesFile>>(file, {});
  return { defaults: raw.defaults ?? {}, items: raw.items ?? {} };
}

/** Applies a patch to a rules object. A null value removes the field. */
export function patchRules(current: SalesRules, patch: Partial<Record<keyof SalesRules, unknown>>): SalesRules {
  const next: Record<string, unknown> = { ...current };
  for (const key of RULE_KEYS) {
    if (!(key in patch)) continue;
    const v = patch[key];
    if (v === null) delete next[key];
    else if (v !== undefined) next[key] = v;
  }
  return next as SalesRules;
}

export function setRules(
  scope: "defaults" | string,
  patch: Partial<Record<keyof SalesRules, unknown>>,
  file = rulesPath()
): SalesRulesFile {
  const all = loadRules(file);
  if (scope === "defaults") all.defaults = patchRules(all.defaults, patch);
  else {
    const next = patchRules(all.items[scope] ?? {}, patch);
    if (Object.keys(next).length === 0) delete all.items[scope];
    else all.items[scope] = next;
  }
  writeJson(file, all);
  return all;
}

export function effectiveRules(all: SalesRulesFile, itemHash: string | undefined, listedPrice?: number): EffectiveRules {
  const item = itemHash ? all.items[itemHash] : undefined;
  const merged: SalesRules = { ...all.defaults, ...(item ?? {}) };
  if (all.defaults.facts?.length || item?.facts?.length) {
    merged.facts = [...(all.defaults.facts ?? []), ...(item?.facts ?? [])];
  }
  let floor: number | undefined;
  if (typeof merged.minPrice === "number") floor = merged.minPrice;
  else if (typeof merged.minPricePct === "number" && typeof listedPrice === "number") {
    floor = Math.round((listedPrice * merged.minPricePct) / 100);
  }
  if (merged.negotiable === false && typeof listedPrice === "number" && floor === undefined) floor = listedPrice;
  return { ...merged, floor, listedPrice, hasItemRules: Boolean(item) };
}

// ---------- reading buyer messages ----------

const CONTACT_RE = /\b(whats ?app|wasap|telegram|tel[eé]fono|m[oó]vil|email|e-mail|correo|gmail|hotmail|ll[aá]mame|te llamo|llamarte|escr[ií]beme al)\b|(?:\+34[\s-]?)?[6789]\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/i;
const PAYMENT_RE = /\b(bizum|transferencia|paypal|western union|pago por adelantado|pago adelantado|revolut|cripto|bitcoin)\b/i;
const LINK_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|es|net|link|ly|info)\b\/?/i;
const SHIPPING_TRICK_RE = /\b(mi transportista|mi mensajero|env[ií]o por fuera|fuera de wallapop|seur directo|correos express directo)\b/i;

/** Euro amounts mentioned in a message, e.g. "te doy 250€", "¿200 euros?", "lo dejas en 180?". */
export function extractPrices(text: string): number[] {
  const out: number[] = [];
  const re = /(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:[,.]\d{1,2})?\s*(€|euros?|eur\b|pavos)/gi;
  for (const m of text.matchAll(re)) out.push(Number(m[1].replace(/[.\s]/g, "")));
  if (out.length === 0) {
    const bare = /\b(?:en|por|a|doy|ofrezco|dejas en|dejar[ií]as en|ser[ií]an?)\s+(\d{2,5})\b/gi;
    for (const m of text.matchAll(bare)) out.push(Number(m[1]));
  }
  return out.filter((n) => Number.isFinite(n) && n > 0);
}

export interface BuyerSignals {
  /** Asks to move to WhatsApp, phone or email, or shares a number. */
  offPlatformContact: boolean;
  /** Mentions paying outside Wallapop (Bizum, transfer, PayPal...). */
  offPlatformPayment: boolean;
  /** Sends links. */
  links: boolean;
  /** Proposes their own courier or shipping outside the app. */
  shippingOutsideApp: boolean;
  /** Last price the buyer mentioned, if any. */
  priceMentioned?: number;
  belowFloor?: boolean;
}

export function buyerSignals(buyerTexts: string[], floor?: number): BuyerSignals {
  const all = buyerTexts.join("\n");
  const prices = buyerTexts.flatMap(extractPrices);
  const priceMentioned = prices.length ? prices[prices.length - 1] : undefined;
  return {
    offPlatformContact: CONTACT_RE.test(all),
    offPlatformPayment: PAYMENT_RE.test(all),
    links: LINK_RE.test(all),
    shippingOutsideApp: SHIPPING_TRICK_RE.test(all),
    priceMentioned,
    belowFloor: priceMentioned !== undefined && floor !== undefined ? priceMentioned < floor : undefined,
  };
}

/** Problems in a reply the seller is about to send. */
export function draftWarnings(text: string, rules: EffectiveRules): string[] {
  const w: string[] = [];
  const prices = extractPrices(text);
  if (rules.floor !== undefined && prices.some((p) => p < rules.floor!)) {
    w.push(`below_floor: the reply mentions a price under your minimum (${rules.floor} €)`);
  }
  if (rules.floor === undefined && prices.length) {
    w.push("no_floor: the reply mentions a price but this listing has no minimum price set");
  }
  if (CONTACT_RE.test(text)) w.push("contact_details: the reply shares or asks for a phone, WhatsApp or email");
  if (PAYMENT_RE.test(text)) w.push("off_platform_payment: the reply mentions paying outside Wallapop");
  if (LINK_RE.test(text)) w.push("link: the reply contains a link");
  if (rules.shipping === false && /\benv[ií]o|envi(o|ar)|mando por|te la mando|te lo mando\b/i.test(text)) {
    w.push("shipping_disabled: the reply offers shipping but your rules say pickup only");
  }
  return w;
}

// ---------- inbox ----------

export interface SalesConversation {
  conversationId: string;
  item: { id: string; title: string; listedPrice?: number; status?: string };
  buyer: { id: string; name: string; ratingAverage?: number; reviews?: number };
  unread: number;
  awaitingYourReply: boolean;
  lastMessageAt?: number;
  recentMessages: Array<{ from: "buyer" | "you" | "wallapop"; text: string; at: string; type?: string }>;
  signals: BuyerSignals;
  rules: EffectiveRules;
  pendingDraft?: { id: string; text: string };
}

export function isSale(c: Pick<Conversation, "itemIsMine" | "sale">, me: string): boolean {
  if (typeof c.itemIsMine === "boolean") return c.itemIsMine;
  return Boolean(c.sale?.sellerHash && c.sale.sellerHash === me);
}

export function toSalesConversation(
  c: Conversation,
  rules: SalesRulesFile,
  drafts: Draft[],
  recent = 6
): SalesConversation {
  const msgs = [...c.messages].sort((a, b) => a.timestamp - b.timestamp);
  const isText = (t?: string) => !t || t === "text";
  const humanMsgs = msgs.filter((m) => isText(m.type));
  const last = humanMsgs[humanMsgs.length - 1];
  const eff = effectiveRules(rules, c.item?.hash, c.item?.price);
  const buyerTexts = humanMsgs.filter((m) => !m.fromSelf).map((m) => m.text);
  const draft = drafts.find((d) => d.conversationId === c.hash && d.status === "pending");
  return {
    conversationId: c.hash,
    item: { id: c.item?.hash ?? "", title: c.item?.title ?? "", listedPrice: c.item?.price, status: c.item?.status },
    buyer: {
      id: c.withUser.hash,
      name: c.withUser.name,
      ratingAverage: c.withUser.ratingAverage,
      reviews: c.withUser.reviewsCount,
    },
    unread: c.unread,
    awaitingYourReply: Boolean(last && !last.fromSelf),
    lastMessageAt: last?.timestamp,
    recentMessages: msgs.slice(-recent).map((m) => ({
      from: isText(m.type) ? (m.fromSelf ? "you" : "buyer") : "wallapop",
      text: m.text,
      at: new Date(m.timestamp).toISOString(),
      type: isText(m.type) ? undefined : m.type,
    })),
    signals: buyerSignals(buyerTexts.slice(-4), eff.floor),
    rules: eff,
    pendingDraft: draft ? { id: draft.id, text: draft.text } : undefined,
  };
}

export async function getSalesInbox(
  session: SessionManager,
  opts: { onlyPending?: boolean; itemId?: string; recent?: number; pages?: number } = {}
): Promise<{
  pending: number;
  conversations: SalesConversation[];
  itemsWithoutRules: Array<{ id: string; title: string; listedPrice?: number }>;
}> {
  const inbox = await getConversations(session, { pages: opts.pages ?? 2 });
  const rules = loadRules();
  const drafts = loadDrafts();
  const out: SalesConversation[] = [];
  for (const c of inbox.conversations) {
    if (!isSale(c, inbox.userHash)) continue;
    if (opts.itemId && c.item?.hash !== opts.itemId) continue;
    const sc = toSalesConversation(c, rules, drafts, opts.recent ?? 6);
    if ((opts.onlyPending ?? true) && !sc.awaitingYourReply && sc.unread === 0) continue;
    out.push(sc);
  }
  out.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
  const missing = new Map<string, { id: string; title: string; listedPrice?: number }>();
  for (const c of out) {
    if (!c.rules.hasItemRules && c.rules.floor === undefined && c.item.id) {
      missing.set(c.item.id, { id: c.item.id, title: c.item.title, listedPrice: c.item.listedPrice });
    }
  }
  return {
    pending: out.filter((c) => c.awaitingYourReply).length,
    conversations: out,
    itemsWithoutRules: [...missing.values()],
  };
}

// ---------- drafts ----------

export interface Draft {
  id: string;
  conversationId: string;
  itemId?: string;
  itemTitle?: string;
  buyerName?: string;
  text: string;
  note?: string;
  warnings: string[];
  /** Timestamp of the last message in the chat when the draft was written. */
  basedOnMessageAt?: number;
  createdAt: string;
  status: "pending" | "sent" | "discarded";
  sentAt?: string;
}

export function loadDrafts(file = draftsPath()): Draft[] {
  return readJson<Draft[]>(file, []);
}

function saveDrafts(drafts: Draft[], file = draftsPath()): void {
  // Keep the queue small: pending drafts plus the 50 most recent sent or discarded ones.
  const pending = drafts.filter((d) => d.status === "pending");
  const done = drafts.filter((d) => d.status !== "pending").slice(-50);
  writeJson(file, [...done, ...pending]);
}

async function findConversation(session: SessionManager, conversationId: string): Promise<Conversation> {
  const c = await getConversationMessages(session, conversationId);
  if (!c) throw new WallapopError(`Conversation not found in your 150 latest chats: ${conversationId}`, "CONV_NOT_FOUND");
  return c;
}

function lastTextAt(c: Conversation): number | undefined {
  const ts = c.messages.filter((m) => !m.type || m.type === "text").map((m) => m.timestamp);
  return ts.length ? Math.max(...ts) : undefined;
}

export async function saveDraft(
  session: SessionManager,
  conversationId: string,
  text: string,
  note?: string
): Promise<Draft> {
  const clean = text.trim();
  if (!clean) throw new WallapopError("Draft text is empty", "EMPTY_DRAFT");
  const c = await findConversation(session, conversationId);
  const eff = effectiveRules(loadRules(), c.item?.hash, c.item?.price);
  const drafts = loadDrafts();
  for (const d of drafts) {
    if (d.conversationId === conversationId && d.status === "pending") d.status = "discarded";
  }
  const draft: Draft = {
    id: randomUUID().slice(0, 8),
    conversationId,
    itemId: c.item?.hash,
    itemTitle: c.item?.title,
    buyerName: c.withUser.name,
    text: clean,
    note,
    warnings: draftWarnings(clean, eff),
    basedOnMessageAt: lastTextAt(c),
    createdAt: new Date().toISOString(),
    status: "pending",
  };
  drafts.push(draft);
  saveDrafts(drafts);
  return draft;
}

export function listDrafts(status: Draft["status"] | "all" = "pending"): Draft[] {
  const all = loadDrafts();
  return status === "all" ? all : all.filter((d) => d.status === status);
}

export function discardDraft(id: string): Draft {
  const drafts = loadDrafts();
  const d = drafts.find((x) => x.id === id);
  if (!d) throw new WallapopError(`Draft not found: ${id}`, "DRAFT_NOT_FOUND");
  if (d.status !== "pending") throw new WallapopError(`Draft ${id} is already ${d.status}`, "DRAFT_NOT_PENDING");
  d.status = "discarded";
  saveDrafts(drafts);
  return d;
}

/** True when someone wrote in the chat after the draft was prepared. */
export function isStale(draft: Pick<Draft, "basedOnMessageAt">, latestMessageAt?: number): boolean {
  return latestMessageAt !== undefined && (draft.basedOnMessageAt === undefined || latestMessageAt > draft.basedOnMessageAt);
}

export async function sendDraft(
  session: SessionManager,
  id: string,
  opts: { allowBelowFloor?: boolean; text?: string } = {}
): Promise<Draft> {
  const drafts = loadDrafts();
  const d = drafts.find((x) => x.id === id);
  if (!d) throw new WallapopError(`Draft not found: ${id}`, "DRAFT_NOT_FOUND");
  if (d.status !== "pending") throw new WallapopError(`Draft ${id} is already ${d.status}`, "DRAFT_NOT_PENDING");
  const c = await findConversation(session, d.conversationId);
  if (isStale(d, lastTextAt(c))) {
    throw new WallapopError(
      "The chat has new messages since this draft was written. Read them with get_sales_inbox and write a new draft.",
      "DRAFT_STALE"
    );
  }
  const text = (opts.text ?? d.text).trim();
  const warnings = draftWarnings(text, effectiveRules(loadRules(), c.item?.hash, c.item?.price));
  if (warnings.some((w) => w.startsWith("below_floor")) && !opts.allowBelowFloor) {
    throw new WallapopError(
      "This reply offers a price under the minimum you set. Send it only if the owner of the account confirms, with allowBelowFloor: true.",
      "BELOW_FLOOR"
    );
  }
  await sendMessage(session, d.conversationId, text);
  d.text = text;
  d.warnings = warnings;
  d.status = "sent";
  d.sentAt = new Date().toISOString();
  saveDrafts(drafts);
  return d;
}

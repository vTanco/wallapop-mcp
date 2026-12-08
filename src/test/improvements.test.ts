import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { checkPictureOrder, LISTING_ACTIONS } from "../client/listings.js";
import { normalizeRequest } from "../client/offers.js";
import { parsePubnubMessage, type Conversation } from "../client/chat.js";
import { queryFromTitle, marketPosition, auditFlags } from "../client/audit.js";
import { repostInput } from "../client/repost.js";
import type { EditData } from "../client/listings.js";
import { trackNegotiation, viewNegotiation, loadNegotiations, removeNegotiation } from "../client/negotiations.js";
import { createAlert, matchAlert, loadAlerts, deleteAlert, type PriceAlert } from "../client/alerts.js";
import type { ItemSummary } from "../types.js";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wmcp-")), "store.json");

test("picture order must contain each current picture once", () => {
  assert.doesNotThrow(() => checkPictureOrder(["a", "b", "c"], ["c", "a", "b"]));
  assert.throws(() => checkPictureOrder(["a", "b"], ["a"]), /each current picture/);
  assert.throws(() => checkPictureOrder(["a", "b"], ["a", "a"]), /each current picture/);
  assert.throws(() => checkPictureOrder(["a", "b"], ["a", "x"]), /each current picture/);
});

test("listing actions map to the right endpoints", () => {
  assert.equal(LISTING_ACTIONS.mark_sold.path("x"), "/api/v3/items/x/sold");
  assert.deepEqual(LISTING_ACTIONS.unreserve.body, { reserved: false });
  assert.equal(LISTING_ACTIONS.delete.method, "DELETE");
});

test("offer requests are normalized", () => {
  const o = normalizeRequest({ id: "r1", status: "PENDING", offered_price: { amount: 300, currency: "EUR" }, item_hash: "it1", buyer_user_hash: "u1", created_at: 1_700_000_000 });
  assert.equal(o.id, "r1");
  assert.equal(o.amount, 300);
  assert.equal(o.currency, "EUR");
  assert.equal(o.itemId, "it1");
  assert.equal(o.buyer?.id, "u1");
  assert.equal(o.createdAt, new Date(1_700_000_000_000).toISOString());
});

test("pubnub messages are parsed from payload and meta", () => {
  const e = parsePubnubMessage("inbox.me", { text: "¿Sigue disponible?" }, { conversation_hash: "c1", from_user_hash: "u2", type: "text" });
  assert.deepEqual(e, { channel: "inbox.me", conversationId: "c1", fromUser: "u2", text: "¿Sigue disponible?", type: "text" });
});

test("audit: search query from a title", () => {
  assert.deepEqual(queryFromTitle("Insta360 X5 8K como nueva · factura y garantía"), { search: "insta360 x5 8k", match: "insta360 x5" });
  assert.equal(queryFromTitle("Vendo bicicleta de montaña").match, "bicicleta montana");
  assert.equal(queryFromTitle("Xiaomi mi Watch lite").match, "xiaomi mi watch");
});

test("audit: market position and flags", () => {
  const m = marketPosition("x", 500, [300, 320, 350, 360, 380, 400]);
  assert.equal(m.median, 355);
  assert.ok((m.vsMedian ?? 0) > 0.4);
  const { flags, tips } = auditFlags({ id: "1", title: "Cámara", price: 500, market: m, daysListed: 20, views: 30, favorites: 0, conversations: 0, pictures: 1, descriptionLength: 40 });
  for (const f of ["price_above_market", "low_views", "no_favorites", "no_chats", "few_photos", "short_description", "short_title"]) assert.ok(flags.includes(f as never), f);
  assert.ok(tips.length >= 4);
  const ok = auditFlags({ id: "2", title: "Insta360 X5 como nueva con factura", price: 355, market: m, daysListed: 2, views: 80, favorites: 5, conversations: 2, pictures: 6, descriptionLength: 400 });
  assert.deepEqual(ok.flags, []);
  assert.equal(marketPosition("x", 1, [1, 2]).median, undefined);
  // Parts and cases far under the price are not comparables.
  const moto = marketPosition("husqvarna 701", 7999, [20, 35, 60, 84, 150, 7500, 8350, 9099]);
  assert.equal(moto.comparables, 3);
  assert.equal(moto.median, 8350);
});

test("negotiations: refuses offers above the maximum and suggests the next step", () => {
  const file = tmp();
  trackNegotiation({ itemId: "i1", listedPrice: 1400, target: 1150, maxPrice: 1350 }, file);
  trackNegotiation({ itemId: "i1", event: { kind: "offer", amount: 1150 } }, file);
  assert.throws(() => trackNegotiation({ itemId: "i1", event: { kind: "counter", amount: 1400 } }, file), /above the maximum/);
  trackNegotiation({ itemId: "i1", event: { kind: "seller_price", amount: 1380 } }, file);
  const [n] = loadNegotiations(file);
  assert.equal(n.history.length, 2);
  const now = Date.now();
  const chat = (fromSelf: boolean, hoursAgo: number) =>
    ({ hash: "c", unread: 0, messages: [{ id: "m", text: "hola", fromSelf, timestamp: now - hoursAgo * 3_600_000, type: "text" }] }) as unknown as Conversation;
  assert.equal(viewNegotiation(n, chat(false, 1), { now }).next, "reply");
  assert.equal(viewNegotiation(n, chat(true, 2), { now }).next, "wait");
  assert.equal(viewNegotiation(n, chat(true, 30), { now }).next, "remind");
  assert.equal(viewNegotiation(n, undefined, { now }).next, "no_chat");
  assert.equal(viewNegotiation({ ...n, status: "bought" }, chat(false, 1), { now }).next, "closed");
  assert.equal(viewNegotiation(n, undefined).lastOffer, 1150);
  removeNegotiation("i1", file);
  assert.equal(loadNegotiations(file).length, 0);
});

test("price alerts: matching, exclusions and price drops", () => {
  const file = tmp();
  const a = createAlert({ query: "fujifilm x100vi", maxPrice: 1300, minPrice: 600, exclude: ["funda"] }, file);
  const item = (id: string, title: string, price: number, extra: Partial<ItemSummary> = {}): ItemSummary => ({ id, title, price, currency: "EUR", ...extra });
  const items = [
    item("1", "Fujifilm X100VI plata", 1250),
    item("2", "Fujifilm X100 VI negra", 1400),
    item("3", "Funda para X100VI", 700),
    item("4", "Fujifilm X100V", 1000),
    item("5", "X100VI como nueva", 300),
    item("6", "Fujifilm X100VI", 1200, { reserved: true }),
  ];
  assert.deepEqual(matchAlert(a, items).map((m) => m.item.id), ["1"]);
  const seen: PriceAlert = { ...a, seen: { "1": 1250 } };
  assert.deepEqual(matchAlert(seen, items), []);
  const dropped = matchAlert(seen, [item("1", "Fujifilm X100VI plata", 1180)]);
  assert.equal(dropped[0].previousPrice, 1250);
  assert.throws(() => createAlert({ query: "x", maxPrice: 100, minPrice: 200 }, file), /minPrice/);
  assert.equal(loadAlerts(file).length, 1);
  deleteAlert(a.id, file);
  assert.equal(loadAlerts(file).length, 0);
});

test("audit: model numbers lead the search", () => {
  assert.deepEqual(queryFromTitle("Mochila de montaña Quechua NH100 30 L"), { search: "quechua nh100", match: "quechua nh100" });
  assert.equal(queryFromTitle("CASCO 130R KODAIRA MATT BLACK").match, "casco 130r");
  assert.equal(queryFromTitle("Volvo XC70 2005 camper").match, "volvo xc70");
});

test("audit: expired listings are flagged first", () => {
  const { flags, tips } = auditFlags({ id: "1", title: "Lámpara de madera vintage", expired: true, pictures: 4, descriptionLength: 200 });
  assert.ok(flags.includes("expired"));
  assert.match(tips[0], /reactivate/);
});

test("repost: copies text, category, shipping, location, extra attributes and photos", () => {
  const d: EditData = {
    id: "old1",
    title: { original: "Mochila Rip Curl" },
    description: { original: "Con marcas de uso." },
    taxonomy: [{ id: "12465", name: "Moda" }, { id: "9543", name: "Mochilas" }],
    type: "fashion",
    images: [
      { id: "p1", urls: { big: "https://cdn.example/1.jpg?pictureSize=W800" } },
      { id: "p2", urls: { medium: "https://cdn.example/2.jpg?pictureSize=W640" } },
    ],
    price: { cash: { amount: 10, currency: "EUR" } },
    location: { latitude: 41.4, longitude: 2.1 },
    type_attributes: { condition: { value: "good" }, up_to_kg: { value: "2.0" }, size: { value: "3" }, is_bulky: { value: "false" }, brand: { value: "Rip Curl" } },
    shipping: { user_allows_shipping: true },
  };
  const r = repostInput(d);
  assert.equal(r.title, "Mochila Rip Curl");
  assert.equal(r.price, 10);
  assert.equal(r.condition, "good");
  assert.equal(r.brand, "Rip Curl");
  assert.equal(String(r.categoryLeafId), "9543");
  assert.equal(r.maxWeightKg, 2);
  assert.equal(r.latitude, 41.4);
  assert.deepEqual(r.extraAttributes, { size: 3, is_bulky: false });
  assert.deepEqual(r.imageUrls, ["https://cdn.example/1.jpg?pictureSize=W1024", "https://cdn.example/2.jpg?pictureSize=W1024"]);
});

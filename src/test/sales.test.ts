import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  extractPrices,
  buyerSignals,
  draftWarnings,
  effectiveRules,
  setRules,
  loadRules,
  patchRules,
  isStale,
  isSale,
  toSalesConversation,
} from "../client/sales.js";
import type { Conversation } from "../client/chat.js";

test("extractPrices: euro amounts in several spellings", () => {
  assert.deepEqual(extractPrices("te doy 250€"), [250]);
  assert.deepEqual(extractPrices("¿lo dejarías en 1.200 euros?"), [1200]);
  assert.deepEqual(extractPrices("200 eur y la recojo"), [200]);
  assert.deepEqual(extractPrices("¿me lo dejas en 180?"), [180]);
  assert.deepEqual(extractPrices("¿sigue disponible?"), []);
});

test("buyerSignals: flags off-platform contact, payment, links and low offers", () => {
  const s = buyerSignals(["Hola, ¿me pasas tu WhatsApp?", "Te pago por Bizum 150€"], 200);
  assert.equal(s.offPlatformContact, true);
  assert.equal(s.offPlatformPayment, true);
  assert.equal(s.priceMentioned, 150);
  assert.equal(s.belowFloor, true);
  assert.equal(buyerSignals(["mira https://bit.ly/x"]).links, true);
  assert.equal(buyerSignals(["mi número es 612 345 678"]).offPlatformContact, true);
  assert.equal(buyerSignals(["Te llamo"]).offPlatformContact, true);
  const clean = buyerSignals(["¿Sigue disponible? ¿Lo enviarías?"], 200);
  assert.equal(clean.offPlatformContact || clean.offPlatformPayment || clean.links, false);
  assert.equal(clean.belowFloor, undefined);
});

test("effectiveRules: item overrides defaults and floor comes from minPrice or %", () => {
  const all = {
    defaults: { minPricePct: 90, shipping: true, facts: ["envío en 24 h"] },
    items: { abc: { minPrice: 230, facts: ["con factura"] } },
  };
  const a = effectiveRules(all, "abc", 260);
  assert.equal(a.floor, 230);
  assert.deepEqual(a.facts, ["envío en 24 h", "con factura"]);
  assert.equal(a.hasItemRules, true);
  const b = effectiveRules(all, "other", 100);
  assert.equal(b.floor, 90);
  assert.equal(b.hasItemRules, false);
  const c = effectiveRules({ defaults: { negotiable: false }, items: {} }, "x", 80);
  assert.equal(c.floor, 80);
  assert.equal(effectiveRules({ defaults: {}, items: {} }, "x", 80).floor, undefined);
});

test("draftWarnings: below floor, contact details, payment and shipping", () => {
  const rules = effectiveRules({ defaults: { minPrice: 200, shipping: false }, items: {} }, "x", 250);
  assert.ok(draftWarnings("Te la dejo en 180 €", rules).some((w) => w.startsWith("below_floor")));
  assert.deepEqual(draftWarnings("Te la dejo en 220 €, ¿te encaja?", rules), []);
  assert.ok(draftWarnings("Escríbeme al 612345678", rules).some((w) => w.startsWith("contact_details")));
  assert.ok(draftWarnings("Si quieres, pago por Bizum", rules).some((w) => w.startsWith("off_platform_payment")));
  assert.ok(draftWarnings("Te la mando por envío Wallapop", rules).some((w) => w.startsWith("shipping_disabled")));
  const noFloor = effectiveRules({ defaults: {}, items: {} }, "x", 250);
  assert.ok(draftWarnings("¿220 €?", noFloor).some((w) => w.startsWith("no_floor")));
});

test("setRules/patchRules: per item, null removes, file is private", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wmcp-"));
  const file = path.join(dir, "rules.json");
  setRules("defaults", { tone: "cercano", shipping: true }, file);
  setRules("item1", { minPrice: 300, title: "Bici" }, file);
  setRules("item1", { minPrice: null }, file);
  const all = loadRules(file);
  assert.equal(all.defaults.tone, "cercano");
  assert.deepEqual(all.items.item1, { title: "Bici" });
  setRules("item1", { title: null }, file);
  assert.equal(loadRules(file).items.item1, undefined);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(patchRules({ tone: "a" }, { tone: undefined }), { tone: "a" });
});

test("isStale: a new message after the draft blocks sending", () => {
  assert.equal(isStale({ basedOnMessageAt: 1000 }, 1000), false);
  assert.equal(isStale({ basedOnMessageAt: 1000 }, 2000), true);
  assert.equal(isStale({ basedOnMessageAt: undefined }, 2000), true);
  assert.equal(isStale({ basedOnMessageAt: undefined }, undefined), false);
});

test("isSale and toSalesConversation: seller chats, buyer last, system messages apart", () => {
  const conv: Conversation = {
    hash: "c1",
    withUser: { hash: "u2", name: "Laura", ratingAverage: 5, reviewsCount: 3 },
    item: { hash: "i1", title: "GoPro Hero 12", price: 300 },
    messages: [
      { id: "1", fromSelf: false, text: "Hola, ¿me la dejas en 250€?", timestamp: 2000, type: "text" },
      { id: "0", fromSelf: true, text: "Hola!", timestamp: 1000, type: "text" },
      { id: "2", fromSelf: false, text: "", timestamp: 3000, type: "delivery_generic" },
    ],
    unread: 1,
    channel: "ch",
    sale: { sellerHash: "me", buyerHash: "u2" },
    itemIsMine: true,
  };
  assert.equal(isSale(conv, "someone-else"), true);
  assert.equal(isSale({ sale: { sellerHash: "me" } }, "me"), true);
  assert.equal(isSale({ sale: { sellerHash: "x" } }, "me"), false);
  const sc = toSalesConversation(conv, { defaults: {}, items: { i1: { minPrice: 270 } } }, []);
  assert.equal(sc.awaitingYourReply, true);
  assert.equal(sc.lastMessageAt, 2000);
  assert.equal(sc.signals.priceMentioned, 250);
  assert.equal(sc.signals.belowFloor, true);
  assert.equal(sc.recentMessages[2].from, "wallapop");
  assert.equal(sc.rules.floor, 270);
});

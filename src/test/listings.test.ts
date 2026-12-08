import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { normalizeEditData, buildUpdatePayload, buildCreatePayload, diffListing, readImage, type EditData } from "../client/listings.js";

const edit: EditData = {
  id: "abc123",
  title: { original: "Cámara GoPro" },
  description: { original: "Poco uso." },
  taxonomy: [
    { id: "24200", name: "Tecnología y electrónica" },
    { id: "10397", name: "Cámaras" },
    { id: "10417", name: "Cámaras de video" },
  ],
  type: "consumer_goods",
  share_url: "https://wallapop.com/item/camara-gopro-1",
  images: [{}, {}],
  price: { cash: { amount: 200, currency: "EUR" } },
  location: { latitude: 40.41, longitude: -3.7, city: "Madrid", postal_code: "28001" },
  type_attributes: {
    condition: { value: "as_good_as_new", text: "Como nuevo" },
    brand: { value: "GoPro" },
    color: { value: "black" },
    up_to_kg: { value: "1.0" },
  },
  shipping: { item_is_shippable: true, user_allows_shipping: true },
};

test("normalizeEditData: readable listing", () => {
  const l = normalizeEditData(edit);
  assert.equal(l.title, "Cámara GoPro");
  assert.equal(l.price, 200);
  assert.equal(l.category.leafId, "10417");
  assert.equal(l.category.path, "Tecnología y electrónica > Cámaras > Cámaras de video");
  assert.equal(l.condition, "as_good_as_new");
  assert.equal(l.shipping.maxWeightKg, 1);
  assert.equal(l.pictures, 2);
});

test("buildUpdatePayload: changes only what is passed and keeps the rest", () => {
  const p = buildUpdatePayload(edit, { title: "GoPro Hero 12 como nueva", price: 190 });
  assert.equal(p.attributes.title, "GoPro Hero 12 como nueva");
  assert.equal(p.attributes.price_amount, 190);
  assert.equal(p.attributes.description, "Poco uso.");
  assert.equal(p.attributes.condition, "as_good_as_new");
  assert.equal(p.attributes.brand, "GoPro");
  assert.equal(p.attributes.color, "black");
  assert.equal("up_to_kg" in p.attributes, false);
  assert.equal(p.category_leaf_id, "10417");
  assert.deepEqual(p.delivery, { allowed_by_user: true, max_weight_kg: 1 });
  assert.equal(p.location.latitude, 40.41);
});

test("buildUpdatePayload: keeps who pays shipping when the listing has it", () => {
  const p = buildUpdatePayload({ ...edit, shipping: { ...edit.shipping, cost_configuration_id: "seller-pays" } }, {});
  assert.equal(p.delivery.cost_configuration_id, "seller-pays");
});

test("buildUpdatePayload: rejects invalid fields", () => {
  assert.throws(() => buildUpdatePayload(edit, { title: "x".repeat(51) }), /50/);
  assert.throws(() => buildUpdatePayload(edit, { description: "x".repeat(641) }), /640/);
  assert.throws(() => buildUpdatePayload(edit, { price: -1 }), /price/);
  assert.throws(() => buildUpdatePayload(edit, { condition: "broken" as never }), /condition/);
});

test("diffListing: lists only real changes", () => {
  const l = normalizeEditData(edit);
  assert.deepEqual(diffListing(l, { title: "Cámara GoPro", price: 200 }), []);
  const d = diffListing(l, { title: "Nueva", price: 180 });
  assert.deepEqual(d.map((c) => c.field), ["title", "price"]);
  assert.equal(d[1].before, 200);
});

test("buildCreatePayload: full item with upload id", () => {
  const p = buildCreatePayload(
    { title: "Bici plegable", description: "Muy cuidada", price: 300, condition: "good", categoryLeafId: 9999, images: ["a.jpg"], latitude: 1, longitude: 2 },
    "up-1"
  );
  assert.equal(p.upload_id, "up-1");
  assert.equal(p.category_leaf_id, "9999");
  assert.deepEqual(p.attributes, { condition: "good", title: "Bici plegable", description: "Muy cuidada", price_amount: 300 });
  assert.deepEqual(p.location, { latitude: 1, longitude: 2, approximated: false });
  assert.equal(p.delivery.allowed_by_user, true);
});

test("readImage: accepts images and rejects other files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wmcp-img-"));
  const jpg = path.join(dir, "foto.jpg");
  fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff]));
  const img = readImage(jpg);
  assert.equal(img.name, "foto.jpg");
  assert.equal(img.blob.type, "image/jpeg");
  const txt = path.join(dir, "notas.txt");
  fs.writeFileSync(txt, "hola");
  assert.throws(() => readImage(txt), /Unsupported/);
  assert.throws(() => readImage(path.join(dir, "no.jpg")), /not found/);
});

test("fashion listings are editable and keep a numeric size", () => {
  const fashion: EditData = { ...edit, type: "fashion", type_attributes: { ...edit.type_attributes, size: { value: "12" }, gender: { value: "female" } } };
  const p = buildUpdatePayload(fashion, { title: "Mochila" });
  assert.equal(p.attributes.size, 12);
  assert.equal(p.attributes.gender, "female");
  assert.equal(p.attributes.title, "Mochila");
  assert.equal(normalizeEditData(fashion).type, "fashion");
});

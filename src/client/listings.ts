/**
 * Your own listings: list, read, edit and create them, the same way the web upload form does.
 *
 *   GET  api/v3/items/mine/published          your active listings
 *   GET  api/v3/items/{id}/edit               current values of a listing
 *   PUT  api/v3/items/{id}                    update (JSON, Accept: upload-v2)
 *   POST api/v3/items                         create (multipart: image + item JSON)
 *   POST api/v3/items/{id}/picture2           extra pictures (multipart: image + order)
 *   POST api/v3/categories/suggester          category suggestions for a title
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { apiRequest } from "./httpClient.js";
import { config } from "../config.js";
import { WallapopError } from "../types.js";
import type { SessionManager } from "./auth.js";

const UPLOAD_HEADERS = { Accept: "application/vnd.upload-v2+json", "X-DeviceOS": "0" };

export const CONDITIONS = ["un_opened", "new", "as_good_as_new", "good", "fair", "has_given_it_all"] as const;
export type Condition = (typeof CONDITIONS)[number];

export const CONDITION_LABELS: Record<Condition, string> = {
  un_opened: "Sin abrir",
  new: "Nuevo",
  as_good_as_new: "Como nuevo",
  good: "En buen estado",
  fair: "En condiciones aceptables",
  has_given_it_all: "Lo ha dado todo",
};

// ---------- reading ----------

/** Listing types that share the same edit form and payload (fashion adds size and gender). */
export const EDITABLE_TYPES = ["consumer_goods", "fashion"];

export interface EditData {
  id: string;
  title?: { original?: string };
  description?: { original?: string };
  taxonomy?: Array<{ id: string; name?: string }>;
  type?: string;
  slug?: string;
  share_url?: string;
  images?: unknown[];
  price?: { cash?: { amount?: number; currency?: string } };
  location?: { latitude?: number; longitude?: number; city?: string; postal_code?: string };
  type_attributes?: Record<string, { value?: string; text?: string } | undefined>;
  shipping?: { item_is_shippable?: boolean; user_allows_shipping?: boolean; cost_configuration_id?: string };
  counters?: { views?: number; favorites?: number; conversations?: number };
  expired?: { flag?: boolean };
  invalid_fields?: unknown[];
}

export interface MyListing {
  id: string;
  /** consumer_goods or fashion */
  type?: string;
  title: string;
  description: string;
  price?: number;
  currency?: string;
  category: { leafId?: string; path: string };
  condition?: string;
  attributes: Record<string, string>;
  shipping: { allowed: boolean; shippable: boolean; maxWeightKg?: number };
  location?: { city?: string; postalCode?: string };
  pictures: number;
  pictureIds: string[];
  counters?: { views?: number; favorites?: number; conversations?: number };
  /** Expired listings stay in your list but nobody else can see them until reactivated. */
  expired: boolean;
  invalidFields: string[];
  url?: string;
}

export async function getEditData(session: SessionManager, itemId: string): Promise<EditData> {
  await session.ensureFreshToken();
  const res = await apiRequest({ path: `/api/v3/items/${encodeURIComponent(itemId)}/edit`, query: { language: "es" }, ...session.authHeaders() });
  const data = res.json as EditData | null;
  if (!data?.id) throw new WallapopError(`Could not read listing ${itemId}. It must be one of your own listings.`, "LISTING_NOT_FOUND");
  if (data.type && !EDITABLE_TYPES.includes(data.type)) {
    throw new WallapopError(`Listing type '${data.type}' is not supported yet (only consumer goods and fashion, not cars, real estate or jobs).`, "LISTING_TYPE");
  }
  return data;
}

export function normalizeEditData(d: EditData): MyListing {
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.type_attributes ?? {})) if (v?.value !== undefined) attrs[k] = v.value;
  const leaf = d.taxonomy?.[d.taxonomy.length - 1];
  return {
    id: d.id,
    type: d.type,
    title: d.title?.original ?? "",
    description: d.description?.original ?? "",
    price: d.price?.cash?.amount,
    currency: d.price?.cash?.currency,
    category: { leafId: leaf?.id, path: (d.taxonomy ?? []).map((t) => t.name).filter(Boolean).join(" > ") },
    condition: attrs.condition,
    attributes: attrs,
    shipping: {
      allowed: Boolean(d.shipping?.user_allows_shipping),
      shippable: Boolean(d.shipping?.item_is_shippable),
      maxWeightKg: attrs.up_to_kg ? Number(attrs.up_to_kg) : undefined,
    },
    location: d.location ? { city: d.location.city, postalCode: d.location.postal_code } : undefined,
    pictures: Array.isArray(d.images) ? d.images.length : 0,
    pictureIds: Array.isArray(d.images) ? (d.images as Array<{ id?: string }>).map((i) => i?.id).filter((x): x is string => Boolean(x)) : [],
    counters: d.counters,
    expired: Boolean(d.expired?.flag),
    invalidFields: (d.invalid_fields ?? []).map((f) => (typeof f === "string" ? f : JSON.stringify(f))),
    url: d.share_url,
  };
}

export async function getMyListing(session: SessionManager, itemId: string): Promise<MyListing> {
  return normalizeEditData(await getEditData(session, itemId));
}

export interface MyListingSummary {
  id: string;
  title: string;
  description?: string;
  price?: number;
  views?: number;
  favorites?: number;
  conversations?: number;
  reserved?: boolean;
  publishedAt?: string;
  daysListed?: number;
  categoryId?: number;
  url?: string;
}

export async function listMyListings(session: SessionManager, status: "published" | "sold" = "published"): Promise<MyListingSummary[]> {
  await session.ensureFreshToken();
  const out: MyListingSummary[] = [];
  let since: string | undefined;
  for (let page = 0; page < 10; page++) {
    const res = await apiRequest({ path: `/api/v3/items/mine/${status}`, query: { since }, ...session.authHeaders() });
    const rows = (res.json as Array<{ id: string; content?: Record<string, unknown> }> | null) ?? [];
    for (const r of rows) {
      const c = r.content ?? {};
      const flags = (c.flags ?? {}) as Record<string, unknown>;
      out.push({
        id: r.id,
        title: String(c.title ?? ""),
        price: typeof c.sale_price === "number" ? c.sale_price : typeof c.price === "number" ? c.price : undefined,
        views: typeof c.views === "number" ? c.views : undefined,
        favorites: typeof c.favorites === "number" ? c.favorites : undefined,
        conversations: typeof c.conversations === "number" ? c.conversations : undefined,
        reserved: typeof flags.reserved === "boolean" ? flags.reserved : undefined,
        description: typeof c.description === "string" ? c.description : undefined,
        publishedAt: typeof c.publish_date === "number" ? new Date(c.publish_date).toISOString() : undefined,
        daysListed: typeof c.publish_date === "number" ? Math.max(0, Math.floor((Date.now() - c.publish_date) / 86_400_000)) : undefined,
        categoryId: typeof c.category_id === "number" ? c.category_id : undefined,
        url: typeof c.web_slug === "string" ? `https://es.wallapop.com/item/${c.web_slug}` : undefined,
      });
    }
    const next = res.headers.get("x-nextpage");
    since = next ? new URLSearchParams(next).get("since") ?? undefined : undefined;
    if (!since || rows.length === 0) break;
  }
  return out;
}

// ---------- payloads ----------

export interface ListingFields {
  title?: string;
  description?: string;
  price?: number;
  condition?: Condition;
  brand?: string;
  model?: string;
  categoryLeafId?: string | number;
  shippingAllowed?: boolean;
  maxWeightKg?: number;
  latitude?: number;
  longitude?: number;
}

export interface ItemPayload {
  attributes: Record<string, unknown>;
  category_leaf_id: string;
  apply_discount: boolean;
  location: { latitude: number; longitude: number; approximated: boolean };
  delivery: { allowed_by_user: boolean; max_weight_kg: number | null; cost_configuration_id?: string };
  upload_id?: string;
}

const SKIP_ATTRS = new Set(["up_to_kg"]);

function checkFields(f: ListingFields): void {
  if (f.title !== undefined && (f.title.trim().length < 1 || f.title.length > 50)) {
    throw new WallapopError("The title must have between 1 and 50 characters.", "INVALID_TITLE");
  }
  if (f.description !== undefined && f.description.length > 640) {
    throw new WallapopError("The description can have at most 640 characters.", "INVALID_DESCRIPTION");
  }
  if (f.price !== undefined && !(f.price >= 0)) throw new WallapopError("The price must be 0 or more.", "INVALID_PRICE");
  if (f.condition !== undefined && !CONDITIONS.includes(f.condition)) {
    throw new WallapopError(`Unknown condition '${f.condition}'. Use one of: ${CONDITIONS.join(", ")}.`, "INVALID_CONDITION");
  }
}

/** Builds the PUT body from the current listing plus the fields to change. Anything not passed keeps its value. */
export function buildUpdatePayload(d: EditData, f: ListingFields): ItemPayload {
  checkFields(f);
  const current = normalizeEditData(d);
  const attributes: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(current.attributes)) if (!SKIP_ATTRS.has(k)) attributes[k] = v;
  // Fashion sizes are numeric ids in the payload, as the web sends them.
  if (typeof attributes.size === "string" && /^\d+(\.\d+)?$/.test(attributes.size)) attributes.size = parseFloat(attributes.size);
  if (f.condition) attributes.condition = f.condition;
  if (f.brand !== undefined) attributes.brand = f.brand;
  if (f.model !== undefined) attributes.model = f.model;
  attributes.title = (f.title ?? current.title).trim();
  attributes.description = f.description ?? current.description;
  attributes.price_amount = f.price ?? current.price;
  const lat = f.latitude ?? d.location?.latitude;
  const lng = f.longitude ?? d.location?.longitude;
  const leaf = f.categoryLeafId !== undefined ? String(f.categoryLeafId) : current.category.leafId;
  if (lat === undefined || lng === undefined || !leaf) {
    throw new WallapopError("The listing is missing its location or category; edit it on the web once.", "LISTING_INCOMPLETE");
  }
  const maxWeight = f.maxWeightKg ?? current.shipping.maxWeightKg ?? null;
  return {
    attributes,
    category_leaf_id: leaf,
    apply_discount: false,
    location: { latitude: lat, longitude: lng, approximated: false },
    delivery: {
      allowed_by_user: f.shippingAllowed ?? current.shipping.allowed,
      max_weight_kg: maxWeight,
      ...(d.shipping?.cost_configuration_id ? { cost_configuration_id: d.shipping.cost_configuration_id } : {}),
    },
  };
}

export interface NewListing extends ListingFields {
  title: string;
  description: string;
  price: number;
  condition: Condition;
  categoryLeafId: string | number;
  /** Local image files (jpg, png, webp). The first one is the cover. */
  images: string[];
  /** Other attributes to keep, e.g. size and gender of fashion listings or is_bulky. */
  extraAttributes?: Record<string, unknown>;
}

export function buildCreatePayload(f: NewListing, uploadId: string): ItemPayload {
  checkFields(f);
  const lat = f.latitude ?? config.pickupLat ?? config.defaultLat;
  const lng = f.longitude ?? config.pickupLng ?? config.defaultLng;
  const attributes: Record<string, unknown> = { ...(f.extraAttributes ?? {}) };
  if (f.condition) attributes.condition = f.condition;
  if (f.brand) attributes.brand = f.brand;
  if (f.model) attributes.model = f.model;
  attributes.title = f.title.trim();
  attributes.description = f.description;
  attributes.price_amount = f.price;
  return {
    attributes,
    category_leaf_id: String(f.categoryLeafId),
    apply_discount: false,
    location: { latitude: lat, longitude: lng, approximated: false },
    delivery: { allowed_by_user: f.shippingAllowed ?? true, max_weight_kg: f.maxWeightKg ?? null },
    upload_id: uploadId,
  };
}

// ---------- writing ----------

export interface ListingChange {
  field: string;
  before: unknown;
  after: unknown;
}

export function diffListing(before: MyListing, f: ListingFields): ListingChange[] {
  const out: ListingChange[] = [];
  const push = (field: string, a: unknown, b: unknown) => {
    if (b !== undefined && JSON.stringify(a) !== JSON.stringify(b)) out.push({ field, before: a, after: b });
  };
  push("title", before.title, f.title?.trim());
  push("description", before.description, f.description);
  push("price", before.price, f.price);
  push("condition", before.condition, f.condition);
  push("brand", before.attributes.brand, f.brand);
  push("model", before.attributes.model, f.model);
  push("categoryLeafId", before.category.leafId, f.categoryLeafId !== undefined ? String(f.categoryLeafId) : undefined);
  push("shippingAllowed", before.shipping.allowed, f.shippingAllowed);
  push("maxWeightKg", before.shipping.maxWeightKg, f.maxWeightKg);
  return out;
}

export async function updateListing(
  session: SessionManager,
  itemId: string,
  f: ListingFields,
  opts: { dryRun?: boolean } = {}
): Promise<{ dryRun: boolean; changes: ListingChange[]; listing: MyListing }> {
  const data = await getEditData(session, itemId);
  const before = normalizeEditData(data);
  if (before.expired && !opts.dryRun) {
    throw new WallapopError(
      "This listing has expired: nobody can see it and Wallapop rejects edits. Reactivate it first with set_listing_status (action reactivate), or repost it with repost_listing.",
      "LISTING_EXPIRED"
    );
  }
  const changes = diffListing(before, f);
  if (changes.length === 0) return { dryRun: Boolean(opts.dryRun), changes, listing: before };
  const payload = buildUpdatePayload(data, f);
  if (opts.dryRun) return { dryRun: true, changes, listing: before };
  await apiRequest({
    method: "PUT",
    path: `/api/v3/items/${encodeURIComponent(itemId)}`,
    body: payload,
    headers: UPLOAD_HEADERS,
    noRetry: true,
    ...session.authHeaders(),
  });
  return { dryRun: false, changes, listing: await getMyListing(session, itemId) };
}

const IMAGE_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export function readImage(file: string): { blob: Blob; name: string } {
  const resolved = path.resolve(file.replace(/^~(?=$|\/)/, process.env.HOME ?? ""));
  const type = IMAGE_TYPES[path.extname(resolved).toLowerCase()];
  if (!type) throw new WallapopError(`Unsupported image type: ${file} (use jpg, png or webp)`, "INVALID_IMAGE");
  if (!fs.existsSync(resolved)) throw new WallapopError(`Image not found: ${file}`, "INVALID_IMAGE");
  const bytes = fs.readFileSync(resolved);
  if (bytes.length > 10 * 1024 * 1024) throw new WallapopError(`Image larger than 10 MB: ${file}`, "INVALID_IMAGE");
  return { blob: new Blob([bytes], { type }), name: path.basename(resolved) };
}

export async function suggestCategories(
  session: SessionManager,
  summary: string
): Promise<Array<{ id: number; name: string; path?: string }>> {
  await session.ensureFreshToken();
  const res = await apiRequest({
    method: "POST",
    path: "/api/v3/categories/suggester",
    body: { draft: { summary }, mode: { action: "upload", id: randomUUID() } },
    headers: { Accept: "application/vnd.category.suggester.v2+json" },
    ...session.authHeaders(),
  });
  const cats = ((res.json as { categories?: Array<{ id: number; name: string; path?: string }> } | null)?.categories ?? []);
  return cats.map((c) => ({ id: c.id, name: c.name, path: c.path }));
}

export async function createListing(
  session: SessionManager,
  f: NewListing,
  opts: { dryRun?: boolean } = {}
): Promise<{ dryRun: boolean; id?: string; url?: string; payload: ItemPayload; pictures: { uploaded: number; failed: string[] } }> {
  if (!f.images?.length) throw new WallapopError("A new listing needs at least one image.", "NO_IMAGES");
  if (f.images.length > 10) throw new WallapopError("Wallapop allows up to 10 images.", "TOO_MANY_IMAGES");
  const images = f.images.map(readImage); // validate every file before publishing anything
  const uploadId = randomUUID();
  const payload = buildCreatePayload(f, uploadId);
  if (opts.dryRun) return { dryRun: true, payload, pictures: { uploaded: 0, failed: [] } };

  await session.ensureFreshToken();
  const form = new FormData();
  form.append("image", images[0].blob, images[0].name);
  form.append("item", JSON.stringify(payload));
  const res = await apiRequest({
    method: "POST",
    path: "/api/v3/items",
    body: form,
    headers: UPLOAD_HEADERS,
    noRetry: true,
    ...session.authHeaders(),
  });
  const id = (res.json as { id?: string } | null)?.id;
  if (!id) throw new WallapopError(`Wallapop did not return the new listing id (status ${res.status}). Check your listings before retrying.`, "CREATE_UNKNOWN");

  const failed: string[] = [];
  let uploaded = 1;
  for (let i = 1; i < images.length; i++) {
    const pic = new FormData();
    pic.append("image", images[i].blob, images[i].name);
    pic.append("order", String(i));
    try {
      await apiRequest({ method: "POST", path: `/api/v3/items/${id}/picture2`, body: pic, noRetry: true, ...session.authHeaders() });
      uploaded++;
    } catch (err) {
      failed.push(`${f.images[i]}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  let url: string | undefined;
  try {
    url = (await getMyListing(session, id)).url;
  } catch {
    url = undefined;
  }
  return { dryRun: false, id, url, payload, pictures: { uploaded, failed } };
}

// ---------- status ----------

export type ListingAction = "reserve" | "unreserve" | "mark_sold" | "deactivate" | "activate" | "reactivate" | "delete";

export const LISTING_ACTIONS: Record<ListingAction, { method: string; path: (id: string) => string; body?: unknown; label: string }> = {
  reserve: { method: "PUT", path: (id) => `/api/v3/items/${id}/reserve`, body: { reserved: true }, label: "reservado" },
  unreserve: { method: "PUT", path: (id) => `/api/v3/items/${id}/reserve`, body: { reserved: false }, label: "ya no está reservado" },
  mark_sold: { method: "PUT", path: (id) => `/api/v3/items/${id}/sold`, label: "marcado como vendido" },
  deactivate: { method: "PUT", path: (id) => `/api/v3/items/${id}/inactivate`, body: {}, label: "desactivado (oculto)" },
  activate: { method: "PUT", path: (id) => `/api/v3/items/${id}/activate`, body: {}, label: "activado" },
  reactivate: { method: "PUT", path: (id) => `/api/v3/items/${id}/reactivate`, body: {}, label: "reactivado tras caducar" },
  delete: { method: "DELETE", path: (id) => `/api/v3/items/${id}`, label: "borrado" },
};

export async function setListingStatus(
  session: SessionManager,
  itemId: string,
  action: ListingAction,
  opts: { dryRun?: boolean } = {}
): Promise<{ dryRun: boolean; itemId: string; action: ListingAction; title: string; result: string }> {
  const a = LISTING_ACTIONS[action];
  if (!a) throw new WallapopError(`Unknown action '${action}'`, "INVALID_ACTION");
  const current = await getMyListing(session, itemId); // confirms the listing is yours before touching it
  if (opts.dryRun) return { dryRun: true, itemId, action, title: current.title, result: `se quedaría ${a.label}` };
  await apiRequest({
    method: a.method,
    path: a.path(encodeURIComponent(itemId)),
    ...(a.body !== undefined ? { body: a.body } : {}),
    noRetry: true,
    ...session.authHeaders(),
  });
  return { dryRun: false, itemId, action, title: current.title, result: a.label };
}

// ---------- pictures ----------

export async function addPictures(
  session: SessionManager,
  itemId: string,
  files: string[],
  opts: { dryRun?: boolean } = {}
): Promise<{ dryRun: boolean; before: number; uploaded: number; failed: string[] }> {
  const current = await getMyListing(session, itemId);
  if (current.pictures + files.length > 10) {
    throw new WallapopError(`A listing can have up to 10 pictures; it has ${current.pictures}.`, "TOO_MANY_IMAGES");
  }
  const images = files.map(readImage);
  if (opts.dryRun) return { dryRun: true, before: current.pictures, uploaded: 0, failed: [] };
  const failed: string[] = [];
  let uploaded = 0;
  for (let i = 0; i < images.length; i++) {
    const form = new FormData();
    form.append("image", images[i].blob, images[i].name);
    form.append("order", String(current.pictures + i));
    try {
      await apiRequest({ method: "POST", path: `/api/v3/items/${encodeURIComponent(itemId)}/picture2`, body: form, noRetry: true, ...session.authHeaders() });
      uploaded++;
    } catch (err) {
      failed.push(`${files[i]}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { dryRun: false, before: current.pictures, uploaded, failed };
}

export async function deletePicture(
  session: SessionManager,
  itemId: string,
  pictureId: string,
  opts: { dryRun?: boolean } = {}
): Promise<{ dryRun: boolean; before: number; pictureId: string }> {
  const current = await getMyListing(session, itemId);
  if (!current.pictureIds.includes(pictureId)) {
    throw new WallapopError(`Picture ${pictureId} is not in this listing. Its pictures: ${current.pictureIds.join(", ")}`, "PICTURE_NOT_FOUND");
  }
  if (current.pictures <= 1) throw new WallapopError("A listing needs at least one picture.", "LAST_PICTURE");
  if (opts.dryRun) return { dryRun: true, before: current.pictures, pictureId };
  await apiRequest({ method: "DELETE", path: `/api/v3/items/${encodeURIComponent(itemId)}/picture/${encodeURIComponent(pictureId)}`, noRetry: true, ...session.authHeaders() });
  return { dryRun: false, before: current.pictures, pictureId };
}

/** Checks a new order: same ids as the listing, each once. */
export function checkPictureOrder(current: string[], order: string[]): void {
  const a = [...current].sort().join(",");
  const b = [...order].sort().join(",");
  if (a !== b || new Set(order).size !== order.length) {
    throw new WallapopError(`The new order must contain each current picture once: ${current.join(", ")}`, "INVALID_ORDER");
  }
}

export async function reorderPictures(
  session: SessionManager,
  itemId: string,
  order: string[],
  opts: { dryRun?: boolean } = {}
): Promise<{ dryRun: boolean; before: string[]; after: string[] }> {
  const data = await getEditData(session, itemId);
  const before = normalizeEditData(data).pictureIds;
  checkPictureOrder(before, order);
  if (opts.dryRun) return { dryRun: true, before, after: order };
  const payload = { ...buildUpdatePayload(data, {}), pictures: order };
  await apiRequest({ method: "PUT", path: `/api/v3/items/${encodeURIComponent(itemId)}`, body: payload, headers: UPLOAD_HEADERS, noRetry: true, ...session.authHeaders() });
  const after = (await getMyListing(session, itemId)).pictureIds;
  if (after.join(",") !== order.join(",")) {
    throw new WallapopError(`Wallapop kept the old order (${after.join(", ")}). Reordering may not be supported this way; change it in the app.`, "ORDER_NOT_APPLIED");
  }
  return { dryRun: false, before, after };
}

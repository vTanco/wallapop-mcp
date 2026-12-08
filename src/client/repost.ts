/**
 * Repost a listing: publish an identical copy (same photos, text, price, category, shipping and location)
 * and then delete the old one, so it shows up as new in searches.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { WallapopError } from "../types.js";
import type { SessionManager } from "./auth.js";
import { apiRequest } from "./httpClient.js";
import { getEditData, normalizeEditData, createListing, CONDITIONS, type EditData, type NewListing, type Condition } from "./listings.js";

const OWN_FIELDS = new Set(["condition", "brand", "model", "up_to_kg", "title", "description"]);

function attrValue(k: string, v: string): unknown {
  if (v === "true" || v === "false") return v === "true";
  if (k === "size" && /^\d+(\.\d+)?$/.test(v)) return parseFloat(v);
  return v;
}

/** The new listing's fields, taken from the current one. Pure, so it can be tested. */
export function repostInput(d: EditData): Omit<NewListing, "images"> & { imageUrls: string[] } {
  const l = normalizeEditData(d);
  if (!l.category.leafId) throw new WallapopError("The listing has no category; edit it on the web once.", "LISTING_INCOMPLETE");
  if (l.price === undefined) throw new WallapopError("The listing has no price.", "LISTING_INCOMPLETE");
  const extraAttributes: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(l.attributes)) if (!OWN_FIELDS.has(k)) extraAttributes[k] = attrValue(k, v);
  const imageUrls = ((d.images ?? []) as Array<{ urls?: { big?: string; medium?: string } }>)
    .map((i) => i?.urls?.big ?? i?.urls?.medium)
    .filter((u): u is string => Boolean(u))
    .map((u) => u.replace(/\?pictureSize=W\d+$/, "?pictureSize=W1024"));
  return {
    title: l.title,
    description: l.description,
    price: l.price,
    condition: CONDITIONS.includes(l.condition as Condition) ? (l.condition as Condition) : (undefined as unknown as Condition),
    categoryLeafId: l.category.leafId,
    brand: l.attributes.brand,
    model: l.attributes.model,
    shippingAllowed: l.shipping.allowed,
    maxWeightKg: l.shipping.maxWeightKg,
    latitude: d.location?.latitude,
    longitude: d.location?.longitude,
    extraAttributes,
    imageUrls,
  };
}

async function downloadImages(urls: string[]): Promise<{ dir: string; files: string[] }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wallapop-repost-"));
  const files: string[] = [];
  for (let i = 0; i < urls.length; i++) {
    const res = await fetch(urls[i]);
    if (!res.ok) throw new WallapopError(`Could not download photo ${i + 1} (${res.status}).`, "IMAGE_DOWNLOAD");
    const file = path.join(dir, `${String(i + 1).padStart(2, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    files.push(file);
  }
  return { dir, files };
}

export interface RepostResult {
  dryRun: boolean;
  oldId: string;
  title: string;
  price: number;
  photos: number;
  expired: boolean;
  newId?: string;
  newUrl?: string;
  oldDeleted?: boolean;
  warnings: string[];
}

export async function repostListing(
  session: SessionManager,
  itemId: string,
  opts: { dryRun?: boolean; keepOld?: boolean } = {}
): Promise<RepostResult> {
  const data = await getEditData(session, itemId);
  const input = repostInput(data);
  if (!input.imageUrls.length) throw new WallapopError("The listing has no photos to copy.", "NO_IMAGES");
  const expired = Boolean(data.expired?.flag);
  const warnings = [
    "The new listing starts with 0 views and 0 favourites; people who saved the old one lose it.",
    "Existing chats stay linked to the old listing.",
  ];
  if (!input.condition) warnings.push("The listing has no condition; the copy will not have one either.");
  const base = { oldId: itemId, title: input.title, price: input.price, photos: input.imageUrls.length, expired, warnings };
  if (opts.dryRun) return { dryRun: true, ...base };

  const { imageUrls, ...fields } = input;
  const { dir, files } = await downloadImages(imageUrls);
  try {
    const created = await createListing(session, { ...fields, images: files }, { dryRun: false });
    const result: RepostResult = { dryRun: false, ...base, newId: created.id, newUrl: created.url, oldDeleted: false };
    if (created.pictures.failed.length) {
      warnings.push(`${created.pictures.failed.length} photo(s) failed to upload, so the old listing was kept. Add them to the new one or delete it.`);
      return result;
    }
    if (!opts.keepOld) {
      await apiRequest({ method: "DELETE", path: `/api/v3/items/${encodeURIComponent(itemId)}`, noRetry: true, ...session.authHeaders() });
      result.oldDeleted = true;
    }
    return result;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Price alerts: remember a product and a price, and report listings that appear under it.
 * Stored in ~/.wallapop-mcp/price-alerts.json. Run check_price_alerts from a scheduled task.
 */
import { randomUUID } from "node:crypto";
import { WallapopError } from "../types.js";
import type { ItemSummary } from "../types.js";
import { config } from "../config.js";
import { searchProducts } from "./search.js";
import { buildTitleMatcher, conditionGroup } from "./market.js";
import { getSellerStats } from "./users.js";
import { readStore, storePath, writeStore } from "./store.js";

export interface PriceAlert {
  id: string;
  query: string;
  maxPrice: number;
  minPrice?: number;
  exclude?: string[];
  conditions?: Array<"new" | "like_new" | "used">;
  minSellerReviews?: number;
  shippingOnly?: boolean;
  distanceKm?: number;
  createdAt: string;
  lastCheckedAt?: string;
  /** Listing id -> price when it was last reported, so a listing is reported again only if it gets cheaper. */
  seen: Record<string, number>;
}

export interface AlertMatch {
  alertId: string;
  query: string;
  id: string;
  title: string;
  price: number;
  previousPrice?: number;
  city?: string;
  condition?: string | null;
  shipping?: boolean;
  seller?: { ratingAverage?: number; reviews?: number; sells?: number };
  url?: string;
}

export function alertsPath(): string {
  return storePath("price-alerts.json");
}

export function loadAlerts(file = alertsPath()): PriceAlert[] {
  return readStore<PriceAlert[]>(file, []);
}

export function createAlert(input: Omit<PriceAlert, "id" | "createdAt" | "seen">, file = alertsPath()): PriceAlert {
  if (!(input.maxPrice > 0)) throw new WallapopError("maxPrice must be greater than 0", "INVALID_PRICE");
  if (input.minPrice !== undefined && input.minPrice > input.maxPrice) throw new WallapopError("minPrice is above maxPrice", "INVALID_PRICE");
  const list = loadAlerts(file);
  const alert: PriceAlert = { ...input, id: randomUUID().slice(0, 8), createdAt: new Date().toISOString(), seen: {} };
  list.push(alert);
  writeStore(file, list);
  return alert;
}

export function deleteAlert(id: string, file = alertsPath()): PriceAlert {
  const list = loadAlerts(file);
  const i = list.findIndex((a) => a.id === id);
  if (i < 0) throw new WallapopError(`Alert not found: ${id}`, "ALERT_NOT_FOUND");
  const [a] = list.splice(i, 1);
  writeStore(file, list);
  return a;
}

/** Filters search results for one alert. Pure, so it can be tested without the network. */
export function matchAlert(alert: PriceAlert, items: ItemSummary[]): Array<{ item: ItemSummary; previousPrice?: number }> {
  const matches = buildTitleMatcher(alert.query);
  const exclude = (alert.exclude ?? []).map((w) => w.toLowerCase());
  const out: Array<{ item: ItemSummary; previousPrice?: number }> = [];
  for (const it of items) {
    if (it.reserved) continue;
    if (!matches(it.title)) continue;
    const t = it.title.toLowerCase();
    if (exclude.some((w) => t.includes(w))) continue;
    if (it.price > alert.maxPrice) continue;
    if (alert.minPrice !== undefined && it.price < alert.minPrice) continue;
    if (alert.shippingOnly && !it.shipping?.userAllowsShipping) continue;
    if (alert.conditions?.length) {
      const g = conditionGroup(it.condition ?? "");
      if (!alert.conditions.includes(g as "new" | "like_new" | "used")) continue;
    }
    const prev = alert.seen[it.id];
    if (prev !== undefined && it.price >= prev) continue;
    out.push({ item: it, previousPrice: prev });
  }
  return out;
}

export async function checkAlerts(opts: { alertId?: string; dryRun?: boolean } = {}, file = alertsPath()): Promise<{ checked: number; matches: AlertMatch[] }> {
  const list = loadAlerts(file);
  const targets = opts.alertId ? list.filter((a) => a.id === opts.alertId) : list;
  if (opts.alertId && !targets.length) throw new WallapopError(`Alert not found: ${opts.alertId}`, "ALERT_NOT_FOUND");
  const matches: AlertMatch[] = [];
  for (const alert of targets) {
    const seenNow = new Map<string, ItemSummary>();
    for (const orderBy of ["newest", "price_low_to_high"] as const) {
      const res = await searchProducts({
        keywords: alert.query,
        maxPrice: alert.maxPrice,
        minPrice: alert.minPrice,
        distanceKm: alert.distanceKm ?? 1500,
        latitude: config.defaultLat,
        longitude: config.defaultLng,
        orderBy,
        maxResults: 100,
      });
      for (const it of res.items) seenNow.set(it.id, it);
    }
    for (const { item, previousPrice } of matchAlert(alert, [...seenNow.values()])) {
      let seller: AlertMatch["seller"];
      if (alert.minSellerReviews !== undefined && item.sellerId) {
        try {
          const st = await getSellerStats(item.sellerId);
          seller = { ratingAverage: st.ratingAverage, reviews: st.reviews, sells: st.counters?.sells };
          if ((st.reviews ?? 0) < alert.minSellerReviews) continue;
        } catch {
          continue;
        }
      }
      matches.push({
        alertId: alert.id,
        query: alert.query,
        id: item.id,
        title: item.title,
        price: item.price,
        previousPrice,
        city: item.city,
        condition: item.condition,
        shipping: item.shipping?.userAllowsShipping,
        seller,
        url: item.url ?? (item.webSlug ? `https://es.wallapop.com/item/${item.webSlug}` : undefined),
      });
      if (!opts.dryRun) alert.seen[item.id] = item.price;
    }
    if (!opts.dryRun) alert.lastCheckedAt = new Date().toISOString();
  }
  if (!opts.dryRun) writeStore(file, list);
  return { checked: targets.length, matches };
}

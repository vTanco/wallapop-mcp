/**
 * Review of all your published listings: price against similar listings, visibility, photos and text.
 */
import type { SessionManager } from "./auth.js";
import { config } from "../config.js";
import { listMyListings, getMyListing, type MyListingSummary } from "./listings.js";
import { searchProducts } from "./search.js";
import { buildTitleMatcher } from "./market.js";

const STOP = new Set([
  "como", "nuevo", "nueva", "nuevos", "nuevas", "perfecto", "perfecta", "estado", "buen", "muy", "con", "sin", "para", "de", "del", "la", "el", "los", "las",
  "y", "e", "en", "a", "factura", "garantia", "garantía", "caja", "precintado", "precintada", "oferta", "urge", "vendo", "se", "vende", "usado", "usada", "urbana", "urbano",
]);

/** A search query from a listing title: the first words of its first segment, without filler words. */
export function queryFromTitle(title: string): { search: string; match: string } {
  const first = title.split(/[·|,(\-–—/]/)[0] ?? title;
  const words = first
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
  // A model number ("nh100", "x5") identifies the product better than the words before it.
  const model = words.findIndex((w) => /\d/.test(w) && /[a-z]/.test(w));
  if (model > 0) {
    const brandOrType = words[model - 1];
    const key = [brandOrType, words[model]].join(" ");
    return { search: key, match: key };
  }
  const two = words.slice(0, 2);
  // Without a model number two words are too broad ("xiaomi mi" matches phones too).
  const match = two.some((w) => /\d/.test(w)) ? two : words.slice(0, 3);
  return { search: words.slice(0, 3).join(" "), match: match.join(" ") };
}

export interface MarketPosition {
  query: string;
  comparables: number;
  p25?: number;
  median?: number;
  p75?: number;
  /** Your price relative to the median, e.g. 0.12 = 12 % above. */
  vsMedian?: number;
}

export type AuditFlag =
  | "price_above_market"
  | "price_below_market"
  | "low_views"
  | "no_favorites"
  | "no_chats"
  | "short_description"
  | "few_photos"
  | "short_title"
  | "stale"
  | "reserved"
  | "expired";

export interface ListingAudit {
  id: string;
  title: string;
  price?: number;
  daysListed?: number;
  views?: number;
  viewsPerDay?: number;
  favorites?: number;
  conversations?: number;
  pictures?: number;
  descriptionLength?: number;
  expired?: boolean;
  market?: MarketPosition;
  flags: AuditFlag[];
  tips: string[];
  url?: string;
}

function quantile(sorted: number[], p: number): number {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
}

/** Comparables far from your price are usually something else: parts and cases under it, bundles or other models over it. */
export const COMPARABLE_RANGE = { min: 0.35, max: 3 };

export function marketPosition(query: string, price: number | undefined, prices: number[]): MarketPosition {
  const inRange = (p: number) => p > 0 && (price === undefined || price <= 0 || (p >= price * COMPARABLE_RANGE.min && p <= price * COMPARABLE_RANGE.max));
  const s = prices.filter(inRange).sort((a, b) => a - b);
  if (s.length < 3) return { query, comparables: s.length };
  const median = quantile(s, 0.5);
  return {
    query,
    comparables: s.length,
    p25: quantile(s, 0.25),
    median,
    p75: quantile(s, 0.75),
    vsMedian: price !== undefined && median > 0 ? Math.round(((price - median) / median) * 100) / 100 : undefined,
  };
}

/** Flags and tips for one listing. Pure, so it can be tested. */
export function auditFlags(a: Omit<ListingAudit, "flags" | "tips"> & { reserved?: boolean }): { flags: AuditFlag[]; tips: string[] } {
  const flags: AuditFlag[] = [];
  const tips: string[] = [];
  const m = a.market;
  if (a.expired) {
    flags.push("expired");
    tips.push("Expired: nobody can see it. Reactivate it (set_listing_status, action reactivate) or repost it as new (repost_listing).");
  }
  if (a.reserved) flags.push("reserved");
  if (m?.vsMedian !== undefined && m.p75 !== undefined && a.price !== undefined && a.price > m.p75) {
    flags.push("price_above_market");
    tips.push(`Price is ${Math.round(m.vsMedian * 100)} % above the median of ${m.comparables} similar listings (${m.median} €). Between ${m.p25} and ${m.p75} € is the usual range.`);
  } else if (m?.vsMedian !== undefined && m.p25 !== undefined && a.price !== undefined && a.price < m.p25 * 0.9) {
    flags.push("price_below_market");
    tips.push(`Price is well under the market (median ${m.median} €). You may be leaving money on the table.`);
  }
  const days = Math.max(1, a.daysListed ?? 1);
  if (a.views !== undefined && a.daysListed !== undefined && a.daysListed >= 3 && a.views / days < 5) {
    flags.push("low_views");
    tips.push("Few views per day: a clearer title with brand and model, and a better first photo, usually help.");
  }
  if (a.favorites === 0 && (a.daysListed ?? 0) >= 7) flags.push("no_favorites");
  if (a.conversations === 0 && (a.daysListed ?? 0) >= 14) {
    flags.push("no_chats");
    tips.push("No chats in two weeks: consider a small price drop or reactivating the listing.");
  }
  if (a.descriptionLength !== undefined && a.descriptionLength < 120) {
    flags.push("short_description");
    tips.push("Short description: add condition, what is included, purchase date or invoice, and shipping.");
  }
  if (a.pictures !== undefined && a.pictures < 3) {
    flags.push("few_photos");
    tips.push("Fewer than 3 photos: add the front, the back, accessories and any marks.");
  }
  if (a.title.trim().length < 20) flags.push("short_title");
  if ((a.daysListed ?? 0) >= 45) flags.push("stale");
  return { flags, tips };
}

export async function auditListings(
  session: SessionManager,
  opts: { itemIds?: string[]; queries?: Record<string, string>; compare?: boolean } = {}
): Promise<{ listings: ListingAudit[]; summary: Record<string, number> }> {
  const mine = await listMyListings(session);
  const ownIds = new Set(mine.map((m) => m.id));
  const targets: MyListingSummary[] = opts.itemIds?.length ? mine.filter((m) => opts.itemIds!.includes(m.id)) : mine;
  const out: ListingAudit[] = [];
  for (const l of targets) {
    let pictures: number | undefined;
    let descriptionLength = l.description?.length;
    let expired: boolean | undefined;
    try {
      const d = await getMyListing(session, l.id);
      pictures = d.pictures;
      descriptionLength = d.description.length;
      expired = d.expired;
    } catch {
      /* cars, real estate... keep what the list gave */
    }
    let market: MarketPosition | undefined;
    if (opts.compare !== false) {
      const q = opts.queries?.[l.id] ? { search: opts.queries[l.id], match: opts.queries[l.id] } : queryFromTitle(l.title);
      if (q.search) {
        try {
          const res = await searchProducts({
            keywords: q.search,
            latitude: config.defaultLat,
            longitude: config.defaultLng,
            distanceKm: 1500,
            maxResults: 120,
            ...(l.price ? { minPrice: Math.floor(l.price * COMPARABLE_RANGE.min), maxPrice: Math.ceil(l.price * COMPARABLE_RANGE.max) } : {}),
          });
          const matches = buildTitleMatcher(q.match);
          const prices = res.items.filter((it) => !ownIds.has(it.id) && !it.reserved && matches(it.title)).map((it) => it.price);
          market = marketPosition(q.search, l.price, prices);
        } catch {
          market = { query: q.search, comparables: 0 };
        }
      }
    }
    const base = {
      id: l.id,
      title: l.title,
      price: l.price,
      daysListed: l.daysListed,
      views: l.views,
      viewsPerDay: l.views !== undefined && l.daysListed !== undefined ? Math.round((l.views / Math.max(1, l.daysListed)) * 10) / 10 : undefined,
      favorites: l.favorites,
      conversations: l.conversations,
      pictures,
      descriptionLength,
      expired,
      market,
      url: l.url,
    };
    out.push({ ...base, ...auditFlags({ ...base, reserved: l.reserved }) });
  }
  const summary: Record<string, number> = { listings: out.length };
  for (const a of out) for (const f of a.flags) summary[f] = (summary[f] ?? 0) + 1;
  out.sort((a, b) => b.flags.length - a.flags.length);
  return { listings: out, summary };
}

import { hybrid } from "../hybrid.js";
import { getListingById } from "./items.js";
import { getSellerStats, type SellerStats } from "./users.js";
import { config } from "../config.js";
import type { ItemSummary, OrderBy } from "../types.js";

export interface MarketStudyOptions {
  query: string;
  variants?: string[];
  exclude?: string[];
  minPrice?: number;
  maxPrice?: number;
  distanceKm?: number;
  country?: string | null;
  enrichLimit?: number;
  maxListings?: number;
}

export interface MarketListing {
  id: string;
  title: string;
  price: number;
  url: string;
  city?: string;
  country?: string;
  condition: string;
  conditionGroup: ConditionGroup;
  shipping: boolean;
  daysListed?: number;
  views?: number;
  favorites?: number;
  shots?: number;
  distanceKm?: number;
  seller?: {
    id: string;
    ratingAverage?: number;
    reviews?: number;
    sells?: number;
    reportsReceived?: number;
  };
  flags: string[];
}

type ConditionGroup = "new" | "like_new" | "used" | "unknown";

interface PriceStats {
  n: number;
  min: number;
  p25: number;
  median: number;
  p75: number;
  max: number;
  mean: number;
}

const ORDERS: OrderBy[] = ["most_relevance", "price_low_to_high", "price_high_to_low", "newest"];

const ACCESSORY_WORDS = [
  "funda", "carcasa", "parasol", "filtro", "tapa", "correa", "grip", "empuñadura", "empunadura",
  "adaptador", "anillo", "soporte", "bateria", "batería", "cargador", "cable", "protector", "lente de conversion",
  "lente de conversión", "cristal templado", "estuche", "bolsa", "mochila", "repuesto", "piezas", "despiece",
  "manual", "caja vacia", "caja vacía", "solo caja", "pegatina", "skin", "thumb", "disparador", "recambio",
  "reposapulgar", "agarre", "teleconvertidor", "conversor", "convertidor", "tcl-", "wcl-", "objetivo para", "compatible con",
];
const WANTED_WORDS = /\b(busco|compro|cambio por|se busca|cambio)\b/i;
const SCAM_WORDS = /\b(whats ?app|bizum|transferencia|western union|paypal amigos|solo pago adelantado|ingreso)\b/i;

function normalize(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** "x100vi" -> /(^|[^a-z0-9])x[\s-]*100[\s-]*vi(?![a-z0-9])/ so "X100 VI", "X-100VI" match but "X100V" does not. */
function modelPattern(token: string): RegExp {
  const parts = token.match(/[a-z]+|[0-9]+/g) ?? [token];
  const body = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\-]*");
  return new RegExp(`(^|[^a-z0-9])${body}(?![a-z0-9])`, "i");
}

/** Tokens with digits (models) are required; if there are none, every word longer than 2 letters is required. */
export function buildTitleMatcher(query: string): (title: string) => boolean {
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  const modelTokens = tokens.filter((t) => /\d/.test(t));
  const required = (modelTokens.length ? modelTokens : tokens.filter((t) => t.length > 2)).map(modelPattern);
  return (title: string) => {
    const t = normalize(title);
    return required.every((re) => re.test(t));
  };
}

/** Spelling variants: "x100vi" <-> "x100 vi", without brand, etc. */
export function autoVariants(query: string): string[] {
  const q = normalize(query).trim();
  const out = new Set<string>([q]);
  const tokens = q.split(/\s+/);
  const spaced = tokens.map((t) => (/\d/.test(t) ? t.replace(/([a-z])(\d)/g, "$1 $2").replace(/(\d)([a-z])/g, "$1 $2") : t)).join(" ");
  const compact = q.replace(/([a-z0-9])[\s-]+(?=[a-z0-9])/g, (m, a: string, off: number, s: string) => {
    const next = s[off + m.length];
    return /\d/.test(a) !== /\d/.test(next) ? a : a + " ";
  });
  out.add(spaced);
  out.add(compact);
  const models = tokens.filter((t) => /\d/.test(t));
  if (models.length && models.length < tokens.length) out.add(models.join(" "));
  return [...out].filter((v) => v.length > 1);
}

function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
}

function priceStats(prices: number[]): PriceStats | null {
  if (!prices.length) return null;
  const s = [...prices].sort((a, b) => a - b);
  return {
    n: s.length,
    min: s[0],
    p25: quantile(s, 0.25),
    median: quantile(s, 0.5),
    p75: quantile(s, 0.75),
    max: s[s.length - 1],
    mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length),
  };
}

export function conditionGroup(condition: string): ConditionGroup {
  const c = normalize(condition);
  if (!c) return "unknown";
  if (/sin abrir|nuevo$|^nuevo|new|unopened/.test(c) && !/como nuevo/.test(c)) return "new";
  if (/como nuevo|en su caja|like new|as good as new/.test(c)) return "like_new";
  if (/buen estado|aceptable|usado|good|fair|used|lo ha dado todo/.test(c)) return "used";
  return "unknown";
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

export function parseShots(text: string): number | undefined {
  const m = normalize(text).match(/(\d{1,3}(?:[.,]\d{3})+|\d{2,6})\s*(disparos|disparo|shots|clicks|obturaciones|fotos hechas)/);
  if (!m) return undefined;
  const n = Number(m[1].replace(/[.,]/g, ""));
  return Number.isFinite(n) ? n : undefined;
}

export async function marketStudy(opts: MarketStudyOptions) {
  const distanceKm = opts.distanceKm ?? 1500;
  const enrichLimit = Math.max(0, Math.min(opts.enrichLimit ?? 60, 120));
  const maxListings = Math.max(5, Math.min(opts.maxListings ?? 60, 200));
  const country = opts.country === undefined ? "ES" : opts.country;
  const keywords = [...new Set([...autoVariants(opts.query), ...(opts.variants ?? []).map((v) => v.trim()).filter(Boolean)])];

  // 1. Search every variant with several sort orders: Wallapop caps each result list.
  const raw = new Map<string, ItemSummary>();
  const searches: Array<{ keywords: string; order: OrderBy; results: number; error?: string }> = [];
  for (const kw of keywords) {
    for (const order of ORDERS) {
      try {
        const r = await hybrid.search({
          keywords: kw,
          orderBy: order,
          distanceKm,
          maxResults: 200,
          latitude: config.defaultLat,
          longitude: config.defaultLng,
          minPrice: opts.minPrice,
          maxPrice: opts.maxPrice,
        });
        for (const it of r.data.items) if (it.id) raw.set(String(it.id), it);
        searches.push({ keywords: kw, order, results: r.data.items.length });
      } catch (err) {
        searches.push({ keywords: kw, order, results: 0, error: String((err as Error).message).slice(0, 120) });
      }
    }
  }

  // 2. Keep only the product itself.
  const matches = buildTitleMatcher(opts.query);
  const excludeWords = [...ACCESSORY_WORDS, ...(opts.exclude ?? []).map(normalize)];
  const excluded = { notTheProduct: 0, accessoryOrPart: 0, wantedAd: 0, reserved: 0 };
  let kept = [...raw.values()].filter((it) => {
    const title = String(it.title ?? "");
    if (!matches(title)) return (excluded.notTheProduct++, false);
    const head = normalize(title).split("+")[0];
    if (excludeWords.some((w) => head.includes(normalize(w)))) return (excluded.accessoryOrPart++, false);
    if (WANTED_WORDS.test(title)) return (excluded.wantedAd++, false);
    if (it.reserved) return (excluded.reserved++, false);
    if (opts.minPrice !== undefined && it.price < opts.minPrice) return false;
    if (opts.maxPrice !== undefined && it.price > opts.maxPrice) return false;
    return true;
  });

  // Prices far below the rest are bait prices or leftovers: report them, keep them out of the statistics.
  const roughMedian = priceStats(kept.map((i) => i.price))?.median ?? 0;
  const baitPrices = kept.filter((i) => roughMedian > 0 && i.price < roughMedian * 0.4);
  kept = kept.filter((i) => !(roughMedian > 0 && i.price < roughMedian * 0.4));

  // 3. Enrich the most relevant listings (cheapest first) with their page and the seller's stats.
  kept.sort((a, b) => a.price - b.price);
  const sellerCache = new Map<string, SellerStats | null>();
  const listings: MarketListing[] = [];
  for (const [idx, it] of kept.entries()) {
    const base: MarketListing = {
      id: String(it.id),
      title: String(it.title ?? ""),
      price: Number(it.price),
      url: String(it.url ?? ""),
      city: it.city,
      condition: it.condition ?? "",
      conditionGroup: conditionGroup(it.condition ?? ""),
      shipping: Boolean(it.shipping?.userAllowsShipping),
      daysListed: it.createdAt ? Math.round((Date.now() - it.createdAt) / 864e5) : undefined,
      flags: [],
    };
    if (idx < enrichLimit) {
      try {
        const d = await getListingById(base.id);
        base.condition = d.condition || base.condition;
        base.conditionGroup = conditionGroup(base.condition);
        base.country = d.location?.countryCode;
        base.views = d.views;
        base.favorites = d.favorites;
        base.shots = parseShots(`${d.title ?? ""} ${d.description ?? ""}`);
        if (d.location?.latitude !== undefined && d.location.longitude !== undefined && config.pickupLat !== undefined && config.pickupLng !== undefined) {
          base.distanceKm = haversineKm(config.pickupLat, config.pickupLng, d.location.latitude, d.location.longitude);
        }
        if (SCAM_WORDS.test(d.description ?? "")) base.flags.push("descripción pide contacto o pago fuera de Wallapop");
        const sid = d.sellerId ?? it.sellerId;
        if (sid) {
          if (!sellerCache.has(sid)) {
            try {
              sellerCache.set(sid, await getSellerStats(sid));
            } catch {
              sellerCache.set(sid, null);
            }
          }
          const st = sellerCache.get(sid);
          base.seller = {
            id: sid,
            ratingAverage: st?.ratingAverage,
            reviews: st?.reviews,
            sells: st?.counters.sells,
            reportsReceived: st?.counters.reports_received,
          };
        }
      } catch {
        base.flags.push("no se pudo leer la ficha");
      }
    }
    listings.push(base);
  }

  const inScope = listings.filter((l) => !country || !l.country || l.country === country);
  const outOfCountry = listings.filter((l) => country && l.country && l.country !== country);

  // 4. Statistics.
  const overall = priceStats(inScope.map((l) => l.price));
  const byCondition: Record<string, PriceStats | null> = {};
  for (const g of ["new", "like_new", "used", "unknown"] as ConditionGroup[]) {
    const s = priceStats(inScope.filter((l) => l.conditionGroup === g).map((l) => l.price));
    if (s) byCondition[g] = s;
  }

  // 5. Risk flags and negotiation candidates.
  for (const l of inScope) {
    const ref = byCondition[l.conditionGroup] ?? overall;
    if (ref && ref.n >= 4 && l.price < ref.p25 - 1.5 * (ref.p75 - ref.p25)) l.flags.push("precio muy por debajo del resto");
    if (l.seller && (l.seller.reviews ?? 0) === 0 && (l.seller.sells ?? 0) === 0) l.flags.push("vendedor sin reseñas ni ventas");
    if (l.seller && (l.seller.reportsReceived ?? 0) >= 5 && (l.seller.reportsReceived ?? 0) > (l.seller.sells ?? 0) * 0.3) l.flags.push("vendedor con muchas denuncias");
  }

  const candidates = inScope
    .filter((l) => l.flags.length === 0)
    .map((l) => {
      const ref = byCondition[l.conditionGroup] ?? overall!;
      const reasons: string[] = [];
      let score = 0;
      if (ref && l.price <= ref.median) (score += 2), reasons.push(`precio en o por debajo de la mediana de su estado (${ref.median} €)`);
      if ((l.daysListed ?? 0) >= 45) (score += 2), reasons.push(`${l.daysListed} días publicado: vendedor probablemente flexible`);
      if ((l.favorites ?? 0) >= 20 && (l.daysListed ?? 0) >= 20) (score += 1), reasons.push(`${l.favorites} favoritos y aún sin vender`);
      if ((l.seller?.reviews ?? 0) >= 10 && (l.seller?.ratingAverage ?? 0) >= 4.5) (score += 1), reasons.push(`vendedor fiable: ★${l.seller?.ratingAverage} con ${l.seller?.reviews} reseñas`);
      if (l.shots !== undefined && l.shots < 5000) (score += 1), reasons.push(`${l.shots} disparos`);
      if (l.distanceKm !== undefined && l.distanceKm <= 200) (score += 1), reasons.push(`a ${l.distanceKm} km`);
      const suggestedOffer = Math.max(Math.round((l.price * 0.9) / 10) * 10, ref ? ref.p25 - 150 : 0);
      return { ...l, score, reasons, suggestedOffer };
    })
    .filter((c) => c.score >= 3)
    .sort((a, b) => b.score - a.score || a.price - b.price)
    .slice(0, 8);

  const likeNew = byCondition.like_new ?? overall;
  return {
    query: opts.query,
    keywordsSearched: keywords,
    scope: { distanceKm, country: country ?? "all", origin: { latitude: config.defaultLat, longitude: config.defaultLng } },
    counts: {
      rawUnique: raw.size,
      product: inScope.length,
      excluded: { ...excluded, baitPrices: baitPrices.length, outOfCountry: outOfCountry.length },
      enriched: Math.min(enrichLimit, listings.length),
    },
    prices: { overall, byCondition },
    guidance: likeNew
      ? {
          openingOffer: `${likeNew.p25 - 150}–${likeNew.p25 - 50} €`,
          goodClose: `${likeNew.p25} €`,
          doNotExceed: `${likeNew.median} € salvo garantía o extras útiles`,
          basis: byCondition.like_new ? "anuncios en estado 'como nuevo'" : "todos los anuncios",
        }
      : null,
    candidates,
    flagged: inScope.filter((l) => l.flags.length).map((l) => ({ id: l.id, title: l.title, price: l.price, url: l.url, flags: l.flags })),
    baitPrices: baitPrices.map((i) => ({ title: i.title, price: i.price, url: i.url })),
    listings: inScope.slice(0, maxListings),
    notes: [
      "Wallapop devuelve un número limitado de resultados por búsqueda: puede faltar algún anuncio.",
      "Solo se leen ficha y vendedor de los primeros anuncios (por precio); el resto no tiene estado detallado ni banderas.",
      "conditionGroup: new = nuevo o sin abrir, like_new = como nuevo o en su caja, used = buen estado o peor, unknown = anuncio no leído en detalle o sin estado.",
    ],
    searches: searches.filter((s) => s.error),
  };
}

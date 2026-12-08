#!/usr/bin/env node
/**
 * Checks that the public Wallapop endpoints the server depends on still answer as expected.
 * Exits 1 if any check fails. With --report <file> it also writes a Markdown report
 * (used by .github/workflows/health.yml to open an issue).
 */
import * as fs from "node:fs";
import { config, serverVersion } from "../src/config.js";
import { searchProducts } from "../src/client/search.js";
import { getListingById } from "../src/client/items.js";
import { getSellerById, getSellerStats } from "../src/client/users.js";
import { listCategories } from "../src/client/categories.js";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
  ms: number;
}

async function check(name: string, fn: () => Promise<string>): Promise<Check> {
  const t = Date.now();
  try {
    return { name, ok: true, detail: await fn(), ms: Date.now() - t };
  } catch (err) {
    return { name, ok: false, detail: err instanceof Error ? err.message : String(err), ms: Date.now() - t };
  }
}

async function main(): Promise<void> {
  const checks: Check[] = [];
  let itemId: string | undefined;
  let sellerId: string | undefined;

  checks.push(
    await check("search", async () => {
      const r = await searchProducts({ keywords: "iphone", latitude: config.defaultLat, longitude: config.defaultLng, distanceKm: 100, maxResults: 20 });
      if (!r.items.length) throw new Error("search returned no items");
      const bad = r.items.filter((i) => !i.id || !i.title || typeof i.price !== "number");
      if (bad.length) throw new Error(`${bad.length} items without id, title or price`);
      itemId = r.items[0].id;
      sellerId = r.items.find((i) => i.sellerId)?.sellerId;
      return `${r.items.length} items`;
    })
  );
  checks.push(
    await check("listing", async () => {
      if (!itemId) throw new Error("no listing id from search");
      const l = await getListingById(itemId);
      if (!l.title || typeof l.price !== "number") throw new Error("listing without title or price");
      sellerId ??= l.sellerId;
      return `${l.title.slice(0, 40)} · ${l.images.length} images`;
    })
  );
  checks.push(
    await check("seller", async () => {
      if (!sellerId) throw new Error("no seller id from search or listing");
      const s = await getSellerById(sellerId);
      if (!s.id) throw new Error("seller without id");
      const st = await getSellerStats(sellerId);
      if (typeof st.counters !== "object") throw new Error("seller stats without counters");
      return `${st.reviews ?? 0} reviews, rating ${st.ratingAverage ?? "?"}`;
    })
  );
  checks.push(
    await check("categories", async () => {
      const c = await listCategories();
      if (c.length < 5) throw new Error(`only ${c.length} categories`);
      return `${c.length} categories`;
    })
  );

  const ok = checks.every((c) => c.ok);
  console.log(JSON.stringify({ ok, version: serverVersion, checks }, null, 2));

  const i = process.argv.indexOf("--report");
  if (i > 0 && process.argv[i + 1]) {
    const rows = checks.map((c) => `| ${c.ok ? "✅" : "❌"} | ${c.name} | ${c.detail.replace(/\|/g, "\\|").slice(0, 200)} | ${c.ms} ms |`);
    fs.writeFileSync(
      process.argv[i + 1],
      [
        `Daily health check on ${new Date().toISOString().slice(0, 10)} (v${serverVersion}).`,
        "",
        "| | Check | Detail | Time |",
        "|---|---|---|---|",
        ...rows,
        "",
        "Wallapop may have changed an endpoint or its response. Run `npm run health` locally to reproduce.",
      ].join("\n")
    );
  }
  if (!ok) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import * as dotenv from "dotenv";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, "..");

/** Version from package.json, so the server never reports a stale number. */
export const serverVersion: string = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

/** Per-user folder for .env, cookies.json and the session: works the same with npx, a global install or a clone. */
export const configDir = process.env.WALLAPOP_CONFIG_DIR
  ? path.resolve(process.env.WALLAPOP_CONFIG_DIR.replace(/^~(?=$|\/)/, os.homedir()))
  : path.join(os.homedir(), ".wallapop-mcp");

// Environment variables win; then ~/.wallapop-mcp/.env; then a .env next to a cloned checkout.
dotenv.config({ path: path.join(configDir, ".env"), quiet: true });
dotenv.config({ path: path.join(packageRoot, ".env"), quiet: true });

/** Expands ~ and resolves relative paths against the config folder, never against the launch directory. */
function resolvePath(p: string): string {
  const expanded = p.replace(/^~(?=$|\/)/, os.homedir());
  return path.isAbsolute(expanded) ? expanded : path.resolve(configDir, expanded);
}

export interface AppConfig {
  email?: string;
  password?: string;
  cookiesFile?: string;
  defaultLat: number;
  defaultLng: number;
  defaultDistanceKm: number;
  sessionFile: string;
  rateDelayMs: number;
  browser: "auto" | "chrome" | "msedge" | "chromium" | "off";
  maxResultsCap: number;
  pickupLat?: number;
  pickupLng?: number;
  pickupRadiusKm?: number;
  protectionPct: number;
  shippingFeeEur: number;
}

function num(name: string, fallback: number): number {
  const v = process.env[name];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (!v) return fallback;
  return v === "1" || v.toLowerCase() === "true";
}

export function loadConfig(): AppConfig {
  const sessionFile = resolvePath(process.env.WALLAPOP_SESSION_FILE || "session.json");
  const defaultCookies = path.join(configDir, "cookies.json");
  const cookiesFile = process.env.WALLAPOP_COOKIES_FILE
    ? resolvePath(process.env.WALLAPOP_COOKIES_FILE)
    : fs.existsSync(defaultCookies)
      ? defaultCookies
      : undefined;
  const browser = (process.env.WALLAPOP_BROWSER ?? "auto") as AppConfig["browser"];
  const pickupLat = process.env.WALLAPOP_PICKUP_LAT ? Number(process.env.WALLAPOP_PICKUP_LAT) : undefined;
  const pickupLng = process.env.WALLAPOP_PICKUP_LNG ? Number(process.env.WALLAPOP_PICKUP_LNG) : undefined;
  const pickupRadiusKm = process.env.WALLAPOP_PICKUP_RADIUS_KM ? Number(process.env.WALLAPOP_PICKUP_RADIUS_KM) : undefined;
  return {
    email: process.env.WALLAPOP_EMAIL || undefined,
    password: process.env.WALLAPOP_PASSWORD || undefined,
    cookiesFile,
    defaultLat: num("WALLAPOP_DEFAULT_LAT", 41.3829),
    defaultLng: num("WALLAPOP_DEFAULT_LNG", 2.1774),
    defaultDistanceKm: num("WALLAPOP_DEFAULT_DISTANCE_KM", 50),
    sessionFile,
    rateDelayMs: num("WALLAPOP_RATE_DELAY_MS", 600),
    browser: ["auto", "chrome", "msedge", "chromium", "off"].includes(browser) ? browser : "auto",
    maxResultsCap: num("WALLAPOP_MAX_RESULTS", 200),
    pickupLat: pickupLat !== undefined && Number.isFinite(pickupLat) ? pickupLat : undefined,
    pickupLng: pickupLng !== undefined && Number.isFinite(pickupLng) ? pickupLng : undefined,
    pickupRadiusKm: pickupRadiusKm !== undefined && Number.isFinite(pickupRadiusKm) ? pickupRadiusKm : undefined,
    protectionPct: num("WALLAPOP_PROTECTION_PCT", 8),
    shippingFeeEur: num("WALLAPOP_SHIPPING_FEE_EUR", 3),
  };
}

export const config: AppConfig = loadConfig();

export function hasCredentials(): boolean {
  return Boolean(config.email && config.password);
}

export function hasSessionFile(): boolean {
  return fs.existsSync(config.sessionFile);
}

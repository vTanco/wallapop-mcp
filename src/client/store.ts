import * as fs from "node:fs";
import * as path from "node:path";
import { configDir } from "../config.js";

/** Small JSON files in ~/.wallapop-mcp, readable only by your user. */
export function storePath(name: string): string {
  return path.join(configDir, name);
}

export function readStore<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export function writeStore(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
}

#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { config, configDir, serverVersion } from "./config.js";
import { SessionManager } from "./client/auth.js";
import { registerPublicTools, registerAuthTools } from "./mcp/tools.js";
import { registerPrompts } from "./mcp/prompts.js";
import { browserClient } from "./fallback/browserClient.js";

function log(...args: unknown[]): void {
  process.stderr.write("[wallapop-mcp] " + args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ") + "\n");
}

async function main(): Promise<void> {
  const session = new SessionManager(config.sessionFile);
  session.load();

  const server = new McpServer({ name: "wallapop-mcp", version: serverVersion });
  registerPublicTools(server);
  registerPrompts(server);

  const authenticated = session.isAuthenticated() || config.email !== undefined || config.password !== undefined;
  if (authenticated) {
    registerAuthTools(server, session);
    log("Authenticated tools enabled (favorites, saved searches)");
  } else {
    log("No credentials provided - only public tools enabled. Set WALLAPOP_EMAIL/WALLAPOP_PASSWORD for favorites.");
  }

  if (browserClient.isEnabled()) {
    log(`Browser fallback enabled (${config.browser})`);
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  log("wallapop-mcp server running over stdio");

  process.on("SIGINT", async () => {
    await browserClient.close().catch(() => void 0);
    process.exit(0);
  });
}

/**
 * `wallapop-mcp import-cookies [file]`: saves cookies exported from a logged-in browser
 * (JSON array, e.g. from the Cookie-Editor extension) to ~/.wallapop-mcp/cookies.json.
 * Reads the file given, or stdin (`pbpaste | npx wallapop-mcp import-cookies`).
 */
async function importCookies(file?: string): Promise<void> {
  const text = file
    ? fs.readFileSync(file, "utf8")
    : await new Promise<string>((resolve) => {
        let buf = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (c) => (buf += c));
        process.stdin.on("end", () => resolve(buf));
      });
  let cookies: Array<{ name?: string; value?: string }>;
  try {
    cookies = JSON.parse(text);
    if (!Array.isArray(cookies)) throw new Error("not an array");
  } catch {
    console.error("✗ That is not a JSON array of cookies. Export them as JSON from Cookie-Editor while logged in to es.wallapop.com.");
    process.exit(1);
  }
  const hasSession = cookies.some((c) => c.name === "__Secure-next-auth.session-token" || c.name === "accessToken");
  if (!hasSession) {
    console.error("✗ No Wallapop session cookie found (__Secure-next-auth.session-token). Log in to es.wallapop.com first, then export again.");
    process.exit(1);
  }
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const target = path.join(configDir, "cookies.json");
  fs.writeFileSync(target, JSON.stringify(cookies, null, 2), { mode: 0o600 });
  fs.chmodSync(target, 0o600);
  if (fs.existsSync(config.sessionFile)) fs.rmSync(config.sessionFile);
  console.log(`✓ Saved ${cookies.length} cookies to ${target} (only readable by you).`);
  console.log("  Restart your MCP client so the server picks them up.");
}

const command = process.argv[2];
if (command === "import-cookies") {
  importCookies(process.argv[3]).then(() => process.exit(0));
} else if (command === "--help" || command === "-h" || command === "help") {
  console.log(`wallapop-mcp — MCP server for Wallapop

Usage:
  wallapop-mcp                       start the MCP server (stdio)
  wallapop-mcp import-cookies [file] save browser cookies (file or stdin) to ${path.join(configDir, "cookies.json")}

Config folder: ${configDir}  (override with WALLAPOP_CONFIG_DIR)`);
  process.exit(0);
} else main().catch((err) => {
  process.stderr.write("[wallapop-mcp] fatal: " + (err instanceof Error ? err.stack : String(err)) + "\n");
  process.exit(1);
});
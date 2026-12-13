import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { hybrid, memoize } from "../hybrid.js";
import { SessionManager } from "../client/auth.js";
import { config, hasSessionFile, serverVersion } from "../config.js";
import { getSavedSearches, createSavedSearch, deleteSavedSearch } from "../client/savedSearches.js";
import { favoriteListing, unfavoriteListing, resolveApiId } from "../client/favorites.js";
import { getConversations, getConversationMessages, getPendingConversations, sendMessage, startConversation, makeOffer, evaluateOfferTarget, waitForMessages, setConversationsArchived } from "../client/chat.js";
import { marketStudy } from "../client/market.js";
import {
  listMyListings,
  getMyListing,
  updateListing,
  createListing,
  suggestCategories,
  setListingStatus,
  addPictures,
  deletePicture,
  reorderPictures,
  LISTING_ACTIONS,
  CONDITIONS,
  CONDITION_LABELS,
  type ListingAction,
} from "../client/listings.js";
import { listReceivedOffers, getOfferRequest, rejectOffer, acceptOffer, DROP_OFF_MODES } from "../client/offers.js";
import { auditListings } from "../client/audit.js";
import { repostListing } from "../client/repost.js";
import { trackNegotiation, listNegotiations, removeNegotiation } from "../client/negotiations.js";
import { createAlert, loadAlerts, deleteAlert, checkAlerts } from "../client/alerts.js";
import { getSalesInbox, loadRules, setRules, effectiveRules, saveDraft, listDrafts, sendDraft, discardDraft } from "../client/sales.js";
import { getListingById } from "../client/items.js";
import { browserClient } from "../fallback/browserClient.js";
import { WallapopError } from "../types.js";
import type { ItemSummary } from "../types.js";

const ORDER_BY = ["most_relevance", "newest", "price_low_to_high", "price_high_to_low"] as const;

const BAD_WORDS_SCAN =
  /para piezas|piezas|no funciona|no enciende|face id|reparaci|bloquead|iclo|icloud activ|funda|case|averi|pantalla rota|cristal roto|solo pantalla|reacondicion|clon|r\u00e9plica|replica/i;

const BOOK_SLUG_SCAN = /libro|quimica|invisible|stephen|andrea|tome|vicens|vives|boligrafo|cd-?rom|pelicula|dvd|consola|reloj/i;

const A_READ_LOCAL: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const A_READ_REMOTE: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const A_REFRESH: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const A_CREATE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const A_DELETE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true };
const A_TOGGLE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

function textResult(data: unknown): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function errorResult(err: unknown): { content: { type: "text"; text: string }[]; isError: true } {
  const message = err instanceof Error ? err.message : String(err);
  const code = err instanceof WallapopError ? err.code : "UNKNOWN";
  return {
    content: [{ type: "text", text: `[${code}] ${message}` }],
    isError: true,
  };
}

async function resolveItemUrl(ref: string): Promise<string> {
  if (/^https?:\/\//.test(ref)) return ref;
  if (!/^\d+$/.test(ref)) return `https://es.wallapop.com/item/${ref}`;
  const listing = await hybrid.listing(ref);
  return listing.data.url ?? `https://es.wallapop.com/item/${ref}`;
}

export function registerPublicTools(server: McpServer): void {
  server.registerTool(
    "server_status",
    {
      title: "Get MCP server health and auth status",
      annotations: A_READ_LOCAL,
      description:
        "Returns whether the server is configured for public or authenticated use, whether a session is loaded, and whether browser fallback is available.",
      inputSchema: {},
    },
    async () => {
      try {
        const hasSession = hasSessionFile();
        const sessionState = {
          authenticated: Boolean(config.email || config.password || hasSession),
          sessionFile: config.sessionFile,
          browserFallback: browserClient.isEnabled(),
          defaultLocation: {
            latitude: config.defaultLat,
            longitude: config.defaultLng,
            distanceKm: config.defaultDistanceKm,
          },
          rateLimitMs: config.rateDelayMs,
          maxResultsCap: config.maxResultsCap,
        };
        return textResult({ status: "ok", server: { name: "wallapop-mcp", version: serverVersion }, session: sessionState });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "search_products",
    {
      title: "Search Wallapop listings",
      annotations: A_READ_REMOTE,
      description:
        "Search Wallapop for products with optional filters: category, price range, location (latitude/longitude), radius, sort order. Paginate with the nextPage cursor returned. Reserved listings are filtered out. Returns up to maxResults listings (default 40, capped at 200).",
      inputSchema: {
        keywords: z.string().describe("Search keywords, e.g. 'iphone 15 pro'"),
        categoryId: z.number().int().optional().describe("Restrict to a category, see list_categories"),
        minPrice: z.number().optional().describe("Minimum price in EUR"),
        maxPrice: z.number().optional().describe("Maximum price in EUR"),
        latitude: z.number().optional().describe("Search origin latitude (defaults to Barcelona center)"),
        longitude: z.number().optional().describe("Search origin longitude (defaults to Barcelona center)"),
        distanceKm: z.number().optional().describe("Search radius in km"),
        orderBy: z.enum(ORDER_BY).optional().describe("Sort order"),
        nextPage: z.string().optional().describe("Opaque pagination cursor from a previous search call"),
        maxResults: z.number().int().min(1).max(200).optional().describe("Max results to return (default 40, capped 200)"),
      },
    },
    async (args) => {
      try {
        const result = await hybrid.search({
          keywords: args.keywords,
          categoryId: args.categoryId,
          minPrice: args.minPrice,
          maxPrice: args.maxPrice,
          latitude: args.latitude ?? config.defaultLat,
          longitude: args.longitude ?? config.defaultLng,
          distanceKm: args.distanceKm ?? config.defaultDistanceKm,
          orderBy: args.orderBy,
          nextPage: args.nextPage,
          maxResults: args.maxResults,
        });
        return textResult({ source: result.source, total: result.data.total, listings: result.data.items, nextPage: result.data.nextPage });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_listing",
    {
      title: "Get full listing details",
      annotations: A_READ_REMOTE,
      description:
        "Get detailed information about a single Wallapop listing: description, condition, price, images, location, views, favorites, seller id, shipping options. Accepts the numeric listing id, a web slug, or a full item URL. Falls back to server-side rendering when the API fails.",
      inputSchema: {
        itemId: z.string().describe("Listing id (numeric string), web slug, or full item URL"),
      },
    },
    async (args) => {
      try {
        const result = await hybrid.listing(args.itemId);
        return textResult({ source: result.source, listing: result.data });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_seller",
    {
      title: "Get seller information",
      annotations: A_READ_REMOTE,
      description:
        "Get a Wallapop seller profile by numeric user id (from a listing) or by web slug (e.g. 'sergiof-462579195'). Returns ratingAverage (0-5 stars), ratings.reviews (number of reviews), ratings.score (Wallapop reputation 0-100), counters (sells, buys, sold, publish, reviews, reports_received), registration date and location.",
      inputSchema: {
        reference: z.string().describe("Seller numeric id or web slug"),
      },
    },
    async (args) => {
      try {
        const result = await hybrid.seller(args.reference);
        return textResult({ source: result.source, seller: result.data });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "market_study",
    {
      title: "Market study for a product",
      annotations: A_READ_REMOTE,
      description:
        "Price study of a product across Spain in one call. Searches several spelling variants with every sort order, keeps only the product itself (drops accessories, other models, 'busco' ads and bait prices), reads the cheapest listings and their sellers, and returns: price statistics overall and by condition (new / like_new / used), an offer guide, the best listings to negotiate (with reasons and a suggested opening offer), risk flags, and the listing table. Takes about a minute. Example: query 'fujifilm x100vi'.",
      inputSchema: {
        query: z.string().min(2).describe("Product to study, brand + model works best, e.g. 'fujifilm x100vi' or 'iphone 15 pro'"),
        variants: z.array(z.string()).optional().describe("Extra spellings to search, e.g. ['fuji x100 vi']"),
        exclude: z.array(z.string()).optional().describe("Extra words that mark a listing as not the product, e.g. ['pantalla', 'placa base']"),
        minPrice: z.number().optional().describe("Ignore listings below this price (EUR)"),
        maxPrice: z.number().optional().describe("Ignore listings above this price (EUR)"),
        distanceKm: z.number().optional().describe("Search radius from the configured origin (default 1500 = all of Spain)"),
        country: z.string().nullable().optional().describe("Country code to keep (default 'ES'); null keeps all"),
        enrichLimit: z.number().int().min(0).max(120).optional().describe("How many listings to read in detail with their seller (default 60)"),
        maxListings: z.number().int().min(5).max(200).optional().describe("Max listings returned in the table (default 60)"),
      },
    },
    async (args) => {
      try {
        return textResult(await marketStudy(args));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "list_categories",
    {
      title: "List Wallapop categories",
      annotations: A_READ_REMOTE,
      description: "List all marketplace top-level categories with ids and subcategories.",
      inputSchema: {},
    },
    async () => {
      try {
        const result = await hybrid.categories();
        return textResult({ source: result.source, categories: result.data });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "scan_products",
    {
      title: "Scan multiple searches for phone candidates",
      annotations: A_READ_REMOTE,
      description:
        "Runs several keyword searches (default nationwide radius) and dedupes results, keeping only in-range, shippable listings and flagging suspicious ones (scam wording or book-slug retitled listings). Returns compact candidate list, ready for get_listing/verify.",
      inputSchema: {
        queries: z
          .array(
            z.object({
              keywords: z.string().describe("Search keywords"),
              minPrice: z.number().optional().describe("Keep only listings >= this price"),
              maxPrice: z.number().optional().describe("Keep only listings <= this price"),
            })
          )
          .describe("Keyword/price-range combos to scan (deduped across queries)"),
        distanceKm: z.number().optional().describe("Search radius in km (default 1500 = all Spain)"),
        maxResultsPerQuery: z.number().int().min(1).max(200).optional().describe("Max results per query (default 200)"),
      },
    },
    async (args) => {
      try {
        const distanceKm = args.distanceKm ?? 1500;
        const perQuery = args.maxResultsPerQuery ?? 200;
        const all = new Map<string, ItemSummary>();
        const perQueryStats: Array<{ keywords: string; raw: number; source: string }> = [];
        const cachedSearch = memoize(
          async (query: Parameters<typeof hybrid.search>[0]) => hybrid.search(query),
          { ttlMs: 1500 }
        );

        const results = await Promise.all(
          args.queries.map(async (q) => {
            const min = q.minPrice;
            const max = q.maxPrice;
            const searchArgs = {
              keywords: q.keywords,
              minPrice: min !== undefined ? min - 15 : undefined,
              maxPrice: max !== undefined ? max + 15 : undefined,
              maxResults: perQuery,
              distanceKm,
            };
            const result = await cachedSearch(searchArgs);
            return { q, result, min, max };
          })
        );

        for (const { q, result, min, max } of results) {
          for (const item of result.data.items) {
            const price = typeof item.price === "number" ? (item.price as number) : Number(item.price ?? 0);
            if (min !== undefined && price < min) continue;
            if (max !== undefined && price > max) continue;
            const shipping = item.shipping;
            if (!(shipping?.itemIsShippable && shipping.userAllowsShipping)) continue;
            const id = String(item.id ?? "");
            if (!all.has(id)) all.set(id, item);
          }
          perQueryStats.push({ keywords: q.keywords, raw: result.data.items.length, source: result.source });
        }

        const candidates = [...all.values()].map((item) => {
          const title = String(item.title ?? "");
          const url = String(item.url ?? "");
          const slug = url.replace(/^https?:\/\/[^/]+\/item\//, "").split("?")[0];
          const flagged = BAD_WORDS_SCAN.test(`${title} ${slug}`) || (BOOK_SLUG_SCAN.test(slug) && /iphone|samsung|pixel|galaxy|oneplus|xiaomi|realme/i.test(title));
          return {
            id: String(item.id ?? ""),
            price: typeof item.price === "number" ? item.price : Number(item.price ?? 0),
            title,
            city: (item.city as string | null) ?? null,
            url,
            flagged,
          };
        });
        candidates.sort((a, b) => a.price - b.price);

        return textResult({
          queries: perQueryStats,
          total: candidates.length,
          flaggedCount: candidates.filter((c) => c.flagged).length,
          candidates,
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );
}

export function registerAuthTools(server: McpServer, session: SessionManager): void {
  server.registerTool(
    "refresh_session",
    {
      title: "Refresh the Wallapop auth session",
      annotations: A_REFRESH,
      description:
        "Refresh or re-login the current session so favorite and saved-search tools continue to work with fresh access tokens.",
      inputSchema: {},
    },
    async () => {
      try {
        await session.ensureFreshToken();
        const auth = session.getSession();
        return textResult({ refreshed: true, authenticated: session.isAuthenticated(), hasAccessToken: Boolean(auth.accessToken), cookieCount: Object.keys(auth.cookies).length });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_saved_searches",
    {
      title: "List saved searches",
      annotations: A_READ_REMOTE,
      description: "List the saved search alerts of the authenticated Wallapop account.",
      inputSchema: {},
    },
    async () => {
      try {
        const saved = await getSavedSearches(session);
        return textResult({ savedSearches: saved });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "create_saved_search",
    {
      title: "Save a search",
      annotations: A_CREATE,
      description: "Save a search as an alert on the authenticated account (keywords, category, price range, sort).",
      inputSchema: {
        keywords: z.string().describe("Search keywords"),
        categoryId: z.number().int().optional(),
        minPrice: z.number().optional(),
        maxPrice: z.number().optional(),
        orderBy: z.enum(ORDER_BY).optional(),
      },
    },
    async (args) => {
      try {
        const saved = await createSavedSearch(session, {
          keywords: args.keywords,
          categoryId: args.categoryId,
          minPrice: args.minPrice,
          maxPrice: args.maxPrice,
          orderBy: args.orderBy,
        });
        return textResult({ savedSearch: saved });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "delete_saved_search",
    {
      title: "Delete a saved search",
      annotations: A_DELETE,
      description: "Delete a saved search alert by id.",
      inputSchema: {
        searchId: z.string().describe("Saved search id"),
      },
    },
    async (args) => {
      try {
        await deleteSavedSearch(session, args.searchId);
        return textResult({ deleted: true, searchId: args.searchId });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "favorite_listing",
    {
      title: "Favorite a listing",
      annotations: A_TOGGLE,
      description:
        "Add a listing to the authenticated account favorites. Accepts numeric id, web slug, or full item URL. Tries the API first and falls back to browser automation (Persistent Chrome/Edge profile) when the API does not work.",
      inputSchema: {
        itemId: z.string().describe("Listing id (numeric string), web slug, or full item URL"),
      },
    },
    async (args) => {
      try {
        try {
          await favoriteListing(session, args.itemId);
          return textResult({ favorited: true, itemId: args.itemId, source: "api" });
        } catch (err) {
          if (!browserClient.isEnabled()) throw err;
          const url = await resolveItemUrl(args.itemId);
          const res = await browserClient.favorite(url, true);
          return textResult({
            favorited: res.state === "done" || res.state === "already",
            itemId: args.itemId,
            source: "browser",
            state: res.state,
          });
        }
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "unfavorite_listing",
    {
      title: "Unfavorite a listing",
      annotations: A_TOGGLE,
      description:
        "Remove a listing from the authenticated account favorites. Accepts numeric id, web slug, or full item URL. Tries the API first and falls back to browser automation when the API does not work.",
      inputSchema: {
        itemId: z.string().describe("Listing id (numeric string), web slug, or full item URL"),
      },
    },
    async (args) => {
      try {
        try {
          await unfavoriteListing(session, args.itemId);
          return textResult({ unfavorited: true, itemId: args.itemId, source: "api" });
        } catch (err) {
          if (!browserClient.isEnabled()) throw err;
          const res = await browserClient.removeFromFavoritesGrid(args.itemId);
          if (res.state === "done" || res.state === "already") {
            return textResult({
              unfavorited: true,
              itemId: args.itemId,
              source: "browser",
              state: res.state,
            });
          }
          const url = await resolveItemUrl(args.itemId);
          const heart = await browserClient.favorite(url, false);
          return textResult({
            unfavorited: heart.state === "done" || heart.state === "already",
            itemId: args.itemId,
            source: "browser",
            state: heart.state,
          });
        }
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_unread",
    {
      title: "Conversations waiting for you",
      annotations: A_READ_REMOTE,
      description:
        "List only the chats that need attention: unread messages and, with includeAwaitingReply, chats where the other person wrote last. Each comes with its last messages, so there is no need to open them one by one. Does not mark anything as read. Auth required.",
      inputSchema: {
        includeAwaitingReply: z.boolean().optional().describe("Also include read chats where the other person spoke last (default true)"),
        sinceHours: z.number().positive().optional().describe("Only chats with activity in the last N hours"),
        recent: z.number().int().min(1).max(10).optional().describe("How many recent messages to include per chat (default 3)"),
        pages: z.number().int().min(1).max(10).optional().describe("Inbox pages of 30 chats to read (default 2; up to 10 = 300 chats)"),
      },
    },
    async (args) => {
      try {
        const result = await getPendingConversations(session, {
          includeAwaitingReply: args.includeAwaitingReply ?? true,
          sinceHours: args.sinceHours,
          recent: args.recent,
          pages: args.pages,
        });
        return textResult(result);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "list_conversations",
    {
      title: "List chat conversations",
      annotations: A_READ_REMOTE,
      description:
        "List the chat conversations of the authenticated account: the other user, the item being discussed, unread count, and the last message of each conversation. Reads 30 chats per page; more: true means there are older chats. Auth required.",
      inputSchema: {
        pages: z.number().int().min(1).max(10).optional().describe("Inbox pages of 30 chats to read (default 1; up to 10 = 300 chats)"),
      },
    },
    async (args) => {
      try {
        const result = await getConversations(session, { pages: args.pages ?? 1 });
        return textResult({
          userHash: result.userHash,
          unread: result.unread,
          more: result.more,
          conversations: result.conversations.map((c) => ({
            hash: c.hash,
            withUser: c.withUser,
            item: c.item,
            unread: c.unread,
            lastMessage: c.messages.length > 0 ? c.messages[0] : null,
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_messages",
    {
      title: "Get messages of a conversation",
      annotations: A_READ_REMOTE,
      description:
        "Get the full message history of a single chat conversation (up to the last 30 messages bundled in the inbox). Auth required.",
      inputSchema: {
        conversationId: z.string().describe("Conversation hash (see list_conversations)"),
      },
    },
    async (args) => {
      try {
        const conv = await getConversationMessages(session, args.conversationId);
        if (!conv) {
          return textResult({ conversation: null, message: `Conversation not found: ${args.conversationId}` });
        }
        return textResult({
          conversation: {
            hash: conv.hash,
            withUser: conv.withUser,
            item: conv.item,
            unread: conv.unread,
            channel: conv.channel,
            topicId: conv.topicId,
          },
          messages: conv.messages,
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "send_message",
    {
      title: "Send a chat message",
      annotations: A_CREATE,
      description:
        "Send a text message in an existing chat conversation (see list_conversations for the conversation id). Publishes via the Wallapop chat channel. Auth required.",
      inputSchema: {
        conversationId: z.string().describe("Conversation hash (see list_conversations)"),
        text: z.string().describe("Message text to send"),
      },
    },
    async (args) => {
      try {
        await sendMessage(session, args.conversationId, args.text);
        return textResult({ sent: true, conversationId: args.conversationId, text: args.text });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "archive_conversations",
    {
      title: "Archive or unarchive chats",
      annotations: A_TOGGLE,
      description:
        "Archive chats (hide them from the inbox) or bring them back with archive=false. The other user is not notified, nothing is deleted, and a new message in an archived chat returns it to the inbox. Up to 50 conversation ids per call (see list_conversations). Auth required.",
      inputSchema: {
        conversationIds: z.array(z.string()).min(1).max(50).describe("Conversation hashes (see list_conversations)"),
        archive: z.boolean().optional().describe("true to archive (default), false to unarchive"),
      },
    },
    async (args) => {
      try {
        return textResult(await setConversationsArchived(session, args.conversationIds, args.archive ?? true));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "start_conversation",
    {
      title: "Message a seller about a listing",
      annotations: A_CREATE,
      description:
        "Open a chat with the seller of a listing and send the first message (works even if you have never talked to them). If a conversation for that item already exists, Wallapop reuses it. Returns the conversationId to use with get_messages and send_message. Auth required.",
      inputSchema: {
        itemId: z.string().describe("Listing web slug, full item URL or API hash"),
        text: z.string().min(1).describe("First message to send to the seller"),
      },
    },
    async (args) => {
      try {
        const itemHash = await resolveApiId(session, args.itemId);
        if (!itemHash) {
          throw new WallapopError(
            "Could not resolve the item API hash. Use the web slug or full item URL (e.g. https://es.wallapop.com/item/<slug>-<id>).",
            "NO_API_ID"
          );
        }
        const result = await startConversation(session, itemHash, args.text);
        return textResult({ ...result, text: args.text });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "make_offer",
    {
      title: "Make a purchase offer",
      annotations: A_CREATE,
      description:
        "Send a purchase offer (price in EUR) for an item. The seller receives the offer in the chat and can accept or reject it. Auth required.",
      inputSchema: {
        itemId: z.string().describe("Item id (web slug or hash, e.g. from scan_products results)"),
        amount: z.number().positive().describe("Offer price in EUR"),
      },
    },
    async (args) => {
      try {
        const itemHash = await resolveApiId(session, args.itemId);
        if (!itemHash) {
          throw new WallapopError(
            "Could not resolve the item API hash. Use the web slug or full item URL (e.g. https://es.wallapop.com/item/<slug>-<id>).",
            "NO_API_ID"
          );
        }
        const listing = await getListingById(itemHash);
        const evaluation = evaluateOfferTarget(args.amount, {
          shippable: listing.shipping?.userAllowsShipping,
          itemLat: listing.location?.latitude,
          itemLng: listing.location?.longitude,
          pickupLat: config.pickupLat,
          pickupLng: config.pickupLng,
          pickupRadiusKm: config.pickupRadiusKm,
          protectionPct: config.protectionPct,
          shippingFeeEur: config.shippingFeeEur,
        });
        if (!evaluation.ok) {
          return errorResult(new WallapopError(evaluation.reason ?? "Offer not allowed", "OFFER_UNREACHABLE"));
        }
        const result = await makeOffer(session, itemHash, args.amount);
        return textResult({
          sent: true,
          offerId: result.offerId,
          itemId: itemHash,
          amount: result.amount,
          currency: result.currency,
          shipping: listing.shipping,
          pickupDistanceKm: evaluation.pickupDistanceKm,
          estimatedTotal: evaluation.estimatedTotal,
          breakdown: evaluation.breakdown,
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---------- sales assistant ----------

  const RULE_FIELDS = {
    minPrice: z.number().positive().nullable().optional().describe("Lowest price you accept in EUR (null removes it)"),
    minPricePct: z.number().min(1).max(100).nullable().optional().describe("Lowest price as % of the listed price, used when minPrice is not set"),
    negotiable: z.boolean().nullable().optional().describe("Whether the price is negotiable"),
    shipping: z.boolean().nullable().optional().describe("Wallapop shipping allowed"),
    pickup: z.string().nullable().optional().describe("Where you hand it over in person, e.g. 'Pamplona, Iturrama'"),
    availability: z.string().nullable().optional().describe("When you can meet or ship"),
    facts: z.array(z.string()).nullable().optional().describe("Facts the assistant may use: condition, invoice, what is included, why you sell..."),
    tone: z.string().nullable().optional().describe("How replies should sound, e.g. 'cercano y breve, tuteando'"),
    notes: z.string().nullable().optional().describe("Any other instruction for the assistant"),
    title: z.string().nullable().optional().describe("Listing title, stored for readability"),
  };

  server.registerTool(
    "get_sales_inbox",
    {
      title: "Sales inbox: buyers writing about your listings",
      annotations: A_READ_REMOTE,
      description:
        "Chats where you are the seller, with what the buyer said, your sales rules for that listing (minimum price, shipping, pickup, facts, tone), warning signs (asks for WhatsApp, payment outside Wallapop, links, price below your minimum) and any pending draft. Use it to prepare replies with save_reply_draft. itemsWithoutRules lists listings with no minimum price: ask the owner before negotiating on them. Does not mark anything as read. Auth required.",
      inputSchema: {
        onlyPending: z.boolean().optional().describe("Only chats where the buyer wrote last or there are unread messages (default true)"),
        itemId: z.string().optional().describe("Only chats about this listing (API id)"),
        recent: z.number().int().min(1).max(15).optional().describe("Messages per chat (default 6)"),
        pages: z.number().int().min(1).max(10).optional().describe("Inbox pages of 30 chats to read (default 2; up to 10 = 300 chats)"),
      },
    },
    async (args) => {
      try {
        return textResult(await getSalesInbox(session, args));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_sales_rules",
    {
      title: "Read your sales rules",
      annotations: A_READ_LOCAL,
      description:
        "Read the rules the sales assistant follows, stored on this computer in ~/.wallapop-mcp/sales-rules.json: defaults for every listing plus per-listing overrides. With itemId, returns the rules that apply to that listing, including the computed minimum price (floor).",
      inputSchema: {
        itemId: z.string().optional().describe("Listing API id"),
        listedPrice: z.number().optional().describe("Listed price, to compute the floor from minPricePct"),
      },
    },
    async (args) => {
      try {
        const all = loadRules();
        if (args.itemId) return textResult(effectiveRules(all, args.itemId, args.listedPrice));
        return textResult(all);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "set_sales_rules",
    {
      title: "Set your sales rules",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description:
        "Save rules for the sales assistant, as the owner states them: never invent a minimum price. scope 'defaults' applies to every listing; an item API id (from get_sales_inbox) applies to that listing and overrides the defaults. Only the fields you pass change; null removes a field. Stored locally, nothing is sent to Wallapop.",
      inputSchema: {
        scope: z.string().describe("'defaults' or a listing API id"),
        ...RULE_FIELDS,
      },
    },
    async (args) => {
      try {
        const { scope, ...patch } = args;
        const all = setRules(scope, patch);
        return textResult(scope === "defaults" ? { defaults: all.defaults } : { item: scope, rules: all.items[scope] ?? null });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "save_reply_draft",
    {
      title: "Save a reply draft for a buyer",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      description:
        "Queue a reply to a buyer without sending it. Replaces any pending draft for the same chat. Returns warnings if the text offers a price under your minimum, shares contact details, mentions paying outside Wallapop or contains links. Show the draft to the owner and send it with send_reply_draft only after they approve it.",
      inputSchema: {
        conversationId: z.string().describe("Conversation id from get_sales_inbox"),
        text: z.string().min(1).describe("Reply text, in the buyer's language"),
        note: z.string().optional().describe("Short note for the owner: why this reply, or what you need them to decide"),
      },
    },
    async (args) => {
      try {
        return textResult(await saveDraft(session, args.conversationId, args.text, args.note));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "list_reply_drafts",
    {
      title: "List reply drafts",
      annotations: A_READ_LOCAL,
      description: "Reply drafts waiting for approval (default), or sent, discarded or all.",
      inputSchema: {
        status: z.enum(["pending", "sent", "discarded", "all"]).optional().describe("Default 'pending'"),
      },
    },
    async (args) => {
      try {
        return textResult(listDrafts(args.status ?? "pending"));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "send_reply_draft",
    {
      title: "Send an approved reply draft",
      annotations: A_CREATE,
      description:
        "Send a draft the owner has approved. Refuses if the buyer wrote again after the draft was written (write a new one), or if the text offers a price under the minimum unless allowBelowFloor is true because the owner said so. Pass text to send an edited version. Auth required.",
      inputSchema: {
        draftId: z.string().describe("Draft id from save_reply_draft or list_reply_drafts"),
        text: z.string().optional().describe("Edited text to send instead of the saved one"),
        allowBelowFloor: z.boolean().optional().describe("Owner explicitly accepts a price under their minimum"),
      },
    },
    async (args) => {
      try {
        const d = await sendDraft(session, args.draftId, { text: args.text, allowBelowFloor: args.allowBelowFloor });
        return textResult({ sent: true, draft: d });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "discard_reply_draft",
    {
      title: "Discard a reply draft",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: "Drop a pending draft without sending it.",
      inputSchema: { draftId: z.string().describe("Draft id") },
    },
    async (args) => {
      try {
        return textResult({ discarded: true, draft: discardDraft(args.draftId) });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---------- your listings ----------

  const conditionEnum = z.enum(CONDITIONS);
  const conditionHelp = Object.entries(CONDITION_LABELS).map(([k, v]) => `${k} = ${v}`).join(", ");

  server.registerTool(
    "list_my_listings",
    {
      title: "List your listings",
      annotations: A_READ_REMOTE,
      description: "Your listings on Wallapop with id, title, price, views, favorites and chats. Auth required.",
      inputSchema: { status: z.enum(["published", "sold"]).optional().describe("Default 'published'") },
    },
    async (args) => {
      try {
        return textResult(await listMyListings(session, args.status ?? "published"));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_my_listing",
    {
      title: "Read one of your listings",
      annotations: A_READ_REMOTE,
      description: "Current title, description, price, category, condition, shipping and counters of one of your listings, as the edit form sees it. Auth required.",
      inputSchema: { itemId: z.string().describe("Listing id from list_my_listings") },
    },
    async (args) => {
      try {
        return textResult(await getMyListing(session, args.itemId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "update_listing",
    {
      title: "Edit one of your listings",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      description:
        "Change the title, description, price, condition, brand, model, category or shipping of one of your listings. Only the fields you pass change; pictures are kept. Without confirm: true it only returns a preview of the changes: show it to the owner and call again with confirm: true once they approve. Auth required.",
      inputSchema: {
        itemId: z.string().describe("Listing id from list_my_listings"),
        title: z.string().max(50).optional().describe("New title (max 50 characters)"),
        description: z.string().max(640).optional().describe("New description (max 640 characters)"),
        price: z.number().min(0).optional().describe("New price in EUR"),
        condition: conditionEnum.optional().describe(conditionHelp),
        brand: z.string().optional(),
        model: z.string().optional(),
        categoryLeafId: z.union([z.string(), z.number()]).optional().describe("Category leaf id, see suggest_category"),
        shippingAllowed: z.boolean().optional().describe("Allow Wallapop shipping"),
        maxWeightKg: z.number().positive().optional().describe("Shipping weight band in kg"),
        confirm: z.boolean().optional().describe("true to apply the changes; otherwise only a preview"),
      },
    },
    async (args) => {
      try {
        const { itemId, confirm, ...fields } = args;
        return textResult(await updateListing(session, itemId, fields, { dryRun: confirm !== true }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "suggest_category",
    {
      title: "Suggest a category for a new listing",
      annotations: A_READ_REMOTE,
      description: "Ask Wallapop which categories fit a product title. Use the first id as categoryLeafId in create_listing unless the owner prefers another. Auth required.",
      inputSchema: { title: z.string().min(2).describe("Product title, e.g. 'Insta360 X5 cámara 360'") },
    },
    async (args) => {
      try {
        return textResult(await suggestCategories(session, args.title));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "create_listing",
    {
      title: "Publish a new listing",
      annotations: A_CREATE,
      description:
        "Create a listing from local image files. Without confirm: true it only validates the images and returns the exact listing that would be published: show it to the owner and call again with confirm: true once they approve. Location defaults to your pickup point or default search point. Auth required.",
      inputSchema: {
        title: z.string().min(1).max(50).describe("Title (max 50 characters)"),
        description: z.string().max(640).describe("Description (max 640 characters)"),
        price: z.number().min(0).describe("Price in EUR"),
        condition: conditionEnum.describe(conditionHelp),
        categoryLeafId: z.union([z.string(), z.number()]).describe("Category leaf id from suggest_category"),
        images: z.array(z.string()).min(1).max(10).describe("Absolute paths to jpg, png or webp files; the first is the cover"),
        brand: z.string().optional(),
        model: z.string().optional(),
        shippingAllowed: z.boolean().optional().describe("Allow Wallapop shipping (default true)"),
        maxWeightKg: z.number().positive().optional().describe("Shipping weight band in kg"),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
        confirm: z.boolean().optional().describe("true to publish; otherwise only a preview"),
      },
    },
    async (args) => {
      try {
        const { confirm, ...fields } = args;
        return textResult(await createListing(session, fields, { dryRun: confirm !== true }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---------- listing status and pictures ----------

  const actionNames = Object.keys(LISTING_ACTIONS) as [ListingAction, ...ListingAction[]];

  server.registerTool(
    "set_listing_status",
    {
      title: "Reserve, mark sold, hide or delete one of your listings",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      description:
        "Change the state of one of your listings: reserve / unreserve, mark_sold, deactivate (hide it), activate, reactivate (after it expired) or delete (permanent). Without confirm: true it only says what would happen: show that to the owner and call again with confirm: true once they approve. Auth required.",
      inputSchema: {
        itemId: z.string().describe("Listing id from list_my_listings"),
        action: z.enum(actionNames).describe("reserve, unreserve, mark_sold, deactivate, activate, reactivate or delete"),
        confirm: z.boolean().optional().describe("true to apply; otherwise only a preview"),
      },
    },
    async (args) => {
      try {
        return textResult(await setListingStatus(session, args.itemId, args.action, { dryRun: args.confirm !== true }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "add_listing_pictures",
    {
      title: "Add photos to one of your listings",
      annotations: A_CREATE,
      description:
        "Upload photos (local JPG/PNG/WebP files) to one of your listings, after the ones it already has. A listing can have up to 10. Without confirm: true it only checks the files. Auth required.",
      inputSchema: {
        itemId: z.string().describe("Listing id from list_my_listings"),
        images: z.array(z.string()).min(1).max(10).describe("Absolute paths of the image files"),
        confirm: z.boolean().optional().describe("true to upload; otherwise only a check"),
      },
    },
    async (args) => {
      try {
        return textResult(await addPictures(session, args.itemId, args.images, { dryRun: args.confirm !== true }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "delete_listing_picture",
    {
      title: "Delete a photo from one of your listings",
      annotations: A_DELETE,
      description:
        "Delete one photo from one of your listings. Picture ids come from get_my_listing (pictureIds). The last photo cannot be deleted. Without confirm: true it only checks. Auth required.",
      inputSchema: {
        itemId: z.string().describe("Listing id"),
        pictureId: z.string().describe("Picture id from get_my_listing"),
        confirm: z.boolean().optional().describe("true to delete; otherwise only a check"),
      },
    },
    async (args) => {
      try {
        return textResult(await deletePicture(session, args.itemId, args.pictureId, { dryRun: args.confirm !== true }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "reorder_listing_pictures",
    {
      title: "Change the order of the photos of a listing",
      annotations: A_TOGGLE,
      description:
        "Put the photos of one of your listings in a new order; the first one is the cover. Pass every current picture id (from get_my_listing) once, in the order you want. It checks afterwards that Wallapop applied it. Without confirm: true it only checks. Auth required.",
      inputSchema: {
        itemId: z.string().describe("Listing id"),
        order: z.array(z.string()).min(1).max(10).describe("All picture ids in the new order"),
        confirm: z.boolean().optional().describe("true to apply; otherwise only a check"),
      },
    },
    async (args) => {
      try {
        return textResult(await reorderPictures(session, args.itemId, args.order, { dryRun: args.confirm !== true }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "audit_listings",
    {
      title: "Review all your listings",
      annotations: A_READ_REMOTE,
      description:
        "Check every published listing of yours: price against similar listings on Wallapop (median and usual range), views per day, favourites, chats, number of photos, description length and days online. Returns flags (price_above_market, low_views, few_photos, short_description, stale...) and concrete tips, worst listings first. If a listing's comparison looks wrong, pass a better search in queries. Auth required.",
      inputSchema: {
        itemIds: z.array(z.string()).optional().describe("Only these listings (default all)"),
        queries: z.record(z.string(), z.string()).optional().describe("Search to compare with, per listing id, e.g. {\"abc123\": \"insta360 x5\"}"),
        compare: z.boolean().optional().describe("false to skip the market comparison (faster)"),
      },
    },
    async (args) => {
      try {
        return textResult(await auditListings(session, args));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---------- offers received ----------

  server.registerTool(
    "list_received_offers",
    {
      title: "Offers buyers made on your listings",
      annotations: A_READ_REMOTE,
      description:
        "Purchase requests (with shipping) that buyers sent on your listings, found through your sales chats: amount, status, buyer, listing and chat. Use accept_offer or reject_offer with the id. Auth required.",
      inputSchema: {
        itemId: z.string().optional().describe("Only offers on this listing"),
        pendingOnly: z.boolean().optional().describe("Only offers still waiting for an answer (default true)"),
        pages: z.number().int().min(1).max(10).optional().describe("Inbox pages of 30 chats to look through (default 2)"),
      },
    },
    async (args) => {
      try {
        const offers = await listReceivedOffers(session, { ...args, pendingOnly: args.pendingOnly ?? true });
        return textResult({ count: offers.length, offers: offers.map(({ raw: _raw, ...o }) => o) });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_offer",
    {
      title: "Details of an offer you received",
      annotations: A_READ_REMOTE,
      description: "Full details of one purchase request on your listings, including the raw data Wallapop returns. Auth required.",
      inputSchema: { requestId: z.string().describe("Offer id from list_received_offers") },
    },
    async (args) => {
      try {
        return textResult(await getOfferRequest(session, args.requestId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "reject_offer",
    {
      title: "Reject an offer",
      annotations: A_DELETE,
      description:
        "Reject a purchase request on one of your listings. Without confirm: true it only shows the offer: show it to the owner and call again with confirm: true once they approve. Auth required.",
      inputSchema: {
        requestId: z.string().describe("Offer id from list_received_offers"),
        confirm: z.boolean().optional().describe("true to reject; otherwise only a preview"),
      },
    },
    async (args) => {
      try {
        if (args.confirm !== true) {
          const { raw: _raw, ...offer } = await getOfferRequest(session, args.requestId);
          return textResult({ dryRun: true, wouldReject: offer });
        }
        return textResult(await rejectOffer(session, args.requestId));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "accept_offer",
    {
      title: "Accept an offer (sells the item)",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      description:
        "Accept a purchase request on one of your listings. This sells the item to that buyer with Wallapop shipping; you then have to send it. dropOffMode says how you hand the parcel over: CARRIER_OFFICE (take it to a post office or point), BUYER_ADDRESS (courier picks it up at your home and takes it to the buyer), FACE_TO_FACE or CLICK_AND_COLLECT. Without confirm: true it only shows the offer: confirm the amount and the drop-off with the owner first. Auth required.",
      inputSchema: {
        requestId: z.string().describe("Offer id from list_received_offers"),
        dropOffMode: z.enum(DROP_OFF_MODES).optional().describe("How you hand over the parcel (default CARRIER_OFFICE)"),
        carrier: z.string().optional().describe("Carrier code if Wallapop asks for one, e.g. CORREOS or SEUR"),
        confirm: z.boolean().optional().describe("true to accept; otherwise only a preview"),
      },
    },
    async (args) => {
      try {
        const mode = args.dropOffMode ?? "CARRIER_OFFICE";
        if (args.confirm !== true) {
          const { raw: _raw, ...offer } = await getOfferRequest(session, args.requestId);
          return textResult({ dryRun: true, wouldAccept: offer, dropOffMode: mode, carrier: args.carrier ?? null });
        }
        return textResult(await acceptOffer(session, args.requestId, mode, args.carrier));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---------- negotiations (buying) ----------

  server.registerTool(
    "track_negotiation",
    {
      title: "Track a negotiation for something you want to buy",
      annotations: A_REFRESH,
      description:
        "Create or update the record of a negotiation with a seller: listed price, your target and your maximum, and what each side offered. Offers above the maximum are refused. Saved only on this computer (~/.wallapop-mcp/negotiations.json); nothing is sent to Wallapop. Auth not required.",
      inputSchema: {
        itemId: z.string().describe("Listing id"),
        title: z.string().optional(),
        city: z.string().optional(),
        listedPrice: z.number().positive().optional(),
        target: z.number().positive().optional().describe("Price you hope to pay"),
        maxPrice: z.number().positive().optional().describe("Price you will not go above"),
        conversationId: z.string().optional().describe("Chat id, if there is one"),
        group: z.string().optional().describe("Label to group several negotiations, e.g. 'x100vi'"),
        status: z.enum(["open", "agreed", "bought", "lost", "paused"]).optional(),
        event: z
          .object({
            kind: z.enum(["offer", "counter", "seller_price", "note"]).describe("offer/counter = yours; seller_price = what the seller asks now"),
            amount: z.number().positive().optional(),
            text: z.string().optional(),
          })
          .optional()
          .describe("Something that just happened in the negotiation"),
      },
    },
    async (args) => {
      try {
        return textResult(trackNegotiation(args));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "list_negotiations",
    {
      title: "Your negotiations and what to do next",
      annotations: A_READ_REMOTE,
      description:
        "Your tracked negotiations joined with their chats: last offer, who wrote last and how long ago, and the next step (reply = the seller answered, remind = you wrote last a while ago, wait, closed). Sellers to answer come first. Auth required for the chat state.",
      inputSchema: {
        status: z.enum(["open", "agreed", "bought", "lost", "paused", "all"]).optional().describe("Default: all except lost"),
        group: z.string().optional(),
        remindAfterHours: z.number().positive().optional().describe("Hours of silence before suggesting a reminder (default 24)"),
      },
    },
    async (args) => {
      try {
        return textResult(await listNegotiations(session, args));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "delete_negotiation",
    {
      title: "Stop tracking a negotiation",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      description: "Remove a negotiation from the local tracker (by its id or listing id). Nothing changes on Wallapop. To keep it but mark it finished, use track_negotiation with status lost or bought.",
      inputSchema: { id: z.string().describe("Negotiation id or listing id") },
    },
    async (args) => {
      try {
        return textResult(removeNegotiation(args.id));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---------- price alerts ----------

  server.registerTool(
    "create_price_alert",
    {
      title: "Create a price alert",
      annotations: A_REFRESH,
      description:
        "Remember a product and a maximum price. check_price_alerts then reports listings that appear under that price, and listings that drop below what they cost the last time they were reported. Saved only on this computer. Auth not required.",
      inputSchema: {
        query: z.string().min(2).describe("What to look for, e.g. 'fujifilm x100vi'. Titles must contain its model words."),
        maxPrice: z.number().positive(),
        minPrice: z.number().min(0).optional().describe("Ignore listings under this price (useful against accessories and scams)"),
        exclude: z.array(z.string()).optional().describe("Skip titles containing any of these words, e.g. ['funda', 'roto']"),
        conditions: z.array(z.enum(["new", "like_new", "used"])).optional(),
        minSellerReviews: z.number().int().min(0).optional().describe("Only sellers with at least this many reviews"),
        shippingOnly: z.boolean().optional().describe("Only listings with Wallapop shipping"),
        distanceKm: z.number().positive().optional().describe("Search radius from your default location (default all Spain)"),
      },
    },
    async (args) => {
      try {
        return textResult(createAlert(args));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "list_price_alerts",
    {
      title: "List your price alerts",
      annotations: A_READ_LOCAL,
      description: "Your saved price alerts, with when they were last checked and how many listings each has already reported. Auth not required.",
      inputSchema: {},
    },
    async () => {
      try {
        return textResult(loadAlerts().map(({ seen, ...a }) => ({ ...a, reported: Object.keys(seen).length })));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "delete_price_alert",
    {
      title: "Delete a price alert",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      description: "Delete one of your price alerts. Auth not required.",
      inputSchema: { id: z.string().describe("Alert id from list_price_alerts") },
    },
    async (args) => {
      try {
        return textResult(deleteAlert(args.id));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "check_price_alerts",
    {
      title: "Check your price alerts now",
      annotations: A_READ_REMOTE,
      description:
        "Search Wallapop for each alert and return only what is new: listings under the price that were not reported before, and reported ones that got cheaper (previousPrice). Good to run from a scheduled task. Auth not required.",
      inputSchema: {
        alertId: z.string().optional().describe("Only this alert"),
        dryRun: z.boolean().optional().describe("true to look without marking results as reported"),
      },
    },
    async (args) => {
      try {
        return textResult(await checkAlerts(args));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---------- real time ----------

  server.registerTool(
    "wait_for_messages",
    {
      title: "Wait for new messages",
      annotations: A_READ_REMOTE,
      description:
        "Wait until someone writes to you on Wallapop, using the same live channel as the app, and return the new messages as soon as they arrive (or an empty list after the timeout). Survives short network cuts. Use it in a loop to watch chats without polling. Auth required.",
      inputSchema: {
        timeoutSeconds: z.number().int().min(5).max(280).optional().describe("How long to wait at most (default 120, max 280)"),
      },
    },
    async (args) => {
      try {
        return textResult(await waitForMessages(session, args));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "repost_listing",
    {
      title: "Repost a listing as new",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      description:
        "Publish an identical copy of one of your listings (same photos, title, description, price, category, condition, shipping and location) and delete the old one, so it appears as new in searches. Good for old or expired listings. The new one starts with 0 views and favourites, and existing chats stay on the old one. If a photo fails to upload, the old listing is kept. Without confirm: true it only shows what would be copied. Auth required.",
      inputSchema: {
        itemId: z.string().describe("Listing id from list_my_listings"),
        keepOld: z.boolean().optional().describe("true to keep the old listing (default: delete it after the copy is published)"),
        confirm: z.boolean().optional().describe("true to publish the copy; otherwise only a preview"),
      },
    },
    async (args) => {
      try {
        return textResult(await repostListing(session, args.itemId, { dryRun: args.confirm !== true, keepOld: args.keepOld }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );
}

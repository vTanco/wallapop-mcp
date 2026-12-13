import test from "node:test";
import assert from "node:assert/strict";

import { buildArchiveRequest } from "../client/chat.js";

test("buildArchiveRequest: archive uses the web chat endpoint and dedupes ids", () => {
  const r = buildArchiveRequest(["abc", " abc ", "def", ""], true);
  assert.equal(r.method, "PUT");
  assert.equal(r.path, "/api/v3/instant-messaging/conversations/archive");
  assert.deepEqual(r.body, { conversation_ids: ["abc", "def"] });
});

test("buildArchiveRequest: unarchive endpoint", () => {
  assert.equal(buildArchiveRequest(["abc"], false).path, "/api/v3/instant-messaging/conversations/unarchive");
});

test("buildArchiveRequest: rejects empty and oversized batches", () => {
  assert.throws(() => buildArchiveRequest([" "], true), /at least one/);
  assert.throws(() => buildArchiveRequest(Array.from({ length: 51 }, (_, i) => "c" + i), true), /at most 50/);
});

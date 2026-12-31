import test from "node:test";
import assert from "node:assert/strict";
import { messageInput, pulseInput, roomPulse } from "./rooms.js";
const visitor = "7db20cff-e98a-4d42-9843-9c54594477db";
test("room messages reject links, blank text and bad progress", () => {
  const ok = messageInput({ handle: "ada", text: " Hello ", percent: 40, requestId: visitor });
  assert.deepEqual(ok, { handle: "ada", text: "Hello", percent: 40, id: visitor });
  for (const text of ["see https://x.example", "www.example", "go to spam.com now"])
    assert.throws(() => messageInput({ handle: "ada", text }), { status: 400 });
  assert.throws(() => messageInput({ handle: "ada", text: " " }), { status: 400 });
  assert.throws(() => messageInput({ handle: "ada", text: "a".repeat(501) }), { status: 400 });
  assert.equal(messageInput({ handle: "ada", text: "Chapter 3... wow", percent: 900 }).percent, null);
});
test("looking at a room without reading never marks a reader present", async () => {
  assert.throws(() => pulseInput({ after: -1 }), { status: 400 });
  assert.throws(() => pulseInput({ visitor: "someone" }), { status: 400 });
  const texts = [];
  const sql = {
    query: (text) => texts.push(text),
    transaction: async () => [[], [], [{ count: 0 }], [], [{ seqs: [] }]],
  };
  await roomPulse(sql, "pg-345", {});
  assert.ok(!texts.some((text) => /INSERT|UPDATE/.test(text)));
  await roomPulse(sql, "pg-345", { visitor });
  assert.ok(texts.some((text) => /INSERT INTO shelfchat_room_presence/.test(text)));
});

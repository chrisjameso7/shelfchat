import test from "node:test";
import assert from "node:assert/strict";
import { deletablePost, deleteOwnPost, ownerHash } from "./ownership.js";
const id = "7db20cff-e98a-4d42-9843-9c54594477db";
const key = "a".repeat(64);
test("post ownership is per post and never accepts malformed keys", () => {
  assert.match(ownerHash(key, id), /^[a-f0-9]{64}$/);
  assert.notEqual(ownerHash(key, id), ownerHash(key, id.replace("7", "8")));
  for (const bad of [undefined, "", "short", ["x"], key.toUpperCase()])
    assert.equal(ownerHash(bad, id), null);
  assert.equal(deletablePost("books/" + id), null);
  assert.equal(deletablePost("notes/not-an-id"), null);
});
test("only the writing browser can delete a post", async () => {
  const stored = ownerHash(key, id);
  const sql = { query: async (_text, [postId, hash]) => (postId === id && hash === stored ? [{ id }] : []) };
  const post = deletablePost("notes/" + id);
  assert.deepEqual(await deleteOwnPost(sql, post, key), { deleted: true });
  await assert.rejects(deleteOwnPost(sql, post, "b".repeat(64)), { status: 404 });
  await assert.rejects(deleteOwnPost(sql, post, undefined), { status: 404 });
});

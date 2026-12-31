import test from "node:test";
import assert from "node:assert/strict";
import { FEATURED_IDS, SHELVES, fillShelves } from "../shared/featured.js";
import { catalogQuery } from "./catalog.js";
test("shelves keep editorial order and drop missing books", () => {
  const [first, second] = SHELVES[0].ids;
  const shelves = fillShelves([{ id: second }, { id: first }]);
  assert.equal(shelves.length, 1);
  assert.deepEqual(shelves[0].books.map((b) => b.id), [first, second]);
  assert.equal(new Set(FEATURED_IDS).size, SHELVES.flatMap((s) => s.ids).length);
});
test("shelf sort pages by stable ID", () => {
  const query = catalogQuery(new URLSearchParams({ sort: "shelf", category: "Fiction" }));
  assert.match(query.text, /ORDER BY id DESC,id DESC/);
  const cursor = Buffer.from(
    JSON.stringify({ signature: query.signature, id: "pg-84", value: "pg-84" }),
  ).toString("base64url");
  const next = catalogQuery(
    new URLSearchParams({ sort: "shelf", category: "Fiction", cursor }),
  );
  assert.match(next.text, /\(id,id\) </);
});

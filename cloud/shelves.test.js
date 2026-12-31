import test from "node:test";
import assert from "node:assert/strict";
import { FEATURED_IDS, SHELVES, fillShelves } from "../shared/featured.js";
import { catalogQuery } from "./catalog.js";
import { fictionBooks } from "./fiction.js";
import { fictionRecord, rankFiction } from "../scripts/build-fiction.mjs";
test("shelves keep editorial order and drop missing books", () => {
  const [first, second] = SHELVES[0].ids;
  const shelves = fillShelves([{ id: second }, { id: first }]);
  assert.equal(shelves.length, 1);
  assert.deepEqual(shelves[0].books.map((b) => b.id), [first, second]);
  assert.equal(new Set(FEATURED_IDS).size, FEATURED_IDS.length);
  const library = new Set(fictionBooks().map((book) => book.id));
  assert.deepEqual(FEATURED_IDS.filter((id) => !library.has(id)), []);
});
test("shelf sort pages by popularity", () => {
  const query = catalogQuery(new URLSearchParams({ sort: "shelf", category: "Fiction" }));
  assert.match(query.text, /ORDER BY popularity DESC,id DESC/);
  const cursor = Buffer.from(
    JSON.stringify({ signature: query.signature, id: "pg-84", value: 9996 }),
  ).toString("base64url");
  const next = catalogQuery(
    new URLSearchParams({ sort: "shelf", category: "Fiction", cursor }),
  );
  assert.match(next.text, /\(popularity,id\) </);
});
test("the fiction list rejects nonfiction, recent authors and split volumes", () => {
  const row = {
    id: "99999", type: "Text", language: "en", title: "A Quiet Novel",
    authors: "Writer, Ann, 1850-1920", subjects: "Love stories; England -- Fiction", bookshelves: "",
  };
  assert.deepEqual(fictionRecord(row), {
    id: 99999, title: "A Quiet Novel", author: "Writer, Ann", tags: ["romance"],
  });
  assert.equal(fictionRecord({ ...row, subjects: "England -- History" }), null);
  assert.equal(fictionRecord({ ...row, authors: "Writer, Ann, 1900-1990" }), null);
  assert.equal(fictionRecord({ ...row, authors: "Writer, Ann" }), null);
  assert.equal(fictionRecord({ ...row, title: "A Quiet Novel, Volume 2" }), null);
  const book = fictionRecord(row);
  assert.equal(rankFiction([book, { ...book, id: 100000 }]).length, 1);
});

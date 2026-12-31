import { readFileSync } from "node:fs";
import { ALIASES } from "../shared/aliases.js";
// The library is for fiction. These are the only general nonfiction titles kept on show.
export const KEPT_NONFICTION = ["walden"];
const HIDDEN = "scope-hidden";
export function fictionBooks() {
  const rows = JSON.parse(readFileSync(new URL("./fiction.json", import.meta.url), "utf8"));
  return rows.map(([number, title, author, tags, popularity]) => ({
    id: ALIASES[number] || "pg-" + number,
    title,
    author,
    tags,
    popularity,
    editions: {
      EPUB: {
        url: `https://www.gutenberg.org/ebooks/${number}.epub3.images`,
        size: 0,
        fallbackUrls: [`https://www.gutenberg.org/ebooks/${number}.epub.noimages`],
      },
    },
    sourceUrl: `https://www.gutenberg.org/ebooks/${number}`,
    licenseUrl: "https://www.gutenberg.org/policy/license.html",
    rightsStatement: "From Project Gutenberg's catalogue. See the source page for its copyright status.",
    coverUrl: `https://www.gutenberg.org/cache/epub/${number}/pg${number}.cover.medium.jpg`,
  }));
}
// Runs on every deployment and only writes rows that differ, so repeats are cheap.
export async function syncFiction(sql, books = fictionBooks()) {
  const [usage] = await sql.query("SELECT pg_database_size(current_database())::float8 AS bytes", []);
  if (Number(usage.bytes) > 750_000_000)
    throw Error("Database is close to its storage limit. Review capacity before adding books.");
  let written = 0;
  for (let start = 0; start < books.length; start += 1000) {
    const rows = await sql.query(
      `INSERT INTO shelfchat_books(id,title,author,category,format,url,editions,source_url,license_url,cover_url,rights,rights_statement,availability,tags,popularity)
 SELECT b->>'id',b->>'title',b->>'author','Fiction','EPUB',b->'editions'->'EPUB'->>'url',b->'editions',b->>'sourceUrl',b->>'licenseUrl',b->>'coverUrl','public-domain',b->>'rightsStatement','downloadable',ARRAY(SELECT jsonb_array_elements_text(b->'tags')),(b->>'popularity')::integer
 FROM jsonb_array_elements($1::jsonb) b
 ON CONFLICT(id) DO UPDATE SET category='Fiction',tags=excluded.tags,popularity=excluded.popularity,
  is_hidden=shelfchat_books.is_hidden AND NOT ('${HIDDEN}'=ANY(shelfchat_books.tags))
 WHERE (shelfchat_books.category,shelfchat_books.tags,shelfchat_books.popularity) IS DISTINCT FROM ('Fiction',excluded.tags,excluded.popularity)
 RETURNING id`,
      [JSON.stringify(books.slice(start, start + 1000))],
    );
    written += rows.length;
  }
  // Hidden, not deleted: removing the tag and flag brings a title back with its notes.
  const hidden = await sql.query(
    `UPDATE shelfchat_books SET is_hidden=true,tags=array_append(tags,'${HIDDEN}') WHERE category='Nonfiction' AND NOT is_hidden AND id<>ALL($1::text[]) RETURNING id`,
    [KEPT_NONFICTION],
  );
  return { listed: books.length, written, hiddenNonfiction: hidden.length };
}

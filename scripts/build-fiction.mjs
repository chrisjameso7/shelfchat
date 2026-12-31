// Rebuilds cloud/fiction.json from Project Gutenberg's public catalogue file.
// Download https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv, then:
//   node scripts/build-fiction.mjs path/to/pg_catalog.csv
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parse } from "csv-parse";
import { POPULAR_AUTHORS, POPULAR_BOOKS } from "../shared/popular.js";
// Works are free almost everywhere 70 years after every contributor has died.
const LAST_DEATH_YEAR = 1956;
const GENRES = [
  ["romance", /\blove stories|romance fiction|courtship -- fiction|category: romance/i],
  ["mystery", /detective|mystery|crime -- fiction|murder|category: crime/i],
  ["scifi-fantasy", /science fiction|time travel|fantasy|fairy tales|imaginary places|magic -- fiction|interplanetary/i],
  ["horror", /horror|ghost stories|gothic|vampires|supernatural/i],
  ["adventure", /adventure stories|adventure and adventurers|sea stories|pirates|western stories|treasure/i],
  ["historical", /historical fiction|-- history --[^;]*-- fiction|category: historical novels/i],
  ["humour", /humorous|satire|humor|humour/i],
  ["young-readers", /juvenile fiction|children's stories|category: children/i],
  ["short-stories", /short stories/i],
];
const FICTION = /\bfiction\b|\bstories\b|\btales\b|\bnovels\b|bildungsromans|category: (novels|short stories)/i;
const NOT_FICTION = /history and criticism|-- criticism|bibliography|dictionaries|nonfiction|periodicals|biography(?! -- fiction)|study and teaching/i;
const PARTIAL = /\b(vol(ume|\.)?|part|book|chapters?|no\.|number)\s*\.?\s*(\d+|[ivxlc]+)\b|\bindex\b|\bv\. ?\d/i;
const fold = (value) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function fictionRecord(row) {
  const id = Number(row.id ?? row["Text#"]);
  const field = (name) => String(row[name] ?? row[name[0].toUpperCase() + name.slice(1)] ?? "");
  if (field("type") !== "Text" || field("language") !== "en" || !Number.isInteger(id)) return null;
  const popular = POPULAR_BOOKS.includes(id);
  const about = field("subjects") + "; " + field("bookshelves");
  if (!popular && (!FICTION.test(about) || NOT_FICTION.test(field("subjects")))) return null;
  const title = field("title").split(/[\r\n]/)[0].replace(/\s+/g, " ").replace(/(?<!\b(?:in|of|to|and|from|until|about)) 1[89]\d\d$/i, "").trim();
  if (!title || title.length > 150 || (!popular && PARTIAL.test(title))) return null;
  const people = field("authors").split(/;\s*/).filter(Boolean);
  const deaths = people.map((person) => Number(person.match(/-\s*(\d{4})\??(?:\s|$|\[)/)?.[1]));
  if (!popular && (!people.length || deaths.some((year) => !year || year > LAST_DEATH_YEAR))) return null;
  const author = (people.find((person) => !person.includes("[")) || people[0] || "Anonymous")
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/,\s*-\d{4}$/, "")
    .replace(/,\s*(?:active |approximately )?\d{3,4}\??(?:\s*BCE)?\s*-.*$/i, "")
    .trim().slice(0, 100);
  return { id, title, author, tags: GENRES.filter(([, rule]) => rule.test(about)).map(([tag]) => tag) };
}
export function rankFiction(records) {
  const position = new Map(POPULAR_BOOKS.map((id, index) => [id, index]));
  const seen = new Set(), perAuthor = new Map(), result = [];
  // Popular editions first, then the oldest (usually best known) edition of each title.
  records.sort((a, b) => (position.get(a.id) ?? 1e6 + a.id) - (position.get(b.id) ?? 1e6 + b.id));
  for (const book of records) {
    const work = fold(book.title.split(/[;:]|, or,? /i)[0]) + "|" + fold(book.author.split(",")[0]);
    if (seen.has(work)) continue;
    seen.add(work);
    let popularity = 0;
    if (position.has(book.id)) popularity = 10000 - position.get(book.id);
    else {
      const author = POPULAR_AUTHORS.findIndex((name) => book.author.startsWith(name));
      if (author >= 0) {
        // Take one title per author in turn, so no writer fills a whole page.
        const turn = perAuthor.get(author) || 0;
        perAuthor.set(author, turn + 1);
        popularity = Math.max(1, 9000 - turn * 100 - author);
      }
    }
    result.push([book.id, book.title, book.author, book.tags, popularity]);
  }
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const records = [];
  for await (const row of createReadStream(process.argv[2]).pipe(parse({ columns: true, bom: true, relax_quotes: true }))) {
    const record = fictionRecord(row);
    if (record) records.push(record);
  }
  const books = rankFiction(records);
  await writeFile(new URL("../cloud/fiction.json", import.meta.url), "[\n" + books.map((b) => JSON.stringify(b)).join(",\n") + "\n]\n");
  console.log(`${records.length} eligible, ${books.length} after removing duplicate editions`);
}

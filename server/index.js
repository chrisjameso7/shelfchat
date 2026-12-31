import {
  reportInput,
  reporterHash,
  submissionInput,
  submissionIdentity,
  ownerMatches,
} from "../cloud/trust.js";
import { authorizeImport } from "../cloud/admin-import.js";
import { createHash, randomBytes } from "node:crypto";
import { messageInput, PRESENT_SECONDS, pulseInput, ROOM_SIZE } from "../cloud/rooms.js";
import { deletablePost, ownerHash } from "../cloud/ownership.js";
import { marginInput, marginCursor } from "../cloud/margins.js";
import { getVibe } from "../shared/vibes.js";
import { fictionBooks, KEPT_NONFICTION } from "../cloud/fiction.js";
import { FEATURED_IDS, fillShelves } from "../shared/featured.js";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clean, safeUrl, noteId, noteInput } from "./validation.js";
import { lookupIdentity, resolveOpenTitle } from "../cloud/jit-search.js";
import { canStreamSource, streamEpub } from "../cloud/epub-stream.js";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, "data"));
mkdirSync(path.join(dataDir, "files"), { recursive: true });
const db = new DatabaseSync(path.join(dataDir, "shelfchat.sqlite"));
db.exec(
  `PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY,title TEXT NOT NULL,author TEXT NOT NULL,category TEXT NOT NULL,format TEXT NOT NULL,size INTEGER NOT NULL DEFAULT 0,downloads INTEGER NOT NULL DEFAULT 0,description TEXT NOT NULL,createdAt TEXT NOT NULL,url TEXT,file TEXT); CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,bookId TEXT NOT NULL REFERENCES books(id),handle TEXT NOT NULL,tag TEXT NOT NULL,text TEXT NOT NULL,createdAt TEXT NOT NULL); CREATE INDEX IF NOT EXISTS notes_book ON notes(bookId,createdAt); CREATE TABLE IF NOT EXISTS activity(id TEXT PRIMARY KEY,message TEXT NOT NULL,createdAt TEXT NOT NULL);`,
);
const insert = db.prepare(
  "INSERT INTO books(id,title,author,category,format,size,description,createdAt,url,file) VALUES(?,?,?,?,?,?,?,?,?,?)",
);
const columns = db
  .prepare("PRAGMA table_info(books)")
  .all()
  .map((c) => c.name);
for (const [column, type] of Object.entries({
  is_hidden: "INTEGER NOT NULL DEFAULT 0",
  rights: "TEXT",
  rights_statement: "TEXT",
  tags: "TEXT NOT NULL DEFAULT '[]'",
  availability: "TEXT NOT NULL DEFAULT 'downloadable'",
  editions: "TEXT NOT NULL DEFAULT '{}'",
  source_url: "TEXT",
  cover_url: "TEXT",
  license_url: "TEXT",
  published_year: "INTEGER",
  popularity: "INTEGER NOT NULL DEFAULT 0",
}))
  if (!columns.includes(column))
    db.exec(`ALTER TABLE books ADD COLUMN ${column} ${type}`);
const archiveFile = path.join(root, "cloud", "archive-books.json");
if (
  process.env.SHELFCHAT_SKIP_ARCHIVE_IMPORT !== "1" &&
  existsSync(archiveFile)
) {
  const manifest = JSON.parse(readFileSync(archiveFile, "utf8"));
  const imported = db.prepare(
    "INSERT OR IGNORE INTO books(id,title,author,category,format,size,description,createdAt,url,file,editions,source_url,license_url,published_year) VALUES(?,?,?,?,?,?,?,?,?,NULL,?,?,?,?)",
  );
  for (const [index, b] of manifest.books.entries())
    imported.run(
      b.id,
      b.title,
      b.author,
      b.category,
      b.format,
      b.size,
      b.description,
      new Date(
        new Date(manifest.retrievedAt).getTime() - index * 1000,
      ).toISOString(),
      b.editions.EPUB.url,
      JSON.stringify(b.editions),
      b.sourceUrl,
      b.licenseUrl,
      b.publishedYear,
    );
}
if (process.env.SHELFCHAT_SKIP_ARCHIVE_IMPORT !== "1") {
  const add = db.prepare(
    "INSERT INTO books(id,title,author,category,format,description,createdAt,url,editions,source_url,license_url,cover_url,rights,rights_statement,tags,popularity) VALUES(?,?,?,'Fiction','EPUB','',?,?,?,?,?,?,'public-domain',?,?,?) ON CONFLICT(id) DO UPDATE SET category='Fiction',tags=excluded.tags,popularity=excluded.popularity",
  );
  db.exec("BEGIN");
  for (const b of fictionBooks())
    add.run(b.id, b.title, b.author, new Date().toISOString(), b.editions.EPUB.url, JSON.stringify(b.editions), b.sourceUrl, b.licenseUrl, b.coverUrl, b.rightsStatement, JSON.stringify(b.tags), b.popularity);
  db.prepare(
    `UPDATE books SET is_hidden=1 WHERE category='Nonfiction' AND id NOT IN (${KEPT_NONFICTION.map(() => "?").join(",")})`,
  ).run(...KEPT_NONFICTION);
  db.exec("COMMIT");
}
const retired = JSON.parse(
  readFileSync(path.join(root, "cloud", "editorial-tags.json"), "utf8"),
);
for (const b of retired)
  db.prepare(
    "DELETE FROM books WHERE id=? AND availability='discovery' AND source_url=?",
  ).run(
    b.id,
    "https://openlibrary.org/search?q=" +
      encodeURIComponent(b.title + " " + b.author),
  );
const demo = db
  .prepare("SELECT id FROM books WHERE id=? AND title=? AND author=?")
  .get(
    "88fcbbbe-971b-43c7-9c88-fb977235d210",
    "A Note from the Reading Room",
    "ShelfChat",
  );
if (demo) {
  db.prepare("DELETE FROM notes WHERE bookId=?").run(demo.id);
  db.prepare("DELETE FROM books WHERE id=?").run(demo.id);
}
const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY)
  app.set("trust proxy", Number(process.env.TRUST_PROXY));
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "script-src": ["'self'"],
        "connect-src": ["'self'", "https:", "blob:"],
        "frame-src": ["'self'", "https:", "blob:"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "upgrade-insecure-requests":
          process.env.NODE_ENV === "production" ? [] : null,
      },
    },
  }),
);
app.use(express.json({ limit: "12kb" }));
const writes = rateLimit({
  windowMs: 60000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "A little too fast. Please try again in a minute." },
});
const uploads = multer({
  dest: path.join(dataDir, "files"),
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 10 },
  fileFilter: (_req, file, cb) => {
    if (!/\.(pdf|epub)$/i.test(file.originalname))
      return cb(new Error("Only PDF and EPUB files are accepted."));
    cb(null, true);
  },
});
const clients = new Set();
const snapshot = () => ({
  books: db
    .prepare(
      "SELECT id,title,author,category,format,size,downloads,description,createdAt,editions,source_url AS sourceUrl,license_url AS licenseUrl,published_year AS publishedYear FROM books WHERE is_hidden=0 ORDER BY createdAt DESC",
    )
    .all()
    .map((b) => ({
      ...b,
      editions: Object.fromEntries(
        Object.entries(JSON.parse(b.editions)).map(([kind, value]) => [
          kind,
          { size: value.size },
        ]),
      ),
    })),
  notes: db
    .prepare(
      "SELECT n.id,n.bookId,n.handle,n.tag,n.text,n.createdAt FROM notes n JOIN books b ON n.bookId=b.id WHERE b.is_hidden=0 ORDER BY n.createdAt DESC LIMIT 2000",
    )
    .all(),
  activity: db
    .prepare("SELECT * FROM activity ORDER BY createdAt DESC LIMIT 12")
    .all(),
  online: clients.size,
});
function broadcast() {
  const message = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const res of clients) res.write(message);
}
function activity(message) {
  db.prepare("INSERT INTO activity VALUES(?,?,?)").run(
    randomUUID(),
    message,
    new Date().toISOString(),
  );
  db.exec(
    "DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY createdAt DESC LIMIT 100)",
  );
  broadcast();
}
app.get("/api/config", (_req, res) =>
  res.json({ transport: "sse", uploads: "review-links" }),
);
function publicBook(b) {
  if (!b || b.is_hidden) return null;
  const {
    url,
    file,
    source_url,
    license_url,
    published_year,
    rights_statement,
    ...safe
  } = b;
  return {
    ...safe,
    rightsStatement: b.rights === "permission" ? null : rights_statement,
    sourceUrl: source_url,
    coverUrl: b.cover_url,
    licenseUrl: license_url,
    publishedYear: published_year,
    tags: JSON.parse(b.tags),
    editions: Object.fromEntries(
      Object.entries(JSON.parse(b.editions)).map(([k, v]) => [
        k,
        { size: v.size },
      ]),
    ),
  };
}
const localJobs = new Map();
const lookupAbort = new AbortController();
let lookingUp = false;
function localLookup(query) {
  const { q, key } = lookupIdentity(query);
  if (q.length < 4) return null;
  const cached = localJobs.get(key);
  if (cached?.expires > Date.now())
    return { status: cached.status, retryAfterMs: 1500 };
  if (lookingUp) return { status: "pending", retryAfterMs: 1500 };
  if (localJobs.size >= 250) localJobs.delete(localJobs.keys().next().value);
  const job = { status: "pending", expires: Date.now() + 45000 };
  localJobs.set(key, job);
  lookingUp = true;
  const signal = AbortSignal.any([
    lookupAbort.signal,
    AbortSignal.timeout(20000),
  ]);
  void resolveOpenTitle(q, { signal })
    .then(({ books, incomplete }) => {
      if (signal.aborted) return;
      const add = db.prepare(
        `INSERT INTO books(id,title,author,category,format,size,description,createdAt,url,editions,source_url,license_url,published_year,cover_url,availability,tags) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,author=excluded.author,description=excluded.description,url=excluded.url,editions=excluded.editions,source_url=excluded.source_url,license_url=excluded.license_url,cover_url=excluded.cover_url,availability=excluded.availability`,
      );
      db.exec("BEGIN");
      try {
        for (const b of books)
          add.run(
            b.id,
            b.title,
            b.author,
            b.category,
            b.format,
            b.size,
            b.description,
            new Date().toISOString(),
            b.url,
            JSON.stringify(b.editions),
            b.sourceUrl,
            b.licenseUrl,
            b.publishedYear,
            b.coverUrl || null,
            b.availability,
            JSON.stringify(b.tags),
          );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      job.status = books.length ? "done" : incomplete ? "error" : "miss";
      job.expires = Date.now() + (job.status === "error" ? 120000 : 21600000);
    })
    .catch(() => {
      job.status = "error";
      job.expires = Date.now() + 120000;
    })
    .finally(() => {
      lookingUp = false;
    });
  return { status: "pending", retryAfterMs: 1500 };
}
app.get("/api/featured", (req, res) => {
  const books = FEATURED_IDS.map((id) => publicBook(db.prepare("SELECT * FROM books WHERE id=? AND is_hidden=0 AND availability='downloadable'").get(id))).filter(Boolean);
  res.json({ shelves: fillShelves(books) });
});
app.get("/api/catalog", (req, res, next) => {
  try {
    const limit = Math.min(48, Math.max(1, Number(req.query.limit) || 24));
    const sorts = {
      newest: ["createdAt", "DESC"],
      title: ["lower(title)", "ASC"],
      popular: ["downloads", "DESC"],
      shelf: ["popularity", "DESC"],
    };
    let [column, direction] = sorts[req.query.sort] || sorts.newest;
    const rankValues = [];
    const rankTerm = String(req.query.q || "").slice(0, 160);
    if (rankTerm && (req.query.sort === "relevance" || !req.query.sort)) {
      column =
        "(CASE WHEN lower(title)=lower(?) THEN 10 WHEN instr(lower(title),lower(?))=1 THEN 1 ELSE 0 END)";
      direction = "DESC";
      rankValues.push(rankTerm, rankTerm);
    }
    const clauses = ["is_hidden=0"],
      params = [];
    if (req.query.q) {
      clauses.push("(title LIKE ? OR author LIKE ? OR description LIKE ?)");
      params.push(
        ...Array(3).fill("%" + String(req.query.q).slice(0, 160) + "%"),
      );
    }
    if (req.query.category) {
      clauses.push("category=?");
      params.push(req.query.category);
    }
    if (req.query.format) {
      clauses.push(
        "availability='downloadable' AND (format=? OR json_type(editions,?) IS NOT NULL)",
      );
      params.push(req.query.format, "$." + req.query.format);
    }
    if (req.query.tag) {
      clauses.push("EXISTS(SELECT 1 FROM json_each(tags) WHERE value=?)");
      params.push(req.query.tag);
    }
    const vibe = getVibe(req.query.vibe);
    if (vibe) {
      clauses.push(
        "(EXISTS(SELECT 1 FROM json_each(tags) WHERE value=?) OR " +
          vibe.terms
            .map(() => "(title LIKE ? OR description LIKE ?)")
            .join(" OR ") +
          ")",
      );
      params.push(
        vibe.id,
        ...vibe.terms.flatMap((term) => ["%" + term + "%", "%" + term + "%"]),
      );
    }
    if (req.query.availability === "downloadable")
      clauses.push("availability='downloadable'");
    if (req.query.availability === "discovery")
      clauses.push("availability='discovery'");
    const signature = JSON.stringify([
      req.query.q || "",
      req.query.category || "",
      req.query.format || "",
      req.query.tag || "",
      req.query.vibe || "",
      req.query.availability || "",
      req.query.sort || "",
    ]);
    if (req.query.cursor) {
      const cursor = JSON.parse(Buffer.from(req.query.cursor, "base64url"));
      if (
        cursor.signature !== signature ||
        typeof cursor.id !== "string" ||
        !["string", "number"].includes(typeof cursor.value)
      )
        throw Error("Invalid cursor");
      clauses.push(`(${column},id) ${direction === "ASC" ? ">" : "<"} (?,?)`);
      if (rankValues.length) params.push(rankTerm, rankTerm);
      params.push(cursor.value, cursor.id);
    }
    const rows = db
      .prepare(
        `SELECT *,${column} AS sortValue FROM books ${clauses.length ? "WHERE " + clauses.join(" AND ") : ""} ORDER BY sortValue ${direction},id ${direction} LIMIT ?`,
      )
      .all(...rankValues, ...params, limit + 1);
    const last = rows[Math.min(limit, rows.length) - 1];
    const lookup =
      !rows.length &&
      String(req.query.q || "").trim().length >= 4 &&
      !req.query.cursor &&
      !req.query.tag &&
      !req.query.vibe &&
      process.env.CATALOG_LOOKUPS_ENABLED !== "0"
        ? localLookup(req.query.q)
        : null;
    res.json({
      books: rows.slice(0, limit).map(({ sortValue, ...b }) => publicBook(b)),
      total: db
        .prepare("SELECT count(*) AS count FROM books WHERE is_hidden=0")
        .get().count,
      inventory: {
        indexed: db.prepare("SELECT count(*) AS count FROM books").get().count,
        public: db
          .prepare("SELECT count(*) AS count FROM books WHERE is_hidden=0")
          .get().count,
        readable: db
          .prepare(
            "SELECT count(*) AS count FROM books WHERE is_hidden=0 AND availability='downloadable'",
          )
          .get().count,
      },
      nextCursor:
        rows.length > limit
          ? Buffer.from(
              JSON.stringify({ id: last.id, value: last.sortValue, signature }),
            ).toString("base64url")
          : null,
      ...(lookup ? { lookup } : {}),
    });
  } catch (error) {
    next(error);
  }
});
db.exec(
  "CREATE TABLE IF NOT EXISTS room_presence(book_id TEXT NOT NULL,visitor TEXT NOT NULL,handle TEXT,percent INTEGER,seen_at INTEGER NOT NULL,PRIMARY KEY(book_id,visitor)); CREATE TABLE IF NOT EXISTS messages(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,book_id TEXT NOT NULL,handle TEXT NOT NULL,text TEXT NOT NULL,percent INTEGER,owner_hash TEXT,createdAt TEXT NOT NULL,hidden_at TEXT);",
);
const openBook = (id) =>
  db.prepare("SELECT id FROM books WHERE id=? AND is_hidden=0").get(id);
app.get("/api/live", (_req, res) => {
  const rows = db
    .prepare("SELECT b.*,count(*) AS readers FROM room_presence p JOIN books b ON b.id=p.book_id WHERE p.seen_at>? AND b.is_hidden=0 GROUP BY b.id ORDER BY readers DESC,b.id LIMIT 12")
    .all(Date.now() - PRESENT_SECONDS * 1000);
  res.json({ books: rows.map(publicBook) });
});
app.post("/api/books/:id/room", (req, res, next) => {
  try {
    if (!openBook(req.params.id)) return res.status(404).json({ error: "Book not found." });
    const p = pulseInput(req.body), id = req.params.id, now = Date.now();
    if (p.visitor)
      db.prepare("INSERT INTO room_presence VALUES(?,?,?,?,?) ON CONFLICT(book_id,visitor) DO UPDATE SET handle=excluded.handle,percent=excluded.percent,seen_at=excluded.seen_at")
        .run(id, p.visitor, p.handle, p.percent, p.leaving ? now - 600000 : now);
    const recent = "FROM messages WHERE book_id=? AND hidden_at IS NULL";
    res.json({
      others: db.prepare("SELECT handle,percent FROM room_presence WHERE book_id=? AND seen_at>? AND visitor<>? ORDER BY handle IS NULL,handle LIMIT 200").all(id, now - PRESENT_SECONDS * 1000, p.visitor || ""),
      week: db.prepare("SELECT count(*) AS n FROM room_presence WHERE book_id=? AND seen_at>?").get(id, now - 604800000).n,
      messages: db.prepare(`SELECT seq,id,handle,text,percent,createdAt ${recent} AND seq>? ORDER BY seq DESC LIMIT ${ROOM_SIZE}`).all(id, p.after).reverse(),
      live: db.prepare(`SELECT seq ${recent} ORDER BY seq DESC LIMIT ${ROOM_SIZE}`).all(id).map((m) => m.seq),
    });
  } catch (error) {
    next(error);
  }
});
app.post("/api/books/:id/room/messages", writes, (req, res, next) => {
  try {
    if (!openBook(req.params.id)) return res.status(404).json({ error: "This room is not available." });
    const m = messageInput(req.body);
    db.prepare("INSERT INTO messages(id,book_id,handle,text,percent,owner_hash,createdAt) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING")
      .run(m.id, req.params.id, m.handle, m.text, m.percent, ownerHash(req.get("x-shelfchat-owner"), m.id), new Date().toISOString());
    res.status(201).json({ message: db.prepare("SELECT seq,id,handle,text,percent,createdAt FROM messages WHERE id=?").get(m.id) });
  } catch (error) {
    next(error);
  }
});
app.get("/api/books/:id", (req, res) => {
  const book = publicBook(
    db
      .prepare("SELECT * FROM books WHERE id=? AND is_hidden=0")
      .get(req.params.id),
  );
  if (!book) return res.status(404).json({ error: "Book not found." });
  res.json({
    book,
    notes: db
      .prepare(
        "SELECT id,bookId,handle,tag,text,createdAt FROM notes WHERE bookId=? ORDER BY createdAt DESC LIMIT 100",
      )
      .all(req.params.id),
  });
});
app.get("/api/books/:id/stream", writes, async (req, res, next) => {
  try {
    const b = db
      .prepare("SELECT * FROM books WHERE id=? AND is_hidden=0")
      .get(req.params.id);
    const edition =
      b &&
      (JSON.parse(b.editions).EPUB ||
        (b.format === "EPUB" ? { url: b.url, size: b.size } : null));
    if (
      !b ||
      b.availability !== "downloadable" ||
      !edition ||
      !canStreamSource(edition.url)
    )
      return res.status(404).json({ error: "Reading edition not found." });
    await streamEpub(res, edition);
  } catch (error) {
    next(error);
  }
});
app.get("/api/books/:id/read", writes, (req, res) => {
  const book = db
    .prepare("SELECT * FROM books WHERE id=? AND is_hidden=0")
    .get(req.params.id);
  if (!book || book.availability === "discovery")
    return res
      .status(404)
      .json({ error: "No authorized reading edition is available." });
  const format = req.query.format || book.format,
    editions = JSON.parse(book.editions);
  if (
    !["EPUB", "PDF"].includes(format) ||
    (format !== book.format && !editions[format])
  )
    return res.status(404).json({ error: "Format not available." });
  const url = book.file
    ? `/api/books/${book.id}/content`
    : editions[format]?.url || book.url;
  res.json({
    url:
      format === "EPUB" && canStreamSource(url)
        ? `/api/books/${book.id}/stream`
        : url,
    format,
    size: editions[format]?.size || book.size,
  });
});
app.get("/api/books/:id/content", (req, res) => {
  const book = db.prepare("SELECT * FROM books WHERE id=? AND is_hidden=0").get(req.params.id);
  if (!book?.file) return res.status(404).json({ error: "File unavailable." });
  res.type(book.format === "PDF" ? "application/pdf" : "application/epub+zip");
  res.set("Content-Disposition", "inline");
  res.sendFile(path.join(dataDir, "files", book.file));
});
db.exec(
  "CREATE TABLE IF NOT EXISTS margins(id TEXT PRIMARY KEY,handle TEXT NOT NULL,tag TEXT NOT NULL,text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 500),createdAt TEXT NOT NULL,expiresAt TEXT NOT NULL); CREATE INDEX IF NOT EXISTS margins_expiry ON margins(expiresAt); CREATE INDEX IF NOT EXISTS margins_recent ON margins(createdAt DESC,id DESC);",
);
app.get("/api/margins", (req, res, next) => {
  try {
    const now = new Date().toISOString(),
      cursor = marginCursor(req.query.cursor);
    db.prepare("DELETE FROM margins WHERE expiresAt<=?").run(now);
    const rows = db
      .prepare(
        "SELECT *,createdAt AS sortValue FROM margins WHERE expiresAt>? AND hidden_at IS NULL " +
          (cursor ? "AND (createdAt,id)<(?,?)" : "") +
          " ORDER BY createdAt DESC,id DESC LIMIT 31",
      )
      .all(now, ...(cursor ? [cursor.at, cursor.id] : []));
    const last = rows[29];
    res.json({
      posts: rows.slice(0, 30).map(({ sortValue, owner_hash, ...post }) => post),
      serverNow: now,
      nextCursor:
        rows.length > 30
          ? Buffer.from(
              JSON.stringify({ at: last.sortValue, id: last.id }),
            ).toString("base64url")
          : null,
    });
  } catch (e) {
    next(e);
  }
});
app.post("/api/margins", writes, (req, res, next) => {
  try {
    const { requestId, ...input } = marginInput(req.body);
    if (requestId) {
      const existing = db
        .prepare("SELECT id,handle,tag,text,createdAt,expiresAt FROM margins WHERE id=?")
        .get(requestId);
      if (existing) {
        if (
          ["handle", "tag", "text"].some((key) => existing[key] !== input[key])
        )
          return res.status(409).json({
            error:
              "This request was already used. Edit your draft and try again.",
          });
        return res
          .status(201)
          .json({ post: existing, serverNow: new Date().toISOString() });
      }
    }
    const stamp = Date.now();
    const post = {
      id: requestId || randomUUID(),
      ...input,
      createdAt: new Date(stamp).toISOString(),
      expiresAt: new Date(stamp + 72 * 60 * 60 * 1000).toISOString(),
    };
    db.prepare(
      "INSERT INTO margins(id,handle,tag,text,createdAt,expiresAt,owner_hash) VALUES(?,?,?,?,?,?,?)",
    ).run(
      post.id,
      post.handle,
      post.tag,
      post.text,
      post.createdAt,
      post.expiresAt,
      ownerHash(req.get("x-shelfchat-owner"), post.id),
    );
    res.status(201).json({ post, serverNow: new Date().toISOString() });
  } catch (e) {
    next(e);
  }
});
const marginColumns = db.prepare("PRAGMA table_info(margins)").all();
for (const table of ["notes", "margins"])
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === "owner_hash"))
    db.exec(`ALTER TABLE ${table} ADD COLUMN owner_hash TEXT`);
app.delete(["/api/notes/:id", "/api/margins/:id", "/api/messages/:id"], writes, (req, res) => {
  const post = deletablePost(req.path.slice(5));
  const hash = post && ownerHash(req.get("x-shelfchat-owner"), post.id);
  const removed = hash
    ? db.prepare(`DELETE FROM ${post.kind} WHERE id=? AND owner_hash=?`).run(post.id, hash).changes
    : 0;
  if (!removed)
    return res.status(404).json({ error: "Only the browser that wrote this post can delete it." });
  res.json({ deleted: true });
});
if (!marginColumns.some((c) => c.name === "hidden_at"))
  db.exec("ALTER TABLE margins ADD COLUMN hidden_at TEXT");
db.exec(
  "CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,book_id TEXT,margin_id TEXT,reason TEXT NOT NULL,details TEXT NOT NULL,reporter_hash TEXT NOT NULL,created_at TEXT NOT NULL,resolved_at TEXT,expires_at TEXT NOT NULL); CREATE UNIQUE INDEX IF NOT EXISTS reports_book ON reports(book_id,reporter_hash); CREATE UNIQUE INDEX IF NOT EXISTS reports_margin ON reports(margin_id,reporter_hash); CREATE TABLE IF NOT EXISTS submissions(id TEXT PRIMARY KEY,owner_hash TEXT NOT NULL,title TEXT NOT NULL,author TEXT NOT NULL,description TEXT NOT NULL,category TEXT NOT NULL,format TEXT NOT NULL,url TEXT NOT NULL,rights_statement TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',review_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);",
);
app.get("/api/collections", (_req, res) => {
  const tags = db
    .prepare(
      "SELECT j.value AS tag,count(*) AS count FROM books b,json_each(b.tags) j WHERE is_hidden=0 AND availability='downloadable' GROUP BY j.value ORDER BY j.value LIMIT 150",
    )
    .all();
  const categories = db
    .prepare(
      "SELECT category,count(*) AS count FROM books WHERE is_hidden=0 AND availability='downloadable' GROUP BY category",
    )
    .all();
  res.json({ tags, categories });
});
app.post("/api/reports", writes, (req, res, next) => {
  try {
    const b = reportInput(req.body),
      table = { book: "books", margin: "margins", message: "messages" }[b.kind];
    const exists = db
      .prepare("SELECT id FROM " + table + " WHERE id=?")
      .get(b.targetId);
    if (exists)
      db.prepare(
        "INSERT OR IGNORE INTO reports(id,book_id,margin_id,reason,details,reporter_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)",
      ).run(
        randomUUID(),
        b.kind === "book" ? b.targetId : null,
        b.kind === "book" ? null : b.targetId,
        b.reason,
        b.details,
        reporterHash(req, process.env.CRON_SECRET || "local-development"),
        new Date().toISOString(),
        new Date(Date.now() + 30 * 86400000).toISOString(),
      );
    res.status(202).json({ received: true });
  } catch (e) {
    next(e);
  }
});
app.post("/api/submissions", writes, (req, res, next) => {
  try {
    const b = submissionInput(req.body),
      { id, receipt, hash } = submissionIdentity(req.body),
      now = new Date().toISOString();
    const previous = db.prepare("SELECT * FROM submissions WHERE id=?").get(id);
    if (previous) {
      if (
        previous.owner_hash !== hash ||
        previous.title !== b.title ||
        previous.author !== b.author ||
        previous.url !== b.url ||
        previous.rights_statement !== b.rightsStatement
      )
        return res
          .status(409)
          .json({ error: "This receipt was used for a different submission." });
      return res.status(201).json({ id, receipt, status: previous.status });
    }
    db.prepare(
      "INSERT INTO submissions(id,owner_hash,title,author,description,category,format,url,rights_statement,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      id,
      hash,
      b.title,
      b.author,
      b.description,
      b.category,
      b.format,
      b.url,
      b.rightsStatement,
      now,
      now,
    );
    res.status(201).json({ id, receipt, status: "pending" });
  } catch (e) {
    next(e);
  }
});
app.get("/api/submissions/:id", (req, res) => {
  const row = db
    .prepare("SELECT * FROM submissions WHERE id=?")
    .get(req.params.id);
  if (
    !row ||
    !ownerMatches(
      String(req.headers.authorization || "").replace(/^Bearer /, ""),
      row.owner_hash,
    )
  )
    return res.status(404).json({ error: "Submission not found." });
  const { owner_hash, ...submission } = row;
  res.json({ submission });
});
app.post("/api/admin/moderation", (req, res, next) => {
  try {
    if (!authorizeImport(req.headers.authorization))
      return res.status(401).json({ error: "Unauthorized moderation." });
    const b = req.body;
    if (b.action === "queue")
      return res.json({
        reports: db
          .prepare(
            "SELECT id,book_id,margin_id,reason,details,created_at FROM reports WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 50",
          )
          .all(),
        submissions: db
          .prepare(
            "SELECT id,title,author,url,rights_statement FROM submissions WHERE status='pending' ORDER BY created_at LIMIT 50",
          )
          .all(),
      });
    if (["hide_margin", "restore_margin"].includes(b.action)) {
      const result = db
        .prepare("UPDATE margins SET hidden_at=? WHERE id=?")
        .run(
          b.action === "hide_margin" ? new Date().toISOString() : null,
          b.id,
        );
      return res.json({ updated: result.changes });
    }
    if (["hide_book", "restore_book"].includes(b.action)) {
      const result = db
        .prepare("UPDATE books SET is_hidden=? WHERE id=?")
        .run(b.action === "hide_book" ? 1 : 0, b.id);
      return res.json({ updated: result.changes });
    }
    if (b.action === "resolve_report") {
      const result = db
        .prepare("UPDATE reports SET resolved_at=? WHERE id=?")
        .run(new Date().toISOString(), b.id);
      return res.json({ updated: result.changes });
    }
    return res.status(400).json({
      error:
        "This development endpoint supports reports and visibility changes. Submission approval uses the production operator workflow.",
    });
  } catch (e) {
    next(e);
  }
});
const marginsCleanup = setInterval(
  () =>
    db
      .prepare("DELETE FROM margins WHERE expiresAt<=?")
      .run(new Date().toISOString()),
  60000,
);
marginsCleanup.unref();
app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.get("/api/snapshot", (_req, res) => res.json(snapshot()));
app.get("/api/events", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  clients.add(res);
  broadcast();
  const keepAlive = setInterval(() => res.write(": heartbeat\n\n"), 25000);
  req.on("close", () => {
    clearInterval(keepAlive);
    clients.delete(res);
    broadcast();
  });
});
app.post(
  "/api/books",
  writes,
  (req, res, next) =>
    process.env.SHELFCHAT_TEST_ALLOW_UPLOADS === "1"
      ? next()
      : res.status(410).json({
          error: "Use the submission form. New books require review.",
        }),
  uploads.single("file"),
  (req, res, next) => {
    try {
      const b = req.body;
      const title = clean(b.title, 1, 150, "Title");
      const author = clean(b.author, 1, 100, "Author");
      const category = clean(b.category, 1, 30, "Category");
      if (
        !["Fiction", "Philosophy", "Poetry", "Essays", "Nonfiction"].includes(
          category,
        )
      )
        throw new Error("Choose a valid category.");
      if (b.rights !== "on")
        throw new Error("Confirm you have permission to share this book.");
      if (!req.file && !b.url)
        throw new Error("Upload a file or provide a link.");
      let format = b.format;
      let url = null;
      if (req.file) {
        const bytes = readFileSync(req.file.path);
        format = req.file.originalname.toLowerCase().endsWith(".pdf")
          ? "PDF"
          : "EPUB";
        if (
          format === "PDF" &&
          !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
        )
          throw new Error("This is not a valid PDF.");
        if (
          format === "EPUB" &&
          (!bytes.subarray(0, 2).equals(Buffer.from("PK")) ||
            !bytes.includes(Buffer.from("application/epub+zip")))
        )
          throw new Error("This is not a valid EPUB.");
      } else {
        url = safeUrl(b.url);
        if (!["EPUB", "PDF"].includes(format))
          throw new Error("Choose PDF or EPUB.");
      }
      const description = b.description
        ? clean(b.description, 1, 1200, "Description")
        : "";
      const id = randomUUID();
      insert.run(
        id,
        title,
        author,
        category,
        format,
        req.file?.size || 0,
        description,
        new Date().toISOString(),
        url,
        req.file?.filename || null,
      );
      activity(`A reader added ${title}`);
      res.status(201).json({ id });
    } catch (e) {
      if (req.file) unlinkSync(req.file.path);
      next(e);
    }
  },
);
app.post("/api/books/:id/notes", writes, (req, res, next) => {
  try {
    if (
      !db
        .prepare("SELECT id FROM books WHERE id=? AND is_hidden=0")
        .get(req.params.id)
    )
      return res.status(404).json({ error: "Book not found." });
    const note = noteInput(req.body);
    const id = noteId(req.body, randomUUID());
    const repeat = db.prepare("SELECT id FROM notes WHERE id=? AND bookId=? AND handle=? AND text=?").get(id, req.params.id, note.handle, note.text);
    if (repeat) return res.status(201).json({ id });
    db.prepare("INSERT INTO notes(id,bookId,handle,tag,text,createdAt,owner_hash) VALUES(?,?,?,?,?,?,?)").run(
      id,
      req.params.id,
      note.handle,
      note.tag,
      note.text,
      new Date().toISOString(),
      ownerHash(req.get("x-shelfchat-owner"), id),
    );
    activity(`@${note.handle} left a note in the margins`);
    res.status(201).json({ id });
  } catch (e) {
    next(e);
  }
});
app.get("/api/books/:id/download", writes, (req, res) => {
  const book = db.prepare("SELECT * FROM books WHERE id=? AND is_hidden=0").get(req.params.id);
  if (!book) return res.status(404).json({ error: "Book not found." });
  if (book.availability === "discovery")
    return res
      .status(404)
      .json({ error: "No authorized download is available." });
  const edition = req.query.format;
  const variants = JSON.parse(book.editions);
  if (edition && edition !== book.format && !variants[edition])
    return res.status(404).json({ error: "Format not available." });
  const count = () => {
    db.prepare("UPDATE books SET downloads=downloads+1 WHERE id=?").run(
      book.id,
    );
    activity(`A reader picked up ${book.title}`);
  };
  if (book.file) {
    res.download(
      path.join(dataDir, "files", book.file),
      `${book.title.replace(/[^a-zA-Z0-9 _-]/g, "")}.${book.format.toLowerCase()}`,
      (e) => {
        if (!e) count();
        else if (!res.headersSent)
          res
            .status(500)
            .json({ error: "Download unavailable. Please try again." });
      },
    );
  } else {
    count();
    res.redirect(302, variants[edition]?.url || book.url);
  }
});
app.use("/api", (_req, res) =>
  res.status(404).json({ error: "Endpoint not found." }),
);
if (existsSync(path.join(root, "dist"))) {
  app.use(express.static(path.join(root, "dist")));
  app.get("/{*path}", (_req, res) =>
    res.sendFile(path.join(root, "dist", "index.html")),
  );
}
app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(err instanceof multer.MulterError ? 413 : 400).json({
    error:
      err.code === "LIMIT_FILE_SIZE"
        ? "File is too large. Maximum size is 25 MB."
        : err.message || "Request failed.",
  });
});
const server = app.listen(Number(process.env.PORT) || 3001, "0.0.0.0", () =>
  console.log("ShelfChat API listening on " + (process.env.PORT || 3001)),
);
function shutdown() {
  lookupAbort.abort();
  for (const res of clients) res.end();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

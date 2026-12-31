import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BookOpen, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { api } from "../api";
import type { Book } from "../types";
import { authorName, formats, readingFormat } from "../books";
import {
  readBookmarks,
  removeBookmark,
  restoreBookmark,
  type Bookmark,
} from "../bookmarks";
import { OPENINGS } from "../openings";
import { Cover } from "./Cover";
import { ReadingShelf, Shelf } from "./Shelf";
type ShelfData = { id: string; title: string; books: Book[] };
type Page = {
  books: Book[];
  total: number;
  inventory?: { readable: number };
  nextCursor: string | null;
  lookup?: { status: string; retryAfterMs: number };
};
const GENRES = [
  ["romance", "Romance"],
  ["mystery", "Mystery"],
  ["scifi-fantasy", "Sci-fi & fantasy"],
  ["horror", "Horror"],
  ["adventure", "Adventure"],
  ["historical", "Historical"],
  ["humour", "Humour"],
  ["short-stories", "Short stories"],
  ["young-readers", "Young readers"],
] as const;
// A new search looks across the whole library, not just the open section.
const CLEARED = { sort: "", category: "", genre: "", all: "" };
export default function Catalog({ onUpload }: { onUpload: () => void }) {
  // Filters live in the address, so Back returns a reader to the same shelf.
  const [params, setParams] = useSearchParams();
  const query = params.get("q") || "";
  const category = params.get("category") || "";
  const genre = params.get("genre") || "";
  const format = params.get("format") || "";
  const everything = params.get("all") === "1";
  const sort = params.get("sort") || (query.trim() ? "relevance" : "shelf");
  const browsing = Boolean(
    query.trim() || category || genre || format || everything || params.get("sort"),
  );
  const filterKey = [query, category, genre, format, sort].join("\n");

  const searchRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(query);
  const [opening, setOpening] = useState(0);
  const [bookmarks, setBookmarks] = useState(readBookmarks);
  const [removed, setRemoved] = useState<Bookmark | null>(null);
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), 7000);
    return () => clearTimeout(timer);
  }, [removed]);
  const [shelves, setShelves] = useState<ShelfData[] | null>(null);
  const [live, setLive] = useState<(Book & { readers: number })[]>([]);
  useEffect(() => {
    if (browsing) return;
    const controller = new AbortController();
    const load = () => {
      if (document.visibilityState !== "visible") return;
      api<{ books: (Book & { readers: number })[] }>("/live", {
        signal: controller.signal,
      })
        .then((result) => setLive(result.books))
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 30000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [browsing]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [genres, setGenres] = useState<Record<string, number>>({});
  const [books, setBooks] = useState<Book[]>([]);
  const [paging, setPaging] = useState<{
    key: string;
    cursors: string[];
  }>({ key: filterKey, cursors: [""] });
  const cursors = paging.key === filterKey ? paging.cursors : [""];
  const cursor = cursors[cursors.length - 1];
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [shelfError, setShelfError] = useState("");
  const [lookupStatus, setLookupStatus] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  function change(values: Record<string, string>, replace = false) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(values))
          if (value) next.set(key, value);
          else next.delete(key);
        return next;
      },
      { replace, preventScrollReset: true },
    );
  }
  useEffect(() => setText(query), [query]);
  useEffect(() => {
    if (text === query) return;
    const timer = setTimeout(() => change({ q: text, ...CLEARED }, true), 300);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        event.key === "/" &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) &&
        !document.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setShelfError("");
    api<{ shelves: ShelfData[] }>("/featured", { signal })
      .then((result) => setShelves(result.shelves))
      .catch((e) => {
        if (!signal.aborted) setShelfError(e.message);
      });
    api<{
      categories: { category: string; count: number }[];
      tags: { tag: string; count: number }[];
    }>("/collections", { signal })
      .then((result) => {
        setCounts(
          Object.fromEntries(
            result.categories.map((item) => [item.category, item.count]),
          ),
        );
        setGenres(
          Object.fromEntries(
            result.tags.map((item) => [item.tag, item.count]),
          ),
        );
      })
      .catch(() => {});
    return () => controller.abort();
  }, [retry]);
  useEffect(() => {
    if (!browsing) return;
    const controller = new AbortController();
    let retryTimer: number | undefined;
    setLoading(true);
    setError("");
    const search = new URLSearchParams({
      availability: "downloadable",
      q: query,
      sort,
      cursor,
    });
    if (category) search.set("category", category);
    if (format) search.set("format", format);
    if (genre) search.set("tag", genre);
    api<Page>("/catalog?" + search, { signal: controller.signal })
      .then((result) => {
        setBooks(result.books);
        setNextCursor(result.nextCursor);
        setLookupStatus(result.lookup?.status || null);
        if (result.lookup?.status === "pending")
          retryTimer = window.setTimeout(
            () => setRetry((value) => value + 1),
            Math.max(1000, result.lookup.retryAfterMs),
          );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      clearTimeout(retryTimer);
      controller.abort();
    };
  }, [browsing, filterKey, cursor, retry]);

  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const page = OPENINGS[opening];
  const turn = (step: number) =>
    setOpening((value) => (value + step + OPENINGS.length) % OPENINGS.length);
  function changePage(next: string[]) {
    setPaging({ key: filterKey, cursors: next });
    document.getElementById("catalog")?.scrollIntoView();
  }
  const heading = query.trim()
    ? `Results for “${query.trim()}”`
    : GENRES.find(([id]) => id === genre)?.[1] || category || "Every book";
  const shown = genre ? genres[genre] : category ? counts[category] : total;

  return (
    <>
      <section className={browsing ? "spread compact" : "spread"}>
        <div className="page page-left">
          <h1>Open a book and start reading.</h1>
          <p>
            {total
              ? `${total.toLocaleString()} novels, stories and classics, free to read here in your browser. No account needed.`
              : "Novels, stories and classics, free to read here in your browser. No account needed."}
          </p>
          <form
            className="search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              change({ q: text, ...CLEARED });
              document.getElementById("catalog")?.scrollIntoView();
            }}
          >
            <Search size={19} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              aria-label="Search books or authors"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Search by title or author"
            />
            <kbd title="Press / to search">/</kbd>
          </form>
        </div>
        {!browsing && (
          <div className="page page-right" aria-live="polite">
            <p className="running-head">{page.title}</p>
            <p className="opening">{page.text}</p>
            <p className="opening-credit">{page.author}</p>
            <div className="page-foot">
              <Link className="primary" to={`/book/${page.id}?read=1`}>
                Keep reading
              </Link>
              <div>
                <button
                  className="icon-button"
                  aria-label="Previous opening line"
                  onClick={() => turn(-1)}
                >
                  <ChevronLeft size={20} />
                </button>
                <button
                  className="icon-button"
                  aria-label="Next opening line"
                  onClick={() => turn(1)}
                >
                  <ChevronRight size={20} />
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      <nav className="sections" id="catalog" aria-label="Library sections">
        <button
          aria-pressed={!browsing}
          onClick={() => setParams({}, { preventScrollReset: true })}
        >
          Shelves
        </button>
        {GENRES.filter(([id]) => genres[id]).map(([id, label]) => (
          <button
            key={id}
            aria-pressed={genre === id}
            onClick={() =>
              setParams({ genre: id }, { preventScrollReset: true })
            }
          >
            {label}
          </button>
        ))}
        <button
          aria-pressed={everything}
          onClick={() => setParams({ all: "1" }, { preventScrollReset: true })}
        >
          Every book
        </button>
      </nav>

      {!browsing ? (
        <>
          {live.length > 0 && (
            <Shelf
              title="Being read right now"
              books={live}
              readers={Object.fromEntries(
                live.map((book) => [book.id, book.readers]),
              )}
              priority
            />
          )}
          {bookmarks.length > 0 && (
            <ReadingShelf
              items={bookmarks}
              onRemove={(id) => {
                setRemoved(bookmarks.find((item) => item.book.id === id)!);
                setBookmarks(removeBookmark(id));
              }}
            />
          )}
          {shelfError && (
            <p className="notice" role="alert">
              The shelves could not be loaded. {shelfError}
              <button onClick={() => setRetry((value) => value + 1)}>
                Try again
              </button>
            </p>
          )}
          {!shelves && !shelfError && (
            <div className="shelf" role="status" aria-label="Loading the shelves">
              <div className="shelf-heading">
                <h2>Everyone’s favourites</h2>
              </div>
              <div className="shelf-board">
                <ul>
                  {Array.from({ length: 8 }, (_, index) => (
                    <li key={index}>
                      <div className="cover blank" />
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          {shelves?.map((shelf, index) => (
            <Shelf
              key={shelf.id}
              title={shelf.title}
              books={shelf.books}
              priority={index === 0}
            />
          ))}
          <section className="contribute">
            <h2>Wrote something?</h2>
            <p>
              Send us a link to a book you own or have permission to share. We
              review every submission before it goes on the shelf.
            </p>
            <button className="outline" onClick={onUpload}>
              Submit a book
            </button>
          </section>
        </>
      ) : (
        <section className="results" aria-labelledby="results-heading">
          <div className="results-heading">
            <h2 id="results-heading">
              {heading}
              {!query.trim() && !format && (
                <span className="count">
                  {shown?.toLocaleString()}
                </span>
              )}
            </h2>
            <div className="results-tools">
              <select
                aria-label="Filter by format"
                value={format}
                onChange={(event) => change({ format: event.target.value })}
              >
                <option value="">Any format</option>
                <option value="EPUB">EPUB</option>
                <option value="PDF">PDF</option>
              </select>
              <select
                aria-label="Sort books"
                value={sort}
                onChange={(event) => change({ sort: event.target.value })}
              >
                {query.trim() ? (
                  <option value="relevance">Best match</option>
                ) : (
                  <option value="shelf">Most popular</option>
                )}
                <option value="title">Title A–Z</option>
                <option value="newest">Recently added</option>
              </select>
            </div>
          </div>
          {error ? (
            <p className="notice" role="alert">
              {error}
              <button onClick={() => setRetry((value) => value + 1)}>
                Try again
              </button>
            </p>
          ) : lookupStatus === "pending" ? (
            <p className="empty" role="status">
              Not on our shelves yet. Checking open libraries for a copy…
            </p>
          ) : loading && !books.length ? (
            <ul className="book-grid" role="status" aria-label="Loading books">
              {Array.from({ length: 12 }, (_, index) => (
                <li key={index}>
                  <div className="cover blank" />
                </li>
              ))}
            </ul>
          ) : !books.length ? (
            <div className="empty">
              <BookOpen aria-hidden="true" />
              <h3>No books found</h3>
              <p>
                {lookupStatus === "error"
                  ? "Open libraries are not responding. Try again shortly."
                  : "Check the spelling, or try the author’s surname. Books still under copyright are not in this library."}
              </p>
              <button className="outline" onClick={() => setParams({})}>
                Back to the shelves
              </button>
            </div>
          ) : (
            <ul className="book-grid" aria-busy={loading}>
              {books.map((book) => (
                <li key={book.id}>
                  <Link to={`/book/${book.id}`} className="book-card">
                    <Cover book={book} />
                    <h3 title={book.title}>{book.title}</h3>
                    <p>{authorName(book.author)}</p>
                  </Link>
                  {readingFormat(book) && (
                    <Link
                      className="read-link"
                      to={`/book/${book.id}?read=1`}
                      aria-label={`Read ${book.title}`}
                    >
                      Read now
                      <span>{formats(book).join(", ")}</span>
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
          {books.length > 0 && (cursors.length > 1 || nextCursor) && (
            <div className="pagination">
              <button
                className="outline"
                disabled={cursors.length === 1 || loading}
                onClick={() => changePage(cursors.slice(0, -1))}
              >
                Previous
              </button>
              <span role="status">Page {cursors.length}</span>
              <button
                className="outline"
                disabled={!nextCursor || loading}
                onClick={() => nextCursor && changePage([...cursors, nextCursor])}
              >
                Next
              </button>
            </div>
          )}
        </section>
      )}
      {removed && (
        <div className="toast" role="status">
          <span>Removed {removed.book.title}</span>
          <button
            onClick={() => {
              setBookmarks(restoreBookmark(removed));
              setRemoved(null);
            }}
          >
            Undo
          </button>
        </div>
      )}
    </>
  );
}

import { ReportButton } from "./ReportButton";
import { DeleteButton } from "./DeleteButton";
import { Room } from "./Room";
import { useRoom } from "../room";
import { ownerHeaders, rememberPost } from "../ownership";
import {
  useState,
  useEffect,
  useCallback,
  useRef,
  lazy,
  Suspense,
  type FormEvent,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowLeft,
  BookOpen,
} from "lucide-react";
import { api, fileSize } from "../api";
import type { Identity, Book, Note } from "../types";
import { Cover } from "./Cover";
import { authorName, blurb, editions, readingFormat } from "../books";
import { readBookmarks } from "../bookmarks";
const Reader = lazy(() => import("./Reader"));
export default function Detail({
  identity,
  chooseIdentity,
}: {
  identity: Identity | null;
  chooseIdentity: () => void;
}) {
  const { id } = useParams();
  const [book, setBook] = useState<Book | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loadError, setLoadError] = useState("");
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  // The open book is part of the address, so the phone's Back button closes it.
  const wanted = params.get("read");
  const reading =
    !book || book.id !== id || !wanted
      ? null
      : editions(book)[wanted]
        ? wanted
        : readingFormat(book);
  const openedHere = useRef(false);
  openedHere.current = location.state?.openedHere === true;
  const openReader = (kind: string) =>
    setParams({ read: kind }, { state: { openedHere: true } });
  const closeReader = useCallback(() => {
    if (openedHere.current) navigate(-1);
    else setParams({}, { replace: true });
  }, [navigate, setParams]);
  // Return to the shelf the reader came from; a shared link has no history.
  const leave = () =>
    window.history.state?.idx > 0 ? navigate(-1) : navigate("/");
  const bookmark = readBookmarks().find((item) => item.book.id === id);
  const started = Boolean(bookmark);
  const [progress, setProgress] = useState<number | null>(null);
  const percent = progress ?? bookmark?.percent ?? null;
  const room = useRoom(book?.id === id ? id : undefined, {
    reading: Boolean(reading),
    percent,
    identity,
  });
  const roomPanel = (
    <Room
      room={room}
      identity={identity}
      chooseIdentity={chooseIdentity}
      percent={percent}
    />
  );
  const noteId = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setBook(null);
    setProgress(null);
    setLoadError("");
    const refresh = () => {
      api<{ book: Book; notes: Note[] }>(
        `/books/${encodeURIComponent(id || "")}`,
        { signal: controller.signal },
      )
        .then((result) => {
          if (active) {
            setBook(result.book);
            setNotes(result.notes);
            setLoadError("");
          }
        })
        .catch((e) => {
          if (active && e.name !== "AbortError") setLoadError(e.message);
        });
    };
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 60000);
    window.addEventListener("shelfchat:refresh", refresh);
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("shelfchat:refresh", refresh);
    };
  }, [id]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!identity) {
      chooseIdentity();
      return;
    }
    setBusy(true);
    try {
      const saved = await api<{ id: string }>(`/books/${id}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...ownerHeaders() },
        body: JSON.stringify({
          ...identity,
          text,
          requestId: (noteId.current ||= crypto.randomUUID()),
        }),
      });
      rememberPost(saved.id);
      noteId.current = null;
      setText("");
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!book)
    return (
      <section className="empty">
        <h1>{loadError || "Fetching your book…"}</h1>
        <Link to="/">Back to the library</Link>
      </section>
    );
  const files = editions(book);
  const best = readingFormat(book);
  const summary = blurb(book.description || "");
  return (
    <section className="detail">
      <button className="back" onClick={() => leave()}>
        <ArrowLeft size={16} /> Back to the shelves
      </button>
      <div className="detail-grid">
        <Cover key={book.id} book={book} priority />
        <div>
          <h1>{book.title}</h1>
          <p className="author">{authorName(book.author)}</p>
          {(room.others.length > 0 || room.week > 2) && (
            <p className="reading-now">
              {room.others.length > 0 && (
                <a href="#room">
                  {room.others.length}{" "}
                  {room.others.length === 1 ? "other person" : "other people"}{" "}
                  reading now
                </a>
              )}
              {room.week > 2 && <span>{room.week} this week</span>}
            </p>
          )}
          <div className="edition-actions">
            {best && (
              <button className="primary" onClick={() => openReader(best)}>
                <BookOpen size={18} />
                {started ? "Continue reading" : "Read now"}
              </button>
            )}
            {Object.entries(files).map(([kind, file]) => (
              <a
                key={kind}
                className="outline"
                href={`/api/books/${book.id}/download?format=${kind}`}
              >
                <ArrowDownToLine size={16} />
                {kind}
                {file.size > 0 && <small>{fileSize(file.size)}</small>}
              </a>
            ))}
          </div>
          {Object.keys(files)
            .filter((kind) => kind !== best)
            .map((kind) => (
              <button
                key={kind}
                className="text-link"
                onClick={() => openReader(kind)}
              >
                Read the {kind} version instead
              </button>
            ))}
          {book.availability === "discovery" && (
            <p className="notice">
              There is no copy to read here yet. The source below lists other
              editions.
            </p>
          )}
          {summary.text && <p className="blurb">{summary.text}</p>}
          <dl className="colophon">
            <div>
              <dt>Section</dt>
              <dd>{book.category}</dd>
            </div>
            {book.publishedYear && (
              <div>
                <dt>Published</dt>
                <dd>{book.publishedYear}</dd>
              </div>
            )}
            <div>
              <dt>Rights</dt>
              <dd>
                {book.rights === "public-domain"
                  ? "Public domain at source; local rules may differ"
                  : book.rights === "open-license"
                    ? "Openly licensed"
                    : book.rights === "permission"
                      ? "Contributor permission reviewed"
                      : book.licenseUrl
                        ? "See source licensing"
                        : "Distribution basis not recorded"}
              </dd>
            </div>
            {book.sourceUrl && (
              <div>
                <dt>Source</dt>
                <dd>
                  <a href={book.sourceUrl} target="_blank" rel="noreferrer">
                    Original edition
                  </a>
                  {book.licenseUrl && (
                    <>
                      {", "}
                      <a href={book.licenseUrl} target="_blank" rel="noreferrer">
                        licence terms
                      </a>
                    </>
                  )}
                </dd>
              </div>
            )}
            {summary.generated && (
              <div>
                <dt>Summary</dt>
                <dd>Automatically generated by the source library</dd>
              </div>
            )}
          </dl>
          <ReportButton kind="book" targetId={book.id} />
        </div>
      </div>
      {reading && (
        <Suspense fallback={<p role="status">Opening the reader…</p>}>
          <Reader
            book={book}
            format={reading}
            onClose={closeReader}
            onProgress={setProgress}
            others={room.others.length}
            room={roomPanel}
          />
        </Suspense>
      )}
      <section className="marginalia" id="room" aria-labelledby="room-heading">
        <h2 id="room-heading">The reading room</h2>
        <p className="room-intro">
          Everyone with this book open can talk here. It is public.
        </p>
        {!reading && roomPanel}
      </section>
      <div className="marginalia">
        <h2>
          Notes in the margin
          {notes.length > 0 && <span className="count">{notes.length}</span>}
        </h2>
        <form onSubmit={submit}>
          <label htmlFor="note">
            {identity
              ? `Writing as @${identity.handle}${identity.tag ? " · " + identity.tag : ""}`
              : "Choose a handle to leave a note"}
          </label>
          <textarea
            id="note"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              noteId.current = null;
            }}
            required
            maxLength={2000}
            rows={4}
            placeholder="A line that stayed with you, or a question for the next reader"
          />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Posting…" : identity ? "Leave a note" : "Choose a handle"}
          </button>
        </form>
        <div className="notes">
          {notes.map((n) => (
            <article key={n.id}>
              <div className="note-heading">
                <strong>@{n.handle}</strong>
                {n.tag && <span className="tag">{n.tag}</span>}
                <time>{new Date(n.createdAt).toLocaleString()}</time>
              </div>
              <p>{n.text}</p>
              <DeleteButton
                kind="notes"
                id={n.id}
                onDeleted={() =>
                  setNotes((old) => old.filter((note) => note.id !== n.id))
                }
              />
            </article>
          ))}
          {!notes.length && (
            <p className="empty">No one has written in this book yet.</p>
          )}
        </div>
      </div>
    </section>
  );
}

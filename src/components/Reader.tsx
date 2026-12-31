import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  X,
} from "lucide-react";
import type { Book } from "../types";
import type { Book as EpubBook, Rendition } from "epubjs";
import { api } from "../api";
import { saveBookmark } from "../bookmarks";
const PAPERS = {
  paper: { label: "Paper", page: "#fbf6e9", ink: "#2a2118", link: "#7b2d26" },
  sepia: { label: "Sepia", page: "#ecdcbc", ink: "#3d2c1b", link: "#7b2d26" },
  night: { label: "Night", page: "#1b1814", ink: "#d6cab4", link: "#d9ab6d" },
} as const;
type Paper = keyof typeof PAPERS;
type Prefs = { paper: Paper; font: number; scroll: boolean };
const PREFS_KEY = "shelfchat.reader.v1";
function readPrefs(): Prefs {
  let saved: Partial<Prefs> = {};
  try {
    saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") || {};
  } catch {
    /* Defaults are fine without storage. */
  }
  return {
    paper: saved.paper && saved.paper in PAPERS ? saved.paper : "paper",
    font: Math.min(180, Math.max(80, Number(saved.font) || 110)),
    scroll: saved.scroll === true,
  };
}

export default function Reader({
  book,
  format,
  onClose,
  onProgress,
  others,
  room,
}: {
  book: Book;
  format: string;
  onClose: () => void;
  onProgress: (percent: number) => void;
  others: number;
  room: ReactNode;
}) {
  const [talking, setTalking] = useState(false);
  const report = useRef(onProgress);
  report.current = onProgress;
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const rendition = useRef<Rendition | null>(null);
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [percent, setPercent] = useState<number | null>(null);
  const [prefs, setPrefs] = useState(readPrefs);
  const { paper, font, scroll } = prefs;
  function update(change: Partial<Prefs>) {
    const next = { ...prefs, ...change };
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      /* Settings last for this visit only. */
    }
  }
  const [navigation, setNavigation] = useState<
    { label: string; href: string }[]
  >([]);
  const progressKey = `shelfchat.reading.v1.${book.id}.${format}`;
  useEffect(() => {
    dialog.current?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let epub: EpubBook | undefined;
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 60000);
    async function open() {
      const file = await api<{ url: string; size: number }>(
        `/books/${encodeURIComponent(book.id)}/read?format=${format}`,
        { signal: controller.signal },
      );
      if (!active || controller.signal.aborted) return;
      setSource(file.url);
      if (format === "PDF") {
        setLoading(false);
        saveBookmark(book, null);
        clearTimeout(timeout);
        return;
      }
      const MAX = 40 * 1024 * 1024;
      if (file.size > MAX)
        throw Error(
          "This EPUB is too large for the browser reader. Download it to read locally.",
        );
      const response = await fetch(file.url, {
        signal: controller.signal,
        credentials: "omit",
      });
      if (!response.ok || !response.body)
        throw Error("The source could not provide this EPUB.");
      if (Number(response.headers.get("content-length")) > MAX)
        throw Error("This EPUB exceeds the 40 MB browser limit.");
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX)
            throw Error("This EPUB exceeds the 40 MB browser limit.");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const buffer = new Uint8Array(bytes);
      let offset = 0;
      for (const chunk of chunks) {
        buffer.set(chunk, offset);
        offset += chunk.byteLength;
      }
      if (buffer[0] !== 80 || buffer[1] !== 75)
        throw Error("The source returned a page instead of an EPUB file.");
      const [{ default: ePub }, { default: JSZip }] = await Promise.all([
        import("epubjs"),
        import("jszip"),
      ]);
      const zip = await JSZip.loadAsync(buffer);
      // Inspect ZIP headers before decompression to reject oversized archives.
      const files = Object.values(zip.files);
      const expanded = files.reduce(
        (sum, file) =>
          sum +
          Number(
            (file as unknown as { _data?: { uncompressedSize?: number } })._data
              ?.uncompressedSize || 0,
          ),
        0,
      );
      if (files.length > 10000 || expanded > 150 * 1024 * 1024)
        throw Error(
          "This archive exceeds browser reading limits. Please download it instead.",
        );
      if (!active || controller.signal.aborted) return;
      epub = ePub();
      await epub.open(buffer.buffer, "binary");
      await epub.ready;
      if (!active || controller.signal.aborted) {
        epub.destroy();
        return;
      }
      const view = epub.renderTo(viewport.current!, {
        width: "100%",
        height: "100%",
        spread: "auto",
        minSpreadWidth: 860,
        flow: scroll ? "scrolled-doc" : "paginated",
        allowScriptedContent: false,
      });
      rendition.current = view;
      for (const [name, colors] of Object.entries(PAPERS))
        view.themes.register(name, {
          body: {
            background: `${colors.page} !important`,
            color: `${colors.ink} !important`,
            "font-family": "Literata,Georgia,serif !important",
            "line-height": "1.65 !important",
          },
          "p,li,blockquote,h1,h2,h3,h4,span,div": {
            color: "inherit !important",
            "background-color": "transparent !important",
          },
          a: { color: `${colors.link} !important` },
          "img,svg": { "max-width": "100% !important" },
        });
      view.themes.select(paper);
      view.themes.fontSize(`${font}%`);
      view.hooks.content.register((contents: { document: Document }) => {
        const doc = contents.document;
        doc
          .querySelectorAll("script,form,object,embed,iframe")
          .forEach((node) => node.remove());
        doc.querySelectorAll("*").forEach((node) =>
          Array.from(node.attributes).forEach((attr) => {
            if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
          }),
        );
        doc.addEventListener("keydown", (event) => {
          if (event.key === "ArrowRight") {
            event.preventDefault();
            void view.next();
          }
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            void view.prev();
          }
          if (event.key === "Escape") onClose();
        });
      });
      view.on(
        "relocated",
        (value: {
          start: {
            cfi: string;
            index: number;
            displayed: { page: number; total: number };
          };
          atEnd?: boolean;
        }) => {
          if (!active || controller.signal.aborted) return;
          // Sections are treated as equal lengths, which is close enough for a progress ribbon.
          const { index, displayed } = value.start;
          const sections =
            (epub?.spine as unknown as { length?: number })?.length || 1;
          const done = value.atEnd
            ? 100
            : Math.min(
                99,
                Math.round(
                  ((index + (displayed.page - 1) / (displayed.total || 1)) /
                    sections) *
                    100,
                ),
              );
          setPercent(done);
          saveBookmark(book, done);
          report.current(done);
          try {
            localStorage.setItem(progressKey, value.start.cfi);
          } catch {
            /* Reading works without storage. */
          }
        },
      );
      view.on("displayError", () => {
        if (active)
          setError(
            "This section could not be rendered. Try another section or download the EPUB.",
          );
      });
      const nav = await epub.loaded.navigation;
      if (active)
        setNavigation(
          nav.toc.map((item) => ({
            label: item.label.trim(),
            href: item.href,
          })),
        );
      let saved: string | undefined;
      try {
        saved = localStorage.getItem(progressKey) || undefined;
      } catch {
        /* Optional progress. */
      }
      await view.display(saved).catch(() => view.display());
      if (active) setLoading(false);
      clearTimeout(timeout);
    }
    const aborted = new Promise<never>((_, reject) =>
      controller.signal.addEventListener(
        "abort",
        () => reject(new DOMException("Reading canceled", "AbortError")),
        { once: true },
      ),
    );
    void Promise.race([open(), aborted]).catch((e) => {
      if (active) {
        setLoading(false);
        setError(
          e.name === "AbortError"
            ? "The source took too long to respond. Try downloading the file."
            : "Unable to open this edition. " +
                e.message +
                " The source may block cross-origin reading.",
        );
      }
    });
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
      rendition.current = null;
      epub?.destroy();
    };
  }, [book.id, format, progressKey, onClose]);
  useEffect(() => {
    // Refit the pages when the room panel takes space beside the book.
    const box = viewport.current;
    if (!box || format !== "EPUB" || loading) return;
    let width = box.clientWidth;
    const observer = new ResizeObserver(() => {
      if (!box.clientWidth || Math.abs(box.clientWidth - width) < 2) return;
      width = box.clientWidth;
      const style = getComputedStyle(box);
      rendition.current?.resize(
        width,
        box.clientHeight -
          parseFloat(style.paddingTop) -
          parseFloat(style.paddingBottom),
      );
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [format, loading]);
  useEffect(() => {
    if (format !== "EPUB") return;
    const turn = (event: KeyboardEvent) => {
      if (
        ["SELECT", "INPUT", "TEXTAREA"].includes(
          (event.target as HTMLElement).tagName,
        )
      )
        return;
      if (event.key === "ArrowRight") move("next");
      if (event.key === "ArrowLeft") move("prev");
    };
    window.addEventListener("keydown", turn);
    return () => window.removeEventListener("keydown", turn);
  }, [format]);
  function move(direction: "next" | "prev") {
    void rendition.current?.[direction]().catch(() =>
      setError("Could not navigate this section."),
    );
  }
  const turnable = format === "EPUB" && !error;
  return (
    <dialog
      ref={dialog}
      className={`reader-dialog reader-${format === "PDF" ? "paper" : paper}`}
      aria-labelledby="reader-title"
      onCancel={onClose}
    >
      <div className="reader-header">
        <button className="icon-button" onClick={onClose} aria-label="Close book">
          <X size={22} />
        </button>
        <h2 id="reader-title">{book.title}</h2>
        <button
          className="room-toggle"
          aria-expanded={talking}
          onClick={() => setTalking(!talking)}
        >
          <MessageCircle size={18} />
          Room{others > 0 && <span className="room-count">{others}</span>}
        </button>
        <div className="reader-tools">
          {format === "EPUB" && (
            <>
              <select
                aria-label="Table of contents"
                value=""
                disabled={!navigation.length}
                onChange={(event) => {
                  void rendition.current
                    ?.display(event.target.value)
                    .catch(() => setError("Section unavailable."));
                }}
              >
                <option value="" disabled>
                  Contents
                </option>
                {navigation.map((item) => (
                  <option key={item.href} value={item.href}>
                    {item.label}
                  </option>
                ))}
              </select>
              <div className="papers" role="group" aria-label="Page colour">
                {(Object.keys(PAPERS) as Paper[]).map((name) => (
                  <button
                    key={name}
                    className="paper-swatch"
                    style={{ background: PAPERS[name].page }}
                    aria-label={PAPERS[name].label}
                    aria-pressed={paper === name}
                    onClick={() => {
                      update({ paper: name });
                      rendition.current?.themes.select(name);
                    }}
                  />
                ))}
              </div>
              <button
                className="icon-button type-small"
                disabled={font <= 80}
                aria-label="Decrease text size"
                onClick={() => {
                  update({ font: font - 10 });
                  rendition.current?.themes.fontSize(`${font - 10}%`);
                }}
              >
                A
              </button>
              <button
                className="icon-button type-large"
                disabled={font >= 180}
                aria-label="Increase text size"
                onClick={() => {
                  update({ font: font + 10 });
                  rendition.current?.themes.fontSize(`${font + 10}%`);
                }}
              >
                A
              </button>
              <button
                className="reader-mode"
                onClick={() => {
                  update({ scroll: !scroll });
                  rendition.current?.flow(
                    scroll ? "paginated" : "scrolled-doc",
                  );
                }}
              >
                {scroll ? "Turn pages" : "Scroll"}
              </button>
            </>
          )}
          <a
            className="icon-button"
            aria-label={`Download ${format}`}
            href={`/api/books/${book.id}/download?format=${format}`}
          >
            <ArrowDownToLine size={20} />
          </a>
        </div>
      </div>
      {loading && (
        <p role="status" className="reader-status">
          Opening your book…
        </p>
      )}
      {error && (
        <p role="alert" className="reader-status error">
          {error}
        </p>
      )}
      <div className="reader-body">
      {format === "PDF" ? (
        source && (
          <iframe
            className="pdf-reader"
            src={source.split("#")[0] + "#view=FitH"}
            title={`${book.title} PDF reader`}
            referrerPolicy="no-referrer"
          />
        )
      ) : (
        <div className="reader-stage">
          <button
            className="turn"
            disabled={loading || !turnable}
            aria-label="Previous page"
            onClick={() => move("prev")}
          >
            <ChevronLeft size={28} />
          </button>
          <div
            className={scroll ? "epub-reader scrolling" : "epub-reader"}
            ref={viewport}
          />
          <button
            className="turn"
            disabled={loading || !turnable}
            aria-label="Next page"
            onClick={() => move("next")}
          >
            <ChevronRight size={28} />
          </button>
        </div>
      )}
        {talking && <aside className="reader-room">{room}</aside>}
      </div>
      <div className="reader-footer">
        {format === "EPUB" ? (
          <>
            <progress max={100} value={percent ?? 0} aria-label="Book progress" />
            <span>
              {percent === null ? "" : `${percent}% read. `}
              Your place is saved on this device.
            </span>
          </>
        ) : (
          <span>
            Page scans not showing? Use the download button and open the file on
            your device.
          </span>
        )}
      </div>
    </dialog>
  );
}

import { useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Bookmark } from "../bookmarks";
import type { Book } from "../types";
import { authorName } from "../books";
import { Cover } from "./Cover";
function Row({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  const row = useRef<HTMLUListElement>(null);
  const move = (direction: number) =>
    row.current?.scrollBy({
      left: direction * row.current.clientWidth * 0.8,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  return (
    <section className="shelf" aria-label={title}>
      <div className="shelf-heading">
        <h2>{title}</h2>
        {count > 6 && <div className="shelf-arrows">
          <button
            className="icon-button"
            aria-label={`Scroll ${title} back`}
            onClick={() => move(-1)}
          >
            <ChevronLeft size={20} />
          </button>
          <button
            className="icon-button"
            aria-label={`Scroll ${title} forward`}
            onClick={() => move(1)}
          >
            <ChevronRight size={20} />
          </button>
        </div>}
      </div>
      <div className="shelf-board">
        <ul ref={row}>{children}</ul>
      </div>
    </section>
  );
}
export function Shelf({
  title,
  books,
  priority,
  readers,
}: {
  title: string;
  books: Book[];
  readers?: Record<string, number>;
  priority?: boolean;
}) {
  return (
    <Row title={title} count={books.length}>
      {books.map((book) => (
        <li key={book.id}>
          <Link to={`/book/${book.id}${readers ? "#room" : ""}`}>
            <Cover book={book} priority={priority} />
            <span className="shelf-title">{book.title}</span>
            <span className="shelf-author">
              {readers ? `${readers[book.id]} reading now` : authorName(book.author)}
            </span>
          </Link>
        </li>
      ))}
    </Row>
  );
}
export function ReadingShelf({
  items,
  onRemove,
}: {
  items: Bookmark[];
  onRemove: (id: string) => void;
}) {
  return (
    <Row title="Continue reading" count={items.length}>
      {items.map(({ book, percent }) => (
        <li key={book.id}>
          <Link to={`/book/${book.id}?read=1`}>
            <Cover book={book} priority />
            <span className="ribbon" aria-hidden="true" />
            <span className="shelf-title">{book.title}</span>
            <span className="shelf-author">
              {percent ? `${percent}% read` : "Just started"}
            </span>
          </Link>
          <button
            className="shelf-remove"
            aria-label={`Remove ${book.title} from continue reading`}
            onClick={() => onRemove(book.id)}
          >
            <X size={14} />
          </button>
        </li>
      ))}
    </Row>
  );
}

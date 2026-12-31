import { useState } from "react";
import type { Book } from "../types";
import { authorName } from "../books";
import { coverSources } from "../covers";
export function Cover({
  book,
  priority = false,
}: {
  book: Pick<Book, "id" | "title" | "author" | "coverUrl" | "sourceUrl">;
  priority?: boolean;
}) {
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const source = coverSources(book).find((url) => !failedUrls.includes(url));
  const hash = Array.from(book.id).reduce(
    (value, letter) => Math.imul(value ^ letter.charCodeAt(0), 16777619) >>> 0,
    2166136261,
  );
  const cloth = (hash >>> 8) % 6;
  // The cloth binding sits underneath, so a slow or missing scan still looks like a book.
  return (
    <div className={`cover cloth-${cloth}`} aria-hidden="true">
      <div className="binding">
        <span className="binding-title">{book.title}</span>
        <span className="binding-author">{authorName(book.author)}</span>
      </div>
      {source && (
        <img
          key={source}
          className={loaded ? "loaded" : ""}
          src={source}
          alt=""
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => setFailedUrls((previous) => [...previous, source])}
        />
      )}
    </div>
  );
}

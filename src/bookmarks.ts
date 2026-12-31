import type { Book } from "./types";
// Books in progress, kept only in this browser.
const KEY = "shelfchat.shelf.v1";
const LIMIT = 24;
export type Bookmark = {
  book: Pick<Book, "id" | "title" | "author" | "coverUrl" | "sourceUrl">;
  percent: number | null;
  at: number;
};
export function readBookmarks(): Bookmark[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(value)
      ? value.filter(
          (item) =>
            typeof item?.book?.id === "string" &&
            typeof item.book.title === "string" &&
            typeof item.book.author === "string",
        )
      : [];
  } catch {
    return [];
  }
}
function write(items: Bookmark[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items.slice(0, LIMIT)));
  } catch {
    /* Reading works without storage. */
  }
}
export function saveBookmark(book: Book, percent: number | null) {
  const items = readBookmarks();
  const previous = items.find((item) => item.book.id === book.id);
  const { id, title, author, coverUrl, sourceUrl } = book;
  write([
    {
      book: { id, title, author, coverUrl, sourceUrl },
      percent: percent ?? previous?.percent ?? null,
      at: Date.now(),
    },
    ...items.filter((item) => item.book.id !== id),
  ]);
}
export function removeBookmark(id: string): Bookmark[] {
  const items = readBookmarks().filter((item) => item.book.id !== id);
  write(items);
  return items;
}
export function restoreBookmark(item: Bookmark): Bookmark[] {
  const items = [
    ...readBookmarks().filter((other) => other.book.id !== item.book.id),
    item,
  ].sort((a, b) => b.at - a.at);
  write(items);
  return items;
}

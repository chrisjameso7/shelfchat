import type { Book } from "./types";
export function editions(book: Book): Record<string, { size: number }> {
  if (book.availability === "discovery" || !book.format) return {};
  return book.editions && Object.keys(book.editions).length
    ? book.editions
    : { [book.format]: { size: book.size } };
}
export const formats = (book: Book) => Object.keys(editions(book));

// EPUB reflows like a real page, but scanned books only have machine-read EPUBs,
// so prefer the page scans there unless the PDF is too heavy to open comfortably.
export function readingFormat(book: Book): string | null {
  const files = editions(book);
  if (!files.EPUB) return files.PDF ? "PDF" : null;
  const scanned = book.id.startsWith("ia-");
  return scanned && files.PDF && files.PDF.size < 25 * 1024 * 1024
    ? "PDF"
    : "EPUB";
}

// Catalogue records file authors as "Shelley, Mary Wollstonecraft, 1797-1851; Other, Name".
export function authorName(value: string): string {
  const people = value.split(";").map((part) => part.trim()).filter(Boolean);
  if (!people.length) return value;
  const [family, given] = people[0]
    .replace(/\([^)]*\)/g, "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/\d/.test(part));
  // "Marcus Aurelius, Emperor of Rome" is a title, not a given name.
  const titled = /^(emperor|king|queen|saint|pope|duke|baron)\b/i.test(given || "");
  const name = !given || titled
    ? family || people[0]
    : given.includes(family)
      ? given
      : `${given} ${family}`;
  return people.length > 1 ? `${name} and others` : name;
}

export function blurb(description: string) {
  const generated = /\(This is an automatically generated summary\.?\)?\s*$/i;
  return {
    text: description.replace(/^Summary:\s*/i, "").replace(generated, "").trim(),
    generated: generated.test(description),
  };
}

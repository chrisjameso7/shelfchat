// Editorial shelves. The API drops any title that is hidden or has no readable edition.
export const SHELVES = [
  {
    id: "favourites",
    title: "Everyone’s favourites",
    ids: ["pride-prejudice", "pg-64317", "pg-345", "pg-1661", "pg-11", "pg-84", "pg-514", "pg-1184", "pg-45", "pg-1260", "pg-98", "dorian-gray", "pg-768", "pg-2701", "pg-46", "pg-2554"],
  },
  {
    id: "love-stories",
    title: "Love stories",
    ids: ["pg-158", "pg-161", "pg-105", "pg-67979", "pg-16389", "pg-2641", "pg-4276", "pg-541", "pg-1399", "pg-110", "pg-2413", "pg-394"],
  },
  {
    id: "after-dark",
    title: "After dark",
    ids: ["strange-case", "pg-10007", "pg-175", "pg-8492", "pg-583", "pg-41", "pg-932", "pg-209", "pg-1952", "pg-159", "metamorphosis", "pg-1188"],
  },
  {
    id: "whodunit",
    title: "Whodunit",
    ids: ["pg-155", "pg-2852", "pg-204", "pg-6133", "pg-558", "pg-244", "pg-108", "pg-170", "pg-223", "pg-1872"],
  },
  {
    id: "other-worlds",
    title: "Other worlds",
    ids: ["pg-35", "pg-36", "pg-5230", "pg-62", "pg-139", "pg-164", "pg-18857", "pg-83", "pg-55", "pg-16", "pg-778", "pg-708"],
  },
  {
    id: "far-from-home",
    title: "Far from home",
    ids: ["pg-120", "pg-1257", "pg-215", "pg-236", "pg-60", "pg-996", "pg-829", "pg-74", "pg-76", "pg-82", "pg-1259", "pg-2226"],
  },
  {
    id: "growing-up",
    title: "Growing up",
    ids: ["pg-113", "pg-146", "pg-1448", "pg-1450", "pg-157", "pg-1400", "pg-47", "pg-1874", "pg-271"],
  },
  {
    id: "one-sitting",
    title: "Finish in one sitting",
    ids: ["pg-7256", "pg-219", "pg-4517", "pg-160", "pg-2148", "pg-1732", "pg-2518", "pg-844"],
  },
];
export const FEATURED_IDS = [...new Set(SHELVES.flatMap((shelf) => shelf.ids))];
export function fillShelves(books) {
  const byId = new Map(books.map((book) => [book.id, book]));
  return SHELVES.map(({ ids, ...shelf }) => ({
    ...shelf,
    books: ids.map((id) => byId.get(id)).filter(Boolean),
  })).filter((shelf) => shelf.books.length);
}

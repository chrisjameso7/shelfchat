// Editorial shelves. The API drops any title that is hidden or has no readable edition.
export const SHELVES = [
  {
    id: "start-here",
    title: "Start here",
    ids: ["pride-prejudice", "pg-84", "pg-1661", "pg-35688", "pg-35", "pg-120", "pg-2701", "pg-1184", "pg-46", "pg-1260", "pg-55", "pg-16"],
  },
  {
    id: "after-dark",
    title: "After dark",
    ids: ["pg-345", "strange-case", "dorian-gray", "pg-768", "pg-209", "pg-10007", "metamorphosis", "pg-1952", "pg-932", "pg-696", "pg-175", "pg-10150"],
  },
  {
    id: "affairs-of-the-heart",
    title: "Affairs of the heart",
    ids: ["pg-161", "pg-158", "pg-105", "pg-1399", "pg-2641", "pg-145", "pg-541", "pg-9911", "pg-2413", "pg-1400", "pg-110", "pg-121"],
  },
  {
    id: "far-from-home",
    title: "Far from home",
    ids: ["pg-164", "pg-103", "pg-36", "pg-996", "pg-219", "pg-215", "pg-18857", "pg-521", "pg-829", "pg-1727", "pg-139", "pg-1257"],
  },
  {
    id: "to-think-with",
    title: "To think with",
    ids: ["meditations", "walden", "beyond-good", "leaves-grass", "pg-1497", "pg-132", "pg-1232", "pg-1656", "pg-3207", "pg-16643", "pg-5827", "pg-997"],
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

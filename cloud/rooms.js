import { randomUUID } from "node:crypto";
import { noteInput } from "../server/validation.js";
import { ownerHash } from "./ownership.js";
// Rooms are public and polled. A reader counts as present for this long after a heartbeat.
export const PRESENT_SECONDS = 50;
export const ROOM_SIZE = 80;
const UUID = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const invalid = (message) => Object.assign(Error(message), { status: 400 });
const percentOf = (value) =>
  Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
export function pulseInput(body) {
  const after = body?.after ?? 0;
  if (!Number.isSafeInteger(after) || after < 0) throw invalid("Invalid room position.");
  if (body.visitor !== undefined && !UUID.test(body.visitor)) throw invalid("Invalid visitor.");
  return {
    after,
    visitor: body.visitor || null,
    leaving: body.leaving === true,
    // Names appear only for readers who joined the room; everyone else is counted, not named.
    handle: body.handle ? noteInput({ handle: body.handle, text: "-" }).handle : null,
    percent: percentOf(body.percent),
  };
}
export function messageInput(body) {
  const { handle, text } = noteInput(body || {});
  if (text.length > 500) throw invalid("Keep messages to 500 characters.");
  if (/https?:\/\/|www\.|\b[\w-]+\.(com|net|org|app|io|me|co|ly|gg)\b/i.test(text))
    throw invalid("Links are not allowed in rooms.");
  return {
    handle,
    text,
    percent: percentOf(body.percent),
    id: UUID.test(body.requestId || "") ? body.requestId.toLowerCase() : randomUUID(),
  };
}
const MESSAGE = `seq::float8 AS seq,id,handle,text,percent,created_at AS "createdAt"`;
export async function roomPulse(sql, bookId, input) {
  const { after, visitor, leaving, handle, percent } = pulseInput(input);
  const heartbeat = !visitor
    ? sql.query("SELECT 1", [])
    : leaving
      ? sql.query("UPDATE shelfchat_room_presence SET seen_at=now()-interval '10 minutes' WHERE book_id=$1 AND visitor=$2", [bookId, visitor])
      : sql.query(
          `INSERT INTO shelfchat_room_presence(book_id,visitor,handle,percent) SELECT id,$2,$3,$4 FROM shelfchat_books WHERE id=$1 AND NOT is_hidden
 ON CONFLICT(book_id,visitor) DO UPDATE SET handle=excluded.handle,percent=excluded.percent,seen_at=now()`,
          [bookId, visitor, handle, percent],
        );
  const [, here, week, messages, live] = await sql.transaction([
    heartbeat,
    sql.query(
      `SELECT handle,percent FROM shelfchat_room_presence WHERE book_id=$1 AND seen_at>now()-interval '${PRESENT_SECONDS} seconds' AND visitor IS DISTINCT FROM $2::uuid ORDER BY handle NULLS LAST LIMIT 200`,
      [bookId, visitor],
    ),
    sql.query("SELECT count(*)::integer AS count FROM shelfchat_room_presence WHERE book_id=$1 AND seen_at>now()-interval '7 days'", [bookId]),
    sql.query(
      `SELECT * FROM (SELECT ${MESSAGE} FROM shelfchat_room_messages WHERE book_id=$1 AND hidden_at IS NULL AND seq>$2 ORDER BY shelfchat_room_messages.seq DESC LIMIT ${ROOM_SIZE}) m ORDER BY seq`,
      [bookId, after],
    ),
    // Lets open rooms drop messages that were deleted or hidden since the last poll.
    sql.query(
      `SELECT coalesce(array_agg(seq::float8),'{}') AS seqs FROM (SELECT seq FROM shelfchat_room_messages WHERE book_id=$1 AND hidden_at IS NULL ORDER BY seq DESC LIMIT ${ROOM_SIZE}) m`,
      [bookId],
    ),
  ]);
  return { others: here, week: week[0].count, messages, live: live[0].seqs };
}
export async function postMessage(sql, bookId, body, ownerKey) {
  const m = messageInput(body);
  const [row] = await sql.query(
    `INSERT INTO shelfchat_room_messages(id,book_id,handle,text,percent,owner_hash) SELECT $1,id,$3,$4,$5,$6 FROM shelfchat_books WHERE id=$2 AND NOT is_hidden
 ON CONFLICT(id) DO UPDATE SET id=excluded.id WHERE shelfchat_room_messages.book_id=excluded.book_id AND shelfchat_room_messages.handle=excluded.handle AND shelfchat_room_messages.text=excluded.text
 RETURNING ${MESSAGE}`,
    [m.id, bookId, m.handle, m.text, m.percent, ownerHash(ownerKey, m.id)],
  );
  if (!row) throw Object.assign(Error("This room is not available."), { status: 404 });
  return { message: row };
}
export const liveBooks = (sql, columns) =>
  sql.query(
    `SELECT ${columns},p.readers FROM (SELECT book_id,count(*)::integer AS readers FROM shelfchat_room_presence WHERE seen_at>now()-interval '${PRESENT_SECONDS} seconds' GROUP BY book_id ORDER BY readers DESC,book_id LIMIT 12) p JOIN shelfchat_books ON id=p.book_id WHERE NOT is_hidden ORDER BY p.readers DESC,id`,
    [],
  );

import { createHash } from "node:crypto";
// Each browser holds one private key. Only a hash tied to a single post is stored,
// so a post can be deleted by its writer but two posts cannot be linked to one person.
export function ownerHash(key, postId) {
  return typeof key === "string" && /^[a-f0-9]{64}$/.test(key)
    ? createHash("sha256").update(`${key}:${postId.toLowerCase()}`).digest("hex")
    : null;
}
export const DELETE_POST = {
  notes: "DELETE FROM shelfchat_notes WHERE id=$1 AND owner_hash=$2 RETURNING id",
  margins: "DELETE FROM shelfchat_margins WHERE id=$1 AND owner_hash=$2 RETURNING id",
  messages: "DELETE FROM shelfchat_room_messages WHERE id=$1 AND owner_hash=$2 RETURNING id",
};
export function deletablePost(route) {
  const match = route.match(
    /^(notes|margins|messages)\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i,
  );
  return match && { kind: match[1], id: match[2].toLowerCase() };
}
export async function deleteOwnPost(sql, { kind, id }, key) {
  const hash = ownerHash(key, id);
  const rows = hash ? await sql.query(DELETE_POST[kind], [id, hash]) : [];
  if (!rows.length)
    throw Object.assign(
      Error("Only the browser that wrote this post can delete it."),
      { status: 404 },
    );
  return { deleted: true };
}

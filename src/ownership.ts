import { api } from "./api";
export type PostKind = "notes" | "margins" | "messages";
const KEY = "shelfchat.owner.v1";
const MINE = "shelfchat.mine.v1";
export function ownerHeaders(): Record<string, string> {
  try {
    let key = localStorage.getItem(KEY) || "";
    if (!/^[a-f0-9]{64}$/.test(key)) {
      key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      localStorage.setItem(KEY, key);
    }
    return { "x-shelfchat-owner": key };
  } catch {
    return {}; // Without storage the post still works; it just cannot be deleted later.
  }
}
function mine(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(MINE) || "[]");
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}
export const isMine = (id: string) => mine().includes(id);
export function rememberPost(id: string) {
  try {
    localStorage.setItem(
      MINE,
      JSON.stringify([...new Set([...mine(), id])].slice(-500)),
    );
  } catch {
    /* Deleting needs browser storage. */
  }
}
export const deletePost = (kind: PostKind, id: string) =>
  api(`/${kind}/${id}`, {
    method: "DELETE",
    headers: ownerHeaders(),
    quiet: kind === "messages",
  });

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { deletePost, isMine, type PostKind } from "../ownership";
export function DeleteButton({
  kind,
  id,
  onDeleted,
}: {
  kind: PostKind;
  id: string;
  onDeleted: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!isMine(id)) return null;
  async function remove() {
    setBusy(true);
    setError("");
    try {
      await deletePost(kind, id);
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <span className="delete-post">
      {asking ? (
        <>
          Delete this for everyone?
          <button className="text-link" disabled={busy} onClick={remove}>
            {busy ? "Deleting…" : "Delete"}
          </button>
          <button
            className="report-button"
            disabled={busy}
            onClick={() => setAsking(false)}
          >
            Keep it
          </button>
        </>
      ) : (
        <button className="report-button" onClick={() => setAsking(true)}>
          <Trash2 size={13} />
          Delete
        </button>
      )}
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

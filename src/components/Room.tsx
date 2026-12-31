import { useEffect, useRef, useState, type FormEvent } from "react";
import { SendHorizontal } from "lucide-react";
import type { Identity } from "../types";
import type { RoomMessage, RoomReader, RoomState } from "../room";
import { DeleteButton } from "./DeleteButton";
import { ReportButton } from "./ReportButton";
const place = (percent: number | null) =>
  percent === null ? "" : percent === 0 ? "just started" : percent >= 100 ? "finished" : `${percent}% in`;
function Present({ others }: { others: RoomReader[] }) {
  const named = others.filter((reader) => reader.handle);
  const quiet = others.length - named.length;
  if (!others.length) return null;
  return (
    <ul className="room-readers" aria-label="Readers here now">
      {named.slice(0, 12).map((reader, index) => (
        <li key={reader.handle! + index}>
          <strong>@{reader.handle}</strong> {place(reader.percent)}
        </li>
      ))}
      {quiet + Math.max(0, named.length - 12) > 0 && (
        <li>
          {quiet + Math.max(0, named.length - 12)}{" "}
          {named.length ? "more reading" : "reading quietly"}
        </li>
      )}
    </ul>
  );
}
function Message({
  message,
  ahead,
  onDeleted,
}: {
  message: RoomMessage;
  ahead: boolean;
  onDeleted: () => void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <li className="room-message">
      <div className="note-heading">
        <strong>@{message.handle}</strong>
        <span className="room-place">{place(message.percent)}</span>
        <time dateTime={message.createdAt}>
          {new Date(message.createdAt).toLocaleString([], {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
      {ahead && !shown ? (
        <button className="text-link" onClick={() => setShown(true)}>
          Further on than you. Show anyway
        </button>
      ) : (
        <p>{message.text}</p>
      )}
      <div className="room-message-tools">
        <DeleteButton kind="messages" id={message.id} onDeleted={onDeleted} />
        <ReportButton kind="message" targetId={message.id} />
      </div>
    </li>
  );
}
export function Room({
  room,
  identity,
  chooseIdentity,
  percent,
}: {
  room: RoomState;
  identity: Identity | null;
  chooseIdentity: () => void;
  percent: number | null;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const pinned = useRef(true);
  const last = room.messages[room.messages.length - 1]?.seq;
  useEffect(() => {
    if (pinned.current && list.current)
      list.current.scrollTop = list.current.scrollHeight;
  }, [last]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true);
    setError("");
    try {
      pinned.current = true;
      await room.send(text.trim(), (requestId.current ||= crypto.randomUUID()));
      requestId.current = null;
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="room">
      <Present others={room.others} />
      <ul
        className="room-messages"
        ref={list}
        tabIndex={0}
        aria-label="Room messages"
        aria-live="polite"
        onScroll={(event) => {
          const el = event.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {room.messages.map((message) => (
          <Message
            key={message.seq}
            message={message}
            ahead={
              percent !== null &&
              message.percent !== null &&
              message.percent > percent + 3
            }
            onDeleted={() => room.forget(message.seq)}
          />
        ))}
        {room.ready && !room.messages.length && (
          <li className="room-empty">
            Nobody has spoken here yet. Say something and it will be waiting for
            the next reader.
          </li>
        )}
      </ul>
      {!identity || !room.joined ? (
        <button
          className="primary"
          onClick={() => {
            if (!identity) chooseIdentity();
            else room.setJoined(true);
          }}
        >
          {identity ? `Join as @${identity.handle}` : "Pick a name to join"}
        </button>
      ) : (
        <form className="room-form" onSubmit={submit}>
          <input
            aria-label="Message the room"
            value={text}
            maxLength={500}
            placeholder="Message everyone reading this"
            onChange={(event) => {
              setText(event.target.value);
              requestId.current = null;
            }}
          />
          <button
            className="primary"
            aria-label="Send"
            disabled={busy || !text.trim()}
          >
            <SendHorizontal size={18} />
          </button>
        </form>
      )}
      {(error || room.offline) && (
        <p className="error" role="alert">
          {error || "Connection lost. Trying again."}
        </p>
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { ownerHeaders, rememberPost } from "./ownership";
import type { Identity } from "./types";
export type RoomMessage = {
  seq: number;
  id: string;
  handle: string;
  text: string;
  percent: number | null;
  createdAt: string;
};
export type RoomReader = { handle: string | null; percent: number | null };
type Pulse = {
  others: RoomReader[];
  week: number;
  messages: RoomMessage[];
  live: number[];
};
function visitorId() {
  try {
    const saved = sessionStorage.getItem("shelfchat.visitor");
    if (saved) return saved;
    const id = crypto.randomUUID();
    sessionStorage.setItem("shelfchat.visitor", id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}
// One poll serves both the book page and the open reader.
export function useRoom(
  bookId: string | undefined,
  { reading, percent, identity }: {
    reading: boolean;
    percent: number | null;
    identity: Identity | null;
  },
) {
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [others, setOthers] = useState<RoomReader[]>([]);
  const [week, setWeek] = useState(0);
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);
  const [joined, setJoined] = useState(false);
  const present = reading || joined;
  const latest = useRef({ percent, handle: "" });
  latest.current = { percent, handle: (joined && identity?.handle) || "" };
  const after = useRef(0);
  const lastTalk = useRef(Date.now());
  const visitor = useRef("");
  visitor.current ||= visitorId();
  const merge = useCallback((incoming: RoomMessage[], live?: number[]) => {
    if (incoming.length) {
      after.current = Math.max(after.current, ...incoming.map((m) => m.seq));
      lastTalk.current = Date.now();
    }
    setMessages((old) => {
      const known = new Map([...old, ...incoming].map((m) => [m.seq, m]));
      const keep = live && new Set([...live, ...incoming.map((m) => m.seq)]);
      return [...known.values()]
        .filter((m) => !keep || keep.has(m.seq))
        .sort((a, b) => a.seq - b.seq);
    });
  }, []);
  useEffect(() => {
    setMessages([]);
    setOthers([]);
    setWeek(0);
    setReady(false);
    setJoined(false);
    after.current = 0;
  }, [bookId]);
  useEffect(() => {
    if (!bookId) return;
    let active = true;
    let timer: number | undefined;
    const controller = new AbortController();
    const path = `/books/${encodeURIComponent(bookId)}/room`;
    async function pulse() {
      clearTimeout(timer);
      if (document.visibilityState === "visible") {
        // Messages sent while a poll is in flight must not be dropped by its older list.
        const from = after.current;
        try {
          const result = await api<Pulse>(path, {
            method: "POST",
            quiet: true,
            signal: controller.signal,
            body: JSON.stringify({
              after: from,
              ...(present && {
                visitor: visitor.current,
                percent: latest.current.percent,
                ...(latest.current.handle && { handle: latest.current.handle }),
              }),
            }),
          });
          if (!active) return;
          merge(result.messages, after.current === from ? result.live : undefined);
          setOthers(result.others);
          setWeek(result.week);
          setReady(true);
          setOffline(false);
        } catch {
          if (!active) return;
          setOffline(true);
        }
      }
      const quietRoom = Date.now() - lastTalk.current > 120000;
      timer = window.setTimeout(
        pulse,
        !joined ? 15000 : quietRoom ? 9000 : 3500,
      );
    }
    void pulse();
    const wake = () => {
      if (document.visibilityState === "visible") void pulse();
    };
    const leave = () => {
      if (present)
        void fetch("/api" + path, {
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visitor: visitor.current, leaving: true }),
        }).catch(() => {});
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pagehide", leave);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [bookId, present, joined, identity?.handle, merge]);
  const send = useCallback(
    async (text: string, requestId: string) => {
      const { message } = await api<{ message: RoomMessage }>(
        `/books/${encodeURIComponent(bookId!)}/room/messages`,
        {
          method: "POST",
          quiet: true,
          headers: ownerHeaders(),
          body: JSON.stringify({
            handle: identity!.handle,
            text,
            requestId,
            percent: latest.current.percent,
          }),
        },
      );
      rememberPost(message.id);
      lastTalk.current = Date.now();
      setMessages((old) =>
        old.some((m) => m.seq === message.seq) ? old : [...old, message],
      );
    },
    [bookId, identity],
  );
  const forget = useCallback(
    (seq: number) => setMessages((old) => old.filter((m) => m.seq !== seq)),
    [],
  );
  return { messages, others, week, ready, offline, joined, setJoined, send, forget };
}
export type RoomState = ReturnType<typeof useRoom>;

import { useEffect, useRef } from "react";

import {
  dropText,
  forgetSaved,
  isTextConflict,
  keepOver,
  keepText,
  type ReadText,
  type SaveText,
  saveKeptText,
  serverText,
  useKeptTextStore,
} from "./keptText";

const SAVE_DELAY_MS = 600;

/**
 * A field over `keptText`. `received` is what the server last sent, `read` asks it again; a refused
 * `save` keeps the text.
 */
export function useKeptText(key: string, received: string, save: SaveText, read: ReadText) {
  const draft = useKeptTextStore((state) => state.drafts[key]);
  const error = useKeptTextStore((state) => state.errors[key]) ?? null;
  const saved = useKeptTextStore((state) => state.saved[key]);
  const known = serverText(saved, received);
  const conflict = isTextConflict(key, draft, known);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const server = useRef({ save, read });

  const flush = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    return saveKeptText(key, server.current.save, server.current.read);
  };

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- sends what an earlier visit could not, and the last words when the page closes before the delay ends
  useEffect(() => {
    const send = () => void saveKeptText(key, server.current.save, server.current.read);
    if (!conflict) send();
    return () => {
      if (timer.current === null) return;
      clearTimeout(timer.current);
      timer.current = null;
      send();
    };
  }, [key, conflict]);

  const isReceived = saved?.text === received;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the server's own text arrives by itself, before or after the answer to its save
  useEffect(() => {
    if (isReceived) forgetSaved(key);
  }, [key, isReceived]);

  return {
    value: draft?.text ?? known,
    error,
    /** Typed here, and not on the server yet. */
    isPending: draft !== undefined,
    /** The server's text changed since this one was typed: the person picks one. */
    conflict: conflict ? known : null,
    onChange: (text: string) => {
      server.current = { save, read };
      keepText(key, known, text);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    flush: () => {
      if (!conflict) void flush();
    },
    keepMine: () => {
      keepOver(key, known);
      void flush();
    },
    takeTheirs: () => dropText(key),
  };
}

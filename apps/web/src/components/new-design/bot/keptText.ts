import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "~/lib/storage";

/** Resolves to why the text was not saved, or null once the server has it. */
export type SaveText = (text: string) => Promise<string | null>;

/** Asks the server for its text now, never from a cache. */
export type ReadText = () => Promise<{ readonly text: string } | { readonly error: string }>;

interface KeptDraft {
  /** What the server had when the typing began. */
  readonly base: string;
  readonly text: string;
  /**
   * It could not be saved, or an earlier visit left it: the server's text may have changed since,
   * so it is read again before this one replaces it.
   */
  readonly held?: boolean;
}

interface KeptTextStore {
  /** What was typed and the server does not have yet, by field. Kept on this device. */
  readonly drafts: Readonly<Record<string, KeptDraft>>;
  readonly errors: Readonly<Record<string, string>>;
  readonly saved: Readonly<Record<string, SavedText>>;
}

/** Saved, but the server may still send one of the texts it was typed `over`. */
interface SavedText {
  readonly over: ReadonlyArray<string>;
  readonly text: string;
}

/**
 * Text that saves itself as it is typed. It stays on this device until the server has it, so
 * leaving the page, closing the app or a server that does not answer loses none of it.
 */
export const useKeptTextStore = create<KeptTextStore>()(
  persist((): KeptTextStore => ({ drafts: {}, errors: {}, saved: {} }), {
    name: "yunoo:kept-text:v1",
    partialize: ({ drafts }) => ({
      drafts: Object.fromEntries(
        Object.entries(drafts).map(([key, draft]) => [key, { ...draft, held: true }]),
      ),
    }),
    storage: createJSONStorage(() =>
      resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
    ),
  }),
);

const without = <Value>(record: Readonly<Record<string, Value>>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));

/** One save at a time by field, so an older text never lands after a newer one. */
const running = new Map<string, Promise<void>>();
/** What was last sent, to tell it from what someone else wrote. */
const sent = new Map<string, string>();

/** What the server has: what it last sent, unless something was saved over it since. */
export const serverText = (saved: SavedText | undefined, received: string) =>
  saved?.over.includes(received) === true ? saved.text : received;

/** `known` is what the server has. */
export function keepText(key: string, known: string, text: string) {
  useKeptTextStore.setState((state) => ({
    drafts: { ...state.drafts, [key]: { base: known, ...state.drafts[key], text } },
  }));
}

/** Keeps the text over what someone else wrote: the person saw `theirs` and chose this one. */
export function keepOver(key: string, theirs: string) {
  useKeptTextStore.setState((state) => {
    const draft = state.drafts[key];
    return draft === undefined
      ? state
      : { drafts: { ...state.drafts, [key]: { ...draft, base: theirs } } };
  });
}

/** Forgets what was typed: the server's own text shows again. */
export function dropText(key: string) {
  useKeptTextStore.setState((state) => ({
    drafts: without(state.drafts, key),
    errors: without(state.errors, key),
    saved: without(state.saved, key),
  }));
}

/** Once the server sent what was saved, whatever it sends is shown. */
export function forgetSaved(key: string) {
  useKeptTextStore.setState((state) => ({ saved: without(state.saved, key) }));
}

/**
 * Sends what is kept until the server has all of it, or refuses. A held text waits for a fresh read,
 * and is not sent over a text it was not typed on.
 */
export function saveKeptText(key: string, save: SaveText, read: ReadText): Promise<void> {
  const current = running.get(key);
  if (current !== undefined) return current;
  const draftNow = () => useKeptTextStore.getState().drafts[key];
  const fail = (error: string) => {
    const left = draftNow();
    if (left === undefined) return;
    useKeptTextStore.setState((state) => ({
      drafts: { ...state.drafts, [key]: { ...left, held: true } },
      errors: { ...state.errors, [key]: error },
    }));
  };
  const send = async () => {
    for (;;) {
      if (draftNow()?.held === true) {
        const answer = await read();
        if ("error" in answer) return fail(answer.error);
        if (isTextConflict(key, draftNow(), answer.text)) return;
      }
      const draft = draftNow();
      if (draft === undefined) return;
      const { base, text } = draft;
      sent.set(key, text);
      useKeptTextStore.setState((state) => ({
        drafts: { ...state.drafts, [key]: { base, text } },
        errors: without(state.errors, key),
      }));
      const error = await save(text);
      if (error !== null) return fail(error);
      const left = draftNow();
      if (left === undefined) return;
      useKeptTextStore.setState((state) => ({
        // Typed on since: what is left is over what was just saved.
        drafts:
          left.text === text
            ? without(state.drafts, key)
            : { ...state.drafts, [key]: { base: text, text: left.text } },
        saved: {
          ...state.saved,
          [key]: { over: [...(state.saved[key]?.over ?? []), base], text },
        },
      }));
      if (left.text === text) return;
    }
  };
  const job = send().finally(() => running.delete(key));
  running.set(key, job);
  return job;
}

/** Someone else changed the server's text under a held one. */
export const isTextConflict = (key: string, draft: KeptDraft | undefined, known: string) =>
  draft?.held === true && draft.base !== known && draft.text !== known && sent.get(key) !== known;

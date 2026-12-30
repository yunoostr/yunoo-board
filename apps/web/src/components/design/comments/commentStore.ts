/**
 * The comments of a design that were not sent yet. They are a message being written, so like one
 * they stay on this device. The one being sent is kept with them: the app can close, or the server
 * restart, before the answer is there, and the very same message then goes again.
 */
import {
  CommandId,
  DesignElementContextRecord,
  EnvironmentId,
  MessageId,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { resolveStorage } from "~/lib/storage";

const STORAGE_KEY = "yunoo:design-comments:v1";
const KEPT_FILES = 100;
/** More would not fit in one message, with what goes along with each. */
export const MOST_COMMENTS = 30;
export const LONGEST_COMMENT = 2_000;

const DesignComment = Schema.Struct({
  id: Schema.String,
  elementId: Schema.String,
  /** Where in the box of the element, in shares of its sides: it stays there when that changes. */
  at: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
  text: Schema.String,
});
export type DesignComment = typeof DesignComment.Type;

/** All of the message. The server does a command once, however often it comes. */
const SentComments = Schema.Struct({
  commandId: CommandId,
  messageId: MessageId,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  botName: Schema.String,
  text: Schema.String,
  records: Schema.Array(DesignElementContextRecord),
  commentIds: Schema.Array(Schema.String),
});
export type SentComments = typeof SentComments.Type;

const FileComments = Schema.Struct({
  comments: Schema.Array(DesignComment),
  sending: Schema.NullOr(SentComments),
});
export type FileComments = typeof FileComments.Type;

/** Oldest first. */
const SavedComments = Schema.Array(Schema.Tuple([Schema.String, FileComments]));
type SavedComments = typeof SavedComments.Type;
const SavedCommentsJson = Schema.fromJsonString(SavedComments);
const decodeSaved = Schema.decodeSync(SavedCommentsJson);
const encodeSaved = Schema.encodeSync(SavedCommentsJson);

const NOTHING: SavedComments = [];
const NO_COMMENTS: FileComments = { comments: [], sending: null };
const storage = resolveStorage(typeof window === "undefined" ? undefined : window.localStorage);

/** What the storage had when `saved` was read from it or written to it. */
let stored: string | null = null;
let saved: SavedComments = NOTHING;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

/** Another window may have written since. A storage that refuses leaves what this window knows. */
function read(): SavedComments {
  try {
    const now = storage.getItem(STORAGE_KEY);
    if (now === stored || now instanceof Promise) return saved;
    stored = now;
    saved = now === null ? NOTHING : decodeSaved(now);
  } catch {
    // Unreadable: written by another version.
  }
  return saved;
}

function write(next: SavedComments) {
  saved = next;
  try {
    const text = encodeSaved(next);
    storage.setItem(STORAGE_KEY, text);
    stored = text;
  } catch {
    // Full or refused: the comments last as long as this window.
  }
  tell();
}

const subscribe = (listener: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

export const readComments = (fileKey: string): FileComments =>
  read().find(([key]) => key === fileKey)?.[1] ?? NO_COMMENTS;

/** `fileKey` names the file and its server. */
export const useFileComments = (fileKey: string): FileComments =>
  useSyncExternalStore(subscribe, () => readComments(fileKey));

/** Works on what is there now, as another window may have left it. Null changes nothing. */
function change(fileKey: string, next: (known: FileComments) => FileComments | null): boolean {
  const changed = next(readComments(fileKey));
  if (changed === null) return false;
  const others = saved.filter(([key]) => key !== fileKey);
  const isEmpty = changed.comments.length === 0 && changed.sending === null;
  write(isEmpty ? others : [...others, [fileKey, changed] as const].slice(-KEPT_FILES));
  return true;
}

/** One that is on its way can no longer change. */
const isFree = ({ comments, sending }: FileComments, id: string) =>
  comments.some((each) => each.id === id) && sending?.commentIds.includes(id) !== true;

/** False when there are too many already. */
export function addComment(fileKey: string, comment: DesignComment): boolean {
  const { comments } = readComments(fileKey);
  if (comments.some(({ id }) => id === comment.id)) return true;
  if (comments.length >= MOST_COMMENTS) return false;
  return change(fileKey, (known) => ({ ...known, comments: [...known.comments, comment] }));
}

export const rewriteComment = (fileKey: string, id: string, text: string) =>
  change(fileKey, (known) =>
    isFree(known, id)
      ? {
          ...known,
          comments: known.comments.map((each) => (each.id === id ? { ...each, text } : each)),
        }
      : null,
  );

export const removeComment = (fileKey: string, id: string) =>
  change(fileKey, (known) =>
    isFree(known, id)
      ? { ...known, comments: known.comments.filter((each) => each.id !== id) }
      : null,
  );

/** Written before the message leaves. False when another window is sending already. */
export const startSending = (fileKey: string, sending: SentComments): boolean =>
  change(fileKey, (known) =>
    known.sending !== null || !sending.commentIds.every((id) => isFree(known, id))
      ? null
      : { ...known, sending },
  );

/** The server answered: the comments left with the message, or are still here to be sent. */
export const endSending = (fileKey: string, commandId: CommandId, isSent: boolean): boolean =>
  change(fileKey, ({ comments, sending }) =>
    sending?.commandId !== commandId
      ? null
      : {
          sending: null,
          comments: isSent
            ? comments.filter(({ id }) => !sending.commentIds.includes(id))
            : comments,
        },
  );

/** The server was removed from this device. */
export function forgetComments(environmentId: EnvironmentId) {
  const others = read().filter(([key]) => !key.startsWith(`${environmentId}:`));
  if (others.length < saved.length) write(others);
}

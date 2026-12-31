/**
 * Comments on the elements of a design: kept on the device while they are written, then sent to a bot
 * as one message. The one being sent is kept with them: the app can close, or the server restart,
 * before the answer is there, and the very same message then goes again.
 */
import {
  CommandId,
  COMPOSER_CONTEXT_LABEL_MAX_CHARS,
  type DesignCommentRow,
  type DesignElement,
  DesignElementContextRecord,
  type DesignTarget,
  EnvironmentId,
  MessageId,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@yunoo/shared/composerContextReferences";
import { isDesignNote } from "@yunoo/shared/designNotes";
import * as Schema from "effect/Schema";

import type { DesignElements } from "./design.ts";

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

/** Where the comments are written: at once, so nothing is lost when the app closes. */
interface CommentStorage {
  /** Undefined when it cannot be read. */
  readonly read: () => string | null | undefined;
  /** Throws when it is full or refused: the comments then last as long as the app. */
  readonly write: (text: string) => void;
}

/** One that is on its way can no longer change. */
const isFree = ({ comments, sending }: FileComments, id: string) =>
  comments.some((each) => each.id === id) && sending?.commentIds.includes(id) !== true;

/**
 * The comments of the designs that were not sent yet. They are a message being written, so like one
 * they stay on this device. `fileKey` names the file and its server.
 */
export function designCommentStore(storage: CommentStorage) {
  /** What the storage had when `saved` was read from it or written to it. */
  let stored: string | null = null;
  let saved: SavedComments = NOTHING;
  const listeners = new Set<() => void>();

  /** Another window may have written since. A storage that refuses leaves what this one knows. */
  const readAll = (): SavedComments => {
    try {
      const now = storage.read();
      if (now === undefined || now === stored) return saved;
      stored = now;
      saved = now === null ? NOTHING : decodeSaved(now);
    } catch {
      // Unreadable: written by another version.
    }
    return saved;
  };
  const write = (next: SavedComments) => {
    saved = next;
    try {
      const text = encodeSaved(next);
      storage.write(text);
      stored = text;
    } catch {
      // Full or refused: the comments last as long as the app.
    }
    for (const listener of listeners) listener();
  };
  const read = (fileKey: string): FileComments =>
    readAll().find(([key]) => key === fileKey)?.[1] ?? NO_COMMENTS;

  /** Works on what is there now, as another window may have left it. Null changes nothing. */
  const change = (fileKey: string, next: (known: FileComments) => FileComments | null): boolean => {
    const changed = next(read(fileKey));
    if (changed === null) return false;
    const others = saved.filter(([key]) => key !== fileKey);
    const isEmpty = changed.comments.length === 0 && changed.sending === null;
    write(isEmpty ? others : [...others, [fileKey, changed] as const].slice(-KEPT_FILES));
    return true;
  };

  return {
    read,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** False when there are too many already. */
    add: (fileKey: string, comment: DesignComment): boolean => {
      const { comments } = read(fileKey);
      if (comments.some(({ id }) => id === comment.id)) return true;
      if (comments.length >= MOST_COMMENTS) return false;
      return change(fileKey, (known) => ({ ...known, comments: [...known.comments, comment] }));
    },
    rewrite: (fileKey: string, id: string, text: string) =>
      change(fileKey, (known) =>
        isFree(known, id)
          ? {
              ...known,
              comments: known.comments.map((each) => (each.id === id ? { ...each, text } : each)),
            }
          : null,
      ),
    remove: (fileKey: string, id: string) =>
      change(fileKey, (known) =>
        isFree(known, id)
          ? { ...known, comments: known.comments.filter((each) => each.id !== id) }
          : null,
      ),
    /** Written before the message leaves. False when another window is sending already. */
    startSending: (fileKey: string, sending: SentComments): boolean =>
      change(fileKey, (known) =>
        known.sending !== null || !sending.commentIds.every((id) => isFree(known, id))
          ? null
          : { ...known, sending },
      ),
    /** The server answered: the comments left with the message, or are still here to be sent. */
    endSending: (fileKey: string, commandId: CommandId, isSent: boolean): boolean =>
      change(fileKey, ({ comments, sending }) =>
        sending?.commandId !== commandId
          ? null
          : {
              sending: null,
              comments: isSent
                ? comments.filter(({ id }) => !sending.commentIds.includes(id))
                : comments,
            },
      ),
    /** The server was removed from this device. */
    forget: (environmentId: EnvironmentId) => {
      const others = readAll().filter(([key]) => !key.startsWith(`${environmentId}:`));
      if (others.length < saved.length) write(others);
    },
  };
}

const KNOWN_TYPE = /^[a-z][a-z0-9-]{0,39}$/;

/** On one line and short enough for a label. Null when nothing is left to read. */
function nameOf({ props }: DesignElement): string | null {
  if (typeof props.name !== "string") return null;
  const line = props.name.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  // Cut between characters: half of one is not text.
  let name = "";
  for (const character of line) {
    if (name.length + character.length > COMPOSER_CONTEXT_LABEL_MAX_CHARS) break;
    name += character;
  }
  return name === "" ? null : name;
}

function lookOf({ type, props }: DesignElement): string | null {
  if (isDesignNote({ type, props })) return "note";
  if (type === "line" && (props.start === "arrow" || props.end === "arrow")) return "arrow";
  const { preset } = props;
  return type === "frame" && typeof preset === "string" && preset.length <= 40 ? preset : null;
}

/** An element of a design, as a message points at it. */
export function designElementRecord({
  environmentId,
  design,
  element,
}: {
  readonly environmentId: EnvironmentId;
  readonly design: DesignTarget;
  readonly element: DesignElement;
}): DesignElementContextRecord {
  const elementType = KNOWN_TYPE.test(element.type) ? element.type : "element";
  const name = nameOf(element);
  const look = lookOf(element);
  return {
    version: 1,
    kind: "design-element",
    contextId: toKindScopedComposerContextId("design-element", element.id),
    label: name ?? elementType,
    environmentId,
    design,
    elementId: element.id,
    elementType,
    elementVersion: element.version,
    name,
    ...(look === null ? {} : { look }),
  };
}

/** The lines after the first stay in the item of the list. */
const item = (number: number, text: string) => {
  const mark = `${number}. `;
  return `${mark}${text.replaceAll("\n", `\n${" ".repeat(mark.length)}`)}`;
};

/**
 * Several comments as one message: one job for the bot, which answers each of them. Comments on an
 * element that `elements` does not have are left out.
 */
export function commentsMessage(
  comments: ReadonlyArray<DesignComment>,
  {
    title,
    environmentId,
    design,
    elements,
  }: {
    readonly title: string;
    readonly environmentId: EnvironmentId;
    readonly design: DesignTarget;
    /** The ones the server has. */
    readonly elements: DesignElements;
  },
): {
  readonly text: string;
  readonly records: ReadonlyArray<DesignElementContextRecord>;
  readonly commentIds: ReadonlyArray<string>;
} {
  const said = comments.flatMap(({ id, elementId, text }) => {
    const element = elements.get(elementId);
    if (element === undefined) return [];
    const record = {
      ...designElementRecord({ environmentId, design, element }),
      // Two comments can be about the same element.
      contextId: toKindScopedComposerContextId("design-element", id),
      commentId: id,
    };
    const label = formatComposerContextReference(record);
    return [{ id, record, line: `${label} ${text}` }];
  });
  return {
    text: [title, "", ...said.map(({ line }, index) => item(index + 1, line))].join("\n"),
    records: said.map(({ record }) => record),
    commentIds: said.map(({ id }) => id),
  };
}

/** The version before all that bots did about the comments: before the first change that stands. */
export const versionBeforeAll = (rows: ReadonlyArray<DesignCommentRow>) =>
  rows.reduce<DesignCommentRow["before"]>(
    (found, { before }) =>
      before !== null && (found === null || before.revision < found.revision) ? before : found,
    null,
  );

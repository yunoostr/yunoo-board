import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import {
  commentsMessage,
  type DesignComment,
  MOST_COMMENTS,
  versionBeforeAll,
} from "@yunoo/client-runtime/state/design-comments";
import {
  CommandId,
  DESIGN_FORMAT,
  type DesignCommentRow,
  type DesignTarget,
  type EnvironmentId,
  MessageId,
  type ThreadId,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { AppState } from "react-native";

import { environmentCatalog } from "../../connection/catalog";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentBots } from "../../state/bot-directory";
import { designEnvironment } from "../../state/design";
import { useEnvironmentServerConfig, useThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { commentsKey, designComments, handOver, useDesignComments } from "./design-comments";
import type { DesignMarks, DesignPressed } from "./DesignWebView";

const NO_ROWS: ReadonlyArray<DesignCommentRow> = [];

type Spot = Pick<DesignComment, "elementId" | "at">;

/** The comments of a design: written on its elements, sent to the bot of the thread all at once. */
export function useDesignCommenting({
  environmentId,
  target,
  threadId,
  elements,
  isAway,
}: {
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
  /** The thread the design was opened from, whose bot gets the comments. */
  readonly threadId: ThreadId | undefined;
  /** The design as it is now, or as it was last seen. */
  readonly elements: DesignElements;
  readonly isAway: boolean;
}) {
  const gt = useGT();
  const fileKey = commentsKey(environmentId, target);
  const { comments, sending } = useDesignComments(fileKey);
  const [selected, select] = useState<Spot | null>(null);
  const [writing, setWriting] = useState<DesignComment | null>(null);
  const [wantsBefore, setWantsBefore] = useState(false);
  /** What just happened, in words. */
  const [note, setNote] = useState<string | null>(null);

  const capabilities = useEnvironmentServerConfig(environmentId)?.environment.capabilities;
  const shell = useThreadShell(
    threadId === undefined ? null : scopeThreadRef(environmentId, threadId),
  );
  const botId = shell?.source.botId ?? null;
  const bot = useEnvironmentBots(environmentId).find(({ id }) => id === botId) ?? null;
  // A machine that is away has not said what it can do. The comments wait on the phone meanwhile.
  const canComment =
    threadId !== undefined &&
    (capabilities === undefined ||
      (capabilities.designInMessages === true && capabilities.designComments === true));

  const work = useEnvironmentQuery(
    capabilities?.designCommentWork === true
      ? designEnvironment.commentWork({ environmentId, input: { target } })
      : null,
  );
  const rows = work.data?.rows ?? NO_ROWS;
  const first = versionBeforeAll(rows);
  const before = useEnvironmentQuery(
    wantsBefore && first !== null
      ? designEnvironment.version({ environmentId, input: { target, ...first } })
      : null,
  );
  const past = before.data !== null && before.data.format <= DESIGN_FORMAT ? before.data : null;

  const isKept = (id: string) => designComments.read(fileKey).comments.some((one) => one.id === id);
  /** False when there are too many already. */
  const keep = ({ id, elementId, at, text }: DesignComment) => {
    const words = text.trim();
    if (words === "") return true;
    if (isKept(id)) {
      designComments.rewrite(fileKey, id, words);
      return true;
    }
    return designComments.add(fileKey, { id, elementId, at, text: words });
  };
  const sayTooMany = () =>
    setNote(gt`${{ most: MOST_COMMENTS }} comments can go at once. Send these first.`);
  const stop = (isKeeping: boolean) => {
    if (writing === null) return;
    if (isKeeping && !keep(writing)) return sayTooMany();
    setWriting(null);
  };
  const write = (spot: Spot) => {
    if (comments.length >= MOST_COMMENTS) return sayTooMany();
    setNote(null);
    select(spot);
    setWriting({ ...spot, id: uuidv4(), text: "" });
  };
  const edit = (comment: DesignComment) => {
    if (sending?.commentIds.includes(comment.id) === true) return;
    if (writing !== null) keep(writing);
    setNote(null);
    select(comment);
    setWriting(comment);
  };

  // What is being typed is kept when the page or the app goes away.
  const save = useEffectEvent(() => {
    // A machine that was removed took its comments along.
    const { entries } = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    if (writing !== null && entries.has(environmentId)) keep(writing);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the phone may end the app once it is hidden, with no other warning
  useEffect(() => {
    const watch = AppState.addEventListener("change", (next) => {
      if (next !== "active") save();
    });
    return () => {
      watch.remove();
      save();
    };
  }, []);

  const deliver = async (sent: NonNullable<typeof sending>) => {
    const isQueued = await handOver(fileKey, sent);
    if (isQueued === null) return;
    setNote(
      !isQueued
        ? gt`Your comments were not sent. They are still here. Try again.`
        : isAway
          ? gt`Your comments go as soon as this machine is back.`
          : gt`Comments sent to ${{ name: sent.botName }}`,
    );
  };
  const resume = useEffectEvent(() => {
    if (sending !== null) void handOver(fileKey, sending);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a message that the app was closed on goes on, as the same command
  useEffect(() => resume(), []);

  const blocked = shell === null ? "not-started" : botId === null ? "no-bot" : null;
  const send = () => {
    if (threadId === undefined || shell === null || blocked !== null || sending !== null) return;
    if (writing !== null && !keep(writing)) return sayTooMany();
    const message = commentsMessage(designComments.read(fileKey).comments, {
      title: gt`My comments on the design:`,
      environmentId,
      design: target,
      elements,
    });
    if (message.commentIds.length === 0) return;
    const sent = {
      ...message,
      commandId: CommandId.make(uuidv4()),
      messageId: MessageId.make(uuidv4()),
      environmentId,
      threadId,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      botName: bot?.name ?? gt`the bot`,
    };
    if (!designComments.startSending(fileKey, sent)) return;
    setWriting(null);
    select(null);
    void deliver(sent);
  };

  const present = comments.filter(({ elementId }) => elements.has(elementId));
  // One that is being written has its pin too.
  const pinned =
    writing === null || present.some(({ id }) => id === writing.id)
      ? present
      : [...present, writing];
  const marks: DesignMarks = {
    selectedId: selected?.elementId ?? null,
    isWriting: writing !== null,
    pins: pinned.map(({ id, elementId, at }, index) => ({ id, elementId, at, number: index + 1 })),
  };

  return {
    canComment,
    /** There is something to do or to read under the drawing. */
    isShown: canComment || rows.length > 0,
    comments,
    /** Those whose element is still there, which can be sent. */
    present,
    /** What bots did about the comments that were sent. */
    rows,
    bot,
    blocked: blocked as "not-started" | "no-bot" | null,
    isSending: sending !== null,
    marks,
    selected,
    writing,
    note,
    say: setNote,
    write,
    edit,
    type: (text: string) => setWriting((known) => (known === null ? null : { ...known, text })),
    stop,
    send,
    remove: (id: string) => designComments.remove(fileKey, id),
    /** Outlines an element without writing about it. */
    point: (elementId: string) => select({ elementId, at: { x: 0.5, y: 0.5 } }),
    press: ({ elementId, at, pinId }: DesignPressed) => {
      setNote(null);
      const pin = comments.find(({ id }) => id === pinId);
      if (writing !== null && pinId === writing.id) return;
      if (pin !== undefined) return edit(pin);
      if (elementId === null) {
        select(null);
        return stop(true);
      }
      if (writing === null) return select({ elementId, at });
      if (elementId === writing.elementId) return;
      if (!keep(writing)) return sayTooMany();
      write({ elementId, at });
    },
    /** Whether there is a drawing from before the bot's changes. */
    canCompare: first !== null,
    wantsBefore: wantsBefore && first !== null,
    showBefore: setWantsBefore,
    past: wantsBefore && first !== null ? (past?.elements ?? null) : null,
    isPastLost: wantsBefore && past === null && (before.error !== null || before.data !== null),
  };
}

export type DesignCommenting = ReturnType<typeof useDesignCommenting>;

import type { DesignElements, DesignFile } from "@yunoo/client-runtime/state/design";
import { CommandId, type EnvironmentId } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { type ReactNode, type RefObject, useState } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { newMessageId, randomUUID } from "~/lib/utils";
import { useBotsOf } from "~/state/bots";
import { useServerConfigs, useThreadShell } from "~/state/entities";

import { pageOf } from "../cursor/cursorSpots";
import { designCamera, showDesignPage } from "../designCameras";
import { shareOfPoint, uprightAround } from "../designGeometry";
import { elementKind } from "../DesignShapeTools";
import { type DesignTree, designTree, outlinePlace } from "../designTree";
import {
  type DesignPoint,
  type DesignSize,
  fitted,
  revealed,
  touches,
  visibleRect,
} from "../designView";
import type { DesignInMessages } from "../messages/useDesignInMessages";
import { commentsMessage } from "./commentsMessage";
import {
  addComment,
  type DesignComment,
  MOST_COMMENTS,
  readComments,
  removeComment,
  rewriteComment,
  useFileComments,
} from "./commentStore";
import { DesignCommentPins, type OpenComment } from "./DesignCommentPins";
import { DesignCommentsPanel } from "./DesignCommentsPanel";
import { useCommentSending } from "./useCommentSending";

const within = (share: number) => Math.min(1, Math.max(0, share));

/** The comments of a design: written on its elements, then sent to the bot of the thread at once. */
export function useDesignCommenting({
  environmentId,
  fileKey,
  messages: thread,
  file,
  elements,
  tree,
  size,
  canEdit,
  isOn,
  canvas,
  onTurn,
}: {
  readonly environmentId: EnvironmentId;
  readonly fileKey: string;
  readonly messages: DesignInMessages | undefined;
  /** The one the server has: only what is saved can be sent. */
  readonly file: DesignFile | null;
  readonly elements: DesignElements;
  readonly tree: DesignTree | null;
  readonly size: DesignSize | null;
  readonly canEdit: boolean;
  /** The comment tool is the one in hand. */
  readonly isOn: boolean;
  readonly canvas: RefObject<HTMLDivElement | null>;
  readonly onTurn: (isOn: boolean) => void;
}): {
  /** False for a server that would not hold a bot to the commented elements. */
  readonly hasTool: boolean;
  readonly canComment: boolean;
  /** A press on an element, or on nothing. */
  readonly onPoint: (elementId: string | null, point: DesignPoint) => void;
  /** Null while there is nothing to show. */
  readonly renderPins: ((tree: DesignTree) => ReactNode) | null;
  readonly panel: ReactNode | null;
} {
  const gt = useGT();
  const messages = useMessages();
  const { comments, sending } = useFileComments(fileKey);
  const { send, retry, isUnanswered } = useCommentSending(environmentId, fileKey, sending);
  const [open, setOpen] = useState<OpenComment | null>(null);
  const capabilities = useServerConfigs().get(environmentId)?.environment.capabilities;
  const shell = useThreadShell(
    thread === undefined ? null : { environmentId, threadId: thread.threadId },
  );
  const { bots } = useBotsOf(environmentId);
  const bot = bots.find(({ id }) => id === shell?.source.botId) ?? null;
  // Until the server is known its tool keeps its place: the others would move once it is there.
  const hasTool =
    capabilities === undefined ||
    (capabilities.designInMessages === true && capabilities.designComments === true);
  const canComment = canEdit && thread !== undefined && capabilities !== undefined && hasTool;
  const isShown = canComment && isOn;

  const isSending = (id: string) => sending?.commentIds.includes(id) === true;
  const present = comments.filter(({ elementId }) => elements.has(elementId));
  const numberOf = (id: string) => {
    const index = present.findIndex((each) => each.id === id);
    return (index === -1 ? present.length : index) + 1;
  };

  const sayTooMany = () =>
    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: gt`This is a lot of comments`,
        description: gt`${{ most: MOST_COMMENTS }} can go at once. Send these first.`,
      }),
    );
  const close = (isKept: boolean) => {
    setOpen(null);
    const text = open?.text.trim() ?? "";
    if (open === null || !isKept || text === "" || text === open.before) return;
    const { id, elementId, at, before } = open;
    if (before !== "") rewriteComment(fileKey, id, text);
    else if (!addComment(fileKey, { id, elementId, at, text })) sayTooMany();
  };
  const openComment = (comment: DesignComment) => {
    if (comment.id === open?.id) return;
    close(true);
    onTurn(true);
    setOpen({ ...comment, before: comment.text });
  };
  const show = (comment: DesignComment) => {
    const pageId = pageOf(elements, comment.elementId);
    if (tree === null || size === null || pageId === null) return;
    const at = pageId === tree.page ? tree : designTree(elements, pageId, tree.fonts);
    const node = at.nodes.get(comment.elementId);
    if (node === undefined) return;
    if (at !== tree) showDesignPage(fileKey, pageId);
    const camera = designCamera(`${environmentId}:${pageId}`);
    const view = camera.get();
    const place = uprightAround(outlinePlace(at, node));
    if (view === null) camera.set(fitted(place, size, 1));
    else if (!touches(visibleRect(view, size), place)) camera.set(revealed(view, place, size));
    openComment(comment);
  };

  /** Just drawn, an element is not on the server yet: a message cannot point at it. */
  const isSaved = present.every(({ elementId }) => file?.elements.has(elementId) === true);
  const sendAll = () => {
    if (thread === undefined || file === null || shell === null || bot === null) return;
    // What is being typed goes too.
    close(true);
    const message = commentsMessage(readComments(fileKey).comments, {
      title: gt`My comments on the design:`,
      environmentId,
      design: thread.design,
      elements: file.elements,
    });
    if (message.commentIds.length === 0) return;
    send({
      ...message,
      commandId: CommandId.make(randomUUID()),
      messageId: newMessageId(),
      environmentId,
      threadId: thread.threadId,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      botName: bot.name,
    });
  };

  const nameOf = (id: string) => {
    const element = elements.get(id);
    if (element === undefined) return "";
    const { name } = element.props;
    return typeof name === "string" && name.trim() !== ""
      ? name
      : messages(elementKind(element).label);
  };
  /** Its name, after the one of the frame that holds it. */
  const placeText = (id: string) => {
    let outer = elements.get(id);
    for (;;) {
      const parent = elements.get(outer?.parentId ?? "");
      if (parent === undefined || parent.parentId === null) break;
      outer = parent;
    }
    return outer === undefined || outer.id === id
      ? nameOf(id)
      : gt`${{ frame: nameOf(outer.id) }}, ${{ element: nameOf(id) }}`;
  };

  const shown =
    open === null || comments.some(({ id }) => id === open.id) ? comments : [...comments, open];
  return {
    hasTool,
    canComment,
    onPoint: (elementId, point) => {
      close(true);
      const node = elementId === null ? undefined : tree?.nodes.get(elementId);
      if (elementId === null || tree === null || node === undefined) return;
      if (comments.length >= MOST_COMMENTS) return void sayTooMany();
      const { x, y } = shareOfPoint(outlinePlace(tree, node), point);
      const at = { x: within(x), y: within(y) };
      setOpen({ id: randomUUID(), elementId, at, text: "", before: "" });
    },
    renderPins:
      canComment && shown.length > 0
        ? (drawn) => (
            <DesignCommentPins
              tree={drawn}
              comments={shown}
              numberOf={numberOf}
              open={isOn ? open : null}
              isSending={isSending}
              canvas={canvas}
              onOpen={openComment}
              onType={(text) => setOpen((known) => (known === null ? null : { ...known, text }))}
              onClose={close}
            />
          )
        : null,
    panel: isShown ? (
      <DesignCommentsPanel
        environmentId={environmentId}
        rows={comments.map((comment) => {
          const isPresent = elements.has(comment.elementId);
          return {
            comment,
            number: isPresent ? numberOf(comment.id) : null,
            place: isPresent ? placeText(comment.elementId) : null,
            isSending: isSending(comment.id),
          };
        })}
        openId={open?.id ?? null}
        bot={bot}
        blocked={shell === null ? "not-started" : bot === null ? "no-bot" : null}
        canSend={present.length > 0 && isSaved}
        isSending={sending !== null}
        isUnanswered={isUnanswered}
        onShow={show}
        onRemove={(id) => {
          if (open?.id === id) setOpen(null);
          removeComment(fileKey, id);
        }}
        onSend={sendAll}
        onRetry={retry}
        onClose={() => onTurn(false)}
      />
    ) : null,
  };
}

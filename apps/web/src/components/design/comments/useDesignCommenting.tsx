import type { DesignElements, DesignFile } from "@yunoo/client-runtime/state/design";
import {
  commentsMessage,
  type DesignComment,
  MOST_COMMENTS,
} from "@yunoo/client-runtime/state/design-comments";
import { CommandId, type DesignCommentRow, type EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT, useMessages } from "gt-react";
import { type IconComponent, MessageSquarePlusIcon, MessageSquareTextIcon } from "~/icons";
import { type ReactNode, type RefObject, useState } from "react";

import { Button } from "~/components/ui/button";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { newMessageId, randomUUID } from "~/lib/utils";
import { useBotsOf } from "~/state/bots";
import { useServerConfigs, useThreadShell } from "~/state/entities";

import { pageOf } from "../cursor/cursorSpots";
import { designCamera } from "../designCameras";
import { useDesignPage } from "../designPage";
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
import {
  addComment,
  readComments,
  removeComment,
  rewriteComment,
  useFileComments,
} from "./commentStore";
import { DesignCommentPins, type OpenComment } from "./DesignCommentPins";
import { DesignCommentsPanel } from "./DesignCommentsPanel";
import { DesignReviewPanel, DesignReviewToggle } from "./DesignReviewPanel";
import { DesignReviewPins } from "./DesignReviewPins";
import { useCommentSending } from "./useCommentSending";
import { type DesignReview, reviewKey } from "./useDesignReview";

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
  review,
  readOnly,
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
  /** What bots did about the comments that were sent. */
  readonly review: DesignReview | undefined;
  /** Why this device cannot change the design, in words. */
  readonly readOnly: string | null;
}): {
  /** False for a server that would not hold a bot to the commented elements. */
  readonly hasTool: boolean;
  readonly canComment: boolean;
  /** A press on an element, or on nothing. */
  readonly onPoint: (elementId: string | null, point: DesignPoint) => void;
  /** Null while there is nothing to show. */
  readonly renderPins: ((tree: DesignTree) => ReactNode) | null;
  readonly panel: ReactNode | null;
  /** In place of the tools. */
  readonly bar: ReactNode | null;
  /** What waits in a list that is closed. */
  readonly reminder: ReactNode | null;
} {
  const gt = useGT();
  const messages = useMessages();
  const { show: showPage } = useDesignPage(fileKey);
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
  /** Brings an element into view. False when it is not in the drawing. */
  const reveal = (elementId: string) => {
    const pageId = pageOf(elements, elementId);
    if (tree === null || size === null || pageId === null) return false;
    const at = pageId === tree.page ? tree : designTree(elements, pageId, tree.fonts);
    const node = at.nodes.get(elementId);
    if (node === undefined) return false;
    if (at !== tree) showPage(pageId);
    const camera = designCamera(`${environmentId}:${pageId}`);
    const view = camera.get();
    const place = uprightAround(outlinePlace(at, node));
    if (view === null) camera.set(fitted(place, size, 1));
    else if (!touches(visibleRect(view, size), place)) camera.set(revealed(view, place, size));
    return true;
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

  const nameOf = (id: string, from: DesignElements) => {
    const element = from.get(id);
    if (element === undefined) return "";
    const { name } = element.props;
    return typeof name === "string" && name.trim() !== ""
      ? name
      : messages(elementKind(element).label);
  };
  /** Its name, after the one of the frame that holds it. */
  const placeText = (id: string, from = elements) => {
    let outer = from.get(id);
    for (;;) {
      const parent = from.get(outer?.parentId ?? "");
      if (parent === undefined || parent.parentId === null) break;
      outer = parent;
    }
    return outer === undefined || outer.id === id
      ? nameOf(id, from)
      : gt`${{ frame: nameOf(outer.id, from) }}, ${{ element: nameOf(id, from) }}`;
  };

  const shown =
    open === null || comments.some(({ id }) => id === open.id) ? comments : [...comments, open];
  const isReviewing = review?.isOpen === true && !isOn;
  const openReview = (row: DesignCommentRow | null) => {
    if (isOn) close(true);
    // Its panel stands in for the tools: none that draws stays in hand.
    if (!isReviewing) onTurn(false);
    review?.open(row === null ? null : reviewKey(row));
  };
  const waiting = canComment && !isOn ? present.length : 0;
  const answers =
    review === undefined || isReviewing
      ? 0
      : review.rows.filter(({ answer, state }) => answer !== null || state !== "none").length;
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
    renderPins: isReviewing
      ? (drawn) => (
          <DesignReviewPins
            tree={drawn}
            rows={review.rows}
            openKey={review.openKey}
            placeText={(id) => placeText(id)}
            onOpen={openReview}
          />
        )
      : canComment && shown.length > 0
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
        onShow={(comment) => {
          if (reveal(comment.elementId)) openComment(comment);
        }}
        onRemove={(id) => {
          if (open?.id === id) setOpen(null);
          removeComment(fileKey, id);
        }}
        onSend={sendAll}
        onRetry={retry}
        onClose={() => onTurn(false)}
      />
    ) : isReviewing ? (
      <DesignReviewPanel
        environmentId={environmentId}
        review={review}
        placeText={(id) => placeText(id, review.present)}
        blocked={readOnly}
        onShow={reveal}
      />
    ) : null,
    bar: isReviewing && review.canCompare ? <DesignReviewToggle review={review} /> : null,
    reminder:
      waiting === 0 && answers === 0 ? null : (
        <div className="pointer-events-none absolute inset-x-2 top-3 flex flex-col items-center gap-2">
          {waiting === 0 ? null : (
            <Reminder icon={MessageSquarePlusIcon} onClick={() => onTurn(true)}>
              {gt`${plural({ count: waiting }, { one: part`${{ count: waiting }} comment not sent yet`, other: part`${{ count: waiting }} comments not sent yet` })}`}
            </Reminder>
          )}
          {answers === 0 ? null : (
            <Reminder icon={MessageSquareTextIcon} onClick={() => openReview(null)}>
              {gt`${plural({ count: answers }, { one: part`${{ count: answers }} answer to your comments`, other: part`${{ count: answers }} answers to your comments` })}`}
            </Reminder>
          )}
        </div>
      ),
  };
}

const Reminder = ({
  icon: Icon,
  onClick,
  children,
}: {
  readonly icon: IconComponent;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) => (
  <div className="popup-surface pointer-events-auto rounded-xl p-1">
    <Button size="xs" variant="ghost" onClick={onClick}>
      <Icon />
      {children}
    </Button>
  </div>
);

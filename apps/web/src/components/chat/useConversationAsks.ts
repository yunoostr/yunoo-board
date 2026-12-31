import type { LegendListRef } from "@legendapp/list/react";
import type { BotId, ScopedThreadRef } from "@yunoo/contracts";
import { type RefObject, useEffect, useLayoutEffect } from "react";

import { keepAskPlaces, useRememberedAskPlaces } from "../../botWaitPanelStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { PendingUserInput } from "../../session-logic";
import { useBotAsks, useBotAsksLoading, useListedQuestions } from "../../state/botRequests";
import { isCursorMoving } from "../new-design/requests/movingCursor";
import { useLeftInQuestions } from "../new-design/requests/LeftInQuestion";
import {
  askPlaceRow,
  type ConversationAsk,
  type OpenAsk,
  patchThreadAsks,
  readThreadAsks,
} from "./conversationAsks";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

/**
 * What is asked of the person in a conversation: by its own agent, and by the bots it waits for.
 * Null where the conversation does not show it.
 */
export function useConversationAsks(
  threadRef: ScopedThreadRef | null,
  own: ReadonlyArray<PendingUserInput> | null,
  botId: BotId | null,
): ReadonlyArray<ConversationAsk> | null {
  const waitingRef = own === null ? null : threadRef;
  const waited = useBotAsks(waitingRef);
  const places = useRememberedAskPlaces(waitingRef);
  const left = useLeftInQuestions(waitingRef);
  const loading = useBotAsksLoading(waitingRef, places.length > 0 || left.length > 0);
  const listed = useListedQuestions(waitingRef?.environmentId ?? null, left.length > 0);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the browser's storage in step with what the server asks, for the next reload
  useEffect(() => {
    if (waitingRef === null || loading) return;
    keepAskPlaces(waitingRef, new Set(waited.map(({ item }) => item.requestId)));
  }, [loading, waited, waitingRef]);
  if (own === null || threadRef === null) return null;
  const { environmentId, threadId } = threadRef;
  const asks: ConversationAsk[] = own.map((question) => ({
    kind: "question",
    requestId: question.requestId,
    createdAt: question.createdAt,
    environmentId,
    threadId,
    botId,
    waited: false,
    question,
  }));
  for (const { botId: askingBotId, item } of waited) {
    const source = {
      requestId: item.requestId,
      createdAt: item.createdAt,
      environmentId,
      threadId: item.threadId,
      botId: askingBotId,
      waited: true,
    };
    if (item.kind === "approval") asks.push({ kind: "approval", ...source, item });
    else if (item.doneAt === null) asks.push({ kind: "question", ...source, question: item });
    else {
      asks.push({
        kind: "answered",
        ...source,
        questions: item.questions,
        answers: item.answers ?? null,
        attachments: null,
        answeredAt: item.doneAt,
        by:
          item.answeredByAgent === true
            ? "agent"
            : item.dismissed === true
              ? "dismissed"
              : "person",
      });
    }
  }
  const shown = new Set(asks.map(({ requestId }) => requestId));
  // Its bot asks no more, and something begun for it did not leave.
  for (const { botId: askingBotId, waiting: _, ...question } of left) {
    if (loading || listed === null || shown.has(question.requestId)) continue;
    if (listed.includes(question.requestId)) continue;
    asks.push({
      kind: "answered",
      ...question,
      environmentId,
      botId: askingBotId,
      waited: true,
      answers: null,
      attachments: null,
      answeredAt: null,
      by: "nobody",
    });
  }
  if (loading) {
    asks.push(...places.filter(({ requestId }) => !shown.has(requestId)).map(askPlaceRow));
  }
  return asks.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

/** How much of a card must show to count as seen. */
const SEEN_PX = 48;

/** Follows whether the open question is on screen; when it is not, the message field leads back. */
export function useAskPlace({
  threadKey,
  ask,
  covered,
  listRef,
  rows,
  paused,
  composerInset,
  navigate,
}: {
  readonly threadKey: string;
  readonly ask: OpenAsk | null;
  /** Something stands over the conversation, and has the card. */
  readonly covered: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  /** The list is on its way to where it was left. */
  readonly paused: boolean;
  /** What the message field covers of the list. */
  readonly composerInset: number;
  readonly navigate: () => void;
}): () => void {
  const scrollTo = (requestId: string, animated: boolean) => {
    navigate();
    void listRef.current?.scrollToIndex({
      index: rows.findIndex((row) => row.kind === "question" && row.ask.requestId === requestId),
      animated,
      viewPosition: 0.5,
    });
  };
  const reveal = useStableCallback(() => {
    if (ask === null) return;
    patchThreadAsks(threadKey, { focus: ask.requestId });
    scrollTo(ask.requestId, !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  });
  // Someone was writing in the card as the conversation came back: it is where they write on.
  const followCursor = useStableCallback(() => {
    if (ask !== null && isCursorMoving(ask.requestId)) scrollTo(ask.requestId, false);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- scrolls the list once the page has given the conversation its place back
  useLayoutEffect(() => {
    if (!covered) return;
    return () => {
      requestAnimationFrame(followCursor);
    };
  }, [covered, followCursor]);
  const measure = () => {
    if (paused) return;
    const viewport = listRef.current?.getScrollableNode();
    const card =
      ask === null
        ? null
        : viewport?.querySelector(`[data-question-row="${CSS.escape(ask.requestId)}"]`);
    const { away = null } = readThreadAsks(threadKey);
    if (covered || !viewport || !card || ask === null) {
      if (away !== null) patchThreadAsks(threadKey, { away: null });
      return;
    }
    const frame = viewport.getBoundingClientRect();
    const place = card.getBoundingClientRect();
    const needed = Math.min(SEEN_PX, place.height);
    const side =
      place.bottom - frame.top < needed
        ? "above"
        : frame.bottom - composerInset - place.top < needed
          ? "below"
          : null;
    if (side === (away?.side ?? null) && (away === null || away.ask === ask)) return;
    patchThreadAsks(threadKey, { away: side === null ? null : { ask, side, reveal } });
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a question that opens or closes is measured in the page once it is laid out, without a scroll
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [measure]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a conversation that leaves the screen leads nowhere any more
  useEffect(() => () => patchThreadAsks(threadKey, { away: null, focus: null }), [threadKey]);
  return useStableCallback(measure);
}

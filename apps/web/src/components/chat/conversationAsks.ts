import {
  type AskSource,
  type ConversationAsk,
  type OpenAsk,
  withAsks,
} from "@yunoo/client-runtime/state/conversationAsks";
import type { RuntimeRequestId } from "@yunoo/contracts";
import { create } from "zustand";

import { timelineRowIsWorkLog, type MessagesTimelineRow } from "./MessagesTimeline.logic";

type QuestionRow = Extract<MessagesTimelineRow, { kind: "question" }>;

const questionRow = (ask: ConversationAsk, openId: string | null): QuestionRow => ({
  kind: "question",
  id: `question:${ask.requestId}`,
  createdAt: ask.createdAt,
  ask,
  open: ask.requestId === openId,
});

/** A row that a question can stand before: a step of the work, or a line that ends another row, cannot. */
const canFollow = (row: MessagesTimelineRow) =>
  !timelineRowIsWorkLog(row) &&
  row.foldRunId === undefined &&
  row.kind !== "assistant-meta" &&
  row.kind !== "working" &&
  row.kind !== "viewed-images";

/**
 * Puts what is asked of the person where it came. An answered question of this thread is a row
 * already: it takes the place of its open card, under the same id, so the card can fold into it.
 */
export function withQuestionRows(
  rows: MessagesTimelineRow[],
  asks: ReadonlyArray<ConversationAsk>,
  openId: string | null,
  own: Pick<AskSource, "environmentId" | "threadId" | "botId">,
  answeredByAgent: ReadonlySet<RuntimeRequestId>,
): MessagesTimelineRow[] {
  const answered = new Set<RuntimeRequestId>();
  const exchanged = rows.map((row): MessagesTimelineRow => {
    const entry =
      row.kind === "work" && row.groupedEntries.length === 1 ? row.groupedEntries[0] : undefined;
    const item = entry?.projectedItem?.item;
    if (entry?.questionAnswer === undefined || item?.type !== "user_input_request") return row;
    answered.add(item.requestId);
    const { answers, attachmentsByQuestionId } = entry.questionAnswer;
    return {
      ...questionRow(
        {
          kind: "answered",
          ...own,
          requestId: item.requestId,
          createdAt: row.createdAt ?? entry.createdAt,
          waited: false,
          questions: item.questions,
          answers,
          attachments: attachmentsByQuestionId,
          answeredAt: entry.createdAt,
          by: answeredByAgent.has(item.requestId) ? "agent" : "person",
        },
        null,
      ),
      entryId: row.id,
      historyEndOrdinal: item.ordinal,
      ...(row.foldRunId === undefined ? {} : { foldRunId: row.foldRunId }),
    };
  });
  const source = answered.size === 0 ? rows : exchanged;
  const placed = withAsks(source, asks, {
    answered,
    canFollow,
    isLast: (row) => row.kind === "live-status",
    toRow: (ask) => questionRow(ask, openId),
  });
  return placed === source ? source : [...placed];
}

export interface AskAway {
  readonly ask: OpenAsk;
  readonly side: "above" | "below";
  /** Scrolls back to it, with the cursor in it. */
  readonly reveal: () => void;
}

interface ThreadAsks {
  /** The one the person opened among those that wait. */
  readonly chosen?: string;
  /** Set while the open one is out of sight. */
  readonly away?: AskAway | null;
  /** The one to put the cursor in once it is on screen. */
  readonly focus?: string | null;
}

const NOTHING: ThreadAsks = {};

const useThreadAsksStore = create<Readonly<Record<string, ThreadAsks>>>(() => ({}));

export const useThreadAsks = <Value>(
  threadKey: string | null,
  select: (asks: ThreadAsks) => Value,
): Value =>
  useThreadAsksStore((state) =>
    select((threadKey === null ? undefined : state[threadKey]) ?? NOTHING),
  );

export const patchThreadAsks = (threadKey: string, change: ThreadAsks) =>
  useThreadAsksStore.setState((state) => ({ [threadKey]: { ...state[threadKey], ...change } }));

export const readThreadAsks = (threadKey: string) =>
  useThreadAsksStore.getState()[threadKey] ?? NOTHING;

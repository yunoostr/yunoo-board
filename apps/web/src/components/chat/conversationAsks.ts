import type {
  BotId,
  EnvironmentId,
  InboxApprovalItem,
  InboxQuestionItem,
  OrchestrationV2UserInputQuestion,
  RuntimeRequestId,
  ThreadId,
  UserInputAttachmentAnswerPayload,
} from "@yunoo/contracts";
import { create } from "zustand";

import type { AskPlace } from "../../botWaitPanelStore";
import type { PendingUserInput } from "../../session-logic";
import { timelineRowIsWorkLog, type MessagesTimelineRow } from "./MessagesTimeline.logic";

/** The thread that asks, and its bot: this conversation's own, or one it waits for. */
interface AskSource {
  readonly requestId: RuntimeRequestId;
  readonly createdAt: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Null for a thread without a bot. */
  readonly botId: BotId | null;
  /** Another thread asks, which this one waits for. */
  readonly waited: boolean;
}

/** Who answered; `dismissed` with the cross, or `nobody` for one that its bot stopped asking. */
export type ClosedBy = "person" | "agent" | "dismissed" | "nobody";

/** What is asked of the person in a conversation, at the place it came. */
export type ConversationAsk =
  | (AskSource & {
      readonly kind: "question";
      readonly question: PendingUserInput | InboxQuestionItem;
    })
  /** It is given in the task that asks, never here. */
  | (AskSource & { readonly kind: "approval"; readonly item: InboxApprovalItem })
  | (AskSource & {
      readonly kind: "answered";
      readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
      readonly answers: UserInputAttachmentAnswerPayload["answers"] | null;
      readonly attachments: UserInputAttachmentAnswerPayload["attachmentsByQuestionId"] | null;
      /** Null for one that closed without an answer. */
      readonly answeredAt: string | null;
      readonly by: ClosedBy;
    })
  /** Its question is still loading: the place it had is kept, empty. */
  | {
      readonly kind: "place";
      readonly requestId: RuntimeRequestId;
      readonly createdAt: string;
      readonly height: number;
    };

export type OpenAsk = Extract<ConversationAsk, { kind: "question" | "approval" }>;

const isOpenAsk = (ask: ConversationAsk): ask is OpenAsk =>
  ask.kind === "question" || ask.kind === "approval";

export const askPlaceRow = ({ requestId, createdAt, height }: AskPlace): ConversationAsk => ({
  kind: "place",
  requestId,
  createdAt,
  height,
});

const canBeAnswered = (ask: OpenAsk) =>
  ask.kind === "approval" || ask.question.responseCapability !== "not_resumable";

/** One is open at a time: the one the person chose, else the oldest that can be answered. */
export function openAskOf(
  asks: ReadonlyArray<ConversationAsk>,
  chosen: string | undefined,
): OpenAsk | null {
  const open = asks.filter(isOpenAsk);
  return (
    open.find(({ requestId }) => requestId === chosen) ??
    open.find(canBeAnswered) ??
    open[0] ??
    null
  );
}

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
  let changed = false;
  const result = rows.map((row): MessagesTimelineRow => {
    const entry =
      row.kind === "work" && row.groupedEntries.length === 1 ? row.groupedEntries[0] : undefined;
    const item = entry?.projectedItem?.item;
    if (entry?.questionAnswer === undefined || item?.type !== "user_input_request") return row;
    changed = true;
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
  const oldest = rows[0]?.createdAt ?? null;
  for (const ask of asks) {
    if (answered.has(ask.requestId)) continue;
    // Its place is in the part of the conversation that is not loaded.
    if (!isOpenAsk(ask) && oldest !== null && ask.createdAt < oldest) continue;
    const next = result.findIndex(
      (row) =>
        canFollow(row) &&
        row.createdAt !== null &&
        row.createdAt > ask.createdAt &&
        row.kind !== "live-status",
    );
    const end = result.at(-1)?.kind === "live-status" ? result.length - 1 : result.length;
    result.splice(next === -1 ? end : next, 0, questionRow(ask, openId));
    changed = true;
  }
  return changed ? result : rows;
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

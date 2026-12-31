import type {
  BotId,
  EnvironmentId,
  InboxApprovalItem,
  InboxQuestionItem,
  OrchestrationV2UserInputQuestion,
  RuntimeRequestId,
  ScopedThreadRef,
  ThreadId,
  UserInputAttachmentAnswerPayload,
} from "@yunoo/contracts";

import type { BotAsk } from "./botRequestAtoms.ts";
import type { WaitedQuestion } from "./questionAnswer.ts";
import type { ThreadPendingUserInput } from "./threadRequests.ts";

// What is asked of the person in a conversation, by its own agent and by the bots it waits for, and
// the place it takes there: the same on every client.

/** The thread that asks, and its bot: this conversation's own, or one it waits for. */
export interface AskSource {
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

/** The place a bot's question takes in the conversation of the thread that waits for it. */
export interface AskPlace {
  readonly requestId: RuntimeRequestId;
  readonly createdAt: string;
  readonly height: number;
}

/** What is asked of the person in a conversation, at the place it came. */
export type ConversationAsk =
  | (AskSource & {
      readonly kind: "question";
      readonly question: ThreadPendingUserInput | InboxQuestionItem;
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
  | (AskPlace & { readonly kind: "place" });

export type OpenAsk = Extract<ConversationAsk, { kind: "question" | "approval" }>;
export type AnsweredQuestionAsk = Extract<ConversationAsk, { kind: "answered" }>;

export const isOpenAsk = (ask: ConversationAsk): ask is OpenAsk =>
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

/** An open question as its own thread has it; only that thread can dismiss it. */
export const pendingQuestionOf = ({
  question,
}: Extract<ConversationAsk, { kind: "question" }>): ThreadPendingUserInput =>
  "dismissible" in question
    ? question
    : {
        requestId: question.requestId,
        createdAt: question.createdAt,
        questions: question.questions.map((one) => ({
          ...one,
          multiSelect: one.multiSelect ?? false,
        })),
        responseCapability: question.responseCapability,
        dismissible: false,
      };

/** What is asked of the person in the conversation of `threadRef`, oldest first. */
export function conversationAsks({
  threadRef: { environmentId, threadId },
  botId,
  own,
  waited,
  left,
  listed,
  loading,
  places,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly botId: BotId | null;
  readonly own: ReadonlyArray<ThreadPendingUserInput>;
  /** What the bots it waits for ask. */
  readonly waited: ReadonlyArray<BotAsk>;
  /** The questions of these bots that something begun here did not leave for. */
  readonly left: ReadonlyArray<WaitedQuestion>;
  /** The questions the inbox still has; null while nothing tells. */
  readonly listed: ReadonlyArray<RuntimeRequestId> | null;
  /** What these bots ask is about to come: until then, `places` holds where it stood. */
  readonly loading: boolean;
  readonly places: ReadonlyArray<AskPlace>;
}): ReadonlyArray<ConversationAsk> {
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

/**
 * Puts what is asked of the person where it came among the rows of a conversation. `canFollow` is
 * false for a row that a question cannot stand before, `isLast` true for the line of what the agent
 * does now, which stays under everything. The same rows come back when nothing is asked.
 */
export function withAsks<Row extends { readonly createdAt: string | null }>(
  rows: ReadonlyArray<Row>,
  asks: ReadonlyArray<ConversationAsk>,
  {
    answered,
    canFollow,
    isLast,
    toRow,
  }: {
    /** The questions that already are rows. */
    readonly answered: ReadonlySet<RuntimeRequestId>;
    readonly canFollow: (row: Row) => boolean;
    readonly isLast: (row: Row) => boolean;
    readonly toRow: (ask: ConversationAsk) => Row;
  },
): ReadonlyArray<Row> {
  const oldest = rows[0]?.createdAt ?? null;
  const placed = asks.filter(
    (ask) =>
      !answered.has(ask.requestId) &&
      // Otherwise its place is in the part of the conversation that is not loaded.
      (isOpenAsk(ask) || oldest === null || ask.createdAt >= oldest),
  );
  if (placed.length === 0) return rows;
  const result = [...rows];
  for (const ask of placed) {
    const next = result.findIndex(
      (row) =>
        canFollow(row) && row.createdAt !== null && row.createdAt > ask.createdAt && !isLast(row),
    );
    const last = result.at(-1);
    const end = last !== undefined && isLast(last) ? result.length - 1 : result.length;
    result.splice(next === -1 ? end : next, 0, toRow(ask));
  }
  return result;
}

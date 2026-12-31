import {
  type AnsweredQuestionAsk,
  type AskSource,
  type ConversationAsk,
  withAsks,
} from "@yunoo/client-runtime/state/conversationAsks";
import type { RuntimeRequestId } from "@yunoo/contracts";

import type { ThreadFeedRow } from "./pending-thread-feed";

/** What is asked of the person, or what they answered, where it came in the conversation. */
export interface QuestionRow {
  readonly type: "question";
  readonly id: string;
  readonly createdAt: string;
  /** Undefined for a question that is not in the history of this thread. */
  readonly historyEndOrdinal: number | undefined;
  readonly ask: ConversationAsk;
  /** One card is open at a time; the others that wait are a line. */
  readonly open: boolean;
}

export const questionRowId = (requestId: RuntimeRequestId) => `question:${requestId}`;

interface QuestionFeedInput {
  readonly asks: ReadonlyArray<ConversationAsk>;
  readonly openId: string | null;
  /** This conversation, for the questions of its own agent. */
  readonly own: Pick<AskSource, "environmentId" | "threadId" | "botId">;
  readonly answeredByAgent: ReadonlySet<RuntimeRequestId>;
}

function sameAsk(left: ConversationAsk, right: ConversationAsk): boolean {
  const keys = Object.keys(left);
  const others = new Map(Object.entries(right));
  return (
    keys.length === others.size &&
    Object.entries(left).every(([key, value]) => others.has(key) && others.get(key) === value)
  );
}

/** The question a row of the work log answers, as an ask of this thread. */
function answeredOwn(
  row: ThreadFeedRow,
  { answeredByAgent, own }: QuestionFeedInput,
): AnsweredQuestionAsk | null {
  if (row.type !== "activity-group" || row.activities.length !== 1) return null;
  const [activity] = row.activities;
  const item = activity?.projectedItem.item;
  const answer = activity?.workEntry.questionAnswer;
  if (activity === undefined || answer === undefined || item?.type !== "user_input_request") {
    return null;
  }
  return {
    kind: "answered",
    ...own,
    requestId: item.requestId,
    createdAt: row.createdAt,
    waited: false,
    questions: item.questions,
    answers: answer.answers,
    attachments: answer.attachmentsByQuestionId,
    answeredAt: activity.createdAt,
    by: answeredByAgent.has(item.requestId) ? "agent" : "person",
  };
}

/** The rows an opened fold shows: a question does not come between the steps of the work. */
const foldedRowIds = (rows: ReadonlyArray<ThreadFeedRow>): ReadonlySet<string> =>
  new Set(
    rows.flatMap((row) =>
      row.type === "run-fold"
        ? (row.workRowIds ?? [])
        : row.type === "message"
          ? (row.workFold?.workRowIds ?? [])
          : [],
    ),
  );

/**
 * Puts what is asked of the person where it came, by the rules every client shares. An answered
 * question of this thread is a row already: it takes the place of its open card under the same id,
 * so the card can fold into it. A row that says the same as before stays the same object.
 */
export function createQuestionArranger() {
  const known = new Map<string, QuestionRow>();

  const questionRow = (
    ask: ConversationAsk,
    open: boolean,
    historyEndOrdinal?: number,
  ): QuestionRow => {
    const id = questionRowId(ask.requestId);
    const previous = known.get(id);
    if (
      previous !== undefined &&
      previous.open === open &&
      previous.historyEndOrdinal === historyEndOrdinal &&
      sameAsk(previous.ask, ask)
    ) {
      return previous;
    }
    const row: QuestionRow = {
      type: "question",
      id,
      createdAt: ask.createdAt,
      historyEndOrdinal,
      ask,
      open,
    };
    known.set(id, row);
    return row;
  };

  return (
    rows: ReadonlyArray<ThreadFeedRow>,
    input: QuestionFeedInput,
  ): ReadonlyArray<ThreadFeedRow> => {
    const answered = new Set<RuntimeRequestId>();
    const exchanged = rows.map((row) => {
      const ask = answeredOwn(row, input);
      if (ask === null || row.type !== "activity-group") return row;
      answered.add(ask.requestId);
      return questionRow(ask, false, row.activities[0]?.projectedItem.item.ordinal);
    });
    const folded = foldedRowIds(rows);
    return withAsks<ThreadFeedRow>(answered.size === 0 ? rows : exchanged, input.asks, {
      answered,
      canFollow: (row) =>
        !folded.has(row.id) &&
        (row.type === "message" ||
          row.type === "sent-message" ||
          row.type === "html-render" ||
          row.type === "run-fold" ||
          row.type === "bot-mail-group" ||
          row.type === "bot-requests" ||
          row.type === "question"),
      isLast: (row) => row.type === "live-status",
      toRow: (ask) => questionRow(ask, ask.requestId === input.openId),
    });
  };
}

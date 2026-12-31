import type { ConversationAsk } from "@yunoo/client-runtime/state/conversationAsks";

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

export const questionRowId = (requestId: string) => `question:${requestId}`;

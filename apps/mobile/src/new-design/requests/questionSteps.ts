import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import type { ThreadUserInputQuestion } from "@yunoo/client-runtime/state/thread-requests";

type Drafts = Readonly<Record<string, PendingUserInputDraftAnswer>>;

export const optionValue = (option: ThreadUserInputQuestion["options"][number]) =>
  option.value ?? option.label.trim();

/** Whether one question can be left: it has an answer, or does not need one. */
export const questionIsSettled = (question: ThreadUserInputQuestion, drafts: Drafts) =>
  buildPendingUserInputAnswers([question], drafts) !== null;

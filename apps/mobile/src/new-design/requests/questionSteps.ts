import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import { optionTitle } from "@yunoo/client-runtime/state/inbox";
import type { ThreadUserInputQuestion } from "@yunoo/client-runtime/state/thread-requests";

type Drafts = Readonly<Record<string, PendingUserInputDraftAnswer>>;

export const optionValue = (option: ThreadUserInputQuestion["options"][number]) =>
  option.value ?? option.label.trim();

/** Whether one question can be left: it has an answer, or does not need one. */
export const questionIsSettled = (question: ThreadUserInputQuestion, drafts: Drafts) =>
  buildPendingUserInputAnswers([question], drafts) !== null;

/** What was answered, as one would say it. Null while nothing was. */
export function answerText(question: ThreadUserInputQuestion, drafts: Drafts): string | null {
  const draft = drafts[question.id];
  const picked = question.options
    .filter((option) => isPendingUserInputOptionSelected(question, draft, optionValue(option)))
    .map((option) => optionTitle(option.label));
  const said = [...picked, draft?.customAnswer?.trim() ?? ""].filter((part) => part !== "");
  return said.length === 0 ? null : said.join(", ");
}

/** How many choices are taken, for the button that sends them. */
export const pickedCount = (question: ThreadUserInputQuestion, drafts: Drafts) =>
  question.options.filter((option) =>
    isPendingUserInputOptionSelected(question, drafts[question.id], optionValue(option)),
  ).length;

/** Two short answers stand side by side; anything longer takes the whole width. */
export const sitsBeside = (question: ThreadUserInputQuestion) =>
  question.options.length === 2 &&
  question.multiSelect !== true &&
  question.options.every(
    ({ label, description, preview }) =>
      !preview &&
      optionTitle(label) === label &&
      label.length <= 18 &&
      (description?.length ?? 0) <= 60,
  );

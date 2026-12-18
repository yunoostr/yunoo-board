import type { InboxAsk, InboxItem, OrchestrationV2UserInputQuestion } from "@yunoo/contracts";

// Claude and Codex agents are told to mark the option they recommend with "(Recommended)".
const RECOMMENDED = /\(recommended\)/i;

/** Recommended options first. The only place that reads the marker: `recommended` indexes this order. */
export const recommendedFirst = (question: OrchestrationV2UserInputQuestion) => ({
  ...question,
  options: [
    ...question.options.filter((option) => RECOMMENDED.test(option.label)),
    ...question.options.filter((option) => !RECOMMENDED.test(option.label)),
  ],
});

/** Per question id, the recommended option indexes of questions already put through `recommendedFirst`. */
function recommendedOptions(
  questions: ReadonlyArray<OrchestrationV2UserInputQuestion>,
): Record<string, ReadonlyArray<number>> | undefined {
  const found: Record<string, ReadonlyArray<number>> = {};
  for (const question of questions) {
    const indexes = question.options.flatMap((option, index) =>
      RECOMMENDED.test(option.label) ? [index] : [],
    );
    if (indexes.length === 0) continue;
    // A single choice has one recommended option; a multiple choice may have several.
    found[question.id] = question.multiSelect === true ? indexes : indexes.slice(0, 1);
  }
  return Object.keys(found).length === 0 ? undefined : found;
}

/** What the item asks of the owner, from its state alone. Updates ask nothing. */
export function inboxAsk(item: InboxItem): InboxAsk | undefined {
  switch (item.kind) {
    case "question": {
      const recommended = recommendedOptions(item.questions);
      return recommended === undefined ? { type: "answer" } : { type: "answer", recommended };
    }
    case "approval":
      return { type: "approve" };
    case "issue-plan":
      return {
        type: item.failed === true ? "retry-plan" : "approve-plan",
        identifier: item.identifier,
      };
    case "pr-ready":
      return { type: "merge", number: item.pullRequest.number };
    case "between-bots": {
      const latest = item.messages.findLast((message) => message.status === "held");
      return latest === undefined
        ? undefined
        : { type: "let-continue", fromBotId: latest.fromBotId, toBotId: latest.toBotId };
    }
    case "task-done":
    case "preview-ready":
      return undefined;
  }
}

export const withAsk = (item: InboxItem): InboxItem => {
  const ask = inboxAsk(item);
  return ask === undefined ? item : { ...item, ask };
};

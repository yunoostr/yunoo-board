import type { BotId, BotMessage } from "@yunoo/contracts";

/** The bots of an exchange in the order they first appear, each once. */
export const exchangeParticipantIds = (
  messages: ReadonlyArray<Pick<BotMessage, "fromBotId" | "toBotId">>,
): ReadonlyArray<BotId> => [
  ...new Set(messages.flatMap((message) => [message.fromBotId, message.toBotId])),
];

/** The subject, or the first line of the body when there is none. */
export const exchangeMessageTitle = (message: Pick<BotMessage, "subject" | "body">) =>
  message.subject.trim() || (message.body.trim().split("\n")[0] ?? "");

/** "A", "A and B", "A, B and C": `and` is the translated word. */
export function joinNames(names: ReadonlyArray<string>, and: string): string {
  const last = names.at(-1);
  if (last === undefined) return "";
  return names.length === 1 ? last : `${names.slice(0, -1).join(", ")} ${and} ${last}`;
}

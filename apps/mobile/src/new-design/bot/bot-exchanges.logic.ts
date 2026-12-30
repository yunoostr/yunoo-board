import type { BotId, BotMessage, BotMessageId } from "@yunoo/contracts";

/** Messages between two bots that answer one another, from the first one sent. */
export interface BotExchange {
  readonly id: BotMessageId;
  /** What opened it: its subject names the exchange. */
  readonly head: BotMessage;
  readonly otherBotId: BotId;
  readonly count: number;
  /** `open` while an answer is expected, `undelivered` when the last message never arrived. */
  readonly state: "open" | "done" | "undelivered";
}

function exchangeState(messages: ReadonlyArray<BotMessage>): BotExchange["state"] {
  if (messages.at(-1)?.status === "dropped") return "undelivered";
  const answered = new Set(
    messages.flatMap((message) => (message.status === "dropped" ? [] : (message.inReplyTo ?? []))),
  );
  const expectsAnswer = messages.some(
    (message) =>
      message.type !== "reply" &&
      message.status !== "answered" &&
      message.status !== "dropped" &&
      message.continuedWithout !== true &&
      !answered.has(message.id),
  );
  return expectsAnswer ? "open" : "done";
}

/** The exchanges a bot takes part in, the one that moved last first. `messages` are oldest first. */
export function botExchanges(
  messages: ReadonlyArray<BotMessage>,
  botId: BotId,
): ReadonlyArray<BotExchange> {
  const exchanges = new Map<BotMessageId, Array<BotMessage>>();
  for (const message of messages) {
    const letters = exchanges.get(message.exchangeId);
    if (letters === undefined) exchanges.set(message.exchangeId, [message]);
    else letters.push(message);
  }
  return [...exchanges]
    .flatMap(([id, letters]) => {
      const own = letters.find(
        (message) => message.fromBotId === botId || message.toBotId === botId,
      );
      const head = letters[0];
      const last = letters.at(-1);
      if (own === undefined || head === undefined || last === undefined) return [];
      const exchange: BotExchange = {
        id,
        head,
        otherBotId: own.fromBotId === botId ? own.toBotId : own.fromBotId,
        count: letters.length,
        state: exchangeState(letters),
      };
      return [{ exchange, movedAt: last.createdAt }];
    })
    .sort((left, right) => right.movedAt.localeCompare(left.movedAt))
    .map(({ exchange }) => exchange);
}

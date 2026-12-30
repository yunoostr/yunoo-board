import type { BotId, BotMessage } from "@yunoo/contracts";

import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import {
  type ActivityDirection,
  type ActivityKind,
  type BotActivityEntry,
  botActivityFeed,
  type MailState,
} from "../../bots/botProfile.logic";

export type BotLetter = Extract<BotActivityEntry, { readonly direction: string }>;
export type BotTaskEntry = Extract<BotActivityEntry, { readonly kind: "task" }>;

/** A message between two bots, with the answers it got. */
export interface BotExchange {
  readonly key: string;
  readonly kind: "exchange";
  /** The last sign of it. */
  readonly at: string;
  /** What opened it; a reply when the message it answers is too old to be known here. */
  readonly head: BotLetter;
  /** `head` and what followed, oldest first. */
  readonly letters: ReadonlyArray<BotLetter>;
  readonly state: MailState;
}

/** The exchanges of a bot, and the starts and ends of its threads, newest first. */
export function botExchanges(
  threads: ReadonlyArray<BotThread>,
  messages: ReadonlyArray<BotMessage>,
  botId: BotId,
): { readonly exchanges: ReadonlyArray<BotExchange>; readonly tasks: ReadonlyArray<BotTaskEntry> } {
  const tasks: Array<BotTaskEntry> = [];
  const byExchange = new Map<string, [BotLetter, ...Array<BotLetter>]>();
  for (const entry of botActivityFeed(threads, messages, botId).toReversed()) {
    if (entry.kind === "task") {
      tasks.push(entry);
      continue;
    }
    const known = byExchange.get(entry.message.exchangeId);
    if (known === undefined) byExchange.set(entry.message.exchangeId, [entry]);
    else known.push(entry);
  }
  const exchanges = Array.from(byExchange, ([key, letters]): BotExchange => {
    const [head] = letters;
    const last = letters.at(-1) ?? head;
    return {
      key,
      kind: "exchange",
      at: last.at,
      head,
      letters,
      // A last message that did not arrive says more than an earlier answer.
      state: last.state === "dropped" || last.state === "held" ? last.state : head.state,
    };
  });
  return {
    exchanges: exchanges.toSorted((left, right) => right.at.localeCompare(left.at)),
    tasks: tasks.toReversed(),
  };
}

/** Replies are read in their exchange, so asking for them shows the exchanges that hold one. */
export function filterExchanges(
  exchanges: ReadonlyArray<BotExchange>,
  filter: {
    readonly direction: ActivityDirection;
    readonly kind: Exclude<ActivityKind, "task">;
  },
): ReadonlyArray<BotExchange> {
  return exchanges.filter(({ head, letters }) =>
    (filter.kind === "reply" ? letters : [head]).some(
      (letter) =>
        (filter.kind === "all" || letter.kind === filter.kind) &&
        (filter.direction === "all" || letter.direction === filter.direction),
    ),
  );
}

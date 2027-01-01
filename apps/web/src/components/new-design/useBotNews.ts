import { useAtomValue } from "@effect/atom-react";
import { type BotThread, latestBotMessage } from "@yunoo/client-runtime/state/botStatus";
import { parseThreadKey, threadKey } from "@yunoo/client-runtime/state/entities";
import { threadRuntimeIsActive } from "@yunoo/client-runtime/state/models";
import { Atom } from "effect/reactivity";

import { environmentThreadShells } from "~/state/threads";

/** What a bot said last, and when one of its threads last moved. */
export interface BotNews {
  readonly message: ReturnType<typeof latestBotMessage>;
  readonly at: string | null;
}

const newsOf = (threads: ReadonlyArray<BotThread>): BotNews => {
  const message = latestBotMessage(threads);
  return {
    message,
    at: threads.reduce<string | null>(
      (newest, { updatedAt }) => (newest === null || updatedAt > newest ? updatedAt : newest),
      message?.at ?? null,
    ),
  };
};

// The row shows a time to the minute: "2026-12-10T10:42".
const minuteOf = (at: string | null) => at?.slice(0, 16);

const NO_NEWS: Atom.Atom<BotNews> = Atom.make({ message: null, at: null });
/** By the keys of the running threads. Changes only when the row would show something else. */
const runningNewsAtom = Atom.family((keys: string) =>
  Atom.make((get) =>
    newsOf(
      keys
        .split("\n")
        .flatMap((key) => get(environmentThreadShells.threadShellAtom(parseThreadKey(key))) ?? []),
    ),
  ).pipe(
    Atom.withEquality<BotNews>(
      (left, right) =>
        left.message?.id === right.message?.id &&
        left.message?.text === right.message?.text &&
        left.message?.at === right.message?.at &&
        minuteOf(left.at) === minuteOf(right.at),
    ),
    Atom.withLabel("web-bot-running-news"),
  ),
);

/**
 * The news of a bot from its quiet threads. Those keep the message and the time a run started with,
 * so the threads that run are read live here: the rest of the list stays still.
 */
export function useBotNews(threads: ReadonlyArray<BotThread>): BotNews {
  const running = threads
    .filter(({ runtime }) => threadRuntimeIsActive(runtime))
    .map(({ environmentId, id }) => threadKey({ environmentId, threadId: id }))
    .join("\n");
  const live = useAtomValue(running === "" ? NO_NEWS : runningNewsAtom(running));
  const held = newsOf(threads);
  return {
    message:
      live.message !== null && (held.message === null || live.message.at >= held.message.at)
        ? live.message
        : held.message,
    at: live.at !== null && (held.at === null || live.at >= held.at) ? live.at : held.at,
  };
}

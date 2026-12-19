import { useEffect, useReducer } from "react";

import { type BotThread, botMood, botMoodExpiresAt } from "@yunoo/client-runtime/state/botStatus";

// The tick keys the compiler's cache: a zero-argument Date.now() would be read once and kept.
const readClock = (_tick: number) => Date.now();

/** The bot's mood, re-read by one timeout armed at the lapse of "done" or "error"; nothing runs while idle. */
export function useBotMood(threads: ReadonlyArray<BotThread>) {
  const [tick, rerender] = useReducer((count: number) => count + 1, 0);
  const now = readClock(tick);
  const mood = botMood(threads, now);
  const expiresAt = botMoodExpiresAt(threads, now);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timeout is an external clock; the render only re-reads it
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setTimeout(rerender, Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return mood;
}

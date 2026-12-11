import { useEffect, useState } from "react";

import { type BotThread, botMood, botMoodExpiresIn } from "./botStatus";

/** The bot's mood, re-read by one timeout armed at the lapse of "done" or "error"; nothing runs while idle. */
export function useBotMood(threads: ReadonlyArray<BotThread>, waitedOn: ReadonlyArray<string>) {
  const [now, setNow] = useState(() => Date.now());
  const mood = botMood(threads, waitedOn, now);
  const expiresIn = botMoodExpiresIn(threads, now);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timeout is an external clock; the render only re-reads it
  useEffect(() => {
    if (expiresIn === null) return;
    const timer = setTimeout(() => setNow(Date.now()), expiresIn);
    return () => clearTimeout(timer);
  }, [expiresIn]);
  return mood;
}

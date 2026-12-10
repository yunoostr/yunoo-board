import type { BotId } from "@yunoo/contracts";

import { resolveThreadStatusPill } from "../Sidebar.logic";

type BotThread = Parameters<typeof resolveThreadStatusPill>[0]["thread"];

/** The threads a bot works on. Empty until threads carry the id of their bot. */
export function botThreads(_botId: BotId): ReadonlyArray<BotThread> {
  return [];
}

export function summarizeBotThreads(threads: ReadonlyArray<BotThread>) {
  let running = 0;
  let needsDecision = 0;
  for (const thread of threads) {
    if (thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingSubagentRequest) {
      needsDecision += 1;
    } else if (resolveThreadStatusPill({ thread })?.pulse === true) {
      running += 1;
    }
  }
  return { running, needsDecision };
}

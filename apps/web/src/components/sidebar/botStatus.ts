import type { BotId, EnvironmentId } from "@yunoo/contracts";

import type { SidebarThreadSummary } from "../../types";
import { resolveThreadStatusPill } from "../Sidebar.logic";

export type BotThread = SidebarThreadSummary;
type BotThreadStatus = Parameters<typeof resolveThreadStatusPill>[0]["thread"];

/** The bot's threads in this environment, settled ones included; archived and deleted ones are out. */
export function botThreads<
  Thread extends Pick<BotThread, "environmentId" | "archivedAt" | "deletedAt"> & {
    readonly source: { readonly botId?: BotId | undefined };
  },
>(threads: ReadonlyArray<Thread>, environmentId: EnvironmentId | null, botId: BotId) {
  return threads.filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.source.botId === botId &&
      thread.archivedAt === null &&
      thread.deletedAt === null,
  );
}

export function summarizeBotThreads(threads: ReadonlyArray<BotThreadStatus>) {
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

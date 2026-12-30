import {
  threadPullRequestKeyOf,
  threadPullRequestsOf,
} from "@yunoo/client-runtime/thread-pull-requests";
import { threadIssueKeyOf, type Bot, type BotId, type EnvironmentId } from "@yunoo/contracts";

import { useEnvironmentBots } from "~/state/bots";
import { useThreadShells } from "~/state/entities";

export interface LinkedBot {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}

type Thread = Parameters<typeof threadPullRequestsOf>[0] & {
  readonly environmentId: EnvironmentId;
  readonly botId?: BotId | null | undefined;
  readonly updatedAt: string;
  readonly issues?: ReadonlyArray<Parameters<typeof threadIssueKeyOf>[0]> | undefined;
};

/**
 * The bot at work on each issue and pull request: the one whose thread links it, the latest
 * touched thread first.
 */
export function linkBots(
  threads: ReadonlyArray<Thread>,
  bots: ReadonlyArray<LinkedBot>,
): {
  readonly issues: ReadonlyMap<string, LinkedBot>;
  readonly pullRequests: ReadonlyMap<string, LinkedBot>;
} {
  const issues = new Map<string, LinkedBot>();
  const pullRequests = new Map<string, LinkedBot>();
  const withBot = threads
    .filter((thread) => thread.botId != null)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  for (const thread of withBot) {
    const linked = bots.find(
      (entry) => entry.environmentId === thread.environmentId && entry.bot.id === thread.botId,
    );
    if (linked === undefined) continue;
    for (const link of thread.issues ?? []) {
      const key = threadIssueKeyOf(link);
      if (!issues.has(key)) issues.set(key, linked);
    }
    for (const link of threadPullRequestsOf(thread)) {
      if (link.source === "stack-dismissed") continue;
      const key = threadPullRequestKeyOf(link);
      if (!pullRequests.has(key)) pullRequests.set(key, linked);
    }
  }
  return { issues, pullRequests };
}

export function useLinkedBots(enabled: boolean) {
  const threads = useThreadShells(enabled);
  const { entries } = useEnvironmentBots();
  return linkBots(threads, entries);
}

import { useAtomValue } from "@effect/atom-react";
import {
  threadPullRequestKeyOf,
  threadPullRequestsOf,
} from "@yunoo/client-runtime/thread-pull-requests";
import { threadIssueKeyOf, type Bot, type BotId, type EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { environmentBotsAtom } from "~/state/bots";
import { environmentThreadShells } from "~/state/threads";

export interface LinkedBot {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}

interface LinkedBots {
  readonly issues: ReadonlyMap<string, LinkedBot>;
  readonly pullRequests: ReadonlyMap<string, LinkedBot>;
}

type Thread = Parameters<typeof threadPullRequestsOf>[0] & {
  readonly environmentId: EnvironmentId;
  readonly source: { readonly botId?: BotId | undefined };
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
): LinkedBots {
  const issues = new Map<string, LinkedBot>();
  const pullRequests = new Map<string, LinkedBot>();
  const withBot = threads
    .filter((thread) => thread.source.botId !== undefined)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  for (const thread of withBot) {
    const linked = bots.find(
      (entry) =>
        entry.environmentId === thread.environmentId && entry.bot.id === thread.source.botId,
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

const NO_LINKED_BOTS: LinkedBots = { issues: new Map(), pullRequests: new Map() };

function sameLinks(left: LinkedBots["issues"], right: LinkedBots["issues"]): boolean {
  if (left.size !== right.size) return false;
  for (const [key, linked] of left) {
    const other = right.get(key);
    if (other?.bot !== linked.bot || other.environmentId !== linked.environmentId) return false;
  }
  return true;
}

/**
 * Reads every thread, those the tag filter hides included, but changes only with a link: a thread
 * that writes must not draw the whole list again.
 */
const linkedBotsAtom = Atom.make((get): LinkedBots =>
  linkBots(get(environmentThreadShells.threadShellsAtom), get(environmentBotsAtom).entries),
).pipe(
  Atom.withEquality<LinkedBots>(
    (left, right) =>
      sameLinks(left.issues, right.issues) && sameLinks(left.pullRequests, right.pullRequests),
  ),
  Atom.withLabel("web-linked-bots"),
);
const NO_LINKED_BOTS_ATOM = Atom.make(NO_LINKED_BOTS).pipe(Atom.withLabel("web-linked-bots:none"));

export function useLinkedBots(enabled: boolean): LinkedBots {
  return useAtomValue(enabled ? linkedBotsAtom : NO_LINKED_BOTS_ATOM);
}

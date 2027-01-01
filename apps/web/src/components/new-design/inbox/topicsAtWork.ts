import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { resolveThreadDot } from "@yunoo/client-runtime/state/thread-dot";
import { isListedThreadLineage, threadIssueKeyOf } from "@yunoo/contracts";

type Waiting = {
  readonly environmentId: EnvironmentInboxItem["environmentId"];
  readonly item: Pick<EnvironmentInboxItem["item"], "threadId" | "ticket">;
};

/** The topic a thread is about: its first issue, or itself. The server groups requests alike. */
const topicOf = (thread: EnvironmentThreadShell) => {
  const [issue] = (thread.issues ?? []).toSorted((left, right) =>
    left.linkedAt.localeCompare(right.linkedAt),
  );
  return issue === undefined ? thread.id : threadIssueKeyOf(issue);
};

/**
 * The topics that move on without the owner, one thread each, the last one touched first: at work,
 * and with nothing of theirs waiting in the inbox.
 */
export function movingTopics(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  waiting: ReadonlyArray<Waiting>,
): ReadonlyArray<EnvironmentThreadShell> {
  const asks = new Set(
    waiting.flatMap(({ environmentId, item }) => [
      `${environmentId}/${item.threadId}`,
      ...(item.ticket === undefined ? [] : [`${environmentId}/${item.ticket.key}`]),
    ]),
  );
  const topics = new Map<string, EnvironmentThreadShell>();
  for (const thread of threads.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const { dot, connection } = resolveThreadDot(thread);
    if (dot !== "working" || connection !== null || thread.archivedAt !== null) continue;
    if (!isListedThreadLineage(thread.source.lineage)) continue;
    const topic = `${thread.environmentId}/${topicOf(thread)}`;
    if (asks.has(topic) || asks.has(`${thread.environmentId}/${thread.id}`)) continue;
    if (!topics.has(topic)) topics.set(topic, thread);
  }
  return [...topics.values()];
}

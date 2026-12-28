import {
  BOT_THREADS_AT_ONCE_DEFAULT,
  type Bot,
  isThreadQueued,
  type OrchestrationV2ThreadQueueBlocker,
  type ThreadId,
} from "@yunoo/contracts";
import { findThreadQueueLoop, ownPullRequestLinks } from "@yunoo/shared/threadQueue";
import { mFallback, msg, part, plural, type M } from "gt-i18n";

import type {
  EnvironmentProject,
  EnvironmentThreadShell,
  ThreadStructureThread,
} from "./models.ts";
import { resolveThreadDot, threadDotLabel, type ThreadDotState } from "./threadDot.ts";
import { filterSearchableThreads } from "./threadSearch.ts";

/** A thread beside a queued one: one it waits for, or one that waits for it. */
export interface QueuedThreadLink {
  readonly threadId: ThreadId;
  readonly title: string;
  /** Null when this device has no copy of the thread: deleted, archived, or finished long ago. */
  readonly thread: EnvironmentThreadShell | null;
  /** Null when nothing here tells how the thread stands. */
  readonly state: ThreadDotState | null;
  /** Why the thread will never finish by itself, as the server found it. */
  readonly blocker: OrchestrationV2ThreadQueueBlocker["reason"] | null;
  /** The server no longer waits for it. */
  readonly finished: boolean;
}

type Named = { readonly threadId: ThreadId; readonly title: string };

/** Why a thread that was queued has not started. The first that is true, most in need of you first. */
export type QueuedThreadReason =
  /** The server refused the start. */
  | { readonly type: "start_failed"; readonly message: string }
  /** Taken out of the queue. */
  | { readonly type: "removed" }
  /** The queue skips it. */
  | { readonly type: "archived" | "settled" }
  /** A thread it waits for, maybe through others, needs you before anything can start. */
  | ({
      readonly type: "question" | "awaited_removed" | OrchestrationV2ThreadQueueBlocker["reason"];
      /** The thread that has the question: a subagent's own thread when the subagent asks. */
      readonly openThreadId: ThreadId;
    } & Named)
  | { readonly type: "place" }
  | { readonly type: "threads"; readonly unfinished: ReadonlyArray<QueuedThreadLink> };

export interface QueuedThreadView {
  readonly waitsFor: ReadonlyArray<QueuedThreadLink>;
  /** The queued threads that wait for this one. */
  readonly next: ReadonlyArray<QueuedThreadLink>;
  readonly reason: QueuedThreadReason;
}

const DONE: ThreadDotState = { dot: "done", detail: null, connection: null };

/** Whether the thread is kept with its prompt and never ran. The server refuses messages to it. */
export function isThreadHeldInQueue(
  thread: { readonly source: Pick<EnvironmentThreadShell["source"], "queue"> } | null | undefined,
): boolean {
  return thread?.source.queue != null;
}

/**
 * The message a thread that has not started will start with, which the server keeps on the thread
 * until then, and who sent it. Null once it started: that message is then in the thread itself.
 */
export function queuedThreadMessage(
  thread: Pick<ThreadStructureThread, "queue" | "createdBy" | "creationSource"> | undefined,
) {
  const queue = thread?.queue;
  if (thread === undefined || queue == null) return null;
  const { messageId, text, attachments, context, senderThreadId, scheduledTaskId } = queue.message;
  return {
    // The id it keeps once sent, so its row stays in place when the thread starts.
    id: messageId,
    text,
    attachments,
    context,
    createdAt: queue.queuedAt,
    origin: {
      createdBy: thread.createdBy,
      creationSource: thread.creationSource,
      ...(senderThreadId === undefined ? {} : { senderThreadId }),
      ...(scheduledTaskId === undefined ? {} : { scheduledTaskId }),
    },
  };
}

/** The subagent's own thread when only a subagent of `thread` asks, else `thread`. */
function askingThreadId(
  thread: EnvironmentThreadShell,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ThreadId {
  // The parent shows a subagent's approval in full, but only links to its question.
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest !== "user_input") {
    return thread.id;
  }
  const subagent = threads.find(
    (child) =>
      child.environmentId === thread.environmentId &&
      child.lineage.parentThreadId === thread.id &&
      child.lineage.relationshipToParent === "subagent" &&
      child.hasPendingUserInput,
  );
  return subagent?.id ?? thread.id;
}

function queueLink(
  queue: NonNullable<EnvironmentThreadShell["source"]["queue"]>,
  { threadId, title }: Named,
  thread: EnvironmentThreadShell | null,
): QueuedThreadLink {
  const { hold } = queue;
  const blocker =
    hold.type === "blocked"
      ? (hold.blockers.find((entry) => entry.threadId === threadId)?.reason ?? null)
      : null;
  // An old finished thread can be missing here; the server only holds for the others.
  const finished =
    hold.type === "place" || (hold.type === "threads" && !hold.threadIds.includes(threadId));
  return {
    threadId,
    title: thread?.title ?? title,
    thread,
    state: thread !== null ? resolveThreadDot(thread) : finished ? DONE : null,
    blocker,
    finished,
  };
}

/** The nearest awaited thread that stops the wait until someone acts, looking through queued ones. */
function findObstacle(
  thread: EnvironmentThreadShell,
  byId: ReadonlyMap<ThreadId, EnvironmentThreadShell>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): QueuedThreadReason | null {
  const seen = new Set<ThreadId>([thread.id]);
  let level = [thread];
  while (level.length > 0) {
    const deeper: Array<EnvironmentThreadShell> = [];
    for (const { source } of level) {
      if (source.queue == null) continue;
      for (const named of source.queue.waitsFor) {
        if (seen.has(named.threadId)) continue;
        seen.add(named.threadId);
        const awaited = byId.get(named.threadId) ?? null;
        const { threadId, title, blocker, finished, state } = queueLink(
          source.queue,
          named,
          awaited,
        );
        if (finished) continue;
        const about = { threadId, title, openThreadId: threadId };
        if (blocker !== null) return { type: blocker, ...about };
        if (awaited === null) continue;
        if (state?.dot === "input") {
          return { type: "question", ...about, openThreadId: askingThreadId(awaited, threads) };
        }
        if (awaited.source.queue == null) continue;
        if (awaited.source.queue.hold.type === "removed" && state?.dot !== "done") {
          return { type: "awaited_removed", ...about };
        }
        deeper.push(awaited);
      }
    }
    level = deeper;
  }
  return null;
}

/** What a thread that has not started shows once open, or null when it started. */
export function queuedThreadView(
  thread: EnvironmentThreadShell,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): QueuedThreadView | null {
  const queue = thread.source.queue;
  if (queue == null) return null;
  const local = threads.filter((candidate) => candidate.environmentId === thread.environmentId);
  const byId = new Map(local.map((candidate) => [candidate.id, candidate]));
  const waitsFor = queue.waitsFor.map((link) =>
    queueLink(queue, link, byId.get(link.threadId) ?? null),
  );
  const next = local.flatMap((candidate): QueuedThreadLink[] => {
    const waits = candidate.source.queue;
    return waits != null &&
      waits.hold.type !== "removed" &&
      candidate.archivedAt === null &&
      candidate.settledOverride !== "settled" &&
      waits.waitsFor.some((link) => link.threadId === thread.id)
      ? [
          {
            threadId: candidate.id,
            title: candidate.title,
            thread: candidate,
            state: resolveThreadDot(candidate),
            blocker: null,
            finished: false,
          },
        ]
      : [];
  });
  return { waitsFor, next, reason: resolveReason() };

  function resolveReason(): QueuedThreadReason {
    const { hold } = queue!;
    if (hold.type === "start_failed" || hold.type === "removed") return hold;
    if (thread.archivedAt !== null) return { type: "archived" };
    if (thread.settledOverride === "settled") return { type: "settled" };
    const obstacle = findObstacle(thread, byId, local);
    if (obstacle !== null) return obstacle;
    if (hold.type === "place") return { type: "place" };
    const unfinished =
      hold.type === "threads"
        ? waitsFor.filter((link) => hold.threadIds.includes(link.threadId))
        : waitsFor;
    return { type: "threads", unfinished };
  }
}

/** The state of a queued thread in a few words, to stand before its reason. */
export function queuedThreadTitle(reason: QueuedThreadReason, resolve: M = mFallback): string {
  switch (reason.type) {
    case "start_failed":
      return resolve(msg("Could not start"));
    case "removed":
      return resolve(msg("Out of the queue"));
    case "settled":
      return resolve(msg({ context: "a thread's state: merged or closed" })`Done`);
    default:
      return resolve(msg({ context: "a thread's state: it starts by itself at its turn" })`Queued`);
  }
}

/**
 * How many pull requests of an awaited thread at rest are still to merge; 0 when it has none, so
 * only settling it finishes it. Null when it may still finish without the user.
 */
function leftToMerge({ thread, state }: QueuedThreadLink): number | null {
  if (thread === null) return null;
  if (state?.dot !== "replied" && state?.dot !== "stopped" && state?.dot !== "review") return null;
  const links = ownPullRequestLinks(thread.pullRequests);
  const open = links.filter(({ snapshot }) => snapshot === null || snapshot.state === "open");
  // All closed: the server is about to say so.
  return links.length > 0 && open.length === 0 ? null : open.length;
}

/** Why the thread has not started, in one sentence. */
export function queuedThreadSentence(
  reason: QueuedThreadReason,
  bot: Pick<Bot, "name" | "threadsAtOnce"> | null,
  resolve: M = mFallback,
): string {
  switch (reason.type) {
    case "start_failed":
      return reason.message;
    case "removed":
      return resolve(msg("It will not start by itself."));
    case "archived":
      return resolve(msg("It will not start by itself: it is archived."));
    case "settled":
      return resolve(msg("It will not start by itself: it is settled."));
    case "question":
      return resolve(msg`“${{ title: reason.title }}” is waiting for your answer.`);
    case "failed":
      return resolve(
        msg`It will not start until “${{ title: reason.title }}” recovers from its failure.`,
      );
    case "deleted":
      return resolve(msg`It will not start by itself: “${{ title: reason.title }}” was deleted.`);
    case "pull_request_closed":
      return resolve(
        msg`It will not start by itself: the pull request of “${{ title: reason.title }}” was closed without being merged.`,
      );
    case "awaited_removed":
      return resolve(
        msg`It will not start by itself: “${{ title: reason.title }}” is out of the queue.`,
      );
    case "place": {
      if (bot === null) return resolve(msg("It starts by itself as soon as a place is free."));
      const count = bot.threadsAtOnce ?? BOT_THREADS_AT_ONCE_DEFAULT;
      const { name } = bot;
      return resolve(
        msg`${plural(
          { count },
          {
            one: part`It waits for a place: ${{ name }} already works on ${{ count }} thread.`,
            other: part`It waits for a place: ${{ name }} already works on ${{ count }} threads.`,
          },
        )}`,
      );
    }
    case "threads": {
      const [only] = reason.unfinished;
      if (only === undefined) return resolve(msg("It starts by itself."));
      const count = reason.unfinished.length;
      if (count > 1) {
        return resolve(
          reason.unfinished.every((link) => leftToMerge(link) === null)
            ? msg`It starts by itself after these ${{ count }} threads.`
            : msg`It starts by itself once these ${{ count }} threads are done: pull request merged or, without one, thread settled.`,
        );
      }
      const { title } = only;
      const toMerge = leftToMerge(only);
      if (toMerge === null) return resolve(msg`It starts by itself after “${{ title }}”.`);
      if (toMerge === 0) return resolve(msg`It starts by itself once you settle “${{ title }}”.`);
      return resolve(
        msg`${plural(
          { count: toMerge },
          {
            one: part`It starts by itself once the pull request of “${{ title }}” is merged.`,
            other: part`It starts by itself once the pull requests of “${{ title }}” are merged.`,
          },
        )}`,
      );
    }
  }
}

const BLOCKER_LABELS = {
  failed: msg({ context: "a thread's state" })`Failed`,
  deleted: msg({ context: "a thread's state" })`Deleted`,
  pull_request_closed: msg({ context: "a thread's state" })`Pull request closed`,
} as const;

/** How a linked thread stands, in a word or two; null when nothing here tells. */
export function queuedThreadLinkLabel(
  link: QueuedThreadLink,
  resolve: M = mFallback,
): string | null {
  if (link.blocker !== null) return resolve(BLOCKER_LABELS[link.blocker]);
  if (link.state === null) return null;
  // Said in full on the dot itself, and in the sentence above.
  return link.state.dot === "input" && link.state.connection === null
    ? resolve(msg({ context: "a thread's state: it waits for the user" })`Your turn`)
    : threadDotLabel(link.state, resolve);
}

/**
 * Why `thread` cannot wait for `waitsFor`: the threads that would wait for each other. Null when
 * nothing here tells against it; the server checks again.
 */
export function queuedThreadLoopSentence(
  thread: EnvironmentThreadShell,
  waitsFor: ReadonlyArray<ThreadId>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  resolve: M = mFallback,
): string | null {
  const byId = new Map(
    threads
      .filter((candidate) => candidate.environmentId === thread.environmentId)
      .map((candidate) => [candidate.id, candidate]),
  );
  const loop = findThreadQueueLoop(thread.id, waitsFor, (threadId) => {
    const source = byId.get(threadId)?.source;
    return source?.queue != null && isThreadQueued(source)
      ? source.queue.waitsFor.map((link) => link.threadId)
      : [];
  });
  if (loop === null) return null;
  const names = [...loop, thread.id].map((threadId) =>
    resolve(msg`“${{ name: byId.get(threadId)?.title ?? threadId }}”`),
  );
  return resolve(msg`These threads would wait for each other: ${{ threads: names.join(" → ") }}.`);
}

/**
 * The threads a queued one can wait for: those it waits for already, then the ones closest to it.
 * A choice that makes threads wait for each other stays offered; saving it is refused with the why.
 */
export function awaitableThreads(
  thread: EnvironmentThreadShell,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  /** Main chats of the bots: they never finish, so nothing would start after one. */
  mainThreadIds: ReadonlySet<ThreadId>,
): ReadonlyArray<EnvironmentThreadShell> {
  const chosen = new Set(thread.source.queue?.waitsFor.map((link) => link.threadId));
  const rank = (candidate: EnvironmentThreadShell) =>
    chosen.has(candidate.id)
      ? 0
      : thread.group != null && candidate.group?.id === thread.group.id
        ? 1
        : candidate.projectId === thread.projectId
          ? 2
          : 3;
  return filterSearchableThreads(threads)
    .filter(
      (candidate) =>
        candidate.environmentId === thread.environmentId &&
        candidate.id !== thread.id &&
        !mainThreadIds.has(candidate.id) &&
        (chosen.has(candidate.id) || resolveThreadDot(candidate).dot !== "done"),
    )
    .sort(
      (left, right) => rank(left) - rank(right) || right.updatedAt.localeCompare(left.updatedAt),
    );
}

/** A thread offered in the choice of those a queued one waits for. */
export interface AwaitableThreadChoice {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly state: ThreadDotState | null;
  /** Its group or project, when the queued thread is not in it. */
  readonly place: string | null;
  /** Said when the dot alone would not tell: the thread will never finish. */
  readonly note: string | null;
}

/** What to offer for `thread` to wait for, those it waits for already included, wherever they are. */
export function awaitableThreadChoices(
  thread: EnvironmentThreadShell,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  bots: ReadonlyArray<Pick<Bot, "mainThreadId">>,
  projects: ReadonlyArray<Pick<EnvironmentProject, "environmentId" | "id" | "title">>,
  resolve: M = mFallback,
): ReadonlyArray<AwaitableThreadChoice> {
  const candidates = awaitableThreads(
    thread,
    threads,
    new Set(bots.flatMap((bot) => (bot.mainThreadId === undefined ? [] : [bot.mainThreadId]))),
  );
  const listed = new Set(candidates.map((candidate) => candidate.id));
  const links = queuedThreadView(thread, threads)?.waitsFor ?? [];
  const notes = new Map(
    links.map((link) => [
      link.threadId,
      link.blocker === null ? null : queuedThreadLinkLabel(link, resolve),
    ]),
  );
  return [
    // Deleted, archived or finished long ago: still there to be taken out.
    ...links
      .filter((link) => !listed.has(link.threadId))
      .map(({ threadId, title, state }) => ({
        threadId,
        title,
        state,
        place: null,
        note: notes.get(threadId) ?? null,
      })),
    ...candidates.map((candidate) => ({
      threadId: candidate.id,
      title: candidate.title,
      state: resolveThreadDot(candidate),
      place:
        candidate.group != null && candidate.group.id !== thread.group?.id
          ? candidate.group.name
          : candidate.projectId === thread.projectId
            ? null
            : (projects.find(
                (project) =>
                  project.environmentId === candidate.environmentId &&
                  project.id === candidate.projectId,
              )?.title ?? null),
      note: notes.get(candidate.id) ?? null,
    })),
  ];
}

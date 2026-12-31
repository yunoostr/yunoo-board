import {
  type BotMessage,
  type BotMessageId,
  isEndedWithoutReply,
  type ThreadId,
} from "@yunoo/contracts";

import { type EnvironmentThreadShell, threadRuntimeIsActive } from "./models.ts";

/** A question or handoff a thread sent to another bot, and what came back. */
export interface BotRequest {
  readonly message: BotMessage;
  /** The bot's own answer, else the notice that its task ended without one. */
  readonly reply: BotMessage | null;
  /** `unanswered`: the task ended, and only the server's notice came back. */
  readonly outcome: "waiting" | "answered" | "unanswered";
}

const isAsked = (message: BotMessage) =>
  message.type !== "reply" && (message.status === "delivered" || message.status === "answered");

/** The replies to each message, oldest first as the mail is; a refused one never arrived. */
function repliesByRequest(messages: ReadonlyArray<BotMessage>) {
  const replies = new Map<BotMessageId, BotMessage[]>();
  for (const message of messages) {
    if (message.type !== "reply" || message.inReplyTo === null) continue;
    if (message.status === "dropped" || message.status === "held") continue;
    const known = replies.get(message.inReplyTo);
    if (known) known.push(message);
    else replies.set(message.inReplyTo, [message]);
  }
  return replies;
}

/** The bot's own answer, else the server's notice. */
const preferredReply = (replies: ReadonlyArray<BotMessage>): BotMessage | null =>
  replies.find((reply) => !isEndedWithoutReply(reply)) ?? replies[0] ?? null;

/** The reply to show for a request, among those that arrived. */
const shownReply = (replies: ReadonlyArray<BotMessage> | undefined): BotMessage | null =>
  preferredReply((replies ?? []).filter((reply) => reply.status !== "sent"));

/** The reply to a request the mail itself may no longer have. */
export const replyToRequest = (
  messages: ReadonlyArray<BotMessage>,
  requestId: string,
): BotMessage | null =>
  shownReply(
    messages.filter(
      (message) =>
        message.type === "reply" &&
        message.inReplyTo === requestId &&
        message.status !== "dropped" &&
        message.status !== "held",
    ),
  );

/**
 * What `threadId` asked other bots, oldest first. A message still on its way asks nothing yet, and
 * neither does a question back answer one: only a reply does.
 */
export function botRequestsFrom(
  messages: ReadonlyArray<BotMessage>,
  threadId: ThreadId,
): ReadonlyArray<BotRequest> {
  const replies = repliesByRequest(messages);
  return messages
    .filter((message) => message.fromThreadId === threadId && isAsked(message))
    .map((message) => {
      const reply = shownReply(replies.get(message.id));
      return {
        message,
        reply,
        outcome:
          reply !== null
            ? isEndedWithoutReply(reply)
              ? "unanswered"
              : "answered"
            : message.status === "answered"
              ? "answered"
              : "waiting",
      };
    });
}

/** How a thread's requests and the replies to them find each other in the conversation. */
export interface ThreadBotMail {
  /** The requests the mail still knows, or that a reply names: oldest first. */
  readonly requestIds: ReadonlySet<string>;
  /** The request of each reply its line shows. Any other reply stays a message of its own. */
  readonly requestByReply: ReadonlyMap<string, string>;
  /** The questions other bots asked this thread that it has not answered. */
  readonly openQuestions: ReadonlySet<string>;
  /** The question each answer the owner gave in this thread's place replies to. */
  readonly answersInPlace: ReadonlyMap<string, string>;
  /** Whether a bot ever asked this thread something, answered or not. */
  readonly wasAsked: boolean;
}

/** What a thread knows of its mail before the mail comes: null open questions are not none. */
export interface KnownBotMail extends Pick<ThreadBotMail, "requestIds" | "requestByReply"> {
  readonly openQuestions: ReadonlySet<string> | null;
  readonly answersInPlace: ThreadBotMail["answersInPlace"] | null;
}

export function threadBotMail(
  messages: ReadonlyArray<BotMessage>,
  threadId: ThreadId,
): ThreadBotMail {
  const inMail = messages.flatMap((message) =>
    message.type !== "reply" && message.fromThreadId === threadId ? [message.id] : [],
  );
  const requestByReply = new Map<string, string>();
  const replied = repliesByRequest(messages);
  for (const [requestId, replies] of replied) {
    // A reply on its way enters the thread before it counts as arrived: the one the line is about
    // to show must not appear as a message meanwhile.
    for (const reply of [shownReply(replies), preferredReply(replies)]) {
      if (reply === null || reply.toThreadId !== threadId) continue;
      requestByReply.set(reply.id, requestId);
    }
  }
  // An answered request leaves the mail in time, while the replies to it stay.
  const known = new Set<string>(inMail);
  const left = [...requestByReply.values()].filter((id) => !known.has(id));
  const requestIds = new Set<string>([...left, ...inMail]);
  const openQuestions = new Set<string>(
    messages.flatMap((message) =>
      message.type === "question" &&
      message.toThreadId === threadId &&
      message.status !== "answered" &&
      message.status !== "dropped" &&
      !replied.has(message.id)
        ? [message.id]
        : [],
    ),
  );
  const wasAsked = messages.some(
    ({ type, toThreadId }) => type === "question" && toThreadId === threadId,
  );
  const answersInPlace = new Map<string, string>(
    [...replied].flatMap(([questionId, replies]) =>
      replies.flatMap((reply) =>
        reply.fromOwner && reply.fromThreadId === threadId ? [[reply.id, questionId] as const] : [],
      ),
    ),
  );
  return { requestIds, requestByReply, openQuestions, answersInPlace, wasAsked };
}

export function sameThreadBotMail(left: ThreadBotMail, right: ThreadBotMail): boolean {
  return (
    left.requestIds.size === right.requestIds.size &&
    left.requestByReply.size === right.requestByReply.size &&
    left.wasAsked === right.wasAsked &&
    left.openQuestions.size === right.openQuestions.size &&
    left.answersInPlace.size === right.answersInPlace.size &&
    [...left.answersInPlace.keys()].every((id) => right.answersInPlace.has(id)) &&
    [...left.openQuestions].every((id) => right.openQuestions.has(id)) &&
    [...left.requestIds].every((id) => right.requestIds.has(id)) &&
    [...left.requestByReply].every(
      ([reply, request]) => right.requestByReply.get(reply) === request,
    )
  );
}

/** A reply can take this long to follow the end of its task, or a new task to reach the client. */
const REPLY_GRACE_MS = 20_000;

export type BotTaskState =
  | { readonly kind: "queued" | "working" | "approval" | "input" }
  /** Its task ended a moment ago: the reply is on its way, unless none has come by `until`. */
  | { readonly kind: "ending"; readonly until: number }
  /** No reply can come any more: the task stopped, or was closed. `at` is when. */
  | { readonly kind: "stopped" | "closed"; readonly at: string };

type TaskShell = Pick<
  EnvironmentThreadShell,
  | "archivedAt"
  | "deletedAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "latestRun"
  | "runtime"
>;

/**
 * What the task a request opened is doing. `live` is false while the environment's threads may be
 * out of date: nothing is then said to have ended.
 */
export function botTaskState(
  request: Pick<BotMessage, "createdAt">,
  task: TaskShell | null,
  live: boolean,
  now: number,
): BotTaskState {
  const over = (kind: "stopped" | "closed", at: string): BotTaskState => {
    const until = Date.parse(at) + REPLY_GRACE_MS;
    return now < until ? { kind: "ending", until } : { kind, at };
  };
  if (task === null) return live ? over("closed", request.createdAt) : { kind: "working" };
  const closedAt = task.deletedAt ?? task.archivedAt;
  if (closedAt !== null) return live ? { kind: "closed", at: closedAt } : { kind: "working" };
  if (task.hasPendingApprovals || task.pendingSubagentRequest === "approval") {
    return { kind: "approval" };
  }
  if (task.hasPendingUserInput || task.pendingSubagentRequest === "user_input") {
    return { kind: "input" };
  }
  if (threadRuntimeIsActive(task.runtime)) {
    return {
      kind:
        task.runtime?.status === "queued" || task.runtime?.status === "preparing"
          ? "queued"
          : "working",
    };
  }
  if (task.latestRun === null) return { kind: "queued" };
  // A provider idle between two turns of the same run has not ended.
  if (!live || task.latestRun.completedAt === null) return { kind: "working" };
  return over("stopped", task.latestRun.completedAt);
}

/** A request with the state of its task, while the reply is still to come. */
export interface TrackedBotRequest extends BotRequest {
  /** Null once a reply came. */
  readonly task: BotTaskState | null;
}

/** The person told the bot that asked to go on: a late reply still comes, but nobody waits for it. */
export const isGivenUp = ({ message, outcome }: BotRequest) =>
  outcome === "waiting" && message.continuedWithout === true;

export const isStillWaiting = (request: TrackedBotRequest) =>
  request.outcome === "waiting" &&
  !isGivenUp(request) &&
  request.task?.kind !== "stopped" &&
  request.task?.kind !== "closed";

const endedAt = ({ message, reply, task }: TrackedBotRequest): string =>
  reply?.createdAt ??
  (task?.kind === "stopped" || task?.kind === "closed" ? task.at : message.createdAt);

/**
 * The requests to show while the thread waits: the ones still open, with those asked along with
 * them. Asking again after an answer came starts another wait, so an old answer is not counted in it.
 */
export function requestsInWait<R extends TrackedBotRequest>(
  tracked: ReadonlyArray<R>,
): ReadonlyArray<R> {
  const requests = tracked.filter((request) => !isGivenUp(request));
  const ends = requests
    .filter((request) => !isStillWaiting(request))
    .map(endedAt)
    .sort();
  const waits: R[][] = [];
  let end = 0;
  for (const request of requests) {
    const wait = waits.at(-1);
    const previous = wait?.at(-1);
    if (wait === undefined || previous === undefined) {
      waits.push([request]);
      continue;
    }
    while (end < ends.length && ends[end]! < previous.message.createdAt) end += 1;
    if (end < ends.length && ends[end]! < request.message.createdAt) waits.push([request]);
    else wait.push(request);
  }
  return waits.filter((wait) => wait.some(isStillWaiting)).flat();
}

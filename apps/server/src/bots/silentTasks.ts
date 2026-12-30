import {
  BOT_SILENT_AFTER_MINUTES,
  type BotMessage,
  type BotMessageId,
  BotSilentTaskError,
  type BotSilentTaskInput,
  CommandId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@yunoo/contracts";
import { backgroundWorkHoldsCompletion } from "@yunoo/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import { CONTINUE_PROMPT } from "../orchestration-v2/RestartContinuation.ts";
import type * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

export const SILENCE_CHECK_INTERVAL = Duration.seconds(30);
const isSilentTaskError = Schema.is(BotSilentTaskError);
const SILENT_AFTER_MS = BOT_SILENT_AFTER_MINUTES * 60_000;

/** Open while the model only thinks or writes. Anything else open may take long without a word. */
const QUIET_WHILE_OPEN = new Set<OrchestrationV2TurnItem["type"]>([
  "user_message",
  "assistant_message",
  "reasoning",
  "todo_list",
  "proposed_plan",
]);

/** Someone who opens, renames or files a task says nothing about the bot in it. */
const isSignOfLife = (type: OrchestrationV2DomainEvent["type"]) =>
  !type.startsWith("thread.") && !type.startsWith("checkpoint");

/** The task waits for no one, and nothing it started works for it. */
const mustSpeak = (shell: OrchestrationV2ThreadShell) =>
  shell.pendingRuntimeRequest === null &&
  shell.blockedOnThreadWait !== true &&
  shell.latestRunStopRequested !== true &&
  shell.limitRecovery == null &&
  (shell.runningSubagentCount ?? 0) === 0 &&
  !backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks ?? []) &&
  shell.archivedAt === null &&
  shell.deletedAt === null;

const continueWithoutMessageId = (id: BotMessageId) => `${OWN_MESSAGE.continueWithout}${id}`;

const isOpen = (message: BotMessage | null): message is BotMessage & { toThreadId: ThreadId } =>
  message !== null &&
  message.type !== "reply" &&
  message.status === "delivered" &&
  message.toThreadId !== null;

/**
 * Finds the tasks bots opened at each other that went quiet, and does what the owner chooses about
 * one. A task is silent when nothing it stored moved for `BOT_SILENT_AFTER_MINUTES` while its bot
 * had only to speak; anything unsure leaves it as working.
 */
export const makeSilentTasks = Effect.fn("bots.makeSilentTasks")(function* (options: {
  readonly threads: ThreadManagementService.ThreadManagementService["Service"];
  readonly get: (id: BotMessageId) => Effect.Effect<BotMessage | null, Error>;
  /** Questions and handoffs without an answer. */
  readonly open: Effect.Effect<ReadonlyArray<BotMessage>, Error>;
  readonly publish: (message: BotMessage) => Effect.Effect<unknown>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { threads } = options;
  const actions = yield* Semaphore.make(1);
  /** The silence clients were last told of, by message. */
  const told = new Map<BotMessageId, { readonly threadId: ThreadId; readonly since: string }>();
  // A machine asleep or a server that starts heard nothing: the wait starts over from here.
  let awakeSince = yield* Clock.currentTimeMillis;
  let checkedAt = awakeSince;

  const at = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

  /** The relaunch of this task whose turn has not started; its effect tries until it does. */
  const unstartedRelaunch = Effect.fnUntraced(function* (threadId: ThreadId) {
    const { runs, providerThreads } = yield* threads.getThreadRecords(
      threadId,
      ["runs", "providerThreads"],
      { runStatuses: ["starting"] },
    );
    const run = runs.find(
      ({ status, userMessageId }) =>
        status === "starting" && userMessageId.startsWith(OWN_MESSAGE.silentRelaunch),
    );
    if (run === undefined) return null;
    const { providerSessionId = null } =
      providerThreads.find(({ id }) => id === run.providerThreadId) ?? {};
    return { providerSessionId };
  });

  /** When the task last gave a sign of life, once that is too long ago; null when it is not silent. */
  const silentSince = Effect.fnUntraced(function* (message: BotMessage) {
    if (!isOpen(message) || message.continuedWithout === true) return null;
    const now = yield* Clock.currentTimeMillis;
    const tooRecent = (time: number) => now - time < SILENT_AFTER_MS;
    const from = Math.max(awakeSince, Date.parse(message.createdAt));
    if (tooRecent(from)) return null;
    const [last] = yield* sql<{ readonly at: string }>`
      SELECT occurred_at AS "at" FROM orchestration_events
      WHERE application_event_version = 2 AND aggregate_kind = 'thread'
        AND stream_id = ${message.toThreadId}
        AND event_type NOT LIKE 'thread.%' AND event_type NOT LIKE 'checkpoint%'
      ORDER BY sequence DESC LIMIT 1
    `;
    const since = Math.max(from, last === undefined ? Number.NaN : Date.parse(last.at));
    if (Number.isNaN(since) || tooRecent(since)) return null;
    const shell = yield* threads.getThreadShell(message.toThreadId);
    if (shell === null || shell.activeRunId === null || !mustSpeak(shell)) return null;
    if (shell.status === "starting") {
      // Preparing a workspace takes the time it takes. A relaunch has one: it does not start.
      return (yield* unstartedRelaunch(message.toThreadId)) === null ? null : at(since);
    }
    if (shell.status !== "running") return null;
    const { turnItems } = yield* threads.getThreadRecords(message.toThreadId, ["turnItems"], {
      turnItemRunIds: [shell.activeRunId],
      turnItemStatuses: ["pending", "running", "waiting"],
    });
    if (turnItems.some((item) => !QUIET_WHILE_OPEN.has(item.type))) return null;
    return at(since);
  });

  const marked = (message: BotMessage): BotMessage => {
    const silence = isOpen(message) ? told.get(message.id) : undefined;
    return silence === undefined ? message : { ...message, silentSince: silence.since };
  };

  /** Tells the clients when a silence starts or ends; what cannot be read is not silent. */
  const check = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (now - checkedAt > 3 * Duration.toMillis(SILENCE_CHECK_INTERVAL)) awakeSince = now;
    checkedAt = now;
    const open = yield* options.open;
    const seen = new Set(open.map(({ id }) => id));
    for (const id of told.keys()) if (!seen.has(id)) told.delete(id);
    for (const message of open) {
      const since = yield* silentSince(message).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("reading whether a bot's task went quiet failed", {
            messageId: message.id,
            cause,
          }).pipe(Effect.as(null)),
        ),
      );
      if (since === (told.get(message.id)?.since ?? null)) continue;
      if (since === null || message.toThreadId === null) told.delete(message.id);
      else told.set(message.id, { threadId: message.toThreadId, since });
      yield* options.publish(message);
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("looking for bot tasks that went quiet failed", { cause }),
    ),
  );

  /** A silent task that moves is not silent any more, without waiting for the next check. */
  const noteEvent = (event: Pick<OrchestrationV2DomainEvent, "type" | "threadId">) => {
    const ended = isSignOfLife(event.type)
      ? [...told].flatMap(([id, { threadId }]) => (threadId === event.threadId ? [id] : []))
      : [];
    if (ended.length === 0) return Effect.void;
    for (const id of ended) told.delete(id);
    return Effect.forEach(
      ended,
      (id) =>
        options
          .get(id)
          .pipe(
            Effect.flatMap((message) =>
              message === null ? Effect.void : options.publish(message),
            ),
          ),
      { discard: true },
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("telling that a bot's task moved again failed", { cause }),
      ),
    );
  };

  const wasSent = (messageId: string) =>
    sql<{ readonly sent: number }>`
      SELECT COUNT(*) AS sent FROM orchestration_v2_projection_messages
      WHERE message_id = ${messageId}
    `.pipe(Effect.map((found) => (found[0]?.sent ?? 0) > 0));

  const handleOne = Effect.fn("BotMail.handleSilentTask")(function* (input: BotSilentTaskInput) {
    const refuse = (reason: BotSilentTaskError["reason"], message: string) =>
      new BotSilentTaskError({ reason, message });
    const message = yield* options.get(input.messageId);
    if (!isOpen(message)) {
      return yield* refuse("answered", "This message no longer waits for an answer.");
    }
    const relaunch = input.action === "relaunch";
    const target = relaunch ? message.toThreadId : message.fromThreadId;
    // One silence is one relaunch, whoever clicks and whichever message asked for the task.
    const id = relaunch
      ? `${OWN_MESSAGE.silentRelaunch}${message.toThreadId}:${input.silentSince}`
      : continueWithoutMessageId(message.id);
    if (yield* wasSent(id)) return;
    if ((yield* silentSince(message)) !== input.silentSince) {
      return yield* refuse("not-silent", "This bot has given news since.");
    }
    const shell = yield* threads.getThreadShell(target);
    if (shell === null || shell.deletedAt !== null) {
      return yield* refuse("failed", "This task no longer exists.");
    }
    const unstarted = relaunch ? yield* unstartedRelaunch(target) : null;
    if (unstarted !== null) {
      // Its message is there already: a second one would make it work twice. The buttons stay
      // until its turn starts.
      const { providerSessionId } = unstarted;
      if (providerSessionId !== null) {
        yield* threads.closeUnresponsiveAgent({ threadId: target, providerSessionId });
      }
      return;
    }
    yield* threads.sendToThread({
      projectId: shell.projectId,
      commandId: CommandId.make(id),
      threadId: target,
      messageId: MessageId.make(id),
      text: relaunch ? CONTINUE_PROMPT : input.text,
      attachments: [],
      mode: relaunch ? "restart" : "auto",
      createdBy: relaunch ? "agent" : "user",
      creationSource: "server",
    });
    for (const [messageId, { threadId }] of told) {
      if (relaunch ? threadId === target : messageId === message.id) told.delete(messageId);
    }
    const now = yield* options.get(message.id);
    if (now !== null) yield* options.publish(now);
  });

  const handle = (input: BotSilentTaskInput): Effect.Effect<void, BotSilentTaskError> =>
    actions
      .withPermits(1)(handleOne(input))
      .pipe(
        Effect.tapError((cause) =>
          isSilentTaskError(cause)
            ? Effect.void
            : Effect.logWarning("acting on a silent bot task failed", {
                messageId: input.messageId,
                cause,
              }),
        ),
        Effect.mapError((cause) =>
          isSilentTaskError(cause)
            ? cause
            : new BotSilentTaskError({ reason: "failed", message: cause.message }),
        ),
        // A caller that goes away must not leave clients showing a silence that was dealt with.
        Effect.uninterruptible,
      );

  /** Starts the wait over: signs of life may have been missed until now. */
  const restart = Effect.map(Clock.currentTimeMillis, (now) => {
    awakeSince = now;
    checkedAt = now;
  });

  return { marked, check, noteEvent, handle, restart };
});

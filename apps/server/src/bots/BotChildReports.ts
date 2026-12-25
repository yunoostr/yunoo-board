import {
  CommandId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Notification,
  type OrchestrationV2Run,
  ProviderRequestKind,
  type ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as Bots from "./Bots.ts";

/**
 * Reports the threads a bot's main chat started (`create_threads`) back to that chat: when one
 * finishes, fails or waits for the user, a notice lands in the chat and wakes the bot, as a
 * delegated task wakes its parent. A run the user stopped reports nothing.
 */
export class BotChildReports extends Context.Service<
  BotChildReports,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("yunoo/bots/BotChildReports") {}

const isProviderRequestKind = Schema.is(ProviderRequestKind);
const DETAIL_LIMIT = 2000;
const clip = (text: string) =>
  text.length > DETAIL_LIMIT ? `${text.slice(0, DETAIL_LIMIT - 1)}…` : text;

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const bots = yield* Bots.Bots;

  /**
   * The main chat that started `thread`, or null when no bot's main chat did or that chat is
   * archived or deleted: nothing is posted to it then, and the bot is not woken.
   */
  const mainChatOf = Effect.fnUntraced(function* (thread: OrchestrationV2AppThread) {
    const parentId = thread.spawnedBy?.threadId;
    if (parentId === undefined || thread.botId === undefined || thread.deletedAt !== null) {
      return null;
    }
    const bot = yield* bots.get(thread.botId);
    if (bot.mainThreadId !== parentId) return null;
    // A copy or a side chat of a thread the main chat started keeps its launcher, but the main
    // chat started it only if it wrote in it: the user's copies and side chats report nothing.
    if (
      thread.lineage.relationshipToParent === "fork" &&
      !(yield* projections.getThreadRecords(thread.id, ["messages"], {
        messageRoles: ["user"],
      })).messages.some((message) => message.senderThreadId === parentId)
    ) {
      return null;
    }
    const main = yield* projections.getThreadShell(parentId);
    return main === null || main.archivedAt !== null || main.deletedAt !== null ? null : parentId;
  });

  /**
   * Whether a finish or failure report is due: the main chat wrote to the thread (its first
   * prompt, or a message since), and no finish or failure was reported for a run that ended after
   * that. Only the main chat's messages set it, only such a report clears it: the user's messages,
   * answers to questions, approvals and automatic wakes do neither, but a usage-limit resume does.
   */
  const reportDue = Effect.fnUntraced(function* (threadId: ThreadId, mainThreadId: ThreadId) {
    const { messages, runs } = yield* projections.getThreadRecords(threadId, ["messages", "runs"], {
      messageRoles: ["user"],
    });
    const asked = messages
      .filter((message) => message.senderThreadId === mainThreadId)
      .toSorted((a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt))
      .at(-1);
    if (asked === undefined) return false;
    // The run that took the main chat's latest message, as its own or as a steer.
    const since = runs.find((run) => run.id === asked.runId || run.userMessageId === asked.id);
    if (since === undefined) return true;
    // ponytail: reads every run of the thread; filter by ordinal in the store if threads grow long.
    const ended = runs.filter((run) => run.ordinal >= since.ordinal && run.completedAt !== null);
    if (ended.length === 0) return true;
    const reported = yield* projections.getThreadRecords(mainThreadId, ["messages"], {
      messageIds: ended.map((run) => Orchestrator.botChildReportMessageId(threadId, run.id)),
    });
    const reportedIds = new Set(reported.messages.map((message) => message.id));
    const last = ended
      .filter((run) => reportedIds.has(Orchestrator.botChildReportMessageId(threadId, run.id)))
      .reduce<OrchestrationV2Run | undefined>(
        (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
        undefined,
      );
    if (last === undefined) return true;
    // The automatic resume after a usage limit carries on the run whose failure was reported.
    return runs.some((run) => run.usageLimitContinuationOfRunId === last.id);
  });

  const report = (input: {
    readonly mainThreadId: ThreadId;
    readonly child: OrchestrationV2AppThread;
    /** The run or request this report is about: one report each. */
    readonly key: string;
    readonly outcome: OrchestrationV2Notification["outcome"];
    readonly summary: string;
    readonly detail: string;
    readonly text: string;
  }) => {
    return engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`server:bot-child-report:${input.child.id}:${input.key}`),
      threadId: input.mainThreadId,
      messageId: Orchestrator.botChildReportMessageId(input.child.id, input.key),
      text: input.text,
      notification: {
        source: { kind: "subagent", childThreadId: input.child.id },
        outcome: input.outcome,
        summary: input.summary,
        ...(input.detail === "" ? {} : { detail: clip(input.detail) }),
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
  };

  const handle: BotChildReports["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type === "thread.deleted") return yield* bots.forgetSkillsGiven(event.threadId);
      if (event.type === "run.updated") {
        const status = event.payload.status;
        if (status !== "completed" && status !== "failed") return;
        const child = yield* projections.getThread(event.threadId);
        const mainThreadId = yield* mainChatOf(child);
        if (mainThreadId === null || !(yield* reportDue(child.id, mainThreadId))) return;
        // A queued message, a task or a command still at work: the thread has not finished, as
        // delegate_task reads it.
        if (yield* engine.delegatedTaskResultPending(child.id)) return;
        const title = child.title;
        const link = `Read it with yunoo_thread_read, threadId ${child.id}`;
        if (status === "failed") {
          yield* report({
            mainThreadId,
            child,
            key: event.payload.id,
            outcome: "failed",
            summary: `"${title}" failed`,
            detail: "",
            text: `The thread "${title}" you started failed. ${link}, then tell the user what went wrong and what you will do about it.`,
          });
          return;
        }
        // A run that ended on a question reports the question, not a finish.
        const { runtimeRequests } = yield* projections.getThreadRecords(
          child.id,
          ["runtimeRequests"],
          { runtimeRequestStatuses: ["pending"] },
        );
        if (runtimeRequests.length > 0) return;
        const { messages } = yield* projections.getThreadRecords(child.id, ["messages"], {
          messageRoles: ["assistant"],
          recentMessageLimit: 1,
        });
        yield* report({
          mainThreadId,
          child,
          key: event.payload.id,
          outcome: "completed",
          summary: `"${title}" finished`,
          detail: messages.at(-1)?.text.trim() ?? "",
          text: `The thread "${title}" you started finished. ${link}, then tell the user where the work stands.`,
        });
        return;
      }
      // A question reports once both it and its card are in, whichever event comes last.
      const requestId =
        event.type === "runtime-request.updated"
          ? event.payload.status === "pending"
            ? event.payload.id
            : undefined
          : event.type === "turn-item.updated" &&
              (event.payload.type === "user_input_request" ||
                event.payload.type === "approval_request")
            ? event.payload.requestId
            : undefined;
      if (requestId === undefined) return;
      const request = yield* projections.getRuntimeRequest(event.threadId, requestId);
      if (
        request?.status !== "pending" ||
        (request.kind !== "user_input" && !isProviderRequestKind(request.kind))
      ) {
        return;
      }
      const { turnItems } = yield* projections.getThreadRecords(event.threadId, ["turnItems"], {
        turnItemRequestIds: [request.id],
      });
      // ponytail: a provider that writes no card for its request reports nothing; none does today.
      const card = turnItems.find(
        (item) =>
          (item.type === "user_input_request" || item.type === "approval_request") &&
          item.requestId === request.id,
      );
      if (card === undefined) return;
      const child = yield* projections.getThread(event.threadId);
      const mainThreadId = yield* mainChatOf(child);
      if (mainThreadId === null) return;
      const detail =
        card.type === "user_input_request"
          ? card.questions.map((question) => question.question).join("\n")
          : card.type === "approval_request"
            ? (card.reason ?? card.prompt ?? "")
            : "";
      const title = child.title;
      yield* report({
        mainThreadId,
        child,
        key: request.id,
        outcome: "updated",
        summary: `"${title}" is waiting for the user`,
        detail,
        text:
          request.kind === "user_input"
            ? `The thread "${title}" you started asks a question and waits. Read it with yunoo_pending_request action read, threadId ${child.id}, requestId ${request.id}. Answer it with action respond only when the answer follows from the user's instructions; otherwise tell the user it waits for them. If it is no longer pending, it was answered.`
            : `The thread "${title}" you started waits for the user to approve a ${request.kind} request. You cannot approve it: tell the user it waits for them.`,
      });
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("reporting a bot's thread to its main chat failed", {
            threadId: event.threadId,
            cause,
          }),
        ),
      ),
  );

  const start: BotChildReports["Service"]["start"] = Effect.fn("BotChildReports.start")(
    function* () {
      yield* forkParked(
        Stream.runForEach(engine.streamDomainEvents, handle).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("bot child report event stream failed", { cause }),
          ),
        ),
      );
    },
  );

  return BotChildReports.of({ start, handle });
});

export const layer = Layer.effect(BotChildReports, make);

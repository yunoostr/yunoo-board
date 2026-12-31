import {
  CommandId,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@yunoo/contracts";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as EventSink from "./EventSink.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

type SystemNotice = Extract<OrchestrationV2TurnItem, { readonly type: "system_notice" }>;

export interface RunNotice extends Pick<
  SystemNotice,
  "title" | "message" | "mcpSignIn" | "appCallChanged"
> {
  /** Names the notice in its run: the same one written again replaces the first. */
  readonly signal: string;
}

type ShownItem = Extract<OrchestrationV2TurnItem, { readonly type: "shown" }>;
/** What Yunoo itself writes in a run, beside what the agent of the run does. */
type RunItem =
  | Pick<SystemNotice, "type" | "title" | "message" | "mcpSignIn" | "appCallChanged">
  | Pick<ShownItem, "type" | "title" | "name" | "target">;

/** Writes an item of Yunoo's own in a run. The same `signal` written again replaces the first. */
export const makeRunItems = Effect.gen(function* () {
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  return Effect.fn("runItem.write")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    signal: string,
    item: RunItem,
  ) {
    const now = yield* DateTime.now;
    const commandId = CommandId.make(`command:${signal}:${run.id}`);
    yield* eventSink.write({
      events: [
        {
          id: yield* ids.allocate.event({ threadId, commandId }),
          type: "turn-item.updated",
          threadId,
          runId: run.id,
          ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: {
            id: ids.derive.runSignalTurnItem({ runId: run.id, signal }),
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: run.providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            // EventSink allocates the real position.
            ordinal: 0,
            status: "completed",
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            ...item,
          },
        },
      ],
    });
  });
});

/** Shows yunoo's own notice in the run a thread has going; nothing when it has none. */
export const makeRunNotices = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const write = yield* makeRunItems;
  return Effect.fn("runNotice.write")(function* (threadId: ThreadId, notice: RunNotice) {
    const records = yield* projections.getThreadRecords(threadId, ["runs"]);
    const run = records.runs.findLast(
      (candidate) =>
        (candidate.status === "running" || candidate.status === "waiting") &&
        candidate.providerThreadId !== null,
    );
    if (run === undefined) return;
    const { signal, ...shown } = notice;
    yield* write(threadId, run, signal, { type: "system_notice", ...shown });
  });
});

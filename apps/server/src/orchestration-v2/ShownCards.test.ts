import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  DesignElementId,
  EventId,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ShownCards from "./ShownCards.ts";

const layerStores = EventSink.layer.pipe(
  Layer.provideMerge(
    Layer.merge(
      EventStore.layer,
      ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
    ),
  ),
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(IdAllocator.layer),
);

const threadId = ThreadId.make("thread:chat");
const runId = RunId.make("run:chat");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5" };

it.effect("keeps one card for a page in a turn, over or not, whoever writes it again", () =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const thread: OrchestrationV2AppThread = {
      id: threadId,
      projectId: ProjectId.make("project"),
      title: "Chat",
      createdBy: "user",
      creationSource: "web",
      providerInstanceId: instanceId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      deletedAt: null,
      settledOverride: null,
      settledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      lastVisitedAt: null,
    };
    const run: OrchestrationV2Run = {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId: instanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make("message:chat"),
      rootNodeId: null,
      activeAttemptId: null,
      status: "completed",
      requestedAt: now,
      startedAt: now,
      completedAt: now,
      checkpointId: null,
      contextHandoffId: null,
    };
    yield* sink.write({
      events: [
        {
          id: EventId.make("1"),
          type: "thread.created",
          threadId,
          occurredAt: now,
          payload: thread,
        },
        {
          id: EventId.make("2"),
          type: "run.created",
          threadId,
          runId,
          occurredAt: now,
          payload: run,
        },
      ],
    });
    const card = (page: string, name: string): ShownCards.ShownCard => ({
      threadId,
      runId,
      key: `design:${page}`,
      name,
      target: { tool: "design", threadId, pageId: DesignElementId.make(page) },
    });
    // Each time as a server that just started.
    const write = (what: ShownCards.ShownCard) =>
      ShownCards.ShownCards.pipe(
        Effect.flatMap((cards) => cards.write(what)),
        Effect.provide(ShownCards.layer, { local: true }),
      );
    assert.isTrue(yield* write(card("home", "Page")));
    assert.isTrue(yield* write(card("menu", "Menu")));
    assert.isTrue(yield* write(card("home", "Home")));
    assert.isFalse(yield* write({ ...card("home", "Home"), runId: RunId.make("run:unknown") }));

    const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"]);
    assert.deepEqual(
      turnItems.map((item) => item.type === "shown" && [item.runId, item.name, item.target]),
      [
        [runId, "Home", card("home", "").target],
        [runId, "Menu", card("menu", "").target],
      ],
    );
  }).pipe(Effect.provide(layerStores)),
);

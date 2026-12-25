import { assert, it } from "@effect/vitest";
import { type MilestoneEvent, MilestoneId, ProjectId, RunId, ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as MilestoneHub from "./MilestoneHub.ts";

const settled = (
  id: string,
  options: { readonly child?: boolean; readonly project?: string } = {},
): MilestoneEvent => ({
  id: MilestoneId.make(id),
  type: "thread.run_settled",
  occurredAt: "2026-11-20T00:00:00.000Z",
  projectId: ProjectId.make(options.project ?? "project:a"),
  threadId: ThreadId.make(`thread:${id}`),
  parentThreadId: options.child === true ? ThreadId.make("thread:parent") : null,
  actor: { type: "agent" },
  isSubagentChild: options.child === true,
  runId: RunId.make(`run:${id}`),
  outcome: "completed",
});

it.effect("tells a follower that fell behind the subscriber backlog where its gap is", () =>
  Effect.gen(function* () {
    const hub = yield* MilestoneHub.MilestoneHub;
    const { items } = yield* hub.follow({ cursor: null });
    // Published before the follower reads, so the backlog drops the oldest.
    for (let index = 0; index < 300; index++) yield* hub.publish(settled(`e${index}`));

    const [gap, first] = yield* Stream.runCollect(Stream.take(items, 2));
    assert.strictEqual(gap?._tag, "Gap");
    assert.strictEqual(first?._tag === "Milestone" ? first.event.id : undefined, "e44");
  }).pipe(Effect.scoped, Effect.provide(MilestoneHub.layer)),
);

it.effect("withholds a secret from whoever reads, even one stored after what holds it", () => {
  const secret = "planted-9f27c1d4";
  let known = false;
  const mask = Effect.sync(() =>
    KnownSecrets.maskOf({
      text: (text) => (known ? text.replaceAll(secret, "[withheld]") : text),
      cut: (_, at) => at,
    }),
  );
  return Effect.gen(function* () {
    const hub = yield* MilestoneHub.MilestoneHub;
    const live = yield* hub.subscribe({});
    const { cursor, items } = yield* hub.follow({ cursor: null });
    const common = {
      occurredAt: "2026-11-20T00:00:00.000Z",
      projectId: null,
      threadId: null,
      parentThreadId: null,
      actor: { type: "system" },
      isSubagentChild: false,
      workflowRunId: "run-1",
      workflow: "triage",
      runTitle: `Run ${secret}`,
      parentWorkflowRunId: null,
    } as const;
    const events: ReadonlyArray<MilestoneEvent> = [
      {
        ...common,
        id: MilestoneId.make("asked"),
        type: "workflow.needs_input",
        step: "pick",
        question: `Which ${secret}?`,
      },
      {
        ...common,
        id: MilestoneId.make("paused"),
        type: "workflow.run_paused",
        reason: `Refused ${secret}`,
      },
      {
        ...common,
        id: MilestoneId.make("ended"),
        type: "workflow.run_ended",
        outcome: "stopped",
        detail: `Stopped ${secret}`,
      },
    ];
    for (const event of events) yield* hub.publish(event);
    known = true;
    const read = {
      recent: yield* hub.recent(),
      read: yield* hub.read({ cursor, limit: 10 }),
      subscribe: yield* Stream.runCollect(Stream.take(live, 3)),
      follow: yield* Stream.runCollect(Stream.take(items, 3)),
    };
    for (const [exit, said] of Object.entries(read)) {
      assert.notInclude(JSON.stringify(said), secret, exit);
      assert.include(JSON.stringify(said), "Which [withheld]?", exit);
      assert.include(JSON.stringify(said), "Refused [withheld]", exit);
      assert.include(JSON.stringify(said), "Stopped [withheld]", exit);
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(
      MilestoneHub.layer.pipe(Layer.provide(Layer.succeed(KnownSecrets.KnownSecrets, { mask }))),
    ),
  );
});

// What the owner is told of runs that stopped, on a database in memory.
import { assert, it } from "@effect/vitest";
import type { AutomationId, WorkflowStepFailure } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as Automations from "./Automations.ts";

const layer = Layer.mergeAll(Automations.layer, AutomationInbox.layer).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provide(ServerSettings.layerTest({ automationsEnabled: true })),
);

const created = Effect.flatMap(Automations.Automations, (automations) =>
  Effect.map(
    automations.create({
      name: "Chaque minute",
      graph: { trigger: { type: "interval", everyMinutes: 1 }, steps: [], links: [] },
    }),
    ({ id }) => id,
  ),
);
const NOT_CONNECTED: WorkflowStepFailure = { code: "disconnected", service: "github" };

/** A run that stops a minute after the one before. */
const stops = (
  automationId: AutomationId,
  runId: string,
  {
    step = "say",
    reason = "GitHub is not connected.",
    failure = NOT_CONNECTED,
    about = undefined as
      | { readonly name: string; readonly title: string; readonly url: string }
      | undefined,
  } = {},
) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const inbox = yield* AutomationInbox.AutomationInbox;
    yield* yield* inbox.runFailed({
      automationId,
      runId,
      step,
      stepTitle: "Commenter",
      tries: 1,
      reason,
      failure,
      ...(about === undefined ? {} : { about }),
    });
  });
const goesOn = (runId: string) =>
  Effect.flatMap(AutomationInbox.AutomationInbox, (inbox) =>
    Effect.flatten(inbox.runGoesOn(runId, { answer: null })),
  );
const putAway = (id: string) =>
  Effect.flatMap(AutomationInbox.AutomationInbox, (inbox) => inbox.done([id]));
const listed = Effect.gen(function* () {
  const inbox = yield* AutomationInbox.AutomationInbox;
  const [list] = yield* inbox.list.pipe(Stream.take(1), Stream.runCollect);
  return list!.items.flatMap((item) => (item.kind === "runFailed" ? [item] : []));
});
/** The open messages, latest first: the run each is about and how many it stands for. */
const open = Effect.map(listed, (items) =>
  items
    .filter(({ doneAt }) => doneAt === null)
    .map(({ runId, passes = 1 }) => `${runId} x${passes}`),
);

it.effect("runs that stop at one step for one cause are one message, about the latest", () =>
  Effect.gen(function* () {
    const id = yield* created;
    yield* stops(id, "a1");
    const [first] = yield* listed;
    assert.notProperty(first, "passes");
    yield* stops(id, "a2");
    yield* stops(id, "a3");
    const [told, ...others] = yield* listed;
    assert.deepStrictEqual(others, []);
    // Its id stays, so the message on screen is the same one as it grows.
    assert.deepInclude(told, { id: first!.id, runId: "a3", passes: 3, doneAt: null });
    assert.notProperty(told, "cause");
    const inbox = yield* AutomationInbox.AutomationInbox;
    assert.deepStrictEqual(yield* inbox.item(told!.id), told);
  }).pipe(Effect.provide(layer)),
);

it.effect("told again after a cut, a run counts once", () =>
  Effect.gen(function* () {
    const id = yield* created;
    yield* stops(id, "b1");
    yield* stops(id, "b2");
    yield* stops(id, "b2");
    assert.deepStrictEqual(yield* open, ["b2 x2"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("another step, another cause, another automation or an issue has its own message", () =>
  Effect.gen(function* () {
    const id = yield* created;
    yield* stops(id, "c1");
    yield* stops(id, "c2", { step: "close" });
    yield* stops(id, "c3", { failure: { ...NOT_CONNECTED, service: "linear" } });
    // No code says these apart, their words do.
    yield* stops(id, "c4", { failure: { code: "failed" }, reason: "The project is gone." });
    yield* stops(id, "c5", { failure: { code: "failed" }, reason: "The disk is full." });
    const about = { name: "me/app#1", title: "Bug", url: "https://github.com/me/app/issues/1" };
    yield* stops(id, "c6", { about });
    yield* stops(id, "c7", { about });
    yield* stops(yield* created, "c8");
    const all = ["c8 x1", "c7 x1", "c6 x1", "c5 x1", "c4 x1", "c3 x1", "c2 x1", "c1 x1"];
    assert.deepStrictEqual(yield* open, all);
    for (const item of yield* listed) if (item.runId !== "c5") yield* putAway(item.id);
    assert.deepStrictEqual(yield* open, ["c5 x1"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a step a person must look into has its own message for each run", () =>
  Effect.gen(function* () {
    const id = yield* created;
    // Each run may have left a bot at work, or a comment, that only a look there can tell.
    const maybeStarted = { code: "maybeStarted", name: "Mac", unsure: true };
    yield* stops(id, "h1", { failure: maybeStarted });
    yield* stops(id, "h2", { failure: maybeStarted });
    // Yunoo looks by itself before it tries this one again.
    const checked = { code: "unavailable", service: "github", unsure: true, checkable: true };
    yield* stops(id, "h3", { failure: checked });
    yield* stops(id, "h4", { failure: checked });
    assert.deepStrictEqual(yield* open, ["h4 x2", "h2 x1", "h1 x1"]);
    yield* putAway("h2::failed");
    assert.deepStrictEqual(yield* open, ["h4 x2", "h1 x1"]);
    // Each of their bots may still be at work on the machine that is off.
    const machineOff = { code: "agentMachineOff", name: "Mac" };
    yield* stops(id, "h5", { failure: machineOff });
    yield* stops(id, "h6", { failure: machineOff });
    assert.deepStrictEqual(yield* open, ["h6 x1", "h5 x1", "h4 x2", "h1 x1"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a bot that may still be at work is told apart from the failures of its step", () =>
  Effect.gen(function* () {
    const id = yield* created;
    const inbox = yield* AutomationInbox.AutomationInbox;
    const sql = yield* SqlClient.SqlClient;
    const mayStillWork = '{"code":"mayStillWork","name":"Mac","unsure":true}';
    const longAgo = "1969-12-31T23:00:00.000Z";
    for (const run of ["i1", "i2"]) {
      yield* sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status, input_json,
          started_at, updated_at
        ) VALUES (
          ${run}, ${Automations.workflowName(id)}, 1, 'test', ${run}, ${run}, 'cancelled', '{}',
          ${longAgo}, ${longAgo}
        )
      `;
      yield* sql`
        INSERT INTO workflow_steps (
          run_id, name, kind, status, attempts, started_at, ended_at, failure_json
        ) VALUES (${run}, 'say', 'agent', 'failed', 1, ${longAgo}, ${longAgo}, ${mayStillWork})
      `;
    }
    const look = Effect.flatMap(DateTime.now, (now) =>
      inbox.waitingForMachines(DateTime.formatIso(now)),
    );
    const atWork = Effect.gen(function* () {
      const [list] = yield* inbox.list.pipe(Stream.take(1), Stream.runCollect);
      return list!.items
        .flatMap((item) =>
          item.kind === "message" && item.mayStillWork !== undefined && item.doneAt === null
            ? [item.id]
            : [],
        )
        .toSorted();
    });
    yield* look;
    yield* stops(id, "i3");
    yield* stops(id, "i4");
    assert.deepStrictEqual(yield* atWork, ["i1:say:stop", "i2:say:stop"]);
    assert.deepStrictEqual(yield* open, ["i4 x2"]);

    // "The bot has stopped" is about this one, and nothing else.
    assert.deepStrictEqual(yield* inbox.inDoubt(["i1:say:stop", "i3::failed"]), [
      { id: "i1:say:stop", runId: "i1", step: "say" },
    ]);
    yield* putAway("i1:say:stop");
    assert.deepStrictEqual(yield* inbox.inDoubt(["i1:say:stop"]), []);
    assert.deepStrictEqual(yield* atWork, ["i2:say:stop"]);
    assert.deepStrictEqual(yield* open, ["i4 x2"]);

    yield* putAway("i3::failed");
    assert.deepStrictEqual(yield* open, []);
    assert.deepStrictEqual(yield* atWork, ["i2:say:stop"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a bot of a workflow that an automation started is told by that automation", () =>
  Effect.gen(function* () {
    const id = yield* created;
    const inbox = yield* AutomationInbox.AutomationInbox;
    const sql = yield* SqlClient.SqlClient;
    const longAgo = "1969-12-31T23:00:00.000Z";
    // The automation started `ship`, which started `test`. Nothing started `alone`.
    for (const [run, workflow, parent, wait] of [
      ["top", Automations.workflowName(id), null, null],
      ["ship-1", "ship", "top", "launch"],
      ["test-1", "test", "ship-1", "check"],
      ["alone-1", "alone", null, null],
    ] as const) {
      yield* sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status, input_json,
          parent_run_id, parent_wait, started_at, updated_at, ended_at
        ) VALUES (
          ${run}, ${workflow}, 1, 'test', ${run}, ${run}, 'cancelled', '{}', ${parent}, ${wait},
          ${longAgo}, ${longAgo}, ${longAgo}
        )
      `;
    }
    const isLeft = (failure: string) =>
      Effect.gen(function* () {
        for (const run of ["test-1", "alone-1"]) {
          yield* sql`
            INSERT INTO workflow_steps (
              run_id, name, kind, status, attempts, started_at, ended_at, failure_json
            ) VALUES (${run}, 'write', 'agent', 'failed', 1, ${longAgo}, ${longAgo}, ${failure})
            ON CONFLICT (run_id, name) DO UPDATE SET failure_json = excluded.failure_json
          `;
        }
        yield* inbox.waitingForMachines(DateTime.formatIso(yield* DateTime.now));
        const [list] = yield* inbox.list.pipe(Stream.take(1), Stream.runCollect);
        return list!.items.flatMap((item) => (item.kind === "message" ? [item] : []));
      });
    const failure = { code: "mayStillWork", name: "Mac", unsure: true };
    const workflow = { name: "test", runId: "test-1" };
    const mayStillWork = { machine: "Mac", stepTitle: "write", workflow };

    const asked = yield* isLeft(JSON.stringify({ ...failure, notAsked: true }));
    assert.lengthOf(asked, 1);
    assert.deepInclude(asked[0], { automationId: id, runId: "top", step: "launch" });
    assert.deepStrictEqual(asked[0]?.mayStillWork, { ...mayStillWork, notAsked: true });
    assert.include(asked[0]?.text, "The workflow “test”, started by Chaque minute, was stopped");

    // The answer came late: its turn is known now, and the same message says what is true.
    const known = yield* isLeft(JSON.stringify(failure));
    assert.deepStrictEqual(
      known.map((item) => [item.id, item.mayStillWork]),
      [[asked[0]?.id, mayStillWork]],
    );
    assert.notInclude(known[0]?.text, "Look at its thread");

    assert.deepStrictEqual(yield* inbox.inDoubt([known[0]!.id]), [
      { id: known[0]!.id, runId: "test-1", step: "write" },
    ]);
    yield* putAway(known[0]!.id);
    const [put] = yield* isLeft(JSON.stringify({ ...failure, notAsked: true }));
    assert.isNotNull(put?.doneAt);
    assert.deepStrictEqual(put?.mayStillWork, mayStillWork);
  }).pipe(Effect.provide(layer)),
);

it.effect("a run that waits for a machine says so no more once it stops or ends", () =>
  Effect.gen(function* () {
    const id = yield* created;
    const inbox = yield* AutomationInbox.AutomationInbox;
    const sql = yield* SqlClient.SqlClient;
    for (const run of ["j1", "j2", "j3"]) {
      yield* sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status, detail,
          input_json, started_at, updated_at
        ) VALUES (
          ${run}, ${Automations.workflowName(id)}, 1, 'test', ${run}, ${run}, 'waiting',
          ${"away say\nMac"}, '{}', '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z'
        )
      `;
      yield* sql`INSERT INTO workflow_marks (run_id, name, count) VALUES (${run}, 'away-since:say', 1)`;
    }
    const waiting = Effect.gen(function* () {
      const [list] = yield* inbox.list.pipe(Stream.take(1), Stream.runCollect);
      return list!.items
        .flatMap((item) =>
          item.kind === "message" && item.waitsFor !== undefined && item.doneAt === null
            ? [item.runId]
            : [],
        )
        .toSorted();
    });
    yield* TestClock.adjust("2 hours");
    yield* inbox.waitingForMachines(DateTime.formatIso(yield* DateTime.now));
    assert.deepStrictEqual(yield* waiting, ["j1", "j2", "j3"]);

    // At once, not at the next look: the message that it stopped is the one to read.
    yield* stops(id, "j1", { failure: { code: "agentMachineOff", name: "Mac" } });
    assert.deepStrictEqual(yield* waiting, ["j2", "j3"]);
    yield* yield* inbox.closeRun("j2");
    assert.deepStrictEqual(yield* waiting, ["j3"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("what was being written, or how an outage is worded, makes no other cause", () =>
  Effect.gen(function* () {
    const id = yield* created;
    const refused = { code: "refused", service: "github", said: "Not allowed" };
    yield* stops(id, "d1", { failure: { ...refused, writes: "It is 9:00" } });
    yield* stops(id, "d2", { failure: { ...refused, writes: "It is 9:01" } });
    yield* stops(id, "d3", { failure: { ...refused, said: "Too long" } });
    const down = { code: "unavailable", service: "github" };
    yield* stops(id, "d4", { failure: down, reason: "GitHub said 502 (request 1)." });
    yield* stops(id, "d5", { failure: down, reason: "GitHub said 502 (request 2)." });
    assert.deepStrictEqual(yield* open, ["d5 x2", "d3 x1", "d2 x2"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a message stays while one of its runs still waits, whichever goes on", () =>
  Effect.gen(function* () {
    const id = yield* created;
    for (const run of ["e1", "e2", "e3"]) yield* stops(id, run);
    yield* goesOn("e3");
    assert.deepStrictEqual(yield* open, ["e2 x2"]);
    yield* goesOn("e1");
    assert.deepStrictEqual(yield* open, ["e2 x1"]);
    const inbox = yield* AutomationInbox.AutomationInbox;
    yield* yield* inbox.closeRun("e2");
    assert.deepStrictEqual(yield* open, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("put away, it leaves one line, and the next failure is told", () =>
  Effect.gen(function* () {
    const id = yield* created;
    for (const run of ["f1", "f2", "f3"]) yield* stops(id, run);
    const [told] = yield* listed;
    yield* TestClock.adjust("1 minute");
    yield* putAway(told!.id);
    const [line, ...others] = yield* listed;
    assert.deepStrictEqual(others, []);
    assert.isNotNull(line!.doneAt);
    assert.deepStrictEqual(line, { ...told!, doneAt: line!.doneAt });
    assert.deepStrictEqual(yield* open, []);

    // One that goes on brings nothing back, one that stops again does: the first of them too.
    yield* goesOn("f3");
    assert.deepStrictEqual(yield* open, []);
    yield* stops(id, "f1");
    assert.deepStrictEqual(yield* open, ["f1 x1"]);
    yield* stops(id, "f4");
    assert.deepStrictEqual(yield* open, ["f4 x2"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a message never pushes another one out of the list", () =>
  Effect.gen(function* () {
    const id = yield* created;
    yield* stops(id, "g0", { step: "close" });
    yield* stops(id, "g1");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
        INSERT INTO automation_inbox (
          item_id, automation_id, run_id, step, kind, body_json, created_at
        )
        SELECT 'many-' || i || '::failed', automation_id, 'many-' || i, step, kind, body_json,
          strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+' || i || ' seconds')
        FROM automation_inbox, n WHERE run_id = 'g1'
      `;
    assert.deepStrictEqual(yield* open, ["many-500 x501", "g0 x1"]);
    yield* putAway("g1::failed");
    assert.deepStrictEqual(yield* open, ["g0 x1"]);
  }).pipe(Effect.provide(layer)),
);

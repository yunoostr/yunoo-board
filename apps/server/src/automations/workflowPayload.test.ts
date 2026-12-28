import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as TestClock from "effect/testing/TestClock";

import { workflow, type WorkflowDefinition } from "../workflows/workflow.ts";
import { payloadFailure } from "./workflowPayload.ts";

const told = <P, I>(payload: Schema.Codec<P, I>, given: Schema.Json) =>
  Effect.map(
    payloadFailure(
      workflow("report", { version: 1, payload }, () => Effect.void) as WorkflowDefinition,
      given,
    ),
    (failure) => ({ misfit: failure?.failure.misfit, reason: failure?.reason ?? "" }),
  );
const Report = Schema.Struct({
  title: Schema.String,
  by: Schema.Struct({ login: Schema.String }),
  tags: Schema.Array(Schema.String),
  counts: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
});

it.effect("names every field at fault, those given nothing apart", () =>
  Effect.gen(function* () {
    const { misfit } = yield* told(Report, { by: { login: null }, tags: "x" });
    assert.deepStrictEqual(misfit, { missing: ["title", "by.login"], wrong: ["tags"], takes: [] });
  }),
);

it.effect("never repeats what was given, not even a name in it", () =>
  Effect.gen(function* () {
    const { misfit, reason } = yield* told(Report, {
      title: { secretKey: "secretValue" },
      by: { login: "x" },
      tags: ["ok", 5],
      counts: { secretName: "secretValue" },
    });
    assert.deepStrictEqual(misfit, { missing: [], wrong: ["title", "tags", "counts"], takes: [] });
    assert.notInclude(reason, "secret");
  }),
);

it.effect("tells what is not of its shape at all apart, with the fields it takes", () =>
  Effect.gen(function* () {
    const shape = { missing: [], wrong: [], takes: ["title", "by", "tags", "counts"] };
    for (const given of ["secret text", ["secret"], 3, null]) {
      const { misfit, reason } = yield* told(Report, given);
      assert.deepStrictEqual(misfit, shape);
      assert.notInclude(reason, "secret");
    }
    assert.deepStrictEqual((yield* told(Schema.String, {})).misfit, {
      missing: [],
      wrong: [],
      takes: [],
    });
  }),
);

const nothingNamed = { missing: [], wrong: [], takes: [] };
const Dates = Schema.Struct({ start: Schema.Number, end: Schema.Number });

it.effect("does not list fields that are all there when a rule on them together is broken", () =>
  Effect.gen(function* () {
    const ordered = Dates.check(Schema.makeFilter(({ start, end }) => start < end));
    const either = Schema.Union([ordered, Schema.Struct({ day: Schema.String })]);
    for (const payload of [ordered, either]) {
      assert.deepStrictEqual((yield* told(payload, { start: 2, end: 1 })).misfit, nothingNamed);
      assert.isNotEmpty((yield* told(payload, "x")).misfit?.takes);
    }
    // A rule may say which field it is about.
    const pointed = Dates.check(
      Schema.makeFilter(({ start, end }) => start < end || { path: ["end"], issue: "too early" }),
    );
    assert.deepStrictEqual((yield* told(pointed, { start: 2, end: 1 })).misfit, {
      ...nothingNamed,
      wrong: ["end"],
    });
  }),
);

/** Takes a text, read by code of the workflow's own. */
const readBy = (read: Effect.Effect<string>) =>
  Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.passthrough(),
      encode: SchemaGetter.transformEffect(() => read),
    }),
  );

it.effect("says it does not fit when the workflow's own code breaks on it", () =>
  Effect.gen(function* () {
    const breaks = (): never => {
      throw new Error("hunter2 is not valid JSON");
    };
    const broken = [
      Schema.String.check(Schema.makeFilter(breaks)),
      Schema.suspend((): Schema.Codec<string> => breaks()),
      readBy(Effect.sync(breaks)),
      readBy(Effect.interrupt),
    ];
    for (const payload of broken) {
      const { misfit, reason } = yield* told(payload, "hunter2");
      assert.deepStrictEqual(misfit, nothingNamed);
      assert.strictEqual(
        reason,
        'What this step gives does not fit workflow "report", so it was not started.',
      );
    }
  }),
);

it.effect("does not wait forever for the workflow's own code", () =>
  Effect.gen(function* () {
    const check = told(readBy(Effect.never), "x");
    const late = yield* Effect.forkChild(check, { startImmediately: true });
    yield* TestClock.adjust("1 minute");
    assert.deepStrictEqual((yield* Fiber.join(late)).misfit, nothingNamed);
    // A server that stops meanwhile is not a payload that does not fit.
    const stopped = yield* Effect.forkChild(check, { startImmediately: true });
    yield* Fiber.interrupt(stopped);
    assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(stopped)));
  }),
);

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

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

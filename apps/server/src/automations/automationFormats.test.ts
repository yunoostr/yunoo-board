// What a bot is told of the format is what the format is: every field, every choice, and examples
// that can be published as they are.
import { assert, it } from "@effect/vitest";
import {
  AUTOMATION_CHOICES,
  AutomationGraph,
  automationProblems,
  AutomationStep,
  AutomationTrigger,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { FORMAT_RULES, START_FORMATS, STEP_FORMATS } from "./automationFormats.ts";

/** What only an automation made of a scheduled task has: no bot writes it here. */
const OF_A_TASK = ["scheduledTask", "prompt"];

/** The fields of each type, from the schemas themselves; `unsupported` is no type to write. */
const fieldsOf = (union: typeof AutomationTrigger | typeof AutomationStep) =>
  union.members.flatMap((member) =>
    "schema" in member &&
    "type" in member.schema.fields &&
    !OF_A_TASK.includes(String(member.schema.fields.type.ast.literal))
      ? [
          [
            String(member.schema.fields.type.ast.literal),
            Object.keys(member.schema.fields).filter(
              (name) => !["id", "title", "type"].includes(name),
            ),
          ] as const,
        ]
      : [],
  );

it("tells every type and every field of it, and none that is not there", () => {
  for (const [formats, union] of [
    [START_FORMATS, AutomationTrigger],
    [STEP_FORMATS, AutomationStep],
  ] as const) {
    assert.deepStrictEqual(
      Object.fromEntries(
        Object.entries(formats).map(([type, { fields }]) => [type, Object.keys(fields).toSorted()]),
      ),
      Object.fromEntries(fieldsOf(union).map(([type, fields]) => [type, fields.toSorted()])),
    );
  }
});

it("tells every value of every choice", () => {
  const all = [...Object.values(START_FORMATS), ...Object.values(STEP_FORMATS)]
    .flatMap(({ fields }) => Object.values(fields))
    .concat(FORMAT_RULES)
    .join("\n");
  for (const [choice, values] of Object.entries(AUTOMATION_CHOICES)) {
    assert.deepStrictEqual(
      values.filter((value) => !all.includes(value)),
      [],
      choice,
    );
  }
});

const decodeGraph = Schema.decodeUnknownEffect(AutomationGraph);
const publishable = Effect.fnUntraced(function* (graph: Schema.Json) {
  const decoded = yield* decodeGraph(graph);
  return automationProblems(decoded, { publishing: true });
});

it.effect.each(Object.entries(START_FORMATS))(
  "the example of a start by %s can be published",
  ([, { example }]) =>
    Effect.gen(function* () {
      const step = STEP_FORMATS.wait.example;
      const links = [{ from: "trigger", to: "pause" }];
      assert.deepStrictEqual(yield* publishable({ trigger: example, steps: [step], links }), []);
    }),
);

it.effect.each(Object.entries(STEP_FORMATS))(
  "the example of a step %s can be published",
  ([type, { example }]) =>
    Effect.gen(function* () {
      const trigger =
        START_FORMATS[type === "pullRequest" ? "pullRequestOpened" : "issueOpened"].example;
      const links = [{ from: "trigger", to: String(example["id"]) }];
      assert.deepStrictEqual(yield* publishable({ trigger, steps: [example], links }), []);
    }),
);

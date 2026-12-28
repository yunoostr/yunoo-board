import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { WorkflowStepFailure } from "./workflow.ts";

const { misfit: _, ...before } = WorkflowStepFailure.fields;
const send = Schema.encodeSync(Schema.fromJsonString(WorkflowStepFailure));
const readBefore = Schema.decodeSync(Schema.fromJsonString(Schema.Struct(before)));
const read = Schema.decodeSync(WorkflowStepFailure);

it("lets an app from before `misfit` read a failure that has one", () => {
  const sent = send({
    code: "badPayload",
    name: "report",
    misfit: { missing: ["title"], wrong: [], takes: [] },
  });
  assert.deepStrictEqual(readBefore(sent), { code: "badPayload", name: "report" });
  // And a newer app reads one without it.
  assert.deepStrictEqual(read({ code: "badPayload" }), { code: "badPayload" });
});

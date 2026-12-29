import type { ReplyFileLocation } from "@yunoo/client-runtime/state/reply-files";
import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import { expect, it } from "vite-plus/test";

import { relocatedFileState, type ReplyFileState } from "./ReplyDeliverables.logic";

const ready = { kind: "ready", byteLength: 12 } as const;

it.each<[string, AsyncResult.AsyncResult<ReplyFileLocation, string>, ReplyFileState | "link"]>([
  ["before the search answers", AsyncResult.initial(true), { kind: "checking" }],
  ["found", AsyncResult.success({ kind: "found", path: "/work/a.md" }), ready],
  ["found elsewhere", AsyncResult.success({ kind: "link" }), "link"],
  ["found nowhere", AsyncResult.success({ kind: "missing" }), { kind: "missing" }],
  ["search failed", AsyncResult.failure(Cause.fail("disconnected")), "link"],
])("says a file is missing only once the search says so: %s", (_name, location, expected) => {
  expect(relocatedFileState(location, () => ready)).toEqual(expected);
});

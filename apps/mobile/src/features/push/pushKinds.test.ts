import type { PushKinds } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { withKind } from "./pushKinds";

const BOTH: PushKinds = ["decision", "pull-request-ready"];

it("turns a kind off and back on, keeping the listed order", () => {
  expect(withKind(BOTH, "pull-request-ready", false)).toEqual(["decision"]);
  expect(withKind(["decision"], "pull-request-ready", true)).toEqual(BOTH);
  expect(withKind(["pull-request-ready"], "decision", true)).toEqual(BOTH);
  expect(withKind(["decision"], "decision", false)).toEqual([]);
});

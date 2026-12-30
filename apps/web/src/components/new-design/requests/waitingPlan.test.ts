import { expect, it } from "vite-plus/test";

import { waitingPlanId } from "./waitingPlan";

const row = (item: object) => ({ item }) as never;
const plan = row({
  type: "proposed_plan",
  id: "plan-1",
  markdown: "1. Glaze",
  streaming: false,
});

it("waits for a word on the last plan only", () => {
  const said = row({ type: "user_message", id: "u-1" });
  const reply = row({ type: "assistant_message", id: "a-1" });
  expect(waitingPlanId([said, plan, reply])).toBe("plan-1");
  expect(waitingPlanId([said, plan, said])).toBeNull();
  expect(waitingPlanId([said, reply])).toBeNull();
  expect(waitingPlanId([])).toBeNull();
});

it("does not ask about a plan still being written, or an empty one", () => {
  const with_ = (change: object) =>
    row({ type: "proposed_plan", id: "p", markdown: "1. Glaze", streaming: false, ...change });
  expect(waitingPlanId([with_({ streaming: true })])).toBeNull();
  expect(waitingPlanId([with_({ markdown: " " })])).toBeNull();
});

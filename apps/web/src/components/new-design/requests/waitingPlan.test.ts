import { expect, it } from "vite-plus/test";

import { isOpenPlan, waitingPlan } from "./waitingPlan";

const row = (item: object) => ({ item, sourceThreadId: "t-1" }) as never;
const plan = row({
  type: "proposed_plan",
  id: "item-1",
  planId: "plan-1",
  markdown: "1. Glaze",
  streaming: false,
});

it("waits for a word on the last plan only", () => {
  const said = row({ type: "user_message", id: "u-1" });
  const reply = row({ type: "assistant_message", id: "a-1" });
  expect(waitingPlan([said, plan, reply])).toEqual({ threadId: "t-1", planId: "plan-1" });
  expect(waitingPlan([said, plan, said])).toBeNull();
  expect(waitingPlan([said, reply])).toBeNull();
  expect(waitingPlan([])).toBeNull();
});

it("does not ask about a plan still being written, or an empty one", () => {
  const with_ = (change: object) =>
    row({ type: "proposed_plan", id: "p", markdown: "1. Glaze", streaming: false, ...change });
  expect(waitingPlan([with_({ streaming: true })])).toBeNull();
  expect(waitingPlan([with_({ markdown: " " })])).toBeNull();
});

it("counts a plan as open only while it is the active one of this thread", () => {
  const ref = { threadId: "t-1", planId: "plan-1" } as never;
  const made = (id: string, status: string) => ({ id, threadId: "t-1", status }) as never;
  const here = "t-1" as never;
  expect(isOpenPlan(ref, here, [made("plan-1", "active")])).toBe(true);
  expect(isOpenPlan(ref, here, [made("plan-1", "completed")])).toBe(false);
  // Replaced by a second plan that "Edit from here" took away.
  expect(isOpenPlan(ref, here, [made("plan-1", "superseded"), made("plan-2", "active")])).toBe(
    false,
  );
  expect(isOpenPlan(ref, "a-fork" as never, [made("plan-1", "active")])).toBe(false);
  expect(isOpenPlan(ref, here, [])).toBe(false);
});

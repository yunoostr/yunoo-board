import { describe, expect, it } from "vite-plus/test";

import { waitingPlanId } from "./waitingPlan";

const said = (role: "user" | "assistant") => ({ type: "message", message: { role } });
const plan = (id: string, more: { streaming?: boolean; markdown?: string } = {}) => ({
  type: "activity-group",
  activities: [
    {
      projectedItem: {
        item: { type: "proposed_plan", id, streaming: false, markdown: "# Glaze", ...more },
      },
    },
  ],
});

describe("waitingPlanId", () => {
  it("finds the last plan nobody answered, even with words after it", () => {
    expect(waitingPlanId([said("user"), plan("one"), plan("two"), said("assistant")])).toBe("two");
  });

  it("does not wait for a plan the person answered", () => {
    expect(waitingPlanId([said("user"), plan("one"), said("user"), said("assistant")])).toBeNull();
  });

  it("does not offer a plan still being written, or an empty one", () => {
    expect(waitingPlanId([plan("one", { streaming: true })])).toBeNull();
    expect(waitingPlanId([plan("one", { markdown: " " })])).toBeNull();
  });

  it("finds nothing in a conversation without a plan", () => {
    expect(waitingPlanId([])).toBeNull();
    expect(waitingPlanId([said("user"), said("assistant")])).toBeNull();
  });
});

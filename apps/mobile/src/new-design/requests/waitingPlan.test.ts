import { describe, expect, it } from "vite-plus/test";

import { waitingPlan } from "./waitingPlan";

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

describe("waitingPlan", () => {
  it("finds the last plan nobody answered, even with words after it", () => {
    expect(waitingPlan([said("user"), plan("one"), plan("two"), said("assistant")])?.id).toBe(
      "two",
    );
  });

  it("does not wait for a plan the person answered", () => {
    expect(waitingPlan([said("user"), plan("one"), said("user"), said("assistant")])).toBeNull();
  });

  it("does not offer a plan still being written, or an empty one", () => {
    expect(waitingPlan([plan("one", { streaming: true })])).toBeNull();
    expect(waitingPlan([plan("one", { markdown: " " })])).toBeNull();
  });

  it("finds nothing in a conversation without a plan", () => {
    expect(waitingPlan([])).toBeNull();
    expect(waitingPlan([said("user"), said("assistant")])).toBeNull();
  });
});

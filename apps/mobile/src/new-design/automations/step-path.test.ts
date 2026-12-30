import { canvasTree } from "@yunoo/client-runtime/automation-tree";
import { AUTOMATION_TRIGGER_ID, type AutomationGraph, type AutomationStep } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { shownPath } from "./step-path";

const notify = (id: string): AutomationStep => ({ id, title: "", type: "notify", message: [] });
const graph: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [
    { id: "ask", title: "", type: "approval", question: [] },
    notify("publish"),
    notify("wait"),
    notify("tell"),
  ],
  links: [
    { from: AUTOMATION_TRIGGER_ID, to: "ask" },
    { from: "ask", to: "publish", branch: "yes" },
    { from: "ask", to: "wait", branch: "no" },
    { from: "publish", to: "tell" },
    { from: "wait", to: "tell" },
  ],
};
const { root } = canvasTree(graph);
const idsOf = ({ stops }: ReturnType<typeof shownPath>) => stops.map(({ node }) => node.id);

it("follows yes until another answer is chosen", () => {
  const path = shownPath(root, new Map());
  expect(idsOf(path)).toEqual([AUTOMATION_TRIGGER_ID, "ask", "publish", "tell"]);
  expect(path.stops.map(({ answer }) => answer)).toEqual([null, "yes", null, null]);
  expect(path.joins).toBeNull();
});

it("says which step the other way goes on with", () => {
  const path = shownPath(root, new Map([["ask", "no"]]));
  expect(idsOf(path)).toEqual([AUTOMATION_TRIGGER_ID, "ask", "wait"]);
  expect(path.joins?.id).toBe("tell");
});

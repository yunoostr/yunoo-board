import type { AutomationGraph, EnvironmentId } from "@yunoo/contracts";
import { InboxIcon } from "lucide-react";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { NodeView, type StepChoice } from "./AutomationCanvas";
import { canvasTree } from "./automationCanvas.logic";

const graph: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [{ id: "ok", title: "Fermer ?", type: "approval", question: [] }],
  links: [{ from: "trigger", to: "ok" }],
};
const notify: StepChoice = {
  key: "notify",
  label: "Notify me",
  Icon: InboxIcon,
  section: "flow",
  make: (id) => ({ id, title: "", type: "notify", message: [] }),
};

it("draws an approval's two paths, each ending with a place to add a step", async () => {
  const onAdd = vi.fn();
  await using screen = await render(
    <NodeView
      node={canvasTree(graph).root}
      selected="ok"
      problems={new Set(["ok"])}
      choices={[notify]}
      bots={{
        environmentId: "mac" as EnvironmentId,
        list: [],
        layout: { ungrouped: [], groups: [] },
        loaded: true,
        skills: [],
      }}
      runOf={() => null}
      textOf={(node) => ({
        name: node.step === null ? "When I start it" : node.step.title,
        line: "",
        Icon: InboxIcon,
        logo: false,
      })}
      nameOf={(step) => step.title}
      afterName={(place) =>
        `Add after ${place.from}${place.branch === undefined ? "" : `, ${place.branch}`}`
      }
      onSelect={() => {}}
      onAdd={onAdd}
    />,
  );
  await expect.element(screen.getByText("Yes", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("No", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /Fermer \?/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByRole("img", { name: "Something is missing" })).toBeVisible();
  const adds = screen.getByRole("button", { name: /^Add after/ });
  // One on the link under the trigger, one at the end of each path, each saying where.
  expect(adds.elements()).toHaveLength(3);
  await userEvent.click(screen.getByRole("button", { name: "Add after ok, no" }));
  await userEvent.click(screen.getByRole("button", { name: "Notify me" }));
  expect(onAdd).toHaveBeenCalledWith({ from: "ok", branch: "no" }, notify);
});

import type { AutomationGraph, AutomationStep, EnvironmentId } from "@yunoo/contracts";
import { InboxIcon } from "lucide-react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { CanvasView, NodeView, type StepChoice } from "./AutomationCanvas";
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

const ask = (id: string): AutomationStep => ({ id, title: id, type: "approval", question: [] });
const tell = (id: string): AutomationStep => ({ id, title: id, type: "notify", message: [] });
/** Two choices one after the other: four paths side by side, wider than any phone. */
const fourPaths: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [ask("ask"), ask("left"), ask("right"), ...["one", "two", "three", "four"].map(tell)],
  links: [
    { from: "trigger", to: "ask" },
    { from: "ask", branch: "yes", to: "left" },
    { from: "ask", branch: "no", to: "right" },
    { from: "left", branch: "yes", to: "one" },
    { from: "left", branch: "no", to: "two" },
    { from: "right", branch: "yes", to: "three" },
    { from: "right", branch: "no", to: "four" },
  ],
};

it.each([390, 420, 1280])(
  "%i pixels wide, opens on the trigger and scrolls to every step",
  async (width) => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(width, 800);
    await using _window = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    await using screen = await render(
      <div className="flex h-dvh w-dvw">
        <CanvasView tools={null}>
          <NodeView
            node={canvasTree(fourPaths).root}
            selected={null}
            problems={new Set()}
            readOnly
            choices={[]}
            bots={{
              environmentId: "mac" as EnvironmentId,
              list: [],
              layout: { ungrouped: [], groups: [] },
              loaded: true,
              skills: [],
            }}
            runOf={() => null}
            textOf={({ step }) => ({
              name: step?.title ?? "When I start it",
              line: "",
              Icon: InboxIcon,
              logo: false,
            })}
            nameOf={(step) => step.title}
            afterName={() => ""}
            onSelect={() => {}}
            onAdd={() => {}}
          />
        </CanvasView>
      </div>,
    );
    const steps = screen.getByRole("region", { name: "The automation's steps" }).element();
    const card = (name: string) => {
      const step = screen.getByRole("button", { name, exact: true }).element();
      const { left, right } = step.getBoundingClientRect();
      const box = steps.getBoundingClientRect();
      return { left: left - box.left, right: box.right - right };
    };
    const trigger = card("When I start it");
    expect(trigger.left).toBeGreaterThan(0);
    expect(Math.abs(trigger.left - trigger.right)).toBeLessThanOrEqual(2);
    steps.scrollLeft = 0;
    expect(card("one").left).toBeGreaterThan(0);
    steps.scrollLeft = steps.scrollWidth;
    expect(card("four").right).toBeGreaterThan(0);
  },
);

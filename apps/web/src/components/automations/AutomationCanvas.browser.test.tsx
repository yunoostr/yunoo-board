import type { AutomationGraph, AutomationStep, EnvironmentId } from "@yunoo/contracts";
import { InboxIcon } from "lucide-react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render, type Screen } from "../../../test/render";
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

const onePath: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [tell("one")],
  links: [{ from: "trigger", to: "one" }],
};
const twoPaths: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [ask("ask"), tell("one"), tell("two")],
  links: [
    { from: "trigger", to: "ask" },
    { from: "ask", branch: "yes", to: "one" },
    { from: "ask", branch: "no", to: "two" },
  ],
};

const windowOf = async (width: number) => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
};

const drawn = (graph: AutomationGraph) => {
  return render(
    <div className="flex h-dvh w-dvw">
      <CanvasView tools={null}>
        <NodeView
          node={canvasTree(graph).root}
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
};

/** The room a card has on each side, in the canvas. */
const roomAround = (screen: Screen, name: string) => {
  const step = screen.getByRole("button", { name, exact: true }).element().getBoundingClientRect();
  const box = canvasOf(screen).getBoundingClientRect();
  return { left: step.left - box.left, right: box.right - step.right };
};
const canvasOf = (screen: Screen) =>
  screen.getByRole("region", { name: "The automation's steps" }).element();
const expectCentred = (screen: Screen) => {
  const { left, right } = roomAround(screen, "When I start it");
  expect(left).toBeGreaterThan(0);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
};

it.each([390, 420, 1280])(
  "%i pixels wide, opens on the trigger and scrolls to every step",
  async (width) => {
    await using _window = await windowOf(width);
    await using screen = await drawn(fourPaths);
    expectCentred(screen);
    const canvas = canvasOf(screen);
    canvas.scrollLeft = 0;
    expect(roomAround(screen, "one").left).toBeGreaterThan(0);
    canvas.scrollLeft = canvas.scrollWidth;
    expect(roomAround(screen, "four").right).toBeGreaterThan(0);
  },
);

it.each([
  { width: 390, graph: onePath, paths: "one path" },
  { width: 420, graph: onePath, paths: "one path" },
  { width: 1280, graph: onePath, paths: "one path" },
  // 648 pixels of steps: they fit, but not with the whole space left around wider ones.
  { width: 700, graph: twoPaths, paths: "two paths" },
])("$width pixels wide, never scrolls sideways when $paths fit", async ({ width, graph }) => {
  await using _window = await windowOf(width);
  await using screen = await drawn(graph);
  expectCentred(screen);
  const canvas = canvasOf(screen);
  expect(canvas.scrollWidth).toBe(canvas.clientWidth);
});

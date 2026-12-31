import type { AutomationGraph, AutomationStep, EnvironmentId } from "@yunoo/contracts";
import { InboxIcon } from "~/icons";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render, type Screen } from "../../../test/render";
import { StepsGraph } from "../new-design/automations/StepsGraph";
import { CanvasView, type StepChoice } from "./AutomationCanvas";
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
    <StepsGraph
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
        areSkillsRead: true,
        linked: new Map(),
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
  await userEvent.click(page.getByRole("button", { name: "Notify me" }));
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

/** The canvas in a window; `aside`, choosing a step opens a panel beside it, as in the editor. */
function Drawing(props: {
  readonly graph: AutomationGraph;
  readonly aside?: boolean;
  /** With the places to add a step, as in the editor. */
  readonly adds?: boolean;
}) {
  const { adds = false, aside = false, graph } = props;
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="flex h-dvh w-dvw">
      <CanvasView tools={null}>
        <StepsGraph
          node={canvasTree(graph).root}
          selected={selected}
          problems={new Set()}
          readOnly={!adds}
          choices={[]}
          bots={{
            environmentId: "mac" as EnvironmentId,
            list: [],
            layout: { ungrouped: [], groups: [] },
            loaded: true,
            skills: [],
            areSkillsRead: true,
            linked: new Map(),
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
          onSelect={setSelected}
          onAdd={() => {}}
        />
      </CanvasView>
      {!aside || selected === null ? null : (
        <aside className="w-[400px] shrink-0">
          <button type="button" onClick={() => setSelected(null)}>
            Close
          </button>
        </aside>
      )}
    </div>
  );
}
const drawn = (graph: AutomationGraph) => render(<Drawing graph={graph} />);

/** The card of a step: its kind, then its name. */
const cardOf = (screen: Screen, name: string) =>
  screen.getByRole("button", { name: new RegExp(` ${name}$`) }).element();
/** The room a card has on each side, in the canvas. */
const roomAround = (screen: Screen, name: string) => {
  const step = cardOf(screen, name).getBoundingClientRect();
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

const LEAVES = ["one", "two", "three", "four"];
const zoomOf = (screen: Screen) => screen.getByText(/^\d+ %$/).element().textContent;
const press = (screen: Screen, name: "Fit it all" | "Zoom in" | "Zoom out") =>
  userEvent.click(screen.getByRole("button", { name }));
/** Opened, a canvas may be zoomed out to show more steps. */
const pressToFullSize = async (screen: Screen) => {
  for (let times = 0; times < 4 && zoomOf(screen) !== "100 %"; times += 1) {
    await press(screen, Number.parseInt(zoomOf(screen) ?? "") > 96 ? "Zoom out" : "Zoom in");
  }
  expect(zoomOf(screen)).toBe("100 %");
};
/** Moves the view as a person does: the page hears of it before anything else happens. */
const moveTo = async (screen: Screen, to: ScrollToOptions) => {
  const canvas = canvasOf(screen);
  const { scrollLeft, scrollTop } = canvas;
  const heard = new Promise((done) => canvas.addEventListener("scroll", done, { once: true }));
  canvas.scrollTo(to);
  if (canvas.scrollLeft !== scrollLeft || canvas.scrollTop !== scrollTop) await heard;
};
/** Resolves once the page has drawn at this width: the canvas hears of its size at that moment. */
const resizeTo = async (screen: Screen, width: number) => {
  let drawnAt = 0;
  const observer = new ResizeObserver(([entry]) => {
    drawnAt = entry?.contentRect.width ?? 0;
  });
  observer.observe(canvasOf(screen));
  await page.viewport(width, 800);
  await vi.waitFor(() => expect(drawnAt).toBe(width));
  observer.disconnect();
};
const boxOf = (screen: Screen, name: string) => {
  const { bottom, left, right, top } = cardOf(screen, name).getBoundingClientRect();
  return { bottom, left, right, top };
};
const expectWhole = (screen: Screen, name: string) => {
  const view = canvasOf(screen).getBoundingClientRect();
  const step = boxOf(screen, name);
  // A pixel of play: the scroll is rounded.
  const out = {
    left: view.left - step.left > 1,
    right: step.right - view.right > 1,
    top: view.top - step.top > 1,
    bottom: step.bottom - view.bottom > 1,
  };
  expect({ name, ...out }).toEqual({ name, left: false, right: false, top: false, bottom: false });
};
const expectSamePlace = (screen: Screen, name: string, was: ReturnType<typeof boxOf>) => {
  const now = boxOf(screen, name);
  expect(Math.abs(now.left - was.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(now.top - was.top)).toBeLessThanOrEqual(1);
};

it("fits every step of a wide automation, at the same zoom from any other", async () => {
  await using _window = await windowOf(1280);
  await using screen = await drawn(fourPaths);
  await press(screen, "Fit it all");
  const whole = zoomOf(screen);
  for (const name of ["When I start it", ...LEAVES]) expectWhole(screen, name);
  for (const by of ["Zoom in", "Zoom out"] as const) {
    for (let times = 0; times < 6; times += 1) await press(screen, by);
    expect(zoomOf(screen)).not.toBe(whole);
    await press(screen, "Fit it all");
    expect(zoomOf(screen)).toBe(whole);
  }
});

it("too wide even for the smallest zoom, fits what it can at that zoom", async () => {
  await using _window = await windowOf(420);
  await using screen = await drawn(fourPaths);
  await press(screen, "Fit it all");
  expect(zoomOf(screen)).toBe("50 %");
  expectCentred(screen);
});

it.each([
  { width: 1280, whole: true },
  { width: 1020, whole: true },
  // It would take less than 75 %, where the steps are no longer read.
  { width: 900, whole: false },
])("$width pixels wide, opens on every step: $whole", async ({ width, whole }) => {
  await using _window = await windowOf(width);
  await using screen = await drawn(fourPaths);
  if (whole) for (const name of LEAVES) expectWhole(screen, name);
  else expect(zoomOf(screen)).toBe("75 %");
  expectCentred(screen);
});

const SIDES = [
  { side: "left", step: "one", left: 0 },
  { side: "right", step: "four", left: 10_000 },
];

it.each(SIDES.flatMap((side) => [420, 900].map((width) => ({ ...side, width }))))(
  "$width pixels wide, zooming keeps the step at the far $side in view",
  async ({ left, step, width }) => {
    await using _window = await windowOf(width);
    await using screen = await drawn(fourPaths);
    await pressToFullSize(screen);
    await moveTo(screen, { left });
    const was = boxOf(screen, step);
    await press(screen, "Zoom in");
    await press(screen, "Zoom in");
    expect(zoomOf(screen)).toBe("125 %");
    expectWhole(screen, step);
    await press(screen, "Zoom out");
    await press(screen, "Zoom out");
    expectSamePlace(screen, step, was);
  },
);

it.each([
  ...SIDES.map((side) => ({ ...side, paths: "four paths", graph: fourPaths })),
  // They fit in the wide window, which then has nothing to scroll.
  { ...SIDES[0]!, paths: "two paths", graph: twoPaths },
  { ...SIDES[1]!, step: "two", paths: "two paths", graph: twoPaths },
])(
  "at the far $side of $paths, a window made wide then narrow again shows the same place",
  async ({ graph, left, step }) => {
    await using _window = await windowOf(420);
    await using screen = await drawn(graph);
    await moveTo(screen, { left });
    const was = boxOf(screen, step);
    // As dragged: the window goes through the sizes between, and the page draws at each.
    for (const width of [700, 1000, 1280]) await resizeTo(screen, width);
    await vi.waitFor(() => expectWhole(screen, step));
    for (const width of [1000, 700, 420]) await resizeTo(screen, width);
    await vi.waitFor(() => expectSamePlace(screen, step, was));
  },
);

/** One step under the other, higher than any window. */
const longPath: AutomationGraph = {
  trigger: { type: "manual" },
  steps: Array.from({ length: 24 }, (_, index) => tell(`step ${index}`)),
  links: Array.from({ length: 24 }, (_, index) => ({
    from: index === 0 ? "trigger" : `step ${index - 1}`,
    to: `step ${index}`,
  })),
};

it("zooming far from the trigger keeps the steps looked at", async () => {
  await using _window = await windowOf(1280);
  await using screen = await drawn(longPath);
  await pressToFullSize(screen);
  await moveTo(screen, { top: 10_000 });
  const was = boxOf(screen, "step 23");
  await press(screen, "Zoom in");
  await press(screen, "Zoom in");
  expectWhole(screen, "step 23");
  for (let times = 0; times < 6; times += 1) await press(screen, "Zoom out");
  expectWhole(screen, "step 23");
  for (let times = 0; times < 4; times += 1) await press(screen, "Zoom in");
  expect(zoomOf(screen)).toBe("100 %");
  expectSamePlace(screen, "step 23", was);
});

it("keeps the step looked at at the far left of a small window when zooming, over the zoom", async () => {
  await using _window = await windowOf(420);
  await page.viewport(420, 640);
  await using screen = await render(<Drawing graph={fourPaths} adds />);
  await moveTo(screen, { left: 0 });
  const was = boxOf(screen, "one");
  // The place to add a step under it never covers the zoom.
  await press(screen, "Zoom in");
  await press(screen, "Zoom in");
  expectWhole(screen, "one");
  const zoom = screen.getByRole("button", { name: "Zoom in" }).element().getBoundingClientRect();
  expect(boxOf(screen, "one").bottom).toBeLessThan(zoom.top);
  await press(screen, "Zoom out");
  await press(screen, "Zoom out");
  expect(Math.abs(boxOf(screen, "one").left - was.left)).toBeLessThanOrEqual(1);
});

it("opens at the top, and zooming from there keeps the trigger", async () => {
  await using _window = await windowOf(1280);
  await using screen = await drawn(longPath);
  await press(screen, "Zoom in");
  await press(screen, "Zoom in");
  expectWhole(screen, "When I start it");
  expectCentred(screen);
});

it.each([
  { width: 1600, step: "one" },
  { width: 1600, step: "four" },
  { width: 1280, step: "one" },
])(
  "$width pixels wide, the panel of “$step” opens without taking it out of view",
  async ({ step, width }) => {
    await using _window = await windowOf(width);
    await using screen = await render(<Drawing graph={fourPaths} aside />);
    await moveTo(screen, { left: step === "one" ? 0 : 10_000 });
    const was = boxOf(screen, step);
    await userEvent.click(cardOf(screen, step));
    await expect.element(screen.getByRole("button", { name: "Close" })).toBeVisible();
    await vi.waitFor(() => expectWhole(screen, step));
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expectSamePlace(screen, step, was));
  },
);

it("steps that fit again are looked at whole: the next one that widens them is centred", async () => {
  await using _window = await windowOf(700);
  await using screen = await drawn(fourPaths);
  await moveTo(screen, { left: 0 });
  await screen.rerender(<Drawing graph={twoPaths} />);
  expectCentred(screen);
  await screen.rerender(<Drawing graph={fourPaths} />);
  expectCentred(screen);
});

it("a step that no longer fits leaves room on each side of an open canvas", async () => {
  await using _window = await windowOf(700);
  await using screen = await drawn(twoPaths);
  const canvas = canvasOf(screen);
  expect(canvas.scrollWidth).toBe(canvas.clientWidth);
  // The same steps no longer fit once made bigger, and fit again once made smaller.
  await press(screen, "Zoom in");
  await press(screen, "Zoom in");
  await moveTo(screen, { left: 0 });
  expect(roomAround(screen, "one").left).toBeGreaterThan(40);
  await moveTo(screen, { left: 10_000 });
  expect(roomAround(screen, "two").right).toBeGreaterThan(40);
  await press(screen, "Zoom out");
  await press(screen, "Zoom out");
  await press(screen, "Zoom out");
  expect(canvas.scrollWidth).toBe(canvas.clientWidth);
  expectCentred(screen);
});

it("a path that joins another is no wider than a step, however long the name it goes on with", async () => {
  const long = "Send the whole report of the week to everyone who asked for it since Monday";
  const joined: AutomationGraph = {
    trigger: { type: "manual" },
    steps: [ask("ask"), tell("one"), { ...tell("last"), title: long }],
    links: [
      { from: "trigger", to: "ask" },
      { from: "ask", branch: "yes", to: "one" },
      { from: "one", to: "last" },
      { from: "ask", branch: "no", to: "last" },
    ],
  };
  await using _window = await windowOf(900);
  await using screen = await drawn(joined);
  await expect.element(screen.getByText(/^Goes on with/)).toBeVisible();
  expect(zoomOf(screen)).toBe("100 %");
  const { left, right } = screen
    .getByText(/^Goes on with/)
    .element()
    .getBoundingClientRect();
  expect(right - left).toBeLessThanOrEqual(300);
});

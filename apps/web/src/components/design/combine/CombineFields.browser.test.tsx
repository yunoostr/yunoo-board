import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignElement, EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { type Drawn, fileOf } from "../../../../test/designFile";
import { render } from "../../../../test/render";
import { DesignEditor } from "../DesignEditor";

const server = vi.hoisted(() => ({ knowsCombinations: true }));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({
      environment: { capabilities: { designCombine: server.knowsCombinations } },
    }),
  }),
}));

type Elements = ReadonlyMap<string, DesignElement>;
const fills = (color: string) => ({ base: { order: "a0", kind: "solid", color } });
const SUN: Drawn = [
  "sun",
  "page",
  "ellipse",
  { x: 0, y: 0, width: 100, height: 100, fills: fills("#ff8800"), name: "Sun" },
];
const WAVE: Drawn = [
  "wave",
  "page",
  "rectangle",
  { x: -20, y: 50, width: 140, height: 30, fills: fills("#0000ff"), name: "Wave" },
];
let files = 0;

/** The editor on a file that takes each change, one undo for each. */
const open = async (...drawn: ReadonlyArray<Drawn>) => {
  await page.viewport(1280, 900);
  const key = `combine-${++files}`;
  let shown: Elements = fileOf(...drawn);
  const past: Array<Elements> = [];
  function Editor() {
    const [elements, setElements] = useState(shown);
    shown = elements;
    return (
      <DesignEditor
        environmentId={EnvironmentId.make(key)}
        fileKey={key}
        design={{
          file: { format: 4, revision: 1, elements, batches: [] },
          elements,
          failure: null,
          error: null,
          refresh: () => {},
          change: (operations) => {
            past.push(elements);
            setElements(withDesignOperations(elements, operations));
          },
          canUndo: true,
          canRedo: false,
          turn: () => {
            const before = past.pop();
            if (before !== undefined) setElements(before);
            return null;
          },
        }}
        readOnly={false}
        maximized
        onToggleMaximized={() => {}}
      />
    );
  }
  const screen = await render(
    <div style={{ display: "flex", width: 1200, height: 860 }}>
      <Editor />
    </div>,
  );
  const canvas = page.getByRole("application").element() as HTMLElement;
  return {
    [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
    types: () => [...shown.values()].map(({ type }) => type).toSorted(),
    of: (type: string) => [...shown.values()].find((element) => element.type === type),
    press: async (keys: string) => {
      flushSync(() => canvas.focus());
      await userEvent.keyboard(keys);
    },
  };
};
const way = (name: string) => page.getByRole("button", { name, exact: true });
/** What is drawn, without the outlines of the shapes, which only a selected combination has. */
const drawnPaths = () =>
  [...document.querySelectorAll('[role="application"] path:not([data-design-combined] path)')].map(
    (path) => path.getAttribute("d"),
  );

it("shows what each way makes, combines, changes the way and flattens, one undo for each", async () => {
  await using design = await open(SUN, WAVE);
  await design.press("{Control>}a{/Control}");
  const ways = page.getByRole("group", { name: "How the shapes combine" });
  await expect.element(ways).toBeVisible();
  const previews = [...ways.element().querySelectorAll("path")].map((path) =>
    path.getAttribute("d"),
  );
  expect(new Set(previews).size).toBe(4);

  await way("Subtract").click();
  await expect.poll(design.types).toEqual(["combination", "ellipse", "page", "rectangle"]);
  expect(design.of("combination")?.props).toMatchObject({
    operation: "subtract",
    fills: fills("#ff8800"),
  });
  // It is selected, and says how it is made.
  await expect.element(way("Subtract")).toHaveAttribute("aria-pressed", "true");
  const cut = drawnPaths();
  await way("Unite").click();
  await expect.element(way("Unite")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(drawnPaths).not.toEqual(cut);
  await design.press("{Control>}z{/Control}");
  await expect.element(way("Subtract")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(drawnPaths).toEqual(cut);

  await way("Flatten into one path").click();
  await expect.poll(design.types).toEqual(["page", "path"]);
  // A path is corrected with the pen.
  await expect.element(ways).not.toBeInTheDocument();
  await design.press("{Control>}z{/Control}");
  await expect.poll(design.types).toEqual(["combination", "ellipse", "page", "rectangle"]);
  await expect.poll(drawnPaths).toEqual(cut);
  await design.press("{Control>}z{/Control}");
  await expect.poll(design.types).toEqual(["ellipse", "page", "rectangle"]);
});

it("says what cannot be worked out, and leaves the shapes as they are", async () => {
  const circles = Array.from({ length: 60 }, (_, index): Drawn => [
    `c${index}`,
    "page",
    "ellipse",
    { width: 50, height: 50 },
  ]);
  await using design = await open(...circles);
  await design.press("{Control>}a{/Control}");
  await expect.element(page.getByText("These shapes are too complex to combine.")).toBeVisible();
  await expect.element(way("Unite")).toBeDisabled();
  expect(design.types()).toHaveLength(61);
});

it("says when nothing is left, and does not flatten that", async () => {
  await using design = await open(SUN, [
    "far",
    "page",
    "rectangle",
    { x: 300, y: 0, width: 20, height: 20 },
  ]);
  await design.press("{Control>}a{/Control}");
  await way("Intersect").click();
  await expect.element(page.getByText(/^Nothing is left of these shapes/)).toBeVisible();
  await expect.element(way("Flatten into one path")).toBeDisabled();
  expect(design.types()).toEqual(["combination", "ellipse", "page", "rectangle"]);
});

it("offers it for shapes only, on a server that knows of it", async () => {
  const words: Drawn = ["words", "page", "text", { x: 0, y: 200, width: 80, height: 20 }];
  const ways = page.getByRole("group", { name: "How the shapes combine" });
  {
    await using design = await open(SUN, words);
    await design.press("{Control>}a{/Control}");
    await expect.element(page.getByText("2 elements")).toBeVisible();
    await expect.element(ways).not.toBeInTheDocument();
  }
  server.knowsCombinations = false;
  await using design = await open(SUN, WAVE);
  await design.press("{Control>}a{/Control}");
  await expect.element(page.getByText("2 elements")).toBeVisible();
  await expect.element(ways).not.toBeInTheDocument();
  server.knowsCombinations = true;
});

import { curveAt, designCurves, readDesignPath } from "@yunoo/shared/designPath";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { openDesign } from "../../../../test/designEditor";

vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({
      environment: {
        capabilities: {
          designMasks: true,
          designNotes: true,
          designImages: true,
          designInMessages: true,
          designComments: true,
        },
      },
    }),
  }),
}));

type Place = readonly [number, number];
const loop = (share: number): Place => [
  160 * Math.sin(share * 2 * Math.PI) + 60 * share,
  90 * Math.sin(share * 4 * Math.PI),
];
const strokeOf = ({ props }: { readonly props: Record<string, unknown> }) =>
  (props.strokes as { base: object }).base;

it("follows a fast hand, and leaves a smooth line that the pen corrects", async () => {
  await using design = await openDesign();
  await design.press("{Shift>}p{/Shift}");
  await expect.element(page.getByRole("toolbar", { name: "Pencil" })).toBeVisible();
  await page.getByRole("button", { name: "Thickness 8" }).click();

  const gesture = Array.from({ length: 121 }, (_, index) => loop(index / 120));
  design.point("pointerdown", gesture[0]!);
  // Three frames in all: the rest is only what the hand went through between them.
  for (const end of [40, 80, 120]) {
    design.point("pointermove", gesture[end]!, gesture.slice(end - 39, end + 1));
    expect(design.of("path")).toBeUndefined();
  }
  design.point("pointerup", gesture[120]!);

  const line = design.of("path")!;
  expect(strokeOf(line)).toMatchObject({ width: 8, isRound: true });
  const path = readDesignPath(String(line.props.data))!;
  expect(path[0]!.points.length).toBeLessThan(14);
  const { x, y } = line.props as { x: number; y: number };
  const spots = path
    .flatMap(designCurves)
    .flatMap((curve) => Array.from({ length: 401 }, (_, step) => curveAt(curve, step / 400)));
  const off = gesture.map(([left, top]) =>
    Math.min(...spots.map((spot) => Math.hypot(spot.x + x - left, spot.y + y - top))),
  );
  expect(Math.max(...off)).toBeLessThan(2);

  // It goes on drawing, one undo for each line.
  design.drag([-200, 150], [-100, 150]);
  expect(design.all().filter(({ type }) => type === "path")).toHaveLength(2);
  await design.press("{Control>}z{/Control}");
  expect(design.all().filter(({ type }) => type === "path")).toHaveLength(1);

  await design.press("{Escape}");
  await expect.element(page.getByRole("toolbar", { name: "Pencil" })).not.toBeInTheDocument();
  design.doubleClick(...gesture[0]!);
  await expect.poll(() => document.querySelector("[data-design-pen]")).not.toBeNull();
});

it("makes a dot of a click, and nothing of a line that is given up", async () => {
  await using design = await openDesign();
  await page.getByRole("button", { name: "Pencil" }).click();
  design.click(20, 20);
  expect(design.of("path")?.props.width).toBeCloseTo(0.01, 3);
  design.point("pointerdown", [0, 0]);
  design.point("pointermove", [100, 40]);
  await design.press("{Escape}");
  design.point("pointerup", [100, 40]);
  expect(design.all().filter(({ type }) => type === "path")).toHaveLength(1);
});

it("shares one button with the pen on a phone, which has every tool on one line", async () => {
  await using design = await openDesign();
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const button = (name: string) => tools.getByRole("button", { name, exact: true });
  await expect.element(button("Pen")).toBeVisible();
  await expect.element(button("Pencil")).toBeVisible();

  for (const width of [304, 320, 352, 360, 390, 412, 430, 464, 480]) {
    await page.viewport(width, 860);
    await expect.element(button("Comment")).toBeVisible();
    const lines = () =>
      new Set(
        [...tools.element().children].map((tool) => {
          const { top, height } = tool.getBoundingClientRect();
          return Math.round(top + height / 2);
        }),
      ).size;
    await expect.poll(lines, { message: `lines at ${width}` }).toBe(1);
  }

  await page.viewport(360, 860);
  await expect.element(button("Pencil")).not.toBeInTheDocument();
  await button("Pen").click();
  await page.getByRole("menuitem", { name: /^Pencil/ }).click();
  await expect.element(page.getByRole("toolbar", { name: "Pencil" })).toBeVisible();
  // It stands for the last one, whichever tool is chosen next.
  await button("Select").click();
  await expect.element(button("Pencil")).toBeVisible();
  await expect.element(button("Pen")).not.toBeInTheDocument();
  await design.press("p");
  await expect.element(button("Pen")).toBeVisible();
});

import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { openDesign } from "../../../../test/designEditor";
import type { Drawn } from "../../../../test/designFile";

const server = vi.hoisted(() => ({ knowsMasks: true }));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({ environment: { capabilities: { designMasks: server.knowsMasks } } }),
  }),
}));

const fills = { base: { order: "a0", kind: "solid", color: "#ff8800" } };
const PHOTO: Drawn = [
  "photo",
  "page",
  "rectangle",
  { x: -150, y: -100, width: 300, height: 200, fills },
];
const STAR: Drawn = ["star", "page", "star", { x: -60, y: -60, width: 120, height: 120, fills }];
const button = (name: string) => page.getByRole("button", { name, exact: true });
const cutAlong = () =>
  [...document.querySelectorAll<HTMLElement>('[role="application"] [style*="clip-path"]')].map(
    (each) => each.style.clipPath,
  );

it("cuts what is behind a shape, moves it inside, and gives it back whole", async () => {
  await using design = await openDesign(PHOTO, STAR);
  await design.press("{Control>}a{/Control}");
  await button("Use as a mask").click();
  expect(design.of("mask")).toBeDefined();
  expect(design.get("star")?.props.cuts).toBe(true);
  await expect.poll(cutAlong).toHaveLength(1);
  const [star] = cutAlong();

  // What is inside moves, and the shape stays.
  design.doubleClick(0, 0);
  design.drag([0, 0], [40, 0]);
  expect(design.get("photo")?.props.x).not.toBe(design.of("mask")?.props.x);
  await expect.poll(cutAlong).toEqual([star]);

  await design.press("{Escape}");
  design.click(0, 0);
  await button("Remove the mask").click();
  expect(design.of("mask")).toBeUndefined();
  await expect.poll(cutAlong).toEqual([]);
  expect(design.get("photo")?.props).toMatchObject({ width: 300, height: 200, fills });

  await design.press("{Control>}z{/Control}");
  await expect.poll(cutAlong).toEqual([star]);
});

it("has a key, which takes it away too", async () => {
  await using design = await openDesign(PHOTO, STAR);
  await design.press("{Control>}a{/Control}");
  await design.press("{Control>}{Alt>}m{/Alt}{/Control}");
  await expect.poll(() => design.of("mask")).toBeDefined();
  await design.press("{Control>}{Alt>}m{/Alt}{/Control}");
  await expect.poll(() => design.of("mask")).toBeUndefined();
});

it("is not offered by a server that knows no mask", async () => {
  server.knowsMasks = false;
  await using design = await openDesign(PHOTO, STAR);
  await design.press("{Control>}a{/Control}");
  await expect.element(page.getByText("2 elements")).toBeVisible();
  await expect.element(button("Use as a mask")).not.toBeInTheDocument();
  server.knowsMasks = true;
});

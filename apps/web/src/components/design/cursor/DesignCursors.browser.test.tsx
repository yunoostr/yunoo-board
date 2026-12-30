import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import { createRef } from "react";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../../test/render";
import { designCamera } from "../designCameras";
import { DesignCanvas } from "../DesignCanvas";
import { designTree } from "../designTree";
import { type DesignBot, DesignBotsContext } from "./DesignBots";
import type { Hand } from "./hands";

const size = { width: 800, height: 500 };
const element = (id: string, parentId: string | null, x = 0, y = 0): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: id,
  type: parentId === null ? "page" : "frame",
  version: 1,
  props: parentId === null ? {} : { name: id, x, y, width: 120, height: 80 },
});
const page = element("page", null);
const frames = [element("a", "page", 40, 60), element("b", "page", 420, 260)];
const elements = new Map([page, ...frames].map((one) => [one.id as string, one]));

const bot = (hand: Hand, elementId: string, count: number): DesignBot => ({
  threadId: "thread",
  name: "Colette",
  color: "#e05a9c",
  hand,
  count,
  elementId,
  pageId: page.id,
});
const canvas = (bots: ReadonlyArray<DesignBot>) => (
  <DesignBotsContext
    value={{
      bots,
      elements,
      removed: new Map(),
      shownPageId: page.id,
      camera: designCamera("cursors"),
    }}
  >
    <div style={{ position: "relative", ...size }}>
      <DesignCanvas
        ref={createRef()}
        camera={designCamera("cursors")}
        elements={elements}
        tree={designTree(elements, page.id, 0)}
        revision={1}
        selectedIds={[]}
        isAdding={false}
        tool="select"
        canEdit
        size={size}
        onResize={() => {}}
        onSelect={() => {}}
        onChange={() => {}}
        onDrawn={() => {}}
        onWrite={() => {}}
        onMenu={() => {}}
        frameName="Frame 1"
        renderSize={({ width }) => width}
      />
    </div>
  </DesignBotsContext>
);

const cursor = () => document.querySelector<HTMLElement>("[data-design-cursor]");
/** From the hand's tip to the middle of the frame, in pixels. */
const distanceTo = (id: string) => {
  const tip = cursor()!.getBoundingClientRect();
  const frame = document.querySelector(`[data-design-element="${id}"]`)!.getBoundingClientRect();
  return Math.hypot(tip.x - frame.x - frame.width / 2, tip.y - frame.y - frame.height / 2);
};
const shownHands = () =>
  Array.from(cursor()!.querySelectorAll<SVGGElement>("[data-hand]"))
    .filter(({ style }) => style.display !== "none")
    .map(({ dataset }) => dataset.hand);

it("puts the hand on the bot's last element, through zooms, until the bot leaves", async () => {
  await using screen = await render(canvas([bot("point", "a", 1)]));
  await expect.poll(() => distanceTo("a")).toBeLessThan(0.5);

  // Gestures that come faster than the hand: it ends on the last one.
  await screen.rerender(canvas([bot("draw", "b", 2)]));
  await screen.rerender(canvas([bot("move", "a", 3)]));
  await screen.rerender(canvas([bot("grab", "b", 4)]));
  await expect.poll(() => distanceTo("b")).toBeLessThan(0.5);
  await expect.poll(() => new Set(shownHands())).toEqual(new Set(["grab"]));

  const camera = designCamera("cursors");
  for (const zoom of [0.25, 3]) {
    camera.set({ x: 470, y: 310, zoom });
    await expect.poll(() => camera.isMoving()).toBe(false);
    expect(distanceTo("b")).toBeLessThan(0.5);
  }

  await screen.rerender(canvas([]));
  expect(cursor()).toBeNull();

  // Opened on a view that stands still, nothing but the first gesture places the hand.
  await screen.rerender(canvas([bot("point", "b", 5)]));
  await expect.poll(() => cursor()?.hidden).toBe(false);
  await expect.poll(() => distanceTo("b")).toBeLessThan(0.5);
});

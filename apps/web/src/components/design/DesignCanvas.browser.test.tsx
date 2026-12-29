import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import { createRef } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { DesignCanvas } from "./DesignCanvas";
import { designCamera } from "./designCameras";

const size = { width: 800, height: 500 };

/** A frame that counts how often it is drawn: drawing one reads its settings. */
function counted(index: number, drawn: Map<string, number>, width = 60): DesignElement {
  const id = DesignElementId.make(`frame-${index}`);
  const props = {
    name: `Frame ${index}`,
    x: (index % 10) * 70,
    y: Math.floor(index / 10) * 40,
    width,
    height: 20,
  };
  return {
    id,
    parentId: DesignElementId.make("page"),
    order: `a${String(index).padStart(4, "0")}`,
    type: "frame",
    version: 1,
    props: {
      ...props,
      get fills() {
        drawn.set(id, (drawn.get(id) ?? 0) + 1);
        return { base: { order: "a0", kind: "solid", color: "#ffffff" } };
      },
    },
  };
}

const canvas = (frames: ReadonlyArray<DesignElement>, cameraKey: string) => (
  <div style={{ position: "relative", ...size }}>
    <DesignCanvas
      ref={createRef()}
      camera={designCamera(cameraKey)}
      frames={frames}
      selected={null}
      tool="select"
      size={size}
      onResize={() => {}}
      onSelect={() => {}}
      onDraw={() => {}}
      renderSize={(text) => text}
    />
  </div>
);

it("draws one frame again when one of a hundred changes, and none when the view moves", async () => {
  const drawn = new Map<string, number>();
  const frames = Array.from({ length: 100 }, (_, index) => counted(index, drawn));
  const screen = await render(canvas(frames, "one-of-many"));
  await expect.poll(() => document.querySelectorAll("[data-design-frame]").length).toBe(100);

  drawn.clear();
  const changed = frames.map((frame, index) => (index === 42 ? counted(42, drawn, 65) : frame));
  await screen.rerender(canvas(changed, "one-of-many"));
  await expect
    .poll(() => document.querySelector<HTMLElement>("[data-design-frame='frame-42']")!.style.width)
    .toBe("65px");
  expect([...drawn.keys()]).toEqual(["frame-42"]);

  drawn.clear();
  const world = document.querySelector("[data-design-frame]")!.parentElement!;
  const before = world.style.transform;
  await userEvent.wheel(page.getByRole("application"), { delta: { x: 30, y: 20 } });
  await expect.poll(() => world.style.transform).not.toBe(before);
  // The layer it moves in is dropped at the end, so what was enlarged is drawn sharp again.
  await expect.poll(() => world.style.willChange).toBe("");
  expect(drawn.size).toBe(0);
});

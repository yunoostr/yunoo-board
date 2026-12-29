import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { DesignCanvas, type DesignCanvasProps } from "./DesignCanvas";
import { designCamera } from "./designCameras";
import { designTree } from "./designTree";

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

const canvas = (
  drawn: ReadonlyArray<DesignElement>,
  cameraKey: string,
  more: Partial<DesignCanvasProps> = {},
) => {
  const elements = new Map(drawn.map((element) => [element.id, element]));
  return (
    <div style={{ position: "relative", ...size }}>
      <DesignCanvas
        ref={createRef()}
        camera={designCamera(cameraKey)}
        elements={elements}
        tree={designTree(elements, "page", 0)}
        selectedId={null}
        tool="select"
        canEdit
        size={size}
        onResize={() => {}}
        onSelect={() => {}}
        onChange={() => {}}
        onDrawn={() => {}}
        onWrite={() => {}}
        frameName="Frame"
        renderSize={(text) => text}
        {...more}
      />
    </div>
  );
};

it("draws one frame again when one of a hundred changes, and none when the view moves", async () => {
  const drawn = new Map<string, number>();
  const frames = Array.from({ length: 100 }, (_, index) => counted(index, drawn));
  await using screen = await render(canvas(frames, "one-of-many"));
  await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(100);

  drawn.clear();
  const changed = frames.map((frame, index) => (index === 42 ? counted(42, drawn, 65) : frame));
  await screen.rerender(canvas(changed, "one-of-many"));
  await expect
    .poll(
      () => document.querySelector<HTMLElement>("[data-design-element='frame-42']")!.style.width,
    )
    .toBe("65px");
  expect([...drawn.keys()]).toEqual(["frame-42"]);

  drawn.clear();
  const world = document
    .querySelector<HTMLElement>("[data-design-element]")!
    .closest<HTMLElement>(".origin-top-left")!;
  const before = world.style.transform;
  await userEvent.wheel(page.getByRole("application"), { delta: { x: 30, y: 20 } });
  await expect.poll(() => world.style.transform).not.toBe(before);
  // The layer it moves in is dropped at the end, so what was enlarged is drawn sharp again.
  await expect.poll(() => world.style.willChange).toBe("");
  expect(drawn.size).toBe(0);
});

it("sends a drag once, when it ends, and nothing of one that is given up", async () => {
  const onChange = vi.fn<DesignCanvasProps["onChange"]>();
  const drawn = [counted(0, new Map()), counted(1, new Map())];
  const more = { onChange, selectedId: "frame-0" };
  await using screen = await render(canvas(drawn, "drag", more));
  const surface = screen.getByRole("application").element();
  const shape = () => document.querySelector<HTMLElement>("[data-design-element='frame-0']");
  await expect.poll(shape).not.toBeNull();
  const start = shape()!.getBoundingClientRect();
  const point = (type: string, by: number, buttons = 1) =>
    surface.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        pointerType: "mouse",
        buttons,
        clientX: start.x + start.width / 2 + by,
        clientY: start.y + start.height / 2,
      }),
    );
  // Only a real pointer can be captured.
  surface.setPointerCapture = () => {};
  const isAt = (x: number) => expect.poll(() => shape()?.style.left).toBe(`${x}px`);

  point("pointerdown", 0);
  for (const by of [10, 20, 30]) point("pointermove", by);
  await isAt(30);
  surface.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await isAt(0);
  point("pointermove", 40);
  point("pointerup", 40, 0);
  expect(onChange).not.toHaveBeenCalled();

  point("pointerdown", 0);
  for (const by of [10, 20, 30]) point("pointermove", by);
  await isAt(30);
  point("pointerup", 30, 0);
  expect(onChange.mock.calls).toEqual([
    [[{ type: "update", id: "frame-0", expectedVersion: 1, props: { x: 30 } }]],
  ]);

  // Someone else deletes it under the hand.
  onChange.mockClear();
  point("pointerdown", 0);
  point("pointermove", 30);
  await screen.rerender(canvas(drawn.slice(1), "drag", more));
  await expect.poll(shape).toBeNull();
  point("pointerup", 30, 0);
  expect(onChange).not.toHaveBeenCalled();
});

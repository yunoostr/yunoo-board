import { type DesignElement, DesignElementId, type DesignOperation } from "@yunoo/contracts";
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
        frameName="Frame"
        renderSize={({ width }) => width}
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
  const more = { onChange, selectedIds: ["frame-0"] };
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
    [[{ type: "update", id: "frame-0", expectedVersion: 1, props: { x: 30 } }], true],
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

type Place = Pick<DesignElement, "type" | "parentId" | "props">;
const pageId = DesignElementId.make("page");
const intoFrame = { parentId: DesignElementId.make("holder") };
const box = { x: 100, y: 100, width: 200, height: 80 };
const gestures: ReadonlyArray<{
  what: string;
  grip: string | null;
  start?: Partial<Place>;
  theirs: Partial<Place>;
  mine: ReadonlyArray<ReadonlyArray<string>>;
}> = [
  {
    what: "moving, resized and turned",
    grip: null,
    theirs: { props: { ...box, width: 260, rotation: 10 } },
    mine: [["x", "y"]],
  },
  {
    what: "resizing, turned and put into a frame",
    grip: "0,1",
    theirs: { ...intoFrame, props: { ...box, width: 260, rotation: 90 } },
    mine: [["x", "y", "height"]],
  },
  {
    what: "turning, put into a frame and resized",
    grip: "turn",
    theirs: { ...intoFrame, props: { ...box, width: 260 } },
    mine: [["rotation"]],
  },
  {
    what: "dragging an end, put into a frame",
    grip: "end",
    start: { type: "line", props: { x: 100, y: 100, width: 200 } },
    theirs: { type: "line", ...intoFrame, props: { x: 100, y: 100, width: 200 } },
    mine: [["x", "y", "width", "rotation"]],
  },
];

it.each(gestures)(
  "sends only what the hand changed, whatever someone else did meanwhile: $what",
  async ({ what, grip, start, theirs, mine }) => {
    const onChange = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
    const shape = (place: Partial<Place>, version = 1): DesignElement => ({
      id: DesignElementId.make("shape"),
      order: "a1",
      type: "rectangle",
      parentId: pageId,
      props: box,
      version,
      ...place,
    });
    const holder = {
      ...counted(0, new Map()),
      id: DesignElementId.make("holder"),
      props: { x: 0, y: 300, width: 600, height: 100 },
    };
    const more = { onChange, selectedIds: ["shape"] };
    await using screen = await render(canvas([holder, shape(start ?? {})], what, more));
    const surface = screen.getByRole("application").element();
    surface.setPointerCapture = () => {};
    const held = () =>
      document.querySelector(
        grip === null ? "[data-design-element='shape']" : `[data-design-grip="${grip}"]`,
      );
    await expect.poll(held).not.toBeNull();
    const { x, y, width, height } = held()!.getBoundingClientRect();
    const point = (type: string, by: number, target: Element = surface) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          pointerType: "mouse",
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x + width / 2 + by,
          clientY: y + height / 2 + by,
        }),
      );
    point("pointerdown", 0, held()!);
    point("pointermove", 25);
    await screen.rerender(canvas([holder, shape(theirs, 2)], what, more));
    point("pointermove", 30);
    point("pointerup", 30);

    expect(onChange).toHaveBeenCalledOnce();
    const operations = onChange.mock.calls[0]![0];
    expect(operations.map(({ type }) => type)).toEqual(["update"]);
    expect(
      operations.map((operation) => ("props" in operation ? Object.keys(operation.props) : [])),
    ).toEqual(mine);
  },
);

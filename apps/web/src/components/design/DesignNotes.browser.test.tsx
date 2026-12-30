import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignOperation } from "@yunoo/contracts";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { at, type Drawn, fileOf, treeOf } from "../../../test/designFile";
import { render } from "../../../test/render";
import { DesignCanvas, type DesignCanvasProps } from "./DesignCanvas";
import { designCamera } from "./designCameras";
import { newNote, resize, sizeTo, typedText } from "./designChanges";

const size = { width: 800, height: 500 };
const canvas = (
  drawn: ReadonlyArray<Drawn>,
  cameraKey: string,
  more: Partial<DesignCanvasProps>,
) => {
  const elements = fileOf(...drawn);
  return (
    <div style={{ position: "relative", ...size }}>
      <DesignCanvas
        ref={createRef()}
        camera={designCamera(cameraKey)}
        elements={elements}
        tree={treeOf(elements)}
        revision={1}
        selectedIds={[]}
        isAdding={false}
        tool="select"
        canEdit
        canAttach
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
const box = (x: number, y: number) => ({
  x,
  y,
  width: 100,
  height: 60,
  fills: { base: { order: "a0", kind: "solid", color: "#ffffff" } },
});
const line = (more: Record<string, string> = {}) => ({
  strokes: { base: { order: "a0", color: "#112233", width: 2 } },
  end: "arrow",
  ...more,
});
const BOXES: ReadonlyArray<Drawn> = [
  ["a", "page", "rectangle", box(0, 0)],
  ["b", "page", "rectangle", box(200, 0)],
];

const shape = (id: string) => document.querySelector<HTMLElement>(`[data-design-element='${id}']`)!;
const middleOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
};
/** Drags from the middle of one thing to that of another, or beside it. */
function dragTo(surface: Element, from: Element, to: Element, by = { x: 0, y: 0 }) {
  (surface as HTMLElement).setPointerCapture = () => {};
  const [start, middle] = [middleOf(from), middleOf(to)];
  const end = { x: middle.x + by.x, y: middle.y + by.y };
  const point = (type: string, { x, y }: { x: number; y: number }, target = surface) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        pointerType: "mouse",
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
      }),
    );
  point("pointerdown", start, from);
  point("pointermove", { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 });
  point("pointermove", end);
  point("pointerup", end);
}

it("hangs an arrow on the two boxes it is drawn between, and only where the server keeps that", async () => {
  for (const canAttach of [true, false]) {
    const onChange = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
    const more = { onChange, tool: "arrow", canAttach } as const;
    await using screen = await render(canvas(BOXES, `draw-${canAttach}`, more));
    await expect.poll(() => shape("b")).not.toBeNull();
    dragTo(screen.getByRole("application").element(), shape("a"), shape("b"));
    expect(onChange).toHaveBeenCalledOnce();
    const [operation] = onChange.mock.calls[0]![0];
    expect(operation).toMatchObject({ type: "create", elementType: "line" });
    const { from, to } = operation?.type === "create" ? operation.props : {};
    expect([from, to]).toEqual(canAttach ? ["a", "b"] : [undefined, undefined]);
  }
});

it("takes an end of an arrow to another box, and off", async () => {
  const drawn: ReadonlyArray<Drawn> = [
    ...BOXES,
    ["c", "page", "rectangle", box(200, 200)],
    ["arrow", "page", "line", line({ from: "a", to: "b" })],
  ];
  for (const [by, to] of [
    [{ x: 0, y: 0 }, "c"],
    [{ x: 0, y: 120 }, null],
  ] as const) {
    const onChange = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
    const more = { onChange, selectedIds: ["arrow"] };
    await using screen = await render(canvas(drawn, `pull-${to}`, more));
    const grip = () => document.querySelector('[data-design-grip="end"]')!;
    await expect.poll(grip).not.toBeNull();
    dragTo(screen.getByRole("application").element(), grip(), shape("c"), by);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ id: "arrow", props: { to } }]);
  }
});

it("draws an arrow again when its box moves, and leaves a curved one off its straight way", async () => {
  const drawn = (x: number): ReadonlyArray<Drawn> => [
    ["a", "page", "rectangle", box(0, 0)],
    ["b", "page", "rectangle", box(x, 200)],
    ["arrow", "page", "line", { ...line({ from: "a", to: "b" }), curved: true }],
  ];
  await using screen = await render(canvas(drawn(200), "follow", {}));
  const path = () => shape("arrow")?.querySelector("path")?.getAttribute("d");
  await expect.poll(path).toContain("C");
  const before = path();
  await screen.rerender(canvas(drawn(400), "follow", {}));
  await expect.poll(path).not.toBe(before);
});

it("writes a note where it is clicked, on its sheet", async () => {
  const onWrite = vi.fn<DesignCanvasProps["onWrite"]>();
  await using screen = await render(canvas(BOXES, "note", { onWrite, tool: "note" }));
  await expect.poll(() => shape("b")).not.toBeNull();
  const surface = screen.getByRole("application").element();
  const { x, y } = middleOf(shape("b"));
  const { left, top } = surface.getBoundingClientRect();
  await userEvent.click(surface, { position: { x: x - left, y: y - top + 150 } });
  const field = screen.getByRole("textbox");
  await expect.element(field).toBeVisible();
  await userEvent.type(field, "Low tide at six");
  const sheet = field.element().parentElement!;
  expect(getComputedStyle(sheet).backgroundColor).toBe("rgb(246, 217, 120)");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => onWrite.mock.calls.length).toBe(1);
  expect(onWrite.mock.calls[0]![0]).toMatchObject({
    id: null,
    text: "Low tide at six",
    props: { note: "#f6d978", grow: "height" },
  });
});

it("keeps a note as tall as its words, whatever side is dragged", () => {
  const start = newNote(treeOf(fileOf()), "page", { x: 0, y: 0 }, null);
  const heightOf = (text: string) =>
    at(treeOf(fileOf(["note", "page", "text", typedText(start, text)])), "note").height;
  // Short, it is still a sheet.
  expect(heightOf("Tide")).toBe(104);
  expect(heightOf("The boats leave early. ".repeat(20))).toBeGreaterThan(200);

  const file = fileOf(["note", "page", "text", typedText(start, "The boats leave. ".repeat(20))]);
  const tree = treeOf(file);
  const node = tree.nodes.get("note")!;
  expect(resize(tree, "note", { x: 0, y: 1 }, { x: 0, y: 80 }, false)).toEqual([]);
  expect(sizeTo(tree, node, "height", 400)).toEqual([]);
  const wide = withDesignOperations(
    file,
    resize(tree, "note", { x: 1, y: 1 }, { x: 200, y: 80 }, false),
  );
  expect(wide.get("note")!.props).toMatchObject({ width: 412, grow: "height" });
  expect(at(treeOf(wide), "note").height).toBeLessThan(at(tree, "note").height);
});

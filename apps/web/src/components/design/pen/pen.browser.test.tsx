import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignElement, type DesignOperation, EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { type Drawn, fileOf } from "../../../../test/designFile";
import { render } from "../../../../test/render";
import { designCamera } from "../designCameras";
import { DesignEditor } from "../DesignEditor";

type Elements = ReadonlyMap<string, DesignElement>;
let files = 0;

/** The editor on a file that takes each change, one undo for each. */
const open = async (...drawn: ReadonlyArray<Drawn>) => {
  await page.viewport(1280, 720);
  const key = `pen-${++files}`;
  const sent: Array<{ operations: ReadonlyArray<DesignOperation>; isOnTop: boolean | undefined }> =
    [];
  let shown: Elements = fileOf(...drawn);
  let put: (elements: Elements) => void = () => {};
  const past: Array<Elements> = [];
  function Editor() {
    const [elements, setElements] = useState(shown);
    shown = elements;
    put = setElements;
    return (
      <DesignEditor
        environmentId={EnvironmentId.make(key)}
        fileKey={key}
        design={{
          file: { format: 1, revision: 1, elements, batches: [] },
          elements,
          failure: null,
          error: null,
          refresh: () => {},
          change: (operations, isOnTop) => {
            sent.push({ operations, isOnTop });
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
    <div style={{ display: "flex", width: 1150, height: 600 }}>
      <Editor />
    </div>,
  );
  const canvas = page.getByRole("application").element();
  const camera = designCamera(`${key}:page`);
  await expect.poll(() => camera.get()).not.toBeNull();
  camera.set({ x: 0, y: 0, zoom: 2 });
  /** At a place of the page. What it did is drawn before the next one, as with a real mouse. */
  const point = (type: string, x: number, y: number) => {
    const box = canvas.getBoundingClientRect();
    const event = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "mouse",
      buttons: type === "pointerup" ? 0 : 1,
      clientX: box.x + box.width / 2 + 2 * x,
      clientY: box.y + box.height / 2 + 2 * y,
    });
    flushSync(() => canvas.dispatchEvent(event));
  };
  const drag = (from: readonly [number, number], to: readonly [number, number]) => {
    point("pointerdown", ...from);
    point("pointermove", ...to);
    point("pointerup", ...to);
  };
  const click = (x: number, y: number) => drag([x, y], [x, y]);
  canvas.focus();
  return {
    [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
    sent,
    point,
    drag,
    click,
    doubleClick: (x: number, y: number) => {
      click(x, y);
      click(x, y);
      const box = canvas.getBoundingClientRect();
      canvas.dispatchEvent(
        new MouseEvent("dblclick", {
          bubbles: true,
          clientX: box.x + box.width / 2 + 2 * x,
          clientY: box.y + box.height / 2 + 2 * y,
        }),
      );
    },
    paths: () => [...shown.values()].filter(({ type }) => type === "path"),
    data: () => [...shown.values()].find(({ type }) => type === "path")?.props.data,
    change: (elements: Elements) => put(elements),
  };
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const isAtWork = () => document.querySelector("[data-design-pen]") !== null;

const WAVE = "M0,0C10,0 20,20 30,20C40,20 50,0 60,0";
const wave: Drawn = ["wave", "page", "path", { x: 0, y: 0, width: 60, height: 20, data: WAVE }];

it("draws a path, one change and one undo per press, and closes it", async () => {
  await using pen = await open();
  await userEvent.keyboard("p");
  await expect.element(page.getByText("Click for a corner, drag for a curve")).toBeVisible();
  pen.click(0, 0);
  await expect.poll(isAtWork).toBe(true);
  // The first point is not in the file: it is taken back here.
  await userEvent.keyboard("{Control>}z{/Control}");
  await expect.poll(isAtWork).toBe(false);
  expect(pen.sent).toEqual([]);

  pen.click(0, 0);
  pen.click(40, 0);
  await expect.poll(pen.data).toBe("M0,0L40,0");
  pen.drag([40, 40], [20, 40]);
  await expect.poll(pen.data).toBe("M0,0L40,0C40,0 60,40 40,40");
  pen.click(0, 40);
  await expect.poll(pen.data).toBe("M0,0L40,0C40,0 60,40 40,40C20,40 0,40 0,40");
  await userEvent.keyboard("{Control>}z{/Control}");
  await expect.poll(pen.data).toBe("M0,0L40,0C40,0 60,40 40,40");
  await userEvent.keyboard("{Backspace}");
  await expect.poll(pen.data).toBe("M0,0L40,0");
  pen.click(40, 40);
  await expect.poll(pen.data).toBe("M0,0L40,0L40,40");
  pen.click(1, 1);
  await expect.poll(pen.data).toBe("M0,0L40,0L40,40Z");
  expect(pen.sent.every(({ isOnTop }) => isOnTop === false)).toBe(true);
  // Closed, it is there to be corrected, then left as it is.
  await expect.element(button("Curve")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.poll(isAtWork).toBe(false);
  expect(document.querySelector("[data-design-selection]")).not.toBeNull();
  expect(pen.paths()).toHaveLength(1);
});

it("goes back to a first point alone, then to nothing", async () => {
  await using pen = await open();
  await userEvent.keyboard("p");
  pen.drag([0, 0], [10, 0]);
  pen.click(40, 0);
  await expect.poll(pen.data).toBe("M0,0C10,0 40,0 40,0");
  await userEvent.keyboard("{Backspace}");
  await expect.poll(pen.paths).toEqual([]);
  expect(isAtWork()).toBe(true);
  // It is as it was put down, with its handle.
  pen.click(0, 30);
  await expect.poll(pen.data).toBe("M0,0C10,0 0,30 0,30");
  // A double click ends it: its second press is on the last point.
  pen.doubleClick(30, 30);
  await expect.poll(pen.data).toBe("M0,0C10,0 0,30 0,30L30,30");
  await expect.element(button("Curve")).toBeVisible();
});

it("corrects the points of a path that is there, one change per gesture", async () => {
  await using pen = await open(wave);
  pen.doubleClick(30, 20);
  await expect.element(button("Done")).toBeVisible();
  expect(pen.sent).toEqual([]);
  // Half way, nothing is sent.
  pen.point("pointerdown", 30, 20);
  pen.point("pointermove", 30, 25);
  pen.point("pointermove", 30, 30);
  expect(pen.sent).toEqual([]);
  pen.point("pointerup", 30, 30);
  await expect.poll(pen.data).toBe("M0,0C10,0 20,30 30,30C40,30 50,0 60,0");
  expect(pen.sent).toHaveLength(1);

  // Its handles mirror each other until one is freed.
  await expect.element(button("Equal")).toHaveAttribute("aria-pressed", "true");
  pen.drag([40, 30], [40, 40]);
  await expect.poll(pen.data).toBe("M0,0C10,0 20,20 30,30C40,40 50,0 60,0");
  await button("Free").click();
  expect(pen.sent).toHaveLength(2);
  pen.drag([40, 40], [40, 30]);
  await expect.poll(pen.data).toBe("M0,0C10,0 20,20 30,30C40,30 50,0 60,0");
  await button("Corner").first().click();
  await expect.poll(pen.data).toBe("M0,0C10,0 30,30 30,30C30,30 50,0 60,0");

  await page.getByRole("textbox", { name: "Vertical position of the point" }).fill("12");
  await userEvent.keyboard("{Enter}");
  await expect.poll(pen.data).toBe("M0,0C10,0 30,12 30,12C30,12 50,0 60,0");
  await button("Closed").click();
  await expect.poll(pen.data).toBe("M0,0C10,0 30,12 30,12C30,12 50,0 60,0Z");
  await button("Add a point after this one").click();
  await expect.poll(() => String(pen.data()).split("C").length).toBe(4);
  await userEvent.keyboard("{Delete}");
  await expect.poll(pen.data).toBe("M0,0C10,0 30,12 30,12C30,12 55,0 60,0Z");

  // Enter on a button is for the button.
  button("Done").element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(isAtWork).toBe(false);
  await userEvent.keyboard("{Enter}");
  await expect.poll(isAtWork).toBe(true);
  // Beside the path, a click lets go of it.
  pen.click(-60, -60);
  await expect.poll(isAtWork).toBe(false);
});

it("corrects a pasted SVG point by point, inside its group", async () => {
  await using pen = await open();
  const clipboardData = new DataTransfer();
  clipboardData.setData(
    "text/plain",
    '<svg viewBox="0 0 60 40"><path d="M0 0c10 0 20 20 30 20s20-20 30-20"/><path d="M0 30h60v10H0z"/></svg>',
  );
  page
    .getByRole("application")
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
  await expect.poll(pen.paths).toHaveLength(2);
  // Around the middle of the view: its corner is at -30, -20.
  await expect.poll(pen.data).toBe(WAVE);
  pen.doubleClick(0, -2);
  await expect.element(button("Done")).toBeVisible();
  pen.drag([0, 0], [0, 6]);
  await expect.poll(pen.data).toBe("M0,0C10,0 20,26 30,26C40,26 50,0 60,0");
  expect(pen.sent).toHaveLength(2);
});

it("puts nothing over what someone else drew during the gesture", async () => {
  await using pen = await open(wave);
  pen.doubleClick(30, 20);
  await expect.element(button("Done")).toBeVisible();
  pen.point("pointerdown", 30, 20);
  pen.point("pointermove", 30, 40);
  const other = "M0,0L60,20";
  pen.change(fileOf(["wave", "page", "path", { x: 0, y: 0, data: other }]));
  await expect.poll(pen.data).toBe(other);
  pen.point("pointerup", 30, 40);
  await userEvent.keyboard("{Shift}");
  expect(pen.sent).toEqual([]);
  expect(pen.data()).toBe(other);
});

it("does not open the points of a locked path", async () => {
  await using pen = await open(["wave", "page", "path", { ...wave[3], locked: true }]);
  pen.doubleClick(30, 20);
  await expect.poll(() => document.querySelector("[data-design-selection]")).not.toBeNull();
  expect(isAtWork()).toBe(false);
  await expect.element(button("Edit the points")).toBeDisabled();
});

it("takes back what the pen drew, never the element that is selected", async () => {
  await using pen = await open(["box", "page", "rectangle", { x: 0, y: 0, width: 20, height: 20 }]);
  pen.click(10, 10);
  await expect.poll(() => document.querySelector("[data-design-selection]")).not.toBeNull();
  await userEvent.keyboard("p");
  pen.click(-40, -40);
  await expect.poll(isAtWork).toBe(true);
  await userEvent.keyboard("{Backspace}");
  await expect.poll(isAtWork).toBe(false);
  await userEvent.keyboard("{Backspace}{Backspace}{Delete}");
  expect(pen.sent).toEqual([]);
  await expect.element(page.getByText("Click for a corner, drag for a curve")).toBeVisible();
});

it("starts a gesture after the number that was being typed", async () => {
  await using pen = await open(wave);
  pen.doubleClick(30, 20);
  await expect.element(button("Done")).toBeVisible();
  pen.click(30, 20);
  await page.getByRole("textbox", { name: "Vertical position of the point" }).fill("40");
  // No Enter: the press on another point takes the number first.
  pen.drag([60, 0], [70, 10]);
  await expect.poll(pen.data).toBe("M0,0C10,0 20,40 30,40C40,40 60,10 70,10");
  expect(pen.sent).toHaveLength(2);
});

it("draws on after the size that was being typed", async () => {
  await using pen = await open();
  await userEvent.keyboard("p");
  pen.click(0, 0);
  pen.click(40, 40);
  await expect.poll(pen.data).toBe("M0,0L40,40");
  await page.getByRole("textbox", { name: "Width", exact: true }).fill("80");
  pen.click(80, 90);
  await expect.poll(pen.data).toBe("M0,0L80,40L80,90");
  expect(pen.sent).toHaveLength(3);
});

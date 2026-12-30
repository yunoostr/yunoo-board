import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignElement, EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";
import { flushSync } from "react-dom";
import { expect } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { designCamera } from "~/components/design/designCameras";
import { DesignEditor } from "~/components/design/DesignEditor";

import { type Drawn, fileOf } from "./designFile";
import { render } from "./render";

let files = 0;

/** The editor on a file that takes each change, one undo for each. Its middle is 0,0 of the page. */
export const openDesign = async (...drawn: ReadonlyArray<Drawn>) => {
  await page.viewport(1280, 900);
  const key = `editor-${++files}`;
  let shown: DesignElements = fileOf(...drawn);
  const past: Array<DesignElements> = [];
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
    <div style={{ display: "flex", width: "min(1200px, 100vw)", height: 860 }}>
      <Editor />
    </div>,
  );
  const canvas = page.getByRole("application").element() as HTMLElement;
  const camera = designCamera(`${key}:page`);
  await expect.poll(() => camera.get()).not.toBeNull();
  camera.set({ x: 0, y: 0, zoom: 1 });
  /** Where a place of the page is in the window. */
  const placed = (x: number, y: number) => {
    const box = canvas.getBoundingClientRect();
    return { clientX: box.x + box.width / 2 + x, clientY: box.y + box.height / 2 + y };
  };
  const point = (
    type: "pointerdown" | "pointermove" | "pointerup",
    [x, y]: readonly [number, number],
    /** The places a fast hand went through since the last one. */
    through: ReadonlyArray<readonly [number, number]> = [],
  ) => {
    const init = {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "mouse",
      buttons: type === "pointerup" ? 0 : 1,
    };
    const coalescedEvents = through.map(
      (at) => new PointerEvent(type, { ...init, ...placed(...at) }),
    );
    const event = new PointerEvent(type, { ...init, ...placed(x, y), coalescedEvents });
    flushSync(() => canvas.dispatchEvent(event));
  };
  const drag = (from: readonly [number, number], to: readonly [number, number]) => {
    point("pointerdown", from);
    point("pointermove", to);
    point("pointerup", to);
  };
  const click = (x: number, y: number) => drag([x, y], [x, y]);
  return {
    [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
    point,
    drag,
    click,
    doubleClick: (x: number, y: number) => {
      click(x, y);
      click(x, y);
      flushSync(() =>
        canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, ...placed(x, y) })),
      );
    },
    press: async (keys: string) => {
      flushSync(() => canvas.focus());
      await userEvent.keyboard(keys);
    },
    all: (): ReadonlyArray<DesignElement> => [...shown.values()],
    of: (type: string) => [...shown.values()].find((element) => element.type === type),
    get: (id: string) => shown.get(id),
  };
};

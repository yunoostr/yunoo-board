import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignOperation, EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { fileOf } from "../../../../test/designFile";
import { render } from "../../../../test/render";
import { DesignEditor } from "../DesignEditor";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const words = (text: string) => ({ runs: { base: { order: "a0", text } } });
/** Three rows put down by hand, the last one a text. */
const BY_HAND = fileOf(
  ["list", "page", "frame", { name: "List", ...box(0, 0, 300, 300) }],
  ["second", "list", "rectangle", box(18, 91, 260, 50)],
  ["first", "list", "rectangle", box(21, 20, 260, 50)],
  ["last", "list", "text", { ...box(20, 160, 260, 20), grow: "height", ...words("Low tide") }],
  ["under", "list", "rectangle", box(20, 200, 260, 30)],
);

const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>, isOnTop?: boolean) => void>();
let files = 0;
/** The editor on a file that keeps what is done, one step back at a time. */
function Editor({ start, fileKey }: { readonly start: DesignElements; readonly fileKey: string }) {
  const [steps, setSteps] = useState([start]);
  const elements = steps.at(-1)!;
  return (
    <div style={{ display: "flex", width: 1150, height: 700 }}>
      <DesignEditor
        environmentId={EnvironmentId.make(fileKey)}
        fileKey={fileKey}
        design={{
          file: { format: 1, revision: steps.length, elements, batches: [] },
          elements,
          failure: null,
          error: null,
          refresh: () => {},
          change: (operations, isOnTop) => {
            sent(operations, isOnTop);
            setSteps((all) => [...all, withDesignOperations(all.at(-1)!, operations)]);
          },
          canUndo: steps.length > 1,
          canRedo: false,
          turn: () => {
            setSteps((all) => (all.length > 1 ? all.slice(0, -1) : all));
            return null;
          },
        }}
        readOnly={false}
        maximized
        onToggleMaximized={() => {}}
      />
    </div>
  );
}
const open = async (start: DesignElements) => {
  sent.mockClear();
  await page.viewport(1280, 800);
  const screen = await render(<Editor start={start} fileKey={`layout-${++files}`} />);
  await expect.poll(() => document.querySelector("[data-design-element='list']")).not.toBeNull();
  await page.elementLocator(document.querySelector("[data-design-label='list']")!).click();
  return screen;
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
/** Where elements are drawn in the list, in units of the page. */
const places = (...ids: ReadonlyArray<string>) => {
  const seen = (id: string) =>
    document.querySelector(`[data-design-element="${id}"]`)!.getBoundingClientRect();
  const list = seen("list");
  const zoom = list.width / 300;
  return ids.map((id) => {
    const { x, y, width, height } = seen(id);
    return [x - list.x, y - list.y, width, height].map((value) => Math.round(value / zoom));
  });
};
const ALL = ["first", "second", "last", "under"] as const;

describe("the layout of a frame", () => {
  it("makes a tidy list of rows put by hand, in one change that one undo takes back", async () => {
    await using _ = await open(BY_HAND);
    const before = places(...ALL);
    await button("Automatic").click();
    await expect.poll(() => new Set(places(...ALL).map(([x]) => x)).size).toBe(1);
    expect(sent).toHaveBeenCalledTimes(1);
    // Not on top of what someone else did meanwhile.
    expect(sent.mock.lastCall?.[1]).toBe(false);
    const after = places(...ALL);
    const gaps = after.slice(1).map(([, y], index) => y! - after[index]![1]! - after[index]![3]!);
    expect(new Set(gaps).size).toBe(1);
    await userEvent.keyboard("{Control>}z{/Control}");
    await expect.poll(() => places(...ALL)).toEqual(before);
  });

  it("moves nothing on the screen when it is free again", async () => {
    await using _ = await open(BY_HAND);
    await button("Automatic").click();
    await expect.element(page.getByRole("group", { name: "Direction" })).toBeVisible();
    const before = places(...ALL);
    await button("Free").click();
    await expect.element(page.getByRole("group", { name: "Direction" })).not.toBeInTheDocument();
    expect(places(...ALL)).toEqual(before);
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("sets the direction, the space, the margins and the place", async () => {
    await using _ = await open(BY_HAND);
    await button("Automatic").click();
    const set = () => sent.mock.lastCall?.[0];
    await button("Side by side").click();
    expect(set()).toMatchObject([{ props: { layout: { mode: "row", wrap: null } } }]);
    await button("On several lines").click();
    expect(set()).toMatchObject([{ props: { layout: { mode: "row", wrap: true } } }]);
    const type = async (name: string, value: string) => {
      await page.getByRole("textbox", { name, exact: true }).fill(value);
      await userEvent.keyboard("{Enter}");
    };
    await type("Space between the lines", "7");
    expect(set()).toMatchObject([{ props: { layout: { crossGap: 7 } } }]);
    await type("Space between the elements", "5");
    expect(set()).toMatchObject([{ props: { layout: { gap: 5 } } }]);
    await type("Margins on the left and right", "9");
    expect(set()).toMatchObject([{ props: { layout: { padding: { left: 9, right: 9 } } } }]);
    await button("Bottom right").click();
    expect(set()).toMatchObject([{ props: { layout: { align: "end", justify: "end" } } }]);
    await button("What the space follows").click();
    await page.getByRole("menuitemradio", { name: "Spread over the frame" }).click();
    expect(set()).toMatchObject([{ props: { layout: { justify: "space-between" } } }]);
  });

  it("lets an element fill its frame, and says it is not placed by hand", async () => {
    await using _ = await open(BY_HAND);
    await button("Automatic").click();
    await page
      .elementLocator(document.querySelector("[data-design-element='under']")!)
      .click({ force: true });
    await expect.element(page.getByRole("textbox", { name: "Width", exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("textbox", { name: /^X|horizontal/i }).first())
      .toBeDisabled();
    await button("What the height follows").click();
    await page.getByRole("menuitemradio", { name: "Fill" }).click();
    // Down to the margin at the bottom.
    await expect.poll(() => places("under")[0]![3]).toBeGreaterThan(60);
    await expect.element(button("What the height follows, Fill")).toBeVisible();
  });

  it("pushes what follows when a text gets longer", async () => {
    await using _ = await open(BY_HAND);
    await button("Automatic").click();
    await expect.element(page.getByRole("group", { name: "Direction" })).toBeVisible();
    const [text, under] = places("last", "under");
    await page
      .elementLocator(document.querySelector("[data-design-element='last']")!)
      .dblClick({ force: true });
    await userEvent.keyboard("{End} and the long way back over the wet sand before the night");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector("[data-design-element='last']")).not.toBeNull();
    const [longer, pushed] = places("last", "under");
    expect(pushed![1]! - under![1]!).toBe(longer![3]! - text![3]!);
  });

  it("shows the margins and the room between, and says what a side follows", async () => {
    await using _ = await open(BY_HAND);
    expect(document.querySelector("[data-design-spaces]")).toBeNull();
    await button("Automatic").click();
    await expect
      .poll(() => document.querySelectorAll("[data-design-space-between]").length)
      .toBe(3);
    const [first, second] = places("first", "second");
    const labels = [...document.querySelectorAll("[data-design-space]")].map((each) =>
      Number(each.textContent),
    );
    expect(labels).toContain(first![0]);
    expect(labels).toContain(second![1]! - first![1]! - first![3]!);
    await button("What the height follows").click();
    await page.getByRole("menuitemradio", { name: "Fit to content" }).click();
    await expect.element(button("Settings, 300 × Fit")).toBeInTheDocument();
  });
});

describe("a hand in a frame that lays out what it holds", () => {
  /** A drag by a mouse from the middle of an element, in units of the page. */
  const drag = (id: string, x: number, y: number) => {
    const surface = page.getByRole("application").element();
    surface.setPointerCapture = () => {};
    const seen = document.querySelector(`[data-design-element="${id}"]`)!.getBoundingClientRect();
    const list = document.querySelector("[data-design-element='list']")!.getBoundingClientRect();
    const zoom = list.width / 300;
    const point = (kind: string, share: number) =>
      surface.dispatchEvent(
        new PointerEvent(kind, {
          bubbles: true,
          pointerId: 1,
          pointerType: "mouse",
          buttons: kind === "pointerup" ? 0 : 1,
          clientX: seen.x + seen.width / 2 + x * zoom * share,
          clientY: seen.y + seen.height / 2 + y * zoom * share,
        }),
      );
    point("pointerdown", 0);
    point("pointermove", 0.5);
    point("pointermove", 1);
    return () => point("pointerup", 1);
  };
  const line = () => document.querySelector("[data-design-landing]");
  const automatic = async (chosen: string) => {
    const screen = await open(BY_HAND);
    await button("Automatic").click();
    await expect.element(page.getByRole("group", { name: "Direction" })).toBeVisible();
    await page
      .elementLocator(document.querySelector(`[data-design-element="${chosen}"]`)!)
      .click({ force: true });
    await expect.poll(() => document.querySelector("[data-design-spaces]")).toBeNull();
    sent.mockClear();
    return screen;
  };

  it("sees where it lands while the others make room, and drops it in one change", async () => {
    await using _ = await automatic("first");
    const [first, second] = places("first", "second");
    const end = drag("first", 40, 75);
    await expect.poll(line).not.toBeNull();
    // The next one took its place, and its own is after it, empty, with the line in it.
    const [room, moved] = places("first", "second");
    expect(moved![1]).toBe(first![1]);
    expect(room![1]).toBeGreaterThan(moved![1]!);
    const [inFrame, inHand] = document.querySelectorAll("[data-design-element='first']");
    expect(getComputedStyle(inFrame!).opacity).toBe("0");
    const { y, height } = inFrame!.getBoundingClientRect();
    expect(line()!.getBoundingClientRect().y).toBeCloseTo(y + height / 2 - 1, 0);
    expect(inHand!.getBoundingClientRect().x).toBeGreaterThan(inFrame!.getBoundingClientRect().x);
    expect(sent).not.toHaveBeenCalled();
    end();
    await expect.poll(line).toBeNull();
    expect(sent).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll("[data-design-element='first']")).toHaveLength(1);
    expect(places("first", "second")).toEqual([room, moved]);
    expect(second![1]).toBeGreaterThan(moved![1]!);
  });

  it("puts all back with Escape", async () => {
    await using _ = await automatic("first");
    const before = places(...ALL);
    const end = drag("first", 0, 75);
    await expect.poll(line).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(line).toBeNull();
    end();
    expect(places(...ALL)).toEqual(before);
    expect(sent).not.toHaveBeenCalled();
  });

  it("takes one out, and puts it back in", async () => {
    await using _ = await automatic("second");
    const [second] = places("second");
    drag("second", 330, 0)();
    await expect.poll(() => sent.mock.calls.length).toBe(1);
    expect(line()).toBeNull();
    const [out] = places("second");
    expect(out!.slice(2)).toEqual(second!.slice(2));
    // Over the middle of the one that came up in its place.
    drag("second", -330, -40)();
    await expect.poll(() => sent.mock.calls.length).toBe(2);
    await expect.poll(() => places("second")).toEqual([second]);
  });
});

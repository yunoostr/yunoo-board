import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  EnvironmentId,
} from "@yunoo/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import { type DesignBot, DesignBotsContext } from "../cursor/DesignBots";
import { DesignEditor, type DesignEditorProps } from "../DesignEditor";

const element = (
  id: string,
  type: string,
  parentId: string | null,
  order: string,
  props: DesignElement["props"] = {},
): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order,
  type,
  version: 1,
  props: { name: id, ...props },
});
const box = (x: number, y: number, width: number, height: number, rotation = 0) => ({
  x,
  y,
  width,
  height,
  rotation,
  fills: { base: { order: "a0", kind: "solid", color: "#3366cc" } },
});
const fileOf = (...all: ReadonlyArray<DesignElement>): DesignElements =>
  new Map(all.map((each) => [each.id, each]));
const PAGE = element("board", "page", null, "a0");
const FILE = fileOf(
  PAGE,
  element("Home", "frame", "board", "a0", box(0, 0, 400, 400)),
  element("Map", "frame", "board", "a1", box(500, 60, 300, 300, 30)),
  element("Card", "frame", "Home", "a0", box(20, 20, 200, 200)),
  element("Photo", "rectangle", "Card", "a0", box(10, 10, 80, 60, 15)),
  element("Tide", "rectangle", "Home", "a1", box(250, 250, 100, 100)),
);

const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>, isOnTop?: boolean) => void>();
type Change = (elements: DesignElements) => DesignElements;
let files = 0;
/** An editor whose changes are saved at once. */
const open = async (
  file = FILE,
  {
    width = 1150,
    bots = [],
    ...props
  }: Partial<DesignEditorProps> & {
    readonly width?: number;
    readonly bots?: ReadonlyArray<DesignBot>;
  } = {},
) => {
  sent.mockClear();
  await page.viewport(1280, 720);
  const [fileKey, environmentId] = [`layers-${++files}`, EnvironmentId.make(`layers-${files}`)];
  let put: (change: Change) => void = () => {};
  function Saved() {
    const [elements, setElements] = useState(file);
    put = setElements;
    const design: DesignEditorProps["design"] = {
      file: { format: 1, revision: 1, elements, batches: [] },
      elements,
      failure: null,
      error: null,
      refresh: () => {},
      canUndo: false,
      canRedo: false,
      turn: () => null,
      change: (operations, isOnTop) => {
        sent(operations, isOnTop);
        setElements((known) => withDesignOperations(known, operations));
      },
    };
    return (
      <div style={{ display: "flex", width, height: 600 }}>
        <DesignEditor
          environmentId={environmentId}
          fileKey={fileKey}
          design={design}
          readOnly={false}
          maximized
          onToggleMaximized={undefined}
          {...props}
        />
      </div>
    );
  }
  const atWork = { bots, elements: file, removed: new Map(), shownPageId: "board", camera: null };
  const screen = await render(
    <DesignBotsContext value={atWork}>
      <Saved />
    </DesignBotsContext>,
  );
  return { ...screen, someoneElse: (change: Change) => put(change) };
};

const tree = () => page.getByRole("tree", { name: "Layers" });
const row = (id: string) => document.querySelector<HTMLElement>(`[data-design-layer="${id}"]`);
/** The same as a locator: its name alone can be on the screen elsewhere. */
const item = (label: string) => tree().getByRole("treeitem", { name: label });
const rows = () =>
  [...document.querySelectorAll<HTMLElement>("[data-design-layer]")]
    .toSorted((one, other) => one.offsetTop - other.offsetTop)
    .map((each) => each.dataset.designLayer);
const chosen = () =>
  document.querySelector<HTMLElement>("[aria-selected=true]")?.dataset.designLayer;
const drawn = (id: string) =>
  document.querySelector(`[data-design-element="${id}"]`)!.getBoundingClientRect();
const centerOf = (rect: DOMRect) => [rect.x + rect.width / 2, rect.y + rect.height / 2];
const mouse = async (
  type: "mousePressed" | "mouseMoved" | "mouseReleased",
  x: number,
  y: number,
) => {
  const tester = window.frameElement!.getBoundingClientRect();
  await cdp().send("Input.dispatchMouseEvent", {
    type,
    x: tester.x + x,
    y: tester.y + y,
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: 1,
  });
};
/** Takes a row by its name to a height of another one, from 0 to 1, without letting go. */
const dragTo = async (id: string, over: string, part: number, aside = 0) => {
  const from = row(id)!.getBoundingClientRect();
  const to = row(over)!.getBoundingClientRect();
  const x = from.x + 90;
  const [start, end] = [from.y + from.height / 2, to.y + to.height * part];
  await mouse("mousePressed", x, start);
  for (const share of [0.3, 0.7, 1]) {
    await mouse("mouseMoved", x + aside * share, start + (end - start) * share);
  }
  return () => mouse("mouseReleased", x + aside, end);
};
const opened = async (...ids: ReadonlyArray<string>) => {
  await expect.poll(rows).toEqual(["Map", "Home"]);
  for (const id of ids) {
    await expect.poll(() => row(id)).not.toBeNull();
    row(id)!.querySelector("button")!.click();
  }
  await expect.poll(() => ids.every((id) => row(id)?.ariaExpanded === "true")).toBe(true);
};

describe("the selection", () => {
  it("goes from the canvas to the tree, which opens down to it", async () => {
    await using _ = await open();
    await opened();
    await page
      .elementLocator(document.querySelector("[data-design-element='Photo']")!)
      .click({ force: true });
    await expect.poll(rows).toEqual(["Map", "Home", "Tide", "Card", "Photo"]);
    expect(chosen()).toBe("Photo");
  });

  it("goes from the tree to the canvas", async () => {
    await using _ = await open();
    await opened("Home");
    await item("Tide, Rectangle").click();
    await expect.poll(() => document.querySelector("[data-design-selection]")).not.toBeNull();
    const outline = document.querySelector("[data-design-selection]")!.getBoundingClientRect();
    expect(centerOf(outline)[0]).toBeCloseTo(centerOf(drawn("Tide"))[0]!, 0);
  });
});

describe("a dragged layer", () => {
  it("keeps its place on the screen in a turned frame, by one change refused on a conflict", async () => {
    await using _ = await open();
    await opened("Home", "Card");
    const before = drawn("Photo");
    const drop = await dragTo("Photo", "Map", 0.5);
    await expect.poll(() => getComputedStyle(row("Map")!).boxShadow).toContain("inset");
    expect(sent).not.toHaveBeenCalled();
    await drop();
    await expect.poll(rows).toEqual(["Map", "Photo", "Home", "Tide", "Card"]);
    expect(row("Photo")!.ariaLevel).toBe("2");
    const now = drawn("Photo");
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(now[side] - before[side])).toBeLessThan(0.5);
    }
    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0]![1]).toBe(false);
    expect(chosen()).toBe("Photo");
  });

  it("changes the order of the drawing", async () => {
    await using _ = await open();
    await opened("Home");
    await (
      await dragTo("Card", "Tide", 0.1)
    )();
    await expect.poll(rows).toEqual(["Map", "Home", "Card", "Tide"]);
    const onCanvas = [...document.querySelectorAll("[data-design-element='Home'] > div")].map(
      (each) => each.getAttribute("data-design-element"),
    );
    expect(onCanvas.indexOf("Card")).toBeGreaterThan(onCanvas.indexOf("Tide"));
  });

  it("goes nowhere with Escape, away from the list, or once locked", async () => {
    await using _ = await open();
    await opened("Home");
    const letGo = await dragTo("Card", "Map", 0.5);
    await userEvent.keyboard("{Escape}");
    await letGo();
    await (
      await dragTo("Card", "Map", 0.5, 500)
    )();
    expect(sent).not.toHaveBeenCalled();
    await item("Home, Frame").hover();
    await page.getByRole("button", { name: "Lock Home" }).click();
    expect(sent.mock.calls).toEqual([
      [[{ type: "update", id: "Home", expectedVersion: 1, props: { locked: true } }], true],
    ]);
    await (
      await dragTo("Card", "Map", 0.5)
    )();
    expect(sent).toHaveBeenCalledOnce();
  });
});

describe("the keyboard", () => {
  const active = () =>
    document.getElementById(
      document.querySelector("[role=tree]")!.getAttribute("aria-activedescendant")!,
    )?.dataset.designLayer;
  const press = async (keys: string) => userEvent.keyboard(keys);

  it("goes through the tree, opens, closes, selects and arranges", async () => {
    await using _ = await open();
    await opened();
    tree().element().focus();
    expect(active()).toBe("Map");
    await press("{ArrowDown}{ArrowRight}{ArrowRight}");
    await expect.poll(active).toBe("Tide");
    await press("{ArrowDown}{Enter}");
    await expect.poll(chosen).toBe("Card");
    await press("{Alt>}{ArrowUp}{/Alt}");
    await expect.poll(rows).toEqual(["Map", "Home", "Card", "Tide"]);
    await expect.poll(active).toBe("Card");
    await expect
      .poll(() => document.querySelector("[role=status].sr-only")?.textContent)
      .toBe("Card: 1 of 2 in Home.");
    await press("{Alt>}{ArrowLeft}{/Alt}");
    await expect.poll(rows).toEqual(["Map", "Card", "Home", "Tide"]);
    await press("{Alt>}{ArrowRight}{/Alt}");
    // Into the turned frame above it, which opens.
    await expect.poll(() => row("Card")!.ariaLevel).toBe("2");
    await press("{ArrowLeft}{ArrowLeft}");
    await expect.poll(rows).toEqual(["Map", "Home", "Tide"]);
  });

  it("reaches the padlock and the eye of the current row", async () => {
    await using _ = await open();
    await opened();
    tree().element().focus();
    await press("{Tab}{Enter}");
    await expect.poll(() => row("Map")!.ariaLabel).toBe("Map, Frame, locked");
    await press("{Tab}{Enter}");
    await expect.poll(() => row("Map")!.ariaLabel).toBe("Map, Frame, locked, hidden");
    await expect.poll(() => document.querySelector("[data-design-element='Map']")).toBeNull();
  });
});

describe("a name", () => {
  const field = () => page.getByRole("textbox", { name: "Name of the layer" });
  const name = async (typed: string) => {
    await item("Map, Frame").dblClick();
    await field().fill(typed);
  };
  const renamed = (props: DesignElement["props"]) => [
    [{ type: "update", id: "Map", expectedVersion: 1, props }],
    true,
  ];

  it.each(["Enter", "a click elsewhere", "the panel closing"])("is saved once: %s", async (way) => {
    await using screen = await open();
    await opened();
    await name("Harbour");
    if (way === "Enter") {
      await userEvent.keyboard("{Enter}");
      await expect.element(tree()).toHaveFocus();
    }
    if (way === "a click elsewhere") await item("Home, Frame").click();
    await screen.unmount();
    expect(sent.mock.calls).toEqual([renamed({ name: "Harbour" })]);
  });

  it("is given up with Escape, and goes away once emptied", async () => {
    await using _ = await open();
    await opened();
    await name("Harbour");
    await userEvent.keyboard("{Escape}");
    await expect.element(field()).not.toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
    await name("");
    await userEvent.keyboard("{Enter}");
    expect(sent.mock.calls).toEqual([renamed({ name: null })]);
    await expect.poll(() => row("Map")!.textContent).toContain("Frame");
  });

  it("does not undo what someone else called it meanwhile", async () => {
    await using screen = await open();
    await opened();
    await item("Map, Frame").dblClick();
    const theirs: DesignOperation = {
      type: "update",
      id: DesignElementId.make("Map"),
      expectedVersion: 1,
      props: { name: "Coast" },
    };
    screen.someoneElse((known) => withDesignOperations(known, [theirs]));
    await item("Home, Frame").click();
    await expect.poll(() => row("Map")!.textContent).toContain("Coast");
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("the search", () => {
  it("keeps the holders of what it finds, marks the word, and ends on what was selected", async () => {
    await using _ = await open();
    await opened();
    await page.getByRole("button", { name: "Search the layers" }).click();
    await page.getByRole("searchbox", { name: "Search the layers" }).fill("photo");
    await expect.poll(rows).toEqual(["Home", "Card", "Photo"]);
    expect(
      [...document.querySelectorAll("[role=tree] mark")].map((each) => each.textContent),
    ).toEqual(["Photo"]);
    await userEvent.keyboard("{Enter}{Enter}");
    await expect.poll(chosen).toBe("Photo");
    await userEvent.keyboard("{Escape}");
    await expect.poll(rows).toEqual(["Map", "Home", "Tide", "Card", "Photo"]);
    expect(chosen()).toBe("Photo");
  });
});

it("looks and selects without changing anything on a device that may only look", async () => {
  await using _ = await open(FILE, { readOnly: true });
  await opened("Home");
  await item("Card, Frame").dblClick();
  await expect.poll(chosen).toBe("Card");
  await userEvent.keyboard("{F2}{Alt>}{ArrowUp}{/Alt}");
  await (
    await dragTo("Card", "Map", 0.5)
  )();
  await item("Card, Frame").hover();
  expect(page.getByRole("button", { name: /^(Lock|Hide) / }).elements()).toEqual([]);
  expect(document.querySelector("[role=tree] input")).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});

it("opens in the bubble of a narrow panel, and stays open to Escape in the search", async () => {
  await using _ = await open(FILE, { width: 390 });
  await page.getByRole("button", { name: "board" }).click();
  const list = page.getByRole("dialog").getByRole("tree");
  await expect.element(list).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Search the layers" }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(list).toHaveFocus();
});

it("draws only the rows that are seen among 500, and brings the selected one into view", async () => {
  const many = Array.from({ length: 500 }, (_, index) =>
    element(`n${index}`, "rectangle", "board", `c${String(index).padStart(3, "0")}`, {
      ...box((index % 25) * 20, Math.floor(index / 25) * 20, 15, 15),
    }),
  );
  await using _ = await open(fileOf(PAGE, ...many));
  await expect.poll(() => row("n499")).not.toBeNull();
  expect(rows().length).toBeLessThan(50);
  expect(document.querySelector("[data-design-layer]")!.ariaSetSize).toBe("500");
  tree().element().focus();
  await userEvent.keyboard("{End}");
  const last = () => document.querySelector("[aria-posinset='500']")?.getBoundingClientRect();
  const list = tree().element().getBoundingClientRect();
  await expect.poll(() => last() !== undefined && last()!.bottom <= list.bottom + 1).toBe(true);
  expect(rows().length).toBeLessThan(50);
});

it("shows a bot's hand on its row, or on the closed one that holds it", async () => {
  const bot: DesignBot = {
    threadId: "thread",
    name: "Colette",
    color: "#e05a9c",
    hand: "point",
    count: 1,
    elementId: "Photo",
    pageId: "board",
  };
  await using _ = await open(FILE, { bots: [bot] });
  const marked = () =>
    rows().filter((id) => row(id!)!.querySelector("[aria-label='Colette is at work here']"));
  await opened();
  expect(marked()).toEqual(["Home"]);
  await opened("Home", "Card");
  expect(marked()).toEqual(["Photo"]);
});

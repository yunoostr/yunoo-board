import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  EnvironmentId,
} from "@yunoo/contracts";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, commands, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { DesignEditor, type DesignEditorProps } from "./DesignEditor";

const element = (
  name: string,
  type: string,
  parent: string | null,
  props: DesignElement["props"] = {},
): DesignElement => ({
  id: DesignElementId.make(name),
  parentId: parent === null ? null : DesignElementId.make(parent),
  order: name === "right" || name === "second" ? "a1" : "a0",
  type,
  version: 1,
  props: { name, ...props },
});
const box = { y: 0, width: 200, height: 200 };
const elements = new Map(
  [
    element("first", "page", null),
    element("second", "page", null),
    element("left", "frame", "first", { ...box, x: 0 }),
    element("right", "frame", "first", { ...box, x: 300 }),
    element("note", "text", "first", {
      ...box,
      x: 0,
      y: 230,
      runs: { base: { order: "a0", text: "Low tide" } },
    }),
  ].map((each) => [each.id as string, each]),
);

const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
/** Whether each batch goes on top of what someone else did meanwhile. */
const onTop = vi.fn<(isOnTop: boolean | undefined) => void>();
const turned = vi.fn<(way: "undo" | "redo") => string | null>(() => null);
const designOf = (shown: typeof elements, revision = 1): DesignEditorProps["design"] => ({
  file: { format: 1, revision, elements: shown, batches: [] },
  elements: shown,
  failure: null,
  error: null,
  refresh: () => {},
  change: (operations, isOnTop) => {
    sent(operations);
    onTop(isOnTop);
  },
  canUndo: true,
  canRedo: false,
  turn: turned,
});

const LARGE = 1150;
const NARROW = 520;
let files = 0;
/** A file of its own each time, so no page or position is left from the test before. */
const open = async (width: number, shown = elements, readOnly = false) => {
  sent.mockClear();
  onTop.mockClear();
  turned.mockClear();
  await page.viewport(1280, 720);
  const fileKey = `file-${++files}`;
  const environmentId = EnvironmentId.make(`here-${files}`);
  const editor = (at: number, design = designOf(shown)) => (
    <div style={{ display: "flex", width: at, height: 600 }}>
      <DesignEditor
        environmentId={environmentId}
        fileKey={fileKey}
        design={design}
        readOnly={readOnly}
        maximized={at === LARGE}
        onToggleMaximized={() => {}}
      />
    </div>
  );
  const screen = await render(editor(width));
  return {
    ...screen,
    resize: (to: number) => screen.rerender(editor(to)),
    /** What someone else did to the file. */
    change: (next: typeof elements) => screen.rerender(editor(width, designOf(next, 2))),
  };
};

const drawn = (name: string) =>
  page.elementLocator(document.querySelector(`[data-design-element="${name}"]`)!);
const update = (id: string, props: DesignElement["props"]) => [
  { type: "update", id, expectedVersion: 1, props },
];

/** Selects the left frame and types in one of its fields, without Enter or Tab. */
const type = async (field: string, text: string, width: number) => {
  await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(3);
  await drawn("left").click({ force: true });
  if (width === NARROW) await page.getByRole("button", { name: /^Settings, / }).click();
  await page.getByRole("textbox", { name: field, exact: true }).fill(text);
};

describe("what is typed for a frame and not confirmed", () => {
  const places = [
    ["the column", LARGE],
    ["the bubble", NARROW],
  ] as const;
  const fields = [
    ["Name", "Home", { name: "Home" }],
    ["Width", "320", { width: 320 }],
    ["Height", "480", { height: 480 }],
  ] as const;
  const cases = places.flatMap(([place, width]) =>
    fields.map(([field, text, props]) => ({ place, width, field, text, props })),
  );

  it.each(cases)(
    "is saved once by a click on the background: $field in $place",
    async ({ width, field, text, props }) => {
      await using _ = await open(width);
      await type(field, text, width);
      await page.getByRole("application").click({ position: { x: 6, y: 6 } });
      await expect.poll(() => document.querySelector("[data-design-selection]")).toBeNull();
      expect(sent.mock.calls).toEqual([[update("left", props)]]);
    },
  );

  it.each(cases)(
    "is saved on its own frame by a click on another: $field in $place",
    async ({ width, field, text, props }) => {
      await using _ = await open(width);
      await type(field, text, width);
      // By its right edge: the bubble may be over the rest of it.
      await drawn("right").click({ force: true, position: { x: 165, y: 20 } });
      await expect
        .poll(() => document.querySelector("[data-design-label='right']")!.ariaPressed)
        .toBe("true");
      expect(sent.mock.calls).toEqual([[update("left", props)]]);
    },
  );

  it.each(places)("is saved once when the panel closes: %s", async (_place, width) => {
    await using screen = await open(width);
    await type("Name", "Home", width);
    await screen.unmount();
    expect(sent.mock.calls).toEqual([[update("left", { name: "Home" })]]);
  });

  it.each(places)("is saved once when the panel changes size: %s", async (_place, width) => {
    await using screen = await open(width);
    await type("Name", "Home", width);
    await screen.resize(width === LARGE ? NARROW : LARGE);
    await page.getByRole("application").click({ position: { x: 6, y: 6 } });
    await expect.poll(() => sent.mock.calls).toEqual([[update("left", { name: "Home" })]]);
  });

  it("is saved once by a click on another page", async () => {
    await using _ = await open(LARGE);
    await type("Name", "Home", LARGE);
    await page.getByRole("button", { name: "second", exact: true }).click();
    await expect.poll(() => document.querySelector("[data-design-element]")).toBeNull();
    expect(sent.mock.calls).toEqual([[update("left", { name: "Home" })]]);
  });

  it("is saved before a new frame, by the choice of a format", async () => {
    await using _ = await open(LARGE);
    await type("Name", "Home", LARGE);
    await page.getByRole("button", { name: "Frame formats" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Phone/ })
      .click();
    await expect.poll(() => sent.mock.calls.length).toBe(2);
    expect(sent.mock.calls[0]).toEqual([update("left", { name: "Home" })]);
  });

  it("is saved once when Escape closes the bubble", async () => {
    await using _ = await open(NARROW);
    await type("Name", "Home", NARROW);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => sent.mock.calls).toEqual([[update("left", { name: "Home" })]]);
  });

  it("sends nothing for a text put back as it was", async () => {
    await using screen = await open(LARGE);
    await type("Name", "Home", LARGE);
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("left");
    await screen.unmount();
    expect(sent).not.toHaveBeenCalled();
  });
});

/** A press by hand on the middle of an element, by whatever is on top there. */
const presses = {
  mouse: (target: Element) => userEvent.click(target),
  touch: async (target: Element) => {
    const box = target.getBoundingClientRect();
    const tester = window.frameElement!.getBoundingClientRect();
    const x = tester.x + box.x + box.width / 2;
    const y = tester.y + box.y + box.height / 2;
    await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  },
};

describe("the bubble of a frame, over another element", () => {
  it.each(["mouse", "touch"] as const)("keeps its presses to itself: %s", async (by) => {
    const press = presses[by];
    const below = { x: -300, y: 230, width: 1100, height: 900 };
    const shown = new Map(elements).set("below", element("below", "rectangle", "first", below));
    // Without another screen, the bubble has nothing of links and is short enough to be over it.
    shown.delete("right");
    await using _ = await open(NARROW, shown);
    await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(3);
    await drawn("left").click({ force: true });
    await page.getByRole("button", { name: /^Settings, / }).click();
    const field = (name: string) => page.getByRole("textbox", { name, exact: true });
    const types: Array<string> = [];
    document.addEventListener("pointerdown", (event) => types.push(event.pointerType), {
      capture: true,
      once: true,
    });

    for (const name of ["Name", "Width", "Height", "Name"]) {
      const target = field(name).element();
      const box = target.getBoundingClientRect();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      expect(document.elementFromPoint(x, y)).toBe(target);
      const behind = drawn("below").element().getBoundingClientRect();
      expect(x > behind.left && x < behind.right && y > behind.top && y < behind.bottom).toBe(true);
      await press(target);
      await expect.poll(() => document.activeElement).toBe(target);
    }
    expect(types).toEqual([by]);
    expect(sent).not.toHaveBeenCalled();

    if (by === "mouse") await field("Name").dblClick();
    await press(field("Width").element());
    await userEvent.keyboard("{Control>}a{/Control}320");
    await press(field("Height").element());
    await expect.poll(() => document.activeElement).toBe(field("Height").element());
    expect(sent.mock.calls).toEqual([[update("left", { width: 320 })]]);
    expect(document.querySelector("[data-design-label='left']")!.ariaPressed).toBe("true");
  });
});

describe("the name of a page being typed", () => {
  const rename = async () => {
    await page.getByRole("button", { name: "second", exact: true }).dblClick();
    await page.getByRole("textbox", { name: "Name of the page" }).fill("Posters");
  };

  it.each(["canvas", "close", "Enter"])("is saved once: %s", async (way) => {
    await using screen = await open(LARGE);
    await rename();
    if (way === "canvas") await page.getByRole("application").click({ position: { x: 6, y: 6 } });
    if (way === "Enter") await userEvent.keyboard("{Enter}");
    await screen.unmount();
    expect(sent.mock.calls).toEqual([[update("second", { name: "Posters" })]]);
  });

  it("is given up with Escape", async () => {
    await using screen = await open(LARGE);
    await rename();
    await userEvent.keyboard("{Escape}");
    await screen.unmount();
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("a text being typed on the canvas", () => {
  const write = async (text = "High tide") => {
    await expect.poll(() => document.querySelector("[data-design-element='note']")).not.toBeNull();
    await drawn("note").dblClick({ force: true });
    const field = page.getByRole("textbox", { name: "Text", exact: true });
    await field.fill(text);
    return field;
  };
  const ways: Record<string, (screen: Awaited<ReturnType<typeof open>>) => Promise<void>> = {
    "a click on the background": () =>
      page.getByRole("application").click({ position: { x: 6, y: 6 } }),
    "a click on a frame": () => drawn("left").click({ force: true }),
    "a click on another page": () =>
      page.getByRole("button", { name: "second", exact: true }).click(),
    Escape: () => userEvent.keyboard("{Escape}"),
    "the panel closing": async () => {},
  };

  it.each(Object.keys(ways))("is saved once: %s", async (way) => {
    await using screen = await open(LARGE);
    await write();
    await ways[way]!(screen);
    await screen.unmount();
    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0]![0]).toMatchObject([
      { type: "update", id: "note", props: { runs: { base: { text: "High tide" } } } },
    ]);
  });

  it("goes on when a press inside it moves the caret", async () => {
    await using _ = await open(LARGE);
    const field = await write();
    await field.click({ position: { x: 4, y: 8 } });
    await expect.element(field).toHaveFocus();
    expect(sent).not.toHaveBeenCalled();
  });

  /** The file once someone else wrote `text` in the note, or deleted it. */
  const noteAs = (text: string | null) => {
    const { note, ...others } = Object.fromEntries(elements);
    const runs = { base: { order: "a0", text } };
    const written = { ...note!, version: 2, props: { ...note!.props, runs } };
    return new Map(Object.entries(text === null ? others : { ...others, note: written }));
  };

  it.each([
    ["left as it was", "Low tide", null],
    ["changed elsewhere", "At Low tide", "At Low tide on Monday"],
    ["changed at the same place", "High tide", "High tide"],
  ])("keeps what someone else wrote in it meanwhile: %s", async (_, typed, saved) => {
    await using screen = await open(LARGE);
    await write(typed);
    const theirs = typed === "High tide" ? "No tide" : "Low tide on Monday";
    await screen.change(noteAs(theirs));
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector("textarea")).toBeNull();
    expect(sent.mock.calls.map(([operations]) => operations)).toMatchObject(
      saved === null
        ? []
        : [[{ type: "update", expectedVersion: 2, props: { runs: { base: { text: saved } } } }]],
    );
  });

  it("is deleted once emptied, as it was when it was opened", async () => {
    await using screen = await open(LARGE);
    await write("");
    await screen.change(noteAs("Low tide on Monday"));
    await userEvent.keyboard("{Escape}");
    await expect
      .poll(() => sent.mock.calls)
      .toEqual([[[{ type: "delete", id: "note", expectedVersion: 2, seenRevision: 1 }]]]);
  });

  it("gives the handles back when someone else deletes it", async () => {
    await using screen = await open(LARGE);
    await expect.poll(() => document.querySelector("[data-design-element='note']")).not.toBeNull();
    await drawn("note").dblClick({ force: true });
    await expect.poll(() => document.querySelector("textarea")).not.toBeNull();
    await screen.change(noteAs(null));
    await expect.poll(() => document.querySelector("textarea")).toBeNull();
    await drawn("left").click({ force: true });
    await expect.poll(() => document.querySelector("[data-design-grip]")).not.toBeNull();
  });
});

describe("the keys of the drawing", () => {
  it("undoes and does again on the canvas, and leaves a text field its own undo", async () => {
    await using _ = await open(LARGE);
    await expect.poll(() => document.querySelector("[data-design-element]")).not.toBeNull();
    await drawn("left").click({ force: true });
    await userEvent.keyboard("{Control>}z{/Control}{Control>}{Shift>}z{/Shift}{/Control}");
    await userEvent.keyboard("{Control>}y{/Control}");
    expect(turned.mock.calls).toEqual([["undo"], ["redo"], ["redo"]]);
    await page.getByRole("textbox", { name: "Name", exact: true }).click();
    await userEvent.keyboard("{Control>}z{/Control}{Delete}");
    expect(turned).toHaveBeenCalledTimes(3);
    expect(sent).not.toHaveBeenCalled();
  });

  it("deletes the selected element", async () => {
    await using _ = await open(LARGE);
    await expect.poll(() => document.querySelector("[data-design-element]")).not.toBeNull();
    await userEvent.keyboard("{Delete}");
    expect(sent).not.toHaveBeenCalled();
    await drawn("left").click({ force: true });
    await userEvent.keyboard("{Delete}");
    expect(sent.mock.calls).toEqual([
      [[{ type: "delete", id: "left", expectedVersion: 1, seenRevision: 1 }]],
    ]);
  });
});

describe("the look of the selected element", () => {
  const solid = (order: string, color: string) => ({ order, kind: "solid", color });
  const stops = { a: { at: 0, color: "#ff0000" }, b: { at: 1, color: "#0000ff" } };
  const fills = {
    back: solid("a0", "#00ff00"),
    front: {
      order: "a1",
      kind: "linear",
      from: { x: 0, y: 0.5 },
      to: { x: 1, y: 0.5 },
      stops,
    },
  };
  const painted = (props: DesignElement["props"]) =>
    new Map([...elements, ["left", element("left", "frame", "first", { ...box, x: 0, ...props })]]);
  const select = async (props: DesignElement["props"], width = LARGE) => {
    const screen = await open(width, painted(props));
    await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(3);
    await drawn("left").click({ force: true });
    return screen;
  };
  const background = () => getComputedStyle(drawn("left").element()).backgroundImage;
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const point = (target: Element, type: string, x: number, y = 0) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
      }),
    );

  it("shows a color under a drag and sends it once, when it ends", async () => {
    await using _ = await select({ fills: { base: solid("a0", "#ffffff") } });
    await button("Fill, #ffffff").click();
    const plane = page.getByRole("group", { name: /^Color s/ }).element();
    const { left, top, width } = plane.getBoundingClientRect();
    plane.setPointerCapture = () => {};
    const before = background();
    point(plane, "pointerdown", left + width / 2, top);
    point(plane, "pointermove", left + width, top);
    await expect.poll(background).not.toBe(before);
    // Let go of in the middle of it, a key such as Shift ends nothing.
    await userEvent.keyboard("{Shift}");
    plane.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    expect(sent).not.toHaveBeenCalled();
    point(plane, "pointerup", left + width, top);
    expect(sent.mock.calls).toEqual([[update("left", { fills: { base: { color: "#ff0000" } } })]]);

    // Escape closes the colors and gives up the one that was being looked for.
    point(plane, "pointerdown", left + width / 2, top);
    await expect.poll(background).not.toBe(before);
    await userEvent.keyboard("{Escape}");
    point(plane, "pointermove", left + width / 3, top);
    point(plane, "pointerup", left + width / 3, top);
    await expect.poll(background).toBe(before);
    expect(sent).toHaveBeenCalledOnce();
  });

  it("hides one fill, moves another and names nothing else", async () => {
    await using _ = await select({ fills });
    await button("Hide Fill").first().click();
    await button("Actions for Fill").last().click();
    await page.getByRole("menuitem", { name: "Bring forward" }).click();
    expect(sent.mock.calls).toEqual([
      [update("left", { fills: { front: { hidden: true } } })],
      [update("left", { fills: { back: { order: "a2" } } })],
    ]);
  });

  it("moves a color along a gradient, and a held key is one change", async () => {
    await using _ = await select({ fills });
    await button("Fill, Linear").click();
    const end = page.getByRole("slider", { name: "Place of the color #0000ff" });
    end.element().focus();
    await userEvent.keyboard("{ArrowLeft>5/}");
    expect(sent.mock.calls).toHaveLength(1);
    const [[[operation]]] = sent.mock.calls as [[ReadonlyArray<DesignOperation>]];
    expect(operation).toMatchObject({ props: { fills: { front: { stops: { b: {} } } } } });
  });

  it("places a gradient on the drawing with its settings open, and Escape gives it up", async () => {
    await using _ = await select({ fills });
    await button("Fill, Linear").click();
    const grip = () => document.querySelector("[data-design-grip='gradient-to']")!;
    await expect.poll(grip).not.toBeNull();
    const canvas = page.getByRole("application").element();
    canvas.setPointerCapture = () => {};
    const before = background();
    const { x, y } = grip().getBoundingClientRect();
    const drag = () => {
      point(grip(), "pointerdown", x + 8, y + 8);
      point(canvas, "pointermove", x - 30, y + 8);
      point(canvas, "pointermove", x - 42, y + 8);
    };
    drag();
    await expect.poll(background).not.toBe(before);
    await userEvent.keyboard("{Escape}");
    await expect.poll(background).toBe(before);
    point(canvas, "pointerup", x - 42, y + 8);
    expect(sent).not.toHaveBeenCalled();
    await expect.poll(() => document.querySelector("[aria-label='Kind of fill']")).not.toBeNull();

    drag();
    point(canvas, "pointerup", x - 42, y + 8);
    expect(sent.mock.calls).toHaveLength(1);
    const [[[operation]]] = sent.mock.calls as [[ReadonlyArray<DesignOperation>]];
    expect(operation).toMatchObject({ props: { fills: { front: { to: { y: 0.5 } } } } });
    expect(Object.keys((operation as { props: DesignElement["props"] }).props)).toEqual(["fills"]);
    // The canvas had the pointer, so the browser says that the click was on the canvas.
    canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y }));
    // A key that does nothing goes through the browser: what the click did is drawn by then.
    await userEvent.keyboard("{Shift}");
    expect(grip()).not.toBeNull();
    // A press elsewhere does close them.
    point(canvas, "pointerdown", x - 120, y + 60);
    point(canvas, "pointerup", x - 120, y + 60);
    canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x - 120, clientY: y }));
    await expect.poll(grip).toBeNull();
  });

  it("is undone from its settings, where the other keys of the drawing do nothing", async () => {
    await using _ = await select({ fills });
    await button("Fill, Linear").click();
    const kind = () => document.querySelector<HTMLElement>("[aria-label='Kind of fill']");
    await expect.poll(kind).not.toBeNull();
    kind()!.focus();
    await userEvent.keyboard("{Control>}dg{/Control}{Delete}");
    expect(sent).not.toHaveBeenCalled();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(turned).toHaveBeenCalledWith("undo");
  });

  it("keeps a number typed before a handle of the gradient is moved", async () => {
    await using _ = await select({ fills });
    await button("Fill, Linear").click();
    await page.getByRole("textbox", { name: "Angle" }).fill("90");
    const canvas = page.getByRole("application").element();
    canvas.setPointerCapture = () => {};
    const grip = document.querySelector("[data-design-grip='gradient-to']")!;
    const { x, y } = grip.getBoundingClientRect();
    point(grip, "pointerdown", x + 8, y + 8);
    expect(sent).toHaveBeenCalledOnce();
    point(canvas, "pointermove", x - 30, y + 30);
    point(canvas, "pointerup", x - 30, y + 30);
    expect(sent).toHaveBeenCalledTimes(2);
    await expect.poll(() => document.querySelector("[aria-label='Kind of fill']")).not.toBeNull();
  });

  it("tells which shadows of a star are kept but not shown", async () => {
    const shadow = { kind: "shadow", x: 0, y: 4, blur: 10, color: "#00000040" };
    const effects = Object.fromEntries(
      Array.from({ length: 6 }, (_, at) => [`s${at}`, { ...shadow, order: `a${at}` }]),
    );
    const star = element("left", "star", "first", { ...box, x: 0, effects });
    await using _ = await open(LARGE, new Map([...elements, ["left", star]]));
    await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(3);
    await drawn("left").click({ force: true });
    await expect.poll(() => button("Drop shadow").elements().length).toBe(4);
    expect(button("Drop shadow, not shown on this shape").elements()).toHaveLength(2);
    await expect.element(page.getByText(/shows only its front shadows/)).toBeVisible();
    expect(drawn("left").element().querySelectorAll("feGaussianBlur")).toHaveLength(4);
  });

  it("leaves the drawing to the handles of a gradient where the settings cover it", async () => {
    await using _ = await select({ fills }, NARROW);
    await button(/^Settings, /).click();
    await button("Fill, Linear").click();
    await button("Place on the drawing").click();
    await expect.poll(() => document.querySelector("[data-slot=popover-popup]")).toBeNull();
    expect(document.querySelectorAll("[data-design-grip^='gradient-']")).toHaveLength(2);
    // Selected again, it starts as any other.
    await drawn("right").click({ force: true });
    await drawn("left").click({ force: true });
    expect(document.querySelector("[data-design-gradient]")).toBeNull();
    expect(sent).not.toHaveBeenCalled();
  });

  it("sets the circle of a radial gradient by its numbers", async () => {
    const radial = { ...fills.front, kind: "radial", from: { x: 0.5, y: 0.5 } };
    await using _ = await select({ fills: { front: radial } });
    await button("Fill, Radial").click();
    const radius = page.getByRole("textbox", { name: "Radius" });
    await radius.fill(String(box.width / 4));
    await userEvent.keyboard("{Enter}");
    const points = { from: { x: 0.5, y: 0.5 }, to: { x: 0.75, y: 0.5 } };
    expect(sent.mock.calls).toEqual([[update("left", { fills: { front: points } })]]);
  });

  it("keeps a fill that a newer version made, and shows it", async () => {
    const pattern = { order: "a2", kind: "pattern", color: "#112233" };
    await using _ = await select({ fills: { ...fills, pattern } });
    await expect.element(page.getByText("Other", { exact: true })).toBeVisible();
    // Only the two others have a button that hides them.
    await expect.poll(() => button("Hide Fill").elements().length).toBe(2);
  });

  it("shows every value and changes none where nothing may be changed", async () => {
    const effects = { a: { order: "a0", kind: "blur", radius: 3 } };
    const strokes = { a: { order: "a0", color: "#123456", width: 3, style: "dashed" } };
    await using screen = await open(
      LARGE,
      painted({ fills, effects, strokes, locked: true, opacity: 0.4 }),
    );
    await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(3);
    await drawn("left").click({ force: true });
    await expect.element(page.getByRole("textbox", { name: "Opacity" })).toHaveValue("40%");
    await expect.element(page.getByRole("textbox", { name: "Width of the stroke" })).toBeDisabled();
    expect(screen.container.querySelector("[aria-label='Hide Fill']")).toBeNull();
    await button("Fill, Linear").click();
    await expect.element(page.getByRole("textbox", { name: "Angle" })).toHaveValue("0°");
    await expect.element(page.getByRole("textbox", { name: "Color" })).toBeDisabled();
    expect(document.querySelector("[data-design-gradient]")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await button("Blur").click();
    await expect
      .element(page.getByRole("textbox", { name: "Strength of the blur" }))
      .toHaveValue("3");
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("the settings of a text", () => {
  const written = (props: DesignElement["props"]) =>
    new Map(elements).set("note", {
      ...elements.get("note")!,
      props: {
        name: "note",
        x: 0,
        y: 230,
        runs: { base: { order: "a0", text: "Low tide" } },
        ...props,
      },
    });
  const select = async (props: DesignElement["props"], readOnly = false) => {
    const screen = await open(LARGE, written(props), readOnly);
    await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(3);
    await drawn("note").click({ force: true });
    await expect.element(field("Size of the letters")).toBeVisible();
    return screen;
  };
  const field = (name: string) => page.getByRole("textbox", { name, exact: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  /** The settings of the one change that was sent last, and the only element it is about. */
  const last = () => {
    const [operations] = sent.mock.calls.at(-1)!;
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ type: "update", id: "note" });
    return (operations[0] as { props: DesignElement["props"] }).props;
  };
  const fixed = { width: 200, height: 60 };

  it("are sent one by one, each as one change that names nothing else", async () => {
    await using _ = await select({ ...fixed, fontSize: 20 });
    const changes: ReadonlyArray<
      readonly [change: () => Promise<void>, props: DesignElement["props"]]
    > = [
      [() => commit("Size of the letters", "32"), { fontSize: 32 }],
      [() => commit("Line height", "150 %"), { lineHeight: 1.5 }],
      [() => commit("Letter spacing", "−2.5%"), { letterSpacing: -0.025 }],
      [() => button("Text in the center").click(), { align: "center" }],
      [() => button("Justified text").click(), { align: "justify" }],
      [() => button("All capitals").click(), { transform: "uppercase" }],
      [() => button("Underlined").click(), { decoration: "underline" }],
      [() => choose("Weight of the letters", "Bold"), { fontWeight: 700 }],
    ];
    for (const [index, [change, props]] of changes.entries()) {
      await change();
      await expect.poll(() => sent.mock.calls.length).toBe(index + 1);
      expect(last()).toEqual(props);
    }
    // Neither what is chosen already nor what the file would refuse changes anything.
    await button("As typed").click();
    await commit("Size of the letters", "0");
    await commit("Letter spacing", "-2000");
    expect(sent).toHaveBeenCalledTimes(changes.length);
  });
  const commit = async (name: string, text: string) => {
    await field(name).fill(text);
    await userEvent.keyboard("{Enter}");
  };
  const choose = async (name: string, option: string) => {
    await page.getByRole("combobox", { name, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };

  it("say when parts of the text differ, and are then the same for all of it", async () => {
    const runs = {
      base: { order: "a0", text: "Low " },
      big: { order: "a1", text: "tide", fontSize: 40, decoration: "underline", fontWeight: 650 },
    };
    await using _ = await select({ ...fixed, runs });
    expect(field("Size of the letters").element()).toMatchObject({
      value: "",
      placeholder: "Mixed",
    });
    await expect
      .element(page.getByRole("combobox", { name: "Weight of the letters" }))
      .toHaveTextContent("Mixed");
    await commit("Size of the letters", "24");
    expect(last()).toEqual({ fontSize: 24, runs: { big: { fontSize: null } } });
    await button("Underlined").click();
    expect(last()).toEqual({ decoration: "underline", runs: { big: { decoration: null } } });
  });

  it("take the underline back by a second press", async () => {
    await using _ = await select({ ...fixed, decoration: "underline" });
    await button("Underlined").click();
    expect(last()).toEqual({ decoration: null });
  });

  it("let the box fit the text, or keep a width, from its top left corner", async () => {
    await using _ = await select({ ...fixed, grow: "none" });
    await choose("Size of the text box", "Fits its content");
    const fits = last();
    expect(fits).toMatchObject({ grow: "width" });
    // "Low tide" in letters of 16.
    expect(fits.width).toBeGreaterThan(50);
    expect(fits.width).toBeLessThan(90);
    expect(fits.height).toBe(20);
    expect(fits).not.toHaveProperty("x");
    await choose("Size of the text box", "Fixed width");
    expect(last()).toEqual({ grow: "height", height: 20 });
  });

  it.each([
    ["an old width", { width: 30, height: 90 }],
    ["no width", {}],
  ])("keep the box that is seen when the file has %s", async (_name, stale) => {
    await using _ = await select({ ...stale, grow: "width" });
    const seen = {
      width: Number((field("Width").element() as HTMLInputElement).value),
      height: Number((field("Height").element() as HTMLInputElement).value),
    };
    expect(seen.width).toBeGreaterThan(50);
    expect(seen.height).toBe(20);
    await choose("Size of the text box", "Fixed width");
    expect(last()).toEqual({ grow: "height", ...seen });
    await choose("Size of the text box", "Fixed size");
    expect(last()).toEqual({ grow: "none", ...seen });
    // A height that is typed fixes the width too.
    await commit("Height", "45");
    expect(last()).toEqual({ grow: "none", width: seen.width, height: 45 });
  });

  it("make a box that fits its text larger with the letters, in the same change", async () => {
    await using _ = await select({ width: 64, height: 20, grow: "width" });
    await commit("Size of the letters", "32");
    const { width, ...others } = last();
    expect(width).toBeGreaterThan(110);
    expect(others).toEqual({ fontSize: 32, height: 39 });
  });

  it("are shown and cannot be changed where nothing may be", async () => {
    await using _ = await select({ ...fixed, fontSize: 20, transform: "uppercase" }, true);
    await expect.element(field("Size of the letters")).toBeDisabled();
    expect(field("Size of the letters").element()).toMatchObject({ value: "20" });
    await expect.element(button("All capitals")).toHaveAttribute("aria-pressed", "true");
    await expect.element(button("All capitals")).toBeDisabled();
  });
});

describe("several elements", () => {
  const shift = { force: true, modifiers: ["Shift" as const] };
  const chosen = () =>
    Array.from(document.querySelectorAll<HTMLElement>("[data-design-outline]"))
      .map(({ dataset }) => dataset.designOutline)
      .sort();
  const ready = () =>
    expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(3);
  const selectAll = async () => {
    await ready();
    await drawn("left").click({ force: true });
    await drawn("right").click(shift);
    await drawn("note").click(shift);
    await expect.poll(chosen).toEqual(["left", "note", "right"]);
  };
  const lockedNote = new Map(elements).set("note", {
    ...elements.get("note")!,
    props: { ...elements.get("note")!.props, locked: true },
  });
  /** A drag by a mouse from one place of the canvas to another, in pixels on screen. */
  const drag = (from: { x: number; y: number }, by: { x: number; y: number }) => {
    const surface = page.getByRole("application").element();
    surface.setPointerCapture = () => {};
    const point = (kind: string, share: number) =>
      surface.dispatchEvent(
        new PointerEvent(kind, {
          bubbles: true,
          pointerId: 1,
          pointerType: "mouse",
          buttons: kind === "pointerup" ? 0 : 1,
          // Without guides, so the numbers are those of the hand.
          ctrlKey: true,
          clientX: from.x + by.x * share,
          clientY: from.y + by.y * share,
        }),
      );
    point("pointerdown", 0);
    point("pointermove", 0.5);
    point("pointermove", 1);
    return { end: () => point("pointerup", 1) };
  };
  const middleOf = (name: string) => {
    const { x, y, width, height } = drawn(name).element().getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  };
  const press = (keys: string) => userEvent.keyboard(keys);

  it("are chosen with Shift, one by one, and let go with Escape", async () => {
    await using _ = await open(LARGE);
    await selectAll();
    await expect.element(page.getByRole("heading", { name: "3 elements" })).toBeVisible();
    expect(getSelection()!.toString()).toBe("");
    await expect.element(page.getByText("Selected: 3 elements")).toBeInTheDocument();
    await drawn("right").click(shift);
    await expect.poll(chosen).toEqual(["left", "note"]);
    await press("{Escape}");
    await expect.poll(() => document.querySelector("[data-design-selection]")).toBeNull();
    await press("{Control>}a{/Control}");
    await expect.poll(chosen).toEqual(["left", "note", "right"]);
    expect(sent).not.toHaveBeenCalled();
  });

  it("are chosen by an area drawn over a part of them", async () => {
    await using _ = await open(LARGE);
    await ready();
    const [left, right] = [middleOf("left"), middleOf("right")];
    const start = { x: (left.x + right.x) / 2, y: left.y - 20 };
    const area = drag(start, { x: right.x - start.x, y: 30 });
    await expect.poll(() => document.querySelector("[data-design-area]")).not.toBeNull();
    area.end();
    await expect.poll(() => document.querySelector("[data-design-area]")).toBeNull();
    await expect
      .poll(() => document.querySelector("[data-design-label='right']")!.ariaPressed)
      .toBe("true");
    expect(document.querySelector("[data-design-label='left']")!.ariaPressed).toBe("false");
    expect(sent).not.toHaveBeenCalled();
  });

  it("move in one batch that is refused whole, without the one that is locked", async () => {
    await using _ = await open(LARGE, lockedNote);
    await selectAll();
    drag(middleOf("left"), { x: 40, y: 0 }).end();
    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0]![0].map(({ type, id }) => [type, id])).toEqual([
      ["update", "left"],
      ["update", "right"],
    ]);
    expect(onTop.mock.calls).toEqual([[false]]);
  });

  it("are deleted, copied beside and put in a group by keys, each time in one batch", async () => {
    await using _ = await open(LARGE);
    await selectAll();
    await press("{Control>}d{/Control}");
    expect(sent.mock.calls[0]![0].map(({ type }) => type)).toEqual(["create", "create", "create"]);
    sent.mockClear();
    await press("{Escape}{Control>}a{/Control}{Control>}g{/Control}");
    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0]![0].filter(({ type }) => type === "create")).toEqual([
      expect.objectContaining({ elementType: "group", parentId: "first" }),
    ]);
    sent.mockClear();
    await press("{Control>}a{/Control}{Delete}");
    expect(sent.mock.calls[0]![0].map(({ type }) => type)).toEqual(["delete", "delete", "delete"]);
  });

  it("are locked and hidden together by keys, and a key that is held does it once", async () => {
    await using _ = await open(LARGE);
    await selectAll();
    const root = page.getByRole("application").element();
    const key = (repeat: boolean) =>
      root.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "L",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
          repeat,
        }),
      );
    // The browser gets neither: it has a shortcut of its own there.
    expect([key(false), key(true)]).toEqual([false, false]);
    expect(sent.mock.calls).toEqual([
      [["left", "note", "right"].map((id) => update(id, { locked: true })[0])],
    ]);
  });

  it("are exported in one file that holds them all, past what a browser saves at once", async () => {
    const cards = Array.from({ length: 12 }, (_, index) =>
      element(`card${index}`, "rectangle", "first", {
        name: "Card",
        x: index * 40,
        y: 0,
        width: 30,
        height: 30,
      }),
    );
    const many = new Map(
      [elements.get("first")!, ...cards].map((each) => [each.id as string, each]),
    );
    await using _ = await open(LARGE, many);
    await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(12);
    await drawn("card0").click({ force: true });
    await press("{Control>}a{/Control}");
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByRole("button", { name: "PDF" }).click();
    await expect.element(page.getByRole("img", { name: "Preview of Card 12.pdf" })).toBeVisible();
    const saving = commands.savedFile();
    await page.getByRole("button", { name: "Export 12 files" }).click();
    const { name, base64 } = await saving;
    expect(name).toBe("Drawings.zip");
    const { files } = await JSZip.loadAsync(base64, { base64: true });
    expect(Object.keys(files)).toEqual(
      cards.map((_, index) => (index === 0 ? "Card.pdf" : `Card ${index + 1}.pdf`)),
    );
    for (const file of Object.values(files)) {
      expect(await file.async("string")).toMatch(/^%PDF-/);
    }
    await expect.element(page.getByText("12 files exported")).toBeInTheDocument();
    // With photos a preview takes long to write: the others keep theirs when one comes or goes.
    const written = vi.spyOn(globalThis, "encodeURIComponent");
    await drawn("card0").click(shift);
    await expect.element(page.getByRole("button", { name: "Export 11 files" })).toBeEnabled();
    const previews = written.mock.calls.filter(([text]) => /^<(\?xml|svg)/.test(String(text)));
    written.mockRestore();
    expect(previews).toHaveLength(0);
  });

  it("are copied one at a time as code, in the language that is chosen", async () => {
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await using _ = await open(LARGE);
    await ready();
    await drawn("left").click({ force: true });
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByRole("button", { name: "Code" }).click();
    await expect.element(page.getByText(/keeps the size of the drawing/)).toBeVisible();
    await page.getByRole("button", { name: "Copy code" }).click();
    expect(copied.mock.lastCall![0]).toMatch(/^<!doctype html>[^]*<\/html>\n$/);
    await page.getByRole("button", { name: "React" }).click();
    await page.getByRole("button", { name: /Copy code|Copied/ }).click();
    expect(copied.mock.lastCall![0]).toMatch(/^export default function \w+\(\) \{/);
    const saving = commands.savedFile();
    await page.getByRole("button", { name: "Export", exact: true }).last().click();
    expect((await saving).name).toMatch(/\.jsx$/);
    await drawn("right").click(shift);
    await expect.element(page.getByRole("button", { name: "Export 2 files" })).toBeEnabled();
    await expect
      .element(page.getByRole("button", { name: /Copy code|Copied/ }))
      .not.toBeInTheDocument();
    copied.mockRestore();
  });

  it("are never copied as they were before a change that is not ready yet", async () => {
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const saying = (text: string) => {
      const said = { x: 0, y: 0, width: 200, height: 40, runs: { base: { order: "a0", text } } };
      const all = [elements.get("first")!, element("said", "text", "first", said)];
      return new Map(all.map((each) => [each.id as string, each]));
    };
    await using screen = await open(LARGE, saying("Low tide"));
    await expect.poll(() => document.querySelectorAll("[data-design-element]").length).toBe(1);
    await drawn("said").click({ force: true });
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByRole("button", { name: "Code" }).click();
    const copy = page.getByRole("button", { name: /Copy code|Copied/ });
    await copy.click();
    expect(copied.mock.lastCall![0]).toContain("Low tide");
    copied.mockClear();
    await screen.change(saying("High tide"));
    // At once: what is copied by then, if anything is, has the change.
    (copy.element() as HTMLButtonElement).click();
    for (const [text] of copied.mock.calls) expect(text).toContain("High tide");
    await expect.element(copy).toBeEnabled();
    await copy.click();
    expect(copied.mock.lastCall![0]).toContain("High tide");
    copied.mockRestore();
  });

  it("show no color and no effect, which are those of one element", async () => {
    await using _ = await open(LARGE);
    await ready();
    const add = page.getByRole("button", { name: "Add an effect" });
    await drawn("left").click({ force: true });
    await expect.element(add).toBeVisible();
    await drawn("right").click(shift);
    await expect.element(page.getByRole("heading", { name: "2 elements" })).toBeVisible();
    await expect.element(add).not.toBeInTheDocument();
    await expect.element(page.getByRole("textbox", { name: "Opacity" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("textbox", { name: "Width" })).toBeVisible();
  });

  it("in a group have its place, its opacity and its effects, and no fill", async () => {
    const group = element("group", "group", "first", { x: 300, y: 0 });
    const grouped = new Map(elements).set("group", group).set("right", {
      ...elements.get("right")!,
      parentId: group.id,
      props: { ...elements.get("right")!.props, x: 0 },
    });
    await using _ = await open(LARGE, grouped);
    await expect
      .poll(() => document.querySelectorAll("[data-design-element]").length)
      .toBeGreaterThan(3);
    await drawn("right").click({ force: true });
    await page.getByRole("textbox", { name: "Opacity" }).fill("40");
    await press("{Enter}");
    expect(sent.mock.calls).toEqual([[update("group", { opacity: 0.4 })]]);
    await expect.element(page.getByRole("button", { name: "Add an effect" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Add a fill" })).not.toBeInTheDocument();
    expect(page.getByRole("textbox", { name: "Width" }).elements()).toHaveLength(1);
  });

  it("get the gap that is typed", async () => {
    await using _ = await open(LARGE);
    await selectAll();
    await page.getByRole("textbox", { name: "Horizontal space between them" }).fill("48");
    await press("{Enter}");
    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0]![0]).toHaveLength(2);
  });

  it("have a menu at a right click, which first selects what is under it", async () => {
    await using _ = await open(LARGE);
    await ready();
    await drawn("left").click({ force: true });
    await drawn("right").click({ force: true, button: "right" });
    await expect
      .poll(() => document.querySelector("[data-design-label='right']")!.ariaPressed)
      .toBe("true");
    await expect
      .element(page.getByRole("menuitem", { name: /^Ungroup/ }))
      .toHaveAttribute("aria-disabled", "true");
    await page.getByRole("menuitem", { name: /^Lock/ }).click();
    expect(sent.mock.calls).toEqual([[update("right", { locked: true })]]);
    expect(onTop.mock.calls).toEqual([[true]]);
    await expect.poll(() => document.querySelector("[role='menu']")).toBeNull();
    // The keys work on the drawing again.
    await press("{Delete}");
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("are chosen one tap after the other, without a keyboard", async () => {
    await using _ = await open(NARROW);
    await ready();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Select several" }).click();
    await drawn("left").click({ force: true });
    await drawn("right").click({ force: true });
    await expect.poll(chosen).toEqual(["left", "right"]);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await drawn("right").click({ force: true });
    await expect.poll(chosen).toEqual([]);
  });

  it("are chosen and never changed on a device that may only look", async () => {
    await using _ = await open(LARGE, elements, true);
    await selectAll();
    drag(middleOf("left"), { x: 40, y: 0 }).end();
    await selectAll();
    await press("{Delete}{Control>}d{/Control}{Control>}g{/Control}]");
    await press("{Control>}{Shift>}l{/Shift}{/Control}");
    await drawn("right").click({ force: true, button: "right" });
    await expect.element(page.getByRole("menuitem", { name: /^Copy/ })).toBeVisible();
    expect(document.querySelectorAll("[role='menuitem']")).toHaveLength(1);
    expect(sent).not.toHaveBeenCalled();
  });
});

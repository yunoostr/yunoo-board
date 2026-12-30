import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type DesignElements, withDesignOperations } from "./design.ts";
import {
  designStep,
  designStepPage,
  makeDesignHistory,
  takeBackDesignStep,
} from "./designHistory.ts";

const id = (value: string) => DesignElementId.make(value);
const element = (
  name: string,
  parentId: string | null,
  props: DesignProps = {},
): DesignElement => ({
  id: id(name),
  parentId: parentId === null ? null : id(parentId),
  order: "a0",
  type:
    parentId === null
      ? "page"
      : name.startsWith("frame")
        ? "frame"
        : name.startsWith("text")
          ? "text"
          : "rectangle",
  version: 1,
  props,
});
const box = { x: 10, y: 20, width: 100, height: 50 };
const red = { base: { order: "a0", kind: "solid", color: "#ff0000" } };
const FILE: DesignElements = new Map(
  [
    element("page", null),
    element("frame", "page", { ...box, name: "Poster" }),
    element("shape", "frame", { ...box, fills: red }),
    element("other", "page"),
  ].map((each) => [each.id as string, each]),
);

const at = (elements: DesignElements, name: string) => elements.get(name)!;
const update = (elements: DesignElements, name: string, props: DesignProps): DesignOperation => ({
  type: "update",
  id: id(name),
  expectedVersion: at(elements, name).version,
  props,
});
const move = (elements: DesignElements, name: string, parentId: string): DesignOperation => ({
  type: "move",
  id: id(name),
  expectedVersion: at(elements, name).version,
  parentId: id(parentId),
  order: "a7",
});
const remove = (name: string): DesignOperation => ({
  type: "delete",
  id: id(name),
  expectedVersion: 1,
  seenRevision: 1,
});
const create = (
  name: string,
  parentId: string,
  props: DesignProps = box,
): Extract<DesignOperation, { type: "create" }> => ({
  type: "create",
  id: id(name),
  parentId: id(parentId),
  order: "a9",
  elementType: name.startsWith("frame") ? "frame" : "rectangle",
  props,
});

/** What the drawing is, without the versions, which only go up. */
const drawing = (elements: DesignElements) =>
  [...elements.values()]
    .map(({ version: _, ...rest }) => rest)
    .sort((one, other) => (one.id < other.id ? -1 : 1));
/** Takes a step back, and gives the step that this was. */
const back = (elements: DesignElements, step: ReturnType<typeof designStep>) => {
  const { operations, restored, isWhole } = takeBackDesignStep(elements, step, 5);
  const after = withDesignOperations(elements, operations, restored);
  return { operations, isWhole, after, step: designStep(elements, after) };
};

describe("takeBackDesignStep", () => {
  const changes: ReadonlyArray<readonly [string, (file: DesignElements) => DesignOperation[]]> = [
    [
      "a move into another holder",
      (file) => [move(file, "shape", "page"), update(file, "shape", { x: 300 })],
    ],
    ["a new setting", (file) => [update(file, "shape", { rotation: 30, corners: { topLeft: 4 } })]],
    ["a setting taken away", (file) => [update(file, "shape", { fills: { base: null } })]],
    ["another color", (file) => [update(file, "shape", { fills: { base: { color: "#00ff00" } } })]],
    [
      "a creation with what it holds",
      () => [create("frame-2", "page"), create("inside", "frame-2")],
    ],
    ["a deletion with what it holds", () => [remove("frame")]],
  ];

  it.each(changes)("undoes, does again and undoes exactly: %s", (_, change) => {
    const after = withDesignOperations(FILE, change(FILE));
    const undone = back(after, designStep(FILE, after));
    expect(undone.isWhole).toBe(true);
    expect(drawing(undone.after)).toEqual(drawing(FILE));
    const redone = back(undone.after, undone.step);
    expect(drawing(redone.after)).toEqual(drawing(after));
    expect(drawing(back(redone.after, redone.step).after)).toEqual(drawing(FILE));
  });

  it("deletes a saved color, keeps what follows it as it is, and undoes and redoes it", () => {
    const saved = { name: "Clay", light: "#c2410c" };
    const linked = { fills: { base: { ...red.base, colorId: "clay" } } };
    const start = withDesignOperations(FILE, [
      { ...create("clay", "library", saved), elementType: "color" },
      update(FILE, "frame", linked),
    ]);
    const deleted = withDesignOperations(start, [remove("clay")]);
    expect(at(deleted, "clay")).toMatchObject({ parentId: "library-kept", props: saved });
    const undone = back(deleted, designStep(start, deleted));
    expect([undone.isWhole, at(undone.after, "clay").parentId]).toEqual([true, "library"]);
    expect(at(back(undone.after, undone.step).after, "clay").parentId).toBe("library-kept");

    // Another color, then the one it followed again.
    const other = withDesignOperations(start, [
      update(start, "frame", { fills: { base: { color: "#00ff00" } } }),
    ]);
    expect(at(other, "frame").props.fills).toEqual({ base: { ...red.base, color: "#00ff00" } });
    const again = back(other, designStep(start, other));
    expect(at(again.after, "frame").props.fills).toEqual(linked.fills);
  });

  it("brings a deleted element back with the version its deletion gave it", () => {
    const after = withDesignOperations(FILE, [remove("frame")]);
    const { operations, after: undone } = back(after, designStep(FILE, after));
    expect(operations).toEqual([{ type: "restore", id: "frame", expectedVersion: 2 }]);
    // One for the deletion, one for the return, of all that went along.
    expect(at(undone, "frame").version).toBe(3);
    expect(at(undone, "shape").version).toBe(3);
  });

  it("leaves what someone else changed since, and takes back the rest", () => {
    const after = withDesignOperations(FILE, [
      update(FILE, "shape", { x: 40, fills: { base: { color: "#00ff00" } }, name: "Mine" }),
    ]);
    const step = designStep(FILE, after);
    const theirs = withDesignOperations(after, [
      update(after, "shape", { fills: { base: { color: "#0000ff" } }, opacity: 0.5 }),
    ]);
    const undone = back(theirs, step);
    expect(undone.isWhole).toBe(false);
    expect(at(undone.after, "shape").props).toEqual({
      ...box,
      fills: { base: { order: "a0", kind: "solid", color: "#0000ff" } },
      opacity: 0.5,
    });
  });

  const fontOf = (letter: string, lightest: number, heaviest: number) => ({
    fontFile: { asset: letter.repeat(64), lightest, heaviest },
  });
  const [tide, shore, reef] = [
    { fontFamily: "Tide", ...fontOf("a", 300, 700) },
    { fontFamily: "Shore", ...fontOf("b", 400, 400) },
    // The same weights: they alone do not say that it is the same font.
    { fontFamily: "Reef", ...fontOf("c", 400, 400) },
  ];
  const literata = { fontFamily: "Literata", fontFile: null };
  describe.each([
    ["a whole text", (font: DesignProps) => font],
    ["a part of a text", (font: DesignProps) => ({ runs: { base: font } })],
  ] as const)("the font of %s", (_, written) => {
    const words = { runs: { base: { order: "a0", text: "Low tide" } } };
    const start: DesignElements = new Map([["text", element("text", "page", words)]]);
    const write = (elements: DesignElements, font: DesignProps) =>
      withDesignOperations(elements, [update(elements, "text", written(font))]);
    const imported = write(start, tide!);

    it.each([
      ["one of Yunoo", literata, { fontFamily: "Caveat" }],
      ["an imported one", shore!, reef!],
      ["another file of the same name", shore!, { ...reef!, fontFamily: "Shore" }],
      ["the same name without its file", shore!, { fontFile: null }],
    ] as const)("stays whole when someone has written with %s since", (_, mine, theirs) => {
      const chosen = write(imported, mine);
      const now = write(chosen, theirs);
      expect(drawing(now)).not.toEqual(drawing(chosen));
      expect(back(now, designStep(imported, chosen))).toMatchObject({
        operations: [],
        isWhole: false,
      });
    });

    it.each([
      ["one of Yunoo", literata],
      ["an imported one", shore!],
    ] as const)("comes back with its file from %s, whatever else changed", (_, mine) => {
      const chosen = write(imported, mine);
      const undone = back(write(chosen, { fontSize: 40 }), designStep(imported, chosen));
      expect(undone.isWhole).toBe(true);
      expect(drawing(chosen)).not.toEqual(drawing(imported));
      expect(drawing(undone.after)).toEqual(drawing(write(imported, { fontSize: 40 })));
      expect(drawing(back(undone.after, undone.step).after)).toEqual(
        drawing(write(chosen, { fontSize: 40 })),
      );
    });
  });
  it("gives a text its width back after a bot wrote other words in it", () => {
    const runs = (text: string) => ({ runs: { base: { order: "a0", text } } });
    const props = { ...box, ...runs("Low tide"), grow: "height" };
    const file: DesignElements = new Map([...FILE, ["text", element("text", "page", props)]]);
    const wider = withDesignOperations(file, [update(file, "text", { width: 300, height: 20 })]);
    // Its height was that of the words before.
    const theirs = withDesignOperations(wider, [
      update(wider, "text", { ...runs("High tide at noon"), height: null }),
    ]);
    const undone = back(theirs, designStep(file, wider));
    expect(undone.isWhole).toBe(true);
    const { height: _, ...rest } = props;
    expect(at(undone.after, "text").props).toEqual({ ...rest, ...runs("High tide at noon") });
  });

  const fixedWidth = { grow: "height", width: 300, height: 40 };
  const fixedSize = { grow: "none", width: 300, height: 90 };
  const fits = { grow: "width", width: 120, height: 20 };
  it.each([
    // What the person had, what they chose, what a bot's words took away, and what comes back.
    ["width to content", fixedWidth, fits, ["width", "height"], { grow: "height", width: 300 }],
    ["size to content", fixedSize, fits, ["width", "height"], fixedSize],
    // The same height before and after: it goes with the bot's words all the same.
    ["size to width", fixedSize, { ...fixedWidth, height: 90 }, ["height"], fixedSize],
    ["size to width, unsaid", { width: 300, height: 90 }, fixedWidth, ["height"], null],
    ["content to width", fits, fixedWidth, ["height"], { grow: "width", width: 120 }],
  ] as const)(
    "gives back the size that goes with how a text grew: %s",
    (_, was, is, gone, back_) => {
      const runs = (text: string) => ({ runs: { base: { order: "a0", text } } });
      const start = { x: 10, y: 20 };
      const file: DesignElements = new Map([
        ...FILE,
        ["text", element("text", "page", { ...start, ...was, ...runs("Low tide") })],
      ]);
      const chosen = withDesignOperations(file, [update(file, "text", is)]);
      const theirs = withDesignOperations(chosen, [
        update(chosen, "text", {
          ...runs("High tide at noon"),
          ...Object.fromEntries(gone.map((side) => [side, null])),
        }),
      ]);
      const undone = back(theirs, designStep(file, chosen));
      expect(undone.isWhole).toBe(true);
      expect(at(undone.after, "text").props).toEqual({
        ...start,
        ...(back_ ?? was),
        ...runs("High tide at noon"),
      });
    },
  );

  it("never puts an element half where it was", () => {
    const after = withDesignOperations(FILE, [update(FILE, "shape", { x: 0, width: 110 })]);
    const theirs = withDesignOperations(after, [update(after, "shape", { width: 400 })]);
    expect(back(theirs, designStep(FILE, after))).toMatchObject({ operations: [], isWhole: false });
    const taken = withDesignOperations(FILE, [
      move(FILE, "shape", "page"),
      update(FILE, "shape", { x: 300 }),
    ]);
    const lowered = withDesignOperations(taken, [update(taken, "shape", { y: 400 })]);
    expect(back(lowered, designStep(FILE, taken))).toMatchObject({
      operations: [],
      isWhole: false,
    });
  });

  it("undoes a move and keeps the size and the angle that someone else gave since", () => {
    const after = withDesignOperations(FILE, [update(FILE, "shape", { x: 300, y: 80 })]);
    const theirs = withDesignOperations(after, [
      update(after, "shape", { width: 260, rotation: 10 }),
    ]);
    const undone = back(theirs, designStep(FILE, after));
    expect(undone.isWhole).toBe(true);
    expect(at(undone.after, "shape").props).toEqual({
      ...box,
      width: 260,
      rotation: 10,
      fills: red,
    });
  });

  it("keeps a new element that someone drew in or changed", () => {
    const after = withDesignOperations(FILE, [create("frame-2", "page")]);
    const step = designStep(FILE, after);
    const drawnIn = withDesignOperations(after, [create("theirs", "frame-2")]);
    const renamed = withDesignOperations(after, [update(after, "frame-2", { name: "Theirs" })]);
    expect(back(drawnIn, step)).toMatchObject({ operations: [], isWhole: false });
    expect(back(renamed, step)).toMatchObject({ operations: [], isWhole: false });
    expect(back(after, step).operations).toEqual([
      { type: "delete", id: "frame-2", expectedVersion: 1, seenRevision: 5 },
    ]);
  });

  it("takes a group back, and puts one that was taken apart together again", () => {
    const grouped = withDesignOperations(FILE, [
      create("frame-new", "page"),
      move(FILE, "shape", "frame-new"),
      move(FILE, "other", "frame-new"),
      update(FILE, "shape", { x: 0 }),
    ]);
    const undone = back(grouped, designStep(FILE, grouped));
    expect(undone.isWhole).toBe(true);
    expect(drawing(undone.after)).toEqual(drawing(FILE));
    // The new one goes once it is empty: a delete takes along all that is still in it.
    expect(undone.operations.at(-1)).toMatchObject({ type: "delete", id: "frame-new" });

    const apart = withDesignOperations(grouped, [
      move(grouped, "shape", "page"),
      move(grouped, "other", "page"),
      remove("frame-new"),
    ]);
    const again = back(apart, designStep(grouped, apart));
    expect(again.isWhole).toBe(true);
    expect(drawing(again.after)).toEqual(drawing(grouped));
    expect(drawing(back(again.after, again.step).after)).toEqual(drawing(apart));
  });

  it("does not bring back what has no holder any more", () => {
    const after = withDesignOperations(FILE, [remove("shape")]);
    const gone = withDesignOperations(after, [remove("frame")]);
    expect(back(gone, designStep(FILE, after))).toMatchObject({ operations: [], isWhole: false });
  });
});

describe("an element that would end up inside itself", () => {
  const before = withDesignOperations(FILE, [create("frameA", "frame")]);
  const moved = withDesignOperations(before, [move(before, "frameA", "page")]);
  // Someone put what held it into it.
  const now = withDesignOperations(moved, [move(moved, "frame", "frameA")]);
  const step = designStep(before, moved);

  it("is not put back into what it holds now", () => {
    expect(at(now, "frame").parentId).toBe("frameA");
    const { operations, isWhole } = takeBackDesignStep(now, step, 1);
    expect(operations).toEqual([]);
    expect(isWhole).toBe(false);
  });

  it("is not shown there, nor is it looked for without end", () => {
    const shown = withDesignOperations(now, [move(now, "frameA", "frame")]);
    expect(at(shown, "frameA").parentId).toBe("page");
    expect(withDesignOperations(now, [move(now, "frameA", "frameA")])).toEqual(now);
    const loop = new Map(now).set("frameA", { ...at(now, "frameA"), parentId: id("frame") });
    expect(designStepPage(step, now, loop)).toBeNull();
  });
});

it("names the page that shows a step, unless it is gone", () => {
  const moved = withDesignOperations(FILE, [update(FILE, "shape", { x: 0 })]);
  expect(designStepPage(designStep(FILE, moved), FILE, moved)).toBe("page");
  const deleted = withDesignOperations(FILE, [remove("shape")]);
  expect(designStepPage(designStep(FILE, deleted), FILE, deleted)).toBe("page");
  const without = withDesignOperations(FILE, [remove("page")]);
  expect(designStepPage(designStep(FILE, without), FILE, without)).toBeNull();
});

describe("makeDesignHistory", () => {
  const step = designStep(FILE, FILE);
  const last = (history: ReturnType<typeof makeDesignHistory>) => [
    history.last("undo")?.at ?? null,
    history.last("redo")?.at ?? null,
  ];

  it("forgets what was undone once something new is done", () => {
    const history = makeDesignHistory();
    history.add(step);
    history.add(step);
    history.turn("undo", history.last("undo")!, step);
    expect(last(history)).toEqual([1, 2]);
    history.add(step);
    expect(last(history)).toEqual([3, null]);
  });

  it("puts refused undos back in their order, whatever was pressed meanwhile", () => {
    const history = makeDesignHistory();
    for (let made = 0; made < 3; made++) history.add(step);
    const undoThird = history.turn("undo", history.last("undo")!, step);
    const undoSecond = history.turn("undo", history.last("undo")!, step);
    const redoSecond = history.turn("redo", history.last("redo")!, step);
    undoThird();
    undoSecond();
    redoSecond();
    expect(last(history)).toEqual([3, null]);
    history.drop(history.last("undo")!);
    expect(last(history)).toEqual([2, null]);
  });

  it("gives up an undo that is refused twice, so the one before it can be undone", () => {
    const history = makeDesignHistory();
    history.add(step);
    history.add(step);
    history.turn("undo", history.last("undo")!, step)();
    expect(last(history)).toEqual([2, null]);
    history.turn("undo", history.last("undo")!, step)();
    expect(last(history)).toEqual([1, null]);
  });
});

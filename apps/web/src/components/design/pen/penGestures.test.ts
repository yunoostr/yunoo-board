import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignProps } from "@yunoo/contracts";
import { designCurves } from "@yunoo/shared/designPath";
import { describe, expect, it } from "vite-plus/test";

import { type Drawn, fileOf, treeOf } from "../../../../test/designFile";
import { ontoPage } from "../designGeometry";
import { type DesignTree, spaceOf } from "../designTree";
import type { DesignPoint } from "../designView";
import { pathShape } from "./pathShape";
import {
  type PenAim,
  penHover,
  penPathOnPage,
  penPress,
  type PenState,
  penStateIn,
} from "./penGestures";

const aim = (x: number, y: number, more: Partial<PenAim> = {}): PenAim => ({
  point: { x, y },
  shift: false,
  free: false,
  ...more,
});
/** A person with a mouse, on elements that take each change. */
const hand = (elements: DesignElements, state: PenState | null = null, zoom = 1) => {
  let shown = elements;
  let now = state;
  let made = 0;
  const batches: Array<number> = [];
  const view = { zoom, isMouse: true };
  const pull = (from: PenAim, to: PenAim, isClick = false) => {
    const press = penPress(treeOf(shown), now, from, { ...view, newId: `new-${++made}` });
    const step = press?.(treeOf(shown), to, isClick) ?? null;
    if (step === null) return false;
    if (step.operations.length > 0) batches.push(step.operations.length);
    shown = withDesignOperations(shown, step.operations);
    now = step.state;
    return true;
  };
  return {
    pull,
    click: (x: number, y: number) => pull(aim(x, y), aim(x, y), true),
    drag: (from: readonly [number, number], to: readonly [number, number]) =>
      pull(aim(...from), aim(...to)),
    state: () => now,
    elements: () => shown,
    props: (id: string) => shown.get(id)!.props,
    batches,
  };
};
const editing = (elements: DesignElements, id: string, index: number | null = null): PenState => ({
  type: "edit",
  id,
  point: index === null ? null : { subpath: 0, index },
  data: String(elements.get(id)!.props.data),
  isFreed: false,
});
const pointsOnPage = (tree: DesignTree, id: string) => {
  const space = spaceOf(tree, id);
  return pathShape(tree.nodes.get(id)!.element).path[0]!.points.map((point) =>
    ontoPage(space, point),
  );
};
const expectAt = (point: DesignPoint | null | undefined, x: number, y: number) => {
  expect(point?.x).toBeCloseTo(x, 2);
  expect(point?.y).toBeCloseTo(y, 2);
};

describe("a path drawn with the pen", () => {
  it("is in the file from its second point, one change per press", () => {
    const pen = hand(fileOf());
    pen.click(10, 10);
    expect(pen.elements().size).toBe(1);
    expect(pen.state()).toMatchObject({ type: "start" });
    // Again on the same spot, as a double click does.
    pen.click(12, 11);
    expect(pen.elements().size).toBe(1);
    pen.drag([50, 10], [60, 20]);
    const { id } = pen.state() as { id: string };
    expect(pen.props(id)).toMatchObject({
      x: 10,
      y: 5.556,
      data: "M0,4.444C0,4.444 30,-5.556 40,4.444",
    });
    pen.click(50, 60);
    expect(pen.state()).toEqual({ type: "draw", id });
    // The curve goes on across from its handle.
    expect(pen.props(id).data).toBe(
      "M0,4.444C0,4.444 30,-5.556 40,4.444C50,14.444 40,54.444 40,54.444",
    );
    // On the first point, it closes.
    pen.click(11, 9);
    expect(pen.state()).toMatchObject({ type: "edit", id, point: { subpath: 0, index: 0 } });
    expect(pen.props(id).data).toMatch(/Z$/);
    expect(pen.batches).toHaveLength(3);
  });

  it("ends on its last point, open", () => {
    const pen = hand(fileOf());
    pen.click(0, 0);
    pen.click(30, 0);
    pen.click(33, 2);
    expect(pen.state()).toMatchObject({ type: "edit", point: { subpath: 0, index: 1 } });
    expect(pen.batches).toHaveLength(1);
  });

  it("goes into the frame it starts in, turned or not", () => {
    const pen = hand(
      fileOf(["frame", "page", "frame", { x: 0, y: 0, width: 100, height: 100, rotation: 30 }]),
    );
    const places = [
      [50, 50],
      [70, 40],
      [60, 80],
    ] as const;
    for (const [x, y] of places) pen.click(x, y);
    const { id } = pen.state() as { id: string };
    expect(pen.elements().get(id)!.parentId).toBe("frame");
    const points = pointsOnPage(treeOf(pen.elements()), id);
    places.forEach(([x, y], index) => expectAt(points[index], x, y));
  });

  it("stays where it is drawn over a frame that lays out what it holds", () => {
    const size = { x: 0, y: 0, width: 400, height: 300 };
    const column = { layout: { mode: "column", paddingTop: 16, paddingLeft: 16 } };
    const box: Drawn = ["box", "inner", "rectangle", { x: 0, y: 0, width: 50, height: 50 }];
    const drawnIn = (
      clicks: ReadonlyArray<readonly [number, number]>,
      outer: DesignProps,
      inner: DesignProps,
    ) => {
      const pen = hand(
        fileOf(
          ["outer", "page", "frame", { ...size, ...outer }],
          ["inner", "outer", "frame", { ...size, ...inner }],
          box,
        ),
      );
      for (const [x, y] of clicks) pen.click(x, y);
      const made = [...pen.elements().values()].find(({ type }) => type === "path")!;
      const tree = treeOf(pen.elements());
      const { path } = pathShape(made);
      // In front of the frame it is over.
      const beside = tree.nodes.get(made.parentId!)?.children ?? tree.top;
      expect(beside.at(-1)?.element.id).toBe(made.id);
      return {
        holder: made.parentId,
        points: pointsOnPage(tree, made.id),
        closed: path[0]!.closed,
        state: pen.state()?.type,
      };
    };
    const suites = [
      // A double click ends it.
      [
        [100, 100],
        [200, 100],
        [200, 100],
      ],
      // The first point closes it.
      [
        [100, 100],
        [200, 100],
        [200, 200],
        [100, 100],
      ],
    ] as const;
    for (const clicks of suites) {
      const free = drawnIn(clicks, {}, {});
      expect(free).toMatchObject({ holder: "inner", state: "edit" });
      expect(free.points).toHaveLength(clicks.length - 1);
      expect(drawnIn(clicks, {}, column)).toEqual({ ...free, holder: "outer" });
      expect(drawnIn(clicks, column, column)).toEqual({ ...free, holder: "page" });
    }
  });

  it("ends when its frame begins to lay out what it holds", () => {
    const frame = (more: DesignProps): Drawn => [
      "frame",
      "page",
      "frame",
      { x: 0, y: 0, width: 400, height: 300, ...more },
    ];
    const path: Drawn = ["path", "frame", "path", { x: 100, y: 100, data: "M0,0L100,0" }];
    const [free, auto] = [{}, { layout: { mode: "column" } }].map((more) =>
      treeOf(fileOf(frame(more), path)),
    );
    const draw: PenState = { type: "draw", id: "path" };
    expect(penStateIn(free!, draw, ["path"], "pen")).toBe(draw);
    expect(penStateIn(auto!, draw, ["path"], "pen")).toBeNull();
    const press = penPress(free!, draw, aim(200, 200), { zoom: 1, isMouse: true, newId: "new" })!;
    expect(press(free!, aim(200, 200), true)).not.toBeNull();
    expect(press(auto!, aim(200, 200), true)).toBeNull();
  });

  it("goes straight or slanted with Shift, and in small steps up close", () => {
    const pen = hand(fileOf(), null, 16);
    pen.click(1.234, 1);
    pen.pull(aim(5.32, 1.4, { shift: true }), aim(5.32, 1.4), true);
    const { id } = pen.state() as { id: string };
    const points = pointsOnPage(treeOf(pen.elements()), id);
    expectAt(points[0], 1.2, 1);
    expectAt(points[1], 5.3, 1);
  });
});

/** A curve in a frame that is turned, in a group that is turned: made by a bot, on any place. */
const turned: ReadonlyArray<Drawn> = [
  ["frame", "page", "frame", { x: 40, y: 20, width: 300, height: 200, rotation: 25 }],
  ["group", "frame", "group", { x: 30, y: 30, width: 120, height: 80, rotation: -70 }],
  [
    "path",
    "group",
    "path",
    {
      x: 7.5,
      y: 3,
      width: 24,
      height: 24,
      rotation: 10,
      data: "M2,20C2,4 10,4 12,12C14,20 22,20 22,4",
    },
  ],
];

describe("the points of a path under the pointer", () => {
  it.each([0.1, 0.5, 1, 3, 8, 32])("are found where they are seen, at a zoom of %s", (zoom) => {
    // As large on screen at each zoom, so the points stand as far apart.
    const size = 8 / zoom;
    const file = fileOf(...turned.slice(0, 2), [
      "path",
      "group",
      "path",
      {
        x: 1,
        y: 1,
        width: 20 * size,
        height: 20 * size,
        rotation: 10,
        data: `M0,0C0,${10 * size} ${10 * size},${10 * size} ${10 * size},0L${20 * size},${20 * size}`,
      },
    ]);
    const tree = treeOf(file);
    const { path } = penPathOnPage(tree, editing(file, "path", 1));
    const points = path[0]!.points;
    // Seven pixels away is still on it.
    for (const [index, point] of points.entries()) {
      const press = (away: number) =>
        penPress(tree, editing(file, "path"), aim(point.x, point.y - away / zoom), {
          zoom,
          isMouse: true,
          newId: "new",
        })?.(tree, aim(point.x, point.y), true)?.state;
      expect(press(7)).toMatchObject({ point: { subpath: 0, index } });
    }
    const handle = points[1]!.in!;
    const hover = (x: number, y: number) =>
      penHover(tree, editing(file, "path", 1), aim(x, y), { zoom, isMouse: true });
    expectAt(hover(handle.x + 5 / zoom, handle.y).mark, handle.x, handle.y);
    const far = Math.min(...points.map(({ x }) => x)) - 9 / zoom;
    expect(hover(far - 100 / zoom, handle.y).mark).toBeNull();
    // On the curve between two points, a new one.
    const [line] = designCurves(path[0]!).slice(1);
    const middle = { x: (line!.from.x + line!.to.x) / 2, y: (line!.from.y + line!.to.y) / 2 };
    expect(hover(middle.x, middle.y).isNew).toBe(true);
  });

  it.each([
    [true, 7, 9],
    [false, 17, 19],
  ])("are taken from further by a finger (mouse: %s)", (isMouse, near, far) => {
    const file = fileOf([
      "path",
      "page",
      "path",
      { x: 0, y: 0, width: 100, height: 100, data: "M0,0L100,0L100,100" },
    ]);
    const mark = (away: number) =>
      penHover(treeOf(file), editing(file, "path"), aim(-away / 2, 0), { zoom: 2, isMouse }).mark;
    expect(mark(near)).toEqual(expect.objectContaining({ x: 0, y: 0 }));
    expect(mark(far)).toBeNull();
  });

  it("go where they are dragged, and nothing else moves", () => {
    const file = fileOf(...turned);
    const before = pointsOnPage(treeOf(file), "path");
    const pen = hand(file, editing(file, "path"));
    const { x, y } = before[1]!;
    pen.drag([x + 1, y], [x + 21, y + 30]);
    const after = pointsOnPage(treeOf(pen.elements()), "path");
    expectAt(after[1], Math.round(x + 20), Math.round(y + 30));
    for (const index of [0, 2]) expectAt(after[index], before[index]!.x, before[index]!.y);
    expect(pen.batches).toHaveLength(1);
    expect(pen.state()).toMatchObject({
      point: { subpath: 0, index: 1 },
      data: pen.props("path").data,
    });
  });

  it("come one more by a click on the curve, and by a drag from it", () => {
    const file = fileOf([
      "path",
      "page",
      "path",
      { x: 100, y: 100, data: "M0,0C0,40 100,40 100,0" },
    ]);
    const pen = hand(file, editing(file, "path"));
    pen.click(150, 131);
    expect(pen.props("path")).toMatchObject({ x: 100, y: 100, width: 100, height: 30 });
    expect(pen.props("path").data).toBe("M0,0C0,20 25,30 50,30C75,30 100,20 100,0");
    pen.drag([100.5, 101], [100.5, 101]);
    pen.drag([190, 118], [220, 118]);
    expect(pointsOnPage(treeOf(pen.elements()), "path")).toHaveLength(4);
  });

  it("keep one handle still when they are freed", () => {
    const data = "M0,0C10,0 20,20 30,20C40,20 50,0 60,0";
    const file = fileOf(["path", "page", "path", { x: 0, y: 0, width: 60, height: 20, data }]);
    const equal = hand(file, editing(file, "path", 1));
    equal.drag([40, 20], [40, 30]);
    const freed = hand(file, { ...editing(file, "path", 1), isFreed: true } as PenState);
    freed.drag([40, 20], [40, 30]);
    const handles = (pen: typeof equal) => {
      const [, point] = pathShape(pen.elements().get("path")!).path[0]!.points;
      return [point!.in!.y - point!.y, point!.out!.y - point!.y];
    };
    expect(handles(equal)).toEqual([-10, 10]);
    expect(handles(freed)).toEqual([0, 10]);
  });

  it("are not put over what someone else drew meanwhile", () => {
    const file = fileOf(["path", "page", "path", { x: 0, y: 0, data: "M0,0L50,50" }]);
    const press = penPress(treeOf(file), editing(file, "path"), aim(50, 50), {
      zoom: 1,
      isMouse: true,
      newId: "new",
    })!;
    const other = fileOf(["path", "page", "path", { x: 0, y: 0, data: "M0,0L50,40" }]);
    expect(press(treeOf(other), aim(60, 60), false)).toBeNull();
    // Moved only, it is corrected where it is now.
    const moved = fileOf(["path", "page", "path", { x: 100, y: 0, data: "M0,0L50,50" }]);
    const step = press(treeOf(moved), aim(60, 60), false)!;
    const after = treeOf(withDesignOperations(moved, step.operations));
    expectAt(pointsOnPage(after, "path")[1], 160, 60);
  });

  it("change where a frame lays the path out, without a place of its own", () => {
    const file = fileOf(
      [
        "frame",
        "page",
        "frame",
        { x: 0, y: 0, width: 400, height: 100, layout: { mode: "row", gap: 10 } },
      ],
      ["box", "frame", "rectangle", { x: 0, y: 0, width: 50, height: 50 }],
      ["path", "frame", "path", { x: 7, y: 7, width: 50, height: 50, data: "M0,0L50,50" }],
    );
    const [first, last] = pointsOnPage(treeOf(file), "path");
    expect(first).toMatchObject({ x: 60 });
    const pen = hand(file, editing(file, "path"));
    pen.drag([last!.x, last!.y], [last!.x + 20, last!.y + 10]);
    expect(pen.props("path")).toMatchObject({ x: 7, y: 7, width: 70, data: "M0,0L70,60" });
    expectAt(pointsOnPage(treeOf(pen.elements()), "path")[1], last!.x + 20, last!.y + 10);
  });

  it.each(["path", "group", "frame"])("stay when the %s was locked meanwhile", (locked) => {
    const inside = (isLocked: boolean) => {
      const more = (id: string) => (isLocked && id === locked ? { locked: true } : {});
      return fileOf(
        ["frame", "page", "frame", { x: 0, y: 0, width: 200, height: 200, ...more("frame") }],
        ["group", "frame", "group", more("group")],
        ["path", "group", "path", { x: 0, y: 0, data: "M0,0L50,50L90,0", ...more("path") }],
      );
    };
    const before = inside(false);
    const states: ReadonlyArray<PenState> = [editing(before, "path"), { type: "draw", id: "path" }];
    for (const state of states) {
      const from = state.type === "edit" ? aim(50, 50) : aim(120, 60);
      const press = penPress(treeOf(before), state, from, {
        zoom: 1,
        isMouse: true,
        newId: "new",
      })!;
      expect(press(treeOf(before), aim(60, 80), false)).not.toBeNull();
      expect(press(treeOf(inside(true)), aim(60, 80), false)).toBeNull();
    }
  });
});

describe("penStateIn", () => {
  const file = fileOf(["path", "page", "path", { x: 0, y: 0, data: "M0,0L50,50L90,0" }]);
  it("lets go of a path that is left, locked, gone or closed", () => {
    const tree = treeOf(file);
    const draw: PenState = { type: "draw", id: "path" };
    const edit = editing(file, "path", 1);
    expect(penStateIn(tree, draw, ["path"], "pen")).toBe(draw);
    expect(penStateIn(tree, edit, ["path"], "select")).toBe(edit);
    expect(penStateIn(tree, edit, ["path"], "hand")).toBe(edit);
    expect(penStateIn(tree, draw, ["path"], "select")).toBeNull();
    expect(penStateIn(tree, edit, ["path"], "rectangle")).toBeNull();
    expect(penStateIn(tree, edit, [], "select")).toBeNull();
    expect(penStateIn(treeOf(fileOf()), edit, ["path"], "select")).toBeNull();
    const locked = fileOf(["path", "page", "path", { data: "M0,0L50,50L90,0", locked: true }]);
    expect(penStateIn(treeOf(locked), edit, ["path"], "select")).toBeNull();
    const closed = fileOf(["path", "page", "path", { data: "M0,0L50,50L90,0Z" }]);
    expect(penStateIn(treeOf(closed), draw, ["path"], "pen")).toBeNull();
  });

  it("leaves a first point on its page", () => {
    const pen = hand(fileOf());
    pen.click(10, 10);
    const state = pen.state();
    const other = { ...treeOf(fileOf()), page: "other" };
    expect(penStateIn(treeOf(fileOf()), state, [], "pen")).toBe(state);
    expect(penStateIn(other, state, [], "pen")).toBeNull();
    // Nor does a second point go to a page that came during its press.
    const press = penPress(treeOf(fileOf()), state, aim(50, 50), {
      zoom: 1,
      isMouse: true,
      newId: "new",
    })!;
    expect(press(other, aim(50, 50), true)).toBeNull();
  });

  it("keeps the chosen point through an undo, not among other points", () => {
    const edit = editing(file, "path", 1);
    const moved = fileOf(["path", "page", "path", { data: "M0,0L40,50L90,0" }]);
    const state = penStateIn(treeOf(moved), edit, ["path"], "select");
    expect(state).toMatchObject({ point: { index: 1 }, data: "M0,0L40,50L90,0" });
    expect(penStateIn(treeOf(moved), state, ["path"], "select")).toBe(state);
    const fewer = fileOf(["path", "page", "path", { data: "M0,0L90,0" }]);
    expect(penStateIn(treeOf(fewer), edit, ["path"], "select")).toMatchObject({ point: null });
  });
});

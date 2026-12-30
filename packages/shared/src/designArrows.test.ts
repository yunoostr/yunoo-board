import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type DesignArrowBox, isInDesignFlow, lineTarget, routeLine } from "./designArrows.ts";
import { detachedCopy, expandDesignCopies } from "./designCopies.ts";
import { designFormatOf, drawnDesign } from "./designLibrary.ts";

const element = (
  id: string,
  type: string,
  parentId: string | null,
  props: DesignProps = {},
): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: "a0",
  type,
  version: 1,
  props,
});
const file = (...elements: ReadonlyArray<DesignElement>) =>
  new Map<string, DesignElement>(elements.map((each) => [each.id, each]));

const box = (
  x: number,
  y: number,
  width: number,
  height: number,
  more: Partial<DesignArrowBox> = {},
): DesignArrowBox => ({
  middle: { x: x + width / 2, y: y + height / 2 },
  angle: 0,
  width,
  height,
  isRound: false,
  ...more,
});
const ends = (
  from: Parameters<typeof routeLine>[0],
  to: Parameters<typeof routeLine>[1],
  isCurved = false,
  gaps = { start: false, end: false },
) => {
  const route = routeLine(from, to, isCurved, gaps);
  const rounded = ({ x, y }: { x: number; y: number }) => [
    Math.round(x * 100) / 100 + 0,
    Math.round(y * 100) / 100 + 0,
  ];
  return {
    from: rounded(route.start),
    to: rounded(route.end),
    out: rounded(route.startHandle),
    into: rounded(route.endHandle),
  };
};

describe("routeLine", () => {
  const left = box(0, 0, 100, 60);

  it("goes level or upright between boxes that face each other", () => {
    expect(ends(left, box(200, 10, 100, 60))).toMatchObject({ from: [100, 35], to: [200, 35] });
    expect(ends(left, box(10, 200, 100, 60))).toMatchObject({ from: [55, 60], to: [55, 200] });
    // The other way round, it leaves by the other side.
    expect(ends(box(200, 0, 100, 60), left)).toMatchObject({ from: [200, 30], to: [100, 30] });
  });

  it("goes from middle to middle between boxes that do not, and stops at each edge", () => {
    expect(ends(box(0, 0, 100, 100), box(300, 300, 100, 100))).toMatchObject({
      from: [100, 100],
      to: [300, 300],
    });
  });

  it("stops at the edge of an ellipse and of a turned box", () => {
    const round = box(200, 0, 60, 60, { isRound: true });
    expect(ends(box(0, 0, 60, 60, { isRound: true }), round)).toMatchObject({
      from: [60, 30],
      to: [200, 30],
    });
    // A square turned by 45 degrees has a corner towards the other.
    const { to } = ends(box(0, 0, 60, 60), box(200, 0, 60, 60, { angle: 45 }));
    expect(to[0]).toBeCloseTo(230 - 30 * Math.SQRT2, 1);
  });

  it("leaves some room before a box that its head points at, and none before a point", () => {
    const heads = { start: false, end: true };
    expect(ends(left, box(200, 0, 100, 60), false, heads).to).toEqual([196, 30]);
    expect(ends(left, { x: 200, y: 30 }, false, heads).to).toEqual([200, 30]);
  });

  it.each([false, true])(
    "is somewhere whatever the places of its boxes, curved: %s",
    (isCurved) => {
      const places = [
        left,
        // One on the other, one in the other, side against side, and boxes of no size.
        box(0, 0, 100, 60),
        box(40, 20, 100, 60),
        box(20, 20, 10, 10),
        box(100, 0, 100, 60),
        box(0, 0, 0, 0),
        box(50, 30, 0, 0, { isRound: true }),
        { x: 50, y: 30 },
      ];
      const heads = { start: true, end: true };
      for (const from of places) {
        for (const to of places) {
          for (const spot of Object.values(routeLine(from, to, isCurved, heads))) {
            expect([Number.isFinite(spot.x), Number.isFinite(spot.y)]).toEqual([true, true]);
          }
        }
      }
      expect(ends(left, left, isCurved, heads)).toMatchObject({ from: [50, 30], to: [50, 30] });
    },
  );

  it("bends out of the sides of its boxes", () => {
    const across = ends(left, box(300, 200, 100, 60), true);
    // Down from the upper one, and into the side of the other.
    expect([across.from, across.to]).toEqual([
      [50, 60],
      [300, 230],
    ]);
    expect(across.out[0]).toBe(50);
    expect(across.out[1]).toBeGreaterThan(60);
    expect(across.into[1]).toBe(230);
    expect(across.into[0]).toBeLessThan(300);
  });
});

describe("lineTarget", () => {
  const all = file(
    element("page", "page", null),
    element("other", "page", null),
    element("frame", "frame", "page"),
    element("box", "rectangle", "frame"),
    element("far", "rectangle", "other"),
    element("line", "line", "frame"),
  );
  const target = (to: string) =>
    lineTarget((id) => all.get(id), element("arrow", "line", "frame", { to }), "to")?.id ?? null;

  it("is an element of the same page, and no other line, page or holder of the line", () => {
    expect(target("box")).toBe("box");
    expect(["far", "line", "page", "frame", "gone"].map(target)).toEqual(Array(5).fill(null));
  });
});

it("needs the newest format for notes and lines that are worked out, and no other", () => {
  expect(designFormatOf("text", { note: "#f6d978" })).toBe(5);
  expect(designFormatOf("line", { to: "box" })).toBe(5);
  expect(designFormatOf("line", { curved: true })).toBe(5);
  expect(designFormatOf("line", { end: "arrow" })).toBe(1);
  expect(designFormatOf("text", {})).toBe(1);
  expect(designFormatOf("combination", { operation: "unite" })).toBe(4);
});

it("takes no place in a frame that lays out what it holds", () => {
  expect(isInDesignFlow(element("a", "line", "frame", { from: "box" }))).toBe(false);
  expect(isInDesignFlow(element("a", "line", "frame"))).toBe(true);
});

describe("in a component", () => {
  const page = element("page", "page", null);
  const flow = [
    element("flow", "frame", "page", { role: "component", width: 300, height: 100 }),
    element("one", "rectangle", "flow", { width: 50, height: 50 }),
    element("two", "rectangle", "flow", { width: 50, height: 50, part: "second" }),
    element("arrow", "line", "flow", { from: "one", to: "two" }),
    element("loose", "line", "flow", { from: "one", to: "outside", width: 10 }),
    element("outside", "rectangle", "page", { width: 50, height: 50 }),
  ];

  it("hangs on the parts of the same copy, and on nothing outside of it", () => {
    const all = file(
      page,
      ...flow,
      element("copy", "instance", "page", { component: "flow" }),
      element("panel", "frame", "page", { role: "component" }),
      element("inner", "instance", "panel", { component: "flow" }),
      element("outer", "instance", "page", { component: "panel" }),
    );
    const seen = expandDesignCopies(all);
    expect(seen.get("copy/arrow")!.props).toMatchObject({ from: "copy/one", to: "copy/second" });
    expect(seen.get("copy/loose")!.props).toEqual({ from: "copy/one", width: 10 });
    const nested = [...seen.keys()].find((id) => id.startsWith("outer/") && id.endsWith("arrow"))!;
    const { from, to } = seen.get(nested)!.props;
    expect([seen.has(String(from)), seen.has(String(to))]).toEqual([true, true]);
    expect(String(from).startsWith("outer/")).toBe(true);

    // An app that knows no copy sees each part under another id, the same in both places.
    const drawn = file(...drawnDesign(all, 7));
    const arrows = [...drawn.values()].filter(({ props }) => props.from !== undefined);
    expect(arrows).not.toHaveLength(0);
    for (const { props } of arrows) expect(drawn.has(String(props.from))).toBe(true);
  });

  it("hangs on what the copy becomes once it is detached", () => {
    const copy = element("copy", "instance", "page", { component: "flow" });
    const made = detachedCopy(file(page, ...flow, copy), copy, (path) =>
      DesignElementId.make(path === "." ? "copy" : `new-${path}`),
    );
    const arrow = made.find(({ id }) => id === "new-arrow")!;
    expect(arrow.props).toMatchObject({ from: "new-one", to: "new-second" });
  });
});

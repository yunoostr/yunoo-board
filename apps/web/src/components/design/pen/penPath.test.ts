import {
  curveAt,
  designCurves,
  type DesignPath,
  designPathFromSvg,
  writeDesignPath,
} from "@yunoo/shared/designPath";
import { describe, expect, it } from "vite-plus/test";

import { nearestOnPath } from "./pathShape";
import {
  isEnd,
  kindOf,
  middleAfter,
  movedHandle,
  movedPoint,
  type PenKind,
  penTargetAt,
  withClosed,
  withKind,
  withLoop,
  withNext,
  withoutPoint,
  withPointOn,
} from "./penPath";

const pathOf = (d: string): DesignPath => designPathFromSvg(d)!;
const at = (index: number, subpath = 0) => ({ subpath, index });
/** How far the places of one path are from another, at most. */
const apart = (path: DesignPath, other: DesignPath) =>
  Math.max(
    ...designCurves(path[0]!).flatMap((curve) =>
      Array.from({ length: 21 }, (_, step) => {
        const near = nearestOnPath(other, curveAt(curve, step / 20), 1000);
        return near?.distance ?? Number.POSITIVE_INFINITY;
      }),
    ),
  );

describe("a point added on a curve", () => {
  const cases = [
    ["a curve", "M0,0C0,40 100,40 100,0", { index: 0, share: 0.3 }],
    ["a curve with one handle", "M0,0C0,0 80,60 100,0", { index: 0, share: 0.8 }],
    ["the curve that closes a part", "M0,0L50,0C90,30 10,70 0,0Z", { index: 1, share: 0.5 }],
    ["a straight side", "M0,0L10,0L10,10Z", { index: 2, share: 0.25 }],
  ] as const;
  it.each(cases)("leaves %s as it is drawn", (_, d, cut) => {
    const before = pathOf(d);
    const { path, point } = withPointOn(before, { subpath: 0, ...cut });
    expect(point).toEqual(at(cut.index + 1));
    expect(path[0]!.points).toHaveLength(before[0]!.points.length + 1);
    expect(apart(path, before)).toBeLessThan(1e-5);
    expect(apart(before, path)).toBeLessThan(1e-5);
  });

  it("goes in the middle of what follows a point, or of what ends there", () => {
    const path = pathOf("M0,0L10,0L10,10");
    expect(middleAfter(path, at(0))).toMatchObject({ index: 0, share: 0.5 });
    expect(middleAfter(path, at(2))).toMatchObject({ index: 1, share: 0.5 });
    expect(middleAfter(withClosed(path, 0, true), at(2))).toMatchObject({ index: 2 });
  });
});

describe("the handles of a point", () => {
  const wave = "M0,0C10,0 20,20 30,20C40,20 50,0 60,0";
  const kindAt = (path: DesignPath, index: number) => kindOf(path[0]!.points[index]!);

  it("go along with their point", () => {
    expect(writeDesignPath(movedPoint(pathOf(wave), at(1), { x: 5, y: -5 }))).toBe(
      "M0,0C10,0 25,15 35,15C45,15 50,0 60,0",
    );
  });

  it("mirror each other while they are equal", () => {
    const equal = movedHandle(pathOf(wave), at(1), "out", { x: 30, y: 30 }, true);
    expect(writeDesignPath(equal)).toBe("M0,0C10,0 30,10 30,20C30,30 50,0 60,0");
    const free = movedHandle(pathOf(wave), at(1), "out", { x: 30, y: 30 }, false);
    expect(writeDesignPath(free)).toBe("M0,0C10,0 20,20 30,20C30,30 50,0 60,0");
    expect([kindAt(equal, 1), kindAt(free, 1)]).toEqual(["equal", "free"]);
  });

  const corner = "M0,0L30,0L30,60";
  it.each([
    ["a corner", corner, "equal", "equal"],
    ["a corner", corner, "free", "free"],
    ["a curve", wave, "corner", "corner"],
    ["uneven handles", "M0,0C0,0 20,0 30,0C70,0 60,30 60,60", "equal", "equal"],
    ["one handle", "M0,0C0,0 20,5 30,0L60,0", "equal", "equal"],
    ["a line that comes back", "M0,0L30,0L0,0", "equal", "equal"],
  ] as const)("make %s (%s) %s", (_, d, kind: PenKind, expected) => {
    const before = pathOf(d);
    const after = withKind(before, at(1), kind);
    expect(kindAt(after, 1)).toBe(expected);
    const { x, y } = after[0]!.points[1]!;
    expect({ x, y }).toMatchObject({ x: before[0]!.points[1]!.x, y: before[0]!.points[1]!.y });
  });

  it("are one at most at the end of an open part", () => {
    const path = pathOf(corner);
    expect([0, 1, 2].map((index) => isEnd(path, at(index)))).toEqual([true, false, true]);
    const [first] = withKind(path, at(0), "free")[0]!.points;
    expect(first).toMatchObject({ in: null, out: { x: 10, y: 0 } });
  });

  it("stay as they are between two points at the same place", () => {
    const path = pathOf("M0,0L5,5L5,5L5,5L9,0");
    expect(withKind(path, at(2), "equal")).toEqual(path);
    expect(withKind(path, at(2), "free")).toEqual(path);
  });
});

describe("the points of a path", () => {
  it("go one by one, and with the last but one, their part", () => {
    const two = pathOf("M0,0L10,0L10,10ZM2,2L4,4");
    expect(writeDesignPath(withoutPoint(two, at(1)))).toBe("M0,0L10,10ZM2,2L4,4");
    expect(writeDesignPath(withoutPoint(two, at(0, 1)))).toBe("M0,0L10,0L10,10Z");
    expect(withoutPoint(pathOf("M0,0L10,0"), at(0))).toEqual([]);
  });

  it("are drawn on from a curve, and closed by one", () => {
    const start: DesignPath = [
      { closed: false, points: [{ x: 0, y: 0, in: null, out: { x: 0, y: -10 } }] },
    ];
    // As it is read again: the handle that draws nothing is not kept.
    const one = pathOf(writeDesignPath(withNext(start, { x: 20, y: 0 }, { x: 20, y: 10 })));
    expect(writeDesignPath(one)).toBe("M0,0C0,-10 20,-10 20,0");
    const next = withNext(one, { x: 40, y: 0 }, null);
    expect(writeDesignPath(next)).toBe("M0,0C0,-10 20,-10 20,0C20,10 40,0 40,0");
    expect(writeDesignPath(withLoop(one, null))).toBe("M0,0C0,-10 20,-10 20,0C20,10 0,10 0,0Z");
  });

  it("open and close with a straight side", () => {
    const closed = withClosed(pathOf("M0,0L10,0L10,10"), 0, true);
    expect(writeDesignPath(closed)).toBe("M0,0L10,0L10,10Z");
    expect(writeDesignPath(withClosed(pathOf("M0,0L9,0C9,9 0,9 0,0Z"), 0, false))).toBe("M0,0L9,0");
  });
});

describe("penTargetAt", () => {
  const path = pathOf("M0,0C0,40 100,40 100,0L100,-50");
  it("takes the closest, a point before what lies under it", () => {
    expect(penTargetAt(path, { x: 1, y: 1 }, 8, null)).toEqual({ type: "point", ...at(0) });
    // A handle counts only for the chosen point.
    expect(penTargetAt(path, { x: 1, y: 40 }, 8, null)).toBeNull();
    expect(penTargetAt(path, { x: 1, y: 40 }, 8, at(0))).toMatchObject({
      type: "handle",
      side: "out",
    });
    expect(penTargetAt(path, { x: 50, y: 32 }, 8, at(0))).toMatchObject({
      type: "curve",
      index: 0,
    });
    expect(penTargetAt(path, { x: 50, y: 0 }, 8, at(0))).toBeNull();
  });

  it("takes the chosen one of two points at the same place", () => {
    const both = pathOf("M0,0L10,0ZM0,0L0,10Z");
    expect(penTargetAt(both, { x: 0, y: 1 }, 8, at(0, 1))).toMatchObject(at(0, 1));
    expect(penTargetAt(both, { x: 0, y: 1 }, 8, at(0, 0))).toMatchObject(at(0, 0));
  });
});

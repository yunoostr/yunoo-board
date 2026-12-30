import { describe, expect, it } from "vite-plus/test";

import {
  curveAt,
  type DesignPath,
  designCurves,
  designPathBounds,
  designPathFromSvg,
  fittedDesignPath,
  mapDesignPath,
  readDesignPath,
  writeDesignPath,
} from "./designPath.ts";

const pathOf = (d: string): DesignPath => {
  const path = designPathFromSvg(d);
  if (path === null) throw new Error(`Not a path: ${d}`);
  return path;
};
const plain = (d: string) => writeDesignPath(pathOf(d));

describe("designPathFromSvg", () => {
  it.each([
    ["lines written short", "M1 2 3 4 5 6", "M1,2L3,4L5,6"],
    ["relative lines", "m10 10h5v5h-5z", "M10,10L15,10L15,15L10,15Z"],
    ["what follows a relative move", "m1 1 2 2 2 2", "M1,1L3,3L5,5"],
    ["numbers that touch", "M.5.5-1-1", "M0.5,0.5L-1,-1"],
    ["powers of ten", "M1e1 2E0L1.5e-1,0", "M10,2L0.15,0"],
    [
      "a mirrored handle",
      "M0 0C0 10 10 10 10 0S20-10 20 0",
      "M0,0C0,10 10,10 10,0C10,-10 20,-10 20,0",
    ],
    ["a mirror with nothing to mirror", "M0 0S10 10 20 0", "M0,0C0,0 10,10 20,0"],
    ["quadratic curves", "M0 0Q15 30 30 0T60 0", "M0,0C10,20 20,20 30,0C40,-20 50,-20 60,0"],
    ["a hole", "M0 0H9V9H0ZM3 3V6H6V3Z", "M0,0L9,0L9,9L0,9ZM3,3L3,6L6,6L6,3Z"],
    ["a part after a close", "M5 5h5v5zl-5 0", "M5,5L10,5L10,10ZM5,5L0,5"],
    ["a start that is written twice", "M0 0L9 0L9 9L0 0Z", "M0,0L9,0L9,9Z"],
    ["a flat arc", "M0 0A0 5 0 0 1 10 0", "M0,0L10,0"],
    ["nothing", " ", ""],
  ])("reads %s", (_, d, expected) => {
    expect(plain(d)).toBe(expected);
    expect(readDesignPath(expected)).not.toBeNull();
  });

  it("reads arcs, with flags that touch what follows", () => {
    const circle = pathOf("M12 2a10 10 0 1 0 0 20a10 10 0 100-20z");
    expect(circle).toHaveLength(1);
    expect(circle[0]!.closed).toBe(true);
    for (const curve of designCurves(circle[0]!)) {
      for (const share of [0, 0.2, 0.5, 0.9]) {
        const { x, y } = curveAt(curve, share);
        expect(Math.hypot(x - 12, y - 12)).toBeCloseTo(10, 2);
      }
    }
    // A whole circle in one arc, which ends right beside its start.
    const whole = "M12 2a10 10 0 1 1 -0.0001 0z";
    expect(designPathBounds(readDesignPath(plain(whole))!)!.width).toBeCloseTo(20, 2);
    const [, hole] = pathOf("M0 0h24v24H0zM12 2a10 10 0 1 0 .0001 0z");
    expect(designPathBounds([hole!])!.height).toBeCloseTo(20, 2);
    expect(plain("M5 5A3 3 0 1 1 5 5L9 5")).toBe("M5,5L9,5");
    // The short way and the long way round, on either side.
    const turnedBy = (flags: string) => designPathBounds(pathOf(`M0 0A5 5 0 ${flags} 5 5`))!;
    expect(turnedBy("0 1")).toMatchObject({ width: 5, height: 5 });
    expect(turnedBy("1 1").width).toBeCloseTo(10, 2);
    // Too small to reach, it grows.
    expect(designPathBounds(pathOf("M0 0A1 1 0 0 1 10 0"))!.height).toBeCloseTo(5, 2);
    // A tilted ellipse.
    expect(designPathBounds(pathOf("M0 0A10 5 90 0 1 0 20"))!.width).toBeCloseTo(5, 2);
  });

  it.each(["L1 1", "M1", "M0 0C1 1 2 2", "M0 0X1 1", "M0 0L1 1<", "M0 0A5 5 0 2 1 1 1", "M0 0Z5"])(
    "does not read %s",
    (d) => {
      expect(designPathFromSvg(d)).toBeNull();
    },
  );

  // One that starts over at each character would run out of time.
  it("reads a long text once", () => {
    expect(designPathFromSvg(`M0 0${" ".repeat(200_000)}x`)).toBeNull();
    expect(designPathFromSvg(`M${"1".repeat(200_000)}`)).toBeNull();
  });
});

describe("a path of a design", () => {
  const drop =
    "M12,2C12,2 4,10 4,15C4,19.418 7.582,22 12,22C16.418,22 20,19.418 20,15C20,10 12,2 12,2Z";

  it("comes back the same once written", () => {
    expect(plain(drop)).toBe(drop);
    const loop = "M0,0C10,0 10,10 0,0Z";
    expect(plain(loop)).toBe(loop);
    expect(plain("M-0.0001 5L1.23456 5")).toBe("M0,5L1.235,5");
  });

  it("takes only its own way of writing from a file", () => {
    expect(readDesignPath("M0 0 10 10")).toEqual(pathOf("M0,0L10,10"));
    expect(readDesignPath("m0 0h5")).toBeNull();
    expect(readDesignPath("M0 0H5")).toBeNull();
  });

  it("covers what its curves reach, not their handles", () => {
    expect(designPathBounds(pathOf("M0 0C0 40 100 40 100 0"))).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 30,
    });
    expect(designPathBounds([])).toBeNull();
  });

  it("goes into the box of its curves without moving, turned or not", () => {
    const box = { x: 100, y: 50, width: 40, height: 40, rotation: 30 };
    const onPage = (at: typeof box, { x, y }: { x: number; y: number }) => {
      const angle = (at.rotation * Math.PI) / 180;
      const off = { x: x - at.width / 2, y: y - at.height / 2 };
      return {
        x: at.x + at.width / 2 + off.x * Math.cos(angle) - off.y * Math.sin(angle),
        y: at.y + at.height / 2 + off.x * Math.sin(angle) + off.y * Math.cos(angle),
      };
    };
    const path = pathOf(drop);
    for (const rotation of [0, 30, 200]) {
      const from = { ...box, rotation };
      const { data, ...fitted } = fittedDesignPath(path, from);
      expect(fitted).toMatchObject({ width: 16, height: 20 });
      const after = pathOf(data);
      path[0]!.points.forEach((point, index) => {
        const was = onPage(from, point);
        const is = onPage({ ...fitted, rotation }, after[0]!.points[index]!);
        expect(is.x).toBeCloseTo(was.x, 2);
        expect(is.y).toBeCloseTo(was.y, 2);
      });
    }
    // Without a size, its places count from the corner it is given.
    expect(fittedDesignPath(path, { x: 10, y: 10 })).toMatchObject({ x: 14, y: 12 });
    expect(fittedDesignPath(path, { x: 10, y: 10, rotation: 90 })).toMatchObject({ x: 14, y: 12 });
  });

  it("does not drift when it is fitted again and again", () => {
    let box = { x: 3.123, y: 4.567, width: 24, height: 24, rotation: 0 };
    let data = drop;
    const first = fittedDesignPath(pathOf(data), box);
    for (let time = 0; time < 50; time++) {
      const { data: next, ...fitted } = fittedDesignPath(pathOf(data), box);
      box = { ...fitted, rotation: 0 };
      data = next;
    }
    expect({ ...box, data }).toEqual({ ...first, rotation: 0 });
  });

  it("scales with its handles", () => {
    const scaled = mapDesignPath(pathOf("M0 0C0 1 1 1 2 0Z"), ({ x, y }) => ({
      x: 2 * x,
      y: 3 * y,
    }));
    expect(writeDesignPath(scaled)).toBe("M0,0C0,3 2,3 4,0Z");
  });
});

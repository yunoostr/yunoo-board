import { type DesignPath, designPathFromSvg } from "@yunoo/shared/designPath";
import { describe, expect, it } from "vite-plus/test";

import { fileOf, treeOf } from "../../../../test/designFile";
import { nodesAt } from "../designTree";
import { isInPath, nearestOnPath } from "./pathShape";

const pathOf = (d: string): DesignPath => designPathFromSvg(d)!;
const RING =
  "M0,10C0,4.477 4.477,0 10,0C15.523,0 20,4.477 20,10C20,15.523 15.523,20 10,20C4.477,20 0,15.523 0,10Z";
const HOLE = "M6,6L14,6L14,14L6,14Z";
const fills = { base: { order: "a0", kind: "solid", color: "#000000" } };

describe("isInPath", () => {
  it("leaves a hole out, by the rule of the fill", () => {
    const path = pathOf(`${RING}${HOLE}`);
    expect(isInPath(path, "evenodd", { x: 3, y: 10 })).toBe(true);
    expect(isInPath(path, "evenodd", { x: 10, y: 10 })).toBe(false);
    // Both parts turn the same way, so the other rule fills it.
    expect(isInPath(path, "nonzero", { x: 10, y: 10 })).toBe(true);
    expect(isInPath(pathOf(`${RING}M6,6L6,14L14,14L14,6Z`), "nonzero", { x: 10, y: 10 })).toBe(
      false,
    );
    expect(isInPath(path, "evenodd", { x: 1, y: 1 })).toBe(false);
  });
});

describe("nearestOnPath", () => {
  it("finds the place on a curve, and how far along", () => {
    const path = pathOf("M0,0C0,40 100,40 100,0");
    const found = nearestOnPath(path, { x: 50, y: 32 }, 5)!;
    expect(found).toMatchObject({ subpath: 0, index: 0 });
    expect(found.share).toBeCloseTo(0.5, 4);
    expect(found.distance).toBeCloseTo(2, 4);
    expect(nearestOnPath(path, { x: 50, y: 36 }, 5)).toBeNull();
    // The side that closes a part counts too.
    expect(nearestOnPath(pathOf("M0,0L10,0L10,10Z"), { x: 5, y: 5 }, 1)).toMatchObject({
      index: 2,
      share: 0.5,
    });
  });
});

describe("a path under the pointer", () => {
  const under = (props: object, x: number, y: number, reach = 1) => {
    const tree = treeOf(
      fileOf(
        ["behind", "page", "rectangle", { x: 0, y: 0, width: 500, height: 500 }],
        ["path", "page", "path", { x: 100, y: 100, width: 20, height: 20, ...props }],
      ),
    );
    return nodesAt(tree.top, { x: 100 + x, y: 100 + y }, reach).at(-1)?.element.id;
  };

  it("takes what is behind through its hole and beside its curve", () => {
    const ring = { data: `${RING}${HOLE}`, fillRule: "evenodd", fills };
    expect(under(ring, 3, 10)).toBe("path");
    expect(under(ring, 10, 10)).toBe("behind");
    expect(under(ring, 1, 1)).toBe("behind");
    // From so far away, the whole icon is one spot.
    expect(under(ring, 10, 10, 12)).toBe("path");
  });

  it("has an inside when it is filled or closed", () => {
    const open = { width: 100, height: 30, data: "M0,0C0,40 100,40 100,0" };
    expect(under(open, 50, 10)).toBe("behind");
    expect(under(open, 50, 30.5)).toBe("path");
    expect(under({ ...open, fills }, 50, 10)).toBe("path");
    expect(under({ ...open, data: `${open.data}Z` }, 50, 10)).toBe("path");
    const strokes = { base: { order: "a0", color: "#000000", width: 20 } };
    expect(under({ ...open, strokes }, 50, 22)).toBe("path");
  });

  it("is found where its curves are, past the box a file gives it", () => {
    const far = { data: "M0,0L200,0L200,200Z", fills };
    expect(under(far, 150, 100)).toBe("path");
    expect(under(far, 10, 15)).toBe("behind");
    // In a turned frame, and through a frame that cuts.
    const file = fileOf(
      ["frame", "page", "frame", { x: 0, y: 0, width: 100, height: 100, rotation: 90 }],
      ["path", "frame", "path", { x: 10, y: 0, width: 5, height: 5, ...far }],
    );
    const tree = treeOf(file);
    expect(tree.nodes.get("frame")!.clips).toBe(true);
    // 60,20 in the frame.
    expect(nodesAt(tree.top, { x: 80, y: 60 }, 1).at(-1)?.element.id).toBe("path");
  });

  it("is taken by its box when its curves cannot be read", () => {
    const old = { data: "M0,0C1,1 2,2" };
    expect(under(old, 15, 5)).toBe("path");
    expect(under(old, 25, 5)).toBe("behind");
  });

  it("without a size, has the one of its curves", () => {
    const tree = treeOf(fileOf(["path", "page", "path", { x: 5, y: 5, data: "M0,0L30,40" }]));
    expect(tree.nodes.get("path")!.box).toMatchObject({ x: 5, y: 5, width: 30, height: 40 });
  });
});

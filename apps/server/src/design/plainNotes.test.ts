import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { forFormat } from "./plainNotes.ts";

const element = (
  id: string,
  parentId: string | null,
  type: string,
  props: DesignProps = {},
): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: id,
  type,
  version: 1,
  props,
});

it("draws masks and arrows with what an older app knows, the arrows where they were", () => {
  const file = [
    element("page", null, "page"),
    element("cut", "page", "mask"),
    element("photo", "cut", "image", { x: 0, y: 0, width: 300, height: 200 }),
    element("round", "cut", "ellipse", { x: 50, y: 50, width: 100, height: 100 }),
    element("box", "page", "rectangle", { x: 500, y: 70, width: 100, height: 60 }),
    element("on-mask", "page", "line", { from: "cut", to: "box" }),
    element("on-shape", "page", "line", { from: "round", to: "box" }),
  ];
  const typesFor = (format: number) =>
    new Map(forFormat(format, file).map((each) => [each.id as string, each]));
  const [first, fourth] = [typesFor(1), typesFor(4)];
  expect(first.get("cut")!.type).toBe("group");
  expect(first.get("round")!.type).toBe("frame");
  expect(first.get("photo")!.parentId).toBe("round");
  expect(fourth.get("cut")!.type).toBe("mask");
  for (const seen of [first, fourth]) {
    for (const id of ["on-mask", "on-shape"]) {
      const { props } = seen.get(id)!;
      expect(props).toMatchObject({ x: 150, y: 100, width: 350 });
      expect(props).not.toHaveProperty("from");
    }
  }
  expect(forFormat(5, file)).toBe(file);
});

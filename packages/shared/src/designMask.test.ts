import { DesignElementId, type DesignProps } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { maskShapeOf, withoutMasks } from "./designMask.ts";

const element = (id: string, type: string, parentId: string | null, props: DesignProps = {}) => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: `a${id}`,
  type,
  version: 1,
  props,
});
const PHOTO = { x: 10, y: 20, width: 300, height: 200 };
const STAR = { x: 50, y: 60, width: 100, height: 100 };

it("cuts along the shape that says so, or else the one in front", () => {
  const photo = element("1", "image", "mask", PHOTO);
  const [back, front] = [element("2", "star", "mask"), element("3", "ellipse", "mask")];
  expect(maskShapeOf([back, front, photo])).toBe(front);
  const said = { ...back, props: { cuts: true } };
  expect(maskShapeOf([said, front, photo])).toBe(said);
  expect(maskShapeOf([photo])).toBeUndefined();
});

it("is a group with a frame around the shape for an app that knows no mask", () => {
  const file = [
    element("page", "page", null),
    element("mask", "mask", "page", { x: 5 }),
    element("1", "image", "mask", PHOTO),
    element("2", "rectangle", "mask", STAR),
  ];
  const shown = new Map<string, (typeof file)[number]>(
    withoutMasks(file).map((each) => [each.id, each]),
  );
  expect(shown.get("mask")).toMatchObject({ type: "group", props: { x: 5 } });
  expect(shown.get("2")).toMatchObject({ type: "frame", parentId: "mask", props: STAR });
  // Where it was, seen from the frame.
  expect(shown.get("1")).toMatchObject({ parentId: "2", props: { ...PHOTO, x: -40, y: -40 } });
  const plain = file.slice(0, 1);
  expect(withoutMasks(plain)).toBe(plain);
});

it("keeps a mask in a mask, whichever comes first in the file", () => {
  const outer = [element("9", "mask", "page"), element("8", "rectangle", "9", STAR)];
  const inner = [element("7", "mask", "9", { x: 60 }), element("6", "rectangle", "7", STAR)];
  for (const file of [
    [...outer, ...inner],
    [...inner, ...outer],
  ]) {
    const shown = new Map(withoutMasks(file).map((each) => [String(each.id), each]));
    expect(shown.get("7")).toMatchObject({ type: "group", parentId: "8", props: { x: 10 } });
    expect(shown.get("6")).toMatchObject({ type: "frame", parentId: "7" });
  }
});

it("cuts nothing along a combination that could not be made", () => {
  const whole = [
    element("mask", "mask", null),
    element("1", "rectangle", "mask", PHOTO),
    element("2", "combination", "mask"),
  ];
  const elements = whole.map((each) =>
    each.type === "combination" ? { ...each, type: "group" } : each,
  );
  expect(withoutMasks(elements, whole).map(({ type }) => type)).toEqual([
    "group",
    "rectangle",
    "group",
  ]);
});

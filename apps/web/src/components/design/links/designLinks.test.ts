import { expect, it } from "vite-plus/test";

import { fileOf, treeOf } from "../../../../test/designFile";
import { linkedAmong } from "./designLinks";

it("finds what is linked where it is drawn, and not in shapes that are not", () => {
  const link = { to: "home" };
  const size = { width: 100, height: 100 };
  const tree = treeOf(
    fileOf(
      ["home", "page", "frame", size],
      ["screen", "page", "frame", size],
      ["group", "screen", "group", {}],
      ["button", "group", "rectangle", { ...size, link }],
      ["moon", "screen", "combination", { operation: "subtract", link }],
      ["back", "moon", "ellipse", { ...size, link }],
      ["front", "moon", "ellipse", { ...size, x: 30, link }],
      ["sun", "screen", "combination", {}],
      ["ray", "sun", "star", { ...size, link }],
      ["mask", "screen", "mask", {}],
      ["photo", "mask", "image", { ...size, link }],
      ["hole", "mask", "star", { ...size, link }],
    ),
  );
  const found = linkedAmong(tree.top).map(({ node }) => node.element.id);
  expect(found.toSorted()).toEqual(["button", "moon", "photo"]);
});

import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { copyDesign, pasteDesign, readCopied, writeCopied } from "./designClipboard";
import { designTree } from "./designTree";

const element = (
  id: string,
  parentId: string | null,
  type: string,
  props: DesignProps = {},
): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: "a0",
  type,
  version: 4,
  props,
});
const file = (...elements: ReadonlyArray<DesignElement>): DesignElements =>
  new Map(elements.map((each) => [each.id as string, each]));
const HERE = file(
  element("page", null, "page"),
  element("frame", "page", "frame", { x: 100, y: 0, width: 200, height: 100 }),
  element("card", "frame", "frame", { x: 10, y: 20, width: 80, height: 40 }),
  element("label", "card", "text", {
    width: 30,
    height: 20,
    runs: { base: { order: "a0", text: "Low tide" } },
  }),
);
const MIDDLE = { x: 500, y: 300 };

const paste = (into: DesignElements, copied: ReturnType<typeof copyDesign>) => {
  const { operations, id } = pasteDesign(designTree(into, "page", 0), copied, MIDDLE);
  const after = withDesignOperations(into, operations);
  return { after, root: after.get(id)! };
};
const placeOf = ({ parentId, props }: DesignElement) => [parentId, props.x, props.y];

describe("pasteDesign", () => {
  it("puts each copy beside the one before, with all it holds and ids of its own", () => {
    const copied = copyDesign(HERE, HERE.get("card")!, false);
    const first = paste(HERE, copied);
    expect(placeOf(first.root)).toEqual(["frame", 26, 36]);
    const inside = [...first.after.values()].filter(({ parentId }) => parentId === first.root.id);
    expect(inside.map(({ type, props }) => [type, props])).toEqual([
      ["text", HERE.get("label")!.props],
    ]);
    expect(first.after.size).toBe(HERE.size + 2);
    expect(placeOf(paste(first.after, copied).root)).toEqual(["frame", 42, 52]);
  });

  it("puts what was cut back where it was", () => {
    const copied = copyDesign(HERE, HERE.get("card")!, true);
    expect(placeOf(paste(HERE, copied).root)).toEqual(["frame", 10, 20]);
  });

  it("puts what comes from another page in the middle of what is seen", () => {
    const copied = copyDesign(HERE, HERE.get("card")!, false);
    const elsewhere = file(element("page", null, "page"));
    expect(placeOf(paste(elsewhere, copied).root)).toEqual(["page", 460, 280]);
  });
});

it("reads back what it wrote, and nothing else", () => {
  const copied = copyDesign(HERE, HERE.get("card")!, false);
  expect(readCopied(writeCopied(copied))).toEqual(copied);
  for (const other of ["", "Low tide", "{}", JSON.stringify({ ...copied, elements: [] })]) {
    expect(readCopied(other)).toBeNull();
  }
});

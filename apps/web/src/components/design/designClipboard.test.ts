import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  type CopiedDesign,
  copyDesign,
  pasteDesign,
  readCopied,
  remember,
  writeCopied,
} from "./designClipboard";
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

const copy = (ids: ReadonlyArray<string>, isCut = false) => {
  const copied = copyDesign(designTree(HERE, "page", 0), HERE, ids, isCut)!;
  remember(copied);
  return copied;
};
const paste = (into: DesignElements, copied: CopiedDesign) => {
  const { operations, ids } = pasteDesign(designTree(into, "page", 0), copied, MIDDLE);
  const after = withDesignOperations(into, operations);
  return { after, root: after.get(ids[0]!)! };
};
const placeOf = ({ parentId, props }: DesignElement) => [parentId, props.x, props.y];

describe("pasteDesign", () => {
  it("puts each copy beside the one before, with all it holds and ids of its own", () => {
    const copied = copy(["card"]);
    const first = paste(HERE, copied);
    expect(placeOf(first.root)).toEqual(["frame", 26, 36]);
    const inside = [...first.after.values()].filter(({ parentId }) => parentId === first.root.id);
    expect(inside.map(({ type, props }) => [type, props])).toEqual([
      ["text", HERE.get("label")!.props],
    ]);
    expect(first.after.size).toBe(HERE.size + 2);
    expect(placeOf(paste(first.after, copied).root)).toEqual(["frame", 42, 52]);
  });

  it("has screens that are copied together open each other, and drops a link to another page", () => {
    const linked = (id: string, to: string) =>
      element(id, "page", "frame", { width: 90, height: 90, link: { to, transition: "fade" } });
    const here = file(element("page", null, "page"), linked("one", "two"), linked("two", "three"));
    const both = copyDesign(designTree(here, "page", 0), here, ["one", "two"])!;
    const pasted = pasteDesign(designTree(here, "page", 0), both, MIDDLE);
    const after = withDesignOperations(here, pasted.operations);
    const [one, two] = pasted.ids;
    expect(after.get(one!)!.props.link).toEqual({ to: two, transition: "fade" });
    expect(after.get(two!)!.props.link).toBeUndefined();

    const alone = copyDesign(designTree(here, "page", 0), here, ["one"])!;
    expect(paste(here, alone).root.props.link).toEqual({ to: "two", transition: "fade" });
  });

  it("puts what was cut back where it was", () => {
    const copied = copy(["card"], true);
    expect(placeOf(paste(HERE, copied).root)).toEqual(["frame", 10, 20]);
  });

  it("puts what comes from another page in the middle of what is seen", () => {
    const copied = copy(["card"]);
    const elsewhere = file(element("page", null, "page"));
    expect(placeOf(paste(elsewhere, copied).root)).toEqual(["page", 460, 280]);
  });

  it("copies an element chosen with its frame once, and keeps several apart as they were", () => {
    expect(copy(["frame", "card", "label"]).roots.map(({ id }) => id)).toEqual(["frame"]);
    const here = file(
      ...HERE.values(),
      element("ball", "page", "ellipse", { x: 400, y: 50, width: 60, height: 60 }),
    );
    const copied = copyDesign(designTree(here, "page", 0), here, ["ball", "card"])!;
    const { operations, ids } = pasteDesign(
      designTree(file(element("page", null, "page")), "page", 0),
      copied,
      MIDDLE,
    );
    const after = withDesignOperations(file(element("page", null, "page")), operations);
    const [one, other] = ids.map((id) => after.get(id)!.props);
    // The card was at 110, 20 on its page, the ball at 400, 50.
    expect(
      [Number(other!.x) - Number(one!.x), Number(other!.y) - Number(one!.y)].map(Math.abs),
    ).toEqual([290, 30]);
  });
});

it("reads back what it wrote, and nothing else", () => {
  const copied = copy(["card"]);
  expect(readCopied(writeCopied(copied))).toEqual(copied);
  for (const other of ["", "Low tide", "{}", JSON.stringify({ ...copied, elements: [] })]) {
    expect(readCopied(other)).toBeNull();
  }
});

describe("what follows the colors saved for its file", () => {
  const clay = element("clay", "library", "color", { light: "#c2572f", dark: "#ffb08a" });
  const linked = file(
    ...HERE.values(),
    clay,
    element("vase", "page", "frame", {
      width: 40,
      height: 40,
      colorMode: "dark",
      fills: { base: { order: "a0", kind: "solid", color: "#000000", colorId: "clay" } },
    }),
  );
  const copied = () => copyDesign(designTree(linked, "page", 0), linked, ["vase"])!;
  const pasted = (into: DesignElements, isSaved: ((id: string) => boolean) | null) => {
    const { operations } = pasteDesign(designTree(into, "page", 0), copied(), MIDDLE, isSaved);
    return (operations.find(({ type }) => type === "create") as { props: DesignProps }).props;
  };

  it("still does in that file, and keeps its look alone anywhere else", () => {
    const here = pasted(linked, (id) => linked.has(id));
    expect(here.fills).toMatchObject({ base: { colorId: "clay" } });
    const elsewhere = pasted(HERE, (id) => HERE.has(id));
    expect(elsewhere.fills).toEqual({ base: { order: "a0", kind: "solid", color: "#ffb08a" } });
    expect(elsewhere.colorMode).toBe("dark");
    expect(pasted(HERE, null)).not.toHaveProperty("colorMode");
  });

  it("is not read by an app that knows of none, which still reads any other copy", () => {
    expect(copied().format).toBe(2);
    expect(copyDesign(designTree(linked, "page", 0), linked, ["card"])!.format).toBe(1);
  });
});

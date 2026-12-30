import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignElementId, type DesignOperation, type DesignProps } from "@yunoo/contracts";
import { expandDesignCopies } from "@yunoo/shared/designCopies";
import { expect, it } from "vite-plus/test";

import { fileOf, treeOf } from "../../../../test/designFile";
import { copyDesign, pasteDesign } from "../designClipboard";
import { textOf } from "../designText";
import {
  componentsIn,
  detach,
  holdsItself,
  insertCopy,
  makeComponent,
  originalOf,
  ownOperations,
  resetPatch,
  textsIn,
  withSeenOperations,
} from "./designCopies";

/** The id of a part is no id of the file, and never leaves the screen. */
const idOf = (id: string) => id as DesignElementId;
const words = (text: string) => ({ runs: { base: { order: "a0", text } } });
const box = { x: 0, y: 0, width: 100, height: 60 };
const FILE = fileOf(
  ["card", "page", "frame", { ...box, name: "Card", role: "component" }],
  [
    "title",
    "card",
    "text",
    { x: 10, y: 10, width: 80, height: 20, name: "Title", ...words("Bowl") },
  ],
  ["mug", "page", "instance", { component: "card", x: 200, y: 0 }],
  ["sign", "page", "text", { x: 0, y: 200, width: 80, height: 20, ...words("Open") }],
);
const update = (id: string, props: DesignProps): DesignOperation => ({
  type: "update",
  id: idOf(id),
  expectedVersion: 1,
  props,
});
const seen = (elements: typeof FILE) => treeOf(expandDesignCopies(elements));
const textIn = (elements: typeof FILE, copy: string) =>
  textsIn(seen(elements).nodes.get(copy)!).map(({ element }) => textOf(element.props));

it("saves a change made in a copy as what the copy says, and leaves out what it cannot", () => {
  const operations = ownOperations(FILE, [
    update("mug/title", words("Mug")),
    update("mug/title", { x: 50 }),
    { type: "delete", id: idOf("mug/title"), expectedVersion: 1, seenRevision: 0 },
    update("sign", { x: 5 }),
  ]);
  expect(operations.map(({ type, id }) => [type, id])).toEqual([
    ["update", "mug"],
    ["update", "sign"],
  ]);
  const after = withDesignOperations(FILE, operations);
  expect([textIn(after, "mug"), textIn(after, "card")]).toEqual([["Mug"], ["Bowl"]]);
  const back = withDesignOperations(after, [update("mug", resetPatch(after.get("mug")!)!)]);
  expect(textIn(back, "mug")).toEqual(["Bowl"]);
  expect(back.get("mug")!.props).toMatchObject({ component: "card", x: 200 });
  expect(resetPatch(back.get("mug")!)).toBeNull();
});

it("makes a frame a component as it is, and puts one around anything else", () => {
  const plain = withDesignOperations(FILE, [update("card", { role: null })]);
  expect(makeComponent(treeOf(plain), ["card"], "Component 1", 0)).toMatchObject({
    id: "card",
    operations: [{ type: "update", props: { role: "component" } }],
  });
  expect(makeComponent(treeOf(FILE), ["card"], "Component 1", 0)).toBeNull();
  const made = makeComponent(treeOf(FILE), ["sign"], "Component 2", 0)!;
  const after = withDesignOperations(FILE, made.operations);
  expect(after.get("sign")!.parentId).toBe(made.id);
  expect(componentsIn(after).map(({ name }) => name)).toEqual(["Card", "Component 2"]);
});

it("knows a component that would show itself, even through another", () => {
  const put = (holder: string, elements = FILE) => {
    const { operations } = insertCopy(
      treeOf(elements),
      holder,
      elements.get("card")!,
      { width: 100, height: 60 },
      { x: 0, y: 0 },
    );
    return withDesignOperations(elements, operations);
  };
  expect(holdsItself(put("page"))).toBe(false);
  expect(holdsItself(put("card"))).toBe(true);
  const shelf = fileOf(
    ["card", "page", "frame", { ...box, role: "component" }],
    ["shelf", "page", "frame", { ...box, role: "component" }],
    ["held", "card", "instance", { component: "shelf", x: 0, y: 0 }],
  );
  expect(holdsItself(put("shelf", shelf))).toBe(true);
});

it("detaches a copy into elements that look the same and follow nothing", () => {
  const mine = withSeenOperations(FILE, [update("mug/title", words("Mug"))]);
  const { operations, id } = detach(mine, mine.get("mug")!, 0);
  const after = withDesignOperations(mine, operations);
  expect(after.has("mug")).toBe(false);
  expect(after.get(id)).toMatchObject({ type: "frame", props: { x: 200, width: 100 } });
  expect(after.get(id)!.props).not.toHaveProperty("role");
  const changed = withDesignOperations(after, [update("title", words("Vase"))]);
  expect(textIn(changed, id)).toEqual(["Mug"]);
});

it("detaches a copy that is a screen, and what opened it opens the frame", () => {
  const link = { to: "mug", transition: "slide" };
  const mine = withDesignOperations(FILE, [
    update("page", { start: "mug" }),
    update("mug", { link: { to: "mug" } }),
    update("title", { link }),
    update("sign", { link: { to: "card" } }),
  ]);
  const { operations, id } = detach(mine, mine.get("mug")!, 0);
  const after = withDesignOperations(mine, operations);
  expect(after.get("page")!.props.start).toBe(id);
  expect(after.get("title")!.props.link).toEqual({ ...link, to: id });
  expect(after.get("sign")!.props.link).toEqual({ to: "card" });
  // It, and the parts it now holds.
  expect(after.get(id)!.props.link).toEqual({ to: id });
  const [text] = textsIn(seen(after).nodes.get(id)!);
  expect(text!.element.props.link).toEqual({ ...link, to: id });
  expect(operations.filter(({ type }) => type === "update")).toHaveLength(2);
});

it("counts the link of a copy as its own, not as what differs from its component", () => {
  const linked = withDesignOperations(FILE, [update("mug", { link: { to: "card" } })]);
  expect(resetPatch(linked.get("mug")!)).toBeNull();
  const mine = withDesignOperations(linked, [update("mug", { opacity: 0.5 })]);
  expect(resetPatch(mine.get("mug")!)).toEqual({ opacity: null });
});

it("finds the original of a copy once it is deleted", () => {
  const after = withDesignOperations(FILE, [
    { type: "delete", id: idOf("card"), expectedVersion: 1, seenRevision: 0 },
  ]);
  expect(originalOf(after, after.get("mug")!)).toMatchObject({ isDeleted: true });
  expect(componentsIn(after)).toEqual([]);
  expect(textIn(after, "mug")).toEqual(["Bowl"]);
});

it("pastes a copy linked where its component is, and as plain elements elsewhere", () => {
  const mine = withSeenOperations(FILE, [update("mug/title", words("Mug"))]);
  const pasted = (from: string, into: typeof FILE, isCut = false) => {
    const copied = copyDesign(seen(mine), mine, [from], isCut)!;
    const isComponent = (id: string) => into.get(id)?.props.role === "component";
    const { operations, ids } = pasteDesign(
      seen(into),
      copied,
      { x: 0, y: 0 },
      () => true,
      isComponent,
    );
    const after = withDesignOperations(into, operations);
    return { after, id: ids[0]!, made: after.get(ids[0]!)!, count: operations.length };
  };
  const here = pasted("mug", mine);
  expect(here.count).toBe(1);
  expect(here.made).toMatchObject({ type: "instance", props: { component: "card" } });
  expect(textIn(here.after, here.id)).toEqual(["Mug"]);

  const elsewhere = pasted("mug", fileOf());
  expect(elsewhere.made).toMatchObject({ type: "frame", props: { width: 100 } });
  expect(textIn(elsewhere.after, elsewhere.id)).toEqual(["Mug"]);
  expect([...elsewhere.after.keys()].some((id) => id.includes("/"))).toBe(false);

  // The original itself: a copy of it here, a component of its own in another file.
  expect(pasted("card", mine).made).toMatchObject({ type: "instance" });
  expect(pasted("card", fileOf()).made).toMatchObject({
    type: "frame",
    props: { role: "component" },
  });
  // A text of a copy is a text like any other.
  expect(pasted("mug/title", mine).made).toMatchObject({ type: "text", props: words("Mug") });
});

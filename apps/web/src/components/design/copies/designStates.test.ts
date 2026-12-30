import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { DesignElementId, type DesignElement, type DesignOperation } from "@yunoo/contracts";
import { expandDesignCopies } from "@yunoo/shared/designCopies";
import { expect, it } from "vite-plus/test";

import { at, fileOf, treeOf } from "../../../../test/designFile";
import { copyDesign, pasteDesign } from "../designClipboard";
import { textOf } from "../designText";
import { componentsIn } from "./designCopies";
import { addState, lostStates, replaceStates, statesOf } from "./designStates";

const words = (text: string) => ({ runs: { base: { order: "a0", text } } });
const FILE = fileOf(
  [
    "button",
    "page",
    "frame",
    { x: 100, y: 100, width: 80, height: 30, name: "Button", role: "component" },
  ],
  ["label", "button", "text", { x: 8, y: 6, width: 60, height: 18, ...words("Send") }],
  [
    "buy",
    "page",
    "instance",
    { component: "button", x: 400, y: 100, overrides: { label: { text: "Buy" } } },
  ],
);
const names = { first: "Normal", next: (number: number) => `State ${number}` };
const withState = (file: DesignElements, from = "button") => {
  const { operations, id } = addState(file, treeOf(file), file.get(from)!, names, 0)!;
  return { file: withDesignOperations(file, operations), id };
};
const nameOf = ({ props }: DesignElement) => props.name;
const remove = (id: string): DesignOperation => ({
  type: "delete",
  id: DesignElementId.make(id),
  expectedVersion: 1,
  seenRevision: 0,
});
const textOfCopy = (file: DesignElements) =>
  [...expandDesignCopies(file).values()].flatMap(({ id, type, props }) =>
    type === "text" && id.startsWith("buy/") ? [textOf(props)] : [],
  );

it("puts a frame around the first two states, and leaves the component where it was", () => {
  const { file, id } = withState(FILE);
  const button = file.get("button")!;
  expect(at(treeOf(file), "button")).toEqual(at(treeOf(FILE), "button"));
  expect(file.get(button.parentId!)!.props).toMatchObject({ name: "Button", role: "variants" });
  expect(statesOf(file, button).map(nameOf)).toEqual(["Normal", "State 2"]);
  expect(componentsIn(file)).toMatchObject([
    { element: { id: "button" }, name: "Button", states: 2 },
  ]);
  const third = withState(file, "button");
  expect(statesOf(third.file, button).map(({ id }) => id)).toEqual(["button", third.id, id]);
});

it("asks for another state only when copies show the one that goes, and keeps their texts", () => {
  const { file, id } = withState(FILE);
  expect(lostStates(file, [remove(id)])).toEqual([]);
  const operations = [remove("button")];
  const [lost] = lostStates(file, operations);
  expect(lost).toMatchObject({ count: 1, others: [{ id }] });
  const after = withDesignOperations(file, replaceStates(file, operations, lost!.lost, id));
  expect(after.has("button")).toBe(false);
  expect(after.get("buy")!.props.component).toBe(id);
  expect(textOfCopy(after)).toEqual(["Buy"]);
  // With all of it, the copies keep what they show.
  expect(lostStates(file, [remove(file.get("button")!.parentId!)])).toEqual([]);
});

it("pastes all the states in another file, with the same parts in each", () => {
  const { file } = withState(FILE);
  const holder = file.get("button")!.parentId!;
  const copied = copyDesign(treeOf(expandDesignCopies(file)), file, [holder])!;
  const other = fileOf();
  const middle = { x: 0, y: 0 };
  const paste = (into: DesignElements) => {
    const isThere = (id: string) => into.has(id);
    const pasted = pasteDesign(treeOf(into), copied, middle, isThere, isThere);
    const after = withDesignOperations(into, pasted.operations);
    return { after, root: after.get(pasted.ids[0]!)! };
  };
  const { after, root } = paste(other);
  const states = statesOf(after, root);
  expect(states.map(nameOf)).toEqual(["Normal", "State 2"]);
  const [first, second] = states.map(({ id }) =>
    [...after.values()].find(({ parentId }) => parentId === id)!,
  );
  expect(second!.props.part).toBe(first!.id);
  // Here they are copies of the states that are there.
  const here = paste(file);
  expect(here.root.props).not.toHaveProperty("role");
  expect(
    [...here.after.values()].flatMap(({ parentId, type }) =>
      parentId === here.root.id ? [type] : [],
    ),
  ).toEqual(["instance", "instance"]);
});

/**
 * Components and their copies, as a hand makes and changes them. The canvas and the panels work on
 * what is seen, where a copy is a frame with elements in it: `ownOperations` says what a change of
 * those does to the copy, which is all that the file has.
 */
import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import {
  copyPatch,
  DESIGN_COPY,
  DESIGN_WHOLE,
  designShown,
  detachedCopy,
  expandDesignCopies,
  holdsDesignStates,
  isDesignComponent,
  isDesignCopy,
  readCopyPart,
  shownSizes,
  statesAround,
} from "@yunoo/shared/designCopies";
import { isAttachedLine } from "@yunoo/shared/designArrows";
import { DESIGN_KEPT } from "@yunoo/shared/designLibrary";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";
import { designLinkOf, relinkedDesignProps } from "@yunoo/shared/designScreens";

import { randomUUID } from "~/lib/utils";

import { holdTogether, movable } from "../designArrange";
import { createIn, deleteOf, updateOf } from "../designChanges";
import { intoSpace } from "../designGeometry";
import { layerName } from "../designText";
import { type DesignNode, type DesignTree, spaceOf } from "../designTree";
import type { DesignPoint, DesignSize } from "../designView";

type Operations = ReadonlyArray<DesignOperation>;

/** Set colors, not the theme's: they are drawn over a person's design, the same on every theme. */
export const COMPONENT_COLOR = "#8b5cf6";
/** What a component that is dragged from the library is, for the canvas that takes it. */
export const DRAGGED_COMPONENT = "application/x-yunoo-component";

/** The element of the file that `id` is, or is a part of. */
export const copyOf = (id: string): string => readCopyPart(id)?.copy ?? id;

/**
 * What `operations`, made on what is seen, do to the elements of the file. What only the component
 * of a copy can change is left out.
 */
export function ownOperations(saved: DesignElements, operations: Operations): Operations {
  if (operations.length === 0) return operations;
  let seen: DesignElements | null = null;
  return operations.flatMap((operation): Operations => {
    const part = readCopyPart(operation.id);
    const copy = saved.get(part?.copy ?? operation.id);
    if ("parentId" in operation && readCopyPart(operation.parentId ?? "") !== null) return [];
    if (part === null && copy?.type !== DESIGN_COPY) return [operation];
    if (operation.type !== "update") return part === null ? [operation] : [];
    seen ??= expandDesignCopies(saved);
    const element = seen.get(operation.id);
    if (copy === undefined || element === undefined) return [];
    const props = copyPatch(copy, part?.path ?? DESIGN_WHOLE, element, operation.props);
    return props === null || Object.keys(props).length === 0
      ? []
      : [{ ...operation, id: copy.id, expectedVersion: copy.version, props }];
  });
}

/** The elements with a change made on what is seen. */
export const withSeenOperations = (saved: DesignElements, operations: Operations): DesignElements =>
  withDesignOperations(saved, ownOperations(saved, operations));

/** Whether a component would then show itself, even through others. */
export const holdsItself = (elements: DesignElements): boolean =>
  shownSizes([...elements.values()].map(designShown)) === null;

/** The components that `after` keeps for their copies alone, and `before` did not. */
export const newlyKept = (
  before: DesignElements,
  after: DesignElements,
): ReadonlyArray<DesignElement> =>
  [...after.values()].filter(
    (element) =>
      element.parentId === DESIGN_KEPT &&
      (isDesignComponent(element) || holdsDesignStates(element)) &&
      before.get(element.id)?.parentId !== DESIGN_KEPT,
  );

export interface NewComponent {
  readonly operations: Operations;
  /** The frame that becomes the component. */
  readonly id: string;
}

/** Makes the chosen elements a component: a frame as it is, or a new one around the rest. */
export function makeComponent(
  tree: DesignTree,
  ids: ReadonlyArray<string>,
  name: string,
  seenRevision: number,
): NewComponent | null {
  const nodes = movable(tree, ids);
  const [first, ...others] = nodes;
  if (first === undefined) return null;
  const { element } = first;
  if (others.length === 0 && element.type === "frame" && !isDesignCopy(element)) {
    return isDesignComponent(element) || holdsDesignStates(element)
      ? null
      : { operations: [updateOf(element, { role: "component" })], id: element.id };
  }
  const id = randomUUID();
  const frame = { id, type: "frame" as const, props: { name, role: "component" } };
  const operations = holdTogether(tree, ids, frame, seenRevision);
  return operations.length === 0 ? null : { operations, id };
}

/** A new copy of `component` in `holder`, with its middle at `point` of the page. */
export function insertCopy(
  tree: DesignTree,
  holder: string,
  component: DesignElement,
  size: DesignSize,
  point: DesignPoint,
): NewComponent {
  const id = randomUUID();
  const at = intoSpace(spaceOf(tree, holder), point);
  const props = {
    component: component.id,
    x: Math.round(at.x - size.width / 2),
    y: Math.round(at.y - size.height / 2),
  };
  return { operations: createIn(tree, holder, id, DESIGN_COPY, props), id };
}

/**
 * Makes a copy a frame like any other, which looks the same and follows nothing any more. What opened
 * the copy opens the frame, and the lines that hang on it go there.
 */
export function detach(
  saved: DesignElements,
  copy: DesignElement,
  seenRevision: number,
): NewComponent {
  const ids = new Map<string, string>();
  const idOf = (path: string) => {
    const known = ids.get(path) ?? randomUUID();
    ids.set(path, known);
    return DesignElementId.make(known);
  };
  const made = detachedCopy(saved, copy, idOf);
  const frame = idOf(DESIGN_WHOLE);
  const opening = [...saved.values()].flatMap((element) => {
    if (element.id === copy.id) return [];
    if (element.type === "page" && element.props.start === copy.id) {
      return updateOf(element, { start: frame });
    }
    // A line that hangs on the copy goes on to the frame.
    const ends = (["from", "to"] as const).filter(
      (end) => isAttachedLine(element) && element.props[end] === copy.id,
    );
    const isOpener = designLinkOf(element.props)?.to === copy.id;
    if (ends.length === 0 && !isOpener) return [];
    return updateOf(element, {
      ...Object.fromEntries(ends.map((end) => [end, frame])),
      ...(isOpener && { link: { to: frame } }),
    });
  });
  return {
    id: frame,
    operations: [
      // First: a deleted component goes with its last copy, and what is in it can no longer change.
      ...opening,
      deleteOf(copy, seenRevision),
      ...made.map(({ id, parentId, order, type, props }): DesignOperation => ({
        type: "create",
        id,
        parentId,
        order,
        elementType: type,
        props: relinkedDesignProps(props, (to) => (to === copy.id ? frame : to)),
      })),
    ],
  };
}

/** Where a copy is, how large, what it is called and what it opens: what stays when the rest is the component's again. */
const ITS_OWN = [
  "component",
  "name",
  "x",
  "y",
  "width",
  "height",
  "sizing",
  "rotation",
  "hidden",
  "locked",
  "link",
];
/** What takes away all that a copy says instead of its component. Null when there is nothing. */
export function resetPatch({ props }: DesignElement): DesignProps | null {
  const said = Object.keys(props).filter((key) => !ITS_OWN.includes(key));
  return said.length === 0 ? null : Object.fromEntries(said.map((key) => [key, null]));
}

/** The texts of a copy, as they come in what it holds. */
export const textsIn = ({ children }: DesignNode): ReadonlyArray<DesignNode> =>
  children.flatMap((node) =>
    node.element.props.hidden === true ? [] : node.element.type === "text" ? [node] : textsIn(node),
  );

export interface ListedComponent {
  /** Its first state, when it has several. */
  readonly element: DesignElement;
  readonly name: string | null;
  readonly states: number;
}
/** The components that the library lists: those of the pages, by name, each once. */
export function componentsIn(elements: DesignElements): ReadonlyArray<ListedComponent> {
  const listed = new Map<string, ListedComponent>();
  for (const element of elements.values()) {
    if (!isDesignComponent(element) || isKept(elements, element)) continue;
    const holder = statesAround(elements, element) ?? element;
    const other = listed.get(holder.id);
    const isFirst = other === undefined || compareDesignSiblings(element, other.element) < 0;
    listed.set(holder.id, {
      element: isFirst ? element : other.element,
      name: layerName(holder),
      states: (other?.states ?? 0) + 1,
    });
  }
  return [...listed.values()].toSorted(
    (one, other) =>
      (one.name ?? "").localeCompare(other.name ?? "") ||
      (one.element.id < other.element.id ? -1 : 1),
  );
}

/** Whether an element was deleted, and only stays for the copies that show it. */
function isKept(elements: DesignElements, { parentId }: DesignElement): boolean {
  if (parentId === null || parentId === DESIGN_KEPT) return parentId !== null;
  const parent = elements.get(parentId);
  return parent !== undefined && isKept(elements, parent);
}

/** The component that a copy shows. `isDeleted` when it only stays for its copies. */
export function originalOf(
  elements: DesignElements,
  { props }: DesignElement,
): { readonly element: DesignElement; readonly isDeleted: boolean } | null {
  const element = typeof props.component === "string" ? elements.get(props.component) : undefined;
  return element === undefined ? null : { element, isDeleted: isKept(elements, element) };
}

/** What one part of a copy has of its own goes, and it is the component's again. */
export const resetPartPatch = (path: string): DesignProps => ({ overrides: { [path]: null } });
/** Whether a part of a copy has something of its own. */
export const hasOwn = ({ props: { overrides } }: DesignElement, path: string): boolean =>
  typeof overrides === "object" && overrides !== null && path in overrides;

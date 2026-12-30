/** Copying elements with all they hold, and putting them down again, here or in another design. */
import { type DesignElements } from "@yunoo/client-runtime/state/design";
import { designSubtree } from "@yunoo/client-runtime/state/design-history";
import {
  DesignElement,
  DesignElementId,
  type DesignOperation,
  DesignTarget,
  EnvironmentId,
} from "@yunoo/contracts";
import { holdsDesignElements, isDesignGroup, mergeDesignProps } from "@yunoo/shared/designElement";
import {
  designFormatOf,
  designLinksOf,
  resolveDesign,
  unlinkedDesignProps,
} from "@yunoo/shared/designLibrary";
import { stretchedSides, unstretched } from "@yunoo/shared/designLayout";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { randomUUID } from "~/lib/utils";

import { outermost } from "./designArrange";
import { createAll, type NewDesignElement } from "./designChanges";
import { boxAt, PAGE_SPACE, placeIn, uprightAround } from "./designGeometry";
import { type DesignTree, isLocked, layoutAround, placeOf, spaceOf } from "./designTree";
import { textOf } from "./designText";
import { boundsOf, type DesignPoint, type DesignRect } from "./designView";

/** Read by Design only. The text on the clipboard beside it is for everything else. */
export const DESIGN_CLIPBOARD = "application/x-yunoo-design+json";

const CopiedDesign = Schema.Struct({
  /**
   * As for a file: 2 for a copy that follows what its file has saved, 4 for one with a combination or a mask.
   * An app from before that cannot read it.
   */
  format: Schema.Literals([1, 2, 4]),
  /** Tells one copy from another, to count how often each was put down. */
  id: Schema.String,
  isCut: Schema.Boolean,
  /** The design that holds the files it names. */
  from: Schema.optionalKey(Schema.Struct({ environmentId: EnvironmentId, target: DesignTarget })),
  /** The copied elements from back to front, each with its box on the page it comes from. */
  roots: Schema.NonEmptyArray(
    Schema.Struct({
      id: DesignElementId,
      box: Schema.Struct({
        x: Schema.Finite,
        y: Schema.Finite,
        width: Schema.Finite,
        height: Schema.Finite,
        rotation: Schema.Finite,
      }),
      /** The sides its frame made longer than its content, which it follows elsewhere. */
      stretched: Schema.optionalKey(Schema.Array(Schema.Literals(["horizontal", "vertical"]))),
    }),
  ),
  /** These elements and all they hold, each after what holds it. */
  elements: Schema.NonEmptyArray(DesignElement),
});
export type CopiedDesign = typeof CopiedDesign.Type;
const Written = Schema.fromJsonString(CopiedDesign);
export const writeCopied = Schema.encodeSync(Written);
const decodeCopied = Schema.decodeOption(Written);

let last: { readonly copied: CopiedDesign; pastes: number } | null = null;
const listeners = new Set<() => void>();

const followsSaved = (element: DesignElement) =>
  designLinksOf(element).length > 0 || element.props.colorMode !== undefined;

/**
 * Copies the chosen elements as they are saved in `elements`, with the values of the colors and text
 * styles they follow, for a file that does not have those. Null when there is none.
 */
export function copyDesign(
  tree: DesignTree,
  elements: DesignElements,
  ids: ReadonlyArray<string>,
  isCut = false,
  from?: CopiedDesign["from"],
): CopiedDesign | null {
  const [root, ...roots] = outermost(tree, ids).map((node) => ({
    id: node.element.id,
    box: boxAt(PAGE_SPACE, placeOf(tree, node)),
    stretched: stretchedSides(node.element, layoutAround(tree, node.element)),
  }));
  const seen = resolveDesign(elements);
  const [first, ...others] = [root, ...roots].flatMap((each) => {
    const element = seen.get(each?.id ?? "");
    return element === undefined ? [] : designSubtree(seen.values(), element);
  });
  if (root === undefined || first === undefined) return null;
  return {
    format: [first, ...others].some(({ type }) => designFormatOf(type) === 4)
      ? 4
      : [first, ...others].some(followsSaved)
        ? 2
        : 1,
    id: randomUUID(),
    isCut,
    ...(from !== undefined && { from }),
    roots: [root, ...roots],
    elements: [first, ...others],
  };
}
/** Keeps a copy for the menu's Paste, which a browser does not let read the clipboard. */
export const remember = (copied: CopiedDesign) => {
  last = { copied, pastes: 0 };
  for (const listener of listeners) listener();
};
export const lastCopied = () => last?.copied ?? null;
export const subscribeCopied = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** What the clipboard holds of a design, or null. */
export function readCopied(written: string): CopiedDesign | null {
  const copied = Option.getOrNull(decodeCopied(written));
  if (copied !== null && copied.id !== last?.copied.id) remember(copied);
  return copied;
}

/** What a copy says where only text can go. */
export const textOfCopied = ({ elements }: CopiedDesign) =>
  elements.flatMap(({ type, props }) => (type === "text" ? [textOf(props)] : [])).join("\n");

/** How far from the one before it each copy is put down, so none hides another. */
const STEP = 16;

/**
 * Puts a copy down next to the elements it was made from, or in the middle of what is seen when one
 * of those places is not on this page. `isSaved` tells which saved colors and text styles this file
 * has: the copy keeps the look of the others and follows them no more. Null for a server that saves
 * none.
 */
export function pasteDesign(
  tree: DesignTree,
  { id, isCut, roots, elements: written }: CopiedDesign,
  middle: DesignPoint,
  isSaved: ((id: string) => boolean) | null = null,
): {
  readonly operations: ReadonlyArray<DesignOperation>;
  readonly ids: ReadonlyArray<string>;
  readonly rect: DesignRect;
} {
  const elements = written.map((element) => {
    if (!followsSaved(element)) return element;
    const { colorMode, ...props } = unlinkedDesignProps(element.props, isSaved ?? undefined);
    const keepsMode = isSaved !== null && colorMode !== undefined;
    return { ...element, props: keepsMode ? { ...props, colorMode } : props };
  });
  const copied = new Map<string, DesignElement>(elements.map((element) => [element.id, element]));
  const isThere = (holder: string | null | undefined): holder is string => {
    const node = tree.nodes.get(holder ?? "");
    return (
      holder === tree.page ||
      (node !== undefined &&
        holdsDesignElements(node.element.type) &&
        !isLocked(tree, node.element.id))
    );
  };
  const isAtHome = roots.every((root) => isThere(copied.get(root.id)?.parentId));
  const pastes = last?.copied.id === id ? last.pastes++ : 0;
  const away = STEP * (pastes + (isCut && isAtHome ? 0 : 1));
  const bounds = boundsOf(roots.map(({ box }) => uprightAround(placeIn(PAGE_SPACE, box))))!;
  const further = {
    x: away + (isAtHome ? 0 : Math.round(middle.x - bounds.x - bounds.width / 2) - STEP),
    y: away + (isAtHome ? 0 : Math.round(middle.y - bounds.y - bounds.height / 2) - STEP),
  };
  const ids = new Map<string, string>(elements.map((element) => [element.id, randomUUID()]));
  const made = new Map<string, Array<NewDesignElement>>();
  const rects = roots.flatMap(({ id: from, box, stretched = [] }) => {
    const root = copied.get(from);
    if (root === undefined) return [];
    const holder = isAtHome ? root.parentId! : tree.page;
    const { x, y, rotation } = root.props;
    const start = isAtHome
      ? { x: typeof x === "number" ? x : 0, y: typeof y === "number" ? y : 0 }
      : { x: box.x, y: box.y };
    const at = { x: start.x + further.x, y: start.y + further.y };
    const element = {
      id: ids.get(from)!,
      type: root.type,
      props: isAtHome
        ? { ...root.props, ...at }
        : mergeDesignProps(
            {
              ...root.props,
              ...at,
              rotation: box.rotation,
              // The frame it comes from may have given it another size than its own.
              ...(!isDesignGroup(root.type) && { width: box.width, height: box.height }),
            },
            unstretched(root, stretched),
          ),
    };
    const others = made.get(holder);
    if (others === undefined) made.set(holder, [element]);
    else others.push(element);
    const place = {
      ...box,
      ...at,
      rotation: !isAtHome ? box.rotation : typeof rotation === "number" ? rotation : 0,
    };
    return [uprightAround(placeIn(spaceOf(tree, holder), place))];
  });
  const isRoot = new Set<string>(roots.map((root) => root.id));
  return {
    ids: roots.map((root) => ids.get(root.id)!),
    rect: boundsOf(rects) ?? bounds,
    operations: [
      ...[...made].flatMap(([holder, all]) => createAll(tree, holder, all)),
      ...elements
        .filter((element) => !isRoot.has(element.id))
        .map(({ id: from, parentId, order, type, props }): DesignOperation => ({
          type: "create",
          id: DesignElementId.make(ids.get(from)!),
          // One that is not in the copy goes to the server as it is, which refuses it.
          parentId: DesignElementId.make(ids.get(parentId ?? "") ?? from),
          order,
          elementType: type,
          props,
        })),
    ],
  };
}

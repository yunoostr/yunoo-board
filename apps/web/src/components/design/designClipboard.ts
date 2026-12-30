/** Copying elements with all they hold, and putting them down again, here or in another design. */
import { type DesignElements } from "@yunoo/client-runtime/state/design";
import { designSubtree } from "@yunoo/client-runtime/state/design-history";
import {
  DesignElement,
  DesignElementId,
  type DesignOperation,
  DesignProps,
  DesignTarget,
  EnvironmentId,
} from "@yunoo/contracts";
import {
  DESIGN_COPY,
  holdsDesignStates,
  isDesignComponent,
  isDesignCopy,
  readCopyPart,
} from "@yunoo/shared/designCopies";
import { isAttachedLine, isRoutedLine, withLineEnds } from "@yunoo/shared/designArrows";
import { holdsDesignElements, isDesignGroup, mergeDesignProps } from "@yunoo/shared/designElement";
import {
  designFormatOf,
  designLinksOf,
  resolveDesign,
  unlinkedDesignProps,
} from "@yunoo/shared/designLibrary";
import { stretchedSides, unstretched } from "@yunoo/shared/designLayout";
import { isDesignNote } from "@yunoo/shared/designNotes";
import { relinkedDesignProps } from "@yunoo/shared/designScreens";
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
   * As for a file, so that an app from before what it holds cannot read it: 2 for what follows
   * something saved in its file, 4 for a combination or a mask, 5 for notes and lines that bend or
   * hang on elements.
   */
  format: Schema.Literals([1, 2, 4, 5]),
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
  /** What each copy of a component among them says. In `elements` it is the frame that it shows. */
  copies: Schema.optionalKey(Schema.Record(Schema.String, DesignProps)),
  /** Those that are components, for a file that already has them. */
  components: Schema.optionalKey(Schema.Array(DesignElementId)),
  /** The frames that hold the states of one. */
  variants: Schema.optionalKey(Schema.Array(DesignElementId)),
});
export type CopiedDesign = typeof CopiedDesign.Type;
const Written = Schema.fromJsonString(CopiedDesign);
export const writeCopied = Schema.encodeSync(Written);
const decodeCopied = Schema.decodeOption(Written);

let last: { readonly copied: CopiedDesign; pastes: number } | null = null;
const listeners = new Set<() => void>();

const followsSaved = (element: DesignElement) =>
  designLinksOf(element).length > 0 || element.props.colorMode !== undefined;

/** What only a file of format 5 holds. */
const isOfNotes = (element: DesignElement) => isDesignNote(element) || isRoutedLine(element);
const formatOf = (elements: ReadonlyArray<DesignElement>) => {
  if (elements.some(isOfNotes)) return 5;
  if (elements.some(({ type }) => designFormatOf(type) === 4)) return 4;
  return elements.some(followsSaved) ? 2 : 1;
};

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
  const all = [root, ...roots].flatMap((each) => {
    const element = seen.get(each?.id ?? "");
    return element === undefined ? [] : designSubtree(seen.values(), element);
  });
  // What a component draws in its copies has no id that a file may have.
  const fresh = new Map<string, DesignElementId>();
  const plainId = (id: DesignElementId): DesignElementId => {
    if (readCopyPart(id) === null) return id;
    const known = fresh.get(id) ?? DesignElementId.make(randomUUID());
    fresh.set(id, known);
    return known;
  };
  const isCopied = new Set<string>(all.map(({ id }) => id));
  const placeNow = (id: string): DesignProps => {
    const { x = 0, y = 0, width = 0, rotation = 0 } = tree.nodes.get(id)?.box ?? {};
    return { x, y, width, rotation };
  };
  const [first, ...others] = all.map((element) => {
    const {
      component: _component,
      role: _role,
      ...props
    } = {
      // An end that hangs on what is not copied stays where it is.
      ...withLineEnds(element, (id) => (isCopied.has(id) ? plainId(id as DesignElementId) : null)),
      ...(isAttachedLine(element) && placeNow(element.id)),
    };
    return {
      ...element,
      id: plainId(element.id),
      parentId: element.parentId && plainId(element.parentId),
      props,
    };
  });
  if (root === undefined || first === undefined) return null;
  const copies = all.flatMap(({ id }) => {
    const said = elements.get(id);
    return said?.type === DESIGN_COPY ? [[id, said.props] as const] : [];
  });
  const components = all.filter(isDesignComponent).map(({ id }) => id);
  const variants = all.filter(holdsDesignStates).map(({ id }) => id);
  const plain = (each: typeof root) => ({ ...each, id: plainId(each.id) });
  return {
    format: formatOf([first, ...others]),
    id: randomUUID(),
    isCut,
    ...(from !== undefined && { from }),
    roots: [plain(root), ...roots.map(plain)],
    elements: [first, ...others],
    ...(copies.length > 0 && { copies: Object.fromEntries(copies) }),
    ...(components.length > 0 && { components }),
    ...(variants.length > 0 && { variants }),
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
 * of those places is not on this page. `isSaved` and `isComponent` tell what this file has, null for
 * a server without them: a copy goes on following that, and keeps the look alone of the rest. Without
 * `hasNotes`, notes are texts and lines are straight.
 */
export function pasteDesign(
  tree: DesignTree,
  {
    id,
    isCut,
    roots,
    elements: written,
    copies = {},
    components = [],
    variants = [],
  }: CopiedDesign,
  middle: DesignPoint,
  isSaved: ((id: string) => boolean) | null = null,
  isComponent: ((id: string) => boolean) | null = null,
  hasNotes = true,
): {
  readonly operations: ReadonlyArray<DesignOperation>;
  readonly ids: ReadonlyArray<string>;
  readonly rect: DesignRect;
} {
  /** What a copy says, for each element that is one here. All it holds is then its component's. */
  const linked = new Map<string, DesignProps>();
  const isDrawn = new Set<string>();
  for (const { id: from, parentId, props } of written) {
    if (parentId !== null && (isDrawn.has(parentId) || linked.has(parentId))) {
      isDrawn.add(from);
      continue;
    }
    const said = copies[from];
    const isOriginal = !isCut && components.includes(from) && isComponent?.(from) === true;
    if (typeof said?.component === "string" && isComponent?.(said.component) === true) {
      linked.set(from, said);
    } else if (isOriginal) {
      const { x, y, rotation } = props;
      linked.set(from, {
        component: from,
        ...(rotation !== undefined && { rotation }),
        x: x!,
        y: y!,
      });
    }
  }
  const ids = new Map<string, string>(written.map((element) => [element.id, randomUUID()]));
  const inOriginal = new Set<string>();
  const roleOf = (from: DesignElementId) => {
    if (components.includes(from)) return "component";
    // Its states become copies in the file that has them, and the frame one like any other.
    const isOriginal =
      !isCut && written.some((each) => each.parentId === from && linked.has(each.id));
    return variants.includes(from) && !isOriginal ? "variants" : null;
  };
  const elements = written.flatMap((element): DesignElement | ReadonlyArray<DesignElement> => {
    if (isDrawn.has(element.id)) return [];
    const said = linked.get(element.id);
    if (said !== undefined) return { ...element, type: DESIGN_COPY, props: said };
    return asPlain(element);
  });
  function asPlain(plain: DesignElement): DesignElement {
    const role = isComponent === null ? null : roleOf(plain.id);
    if (role !== null || inOriginal.has(plain.parentId ?? "")) inOriginal.add(plain.id);
    const { part, note, curved, ...rest } = withLineEnds(plain, (id) =>
      hasNotes && !isDrawn.has(id) ? (ids.get(id) ?? null) : null,
    );
    const element = {
      ...plain,
      props: {
        ...rest,
        ...(hasNotes && note !== undefined && { note }),
        ...(hasNotes && curved !== undefined && { curved }),
        ...(role !== null && { role }),
        // Only the states of a component have the same parts.
        ...(typeof part === "string" &&
          inOriginal.has(plain.id) && { part: ids.get(part) ?? part }),
      },
    };
    if (!followsSaved(element)) return element;
    const { colorMode, ...props } = unlinkedDesignProps(element.props, isSaved ?? undefined);
    const keepsMode = isSaved !== null && colorMode !== undefined;
    return { ...element, props: keepsMode ? { ...props, colorMode } : props };
  }
  const copied = new Map<string, DesignElement>(elements.map((element) => [element.id, element]));
  const isThere = (holder: string | null | undefined): holder is string => {
    const node = tree.nodes.get(holder ?? "");
    return (
      holder === tree.page ||
      (node !== undefined &&
        holdsDesignElements(node.element.type) &&
        !isDesignCopy(node.element) &&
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
  /** Screens that are copied together open each other. A link to one of another page is left out. */
  const linkedHere = (props: DesignProps) =>
    relinkedDesignProps(props, (to) => ids.get(to) ?? (tree.nodes.has(to) ? to : null));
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
    // A copy goes on having the size of its component, unless its frame gave it another one.
    const keepsSize =
      isDesignGroup(root.type) || (root.type === DESIGN_COPY && stretched.length === 0);
    const element = {
      id: ids.get(from)!,
      type: root.type,
      props: linkedHere(
        isAtHome
          ? { ...root.props, ...at }
          : mergeDesignProps(
              {
                ...root.props,
                ...at,
                rotation: box.rotation,
                // The frame it comes from may have given it another size than its own.
                ...(!keepsSize && { width: box.width, height: box.height }),
              },
              unstretched(root, stretched),
            ),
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
          props: linkedHere(props),
        })),
    ],
  };
}

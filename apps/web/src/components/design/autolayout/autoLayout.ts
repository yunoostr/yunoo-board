/** Turning a frame into one that lays out what it holds, and back, and what each element's size follows. */
import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import { isInDesignFlow } from "@yunoo/shared/designArrows";
import { isDesignGroup } from "@yunoo/shared/designElement";
import {
  autoLayoutOf,
  canFill,
  type DesignLayoutRect,
  type DesignLooseItem,
  type DesignSide,
  type DesignSizing,
  layoutFrom,
  sizingOf,
  stretchedSides,
  unstretched,
} from "@yunoo/shared/designLayout";
import { isDesignNote } from "@yunoo/shared/designNotes";
import { placeDesignElements } from "@yunoo/shared/designOrder";

import { asOneBatch, holdTogether, treeAfter } from "../designArrange";
import { moveOf, updateOf } from "../designChanges";
import { PAGE_SPACE, placeIn, plainAngle, uprightAround } from "../designGeometry";
import { type DesignNode, type DesignTree, layoutAround } from "../designTree";

type Operations = ReadonlyArray<DesignOperation>;
const LENGTHS = { horizontal: "width", vertical: "height" } as const;
const SIDES = ["horizontal", "vertical"] as const;

/** Whether the frame that holds it gives it a place. */
const isShown = ({ element }: DesignNode) => isInDesignFlow(element);
/** What a hand leaves when it puts something straight, in degrees. */
const TILT = 5;
const isTilted = ({ box }: DesignNode) =>
  box.rotation !== 0 && Math.abs(plainAngle(box.rotation)) <= TILT;
/** Around all of it, in the frame that holds it. */
const rectOf = (node: DesignNode): DesignLayoutRect =>
  uprightAround(
    placeIn(PAGE_SPACE, isTilted(node) ? { ...node.outline, rotation: 0 } : node.outline),
  );

const areaOf = ({ width, height }: { readonly width: number; readonly height: number }) =>
  Math.max(1, width) * Math.max(1, height);
/** Whether one is on the other, as a title on a picture, and not only a little over its edge. */
const isOn = (one: DesignLayoutRect, other: DesignLayoutRect) => {
  const width = Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x);
  const height = Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y);
  if (width < 0 || height < 0) return false;
  return 2 * areaOf({ width, height }) > Math.min(areaOf(one), areaOf(other));
};

/** Elements that are on each other, which laying them out would pull apart. */
function piles(nodes: ReadonlyArray<DesignNode>): ReadonlyArray<ReadonlyArray<DesignNode>> {
  let found: ReadonlyArray<ReadonlyArray<DesignNode>> = [];
  for (const node of nodes) {
    const touched = found.filter((pile) => pile.some((other) => isOn(rectOf(node), rectOf(other))));
    found = [...found.filter((pile) => !touched.includes(pile)), [...touched.flat(), node]];
  }
  return found.filter((pile) => pile.length > 1);
}

/** The sides on which it was said to fill a frame, laid out or not. */
const fillsOf = ({ element: { props } }: DesignNode): ReadonlyArray<DesignSide> => {
  const sizing = Object.entries(props.sizing ?? {});
  return SIDES.filter((side) => sizing.some(([name, value]) => name === side && value === "fill"));
};
/** Takes back what is said of these sides. */
const unsaid = (sides: ReadonlyArray<DesignSide>): DesignProps =>
  Object.fromEntries(sides.map((side) => [side, null]));

/**
 * A free frame lays out what it holds from now on, as close as can be to where it was: in the order
 * it is read, on one line, below each other or on several lines. The frame keeps its size. What is
 * on each other is held together, and what is hardly turned is put straight.
 */
export function layOutFrame(tree: DesignTree, id: string, newId: () => string): Operations {
  const frame = tree.nodes.get(id);
  if (frame === undefined || autoLayoutOf(frame.element) !== null) return [];
  const operations: Array<DesignOperation> = [];
  let now = tree;
  const loose = frame.children.filter(
    (node) => isShown(node) && node.element.props.locked !== true,
  );
  for (const pile of piles(loose)) {
    const group = { id: newId(), type: "group", props: {} } as const;
    operations.push(
      ...holdTogether(
        now,
        pile.map(({ element }) => element.id),
        group,
        0,
      ),
    );
    now = treeAfter(tree, operations);
  }
  const held = now.nodes.get(id)!.children;
  const items = held
    .filter(isShown)
    .map((node): DesignLooseItem => ({ id: node.element.id, rect: rectOf(node) }));
  const { layout, order, filling } = layoutFrom(frame.box, items);
  const across = layout.mode === "row" ? "vertical" : "horizontal";

  const others = held.filter(({ element }) => !order.includes(element.id));
  const wanted = [...order, ...others.map(({ element }) => element.id)];
  if (wanted.some((each, index) => each !== held[index]!.element.id)) {
    const { orders } = placeDesignElements([], 0, wanted.length);
    wanted.forEach((each, index) =>
      operations.push(moveOf(now.nodes.get(each)!.element, orders[index]!)),
    );
  }
  for (const node of held) {
    const { type, props } = node.element;
    const isStraightened = isShown(node) && isTilted(node);
    const straight = isStraightened ? { type, props: { ...props, rotation: 0 } } : { type, props };
    const fills = filling.has(node.element.id) && canFill(straight, across);
    const stale = fillsOf(node);
    const patch: DesignProps = {
      ...(isStraightened && { rotation: null }),
      ...((fills || stale.length > 0) && {
        sizing: { ...unsaid(stale), ...(fills && { [across]: "fill" }) },
      }),
    };
    if (Object.keys(patch).length > 0) operations.push(updateOf(node.element, patch));
  }
  // What it said before it was free counts no more.
  const { layout: before } = frame.element.props;
  const cleared =
    typeof before === "object" && before !== null
      ? Object.fromEntries(Object.keys(before).map((setting) => [setting, null]))
      : {};
  operations.push(updateOf(frame.element, { layout: { ...cleared, ...layout } }));
  return asOneBatch(tree, operations);
}

/** A frame leaves what it holds exactly where it has put it. */
export function freeFrame(tree: DesignTree, id: string): Operations {
  const frame = tree.nodes.get(id);
  const layout = autoLayoutOf(frame?.element);
  if (frame === undefined || layout === null) return [];
  const children = frame.children.filter(isShown).flatMap((node) => {
    const { element, box } = node;
    const isGroup = isDesignGroup(element.type);
    const settings = isGroup ? (["x", "y"] as const) : (["x", "y", "width", "height"] as const);
    const moved = settings.filter((setting) => box[setting] !== (element.props[setting] ?? 0));
    const { sizing, ...kept } = unstretched(element, stretchedSides(element, layout));
    const stale = { ...unsaid(fillsOf(node)), ...sizing };
    const patch: DesignProps = {
      ...Object.fromEntries(moved.map((setting) => [setting, box[setting]])),
      ...kept,
      ...(Object.keys(stale).length > 0 && { sizing: stale }),
    };
    return Object.keys(patch).length === 0 ? [] : [updateOf(element, patch)];
  });
  const sizing = sizingOf(frame.element, layoutAround(tree, frame.element));
  const hugged = SIDES.filter((side) => sizing[side] === "hug");
  return [
    ...children,
    updateOf(frame.element, {
      layout: null,
      ...(hugged.length > 0 && {
        ...Object.fromEntries(hugged.map((side) => [LENGTHS[side], frame.box[LENGTHS[side]]])),
        sizing: unsaid(hugged),
      }),
    }),
  ];
}

/** What a side of an element can follow. One choice is none. */
export function sizingsFor(
  tree: DesignTree,
  { element }: DesignNode,
  side: DesignSide,
): ReadonlyArray<DesignSizing> {
  const isInLayout = layoutAround(tree, element) !== null;
  const { type, props } = element;
  // It is as tall as its words, in a width of its own.
  if (isDesignNote(element)) {
    if (side === "vertical") return ["hug"];
    return isInLayout ? ["fixed", "fill"] : ["fixed"];
  }
  const canHug = autoLayoutOf(element) !== null || (type === "text" && isInLayout);
  // A line of words becomes a paragraph when its frame gives its width.
  const filled = type === "text" ? { ...element, props: { ...props, grow: "height" } } : element;
  return [
    "fixed",
    ...(isInLayout && canFill(filled, side) ? (["fill"] as const) : []),
    ...(canHug ? (["hug"] as const) : []),
  ];
}

/**
 * Says what a side of an element follows. A frame cannot take the size of what it holds from what
 * takes its own size from it: the other one of the two keeps the size it has.
 */
export function sizeAs(
  tree: DesignTree,
  node: DesignNode,
  side: DesignSide,
  sizing: DesignSizing,
): Operations {
  const { element, box, children } = node;
  const length = LENGTHS[side];
  const isText = element.type === "text";
  const { grow } = element.props;
  const said = (value: DesignSizing | null) => ({ sizing: { [side]: value } });
  if (sizing === "fixed") {
    const stopped =
      side === "horizontal" ? grow === "width" : grow === "width" || grow === "height";
    return [
      updateOf(element, {
        [length]: box[length],
        ...said(null),
        ...(isText &&
          stopped && { grow: side === "horizontal" ? "height" : "none", width: box.width }),
      }),
    ];
  }
  if (sizing === "fill") {
    const holder = tree.nodes.get(element.parentId ?? "");
    const isHugged =
      holder !== undefined &&
      sizingOf(holder.element, layoutAround(tree, holder.element))[side] === "hug";
    return [
      updateOf(element, {
        ...said("fill"),
        ...(isText &&
          side === "horizontal" &&
          grow === "width" && { grow: "height", width: box.width }),
      }),
      ...(isHugged ? sizeAs(tree, holder, side, "fixed") : []),
    ];
  }
  if (isText) {
    return [
      updateOf(
        element,
        side === "horizontal"
          ? { grow: "width", ...said(null) }
          : { ...(grow !== "width" && { grow: "height" }), ...said(null) },
      ),
    ];
  }
  const layout = autoLayoutOf(element);
  const filling = children.filter(
    (child) => isShown(child) && sizingOf(child.element, layout)[side] === "fill",
  );
  return [
    updateOf(element, said("hug")),
    ...filling.flatMap((child) => sizeAs(tree, child, side, "fixed")),
  ];
}

/**
 * The rows of the layers: what a page holds, as a list. What is in front comes first, in the list
 * as in the drawing.
 */
import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignOperation } from "@yunoo/contracts";
import { holdsDesignElements } from "@yunoo/shared/designElement";

import { heldBy, placeAt, updateOf } from "../designChanges";
import { PAGE_SPACE, rounded, spaceInside } from "../designGeometry";
import {
  type DesignNode,
  type DesignTree,
  designTree,
  isInside,
  isLocked,
  placeOf,
} from "../designTree";

export interface LayerRow {
  readonly id: string;
  readonly node: DesignNode;
  readonly name: string;
  /** The part of the name that was looked for, null for a row that only holds others. */
  readonly found: readonly [from: number, to: number] | null;
  /** 1 for what the page itself holds. */
  readonly level: number;
  /** Its place among the rows of the same holder, from 1. */
  readonly position: number;
  readonly count: number;
  /** Null when it holds nothing. */
  readonly isOpen: boolean | null;
  /** Itself or by what holds it. */
  readonly isHidden: boolean;
  readonly isLocked: boolean;
}

/** Without accents or case. */
const folded = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Where `query` is in `name`, whatever the accents and the case. */
export function foundIn(name: string, query: string): readonly [from: number, to: number] | null {
  const wanted = folded(query.trim());
  if (wanted === "") return null;
  let text = "";
  /** For each letter of `text`, where the one it comes from starts and ends in `name`. */
  const spans: Array<[from: number, to: number]> = [];
  let at = 0;
  for (const letter of name) {
    const plain = folded(letter);
    const end = at + letter.length;
    // An accent written on its own belongs to the letter before it.
    if (plain === "" && spans.length > 0) spans.at(-1)![1] = end;
    for (let unit = 0; unit < plain.length; unit++) spans.push([at, end]);
    text += plain;
    at = end;
  }
  const start = text.indexOf(wanted);
  return start === -1 ? null : [spans[start]![0], spans[start + wanted.length - 1]![1]];
}

/**
 * The rows that show: what the open elements hold, or, with a `query`, the elements it finds and
 * all that holds them.
 */
export function layerRows(
  tree: DesignTree,
  open: ReadonlySet<string>,
  query: string,
  nameOf: (node: DesignNode) => string,
): ReadonlyArray<LayerRow> {
  const isSearch = query.trim() !== "";
  const rowsOf = (
    held: ReadonlyArray<DesignNode>,
    above: Pick<LayerRow, "level" | "isHidden" | "isLocked">,
  ): Array<LayerRow> => {
    const shown = held.toReversed().flatMap((node) => {
      const { id, props } = node.element;
      const name = nameOf(node);
      const own = {
        level: above.level + 1,
        isHidden: above.isHidden || props.hidden === true,
        isLocked: above.isLocked || props.locked === true,
      };
      const found = isSearch ? foundIn(name, query) : null;
      const isOpen = isSearch || open.has(id);
      const inside = isOpen ? rowsOf(node.children, own) : [];
      if (isSearch && found === null && inside.length === 0) return [];
      const holds = isSearch ? inside.length > 0 : node.children.length > 0;
      return [{ row: { id, node, name, found, ...own, isOpen: holds ? isOpen : null }, inside }];
    });
    const rows: Array<LayerRow> = [];
    shown.forEach(({ row, inside }, index) => {
      rows.push({ ...row, position: index + 1, count: shown.length });
      for (const each of inside) rows.push(each);
    });
    return rows;
  };
  return rowsOf(tree.top, { level: 0, isHidden: false, isLocked: false });
}

/** Where a layer goes: right behind another one, or in front of all that its holder has. */
export interface LayerSpot {
  readonly holder: string;
  readonly behind: string | null;
}

const canGoInto = (tree: DesignTree, id: string, holder: string): boolean => {
  if (holder === tree.page) return true;
  const type = tree.nodes.get(holder)?.element.type;
  return (
    type !== undefined &&
    holdsDesignElements(type) &&
    !isInside(tree, holder, id) &&
    !isLocked(tree, holder)
  );
};

/** Another layer's row takes what is let go on its middle, and leaves what is near its edges. */
const EDGE = 0.25;

/**
 * Where a layer that is dragged would go. `at` is where the pointer is, in rows from the top.
 * Between two rows, `level` says which of the open elements that end there takes it, and `gap` is how
 * many rows are above. It is null when the layer goes into the row under the pointer.
 */
export function layerSpotAt(
  tree: DesignTree,
  rows: ReadonlyArray<LayerRow>,
  id: string,
  at: number,
  level: number,
): (LayerSpot & { readonly level: number; readonly gap: number | null }) | null {
  const over = Math.max(0, Math.min(rows.length - 1, Math.floor(at)));
  const part = at - over;
  const row = rows[over];
  if (row === undefined || !tree.nodes.has(id)) return null;
  if (part >= EDGE && part <= 1 - EDGE && row.id !== id && canGoInto(tree, id, row.id)) {
    return { holder: row.id, behind: null, level: row.level + 1, gap: null };
  }
  const gap = part < 0.5 ? over : over + 1;
  const above = rows[gap - 1];
  if (above === undefined) return { holder: tree.page, behind: null, level: 1, gap };
  const lowest = rows[gap]?.level ?? 1;
  const highest = above.isOpen === true ? above.level + 1 : above.level;
  const wanted = Math.max(lowest, Math.min(highest, level));
  if (wanted > above.level) {
    return canGoInto(tree, id, above.id)
      ? { holder: above.id, behind: null, level: wanted, gap }
      : null;
  }
  let { element } = above.node;
  for (let up = above.level; up > wanted; up--)
    element = tree.nodes.get(element.parentId!)!.element;
  const holder = element.parentId!;
  return element.id !== id && canGoInto(tree, id, holder)
    ? { holder, behind: element.id, level: wanted, gap }
    : null;
}

export type LayerStep = "forward" | "backward" | "in" | "out";

/** Where a key takes a layer: past the next one, into the one above it, or out of its holder. */
export function layerStepTo(tree: DesignTree, id: string, step: LayerStep): LayerSpot | null {
  const holder = tree.nodes.get(id)?.element.parentId;
  if (holder === undefined || holder === null) return null;
  /** Right in front of an element: behind the one that was. */
  const inFrontOf = (within: string, other: string): LayerSpot => {
    const siblings = heldBy(tree, within).filter((sibling) => sibling.id !== id);
    const index = siblings.findIndex((sibling) => sibling.id === other);
    return { holder: within, behind: siblings[index + 1]?.id ?? null };
  };
  const siblings = heldBy(tree, holder);
  const index = siblings.findIndex((sibling) => sibling.id === id);
  const next = siblings[index + 1];
  const last = siblings[index - 1];
  switch (step) {
    case "forward":
      return next === undefined ? null : inFrontOf(holder, next.id);
    case "backward":
      return last === undefined ? null : { holder, behind: last.id };
    case "in":
      return next !== undefined && canGoInto(tree, id, next.id)
        ? { holder: next.id, behind: null }
        : null;
    case "out": {
      const outer = tree.nodes.get(holder)?.element.parentId ?? null;
      return outer === null ? null : inFrontOf(outer, holder);
    }
  }
}

/** Puts a layer in its new spot, and leaves everything where it is seen on the page. */
export function moveLayer(
  tree: DesignTree,
  id: string,
  { holder, behind }: LayerSpot,
): ReadonlyArray<DesignOperation> {
  const node = tree.nodes.get(id);
  if (node === undefined || isLocked(tree, id) || !canGoInto(tree, id, holder)) return [];
  const siblings = heldBy(tree, holder);
  const others = siblings.filter((sibling) => sibling.id !== id);
  const index =
    behind === null ? others.length : others.findIndex((sibling) => sibling.id === behind);
  if (index === -1) return [];
  if (node.element.parentId === holder && siblings[index]?.id === id) return [];
  const moved = placeAt(tree, id, placeOf(tree, node), holder, {}, index);
  return withGroupsStill(tree, moved, [node.element.parentId!, holder]);
}

/**
 * A group without a size of its own is as large as what it holds, and turns around its middle: with
 * something more or less in it, a turned one would take all the rest along.
 */
function withGroupsStill(
  tree: DesignTree,
  operations: ReadonlyArray<DesignOperation>,
  holders: ReadonlyArray<string>,
): ReadonlyArray<DesignOperation> {
  const elements = new Map([...tree.nodes].map(([id, { element }]) => [id, element]));
  const all = [...operations];
  for (const start of holders) {
    for (let at: string | null = start; at !== null;) {
      const before = tree.nodes.get(at);
      if (before === undefined) break;
      const { element, box } = before;
      if (element.type === "group" && box.rotation !== 0) {
        const now = designTree(withDesignOperations(elements, all), tree.page, tree.fonts);
        const after = now.nodes.get(at)!.box;
        const [was, is] = [spaceInside(PAGE_SPACE, box), spaceInside(PAGE_SPACE, after)];
        const x = rounded(after.x + was.x - is.x, 3);
        const y = rounded(after.y + was.y - is.y, 3);
        if (x !== rounded(after.x, 3) || y !== rounded(after.y, 3)) {
          all.push(updateOf(element, { x, y }));
        }
      }
      at = element.parentId;
    }
  }
  return all;
}

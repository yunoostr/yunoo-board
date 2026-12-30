// @effect-diagnostics nodeBuiltinImport:off
/** A design file as a bot goes through it: a tree, one short line per element. */
import * as NodeCrypto from "node:crypto";

import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { isAttachedLine, isInDesignFlow, lineTarget } from "@yunoo/shared/designArrows";
import { DESIGN_COPY, holdsDesignStates, isDesignComponent } from "@yunoo/shared/designCopies";
import {
  autoLayoutOf,
  type DesignAutoLayout,
  type DesignSizing,
  sizingOf,
} from "@yunoo/shared/designLayout";
import { isSavedDesign } from "@yunoo/shared/designLibrary";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";

import { isObject } from "./json.ts";

export interface DesignInside {
  readonly count: number;
  /** Changes when anything inside does. */
  readonly code: string;
}

export interface DesignTree {
  readonly get: (id: string) => DesignElement | undefined;
  /** In order: the first is drawn under the others. */
  readonly childrenOf: (id: string | null) => ReadonlyArray<DesignElement>;
  /** All an element holds, at any depth; undefined for one that holds nothing. */
  readonly insideOf: (id: string) => DesignInside | undefined;
}

export const designTree = (elements: ReadonlyArray<DesignElement>): DesignTree => {
  const byId = new Map(elements.map((element) => [String(element.id), element]));
  const children = new Map<string | null, Array<DesignElement>>();
  for (const element of elements) {
    const siblings = children.get(element.parentId);
    if (siblings === undefined) children.set(element.parentId, [element]);
    else siblings.push(element);
  }
  for (const siblings of children.values()) siblings.sort(compareDesignSiblings);
  const childrenOf = (id: string | null) => children.get(id) ?? [];
  const known = new Map<string, DesignInside | undefined>();
  const insideOf = (id: string): DesignInside | undefined => {
    if (known.has(id)) return known.get(id);
    const held = childrenOf(id);
    let inside: DesignInside | undefined;
    if (held.length > 0) {
      const hash = NodeCrypto.createHash("sha256");
      let count = 0;
      for (const child of held) {
        const deeper = insideOf(child.id);
        hash.update(`${child.id}:${child.version}:${deeper?.code ?? ""};`);
        count += 1 + (deeper?.count ?? 0);
      }
      inside = { count, code: hash.digest("hex").slice(0, 8) };
    }
    known.set(id, inside);
    return inside;
  };
  return { get: (id) => byId.get(id), childrenOf, insideOf };
};

/** What a component is called: a state after the frame that holds it, as "Card/Hover". */
export const componentName = (
  tree: DesignTree,
  { parentId, props: { name } }: DesignElement,
): string | undefined => {
  if (typeof name !== "string") return undefined;
  const holder = parentId === null ? undefined : tree.get(parentId);
  const isState = holder !== undefined && holdsDesignStates(holder);
  return isState && typeof holder.props.name === "string" ? `${holder.props.name}/${name}` : name;
};

/** On one line and short, so nothing a design holds can pass for a line of the list. */
export const quoted = (text: string, longest = 40) => {
  const line = text.replace(/[\s\p{C}]+/gu, " ").trim();
  const characters = Array.from(line);
  return JSON.stringify(
    characters.length > longest ? `${characters.slice(0, longest).join("")}…` : line,
  );
};

export const shown = (value: number) => String(Math.round(value * 100) / 100);

interface Run {
  readonly text: string;
  /** Only where it differs from the whole text. */
  readonly settings: DesignProps;
}

/** The parts of a text, in order. */
export const runsOf = ({ runs }: DesignProps): ReadonlyArray<Run> =>
  isObject(runs)
    ? Object.entries(runs)
        .flatMap(([id, run]) =>
          isObject(run) && typeof run.order === "string" && typeof run.text === "string"
            ? [{ id, order: run.order, text: run.text, settings: run }]
            : [],
        )
        .toSorted(compareDesignSiblings)
    : [];

export const textOf = (props: DesignProps): string =>
  runsOf(props)
    .map(({ text }) => text)
    .join("");

const numberOf = (props: DesignProps, setting: string) => {
  const value = props[setting];
  return typeof value === "number" ? value : undefined;
};

export const boxOf = ({ props }: DesignElement) => ({
  x: numberOf(props, "x") ?? 0,
  y: numberOf(props, "y") ?? 0,
  width: numberOf(props, "width"),
  height: numberOf(props, "height"),
});

/** `342×32`, with fill or hug for a side that follows its frame or what it holds. */
export const sizeShown = (element: DesignElement, holder: DesignAutoLayout | null) => {
  const { width, height } = boxOf(element);
  const sizing = sizingOf(element, holder);
  const isAuto = holder !== null || autoLayoutOf(element) !== null;
  // A text that a screen measures says so while no size of it is known.
  const isMeasured = element.props.grow === "width" || element.props.grow === "height";
  const side = (follows: DesignSizing, length: number | undefined) =>
    follows !== "fixed" && (isAuto || (isMeasured && length === undefined))
      ? follows
      : length === undefined
        ? undefined
        : shown(length);
  const [across, down] = [side(sizing.horizontal, width), side(sizing.vertical, height)];
  return across === undefined || down === undefined ? undefined : `${across}×${down}`;
};

/** `a1→b2`: what the ends of a line hang on, nothing for a free one. */
export const joinsOf = (tree: DesignTree, line: DesignElement) =>
  (["from", "to"] as const).map((end) => lineTarget(tree.get, line, end)?.id ?? "").join("→");

/** `k3f9 text "Title" v2 24,60 342×32 "Good morning"` */
const line = (
  element: DesignElement,
  depth: number,
  inside: DesignInside | undefined,
  holder: DesignAutoLayout | null,
  component: string | undefined,
  joins: string | undefined,
) => {
  const { id, type, version, props } = element;
  const { x, y } = boxOf(element);
  const isSaved = isSavedDesign(type);
  const says = (value: DesignProps[string] | undefined, before = "") =>
    typeof value === "string" || typeof value === "number"
      ? `${before}${quoted(String(value)).slice(1, -1)}`
      : undefined;
  return [
    `${" ".repeat(depth)}${id} ${isDesignComponent(element) ? "component " : holdsDesignStates(element) ? "variants " : ""}${quoted(type).slice(1, -1)}`,
    typeof props.name === "string" ? quoted(props.name) : undefined,
    // Without a name of its own, a copy goes by that of its component.
    component !== undefined && component !== props.name ? `of ${quoted(component)}` : undefined,
    `v${version}`,
    // Where its frame puts it, its x and y say nothing.
    type === "page" || isSaved || holder !== null || joins !== undefined
      ? undefined
      : `${shown(x)},${shown(y)}`,
    joins ?? sizeShown(element, holder),
    ...(type === "color" ? [says(props.light), says(props.dark, "dark ")] : []),
    ...(type === "text-style"
      ? [says(props.fontSize), says(props.fontFamily), says(props.fontWeight)]
      : []),
    says(props.colorMode),
    autoLayoutOf(element)?.direction,
    props.hidden === true ? "hidden" : undefined,
    props.locked === true ? "locked" : undefined,
    says(props.note, "note "),
    type === "text" ? `text ${quoted(textOf(props))}` : undefined,
    inside === undefined ? undefined : `holds ${inside.count} #${inside.code}`,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
};

export interface DesignListing {
  /** How many there are in all, on every part of the list. */
  readonly total: number;
  readonly elements: string;
  /** The last one listed, when others follow. */
  readonly next?: string;
}

/** Null when `after` is not in the list any more. */
export const listDesign = (
  tree: DesignTree,
  { inside, after, limit }: { inside?: string; after?: string; limit: number },
): DesignListing | null => {
  const all: Array<{ readonly element: DesignElement; readonly depth: number }> = [];
  const walk = (parent: string | null, depth: number) => {
    for (const element of tree.childrenOf(parent)) {
      all.push({ element, depth });
      walk(element.id, depth + 1);
    }
  };
  walk(inside ?? null, 0);
  const start = after === undefined ? 0 : all.findIndex(({ element }) => element.id === after) + 1;
  if (after !== undefined && start === 0) return null;
  const part = all.slice(start, start + limit);
  const last = part.at(-1);
  return {
    total: all.length,
    elements: part
      .map(({ element, depth }) => {
        const holder = element.parentId === null ? undefined : tree.get(element.parentId);
        const shows =
          element.type === DESIGN_COPY ? tree.get(String(element.props.component)) : undefined;
        const component = shows && (componentName(tree, shows) ?? shows.id);
        const layout = isInDesignFlow(element) ? autoLayoutOf(holder) : null;
        const joins = isAttachedLine(element) ? joinsOf(tree, element) : undefined;
        return line(element, depth, tree.insideOf(element.id), layout, component, joins);
      })
      .join("\n"),
    ...(last !== undefined && start + limit < all.length && { next: last.element.id }),
  };
};

import type { AutomationStep } from "@yunoo/contracts";

import type { CanvasNode, CanvasPath, Place } from "../../automations/automationCanvas.logic";

export const CARD_WIDTH = 256;
export const CARD_HEIGHT = 60;
/** Between two cards of one path. */
const LINK = 44;
/** Under a step with two paths: the bar that splits them, then the word of each. */
const SPLIT = 72;
const SPLIT_BAR = 24;
const SPLIT_WORD = 46;
/** From a card down to the "+" at the end of its path. */
const TO_END = 24;
const END_SIZE = 22;
const JOIN_HEIGHT = 24;
const BETWEEN_PATHS = 84;
const CORNER = 12;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Every `x` is the middle of what it places. */
export interface StepsLayout {
  readonly width: number;
  readonly height: number;
  readonly cards: ReadonlyArray<Point & { readonly node: CanvasNode }>;
  readonly links: ReadonlyArray<{
    readonly place: Place;
    readonly path: string;
    /** Where it touches a card. */
    readonly joints: ReadonlyArray<Point>;
    /** The step it leads to; absent at the end of a path. */
    readonly to?: string;
  }>;
  /** Where a step can be added on a link, or at the end of a path. */
  readonly adds: ReadonlyArray<Point & { readonly place: Place; readonly isEnd: boolean }>;
  /** A path that goes on with a step drawn elsewhere. */
  readonly joins: ReadonlyArray<Point & { readonly place: Place; readonly step: AutomationStep }>;
  readonly words: ReadonlyArray<Point & { readonly place: Place }>;
}

interface Drawn extends Omit<StepsLayout, "width" | "height"> {
  readonly bottom: number;
}

const HALF = CARD_WIDTH / 2;
const NOTHING: Omit<Drawn, "bottom"> = {
  cards: [],
  links: [],
  adds: [],
  joins: [],
  words: [],
};

/** From one card's bottom to what is under it, over the bar when they are not in line. */
function linkPath(from: Point, to: Point) {
  if (from.x === to.x) return `M${from.x} ${from.y}V${to.y}`;
  const bar = from.y + SPLIT_BAR;
  const side = to.x > from.x ? CORNER : -CORNER;
  return `M${from.x} ${from.y}V${bar - CORNER}Q${from.x} ${bar} ${from.x + side} ${bar}H${to.x - side}Q${to.x} ${bar} ${to.x} ${bar + CORNER}V${to.y}`;
}

function drawPath(path: CanvasPath, from: Point, x: number, isReadOnly: boolean): Drawn {
  const { place } = path;
  const isBranch = place.branch !== undefined;
  const words = isBranch ? [{ place, x, y: from.y + SPLIT_WORD }] : [];
  if (path.kind === "step") {
    const to = { x, y: from.y + (isBranch ? SPLIT : LINK) };
    const below = drawFrom(path.node, x, to.y, isReadOnly);
    return {
      ...below,
      links: [
        { place, path: linkPath(from, to), joints: [from, to], to: path.node.id },
        ...below.links,
      ],
      adds: isReadOnly
        ? below.adds
        : [
            // Beside its word on a path of a branch, which has no room under it.
            isBranch
              ? { place, isEnd: false, x: x + 40, y: from.y + SPLIT_WORD }
              : { place, isEnd: false, x, y: (from.y + to.y) / 2 },
            ...below.adds,
          ],
      words: [...words, ...below.words],
    };
  }
  const to = { x, y: from.y + (isBranch ? SPLIT : TO_END) };
  const link = { place, path: linkPath(from, to), joints: [from] };
  if (path.kind === "joins") {
    return {
      ...NOTHING,
      links: [link],
      joins: [{ place, step: path.step, x, y: to.y + JOIN_HEIGHT / 2 }],
      words,
      bottom: to.y + JOIN_HEIGHT,
    };
  }
  // Under a last step to look at nothing follows; a path with no step still shows.
  if (isReadOnly) {
    return isBranch
      ? {
          ...NOTHING,
          links: [{ ...link, path: linkPath(from, { x, y: from.y + SPLIT_WORD }) }],
          words,
          bottom: from.y + SPLIT_WORD,
        }
      : { ...NOTHING, bottom: from.y };
  }
  return {
    ...NOTHING,
    links: [link],
    adds: [{ place, isEnd: true, x, y: to.y + END_SIZE / 2 }],
    words,
    bottom: to.y + END_SIZE,
  };
}

function drawFrom(node: CanvasNode, x: number, y: number, isReadOnly: boolean): Drawn {
  const card = { node, x, y };
  const from = { x, y: y + CARD_HEIGHT };
  const [first, second] = node.paths;
  if (first === undefined) return { ...NOTHING, cards: [card], bottom: from.y };
  if (second === undefined) {
    const only = drawPath(first, from, x, isReadOnly);
    return { ...only, cards: [card, ...only.cards] };
  }
  const { half } = splitOf(first, second);
  const left = drawPath(first, from, x - half, isReadOnly);
  const right = drawPath(second, from, x + half, isReadOnly);
  return {
    bottom: Math.max(left.bottom, right.bottom),
    cards: [card, ...left.cards, ...right.cards],
    links: [...left.links, ...right.links],
    adds: [...left.adds, ...right.adds],
    joins: [...left.joins, ...right.joins],
    words: [...left.words, ...right.words],
  };
}

/** How far a step and what is under it go on each side of its middle. */
interface Room {
  readonly left: number;
  readonly right: number;
}
const ONE_CARD: Room = { left: HALF, right: HALF };
/** A path with nothing yet: its word, then a "+". */
const NO_CARD: Room = { left: END_SIZE + 10, right: END_SIZE + 10 };

/** That room, and how far the middles of its two paths are from its own. */
function splitOf(yes: CanvasPath, no: CanvasPath) {
  const [left, right] = [roomOf(yes), roomOf(no)];
  const half = (left.right + BETWEEN_PATHS + right.left) / 2;
  return { half, room: { left: half + left.left, right: half + right.right } };
}

function roomOf(path: CanvasPath): Room {
  if (path.kind !== "step") return path.kind === "joins" ? ONE_CARD : NO_CARD;
  const [first, second] = path.node.paths;
  if (first === undefined) return ONE_CARD;
  const below = second === undefined ? roomOf(first) : splitOf(first, second).room;
  // Its own card may be wider than all that follows.
  return { left: Math.max(HALF, below.left), right: Math.max(HALF, below.right) };
}

/** Where each step, link and "+" goes, from a first step down. */
export function layoutSteps(root: CanvasNode, isReadOnly: boolean): StepsLayout {
  const { left, right } = roomOf({ kind: "step", place: { from: root.id }, node: root });
  const { bottom, ...drawn } = drawFrom(root, left, 0, isReadOnly);
  return { ...drawn, width: left + right, height: bottom };
}

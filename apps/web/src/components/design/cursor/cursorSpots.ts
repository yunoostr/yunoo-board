/** Where on the page a bot makes its gesture. */
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { autoLayoutOf } from "@yunoo/shared/designLayout";

import { type DesignPoint, rectOf } from "../designView";
import type { CursorSpot } from "./BotCursor";
import type { Hand } from "./hands";

/** Pixels between the last letter and the caret, which hides none of it. */
const BESIDE_TEXT = 6;

const GESTURES: { readonly [gesture: string]: Hand } = {
  point: "point",
  draw: "draw",
  write: "write",
  move: "move",
  grab: "grab",
};
/** A gesture of a newer version shows as pointing at the element. */
export const handOf = (gesture: string): Hand => GESTURES[gesture] ?? "point";

/** The page an element is on, itself for a page. Null when it is not in this file. */
export function pageOf(elements: DesignElements, id: string): string | null {
  const element = elements.get(id);
  if (element === undefined) return null;
  return element.parentId === null ? element.id : pageOf(elements, element.parentId);
}

const turned = ({ x, y }: DesignPoint, degrees: number): DesignPoint => {
  if (degrees === 0) return { x, y };
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: x * cos - y * sin, y: x * sin + y * cos };
};
const plus = (a: DesignPoint, b: DesignPoint) => ({ x: a.x + b.x, y: a.y + b.y });
const rotationOf = ({ props }: DesignElement) =>
  typeof props.rotation === "number" ? props.rotation : 0;

/** From inside an element, whose origin is its top left corner, to the page. */
function ontoPage(
  elements: DesignElements,
  element: DesignElement,
  point: DesignPoint,
): DesignPoint {
  if (element.parentId === null) return point;
  const { x, y, width, height } = rectOf(element);
  const middle = { x: width / 2, y: height / 2 };
  const inParent = plus(
    plus(turned({ x: point.x - middle.x, y: point.y - middle.y }, rotationOf(element)), middle),
    { x, y },
  );
  const parent = elements.get(element.parentId);
  return parent === undefined ? inParent : ontoPage(elements, parent, inParent);
}

/** Whether a frame around it decides where it is, whatever its settings say. */
const isInLayout = (elements: DesignElements, { parentId }: DesignElement): boolean => {
  const parent = elements.get(parentId ?? "");
  return parent !== undefined && (autoLayoutOf(parent) !== null || isInLayout(elements, parent));
};

const lettersOf = (runs: DesignProps[string] | undefined): number =>
  typeof runs !== "object" || runs === null
    ? 0
    : Object.values(runs).reduce<number>(
        (total, run) =>
          typeof run === "object" && run !== null && "text" in run && typeof run.text === "string"
            ? total + run.text.length
            : total,
        0,
      );

/**
 * The spot of a gesture, null for a page, which has no place of its own. `measured` gives what only
 * the screen knows of an element that is drawn: where it is, and the end of its text.
 */
export function spotOf(
  elements: DesignElements,
  id: string,
  hand: Hand,
  measured: MeasuredElement | null,
): CursorSpot | null {
  const element = elements.get(id);
  if (element === undefined || element.parentId === null) return null;
  const { width, height } = rectOf(element);
  const at = (x: number, y: number) => ontoPage(elements, element, { x, y });
  if (hand === "write") {
    return {
      at: measured?.textEnd ?? at(width, height / 2),
      aside: BESIDE_TEXT,
      letters: lettersOf(element.props.runs),
    };
  }
  // As a hand draws them: from corner to corner, and a line from end to end.
  if (hand === "draw") {
    return measured !== null && isInLayout(elements, element)
      ? { from: measured.from, at: measured.to }
      : { from: at(0, 0), at: at(width, height) };
  }
  return { at: measured?.middle ?? at(width / 2, height / 2) };
}

export interface MeasuredElement {
  /** The corners of the box around it. */
  readonly from: DesignPoint;
  readonly to: DesignPoint;
  readonly middle: DesignPoint;
  readonly textEnd: DesignPoint | null;
}

/** `origin` is the page's own origin on the screen. Null while the element is not drawn. */
export function measureElement(
  canvas: Element,
  origin: DesignPoint,
  zoom: number,
  id: string,
): MeasuredElement | null {
  const name = CSS.escape(id);
  const drawn = canvas.querySelector(
    `[data-design-element="${name}"], [data-design-frame="${name}"]`,
  );
  if (drawn === null) return null;
  const onPage = (x: number, y: number) => ({ x: (x - origin.x) / zoom, y: (y - origin.y) / zoom });
  // The box around a turned element has the same middle.
  const box = drawn.getBoundingClientRect();
  const letter = lastLetter(drawn);
  return {
    from: onPage(box.x, box.y),
    to: onPage(box.right, box.bottom),
    middle: onPage(box.x + box.width / 2, box.y + box.height / 2),
    textEnd: letter === null ? null : onPage(letter.right, letter.y + letter.height / 2),
  };
}

function lastLetter(drawn: Element): DOMRect | null {
  const texts = document.createTreeWalker(drawn, NodeFilter.SHOW_TEXT);
  let last: Node | null = null;
  while (texts.nextNode() !== null) if (texts.currentNode.textContent) last = texts.currentNode;
  if (last?.textContent == null) return null;
  const range = document.createRange();
  range.setStart(last, last.textContent.length - 1);
  range.setEnd(last, last.textContent.length);
  return range.getClientRects().item(0);
}

/** Follows a pencil from its press on: what it has drawn so far, then the curves it leaves. */
import type { DesignOperation } from "@yunoo/contracts";

import type { DesignTree } from "../designTree";
import type { DesignPoint } from "../designView";
import { drawPath } from "../pen/penChanges";
import { freeHolderAt } from "../pen/penGestures";
import { fitStroke, roughStroke } from "./fitStroke";

export interface DesignPencil {
  readonly width: number;
  /** False for a server that knows no round line. */
  readonly isRound: boolean;
}

/** How far a hand has to go for another point, and how far the curves may be from it, on screen. */
const STEP = 0.5;
const TOLERANCE = 1.2;
/** Of one stroke: minutes of drawing without a stop. Past it, one in two is left out. */
const MOST_POINTS = 20_000;
/** As many as can be shown while the hand goes on. */
const MOST_SHOWN = 4_000;

export interface PencilStroke {
  readonly id: string;
  readonly add: (points: ReadonlyArray<DesignPoint>) => void;
  /** `isDone` gives the curves it leaves; until then, straight lines through where the hand went. */
  readonly draw: (tree: DesignTree, isDone: boolean) => ReadonlyArray<DesignOperation>;
}

/** All points are on the page. */
export function pencilStroke(
  from: DesignPoint,
  {
    id,
    zoom,
    pencil,
  }: { readonly id: string; readonly zoom: number; readonly pencil: DesignPencil },
): PencilStroke {
  let points = [from];
  const { width, isRound } = pencil;
  return {
    id,
    add: (more) => {
      for (const point of more) {
        const last = points.at(-1)!;
        if (Math.hypot(point.x - last.x, point.y - last.y) * zoom >= STEP) points.push(point);
      }
      if (points.length > MOST_POINTS) points = points.filter((_, index) => index % 2 === 0);
    },
    draw: (tree, isDone) => {
      const every = Math.ceil(points.length / MOST_SHOWN);
      const path = isDone
        ? fitStroke(points, TOLERANCE / zoom)
        : roughStroke(points.filter((_, index) => index % every === 0));
      const stroke = { width, ...(isRound && { isRound }) };
      return drawPath(tree, freeHolderAt(tree, from), id, path, stroke).operations;
    },
  };
}

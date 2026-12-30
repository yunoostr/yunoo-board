/** Follows a pencil from its press on: what it has drawn so far, then the curves it leaves. */
import type { DesignOperation } from "@yunoo/contracts";

import type { DesignTree } from "../designTree";
import type { DesignPoint } from "../designView";
import { drawPath } from "../pen/penChanges";
import { freeHolderAt } from "../pen/penGestures";
import { fitStroke, roughStroke, spaced } from "./fitStroke";

export interface DesignPencil {
  readonly width: number;
  /** False for a server that knows no round line. */
  readonly isRound: boolean;
}

/** How far a hand has to go for another point, and how far the curves may be from it, on screen. */
const STEP = 0.5;
const TOLERANCE = 1.2;
/** Of one stroke, however long a hand scribbles: past it, points are farther from each other. */
const MOST_POINTS = 4_000;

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
  let latest = from;
  let step = STEP / zoom;
  const { width, isRound } = pencil;
  return {
    id,
    add: (more) => {
      for (const point of more) {
        const last = points.at(-1)!;
        if (Math.hypot(point.x - last.x, point.y - last.y) >= step) points.push(point);
        latest = point;
      }
      while (points.length > MOST_POINTS) {
        step *= 2;
        points = spaced(points, step);
      }
    },
    draw: (tree, isDone) => {
      const all = points.at(-1) === latest ? points : [...points, latest];
      const path = isDone ? fitStroke(all, TOLERANCE / zoom) : roughStroke(all);
      const stroke = { width, ...(isRound && { isRound }) };
      return drawPath(tree, freeHolderAt(tree, from), id, path, stroke).operations;
    },
  };
}

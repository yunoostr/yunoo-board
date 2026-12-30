/** Outlines as a PDF draws them: only lines and cubic curves. */
import type { PathCommand } from "fontkit/core";
import { designCurves, designPathFromSvg } from "@yunoo/shared/designPath";

import type { DesignPoint, DesignRect } from "../../designView";
import { nums } from "./pdfFile";

/** The `d` of an SVG path. */
export function pathOperators(d: string): string {
  const path = designPathFromSvg(d);
  if (path === null) throw new Error("An outline that cannot be read");
  return path
    .flatMap((part) => {
      const [first] = part.points;
      if (first === undefined) return [];
      const steps = designCurves(part).map(({ from, fromHandle, toHandle, to }) => {
        const isStraight =
          fromHandle.x === from.x &&
          fromHandle.y === from.y &&
          toHandle.x === to.x &&
          toHandle.y === to.y;
        return isStraight
          ? `${nums(to.x, to.y)} l`
          : `${nums(fromHandle.x, fromHandle.y, toHandle.x, toHandle.y, to.x, to.y)} c`;
      });
      return [`${nums(first.x, first.y)} m`, ...steps, ...(part.closed ? ["h"] : [])];
    })
    .join("\n");
}

export const rectOperators = ({ x, y, width, height }: DesignRect) =>
  `${nums(x, y, width, height)} re`;

/** The curves of a letter, each point first taken where `to` says. */
export function letterOperators(
  commands: ReadonlyArray<PathCommand>,
  to: (point: DesignPoint) => DesignPoint,
): string {
  let here: DesignPoint = { x: 0, y: 0 };
  const at = (args: ReadonlyArray<number>, index: number) =>
    to({ x: args[index]!, y: args[index + 1]! });
  return commands
    .map(({ command, args }) => {
      if (command === "closePath") return "h";
      const from = here;
      here = at(args, args.length - 2);
      const end = nums(here.x, here.y);
      if (command === "moveTo") return `${end} m`;
      if (command === "lineTo") return `${end} l`;
      const first = at(args, 0);
      if (command === "bezierCurveTo") {
        const second = at(args, 2);
        return `${nums(first.x, first.y, second.x, second.y)} ${end} c`;
      }
      // A quadratic curve has one handle, two thirds of the way from each end.
      const toward = (point: DesignPoint) =>
        nums(point.x + ((first.x - point.x) * 2) / 3, point.y + ((first.y - point.y) * 2) / 3);
      return `${toward(from)} ${toward(here)} ${end} c`;
    })
    .join("\n");
}

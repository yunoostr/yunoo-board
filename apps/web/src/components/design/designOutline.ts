/** The outline of what a CSS box cannot draw: lines, polygons, stars and paths. */
import type { DesignProps } from "@yunoo/contracts";

import { minus, plus } from "./designGeometry";
import { cornersOf, type DesignNode } from "./designTree";
import type { DesignPoint } from "./designView";

/** A row of points joined by straight lines. */
interface Chain {
  readonly points: ReadonlyArray<DesignPoint>;
  readonly closed: boolean;
}

/** An arrow head is this many times as long as its line is thick. */
const HEAD = 4;
const lineChains = (width: number, thickness: number, { start, end }: DesignProps) => {
  const head = thickness * HEAD;
  const headAt = (tip: number, back: number): Chain => ({
    points: [
      { x: back, y: -head },
      { x: tip, y: 0 },
      { x: back, y: head },
    ],
    closed: false,
  });
  return [
    {
      points: [
        { x: 0, y: 0 },
        { x: width, y: 0 },
      ],
      closed: false,
    },
    ...(start === "arrow" ? [headAt(0, head)] : []),
    ...(end === "arrow" ? [headAt(width, width - head)] : []),
  ];
};

/** Null for a path, which is not made of straight lines. The heads of a line follow its thickness. */
const chainsOf = ({ element, box }: DesignNode, thickness: number): ReadonlyArray<Chain> | null =>
  element.type === "path"
    ? null
    : element.type === "line"
      ? lineChains(box.width, thickness, element.props)
      : [{ points: cornersOf(element, box), closed: true }];

/** As the `d` of an SVG path. */
export function outlinePath(node: DesignNode, thickness = 0): string {
  const chains = chainsOf(node, thickness);
  if (chains === null) {
    const { data } = node.element.props;
    return typeof data === "string" ? data : "";
  }
  return chains
    .map(({ points, closed }) => {
      const through = points.map(({ x, y }) => `${x},${y}`).join("L");
      return `M${through}${closed ? "Z" : ""}`;
    })
    .join("");
}

const DASHES = { solid: undefined, dashed: [3, 2], dotted: [1, 1] } as const;
export const outlineDashes = ({
  style,
  width,
}: {
  readonly style: keyof typeof DASHES;
  readonly width: number;
}) => DASHES[style]?.map((share) => share * width).join(" ");

/** SVG's own: past it, a corner is cut instead of pointed. */
const MITER_LIMIT = 4;
const scaled = ({ x, y }: DesignPoint, by: number) => ({ x: x * by, y: y * by });

/** The outermost points of a stroke. Null for a path, whose corners are not known. */
export function strokeReach(
  node: DesignNode,
  thickness: number,
): ReadonlyArray<DesignPoint> | null {
  const half = thickness / 2;
  return (
    chainsOf(node, thickness)?.flatMap(({ points, closed }) =>
      points.flatMap((point, index) => {
        const before = closed || index > 0 ? points.at(index - 1) : undefined;
        const after = closed ? points[(index + 1) % points.length] : points[index + 1];
        const sides = [before && minus(point, before), after && minus(after, point)].flatMap(
          (side) => {
            const length = side === undefined ? 0 : Math.hypot(side.x, side.y);
            return side === undefined || length === 0
              ? []
              : [{ x: -side.y / length, y: side.x / length }];
          },
        );
        const [first, second] = sides;
        const across = sides.map((side) => scaled(side, half));
        if (first !== undefined && second !== undefined) {
          const both = plus(first, second);
          const bend = Math.hypot(both.x, both.y) / 2;
          if (bend * MITER_LIMIT >= 1) across.push(scaled(both, half / (2 * bend * bend)));
        }
        return across.flatMap((reach) => [plus(point, reach), minus(point, reach)]);
      }),
    ) ?? null
  );
}
/** How far the stroke of a path may go past the path itself. */
export const pathStrokeReach = (thickness: number) => (thickness / 2) * MITER_LIMIT;

/** The outline of what a CSS box cannot draw: lines, polygons, stars and paths. */
import { writeDesignPath } from "@yunoo/shared/designPath";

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
const headsOf = ({ element, box, curve }: DesignNode, thickness: number): ReadonlyArray<Chain> => {
  const head = thickness * HEAD;
  const [first, last] = curve?.[0]?.points ?? [];
  /** `way` is where the line leaves the tip for. */
  const headAt = (tip: DesignPoint, way: DesignPoint): Chain => {
    const length = Math.hypot(way.x, way.y) || 1;
    const back = { x: (way.x / length) * head, y: (way.y / length) * head };
    return {
      points: [
        { x: tip.x + back.x + back.y, y: tip.y + back.y - back.x },
        tip,
        { x: tip.x + back.x - back.y, y: tip.y + back.y + back.x },
      ],
      closed: false,
    };
  };
  const [start, end] = [
    { x: 0, y: 0 },
    { x: box.width, y: 0 },
  ];
  return [
    ...(element.props.start === "arrow" ? [headAt(start, first?.out ?? { x: 1, y: 0 })] : []),
    ...(element.props.end === "arrow"
      ? [headAt(end, last?.in ? minus(last.in, end) : { x: -1, y: 0 })]
      : []),
  ];
};
const lineChains = (node: DesignNode, thickness: number): ReadonlyArray<Chain> => [
  {
    points: [
      { x: 0, y: 0 },
      { x: node.box.width, y: 0 },
    ],
    closed: false,
  },
  ...headsOf(node, thickness),
];

/** Null for a path, which is not made of straight lines. The heads of a line follow its thickness. */
const chainsOf = (node: DesignNode, thickness: number): ReadonlyArray<Chain> | null =>
  node.element.type === "path"
    ? null
    : node.element.type === "line"
      ? lineChains(node, thickness)
      : [{ points: cornersOf(node.element, node.box), closed: true }];

/** As the `d` of an SVG path. */
export function outlinePath(node: DesignNode, thickness = 0): string {
  const { curve } = node;
  const chains = curve === undefined ? chainsOf(node, thickness) : headsOf(node, thickness);
  if (chains === null) {
    const { data } = node.element.props;
    return typeof data === "string" ? data : "";
  }
  const heads = chains
    .map(({ points, closed }) => {
      const through = points.map(({ x, y }) => `${x},${y}`).join("L");
      return `M${through}${closed ? "Z" : ""}`;
    })
    .join("");
  return curve === undefined ? heads : writeDesignPath(curve) + heads;
}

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

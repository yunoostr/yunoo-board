/** The outline of each shape in its own box, the same for the client and the server. */
import type { DesignProps } from "@yunoo/contracts";

type Json = DesignProps[string];
interface Size {
  readonly width: number;
  readonly height: number;
}
interface Spot {
  readonly x: number;
  readonly y: number;
}

const numberOr = (value: Json | undefined, other: number) =>
  typeof value === "number" ? value : other;

export const DESIGN_CORNERS = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;
export type DesignCorner = (typeof DESIGN_CORNERS)[number];
export const cornerRadii = (corners: Json | undefined): Readonly<Record<DesignCorner, number>> => {
  const radii =
    typeof corners === "object" && corners !== null && !Array.isArray(corners)
      ? (corners as DesignProps)
      : {};
  const of = (corner: DesignCorner) => numberOr(radii[corner], 0);
  return {
    topLeft: of("topLeft"),
    topRight: of("topRight"),
    bottomRight: of("bottomRight"),
    bottomLeft: of("bottomLeft"),
  };
};

/** From the top left one, clockwise. As CSS does, those that do not fit on a side shrink together. */
export function fittedRadii({ width, height }: Size, corners: Json | undefined) {
  const radii = cornerRadii(corners);
  const { topLeft, topRight, bottomRight, bottomLeft } = radii;
  const share = Math.min(
    1,
    ...[
      [width, topLeft + topRight],
      [width, bottomLeft + bottomRight],
      [height, topLeft + bottomLeft],
      [height, topRight + bottomRight],
    ].map(([side, taken]) => (taken! > 0 ? side! / taken! : 1)),
  );
  return DESIGN_CORNERS.map((corner) => radii[corner] * share) as [number, number, number, number];
}

/** The edge of a box with round corners, `out` units outside it: a stroke is centered on that. */
export function boxPath(size: Size, corners: Json | undefined, out: number) {
  const { width, height } = size;
  const [a, b, c, d] = fittedRadii(size, corners).map((radius) =>
    radius === 0 ? 0 : Math.max(0, radius + out),
  ) as [number, number, number, number];
  // A stroke wider than the box, held inside it, has its middle where the sides meet.
  const [left, right] = out < -width / 2 ? [width / 2, width / 2] : [-out, width + out];
  const [top, bottom] = out < -height / 2 ? [height / 2, height / 2] : [-out, height + out];
  const arc = (radius: number, x: number, y: number) =>
    radius === 0 ? "" : `A${radius},${radius} 0 0 1 ${x},${y}`;
  return [
    `M${left + a},${top}`,
    `L${right - b},${top}${arc(b, right, top + b)}`,
    `L${right},${bottom - c}${arc(c, right - c, bottom)}`,
    `L${left + d},${bottom}${arc(d, left, bottom - d)}`,
    `L${left},${top + a}${arc(a, left + a, top)}Z`,
  ].join("");
}
function ellipsePath({ width, height }: Size, out: number) {
  const [across, down] = [Math.max(0, width / 2 + out), Math.max(0, height / 2 + out)];
  const [left, right, y] = [width / 2 - across, width / 2 + across, height / 2];
  const half = (x: number) => `A${across},${down} 0 0 1 ${x},${y}`;
  return `M${left},${y}${half(right)}${half(left)}Z`;
}
/** The edge of whatever CSS draws as a box, `out` units outside it. */
export const boxEdge = (type: string, size: Size, corners: Json | undefined, out = 0) =>
  type === "ellipse" ? ellipsePath(size, out) : boxPath(size, corners, out);

const around = (count: number, { width, height }: Size, share: (index: number) => number) =>
  Array.from({ length: count }, (_, index): Spot => {
    const angle = (index / count) * 2 * Math.PI - Math.PI / 2;
    return {
      x: (width / 2) * (1 + Math.cos(angle) * share(index)),
      y: (height / 2) * (1 + Math.sin(angle) * share(index)),
    };
  });
/**
 * The corners of a polygon or of a star in the ellipse that fills its box, the first one at the top.
 * An element that does not say has the usual settings.
 */
export function shapeCorners(type: string, props: DesignProps, size: Size): ReadonlyArray<Spot> {
  if (type !== "star") return around(numberOr(props.sides, 6), size, () => 1);
  const inner = numberOr(props.innerRadius, 0.4);
  return around(2 * numberOr(props.points, 5), size, (index) => (index % 2 === 0 ? 1 : inner));
}

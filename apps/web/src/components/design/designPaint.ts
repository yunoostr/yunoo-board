/** Fills and strokes, with their CSS paint. What this version cannot paint is left out. */
import type { DesignProps } from "@yunoo/contracts";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";

import type { DesignSize } from "./designView";

type Json = DesignProps[string];

const entriesOf = (list: Json | undefined) =>
  typeof list !== "object" || list === null || Array.isArray(list)
    ? []
    : Object.entries(list)
        .flatMap(([id, entry]) => {
          if (typeof entry !== "object" || entry === null || !("color" in entry)) return [];
          const { color, order, opacity, hidden } = entry;
          if (hidden === true || typeof color !== "string" || typeof order !== "string") return [];
          const paint =
            typeof opacity === "number"
              ? `color-mix(in srgb, ${color} ${opacity * 100}%, transparent)`
              : color;
          return [
            { id, order, paint, color, opacity: typeof opacity === "number" ? opacity : 1, entry },
          ];
        })
        .sort(compareDesignSiblings);

export interface DesignPaint {
  /** The color and its opacity as one CSS value. */
  readonly paint: string;
  readonly color: string;
  readonly opacity: number;
}

/** Draws nothing at all. */
export const isClear = ({ color, opacity }: Pick<DesignPaint, "color" | "opacity">) =>
  opacity <= 0 || /^#([0-9a-f]{3}0|[0-9a-f]{6}00)$/i.test(color);

/** From back to front. */
export const solidFills = (fills: Json | undefined): ReadonlyArray<DesignPaint> =>
  entriesOf(fills).filter(({ entry }) => "kind" in entry && entry.kind === "solid");
/** From back to front. */
export const solidPaints = (fills: Json | undefined): ReadonlyArray<string> =>
  solidFills(fills).map(({ paint }) => paint);

/** Solid fills from back to front, as one CSS background. */
export function boxBackground(fills: Json | undefined): string | undefined {
  const paints = solidPaints(fills);
  return paints.length === 0
    ? undefined
    : paints
        .map((paint) => `linear-gradient(${paint}, ${paint})`)
        .reverse()
        .join(", ");
}

export interface DesignStroke extends DesignPaint {
  readonly width: number;
  readonly style: "solid" | "dashed" | "dotted";
  readonly align: "center" | "inside" | "outside";
}
/** From back to front. */
export const strokesOf = (strokes: Json | undefined): ReadonlyArray<DesignStroke> =>
  entriesOf(strokes).flatMap(({ entry, paint, color, opacity }) => {
    if (!("width" in entry) || typeof entry.width !== "number" || entry.width === 0) return [];
    const { width, style, align } = entry;
    return [
      {
        paint,
        color,
        opacity,
        width,
        style: style === "dashed" || style === "dotted" ? style : "solid",
        align: align === "inside" || align === "outside" ? align : "center",
      },
    ];
  });

/** The front stroke of a box. A second one waits for the ticket that lets a hand add strokes. */
export const boxStroke = (strokes: Json | undefined) => strokesOf(strokes).at(-1);
/** How far the stroke of a box goes past its edge. */
export const strokeOutset = ({ width, align }: DesignStroke) =>
  align === "outside" ? width : align === "inside" ? 0 : width / 2;

const CORNERS = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;
/** From the top left one, clockwise. Null for a box that says nothing of its corners. */
export const cornerRadii = (corners: Json | undefined): ReadonlyArray<number> | null =>
  typeof corners !== "object" || corners === null || Array.isArray(corners)
    ? null
    : CORNERS.map((corner) => {
        const radius = corner in corners ? (corners as DesignProps)[corner] : undefined;
        return typeof radius === "number" ? radius : 0;
      });

/** CSS shrinks the corners of a box together when two of them do not fit on a side. */
export function fittedRadii({ width, height }: DesignSize, radii: ReadonlyArray<number>) {
  const [topLeft = 0, topRight = 0, bottomRight = 0, bottomLeft = 0] = radii;
  const share = Math.min(
    1,
    ...[
      [width, topLeft + topRight],
      [height, topRight + bottomRight],
      [width, bottomRight + bottomLeft],
      [height, bottomLeft + topLeft],
    ].map(([side, taken]) => (taken! > 0 ? side! / taken! : 1)),
  );
  return [topLeft, topRight, bottomRight, bottomLeft].map((radius) => radius * share);
}

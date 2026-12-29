/** Fills and strokes as CSS paints. What this version cannot paint is left out. */
import type { DesignProps } from "@yunoo/contracts";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";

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
          return [{ id, order, paint, entry }];
        })
        .sort(compareDesignSiblings);

/** From back to front. */
export const solidPaints = (fills: Json | undefined): ReadonlyArray<string> =>
  entriesOf(fills).flatMap(({ entry, paint }) =>
    "kind" in entry && entry.kind === "solid" ? [paint] : [],
  );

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

export interface DesignStroke {
  readonly paint: string;
  readonly width: number;
  readonly style: "solid" | "dashed" | "dotted";
  readonly align: "center" | "inside" | "outside";
}
/** From back to front. */
export const strokesOf = (strokes: Json | undefined): ReadonlyArray<DesignStroke> =>
  entriesOf(strokes).flatMap(({ entry, paint }) => {
    if (!("width" in entry) || typeof entry.width !== "number" || entry.width === 0) return [];
    const { width, style, align } = entry;
    return [
      {
        paint,
        width,
        style: style === "dashed" || style === "dotted" ? style : "solid",
        align: align === "inside" || align === "outside" ? align : "center",
      },
    ];
  });

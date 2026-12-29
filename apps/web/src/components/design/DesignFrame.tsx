import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";
import { memo } from "react";

import { rectOf } from "./designView";

/** From back to front, as one CSS background. What this version cannot paint is left out. */
export function frameBackground(fills: DesignProps[string] | undefined): string | undefined {
  if (typeof fills !== "object" || fills === null || Array.isArray(fills)) return undefined;
  const layers = Object.entries(fills)
    .flatMap(([id, fill]) => {
      if (typeof fill !== "object" || fill === null || !("color" in fill)) return [];
      const { kind, color, order, opacity, hidden } = fill;
      if (kind !== "solid" || hidden === true) return [];
      if (typeof color !== "string" || typeof order !== "string") return [];
      const paint =
        typeof opacity === "number"
          ? `color-mix(in srgb, ${color} ${opacity * 100}%, transparent)`
          : color;
      return [{ id, order, paint }];
    })
    .sort(compareDesignSiblings);
  return layers.length === 0
    ? undefined
    : layers
        .map(({ paint }) => `linear-gradient(${paint}, ${paint})`)
        .reverse()
        .join(", ");
}

/** Drawn again only when its element changes: the canvas moves without it. */
export const DesignFrame = memo(function DesignFrame({
  element,
}: {
  readonly element: DesignElement;
}) {
  const { fills, hidden, opacity } = element.props;
  if (hidden === true) return null;
  const { x, y, width, height } = rectOf(element);
  return (
    <div
      data-design-frame={element.id}
      // No `contain`: with a page's worth of frames in view, the browser then sorts them all into
      // layers at each step of a gesture, four times slower.
      className="absolute shadow-md"
      style={{
        left: x,
        top: y,
        width,
        height,
        background: frameBackground(fills),
        opacity: typeof opacity === "number" ? opacity : undefined,
      }}
    />
  );
});

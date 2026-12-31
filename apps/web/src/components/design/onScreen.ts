/** On its own, so the drawing of the mobile app does not bring the editor along. */
import type { CSSProperties } from "react";

import type { DesignPlace } from "./designGeometry";

/** Lengths of the page, on a layer whose own unit is the screen's pixel. */
export const zoomed = (length: number) => `calc(var(--design-zoom) * ${length}px)`;

/** A turned box of the page, on that layer. */
export const placedOnScreen = ({ middle, angle, width, height }: DesignPlace): CSSProperties => ({
  left: zoomed(middle.x - width / 2),
  top: zoomed(middle.y - height / 2),
  width: zoomed(width),
  height: zoomed(height),
  ...(angle !== 0 && { transform: `rotate(${angle}deg)` }),
});

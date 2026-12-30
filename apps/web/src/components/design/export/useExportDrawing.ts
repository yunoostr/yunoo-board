import { useEffect, useState } from "react";

import type { DesignBox } from "../designGeometry";
import type { DesignNode } from "../designTree";
import { exportDrawing, type PreparedDrawing } from "./exportDrawing";

/** A bot draws many changes in a row: the preview follows once it pauses. In milliseconds. */
const PAUSE = 150;

interface Prepared {
  readonly id: string;
  readonly attempt: number;
  /** Null when it could not be prepared, as when a font cannot be read. */
  readonly drawing: PreparedDrawing | null;
}

/**
 * The element as it would be exported now. While a change of the same element is on its way, the
 * drawing before it stays, so nothing blinks. `attempt` goes up to try again.
 */
export function useExportDrawing(
  node: DesignNode,
  { x, y, width, height, rotation }: DesignBox,
  attempt: number,
): Prepared | null {
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const { id } = node.element;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the element in the document, which rendering cannot do
  useEffect(() => {
    let isCurrent = true;
    const timer = setTimeout(async () => {
      const box = { x, y, width, height, rotation };
      const drawing = await exportDrawing(node, box).catch(() => null);
      if (isCurrent) setPrepared({ id, attempt, drawing });
    }, PAUSE);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [node, id, x, y, width, height, rotation, attempt]);
  return prepared?.id === id && prepared.attempt === attempt ? prepared : null;
}

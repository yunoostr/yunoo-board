import { useEffect, useRef, useState } from "react";

import type { DesignBox } from "../designGeometry";
import type { DesignNode } from "../designTree";
import { exportDrawing, type PreparedDrawing } from "./exportDrawing";

/** A bot draws many changes in a row: the preview follows once it pauses. In milliseconds. */
const PAUSE = 150;

export interface ExportItem {
  readonly node: DesignNode;
  /** From `aloneBox`. */
  readonly box: DesignBox;
}
interface Prepared extends ExportItem {
  readonly attempt: number;
  /** Null when it could not be prepared, as when a font cannot be read. */
  readonly drawing: PreparedDrawing | null;
}
const isSameBox = (one: DesignBox, other: DesignBox) =>
  one.x === other.x &&
  one.y === other.y &&
  one.width === other.width &&
  one.height === other.height &&
  one.rotation === other.rotation;
/** Whether what was prepared is that element as it is now. */
const isOf = (known: Prepared | undefined, { node, box }: ExportItem): known is Prepared =>
  known?.node === node && isSameBox(known.box, box);

/**
 * The elements as they would be exported now, by id, one after the other. While a change of one is on
 * its way, its drawing before that stays, so nothing blinks: `isCurrent` is false meanwhile. `attempt`
 * goes up to try again.
 */
export function useExportDrawings(
  items: ReadonlyArray<ExportItem>,
  attempt: number,
): {
  readonly drawings: ReadonlyMap<string, PreparedDrawing | null>;
  readonly isCurrent: boolean;
} {
  const [prepared, setPrepared] = useState<ReadonlyMap<string, Prepared>>(new Map());
  const latest = useRef(prepared);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the elements in the document, which rendering cannot do
  useEffect(() => {
    const isReady = (item: ExportItem) => {
      const known = latest.current.get(item.node.element.id);
      return isOf(known, item) && (known.drawing !== null || known.attempt === attempt);
    };
    if (items.every(isReady)) return;
    let isCurrent = true;
    const timer = setTimeout(async () => {
      for (const item of items) {
        if (isReady(item)) continue;
        const drawing = await exportDrawing(item.node, item.box).catch(() => null);
        if (!isCurrent) return;
        const kept = items.flatMap(({ node: { element } }) => {
          const known = latest.current.get(element.id);
          return known === undefined ? [] : [[element.id, known] as const];
        });
        latest.current = new Map<string, Prepared>(kept).set(item.node.element.id, {
          ...item,
          attempt,
          drawing,
        });
        setPrepared(latest.current);
      }
    }, PAUSE);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [items, attempt]);
  const drawings = new Map(
    [...prepared].flatMap(([id, { drawing, attempt: made }]) =>
      drawing === null && made !== attempt ? [] : [[id, drawing] as const],
    ),
  );
  const isCurrent = items.every((item) => isOf(prepared.get(item.node.element.id), item));
  return { drawings, isCurrent };
}

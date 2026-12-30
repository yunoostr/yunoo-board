import { autoLayoutOf } from "@yunoo/shared/designLayout";
import type { ReactNode } from "react";

import { GUIDE_COLOR, GUIDE_LABEL_CLASS, placedOnScreen, zoomed } from "../DesignSelection";
import { type DesignNode, type DesignTree, placeOf } from "../designTree";
import type { DesignPoint } from "../designView";
import { useDesignSize } from "../useDesignSize";
import { layoutGaps } from "./layoutLines";

/** A smaller frame on the screen has no room for numbers beside what it holds, in pixels. */
const LABELLED_SIZE = 120;

const HATCHING = `repeating-linear-gradient(135deg, ${GUIDE_COLOR} 0 1px, transparent 1px 6px)`;

function Label({ at, children }: { readonly at: DesignPoint; readonly children: ReactNode }) {
  return (
    <span
      data-design-space
      className={GUIDE_LABEL_CLASS}
      style={{ left: zoomed(at.x), top: zoomed(at.y), background: GUIDE_COLOR }}
    >
      {children}
    </span>
  );
}

/** The margins of a frame that lays out what it holds, and the room between that, with numbers. */
export function DesignLayoutSpaces({
  tree,
  node,
  zoom,
}: {
  readonly tree: DesignTree;
  readonly node: DesignNode;
  readonly zoom: number;
}) {
  const { length } = useDesignSize();
  const layout = autoLayoutOf(node.element);
  if (layout === null) return null;
  const { width, height } = node.box;
  const { left, right, top, bottom } = layout.padding;
  const gaps = layoutGaps(node);
  // One number says it for all the gaps of a kind, in the middle one.
  const measured = (["x", "y"] as const).flatMap((along) => {
    const same = gaps.filter((gap) => gap.along === along);
    return same.slice(Math.floor(same.length / 2)).slice(0, 1);
  });
  const margins = [
    { side: "left", value: left, at: { x: left / 2, y: height / 2 } },
    { side: "top", value: top, at: { x: width / 2, y: top / 2 } },
    // The other side is said only when it is not the same.
    {
      side: "right",
      value: right === left ? 0 : right,
      at: { x: width - right / 2, y: height / 2 },
    },
    {
      side: "bottom",
      value: bottom === top ? 0 : bottom,
      at: { x: width / 2, y: height - bottom / 2 },
    },
  ].filter(({ value }) => value > 0);
  return (
    <div
      aria-hidden
      data-design-spaces
      className="pointer-events-none absolute"
      style={placedOnScreen(placeOf(tree, node))}
    >
      <div
        className="absolute inset-0 border-primary/15"
        style={{ borderWidth: [top, right, bottom, left].map(zoomed).join(" ") }}
      />
      {gaps.map(({ along, rect }) => (
        <div
          key={`${along} ${rect.x} ${rect.y}`}
          data-design-space-between={along}
          className="absolute opacity-50"
          style={{
            left: zoomed(rect.x),
            top: zoomed(rect.y),
            width: zoomed(rect.width),
            height: zoomed(rect.height),
            background: HATCHING,
          }}
        />
      ))}
      {Math.min(width, height) * zoom < LABELLED_SIZE ? null : (
        <>
          {margins.map(({ side, value, at }) => (
            <Label key={side} at={at}>
              {length(value)}
            </Label>
          ))}
          {measured.map(({ along, rect }) => (
            <Label key={along} at={{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }}>
              {length(along === "x" ? rect.width : rect.height)}
            </Label>
          ))}
        </>
      )}
    </div>
  );
}

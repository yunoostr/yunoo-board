import type { CSSProperties } from "react";

import { cn } from "~/lib/utils";

import { type DesignHandle, type DesignPlace, ontoPage } from "./designGeometry";
import { type DesignGuide, type DesignGuides, guidePoint } from "./designGuides";
import type { DesignPoint } from "./designView";
import { useDesignSize } from "./useDesignSize";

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

const HANDLES: ReadonlyArray<DesignHandle> = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
];
const CORNERS = HANDLES.filter(({ x, y }) => x !== 0 && y !== 0);
const ENDS = ["start", "end"] as const;

export type DesignGrip =
  | { readonly type: "resize"; readonly handle: DesignHandle }
  | { readonly type: "turn" }
  | { readonly type: "start" | "end" }
  | { readonly type: "gradient"; readonly end: "from" | "to" };

/** The part of the selection under the pointer. */
export function gripAt(target: EventTarget): DesignGrip | null {
  const name =
    target instanceof Element
      ? target.closest("[data-design-grip]")?.getAttribute("data-design-grip")
      : null;
  if (name === "turn" || name === "start" || name === "end") return { type: name };
  if (name === "gradient-from") return { type: "gradient", end: "from" };
  if (name === "gradient-to") return { type: "gradient", end: "to" };
  const handle = HANDLES.find(({ x, y }) => `${x},${y}` === name);
  return handle === undefined ? null : { type: "resize", handle };
}

/** Along one axis, from `inwards` inside the edge a handle holds to `outwards` outside it. */
const reachAlong = (
  side: -1 | 0 | 1,
  [start, end]: readonly ["left", "right"] | readonly ["top", "bottom"],
  inwards: string,
): CSSProperties =>
  side === 0
    ? { [start]: inwards, [end]: inwards }
    : {
        [side === -1 ? start : end]: "calc(-1 * var(--design-reach))",
        [start === "left" ? "width" : "height"]: `calc(var(--design-reach) + ${inwards})`,
      };
/** At most a quarter of the element, so a small one keeps a middle to be moved by. */
const inwards = (length: number) => `min(6px, calc(var(--design-zoom) * ${length / 4}px))`;

const RESIZE_CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"] as const;
const resizeCursor = ({ x, y }: DesignHandle, angle: number) => {
  const degrees = (Math.atan2(y, x) * 180) / Math.PI + angle;
  return RESIZE_CURSORS[((Math.round(degrees / 45) % 4) + 4) % 4];
};
const TURN_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke-linecap="round" stroke-linejoin="round"><g id="a"><path stroke="#fff" stroke-width="4" d="M19 12a7 7 0 1 1-2.5-5.4L19 9M19 4v5h-5"/><path stroke="#000" stroke-width="2" d="M19 12a7 7 0 1 1-2.5-5.4L19 9M19 4v5h-5"/></g></svg>',
)}") 12 12, grab`;

const KNOB = "absolute size-2.25 -translate-1/2 rounded-xs border border-primary bg-white";

/** The outline of what is selected, and what a hand takes it by. */
export function DesignSelection({
  place,
  curve = null,
  isLine,
  isThin,
  hasGrips,
  canResize,
}: {
  readonly place: DesignPlace;
  /** Where a curved line goes, as an SVG path in its own space: its outline is not straight. */
  readonly curve?: string | null;
  readonly isLine: boolean;
  /** Around several elements, which have outlines of their own. */
  readonly isThin: boolean;
  readonly hasGrips: boolean;
  /** Without it, it can still be turned. */
  readonly canResize: boolean;
}) {
  const [insideX, insideY] = [inwards(place.width), inwards(place.height)];
  return (
    <div
      data-design-selection
      className={cn(
        "pointer-events-none absolute outline-primary [--design-reach:8px] pointer-coarse:[--design-reach:18px]",
        curve !== null ? "outline-0" : isLine || isThin ? "outline-1" : "outline-2",
      )}
      style={placedOnScreen(place)}
    >
      {curve === null ? null : (
        <svg className="absolute top-0 left-0 size-px origin-top-left scale-(--design-zoom) overflow-visible">
          <path
            d={curve}
            fill="none"
            className="stroke-primary"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      {!hasGrips ? null : isLine ? (
        ENDS.map((end) => (
          <div
            key={end}
            data-design-grip={end}
            className="pointer-events-auto absolute cursor-move"
            style={{
              ...reachAlong(end === "start" ? -1 : 1, ["left", "right"], insideX),
              top: "calc(-1 * var(--design-reach))",
              height: "calc(2 * var(--design-reach))",
            }}
          />
        ))
      ) : (
        <>
          {/* Under the handles, so what is left of it is the ring around each corner. */}
          {CORNERS.map(({ x, y }) => (
            <div
              key={`${x},${y}`}
              data-design-grip="turn"
              className="pointer-events-auto absolute size-[calc(var(--design-reach)+18px)]"
              style={{
                [x === -1 ? "right" : "left"]: "100%",
                [y === -1 ? "bottom" : "top"]: "100%",
                cursor: TURN_CURSOR,
              }}
            />
          ))}
          {(canResize ? HANDLES : []).map((handle) => (
            <div
              key={`${handle.x},${handle.y}`}
              data-design-grip={`${handle.x},${handle.y}`}
              className="pointer-events-auto absolute"
              style={{
                ...reachAlong(handle.x, ["left", "right"], insideX),
                ...reachAlong(handle.y, ["top", "bottom"], insideY),
                cursor: resizeCursor(handle, place.angle),
              }}
            />
          ))}
        </>
      )}
      {!hasGrips
        ? null
        : isLine
          ? ENDS.map((end) => (
              <div
                key={end}
                className={KNOB}
                style={{ left: end === "start" ? 0 : "100%", top: 0 }}
              />
            ))
          : CORNERS.map(({ x, y }) => (
              <div
                key={`${x},${y}`}
                className={KNOB}
                style={{ left: x === -1 ? 0 : "100%", top: y === -1 ? 0 : "100%" }}
              />
            ))}
    </div>
  );
}

/** The outline of each element that is selected with others. */
export function DesignOutlines({
  places,
}: {
  readonly places: ReadonlyArray<readonly [id: string, place: DesignPlace]>;
}) {
  return places.map(([id, place]) => (
    <div
      key={id}
      data-design-outline={id}
      className="pointer-events-none absolute outline-1 outline-primary"
      style={placedOnScreen(place)}
    />
  ));
}

/** Set colors, not the theme's: guides are drawn over a person's design, the same on every theme. */
export const GUIDE_COLOR = "#db2777";
export const GUIDE_LABEL_CLASS =
  "absolute -translate-1/2 whitespace-nowrap rounded-sm px-1 py-0.5 font-medium text-2xs text-white tabular-nums";

/** The most there is at once: three lines along each axis, and the room on both sides of one. */
const LINES = [0, 1, 2, 3, 4, 5] as const;
const GAPS = [0, 1, 2, 3] as const;

/**
 * Where what is held goes, in a frame that lays out what it holds. In the page, so that what is held
 * passes over it, and two pixels of the screen thick at any zoom.
 */
export function DesignLandingLine({
  line: { from, to },
  zoom,
}: {
  readonly line: { readonly from: DesignPoint; readonly to: DesignPoint };
  readonly zoom: number;
}) {
  const [x, y] = [to.x - from.x, to.y - from.y];
  const thickness = 2 / zoom;
  return (
    <div
      aria-hidden
      data-design-landing
      className="absolute origin-left rounded-full bg-primary"
      style={{
        left: from.x,
        top: from.y - thickness / 2,
        width: Math.hypot(x, y),
        height: thickness,
        transform: `rotate(${(Math.atan2(y, x) * 180) / Math.PI}deg)`,
      }}
    />
  );
}

/**
 * The guides of a gesture, with how far the neighbours are. They come and go at each step, so they
 * keep their places in the page: one more element in it has the whole app's `:has()` rules checked.
 */
export function DesignGuideLines({
  guides: { space, lines, gaps },
}: {
  readonly guides: DesignGuides;
}) {
  const { length } = useDesignSize();
  const at = (guide: DesignGuide, value: number): CSSProperties => {
    const { x, y } = ontoPage(space, guidePoint(guide, value));
    return { left: zoomed(x), top: zoomed(y) };
  };
  return (
    <div aria-hidden className="pointer-events-none">
      {LINES.map((index) => {
        const line = lines[index];
        return (
          <div
            key={index}
            data-design-guide={line?.along}
            className="absolute h-px origin-left"
            style={
              line === undefined
                ? { display: "none" }
                : {
                    ...at(line, line.from),
                    width: zoomed(line.to - line.from),
                    background: GUIDE_COLOR,
                    transform: `translateY(-0.5px) rotate(${space.angle + (line.along === "y" ? 90 : 0)}deg)`,
                  }
            }
          />
        );
      })}
      {GAPS.map((index) => {
        const gap = gaps[index];
        return (
          <span
            key={index}
            data-design-gap={gap?.along}
            className={GUIDE_LABEL_CLASS}
            style={
              gap === undefined
                ? { display: "none" }
                : { ...at(gap, (gap.from + gap.to) / 2), background: GUIDE_COLOR }
            }
          >
            {gap === undefined ? null : length(gap.to - gap.from)}
          </span>
        );
      })}
    </div>
  );
}

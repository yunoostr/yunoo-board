import { writeDesignPath } from "@yunoo/shared/designPath";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import type { DesignCameraStore } from "../designCameras";
import type { DesignTree } from "../designTree";
import { type DesignPoint, fromMiddle, pointAt } from "../designView";
import { type PenAim, penHover, penPathOnPage, type PenState } from "./penGestures";
import { pointAtPlace } from "./penPath";

/** A line without a length: only its caps are drawn, of one size at any zoom. */
const knobs = (points: ReadonlyArray<DesignPoint>) =>
  points.map(({ x, y }) => `M${x},${y}h0`).join("");

/** In pixels on screen, whatever the zoom. */
function Line({
  d,
  width,
  className,
}: {
  readonly d: string;
  readonly width: number;
  readonly className: string;
}) {
  return d === "" ? null : (
    <path
      d={d}
      vectorEffect="non-scaling-stroke"
      strokeWidth={width}
      fill="none"
      className={className}
    />
  );
}

/** The points of the path being drawn or corrected, and the handles of the chosen one. */
export function PenOverlay({
  tree,
  state,
  viewport,
  camera,
  isStill,
}: {
  readonly tree: DesignTree;
  readonly state: PenState;
  readonly viewport: RefObject<HTMLDivElement | null>;
  readonly camera: DesignCameraStore;
  /** False while a press moves something. */
  readonly isStill: boolean;
}) {
  const { path, chosen } = penPathOnPage(tree, state);
  const point = chosen === null ? undefined : pointAtPlace(path, chosen);
  const handles = [point?.in, point?.out].filter((handle) => handle != null);
  const points = path.flatMap((part) => part.points);
  return (
    <svg
      aria-hidden
      data-design-pen
      className="pointer-events-none absolute size-px overflow-visible [stroke-linecap:square] [stroke-linejoin:round]"
    >
      <g style={{ transform: "scale(var(--design-zoom))" }}>
        <Line d={writeDesignPath(path)} width={1.5} className="stroke-primary" />
        {isStill ? (
          <PenHover tree={tree} state={state} viewport={viewport} camera={camera} />
        ) : null}
        {point === undefined ? null : (
          <Line
            d={handles.map(({ x, y }) => `M${point.x},${point.y}L${x},${y}`).join("")}
            width={1}
            className="stroke-primary"
          />
        )}
        <Line d={knobs(points)} width={9} className="stroke-primary" />
        <Line
          d={knobs(points.filter((each) => each !== point))}
          width={6.5}
          className="stroke-white"
        />
        <Line d={knobs(handles)} width={9} className="stroke-primary [stroke-linecap:round]" />
        <Line d={knobs(handles)} width={6.5} className="stroke-white [stroke-linecap:round]" />
      </g>
    </svg>
  );
}

/** What a press would do where the mouse is. On its own, so a movement draws nothing else again. */
function PenHover({
  tree,
  state,
  viewport,
  camera,
}: {
  readonly tree: DesignTree;
  readonly state: PenState;
  readonly viewport: RefObject<HTMLDivElement | null>;
  readonly camera: DesignCameraStore;
}) {
  const [aim, setAim] = useState<(PenAim & { readonly zoom: number }) | null>(null);
  const follow = useEffectEvent((event: PointerEvent) => {
    const view = camera.get();
    if (view === null || viewport.current === null || event.pointerType !== "mouse") return;
    const { shiftKey, ctrlKey, metaKey } = event;
    setAim({
      point: pointAt(view, fromMiddle(viewport.current, event)),
      shift: shiftKey,
      free: ctrlKey || metaKey,
      zoom: view.zoom,
    });
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- follows the mouse for as long as the pen is at work
  useEffect(() => {
    const canvas = viewport.current;
    if (canvas === null) return;
    const listener = (event: PointerEvent) => follow(event);
    const stop = () => setAim(null);
    canvas.addEventListener("pointermove", listener);
    canvas.addEventListener("pointerleave", stop);
    return () => {
      canvas.removeEventListener("pointermove", listener);
      canvas.removeEventListener("pointerleave", stop);
    };
  }, [viewport]);
  if (aim === null) return null;
  const { mark, isNew, line } = penHover(tree, state, aim, { zoom: aim.zoom, isMouse: true });
  const at = mark === null ? "" : knobs([mark]);
  return (
    <>
      <Line d={writeDesignPath(line)} width={1.5} className="stroke-primary/60" />
      <Line d={at} width={18} className="stroke-primary/25 [stroke-linecap:round]" />
      {isNew ? <Line d={at} width={7} className="stroke-primary [stroke-linecap:round]" /> : null}
    </>
  );
}

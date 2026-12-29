import type { DesignElement } from "@yunoo/contracts";
import { useGT } from "gt-react";
import {
  createElement,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { DesignCursors } from "./cursor/DesignCursors";
import type { DesignCameraStore } from "./designCameras";
import { DesignFrame } from "./DesignFrame";
import { presetIcon } from "./designPresets";
import {
  boundsOf,
  contains,
  type DesignCamera,
  type DesignPoint,
  type DesignRect,
  type DesignSize,
  drawnRect,
  fitted,
  grown,
  panned,
  pointAt,
  rectOf,
  touches,
  visibleRect,
  zoomedAt,
} from "./designView";
import { useDesignSize } from "./useDesignSize";

export type DesignTool = "select" | "hand" | "frame";

/** How far a finger or a click may slip and still count as one, in pixels. */
const SLIP = 4;
/** What a click with the frame tool draws. */
const CLICKED_SIDE = 100;
/** A narrower frame shows no name: there is no room to read it. In pixels on screen. */
const NAMED_WIDTH = 48;
/** The view zooms this much before what is drawn is chosen again. */
const ZOOM_SLACK = 1.5;
/** One turn of a mouse wheel zooms no more than this, whatever the mouse says. */
const WHEEL_STEP = 25;

type Gesture =
  /** Not known yet: a tap selects, a movement pans. */
  | { readonly type: "touch"; readonly from: DesignPoint }
  | { readonly type: "pan" }
  | { readonly type: "draw"; readonly from: DesignPoint; readonly at: DesignPoint };

interface DesignCanvasProps {
  readonly ref: RefObject<HTMLDivElement | null>;
  /** Null until the file is there. */
  readonly camera: DesignCameraStore | null;
  readonly frames: ReadonlyArray<DesignElement>;
  readonly selected: DesignElement | null;
  readonly tool: DesignTool;
  readonly size: DesignSize | null;
  readonly onResize: (size: DesignSize) => void;
  readonly onSelect: (id: string | null) => void;
  readonly onDraw: (rect: DesignRect) => void;
  /** Wraps the size shown under the selected frame. */
  readonly renderSize: (size: string) => ReactNode;
}

export function DesignCanvas({
  ref,
  camera,
  frames,
  selected,
  tool,
  size,
  onResize,
  onSelect,
  onDraw,
  renderSize,
}: DesignCanvasProps) {
  const gt = useGT();
  const sizeText = useDesignSize();
  const world = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, DesignPoint>());
  const gesture = useRef<Gesture | null>(null);
  /** The part of the page whose frames are in the DOM: more than is seen, so a pan finds them. */
  const [region, setRegion] = useState<(DesignRect & { readonly zoom: number }) | null>(null);
  const [drawing, setDrawing] = useState<DesignRect | null>(null);
  const [panning, setPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  /** Reached with Tab. Its shortcuts are keys too, so `focus-visible` would outline it all along. */
  const [tabbedTo, setTabbedTo] = useState(false);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the canvas for as long as it is on screen
  useLayoutEffect(() => {
    const viewport = ref.current;
    if (viewport === null) return;
    return observeResize(viewport, () => {
      // Closed or hidden, it has no size, and keeps the one it had.
      if (viewport.clientWidth > 0 && viewport.clientHeight > 0) {
        onResize({ width: viewport.clientWidth, height: viewport.clientHeight });
      }
    });
  }, [ref, onResize]);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- gives the page's camera, which outlives this canvas, its first view once the size is measured
  useLayoutEffect(() => {
    if (camera === null || size === null || camera.get() !== null) return;
    const bounds = boundsOf(frames.map(rectOf));
    camera.set(bounds === null ? { x: 0, y: 0, zoom: 1 } : fitted(bounds, size), { saved: false });
  }, [camera, size, frames]);

  // Moves both layers without a render: only what comes into view is drawn by React.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the layers' styles in step with the camera, which moves outside React
  useLayoutEffect(() => {
    if (camera === null || size === null) return;
    const follow = () => {
      const view = camera.get();
      if (view === null || world.current === null || overlay.current === null) return;
      const snap = (value: number) =>
        Math.round(value * window.devicePixelRatio) / window.devicePixelRatio;
      const x = snap(size.width / 2 - view.x * view.zoom);
      const y = snap(size.height / 2 - view.y * view.zoom);
      world.current.style.transform = `translate(${x}px, ${y}px) scale(${view.zoom})`;
      // Layers of their own move cheaply but stay blurred when zoomed, so they last as the gesture
      // does. Both, or the browser sorts everything into layers again at each step.
      const willChange = camera.isMoving() ? "transform" : "";
      world.current.style.willChange = willChange;
      overlay.current.style.willChange = willChange;
      overlay.current.style.transform = `translate(${x}px, ${y}px)`;
      overlay.current.style.setProperty("--design-zoom", String(view.zoom));
      const seen = visibleRect(view, size);
      setRegion((known) => {
        const isEnough =
          known !== null &&
          contains(known, seen) &&
          view.zoom < known.zoom * ZOOM_SLACK &&
          view.zoom > known.zoom / ZOOM_SLACK;
        return isEnough
          ? known
          : { ...grown(seen, seen.width / 2, seen.height / 2), zoom: view.zoom };
      });
    };
    follow();
    return camera.subscribe(follow);
  }, [camera, size]);

  // React's own wheel listener cannot keep the page from scrolling or zooming.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds a listener on the canvas while it is mounted
  useEffect(() => {
    const viewport = ref.current;
    if (viewport === null || camera === null) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const view = camera.get();
      if (view === null) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        const step = Math.max(-WHEEL_STEP, Math.min(WHEEL_STEP, event.deltaY * unit));
        camera.set(zoomedAt(view, view.zoom * Math.exp(-step / 100), fromMiddle(viewport, event)));
        return;
      }
      const isSideways = event.shiftKey && event.deltaX === 0;
      const x = (isSideways ? event.deltaY : event.deltaX) * unit;
      const y = isSideways ? 0 : event.deltaY * unit;
      camera.set(panned(view, -x, -y));
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [ref, camera]);

  const frameUnder = (view: DesignCamera, event: PointerEvent): string | null => {
    const label = event.target instanceof Element && event.target.closest("[data-design-label]");
    if (label) return label.getAttribute("data-design-label");
    const point = pointAt(view, fromMiddle(event.currentTarget, event));
    const spot = { ...point, width: 0, height: 0 };
    return frames.findLast((frame) => contains(rectOf(frame), spot))?.id ?? null;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!isOnCanvas(event)) return;
    // What is being typed belongs to the frame selected until now: sent before that changes.
    const typing = document.activeElement;
    if (typing instanceof HTMLElement && typing !== event.currentTarget) typing.blur();
    const view = camera?.get() ?? null;
    if (view === null || event.button > 1) return;
    // The size under a frame is a button of its own.
    if (event.target instanceof Element && event.target.closest("[data-design-control]")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setTabbedTo(false);
    pointers.current.set(event.pointerId, fromMiddle(event.currentTarget, event));
    if (pointers.current.size > 1) {
      gesture.current = { type: "pan" };
      setDrawing(null);
      return;
    }
    const at = fromMiddle(event.currentTarget, event);
    if (event.button === 1 || tool === "hand" || spaceHeld) {
      // The middle button would start the browser's own scrolling.
      event.preventDefault();
      gesture.current = { type: "pan" };
      setPanning(true);
    } else if (tool === "frame") {
      const from = pointAt(view, at);
      gesture.current = { type: "draw", from, at };
      setDrawing(drawnRect(from, from, false));
    } else if (event.pointerType === "mouse") {
      onSelect(frameUnder(view, event));
    } else {
      gesture.current = { type: "touch", from: at };
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!isOnCanvas(event)) return;
    const view = camera?.get() ?? null;
    const before = pointers.current.get(event.pointerId);
    if (camera === null || view === null || before === undefined) return;
    const at = fromMiddle(event.currentTarget, event);
    pointers.current.set(event.pointerId, at);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (other !== undefined) {
      const middle = midway(at, other);
      const moved = midway(before, other);
      const ratio = distance(at, other) / Math.max(1, distance(before, other));
      camera.set(
        zoomedAt(panned(view, middle.x - moved.x, middle.y - moved.y), view.zoom * ratio, middle),
      );
      return;
    }
    const current = gesture.current;
    if (current?.type === "touch" && distance(at, current.from) > SLIP) {
      gesture.current = { type: "pan" };
      camera.set(panned(view, at.x - current.from.x, at.y - current.from.y));
    } else if (current?.type === "pan") {
      camera.set(panned(view, at.x - before.x, at.y - before.y));
    } else if (current?.type === "draw") {
      setDrawing(drawnRect(current.from, pointAt(view, at), event.shiftKey));
    }
  };

  const endGesture = (event: PointerEvent<HTMLDivElement>) => {
    if (!isOnCanvas(event)) return;
    pointers.current.delete(event.pointerId);
    // After a pinch, the finger that stays goes on moving the page.
    if (pointers.current.size > 0) return;
    gesture.current = null;
    setPanning(false);
    setDrawing(null);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!isOnCanvas(event)) return;
    const view = camera?.get() ?? null;
    const current = gesture.current;
    if (view !== null && pointers.current.has(event.pointerId)) {
      if (current?.type === "touch") onSelect(frameUnder(view, event));
      if (current?.type === "draw") {
        const at = fromMiddle(event.currentTarget, event);
        const rect = drawnRect(current.from, pointAt(view, at), event.shiftKey);
        onDraw(
          distance(at, current.at) < SLIP
            ? { ...rect, width: CLICKED_SIDE, height: CLICKED_SIDE }
            : { ...rect, width: Math.max(1, rect.width), height: Math.max(1, rect.height) },
        );
      }
    }
    endGesture(event);
  };

  const shown =
    region === null
      ? []
      : frames.filter((frame) => touches(region, rectOf(frame)) || frame.id === selected?.id);
  const named =
    region === null ? [] : shown.filter((f) => rectOf(f).width * region.zoom >= NAMED_WIDTH);
  const outline = drawing ?? (selected === null ? null : rectOf(selected));
  return (
    // Focusable, so its keys work, and an application, so what is typed stays here.
    <div
      ref={ref}
      role="application"
      aria-label={gt`Canvas`}
      tabIndex={0}
      data-workspace-focus-default
      className={cn(
        "absolute inset-0 touch-none select-none overflow-hidden outline-none contain-strict",
        tabbedTo && "ring-2 ring-ring ring-inset",
        panning
          ? "cursor-grabbing"
          : tool === "hand" || spaceHeld
            ? "cursor-grab"
            : tool === "frame"
              ? "cursor-crosshair"
              : "cursor-default",
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={endGesture}
      onKeyDown={(event) => {
        if (event.code !== "Space" || event.target !== event.currentTarget) return;
        event.preventDefault();
        setSpaceHeld(true);
      }}
      onKeyUp={(event) => {
        if (!isOnCanvas(event)) return;
        if (event.code === "Space") setSpaceHeld(false);
        if (event.code === "Tab" && event.target === event.currentTarget) setTabbedTo(true);
      }}
      onBlur={(event) => {
        if (!isOnCanvas(event)) return;
        setSpaceHeld(false);
        setTabbedTo(false);
      }}
    >
      <div ref={world} className="absolute top-0 left-0 size-0 origin-top-left">
        {shown.map((frame) => (
          <DesignFrame key={frame.id} element={frame} />
        ))}
      </div>
      {/* In screen pixels at any zoom, so names and outlines stay sharp and of one size. */}
      <div ref={overlay} className="absolute top-0 left-0 size-0">
        {named.map((frame) => (
          <FrameLabel
            key={frame.id}
            frame={frame}
            isSelected={frame.id === selected?.id}
            onSelect={onSelect}
          />
        ))}
        {outline === null || region === null ? null : (
          <>
            <div
              data-design-selection
              className="pointer-events-none absolute outline-2 outline-primary"
              style={onScreen(outline)}
            />
            <div
              className="absolute mt-2 flex w-0 justify-center"
              style={{
                left: zoomed(outline.x + outline.width / 2),
                top: zoomed(outline.y + outline.height),
              }}
            >
              {drawing === null ? (
                renderSize(sizeText(outline))
              ) : (
                <span className={DESIGN_SIZE_CLASS}>{sizeText(outline)}</span>
              )}
            </div>
          </>
        )}
        <DesignCursors />
      </div>
    </div>
  );
}

export const DESIGN_SIZE_CLASS =
  "block shrink-0 whitespace-nowrap rounded-md bg-primary px-1.5 py-0.5 font-medium text-2xs text-primary-foreground tabular-nums";

function FrameLabel({
  frame,
  isSelected,
  onSelect,
}: {
  readonly frame: DesignElement;
  readonly isSelected: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const { name, preset, hidden } = frame.props;
  const rect = rectOf(frame);
  if (hidden === true) return null;
  return (
    <button
      type="button"
      data-design-label={frame.id}
      aria-pressed={isSelected}
      // The pointer is the canvas's: this is for the keyboard.
      onClick={() => onSelect(frame.id)}
      className={cn(
        "absolute flex items-center gap-1.5 rounded-sm pb-1.5 text-start text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isSelected ? "text-primary" : "text-foreground/80",
      )}
      style={{ left: zoomed(rect.x), bottom: zoomed(-rect.y), maxWidth: zoomed(rect.width) }}
    >
      {createElement(presetIcon(preset), { className: "size-3.5 shrink-0" })}
      <span className="truncate">{typeof name === "string" && name !== "" ? name : gt`Frame`}</span>
    </button>
  );
}

const zoomed = (length: number) => `calc(var(--design-zoom) * ${length}px)`;
const onScreen = (rect: DesignRect) => ({
  left: zoomed(rect.x),
  top: zoomed(rect.y),
  width: zoomed(rect.width),
  height: zoomed(rect.height),
});

/**
 * False for an event of a popup: it is a portal, elsewhere on the page, and React hands its events
 * to the canvas it was opened from. Every React handler of the canvas checks its target first.
 */
const isOnCanvas = (event: SyntheticEvent<HTMLDivElement>) =>
  event.target instanceof Node && event.currentTarget.contains(event.target);

const fromMiddle = (
  viewport: Element,
  event: { readonly clientX: number; readonly clientY: number },
): DesignPoint => {
  const box = viewport.getBoundingClientRect();
  return {
    x: event.clientX - box.left - box.width / 2,
    y: event.clientY - box.top - box.height / 2,
  };
};
const midway = (a: DesignPoint, b: DesignPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: DesignPoint, b: DesignPoint) => Math.hypot(a.x - b.x, a.y - b.y);

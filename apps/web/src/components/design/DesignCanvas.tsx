import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import { useGT } from "gt-react";
import {
  createElement,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { observeResize } from "~/lib/observeResize";
import { cn, randomUUID } from "~/lib/utils";

import { DesignCursors } from "./cursor/DesignCursors";
import type { DesignCameraStore } from "./designCameras";
import { type DesignDrawTool, draw, newText, placeAt, resize, updateOf } from "./designChanges";
import {
  type DesignPlace,
  lineEndAt,
  lineEnds,
  linePlace,
  minus,
  movedPlace,
  PAGE_SPACE,
  placeIn,
  pointOfShare,
  shareOfPoint,
  turnedPlace,
  uprightAround,
} from "./designGeometry";
import { entriesOf, gradientOf } from "./designPaint";
import { presetIcon } from "./designPresets";
import { type DesignGrip, DesignSelection, gripAt, zoomed } from "./DesignSelection";
import { DesignShape } from "./DesignShape";
import { DesignTextEditor } from "./DesignTextEditor";
import {
  type DesignNode,
  type DesignTree,
  designTree,
  holderAt,
  isLocked,
  nodesAt,
  pickedNode,
  placeOf,
  spaceOf,
} from "./designTree";
import {
  boundsOf,
  contains,
  type DesignCamera,
  type DesignPoint,
  type DesignRect,
  type DesignSize,
  fitted,
  grown,
  panned,
  pointAt,
  touches,
  visibleRect,
  zoomedAt,
} from "./designView";
import { DesignGradientLine } from "./style/DesignGradientLine";
import { useDesignSize } from "./useDesignSize";

export type DesignTool = "select" | "hand" | DesignDrawTool;
/** `look` is for a drawing that takes no change: a click selects, and a drag moves the page. */
type CanvasTool = DesignTool | "look";

/** How far a finger or a click may slip and still count as one, in pixels. */
const SLIP = 4;
/** How far from a thin or tiny element a click still takes it, in pixels. */
const REACH = 5;
/** A narrower frame shows no name: there is no room to read it. In pixels on screen. */
const NAMED_WIDTH = 48;
/** The view zooms this much before what is drawn is chosen again. */
const ZOOM_SLACK = 1.5;
/** One turn of a mouse wheel zooms no more than this, whatever the mouse says. */
const WHEEL_STEP = 25;

/** Where the pointer is. */
interface Aim {
  readonly at: DesignPoint;
  readonly point: DesignPoint;
  readonly shift: boolean;
}
type Operations = ReadonlyArray<DesignOperation>;

type Gesture =
  /** Not known yet: a tap selects, a movement pans. */
  | { readonly type: "touch"; readonly from: DesignPoint }
  | { readonly type: "pan" }
  /** A change of the drawing, shown as it goes and sent once, at the end. */
  | {
      readonly type: "change";
      /** The element it draws or changes. */
      readonly id: string;
      readonly isNew: boolean;
      readonly from: DesignPoint;
      /** A click that slips a little changes nothing. */
      readonly hasLeft: boolean;
      /** Worked out on the elements as they are by then: someone else may change them meanwhile. */
      readonly change: (tree: DesignTree, aim: Aim) => Operations;
    }
  | { readonly type: "write"; readonly from: DesignPoint };

/** A text being typed. */
interface Writing {
  /** Null for a new one, which is not in the file yet. */
  readonly id: string | null;
  readonly holder: string;
  /** Its settings and the file's revision when it was opened. */
  readonly props: DesignProps;
  readonly revision: number;
}

export interface DesignCanvasProps {
  readonly ref: RefObject<HTMLDivElement | null>;
  /** Null until the file is there. */
  readonly camera: DesignCameraStore | null;
  readonly elements: DesignElements;
  /** What the shown page holds. Null until the file is there. */
  readonly tree: DesignTree | null;
  /** The file's revision that is shown. */
  readonly revision: number;
  readonly selectedId: string | null;
  readonly tool: CanvasTool;
  readonly canEdit: boolean;
  readonly size: DesignSize | null;
  readonly onResize: (size: DesignSize) => void;
  readonly onSelect: (id: string | null) => void;
  readonly onChange: (operations: Operations) => void;
  /** A tool has drawn its element, which is selected. */
  readonly onDrawn: () => void;
  readonly onWrite: (written: {
    readonly holder: string;
    readonly id: string | null;
    /** The settings and the file's revision when the text was opened. */
    readonly props: DesignProps;
    readonly revision: number;
    readonly text: string;
    /** Finished with a key, so it stays selected. */
    readonly isKept: boolean;
  }) => void;
  readonly frameName: string;
  /** The fill of the selected element whose gradient is being placed. */
  readonly gradientId?: string | null;
  /** Wraps the size shown under the selected element. */
  readonly renderSize: (size: string) => ReactNode;
}

export function DesignCanvas({
  ref,
  camera,
  elements,
  tree,
  revision,
  selectedId,
  tool,
  canEdit,
  size,
  onResize,
  onSelect,
  onChange,
  onDrawn,
  onWrite,
  frameName,
  gradientId = null,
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
  const aim = useRef<Aim | null>(null);
  /** What the gesture has changed so far, on this screen only. */
  const [draft, setDraft] = useState<{ readonly id: string; readonly operations: Operations }>();
  const [writing, setWriting] = useState<Writing | null>(null);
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
    if (camera === null || tree === null || size === null || camera.get() !== null) return;
    const bounds = boundsOf(tree.top.map(({ extent }) => extent));
    camera.set(bounds === null ? { x: 0, y: 0, zoom: 1 } : fitted(bounds, size), { saved: false });
  }, [camera, size, tree]);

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

  const under = (view: DesignCamera, point: DesignPoint) =>
    tree === null ? [] : nodesAt(tree.top, point, REACH / view.zoom);
  const picked = (view: DesignCamera, event: PointerEvent, point: DesignPoint) => {
    const label = event.target instanceof Element && event.target.closest("[data-design-label]");
    if (tree === null) return null;
    return label
      ? (tree.nodes.get(label.getAttribute("data-design-label") ?? "") ?? null)
      : pickedNode(tree, under(view, point), selectedId);
  };

  /**
   * `change` gets the element as it is by then. What it keeps from the start is only what the gesture
   * changes: anything more would undo what was changed meanwhile.
   */
  const begin = (
    id: string,
    from: Aim,
    change: (tree: DesignTree, node: DesignNode, aim: Aim) => Operations,
  ) => {
    gesture.current = {
      type: "change",
      id,
      isNew: false,
      from: from.at,
      hasLeft: false,
      change: (now, to) => {
        const node = now.nodes.get(id);
        return node === undefined ? [] : change(now, node, to);
      },
    };
  };
  const beginMove = (id: string, from: Aim) =>
    begin(id, from, (now, node, { point, shift }) => {
      const parentId = node.element.parentId ?? now.page;
      // A frame laid on the page stays there, so arranging frames never puts one into another.
      const staysOnPage = node.element.type === "frame" && parentId === now.page;
      const isInGroup = now.nodes.get(parentId)?.element.type === "group";
      const holder = staysOnPage || isInGroup ? parentId : holderAt(now, point, id);
      const place = movedPlace(placeOf(now, node), minus(point, from.point), shift);
      return placeAt(now, id, place, holder);
    });
  const beginGrip = (within: DesignTree, held: DesignNode, grip: DesignGrip, from: Aim) => {
    const { id } = held.element;
    if (grip.type === "resize") {
      begin(id, from, (now, _node, { point, shift }) =>
        resize(now, id, grip.handle, minus(point, from.point), shift),
      );
    } else if (grip.type === "turn") {
      const { middle } = placeOf(within, held);
      begin(id, from, (now, node, { point, shift }) => {
        const place = turnedPlace(placeOf(now, node), middle, from.point, point, shift);
        return placeAt(now, id, place, node.element.parentId ?? now.page);
      });
    } else if (grip.type === "gradient") {
      const fillId = gradientId;
      begin(id, from, (now, node, { point, shift }) => {
        const gradient = fillId === null ? null : gradientIn(node, fillId);
        if (fillId === null || gradient === null) return [];
        const place = placeOf(now, node);
        const still = pointOfShare(place, gradient[grip.end === "from" ? "to" : "from"]);
        const { x, y } = shareOfPoint(place, lineEndAt(still, point, shift));
        return [updateOf(node.element, { fills: { [fillId]: { [grip.end]: { x, y } } } })];
      });
    } else {
      begin(id, from, (now, node, { point, shift }) => {
        const ends = lineEnds(placeOf(now, node));
        const still = grip.type === "start" ? ends.end : ends.start;
        const to = lineEndAt(still, point, shift);
        const next = grip.type === "start" ? linePlace(to, still) : linePlace(still, to);
        return next.width < 1 ? [] : placeAt(now, id, next, node.element.parentId ?? now.page);
      });
    }
  };
  const beginDraw = (within: DesignTree, drawn: Exclude<DesignDrawTool, "text">, from: Aim) => {
    const id = randomUUID();
    const change = (now: DesignTree, { at, point, shift }: Aim) =>
      draw(now, holderAt(now, from.point), {
        tool: drawn,
        id,
        from: from.point,
        to: distance(at, from.at) < SLIP ? null : point,
        regular: shift,
        name: frameName,
      });
    gesture.current = { type: "change", id, isNew: true, from: from.at, hasLeft: false, change };
  };

  /** Shows the change where the pointer is now. */
  const showChange = (next: Aim) => {
    aim.current = next;
    const current = gesture.current;
    if (tree === null || current?.type !== "change") return;
    if (!current.hasLeft) {
      if (distance(next.at, current.from) < SLIP) return;
      gesture.current = { ...current, hasLeft: true };
    }
    setDraft({ id: current.id, operations: current.change(tree, next) });
  };
  const stopGesture = () => {
    gesture.current = null;
    aim.current = null;
    setPanning(false);
    setDraft(undefined);
    ref.current?.style.removeProperty("cursor");
  };

  const aimOf = (view: DesignCamera, event: PointerEvent | MouseEvent): Aim => {
    const at = fromMiddle(event.currentTarget, event);
    return { at, point: pointAt(view, at), shift: event.shiftKey };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!isOnCanvas(event)) return;
    // What is being typed belongs to the element selected until now: sent before that changes. A
    // press inside the text being typed only moves its caret. The settings of a gradient stay open,
    // but a number typed there does not come after the handle has moved.
    const typing = document.activeElement;
    const isGradient = gripAt(event.target)?.type === "gradient";
    const isCaret = event.target instanceof Node && typing?.contains(event.target) === true;
    const isKept = isCaret || (isGradient && !(typing instanceof HTMLInputElement));
    if (typing instanceof HTMLElement && !isKept) typing.blur();
    const view = camera?.get() ?? null;
    if (view === null || event.button > 1) return;
    // The size under an element is a button of its own, and a text being typed a field.
    if (event.target instanceof Element && event.target.closest("[data-design-control]")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setTabbedTo(false);
    const from = aimOf(view, event);
    pointers.current.set(event.pointerId, from.at);
    if (pointers.current.size > 1) {
      stopGesture();
      gesture.current = { type: "pan" };
      return;
    }
    if (event.button === 1 || tool === "hand" || spaceHeld) {
      // The middle button would start the browser's own scrolling.
      event.preventDefault();
      gesture.current = { type: "pan" };
      setPanning(true);
      return;
    }
    if (tree === null) return;
    if (tool === "look") {
      gesture.current = { type: "touch", from: from.at };
      return;
    }
    if (tool !== "select") {
      if (tool === "text") gesture.current = { type: "write", from: from.at };
      else beginDraw(tree, tool, from);
      aim.current = from;
      return;
    }
    const selected = selectedId === null ? undefined : tree.nodes.get(selectedId);
    const grip = gripAt(event.target);
    if (grip !== null && selected !== undefined && event.target instanceof Element) {
      // The handle goes while it is dragged, and the canvas has the pointer.
      event.currentTarget.style.cursor = getComputedStyle(event.target).cursor;
      beginGrip(tree, selected, grip, from);
      return;
    }
    const node = picked(view, event, from.point);
    const isTouch = event.pointerType !== "mouse";
    // A finger moves the page, unless it starts on what is selected.
    if (isTouch && (node === null || node !== selected)) {
      gesture.current = { type: "touch", from: from.at };
      return;
    }
    onSelect(node?.element.id ?? null);
    if (node !== null && canEdit && !isLocked(tree, node.element.id))
      beginMove(node.element.id, from);
  };

  const endGesture = (event: PointerEvent<HTMLDivElement>) => {
    if (!isOnCanvas(event)) return;
    pointers.current.delete(event.pointerId);
    // After a pinch, the finger that stays goes on moving the page.
    if (pointers.current.size === 0) stopGesture();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!isOnCanvas(event)) return;
    const view = camera?.get() ?? null;
    const before = pointers.current.get(event.pointerId);
    if (camera === null || view === null || before === undefined) return;
    if (event.pointerType === "mouse" && event.buttons === 0) {
      // Let go where the browser could not tell, as in another window: nothing was put down.
      endGesture(event);
      return;
    }
    const next = aimOf(view, event);
    const { at } = next;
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
      setPanning(event.pointerType === "mouse");
      camera.set(panned(view, at.x - current.from.x, at.y - current.from.y));
    } else if (current?.type === "pan") {
      camera.set(panned(view, at.x - before.x, at.y - before.y));
    } else {
      showChange(next);
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!isOnCanvas(event)) return;
    const view = camera?.get() ?? null;
    const current = gesture.current;
    if (view !== null && tree !== null && pointers.current.has(event.pointerId)) {
      const to = aimOf(view, event);
      if (current?.type === "touch") onSelect(picked(view, event, to.point)?.element.id ?? null);
      if (current?.type === "write") {
        const start = pointAt(view, current.from);
        const isClick = distance(to.at, current.from) < SLIP;
        const text = isClick ? under(view, start).at(-1) : undefined;
        if (text?.element.type === "text") write(tree, text);
        else {
          const holder = holderAt(tree, start);
          const props = newText(tree, holder, start, isClick ? null : to.point);
          setWriting({ id: null, holder, props, revision });
          onSelect(null);
        }
        onDrawn();
      }
      if (current?.type === "change" && (current.isNew || current.hasLeft)) {
        const operations = current.change(tree, to);
        if (operations.length > 0) onChange(operations);
        if (current.isNew) {
          onSelect(current.id);
          onDrawn();
        }
      }
    }
    endGesture(event);
  };

  const write = (within: DesignTree, { element }: DesignNode) => {
    if (!canEdit || element.parentId === null || isLocked(within, element.id)) return;
    onSelect(element.id);
    setWriting({ id: element.id, holder: element.parentId, props: element.props, revision });
  };

  // The hand may be on the drawing while the keys go to the settings of a gradient.
  const onEscape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    stopGesture();
  });
  const isDragging = draft !== undefined;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- listens to the whole window for as long as something is dragged
  useEffect(() => {
    if (!isDragging) return;
    const listener = (event: globalThis.KeyboardEvent) => onEscape(event);
    window.addEventListener("keydown", listener, { capture: true });
    return () => window.removeEventListener("keydown", listener, { capture: true });
  }, [isDragging]);

  const draftElements =
    draft === undefined ? null : withDesignOperations(elements, draft.operations);
  const drawnTree =
    draftElements === null || tree === null
      ? tree
      : designTree(draftElements, tree.page, tree.fonts);
  const top = drawnTree?.top ?? [];
  const selected = drawnTree?.nodes.get(draft?.id ?? selectedId ?? "");
  const shown =
    region === null ? [] : top.filter((node) => touches(region, node.ink) || node === selected);
  const named =
    region === null
      ? []
      : shown.filter(
          ({ element, box }) => element.type === "frame" && box.width * region.zoom >= NAMED_WIDTH,
        );
  const place = selected === undefined || drawnTree === null ? null : placeOf(drawnTree, selected);
  const bounds = place === null ? null : uprightAround(place);
  const isLine = selected?.element.type === "line";
  const canGrip =
    canEdit &&
    tool === "select" &&
    selected !== undefined &&
    drawnTree !== null &&
    !isLocked(drawnTree, selected.element.id);
  const gradient =
    gradientId === null || selected === undefined || !canGrip
      ? null
      : gradientIn(selected, gradientId);
  const sizeShown =
    place === null
      ? ""
      : isLine
        ? sizeText.length(place.width)
        : sizeText.size({ width: place.width, height: place.height });
  // A text that someone deletes while it is typed is gone, and nothing is typed any more.
  const isGone =
    writing !== null && writing.id !== null && tree !== null && !tree.nodes.has(writing.id);
  if (isGone) setWriting(null);
  const written =
    writing === null || isGone || drawnTree === null ? null : writingPlace(drawnTree, writing);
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
          : tool === "hand" || tool === "look" || spaceHeld
            ? "cursor-grab"
            : tool === "text"
              ? "cursor-text"
              : tool === "select"
                ? "cursor-default"
                : "cursor-crosshair",
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={endGesture}
      onDoubleClick={(event) => {
        if (!isOnCanvas(event)) return;
        const view = camera?.get() ?? null;
        if (view === null || tree === null || tool !== "select") return;
        if (event.target instanceof Element && event.target.closest("[data-design-control]"))
          return;
        const node = under(view, aimOf(view, event).point).at(-1);
        if (node?.element.type === "text") write(tree, node);
        else if (node !== undefined) onSelect(node.element.id);
      }}
      onKeyDown={(event) => {
        if (!isOnCanvas(event)) return;
        if (gesture.current !== null && gesture.current.type !== "pan") {
          // No shortcut acts on what is being dragged.
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape") stopGesture();
          else if (event.key === "Shift" && aim.current !== null) {
            showChange({ ...aim.current, shift: true });
          }
          return;
        }
        if (event.target !== event.currentTarget) return;
        const node = selectedId === null ? undefined : tree?.nodes.get(selectedId);
        if (event.key === "Enter" && tree !== null && node?.element.type === "text") {
          event.preventDefault();
          event.stopPropagation();
          write(tree, node);
          return;
        }
        if (event.code !== "Space") return;
        event.preventDefault();
        setSpaceHeld(true);
      }}
      onKeyUp={(event) => {
        if (!isOnCanvas(event)) return;
        if (event.key === "Shift" && aim.current !== null)
          showChange({ ...aim.current, shift: false });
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
        {/* What is under the pointer is worked out from the elements, so thin ones can be caught. */}
        <div className="pointer-events-none">
          {shown.map((node) => (
            <DesignShape
              key={node.element.id}
              node={node}
              isOnPage
              writingId={writing?.id ?? null}
            />
          ))}
        </div>
        {writing === null || written === null ? null : (
          <DesignTextEditor
            key={writing.id ?? "new"}
            props={writing.props}
            place={written}
            onDone={(text, how) => {
              setWriting(null);
              onWrite({ ...writing, text, isKept: how === "key" });
              if (how === "key") ref.current?.focus({ preventScroll: true });
            }}
          />
        )}
      </div>
      {/* In screen pixels at any zoom, so names and outlines stay sharp and of one size. */}
      <div ref={overlay} className="absolute top-0 left-0 size-0">
        {named.map((node) => (
          <FrameLabel
            key={node.element.id}
            node={node}
            isSelected={node.element.id === selectedId}
            onSelect={onSelect}
          />
        ))}
        {place === null || bounds === null || region === null || writing !== null ? null : (
          <>
            <DesignSelection
              place={place}
              isLine={isLine}
              hasGrips={draft === undefined && canGrip && selected.element.type !== "group"}
            />
            <div
              className="absolute mt-3 flex w-0 justify-center"
              style={{
                left: zoomed(bounds.x + bounds.width / 2),
                top: zoomed(bounds.y + bounds.height),
              }}
            >
              {draft === undefined ? (
                renderSize(sizeShown)
              ) : (
                <span className={DESIGN_SIZE_CLASS}>{sizeShown}</span>
              )}
            </div>
            {gradient === null ? null : <DesignGradientLine gradient={gradient} place={place} />}
          </>
        )}
        <DesignCursors />
      </div>
    </div>
  );
}

export const DESIGN_SIZE_CLASS =
  "block shrink-0 whitespace-nowrap rounded-md bg-primary px-1.5 py-0.5 font-medium text-2xs text-primary-foreground tabular-nums";

const gradientIn = ({ element }: DesignNode, fillId: string) => {
  const fill = entriesOf(element.props.fills).find(({ id }) => id === fillId);
  return fill === undefined ? null : gradientOf(fill.settings);
};

/** Where a text is typed: a new one starts as tall as one line. */
const writingPlace = (tree: DesignTree, { id, holder, props }: Writing): DesignPlace => {
  const known = id === null ? undefined : tree.nodes.get(id);
  if (known !== undefined) return placeOf(tree, known);
  const { x, y, width } = props;
  const number = (value: DesignProps[string] | undefined) =>
    typeof value === "number" ? value : 0;
  return placeIn(holder === tree.page ? PAGE_SPACE : spaceOf(tree, holder), {
    x: number(x),
    y: number(y),
    width: number(width),
    height: 0,
    rotation: 0,
  });
};

function FrameLabel({
  node: { element: frame, box },
  isSelected,
  onSelect,
}: {
  readonly node: DesignNode;
  readonly isSelected: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const { name, preset, hidden } = frame.props;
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
      style={{
        left: zoomed(box.x),
        bottom: zoomed(-box.y),
        maxWidth: zoomed(box.width),
        ...(box.rotation !== 0 && {
          transform: `rotate(${box.rotation}deg)`,
          transformOrigin: `${zoomed(box.width / 2)} calc(100% + ${zoomed(box.height / 2)})`,
        }),
      }}
    >
      {createElement(presetIcon(preset), { className: "size-3.5 shrink-0" })}
      <span className="truncate">{typeof name === "string" && name !== "" ? name : gt`Frame`}</span>
    </button>
  );
}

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

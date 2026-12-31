import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import { holdsDesignStates, isDesignComponent, isDesignCopy } from "@yunoo/shared/designCopies";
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
import { flushSync } from "react-dom";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { isEditableFocused } from "~/lib/editableFocus";
import { observeResize } from "~/lib/observeResize";
import { cn, randomUUID } from "~/lib/utils";

import { nodeAt } from "./combine/combinedNode";
import { CombinedOutlines } from "./combine/CombinedOutlines";
import {
  ComponentColor,
  ComponentLink,
  ComponentOutlines,
  isOfComponent,
} from "./copies/ComponentMarks";
import { COMPONENT_COLOR, withSeenOperations } from "./copies/designCopies";
import { DesignCursors } from "./cursor/DesignCursors";
import type { DesignCameraStore } from "./designCameras";
import {
  type DesignGesture,
  holdsLocked,
  isDrawnToScale,
  movable,
  moveAll,
  outermost,
  placeAround,
  resizeAll,
  turnByHand,
} from "./designArrange";
import { DesignLayoutSpaces } from "./autolayout/DesignLayoutSpaces";
import { type DesignDrawTool, draw, newNote, newText, placeAt, updateOf } from "./designChanges";
import {
  boxAt,
  type DesignPlace,
  lineEndAt,
  lineEnds,
  linePlace,
  minus,
  PAGE_SPACE,
  placeIn,
  pointOfShare,
  shareOfPoint,
  uprightAround,
} from "./designGeometry";
import type { DesignSnap } from "./designGuides";
import { drawAttached, heldPlaces, pullEnd } from "./designLines";
import { outlinePath } from "./designOutline";
import { entriesOf, gradientOf } from "./designPaint";
import { frameIcon } from "./designPresets";
import {
  type DesignGrip,
  DesignGuideLines,
  DesignLandingLine,
  DesignOutlines,
  DesignSelection,
  gripAt,
  zoomed,
} from "./DesignSelection";
import { DesignShape } from "./DesignShape";
import { DesignTextEditor } from "./DesignTextEditor";
import {
  type DesignNode,
  type DesignTree,
  designTree,
  holderAt,
  isInside,
  isLocked,
  isLockedByHand,
  nodesAt,
  nodesTouching,
  outlinePlace,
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
  fromMiddle,
  grown,
  panned,
  pointAt,
  touches,
  visibleRect,
  zoomedAt,
} from "./designView";
import { roomUnderTracks } from "./tracks/designTracks";
import type { PenPress, PenState } from "./pen/penGestures";
import { PenOverlay } from "./pen/PenOverlay";
import type { DesignPen } from "./pen/usePen";
import { type DesignPencil, type PencilStroke, pencilStroke } from "./pencil/drawStroke";
import { DesignGradientLine } from "./style/DesignGradientLine";

export type DesignTool = "select" | "hand" | "pen" | "pencil" | "comment" | DesignDrawTool;
/** `look` is for a drawing that takes no change: a click selects, and a drag moves the page. */
type CanvasTool = DesignTool | "look";

/** How far a finger or a click may slip and still count as one, in pixels. */
const SLIP = 4;
/** How far from a thin or tiny element a click still takes it, in pixels. */
const REACH = 5;
/** From how far a guide holds what is dragged, in pixels. */
const GUIDE_REACH = 6;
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
  /** Control or Command, which leaves the guides out. */
  readonly free: boolean;
}
type Operations = ReadonlyArray<DesignOperation>;

type Gesture =
  /** Not known yet: a tap selects, a movement pans. */
  | { readonly type: "touch"; readonly from: DesignPoint }
  /** Not known yet: a click selects, a movement draws an area, which selects what it touches. */
  | {
      readonly type: "area";
      readonly from: Aim;
      readonly hasLeft: boolean;
    }
  | { readonly type: "pan" }
  /** A change of the drawing, shown as it goes and sent once, at the end. */
  | {
      readonly type: "change";
      /** The elements it draws or changes. */
      readonly ids: ReadonlyArray<string>;
      readonly isNew: boolean;
      /** What is selected when it was only a click. */
      readonly clicked: ReadonlyArray<string> | null;
      readonly from: DesignPoint;
      /** A click that slips a little changes nothing. */
      readonly hasLeft: boolean;
      /** Worked out on the elements as they are by then: someone else may change them meanwhile. */
      readonly change: (tree: DesignTree, aim: Aim) => DesignGesture;
    }
  | { readonly type: "write"; readonly from: DesignPoint }
  /** The pen draws or corrects a path: a change that a click makes too. */
  | {
      readonly type: "pen";
      readonly from: DesignPoint;
      readonly hasLeft: boolean;
      readonly press: PenPress;
    }
  /** The pencil follows the hand. */
  | { readonly type: "pencil"; readonly stroke: PencilStroke };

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
  readonly selectedIds: ReadonlyArray<string>;
  /** Each press adds to what is selected or takes away from it, as with Shift. */
  readonly isAdding: boolean;
  readonly tool: CanvasTool;
  readonly canEdit: boolean;
  /** Whether the server keeps what the ends of a line hang on. */
  readonly canAttach?: boolean;
  readonly size: DesignSize | null;
  readonly onResize: (size: DesignSize) => void;
  readonly onSelect: (ids: ReadonlyArray<string>) => void;
  /** `isOnTop` is false for several elements: over someone else's change, none of it is done. */
  readonly onChange: (operations: Operations, isOnTop: boolean) => void;
  /** A right click, or the key that does the same. What it is for is selected first. */
  readonly onMenu: (event: MouseEvent<HTMLDivElement>) => void;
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
  /** A text is opened, or closed. */
  readonly onWriting?: (isWriting: boolean) => void;
  readonly frameName: string;
  /** The fill of the selected element whose gradient is being placed. */
  readonly gradientId?: string | null;
  /** The image being cropped: what is shown in its place, while nothing else is selected or moved. */
  readonly crop?: { readonly id: string; readonly overlay: ReactNode } | null;
  /** An image was opened with a double click. */
  readonly onOpenImage?: () => void;
  readonly pen?: DesignPen;
  readonly pencil?: DesignPencil;
  /** A press with the comment tool, on an element or on nothing. */
  readonly onPoint?: (elementId: string | null, point: DesignPoint) => void;
  /** What stands on the elements, wherever a gesture has them now, in the layer of screen pixels. */
  readonly renderPins?: ((tree: DesignTree) => ReactNode) | null;
  /** Wraps the size shown under what is selected. */
  readonly renderSize: (
    selected: DesignSize & {
      readonly count: number;
      readonly isLine: boolean;
      /** False while a hand changes it. */
      readonly isStill: boolean;
    },
  ) => ReactNode;
}

export function DesignCanvas({
  ref,
  camera,
  elements,
  tree,
  revision,
  selectedIds,
  isAdding,
  tool,
  canEdit,
  canAttach = false,
  size,
  onResize,
  onSelect,
  onChange,
  onMenu,
  onDrawn,
  onWrite,
  onWriting,
  frameName,
  gradientId = null,
  crop = null,
  onOpenImage,
  pen,
  pencil,
  onPoint,
  renderPins = null,
  renderSize,
}: DesignCanvasProps) {
  const gt = useGT();
  const world = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, DesignPoint>());
  const gesture = useRef<Gesture | null>(null);
  /** The part of the page whose frames are in the DOM: more than is seen, so a pan finds them. */
  const [region, setRegion] = useState<(DesignRect & { readonly zoom: number }) | null>(null);
  const aim = useRef<Aim | null>(null);
  /** What the gesture has changed so far, on this screen only. */
  const [draft, setDraft] = useState<
    DesignGesture & {
      readonly ids: ReadonlyArray<string>;
      /** What the pen is at with this change. */
      readonly pen?: PenState | null;
    }
  >();
  /** The area being drawn around elements, and what is selected with it. */
  const [area, setArea] = useState<{
    readonly rect: DesignRect;
    readonly ids: ReadonlyArray<string>;
  }>();
  const [writing, setWriting] = useState<Writing | null>(null);
  const isWriting = writing !== null;
  const tellWriting = useEffectEvent((now: boolean) => onWriting?.(now));
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a text also closes when its element goes, or with the canvas
  useLayoutEffect(() => {
    tellWriting(isWriting);
    return () => tellWriting(false);
  }, [isWriting]);
  const startWriting = (next: Writing) => {
    setWriting(next);
    // Told with it: the tool is put down in the same render, and the effect would tell one too late.
    onWriting?.(true);
  };
  const penState = pen?.state ?? null;
  const penShown = draft?.pen ?? penState;
  /** What is on screen, for a press that has just changed it. */
  const latest = useRef({ tree, pen });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- read in an event after a flush, when the event still has the values of the render before
  useLayoutEffect(() => {
    latest.current = { tree, pen };
  }, [tree, pen]);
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
    camera.set(
      bounds === null ? { x: 0, y: 0, zoom: 1 } : fitted(bounds, size, 1, roomUnderTracks(tree)),
      { saved: false },
    );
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
    tree === null
      ? []
      : nodesAt(tree.top, point, REACH / view.zoom, {
          isOpen: (id) => selectedIds.some((each) => isInside(tree, each, id)),
          isChosen: (id) => selectedIds.includes(id),
        });
  const picked = (view: DesignCamera, event: PointerEvent | MouseEvent, point: DesignPoint) => {
    const label = event.target instanceof Element && event.target.closest("[data-design-label]");
    if (tree === null) return null;
    return label
      ? (tree.nodes.get(label.getAttribute("data-design-label") ?? "") ?? null)
      : pickedNode(tree, under(view, point), selectedIds);
  };
  /** What is selected after a press on an element, or on nothing. */
  const chosen = (id: string | null, adds: boolean): ReadonlyArray<string> => {
    if (!adds) return id === null ? [] : [id];
    if (id === null) return selectedIds;
    return selectedIds.includes(id)
      ? selectedIds.filter((each) => each !== id)
      : [...selectedIds, id];
  };

  /**
   * `change` works on the elements as they are by then. What it keeps from the start is only what the
   * gesture changes: anything more would undo what was changed meanwhile.
   */
  const begin = (
    ids: ReadonlyArray<string>,
    from: Aim,
    change: (tree: DesignTree, aim: Aim) => DesignGesture,
    clicked: ReadonlyArray<string> | null = null,
  ) => {
    gesture.current = {
      type: "change",
      ids,
      isNew: false,
      clicked,
      from: from.at,
      hasLeft: false,
      change,
    };
  };
  const snapAt = (free: boolean): DesignSnap => {
    const view = camera?.get() ?? null;
    return view === null || size === null
      ? { reach: 0, seen: { x: 0, y: 0, width: 0, height: 0 } }
      : { reach: free ? 0 : GUIDE_REACH / view.zoom, seen: visibleRect(view, size) };
  };
  const beginMove = (
    ids: ReadonlyArray<string>,
    lead: string,
    from: Aim,
    clicked: ReadonlyArray<string> | null,
  ) =>
    begin(
      ids,
      from,
      (now, { point, shift, free }) =>
        moveAll(now, ids, lead, {
          by: minus(point, from.point),
          point,
          straight: shift,
          snap: snapAt(free),
        }),
      clicked,
    );
  const beginGrip = (ids: ReadonlyArray<string>, grip: DesignGrip, from: Aim) => {
    if (grip.type === "resize") {
      begin(ids, from, (now, { point, shift, free }) =>
        resizeAll(now, ids, grip.handle, {
          by: minus(point, from.point),
          keepsShape: shift,
          snap: snapAt(free),
        }),
      );
      return;
    }
    if (grip.type === "turn") {
      begin(ids, from, (now, { point, shift }) => ({
        operations: turnByHand(now, ids, { from: from.point, to: point, straight: shift }),
        guides: null,
      }));
      return;
    }
    if (grip.type === "gradient") {
      const fillId = gradientId;
      begin(ids, from, (now, { point, shift }) => {
        const [node] = movable(now, ids);
        const gradient = node === undefined || fillId === null ? null : gradientIn(node, fillId);
        if (node === undefined || fillId === null || gradient === null) return NO_GESTURE;
        const place = outlinePlace(now, node);
        const still = pointOfShare(place, gradient[grip.end === "from" ? "to" : "from"]);
        const { x, y } = shareOfPoint(place, lineEndAt(still, point, shift));
        const moved = { fills: { [fillId]: { [grip.end]: { x, y } } } };
        return { operations: [updateOf(node.element, moved)], guides: null };
      });
      return;
    }
    begin(ids, from, (now, { point, shift, free }) => {
      const [node] = movable(now, ids);
      if (node === undefined) return NO_GESTURE;
      if (canAttach) {
        const pulled = { point, straight: shift, isFree: free };
        return { operations: pullEnd(now, node, grip.type, pulled), guides: null };
      }
      const ends = lineEnds(placeOf(now, node));
      const still = grip.type === "start" ? ends.end : ends.start;
      const to = lineEndAt(still, point, shift);
      const next = grip.type === "start" ? linePlace(to, still) : linePlace(still, to);
      const { id, parentId } = node.element;
      return next.width < 1
        ? NO_GESTURE
        : { operations: placeAt(now, id, next, parentId ?? now.page), guides: null };
    });
  };
  const beginDraw = (
    within: DesignTree,
    drawn: Exclude<DesignDrawTool, "text" | "note">,
    from: Aim,
  ) => {
    const id = randomUUID();
    const change = (now: DesignTree, { at, point, shift, free }: Aim) => ({
      operations: (canAttach && !free ? drawAttached : draw)(now, holderAt(now, from.point), {
        tool: drawn,
        id,
        from: from.point,
        to: distance(at, from.at) < SLIP ? null : point,
        regular: shift,
        name: frameName,
      }),
      guides: null,
    });
    begin([id], from, change);
    if (gesture.current?.type === "change") gesture.current = { ...gesture.current, isNew: true };
  };

  /** Shows the change where the pointer is now. */
  const showChange = (next: Aim, within = tree) => {
    aim.current = next;
    const current = gesture.current;
    if (within === null) return;
    if (current?.type === "area") {
      if (!current.hasLeft) {
        if (distance(next.at, current.from.at) < SLIP) return;
        gesture.current = { ...current, hasLeft: true };
      }
      setArea(areaTo(within, current.from, next));
    }
    if (current?.type === "pen") {
      const hasLeft = current.hasLeft || distance(next.at, current.from) >= SLIP;
      if (hasLeft !== current.hasLeft) gesture.current = { ...current, hasLeft };
      const step = current.press(within, next, !hasLeft);
      const id = step?.state == null || step.state.type === "start" ? null : step.state.id;
      setDraft(
        step === null
          ? undefined
          : {
              operations: step.operations,
              guides: null,
              ids: id === null ? selectedIds : [id],
              pen: step.state,
            },
      );
      return;
    }
    if (current?.type !== "change") return;
    if (!current.hasLeft) {
      if (distance(next.at, current.from) < SLIP) return;
      gesture.current = { ...current, hasLeft: true };
    }
    setDraft({ ids: current.ids, ...current.change(within, next) });
  };
  const showStroke = (within: DesignTree, stroke: PencilStroke) =>
    setDraft({ ids: [], operations: stroke.draw(within, false), guides: null });
  const areaTo = (within: DesignTree, { point: start, shift }: Aim, { point: end }: Aim) => {
    const rect = {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
    };
    const kept = shift || isAdding ? selectedIds : [];
    const touched = nodesTouching(within, rect).map(({ element }) => element.id);
    return { rect, ids: [...new Set<string>([...kept, ...touched])] };
  };
  const stopGesture = () => {
    gesture.current = null;
    aim.current = null;
    setPanning(false);
    setDraft(undefined);
    setArea(undefined);
    ref.current?.style.removeProperty("cursor");
  };

  const aimOf = (view: DesignCamera, event: PointerEvent | MouseEvent): Aim => {
    const at = fromMiddle(event.currentTarget, event);
    const { shiftKey, ctrlKey, metaKey } = event;
    return { at, point: pointAt(view, at), shift: shiftKey, free: ctrlKey || metaKey };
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
    const isPen = tool === "pen" || penState !== null;
    if (typing instanceof HTMLElement && !isKept) {
      // A number typed may move the points: the pen aims at them where they are after it.
      if (isPen) flushSync(() => typing.blur());
      else typing.blur();
    }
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
    if (tool === "look" || tool === "comment") {
      gesture.current = { type: "touch", from: from.at };
      return;
    }
    if (isPen) {
      const isMouse = event.pointerType === "mouse";
      const now = latest.current;
      const press = now.pen?.press(from, { zoom: view.zoom, isMouse }) ?? null;
      gesture.current =
        press === null
          ? { type: "touch", from: from.at }
          : { type: "pen", from: from.at, hasLeft: false, press };
      if (press !== null) showChange(from, now.tree);
      return;
    }
    if (tool === "pencil") {
      if (pencil === undefined) return;
      const stroke = pencilStroke(from.point, { id: randomUUID(), zoom: view.zoom, pencil });
      gesture.current = { type: "pencil", stroke };
      onSelect([]);
      showStroke(tree, stroke);
      return;
    }
    if (tool !== "select") {
      if (tool === "text" || tool === "note") gesture.current = { type: "write", from: from.at };
      else beginDraw(tree, tool, from);
      aim.current = from;
      return;
    }
    const grip = gripAt(event.target);
    if (grip !== null && selectedIds.length > 0 && event.target instanceof Element) {
      // The handle goes while it is dragged, and the canvas has the pointer.
      event.currentTarget.style.cursor = getComputedStyle(event.target).cursor;
      beginGrip(selectedIds, grip, from);
      return;
    }
    const node = picked(view, event, from.point);
    const id = node?.element.id ?? null;
    const isChosen = id !== null && selectedIds.includes(id);
    // A finger moves the page, unless it starts on what is selected.
    if (event.pointerType !== "mouse" && !isChosen) {
      gesture.current = { type: "touch", from: from.at };
      return;
    }
    const isLabel =
      event.target instanceof Element && event.target.closest("[data-design-label]") !== null;
    if (
      node === null ||
      id === null ||
      !canEdit ||
      isLocked(tree, id) ||
      // A frame that holds something is a place to draw an area in, until it is selected.
      (!isChosen &&
        !isLabel &&
        node.element.type === "frame" &&
        !isDesignCopy(node.element) &&
        node.children.length > 0)
    ) {
      gesture.current = { type: "area", from, hasLeft: false };
      return;
    }
    const adds = from.shift || isAdding;
    if (isChosen) {
      beginMove(selectedIds, id, from, chosen(id, adds));
      return;
    }
    const next = chosen(id, adds);
    onSelect(next);
    beginMove(next, id, from, null);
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
    } else if (current?.type === "pencil") {
      if (tree === null) return;
      // A fast hand goes through several places between two frames.
      const places = event.nativeEvent.getCoalescedEvents?.() ?? [];
      const viewport = event.currentTarget;
      current.stroke.add([
        ...places.map((each) => pointAt(view, fromMiddle(viewport, each))),
        next.point,
      ]);
      showStroke(tree, current.stroke);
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
      if (current?.type === "touch" && tool === "comment") {
        onPoint?.(picked(view, event, to.point)?.element.id ?? null, to.point);
      } else if (current?.type === "touch" || (current?.type === "area" && !current.hasLeft)) {
        onSelect(chosen(picked(view, event, to.point)?.element.id ?? null, to.shift || isAdding));
      }
      if (current?.type === "area" && current.hasLeft) {
        onSelect(areaTo(tree, current.from, to).ids);
      }
      if (current?.type === "pen") {
        const isClick = !current.hasLeft && distance(to.at, current.from) < SLIP;
        pen?.take(current.press(tree, to, isClick));
      }
      if (current?.type === "pencil") {
        current.stroke.add([to.point]);
        onChange(current.stroke.draw(tree, true), true);
      }
      if (current?.type === "write") {
        const start = pointAt(view, current.from);
        const isClick = distance(to.at, current.from) < SLIP;
        const text = isClick ? under(view, start).at(-1) : undefined;
        if (text?.element.type === "text") write(tree, text);
        else {
          const holder = holderAt(tree, start);
          const create = tool === "note" ? newNote : newText;
          const props = create(tree, holder, start, isClick ? null : to.point);
          startWriting({ id: null, holder, props, revision });
          onSelect([]);
        }
        onDrawn();
      }
      if (current?.type === "change" && (current.isNew || current.hasLeft)) {
        const { operations } = current.change(tree, to);
        // One element's new place goes on top of what someone else did to it.
        const isOne =
          movable(tree, current.ids).length < 2 &&
          operations.filter(({ type }) => type === "update").length < 2;
        if (operations.length > 0) onChange(operations, isOne);
        if (current.isNew) {
          onSelect(current.ids);
          onDrawn();
        }
      } else if (current?.type === "change" && current.clicked !== null) onSelect(current.clicked);
    }
    endGesture(event);
  };

  const write = (within: DesignTree, { element }: DesignNode) => {
    if (!canEdit || element.parentId === null || isLockedByHand(within, element.id)) return;
    onSelect([element.id]);
    startWriting({ id: element.id, holder: element.parentId, props: element.props, revision });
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

  const landing = draft?.landing ?? null;
  // What the hand holds is drawn there. Its room in the frame is empty until it is let go.
  const emptied = landing?.held.map(({ node }) => updateOf(node.element, { opacity: 0 })) ?? [];
  const draftElements =
    draft === undefined ? null : withSeenOperations(elements, [...draft.operations, ...emptied]);
  const drawnTree =
    draftElements === null || tree === null
      ? tree
      : designTree(draftElements, tree.page, tree.fonts);
  const top = drawnTree?.top ?? [];
  const shownIds = area?.ids ?? draft?.ids ?? selectedIds;
  const selected = drawnTree === null ? [] : outermost(drawnTree, shownIds);
  const isSelected = new Set<string>(shownIds);
  const shown =
    region === null
      ? []
      : top.filter((node) => touches(region, node.ink) || isSelected.has(node.element.id));
  // The states of a component have their names inside its frame.
  const statesIn = (node: DesignNode): ReadonlyArray<DesignNode> =>
    drawnTree === null || node.element.props.hidden === true || !holdsDesignStates(node.element)
      ? []
      : node.children
          .filter(({ element }) => isDesignComponent(element))
          .map((state) => ({ ...state, box: boxAt(PAGE_SPACE, placeOf(drawnTree, state)) }));
  const named =
    region === null
      ? []
      : shown
          .flatMap((node) => [node, ...statesIn(node)])
          .filter(
            ({ element, box }) =>
              element.type === "frame" && box.width * region.zoom >= NAMED_WIDTH,
          );
  // What is locked stays where it is, so the box a hand takes is around the others.
  const held = drawnTree === null ? [] : movable(drawnTree, shownIds);
  const place =
    drawnTree === null
      ? null
      : landing !== null
        ? landing.around
        : placeAround(drawnTree, held.length > 0 ? held : selected);
  const bounds = place === null ? null : uprightAround(place);
  const [only, ...more] = held.length > 0 ? held : selected;
  const isLine = more.length === 0 && only?.element.type === "line";
  const canGrip = canEdit && tool === "select" && held.length > 0;
  const gradient =
    gradientId === null || only === undefined || selected.length > 1 || !canGrip
      ? null
      : gradientIn(only, gradientId);
  const isInColor = selected.length > 0 && selected.every(isOfComponent);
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
      onMouseDown={(event) => {
        // With Shift, the browser would select the text of the app up to here.
        if (!event.shiftKey || !isOnCanvas(event) || isEditableFocused(event.target)) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={endGesture}
      onDoubleClick={(event) => {
        if (!isOnCanvas(event)) return;
        const view = camera?.get() ?? null;
        // Both presses did what the pen does already.
        if (view === null || tree === null || tool !== "select" || penState !== null) return;
        if (event.target instanceof Element && event.target.closest("[data-design-control]"))
          return;
        const node = under(view, aimOf(view, event).point).at(-1);
        if (node?.element.type === "text") write(tree, node);
        else if (node !== undefined) {
          const { id, type } = node.element;
          if (type === "image" && selectedIds.length === 1 && selectedIds[0] === id) {
            onOpenImage?.();
          } else {
            onSelect([id]);
            pen?.enter(id);
          }
        }
      }}
      onContextMenu={(event) => {
        if (!isOnCanvas(event) || isEditableFocused(event.target)) return;
        event.preventDefault();
        // A long press of a finger comes here too: it is no tap and no movement any more.
        pointers.current.clear();
        stopGesture();
        const view = camera?.get() ?? null;
        if (tree === null || view === null) return;
        if (contextMenuSourceOf(event) === "mouse") {
          const id = picked(view, event, aimOf(view, event).point)?.element.id ?? null;
          if (id === null || !selectedIds.includes(id)) onSelect(id === null ? [] : [id]);
        }
        onMenu(event);
      }}
      onKeyDown={(event) => {
        if (!isOnCanvas(event)) return;
        if (gesture.current !== null && gesture.current.type !== "pan") {
          // No shortcut acts on what is being dragged.
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape") stopGesture();
          else if (aim.current !== null)
            showChange({ ...aim.current, ...heldKey(event.key, true) });
          return;
        }
        if (event.target !== event.currentTarget) return;
        openContextMenuFromKeyboard(event);
        const [first, ...others] = selectedIds;
        const node = others.length > 0 ? undefined : tree?.nodes.get(first ?? "");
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
        const released = heldKey(event.key, false);
        if (released !== null && aim.current !== null) showChange({ ...aim.current, ...released });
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
              writingId={crop?.id ?? writing?.id ?? null}
            />
          ))}
          {drawnTree === null ||
          region === null ||
          only === undefined ||
          selected.length > 1 ||
          !isDesignCopy(only.element) ? null : (
            <ComponentLink tree={drawnTree} copy={only} zoom={region.zoom} />
          )}
          {landing === null || region === null ? null : (
            <DesignLandingLine line={landing.line} zoom={region.zoom} />
          )}
          {landing?.held.map(({ node, place: at }) => (
            <DesignShape
              key={`held ${node.element.id}`}
              node={nodeAt(node, boxAt(PAGE_SPACE, at))}
              writingId={null}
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
        {drawnTree === null ? null : <ComponentOutlines tree={drawnTree} nodes={shown} />}
        {named.map((node) => (
          <FrameLabel
            key={node.element.id}
            node={node}
            isSelected={isSelected.has(node.element.id)}
            onSelect={(adds) => onSelect(chosen(node.element.id, adds || isAdding))}
          />
        ))}
        {draft?.guides == null ? null : <DesignGuideLines guides={draft.guides} />}
        {crop?.overlay}
        {place === null ||
        bounds === null ||
        region === null ||
        writing !== null ||
        crop !== null ||
        penShown !== null ? null : (
          <ComponentColor isOn={isInColor}>
            {selected.length < 2 || drawnTree === null || landing !== null ? null : (
              <DesignOutlines
                places={selected.map((node) => [node.element.id, outlinePlace(drawnTree, node)])}
              />
            )}
            {drawnTree === null ||
            only === undefined ||
            selected.length > 1 ||
            tool !== "select" ||
            draft !== undefined ||
            area !== undefined ? null : (
              <DesignLayoutSpaces tree={drawnTree} node={only} zoom={region.zoom} />
            )}
            {drawnTree === null || only === undefined || !isLine || draft === undefined ? null : (
              <DesignOutlines places={heldPlaces(drawnTree, only)} />
            )}
            {drawnTree === null ? null : <CombinedOutlines tree={drawnTree} selected={selected} />}
            <DesignSelection
              place={place}
              curve={isLine && only?.curve !== undefined ? outlinePath(only) : null}
              isLine={isLine}
              isThin={selected.length > 1}
              hasGrips={
                draft === undefined &&
                area === undefined &&
                canGrip &&
                held.some(({ element }) => element.props.hidden !== true)
              }
              canResize={!isDrawnToScale(held) || !holdsLocked(held)}
            />
            <div
              className="absolute mt-3 flex w-0 justify-center"
              style={{
                left: zoomed(bounds.x + bounds.width / 2),
                top: zoomed(bounds.y + bounds.height),
              }}
            >
              {area !== undefined
                ? null
                : renderSize({
                    width: place.width,
                    height: place.height,
                    count: selected.length,
                    isLine,
                    isStill: draft === undefined,
                  })}
            </div>
            {gradient === null ? null : <DesignGradientLine gradient={gradient} place={place} />}
          </ComponentColor>
        )}
        {area === undefined ? null : (
          <div
            data-design-area
            className="pointer-events-none absolute border border-primary bg-primary/10"
            style={{
              left: zoomed(area.rect.x),
              top: zoomed(area.rect.y),
              width: zoomed(area.rect.width),
              height: zoomed(area.rect.height),
            }}
          />
        )}
        {penShown === null || drawnTree === null || camera === null || region === null ? null : (
          <PenOverlay
            tree={drawnTree}
            state={penShown}
            viewport={ref}
            camera={camera}
            isStill={draft === undefined}
          />
        )}
        {drawnTree === null || writing !== null || crop !== null ? null : renderPins?.(drawnTree)}
        <DesignCursors />
      </div>
    </div>
  );
}

const NO_GESTURE: DesignGesture = { operations: [], guides: null };

/** What a key that is pressed or let go changes in a gesture. */
const heldKey = (key: string, isHeld: boolean): Partial<Aim> | null => {
  if (key === "Shift") return { shift: isHeld };
  return key === "Control" || key === "Meta" ? { free: isHeld } : null;
};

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
  node,
  isSelected,
  onSelect,
}: {
  readonly node: DesignNode;
  readonly isSelected: boolean;
  readonly onSelect: (adds: boolean) => void;
}) {
  const gt = useGT();
  const { element: frame, box } = node;
  const { name, hidden } = frame.props;
  const isComponent = isOfComponent(node);
  if (hidden === true) return null;
  return (
    <button
      type="button"
      data-design-label={frame.id}
      aria-pressed={isSelected}
      // The pointer is the canvas's: this is for the keyboard.
      onClick={(event) => {
        if (event.detail === 0) onSelect(event.shiftKey);
      }}
      className={cn(
        "absolute flex items-center gap-1.5 rounded-sm pb-1.5 text-start text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isSelected ? "text-primary" : "text-foreground/80",
      )}
      style={{
        left: zoomed(box.x),
        bottom: zoomed(-box.y),
        maxWidth: zoomed(box.width),
        ...(isComponent && { color: COMPONENT_COLOR }),
        ...(box.rotation !== 0 && {
          transform: `rotate(${box.rotation}deg)`,
          transformOrigin: `${zoomed(box.width / 2)} calc(100% + ${zoomed(box.height / 2)})`,
        }),
      }}
    >
      {createElement(frameIcon(frame), { className: "size-3.5 shrink-0" })}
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

const midway = (a: DesignPoint, b: DesignPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: DesignPoint, b: DesignPoint) => Math.hypot(a.x - b.x, a.y - b.y);

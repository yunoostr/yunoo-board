/**
 * What the pen does where the pointer is. A press gives a function that says, for where the pointer
 * goes, what changes and what the pen is at after: shown as it goes and sent once, at the end.
 */
import type { DesignOperation } from "@yunoo/contracts";
import { autoLayoutOf } from "@yunoo/shared/designLayout";
import {
  type DesignPath,
  type DesignPathPoint,
  mapDesignPath,
  readDesignPath,
} from "@yunoo/shared/designPath";

import { intoSpace, lineEndAt, minus, ontoPage, plus } from "../designGeometry";
import { type DesignTree, holderAt, isLocked, layoutAround, spaceOf } from "../designTree";
import type { DesignPoint } from "../designView";
import { pathShape } from "./pathShape";
import { drawPath, type PenChange, repath } from "./penChanges";
import {
  cornerAt,
  goingOn,
  kindOf,
  movedHandle,
  movedPoint,
  type PenPoint,
  penTargetAt,
  pointAtPlace,
  withLoop,
  withNext,
  withPointOn,
} from "./penPath";

/** What the pen is at. */
export type PenState =
  /** A first point, on the page. Alone it draws nothing, so the file does not have it yet. */
  | { readonly type: "start"; readonly point: DesignPathPoint; readonly page: string }
  /** The next press goes on from the last point of this path. */
  | { readonly type: "draw"; readonly id: string }
  /** The points of this path are corrected. */
  | {
      readonly type: "edit";
      readonly id: string;
      readonly point: PenPoint | null;
      /** The points as they were when that one was chosen. */
      readonly data: string;
      /** Its handles are still equal, and the next drag takes only one. */
      readonly isFreed: boolean;
    };

export interface PenStep {
  readonly operations: ReadonlyArray<DesignOperation>;
  readonly state: PenState | null;
}
export interface PenAim {
  /** On the page. */
  readonly point: DesignPoint;
  readonly shift: boolean;
  /** Control or Command, for the smallest steps. */
  readonly free: boolean;
}
/** Null once someone else changed or locked the path: nothing is put over their points. */
export type PenPress = (tree: DesignTree, aim: PenAim, isClick: boolean) => PenStep | null;

export interface PenView {
  readonly zoom: number;
  readonly isMouse: boolean;
}
/** How far from a point a press still takes it, in pixels: a finger covers more. */
const REACH = 8;
const FINGER_REACH = 18;
const reachOf = ({ zoom, isMouse }: PenView) => (isMouse ? REACH : FINGER_REACH) / zoom;
/** Up close, a whole unit is too far: icons are small. */
const CLOSE_ZOOM = 8;
const stepOf = ({ zoom }: PenView, { free }: PenAim) =>
  free ? 0.01 : zoom >= CLOSE_ZOOM ? 0.1 : 1;
const distance = (one: DesignPoint, other: DesignPoint) =>
  Math.hypot(one.x - other.x, one.y - other.y);

/**
 * What a path is drawn in. Not a frame that lays out what it holds: that would move the path away
 * from the pointer between two presses.
 */
export function freeHolderAt(tree: DesignTree, point: DesignPoint): string {
  let holder = tree.nodes.get(holderAt(tree, point))?.element;
  while (holder !== undefined && autoLayoutOf(holder) !== null) {
    holder = tree.nodes.get(holder.parentId ?? "")?.element;
  }
  return holder?.id ?? tree.page;
}
const isLaidOut = (tree: DesignTree, id: string) => {
  const element = tree.nodes.get(id)?.element;
  return element !== undefined && layoutAround(tree, element) !== null;
};
/** The points of a path, unless they are no longer `data` or it takes no change any more. */
const pathWith = (tree: DesignTree, id: string, data: string): DesignPath | null => {
  const element = tree.nodes.get(id)?.element;
  return element === undefined || element.props.data !== data || isLocked(tree, id)
    ? null
    : pathShape(element).path;
};
const dataOf = (tree: DesignTree, id: string) => {
  const data = tree.nodes.get(id)?.element.props.data;
  return typeof data === "string" ? data : "";
};
const countOf = (path: DesignPath | null) =>
  (path ?? []).reduce((count, { points }) => count + points.length, 0);

export const editing = (id: string, point: PenPoint | null, data: string): PenState => ({
  type: "edit",
  id,
  point,
  data,
  isFreed: false,
});
const edited = (
  id: string,
  point: PenPoint | null,
  change: PenChange,
  isFreed = false,
): PenStep => ({
  operations: change.operations,
  state: { type: "edit", id, point, data: change.data, isFreed },
});

/** What the pen is still at, now that the drawing and the selection are these. */
export function penStateIn(
  tree: DesignTree,
  state: PenState | null,
  selectedIds: ReadonlyArray<string>,
  tool: string,
): PenState | null {
  if (state === null) return null;
  if (state.type === "start") return tool === "pen" && state.page === tree.page ? state : null;
  const { id } = state;
  const node = tree.nodes.get(id);
  const isOnly = selectedIds.length === 1 && selectedIds[0] === id;
  if (node?.element.type !== "path" || !isOnly || isLocked(tree, id)) return null;
  const { path } = pathShape(node.element);
  if (state.type === "draw") {
    const isOpen = path.at(-1)?.closed === false;
    return tool === "pen" && isOpen && !isLaidOut(tree, id) ? state : null;
  }
  if (tool !== "select" && tool !== "hand") return null;
  const data = dataOf(tree, id);
  if (state.data === data) return state;
  // Undone or moved by someone else, a point keeps its place among as many.
  const isSame = countOf(path) === countOf(readDesignPath(state.data));
  const point = isSame && state.point !== null && pointAtPlace(path, state.point) !== undefined;
  return editing(id, point ? state.point : null, data);
}

/** The path the pen is at, on the page, and the point whose handles are shown. */
export function penPathOnPage(
  tree: DesignTree,
  state: PenState,
): { readonly path: DesignPath; readonly chosen: PenPoint | null } {
  if (state.type === "start") {
    const { point } = state;
    const across = point.out && minus(plus(point, point), point.out);
    return {
      path: [{ points: [{ ...point, in: across }], closed: false }],
      chosen: { subpath: 0, index: 0 },
    };
  }
  const element = tree.nodes.get(state.id)?.element;
  if (element === undefined) return { path: [], chosen: null };
  const space = spaceOf(tree, state.id);
  const path = mapDesignPath(pathShape(element).path, (point) => ontoPage(space, point));
  if (state.type === "edit") return { path, chosen: state.point };
  const subpath = path.length - 1;
  return {
    path: path.map((part, at) =>
      at === subpath ? { ...part, points: goingOn(part.points) } : part,
    ),
    chosen: { subpath, index: (path.at(-1)?.points.length ?? 0) - 1 },
  };
}

/** Which end of what is being drawn is under the pointer: the first closes it, the last ends it. */
function endAt(path: DesignPath, at: DesignPoint, reach: number): "first" | "last" | null {
  const points = path.at(-1)?.points ?? [];
  const [first, last] = [points[0], points.at(-1)];
  if (first === undefined || last === undefined) return null;
  const [toFirst, toLast] = [distance(first, at), distance(last, at)];
  if (Math.min(toFirst, toLast) > reach) return null;
  return points.length > 1 && toFirst < toLast ? "first" : "last";
}

export function penPress(
  tree: DesignTree,
  state: PenState | null,
  from: PenAim,
  view: PenView & { readonly newId: string },
): PenPress | null {
  const pulled = (point: DesignPoint, aim: PenAim, isClick: boolean) =>
    isClick ? null : lineEndAt(point, aim.point, aim.shift, stepOf(view, aim));
  if (state === null) {
    const first = lineEndAt(from.point, from.point, false, stepOf(view, from));
    return (_, aim, isClick) => ({
      operations: [],
      state: {
        type: "start",
        point: { ...cornerAt(first), out: pulled(first, aim, isClick) },
        page: tree.page,
      },
    });
  }
  if (state.type === "edit") return correct(tree, state, from, view);

  const { path } = penPathOnPage(tree, state);
  const end = endAt(path, from.point, reachOf(view));
  const last = path.at(-1)?.points.at(-1) ?? from.point;
  const next = lineEndAt(last, from.point, from.shift, stepOf(view, from));
  if (state.type === "start") {
    if (end !== null) return () => ({ operations: [], state });
    const begun: DesignPath = [{ points: [state.point], closed: false }];
    return (now, aim, isClick) => {
      if (now.page !== state.page) return null;
      const drawn = withNext(begun, next, pulled(next, aim, isClick));
      return {
        operations: drawPath(now, freeHolderAt(now, state.point), view.newId, drawn).operations,
        state: { type: "draw", id: view.newId },
      };
    };
  }
  const { id } = state;
  const data = dataOf(tree, id);
  const subpath = path.length - 1;
  if (end === "last") {
    const index = (path.at(-1)?.points.length ?? 0) - 1;
    return () => ({ operations: [], state: editing(id, { subpath, index }, data) });
  }
  return (now, aim, isClick) => {
    const drawn = pathWith(now, id, data);
    if (drawn === null || isLaidOut(now, id)) return null;
    const space = spaceOf(now, id);
    const to = end === "first" ? path.at(-1)!.points[0]! : next;
    const handle = pulled(to, aim, isClick);
    const inside = handle && intoSpace(space, handle);
    if (end === "first") {
      return edited(id, { subpath, index: 0 }, repath(now, id, withLoop(drawn, inside)));
    }
    const { operations } = repath(now, id, withNext(drawn, intoSpace(space, next), inside));
    return { operations, state };
  };
}

/** Null beside the path. */
function correct(
  tree: DesignTree,
  state: Extract<PenState, { type: "edit" }>,
  from: PenAim,
  view: PenView,
): PenPress | null {
  const { id, data } = state;
  const path = pathWith(tree, id, data);
  if (path === null) return null;
  const target = penTargetAt(
    path,
    intoSpace(spaceOf(tree, id), from.point),
    reachOf(view),
    state.point,
  );
  if (target === null) return null;
  const { subpath, index } = target;
  const isChosen = state.point?.subpath === subpath && state.point.index === index;
  const isFreed = target.type !== "curve" && isChosen && state.isFreed;
  return (now, aim, isClick) => {
    const before = pathWith(now, id, data);
    if (before === null) return null;
    if (isClick && target.type !== "curve") {
      return { operations: [], state: { ...state, point: { subpath, index }, isFreed } };
    }
    const space = spaceOf(now, id);
    /** Where the drag takes a place of the path, from where it was rather than from the pointer. */
    const dragged = (place: DesignPoint, still: DesignPoint) => {
      const to = plus(ontoPage(space, place), minus(aim.point, from.point));
      return intoSpace(space, lineEndAt(ontoPage(space, still), to, aim.shift, stepOf(view, aim)));
    };
    if (target.type === "handle") {
      const point = pointAtPlace(before, target)!;
      const isEqual = kindOf(point) === "equal" && !isFreed;
      const to = dragged(point[target.side] ?? point, point);
      const next = movedHandle(before, target, target.side, to, isEqual);
      return edited(id, { subpath, index }, repath(now, id, next), isFreed);
    }
    const added =
      target.type === "curve" ? withPointOn(before, target) : { path: before, point: target };
    const point = pointAtPlace(added.path, added.point)!;
    const next = isClick
      ? added.path
      : movedPoint(added.path, added.point, minus(dragged(point, point), point));
    const place = { subpath, index: added.point.index };
    return edited(id, place, repath(now, id, next), isFreed);
  };
}

/** What a press would take or draw, on the page, before there is one. */
export function penHover(
  tree: DesignTree,
  state: PenState | null,
  aim: PenAim,
  view: PenView,
): {
  /** The point, handle or place of a curve that is under the pointer. */
  readonly mark: DesignPoint | null;
  readonly isNew: boolean;
  /** The curve to the next point. */
  readonly line: DesignPath;
} {
  if (state === null) return { mark: null, isNew: false, line: [] };
  const { path, chosen } = penPathOnPage(tree, state);
  if (state.type === "edit") {
    const target = penTargetAt(path, aim.point, reachOf(view), chosen);
    const point = target === null ? undefined : pointAtPlace(path, target);
    const mark =
      target?.type === "curve"
        ? target.spot
        : ((target?.type === "handle" ? point?.[target.side] : point) ?? null);
    return { mark, isNew: target?.type === "curve", line: [] };
  }
  const points = path.at(-1)?.points ?? [];
  const last = points.at(-1);
  const end = endAt(path, aim.point, reachOf(view));
  if (last === undefined || end === "last") {
    return { mark: last ?? null, isNew: false, line: [] };
  }
  const first = points[0]!;
  const next =
    end === "first"
      ? { ...first, in: first.out && minus(plus(first, first), first.out) }
      : cornerAt(lineEndAt(last, aim.point, aim.shift, stepOf(view, aim)));
  return {
    mark: end === "first" ? first : null,
    isNew: false,
    line: [{ closed: false, points: [{ ...last, in: null }, next] }],
  };
}

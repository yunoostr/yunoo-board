import type { DesignOperation } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { randomUUID } from "~/lib/utils";

import { deleteAll } from "../designArrange";
import { ontoPage } from "../designGeometry";
import { type DesignTree, isLocked, spaceOf } from "../designTree";
import type { DesignPoint } from "../designView";
import { pathShape } from "./pathShape";
import { placeInHolder, repath, withPlace } from "./penChanges";
import {
  editing,
  type PenAim,
  penPress,
  type PenPress,
  type PenState,
  penStateIn,
  type PenStep,
  type PenView,
} from "./penGestures";
import {
  cornerAt,
  isEnd,
  kindOf,
  middleAfter,
  type PenKind,
  type PenPoint,
  pointAtPlace,
  withClosed,
  withKind,
  withoutPoint,
  withPointOn,
} from "./penPath";

/** The point whose handles are shown, for what says and changes it. */
export interface ChosenPenPoint {
  readonly kind: PenKind;
  /** An end of an open part, which has one handle at most. */
  readonly isEnd: boolean;
  /** In what holds the path. */
  readonly place: DesignPoint;
}

export type DesignPen = ReturnType<typeof usePen>;

/** Draws a path and corrects its points. Each gesture and each button is one change. */
export function usePen({
  tree,
  revision,
  selectedIds,
  tool,
  canEdit,
  onChange,
  onSelect,
  onTool,
}: {
  readonly tree: DesignTree | null;
  readonly revision: number;
  readonly selectedIds: ReadonlyArray<string>;
  readonly tool: string;
  readonly canEdit: boolean;
  /** Refused when someone else changed the path meanwhile. Returns whether it was sent. */
  readonly onChange: (operations: ReadonlyArray<DesignOperation>) => boolean;
  readonly onSelect: (id: string) => void;
  readonly onTool: (tool: "select" | "pen") => void;
}) {
  const gt = useGT();
  const [kept, setKept] = useState<PenState | null>(null);
  const state = tree === null || !canEdit ? null : penStateIn(tree, kept, selectedIds, tool);
  // Left for another element or tool, it does not start again where it was.
  if (state !== kept) setKept(state);

  const take = (step: PenStep | null) => {
    if (step === null) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`The design was not changed`,
          description: gt`It changed meanwhile. Look at it again before you change it.`,
        }),
      );
      return;
    }
    if (step.operations.length > 0 && !onChange(step.operations)) return;
    const next = step.state;
    setKept(next);
    if (next !== null && next.type !== "start") onSelect(next.id);
    onTool(next === null || next.type === "edit" ? "select" : "pen");
  };

  const edit = state?.type === "edit" ? state : null;
  const element = edit === null ? undefined : tree?.nodes.get(edit.id)?.element;
  const path = element === undefined ? null : pathShape(element).path;
  const at = edit?.point ?? null;
  const point = path === null || at === null ? undefined : pointAtPlace(path, at);
  const place =
    tree === null || edit === null || at === null ? null : placeInHolder(tree, edit.id, at);
  const chosen: ChosenPenPoint | null =
    edit === null || path === null || at === null || point === undefined || place === null
      ? null
      : {
          kind: edit.isFreed && kindOf(point) === "equal" ? "free" : kindOf(point),
          isEnd: isEnd(path, at),
          place,
        };
  /** Whether each part is, or only the one of the chosen point. */
  const closed = (path ?? [])
    .filter((_, index) => at === null || at.subpath === index)
    .map((part) => part.closed);
  /** Other points in the path being corrected. */
  const correct = (next: typeof path, chosenAfter: PenPoint | null, isFreed = false) => {
    if (tree === null || edit === null || next === null) return;
    const { operations, data } = repath(tree, edit.id, next);
    take({ operations, state: { ...edit, point: chosenAfter, data, isFreed } });
  };

  const leave = () => {
    setKept(null);
    onTool("select");
  };
  const enter = (id: string) => {
    const node = tree?.nodes.get(id);
    if (tree === null || !canEdit || node?.element.type !== "path" || isLocked(tree, id)) return;
    // Its points cannot be read: nothing here could be corrected.
    if (pathShape(node.element).bounds === null) return;
    take({ operations: [], state: editing(id, null, String(node.element.props.data)) });
  };
  const deleteWhole = (id: string, next: PenState | null) => {
    if (tree !== null) take({ operations: deleteAll(tree, [id], revision), state: next });
  };
  const removePoint = () => {
    if (path === null || at === null || edit === null) return;
    const next = withoutPoint(path, at);
    if (next.length === 0) deleteWhole(edit.id, null);
    else correct(next, null);
  };
  /** Takes back the last point put down. */
  const stepBack = () => {
    if (state?.type === "start") setKept(null);
    if (state?.type !== "draw" || tree === null) return;
    const drawn = pathShape(tree.nodes.get(state.id)!.element).path;
    const points = drawn.at(-1)?.points ?? [];
    const next = withoutPoint(drawn, { subpath: drawn.length - 1, index: points.length - 1 });
    if (next.length > 0) {
      take({ operations: repath(tree, state.id, next).operations, state });
      return;
    }
    const [first] = points;
    if (first === undefined) return;
    const onPage = (place: DesignPoint) => ontoPage(spaceOf(tree, state.id), place);
    const point = { ...cornerAt(onPage(first)), out: first.out && onPage(first.out) };
    deleteWhole(state.id, { type: "start", point, page: tree.page });
  };

  return {
    state,
    isDrawing: tool === "pen",
    chosen,
    /** Null when some parts are open and others closed. */
    isClosed: closed.every((each) => each === closed[0]) ? (closed[0] ?? null) : null,
    press: (from: PenAim, view: PenView): PenPress | null =>
      tree === null || !canEdit
        ? null
        : penPress(tree, state, from, { ...view, newId: randomUUID() }),
    take,
    enter,
    leave,
    /** Shows no point's handles any more. */
    release: () => {
      if (edit !== null && at !== null) setKept({ ...edit, point: null, isFreed: false });
    },
    /** A first point is not in the file: undoing takes it back here. */
    undoStart: () => {
      if (state?.type !== "start") return false;
      setKept(null);
      return true;
    },
    setKind: (kind: PenKind) => {
      if (path !== null && at !== null) correct(withKind(path, at, kind), at, kind === "free");
    },
    setPlace: (to: DesignPoint) => {
      if (tree !== null && edit !== null && at !== null) {
        correct(withPlace(tree, edit.id, at, to), at, edit.isFreed);
      }
    },
    setClosed: (closed: boolean) => {
      if (path === null) return;
      const parts = at === null ? path.map((_, index) => index) : [at.subpath];
      correct(
        parts.reduce(
          (next, part) => (next[part]!.closed === closed ? next : withClosed(next, part, closed)),
          path,
        ),
        at,
      );
    },
    addPoint: () => {
      const spot = path === null || at === null ? null : middleAfter(path, at);
      if (path === null || spot === null) return;
      const added = withPointOn(path, spot);
      correct(added.path, added.point);
    },
    removePoint,
    /** What a key does while the pen is at work. */
    keyAction: (key: string): (() => void) | null => {
      if (state === null && tool !== "pen") return null;
      if (key === "Escape" || key === "Enter") return leave;
      if (key !== "Delete" && key !== "Backspace") return null;
      // With nothing left to take back, it is still not for the element that is selected.
      return state?.type === "edit" ? removePoint : stepBack;
    },
  };
}

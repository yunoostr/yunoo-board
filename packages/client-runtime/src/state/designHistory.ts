/**
 * Undo and redo of a design file. What a change did is read from the elements before and after it,
 * and taken back value by value, only where the value is still the one it left: what a bot or
 * another window did since then stays.
 */
import type { DesignElement, DesignOperation, DesignProps } from "@yunoo/contracts";

import { isDesignShelf } from "@yunoo/shared/designLibrary";

import { type DesignElements, isInDesignElement, withDesignOperations } from "./design.ts";
import { sameData } from "./sameData.ts";

type Json = DesignProps[string];
type Settings = { readonly [key: string]: Json };

/** What one change did. */
export interface DesignStep {
  readonly changed: ReadonlyArray<{
    readonly before: DesignElement;
    readonly after: DesignElement;
  }>;
  /** Whole, with all that came or went along. */
  readonly created: ReadonlyArray<DesignElement>;
  readonly deleted: ReadonlyArray<DesignElement>;
}

export function designStep(before: DesignElements, after: DesignElements): DesignStep {
  const changed: Array<DesignStep["changed"][number]> = [];
  const created: Array<DesignElement> = [];
  for (const [id, element] of after) {
    const was = before.get(id);
    if (was === undefined) created.push(element);
    else if (was !== element) changed.push({ before: was, after: element });
  }
  return { changed, created, deleted: [...before.values()].filter(({ id }) => !after.has(id)) };
}

/** Those that are not inside another one of them. */
const outermost = (elements: ReadonlyArray<DesignElement>) => {
  const ids = new Set<string>(elements.map(({ id }) => id));
  return elements.filter(({ parentId }) => parentId === null || !ids.has(parentId));
};

/** `root` and all it holds, each parent before what it holds. */
export function designSubtree(
  elements: Iterable<DesignElement>,
  root: DesignElement,
): ReadonlyArray<DesignElement> {
  const held = new Map<string, Array<DesignElement>>();
  for (const element of elements) {
    if (element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  const found = [root];
  for (const { id } of found) found.push(...(held.get(id) ?? []));
  return found;
}

const isSettings = (value: Json | undefined): value is Settings =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Where an element is. What a step changed of it goes back together or not at all: half of it would
 * be nowhere the element ever was.
 */
export const DESIGN_PLACE = ["x", "y", "width", "height", "rotation", "grow", "data"];
/** What says where it is in its holder: another holder gives all of it another meaning. */
export const DESIGN_POSITION = ["x", "y", "rotation"];

/** The name of a font and its file, for a text or a part of one: together or not at all as well. */
const FONT = ["fontFamily", "fontFile"];

/** The patch that takes `now` from what `after` says back to what `before` says. */
function settingsBack(
  before: Settings,
  after: Settings,
  now: Settings,
  skipped: ReadonlyArray<string>,
): { readonly patch: Record<string, Json>; readonly isWhole: boolean } {
  const patch: Record<string, Json> = {};
  let isWhole = true;
  const font = FONT.filter((key) => !sameData(before[key], after[key]));
  if (font.length > 0) {
    if (FONT.every((key) => sameData(now[key], after[key]))) {
      for (const key of font) patch[key] = before[key] ?? null;
    } else isWhole = false;
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (skipped.includes(key) || FONT.includes(key)) continue;
    const [was, is, current] = [before[key], after[key], now[key]];
    if (sameData(was, is)) continue;
    if (isSettings(was) && isSettings(is) && isSettings(current)) {
      const inside = settingsBack(was, is, current, []);
      if (Object.keys(inside.patch).length > 0) patch[key] = inside.patch;
      isWhole &&= inside.isWhole;
    } else if (sameData(current, is)) patch[key] = was ?? null;
    else isWhole = false;
  }
  // Another color ends a link that is not named, and this one was followed all along.
  if ("color" in patch && !("colorId" in patch) && now.colorId !== undefined) {
    patch.colorId = now.colorId;
  }
  return { patch, isWhole };
}

/** The sides that a screen measures on a text, for what its `grow` says. */
const measuredSides = (grow: DesignProps[string] | undefined): ReadonlyArray<string> =>
  grow === "width" ? ["width", "height"] : grow === "height" ? ["height"] : [];

function elementBack(
  before: DesignElement,
  after: DesignElement,
  now: DesignElement,
  canHold: (holder: string) => boolean,
) {
  const { id, version } = now;
  const operations: Array<DesignOperation> = [];
  const { patch, isWhole } = settingsBack(before.props, after.props, now.props, DESIGN_PLACE);
  let isAllBack = isWhole;
  const goBack = () =>
    operations.push({
      type: "move",
      id,
      expectedVersion: version,
      parentId: before.parentId,
      order: before.order,
    });

  const isHeldElsewhere = before.parentId !== after.parentId;
  // A bot that writes other words takes the size of the old ones away: nobody put the text elsewhere.
  const gone = now.type === "text" ? measuredSides(now.props.grow) : [];
  const isGone = (key: string) => gone.includes(key) && now.props[key] === undefined;
  const moved = DESIGN_PLACE.filter(
    (key) => !sameData(before.props[key], after.props[key]) && !isGone(key),
  );
  if (isHeldElsewhere || moved.length > 0) {
    const isWhereLeft =
      now.parentId === after.parentId &&
      [...moved, ...(isHeldElsewhere ? DESIGN_POSITION : [])].every((key) =>
        sameData(now.props[key], after.props[key]),
      ) &&
      (!isHeldElsewhere || before.parentId === null || canHold(before.parentId));
    if (isWhereLeft) {
      if (isHeldElsewhere) goBack();
      for (const key of moved) patch[key] = before.props[key] ?? null;
    } else isAllBack = false;
  }
  // A text that grows as it did before is measured again. A side it then no longer measures has no
  // length but the one it had.
  const measured = measuredSides("grow" in patch ? patch.grow : now.props.grow);
  for (const key of DESIGN_PLACE) {
    const length = before.props[key];
    if (isGone(key) && !measured.includes(key) && length !== undefined) patch[key] = length;
  }
  // An order that someone changed since says nothing: siblings get new ones to make room.
  if (
    !isHeldElsewhere &&
    before.order !== after.order &&
    now.parentId === after.parentId &&
    now.order === after.order
  ) {
    goBack();
  }
  if (Object.keys(patch).length > 0) {
    operations.push({ type: "update", id, expectedVersion: version, props: patch });
  }
  return { operations, isWhole: isAllBack };
}

/** Whether nobody changed it: the version says how often, the rest says by whom. */
export const isSameDesignElement = (one: DesignElement, other: DesignElement | undefined) =>
  sameData(one, other);
const isSameContent = (one: DesignElement, other: DesignElement) =>
  one.type === other.type && one.parentId === other.parentId && sameData(one.props, other.props);

export interface DesignTakenBack {
  readonly operations: ReadonlyArray<DesignOperation>;
  /** The deleted elements that `operations` bring back. */
  readonly restored: ReadonlyArray<DesignElement>;
  /** False when some of it stays, because someone changed it since. */
  readonly isWhole: boolean;
}

/** What takes `step` back from the elements as they are now. */
export function takeBackDesignStep(
  now: DesignElements,
  { changed, created, deleted }: DesignStep,
  seenRevision: number,
): DesignTakenBack {
  const operations: Array<DesignOperation> = [];
  const restored: Array<DesignElement> = [];
  let isWhole = true;
  for (const root of outermost(deleted)) {
    const isHolderThere =
      root.parentId === null || isDesignShelf(root.parentId) || now.has(root.parentId);
    if (now.has(root.id) || !isHolderThere) {
      isWhole = false;
      continue;
    }
    operations.push({ type: "restore", id: root.id, expectedVersion: root.version + 1 });
    restored.push(...designSubtree(deleted, root));
  }
  // What was taken out of a group that went goes back into it: the batch brings it back first.
  const back = new Set<string>(restored.map(({ id }) => id));
  for (const { before, after } of changed) {
    const current = now.get(before.id);
    if (current === undefined) {
      // One that only made room for another is not missed.
      isWhole &&= isSameContent(before, after);
      continue;
    }
    // What held it may have been put into it since.
    const canHold = (holder: string) =>
      isDesignShelf(holder) ||
      back.has(holder) ||
      (now.has(holder) && !isInDesignElement(now, holder, current.id));
    const taken = elementBack(before, after, current, canHold);
    operations.push(...taken.operations);
    isWhole &&= taken.isWhole;
  }
  const made = new Map<string, DesignElement>(created.map((element) => [element.id, element]));
  // What was put into a new group has just gone back to where it was, and does not keep it.
  const left = created.length === 0 ? now : withDesignOperations(now, operations, restored);
  for (const { id } of outermost(created)) {
    const current = now.get(id);
    const isMine =
      current !== undefined &&
      designSubtree(left.values(), current).every((element) => {
        const mine = made.get(element.id);
        return mine !== undefined && isSameContent(element, mine);
      });
    if (isMine) {
      operations.push({ type: "delete", id, expectedVersion: current.version, seenRevision });
    } else isWhole = false;
  }
  return { operations, restored, isWhole };
}

/** The page that shows what `step` did, if it is still there. */
export function designStepPage(
  { changed, created, deleted }: DesignStep,
  before: DesignElements,
  after: DesignElements,
): string | null {
  const first = created[0] ?? changed.at(-1)?.after ?? deleted[0];
  let at = first === undefined ? null : (after.get(first.id) ?? before.get(first.id) ?? null);
  const seen = new Set<string>();
  while (at !== null && at.parentId !== null && !seen.has(at.id)) {
    seen.add(at.id);
    at = after.get(at.parentId) ?? before.get(at.parentId) ?? null;
  }
  return at !== null && at.parentId === null && after.has(at.id) ? at.id : null;
}

export type DesignHistoryWay = "undo" | "redo";

export interface DesignHistoryEntry {
  /** Its place in the history: undone and done again, it keeps it. */
  readonly at: number;
  readonly step: DesignStep;
}

export interface DesignHistory {
  readonly last: (way: DesignHistoryWay) => DesignHistoryEntry | null;
  readonly subscribe: (listener: () => void) => () => void;
  /** Something new was done: what was undone before it cannot be done again. */
  readonly add: (step: DesignStep) => DesignHistoryEntry;
  /** It did not happen, or nothing of it is left. */
  readonly drop: (entry: DesignHistoryEntry) => void;
  /** `entry` was taken back, which was itself `step`. The result says that it was not after all. */
  readonly turn: (way: DesignHistoryWay, entry: DesignHistoryEntry, step: DesignStep) => () => void;
}

/** Kept in memory for as long as the app is open, without a limit: a step holds only what changed. */
export function makeDesignHistory(): DesignHistory {
  const stacks: Record<DesignHistoryWay, Array<DesignHistoryEntry>> = { undo: [], redo: [] };
  const dropped = new WeakSet<DesignHistoryEntry>();
  const refused = new WeakSet<DesignHistoryEntry>();
  const listeners = new Set<() => void>();
  let made = 0;
  const tell = () => {
    for (const listener of listeners) listener();
  };
  const remove = (at: number) => {
    for (const way of ["undo", "redo"] as const) {
      for (const entry of stacks[way]) if (entry.at === at) dropped.add(entry);
      stacks[way] = stacks[way].filter((entry) => entry.at !== at);
    }
  };
  /** The next to undo is the newest, the next to do again the oldest. */
  const put = (way: DesignHistoryWay, entry: DesignHistoryEntry) => {
    stacks[way] = [...stacks[way], entry].sort((one, other) =>
      way === "undo" ? one.at - other.at : other.at - one.at,
    );
  };
  return {
    last: (way) => stacks[way].at(-1) ?? null,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add: (step) => {
      const entry = { at: ++made, step };
      for (const undone of stacks.redo) dropped.add(undone);
      stacks.redo = [];
      stacks.undo.push(entry);
      tell();
      return entry;
    },
    drop: (entry) => {
      dropped.add(entry);
      remove(entry.at);
      tell();
    },
    turn: (way, entry, step) => {
      const turned = { at: entry.at, step };
      stacks[way] = stacks[way].filter((each) => each !== entry);
      put(way === "undo" ? "redo" : "undo", turned);
      tell();
      return () => {
        // Undone and done again before the answer came: the first refusal already settled it.
        if (dropped.has(entry)) return;
        dropped.add(turned);
        remove(entry.at);
        // Refused again, it would be each time, and nothing before it could be undone.
        if (refused.has(entry)) dropped.add(entry);
        else {
          refused.add(entry);
          put(way, entry);
        }
        tell();
      };
    },
  };
}

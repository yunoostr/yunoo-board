/**
 * Lines that hang on elements, for a bot: what it may hang an end on, and what such a line says of
 * its own place, for when an end has nothing to hang on any more.
 */
import type { DesignElement, DesignOperation, DesignProps } from "@yunoo/contracts";
import { DESIGN_LIMITS, DesignElementId } from "@yunoo/contracts";
import { isAttachedLine, isRoutedLine, lineTarget } from "@yunoo/shared/designArrows";
import { canHoldDesign, mergeDesignProps } from "@yunoo/shared/designElement";
import { placeDesignElements } from "@yunoo/shared/designOrder";

import { placesOf } from "./designPlaces.ts";
import { designTree, quoted } from "./designTree.ts";

const ENDS = ["from", "to"] as const;
type Elements = ReadonlyMap<string, DesignElement>;
type Get = (id: string) => DesignElement | undefined;

const holdersOf = (get: Get, id: string | null): ReadonlyArray<string> => {
  const holders: Array<string> = [];
  for (let at = id; at !== null && holders.length <= DESIGN_LIMITS.depth;) {
    holders.push(at);
    at = get(at)?.parentId ?? null;
  }
  return holders;
};

/** Where a line goes that hangs on `from` and `to`: in the closest that holds both and may hold it. */
export function holderOfEnds(get: Get, { props: { from, to } }: Pick<DesignElement, "props">) {
  const [first, last] = [from, to].flatMap((id) => {
    const target = typeof id === "string" ? get(id) : undefined;
    if (target === undefined) return [];
    const holders = holdersOf(get, target.parentId);
    return [holders.filter((holder) => canHoldDesign(get(holder)?.type ?? "", "line"))];
  });
  const id = last === undefined ? first?.[0] : first!.find((holder) => last.includes(holder));
  return id === undefined ? undefined : DesignElementId.make(id);
}

/** Why an end of `line` cannot hang on what it names, or undefined. */
export function wrongEnd(get: Get, line: DesignElement): string | undefined {
  for (const end of ENDS) {
    const id = line.props[end];
    if (typeof id !== "string") continue;
    if (get(id) === undefined) return `${end}: there is no element ${quoted(id, 64)}.`;
    if (lineTarget(get, line, end) === null) {
      return `${end}: a line hangs on an element of its own page, not on a page, another line or what holds it.`;
    }
  }
  const { from, to } = line.props;
  return from !== undefined && from === to ? "from and to are the same element." : undefined;
}

/** What `line` says of its place where it is in `elements`, which have it. */
const placeOfLine = (elements: Elements, line: DesignElement): DesignProps => ({
  ...placesOf(designTree([...elements.values()])).lineAt(line),
});

/** `line` with other settings, and what these make it say of its place. An end let go stays there. */
export function rehung(elements: Elements, line: DesignElement, patch: DesignProps): DesignProps {
  if (!["from", "to", "curved"].some((setting) => patch[setting] !== undefined)) return patch;
  const place = isRoutedLine(line) ? placeOfLine(elements, line) : {};
  const props = mergeDesignProps(mergeDesignProps(line.props, place), patch);
  const next = { ...line, props };
  return { ...patch, ...placeOfLine(new Map([...elements, [line.id, next]]), next) };
}

/** Whether both ends hang on something: it goes nowhere else. */
export const isHeld = (get: Get, line: DesignElement) =>
  ENDS.every((end) => lineTarget(get, line, end) !== null);

/** The lines that hang on `id` or on what is in it, but for those in it themselves. */
const linesAround = (elements: Elements, id: string): ReadonlyArray<DesignElement> => {
  const get: Get = (each) => elements.get(each);
  const isIn = (each: string) => holdersOf(get, each).includes(id);
  const isFree = (each: string) =>
    !holdersOf(get, each).some((holder) => get(holder)?.props.locked === true);
  return [...elements.values()].filter(
    (line) =>
      isAttachedLine(line) &&
      ENDS.some((end) => {
        const target = lineTarget(get, line, end);
        return target !== null && isIn(target.id);
      }) &&
      !isIn(line.id) &&
      isFree(line.id),
  );
};
const updateOf = ({ id, version }: DesignElement, props: DesignProps): DesignOperation => ({
  type: "update",
  id,
  expectedVersion: version,
  props,
});

/** What the lines say that stay once `id` is deleted: they are where they were. */
export function leftWhere(elements: Elements, id: string): ReadonlyArray<DesignOperation> {
  const lines = linesAround(elements, id);
  if (lines.length === 0) return [];
  const { lineAt } = placesOf(designTree([...elements.values()]));
  return lines
    .slice(0, DESIGN_LIMITS.operations - 1)
    .map((line) => updateOf(line, { ...lineAt(line) }));
}

/**
 * The lines that go where both of their ends are now that `id` is in another parent, or a frame would
 * cut them. On another page, it leaves them where they were. `after` is the file with that change.
 */
export function followedInto(
  before: Elements,
  after: Elements,
  id: string,
): ReadonlyArray<DesignOperation> {
  const get: Get = (each) => after.get(each);
  const pageIn = (elements: Elements) => holdersOf((each) => elements.get(each), id).at(-1);
  if (pageIn(before) !== pageIn(after)) {
    return leftWhere(before, id).slice(0, DESIGN_LIMITS.operations / 2);
  }
  const lines = linesAround(after, id).flatMap((line) => {
    const holder = isHeld(get, line) ? holderOfEnds(get, line) : undefined;
    const isLocked =
      holder === undefined ||
      holdersOf(get, holder).some((each) => get(each)?.props.locked === true);
    return isLocked || holder === line.parentId ? [] : [{ ...line, parentId: holder }];
  });
  if (lines.length === 0) return [];
  const tree = designTree([...after.values()]);
  const { lineAt } = placesOf(tree);
  const last = new Map<string, string>();
  return lines.slice(0, DESIGN_LIMITS.operations / 4).flatMap((line) => {
    const top = tree.childrenOf(line.parentId).at(-1);
    const before = last.get(line.parentId) ?? top?.order;
    const [order] = placeDesignElements(
      before === undefined ? [] : [{ id: "top", order: before }],
      1,
    ).orders;
    last.set(line.parentId, order!);
    return [
      {
        type: "move" as const,
        id: line.id,
        expectedVersion: line.version,
        parentId: line.parentId,
        order: order!,
      },
      updateOf(line, { ...lineAt(line) }),
    ];
  });
}

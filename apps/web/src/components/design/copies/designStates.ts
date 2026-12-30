/** The states of a component, as a hand adds them, takes them away and chooses one for a copy. */
import {
  designChildren,
  type DesignElements,
  withDesignOperations,
} from "@yunoo/client-runtime/state/design";
import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import { withLineEnds } from "@yunoo/shared/designArrows";
import {
  DESIGN_COPY,
  elementsInComponent,
  holdsDesignStates,
  isDesignComponent,
  showComponent,
  statesAround,
} from "@yunoo/shared/designCopies";
import { placeDesignElements } from "@yunoo/shared/designOrder";

import { randomUUID } from "~/lib/utils";

import { holdTogether } from "../designArrange";
import { makeRoom, updateOf } from "../designChanges";
import { layerName } from "../designText";
import type { DesignTree } from "../designTree";
import { COMPONENT_COLOR, type NewComponent } from "./designCopies";

type Operations = ReadonlyArray<DesignOperation>;

/** The room around the states of a component, where their names are written. */
const ROOM = 32;
const HOLDER = {
  role: "variants",
  layout: {
    mode: "row",
    gap: ROOM,
    padding: { top: ROOM, right: ROOM, bottom: ROOM, left: ROOM },
  },
  sizing: { horizontal: "hug", vertical: "hug" },
  fills: { base: { order: "a0", kind: "solid", color: `${COMPONENT_COLOR}14` } },
} satisfies DesignProps;

/** The states beside a component, or in the frame that holds them, in order. None for one that has a single look. */
export function statesOf(
  elements: DesignElements,
  element: DesignElement,
): ReadonlyArray<DesignElement> {
  const holder = holdsDesignStates(element) ? element : statesAround(elements, element);
  return holder === undefined ? [] : designChildren(elements, holder.id).filter(isDesignComponent);
}

/** Adds a state that looks as `from` does, after it. The first one puts a frame around them. */
export function addState(
  saved: DesignElements,
  tree: DesignTree,
  from: DesignElement,
  names: { readonly first: string; readonly next: (count: number) => string },
  seenRevision: number,
): NewComponent | null {
  const isFirst = statesAround(saved, from) === undefined;
  const around = isFirst ? wrapped(saved, tree, from, names.first, seenRevision) : [];
  if (isFirst && around.length === 0) return null;
  const elements = withDesignOperations(saved, around);
  const source = elements.get(from.id);
  if (source === undefined || source.parentId === null) return null;
  const siblings = designChildren(elements, source.parentId);
  const index = siblings.findIndex(({ id }) => id === source.id) + 1;
  const { orders, moved } = placeDesignElements(siblings, index);
  const parts = elementsInComponent(elements, source.id);
  const ids = new Map<string, DesignElementId>(
    [source, ...parts.map(({ element }) => element)].map(({ id }) => [
      id,
      DesignElementId.make(randomUUID()),
    ]),
  );
  const id = ids.get(source.id)!;
  const name = names.next(statesOf(elements, source).length + 1);
  return {
    id,
    operations: [
      ...around,
      ...makeRoom(siblings, moved),
      {
        type: "create",
        id,
        parentId: source.parentId,
        order: orders[0]!,
        elementType: source.type,
        props: { ...source.props, name },
      },
      // Copies call each part as they do in the other state: what they say of it stays.
      ...parts.map(({ element, name }): DesignOperation => {
        const { id: part, parentId, order, type } = element;
        const { role: _role, ...rest } = withLineEnds(element, (id) => ids.get(id) ?? null);
        return {
          type: "create",
          id: ids.get(part)!,
          parentId: ids.get(parentId!)!,
          order,
          elementType: type,
          props: { ...rest, part: name },
        };
      }),
    ],
  };
}

/** Puts a component in a frame that takes its name, where it stays in the same place. */
function wrapped(
  saved: DesignElements,
  tree: DesignTree,
  component: DesignElement,
  name: string,
  seenRevision: number,
): Operations {
  const id = randomUUID();
  const title = layerName(component);
  const frame = { id, type: "frame" as const, props: title === null ? {} : { name: title } };
  const operations = holdTogether(tree, [component.id], frame, seenRevision);
  if (operations.length === 0) return [];
  const { version } = saved.get(component.id)!;
  return [
    ...operations.map((operation): DesignOperation => {
      if (operation.type !== "create" || operation.id !== id) return operation;
      const { x, y, width, height } = operation.props;
      const place = {
        x: Number(x) - ROOM,
        y: Number(y) - ROOM,
        width: Number(width) + 2 * ROOM,
        height: Number(height) + 2 * ROOM,
      };
      return { ...operation, props: { ...operation.props, ...place, ...HOLDER } };
    }),
    { type: "update", id: component.id, expectedVersion: version, props: { name } },
  ];
}

/** States that go while copies show them, and those that can take their place. */
export interface LostStates {
  readonly holder: DesignElement;
  readonly lost: ReadonlyArray<DesignElement>;
  readonly others: ReadonlyArray<DesignElement>;
  /** How many copies show one of them. */
  readonly count: number;
}

const copiesOf = (elements: DesignElements, components: ReadonlyArray<DesignElement>) => {
  const ids = new Set<string>(components.map(({ id }) => id));
  return [...elements.values()].filter(
    ({ type, props }) =>
      type === DESIGN_COPY && typeof props.component === "string" && ids.has(props.component),
  );
};

/** Which states that copies go on showing `operations` delete, while others stay beside them. */
export function lostStates(
  saved: DesignElements,
  operations: Operations,
): ReadonlyArray<LostStates> {
  const after = withDesignOperations(saved, operations);
  const lost = new Map<string, Array<DesignElement>>();
  for (const operation of operations) {
    const state = operation.type === "delete" ? saved.get(operation.id) : undefined;
    const holder = state && isDesignComponent(state) && statesAround(after, state);
    if (!holder) continue;
    const beside = lost.get(holder.id);
    if (beside === undefined) lost.set(holder.id, [state]);
    else beside.push(state);
  }
  return [...lost].flatMap(([id, states]) => {
    const holder = after.get(id)!;
    const others = statesOf(after, holder);
    const count = copiesOf(after, states).length;
    return others.length === 0 || count === 0 ? [] : [{ holder, lost: states, others, count }];
  });
}

/** Makes the copies of states that go show another one first, with what they say themselves. */
export const replaceStates = (
  saved: DesignElements,
  operations: Operations,
  lost: ReadonlyArray<DesignElement>,
  by: string,
): Operations => [
  ...copiesOf(withDesignOperations(saved, operations), lost).map(({ id }) => {
    const copy = saved.get(id)!;
    return updateOf(copy, showComponent(saved, copy, by));
  }),
  ...operations,
];

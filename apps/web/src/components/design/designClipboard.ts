/** Copying an element with all it holds, and putting it down again, here or in another design. */
import { type DesignElements } from "@yunoo/client-runtime/state/design";
import { designSubtree } from "@yunoo/client-runtime/state/design-history";
import {
  DESIGN_FORMAT,
  DesignElement,
  DesignElementId,
  type DesignOperation,
} from "@yunoo/contracts";
import { holdsDesignElements } from "@yunoo/shared/designElement";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { randomUUID } from "~/lib/utils";

import { createIn } from "./designChanges";
import { placeIn, uprightAround } from "./designGeometry";
import { type DesignTree, isLocked, spaceOf } from "./designTree";
import { textOf } from "./designText";
import { type DesignPoint, type DesignRect, rectOf } from "./designView";

/** Read by Design only. The text on the clipboard beside it is for everything else. */
export const DESIGN_CLIPBOARD = "application/x-yunoo-design+json";

const CopiedDesign = Schema.Struct({
  format: Schema.Literal(DESIGN_FORMAT),
  /** Tells one copy from another, to count how often each was put down. */
  id: Schema.String,
  isCut: Schema.Boolean,
  /** The copied element, then all it holds, each after what holds it. */
  elements: Schema.NonEmptyArray(DesignElement),
});
export type CopiedDesign = typeof CopiedDesign.Type;
const Written = Schema.fromJsonString(CopiedDesign);
export const writeCopied = Schema.encodeSync(Written);
const decodeCopied = Schema.decodeOption(Written);

let last: { readonly copied: CopiedDesign; pastes: number } | null = null;
const listeners = new Set<() => void>();

/** Keeps a copy for the menu's Paste, which a browser does not let read the clipboard. */
export function copyDesign(
  elements: DesignElements,
  element: DesignElement,
  isCut: boolean,
): CopiedDesign {
  const [root = element, ...held] = designSubtree(elements.values(), element);
  const copied: CopiedDesign = {
    format: DESIGN_FORMAT,
    id: randomUUID(),
    isCut,
    elements: [root, ...held],
  };
  remember(copied);
  return copied;
}
const remember = (copied: CopiedDesign) => {
  last = { copied, pastes: 0 };
  for (const listener of listeners) listener();
};
export const lastCopied = () => last?.copied ?? null;
export const subscribeCopied = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** What the clipboard holds of a design, or null. */
export function readCopied(written: string): CopiedDesign | null {
  const copied = Option.getOrNull(decodeCopied(written));
  if (copied !== null && copied.id !== last?.copied.id) remember(copied);
  return copied;
}

/** What a copy says where only text can go. */
export const textOfCopied = ({ elements }: CopiedDesign) =>
  elements.flatMap(({ type, props }) => (type === "text" ? [textOf(props)] : [])).join("\n");

/** How far from the one before it each copy is put down, so none hides another. */
const STEP = 16;

/**
 * Puts a copy down next to the element it was made from, or in the middle of what is seen when that
 * place is not on this page.
 */
export function pasteDesign(
  tree: DesignTree,
  { id, isCut, elements }: CopiedDesign,
  middle: DesignPoint,
): {
  readonly operations: ReadonlyArray<DesignOperation>;
  readonly id: string;
  readonly rect: DesignRect;
} {
  const [root, ...held] = elements;
  const source = root.parentId === null ? undefined : tree.nodes.get(root.parentId);
  const isAtHome =
    root.parentId === tree.page ||
    (source !== undefined &&
      holdsDesignElements(source.element.type) &&
      !isLocked(tree, source.element.id));
  const holder = isAtHome && root.parentId !== null ? root.parentId : tree.page;
  const rect = rectOf(root);
  const pastes = last?.copied.id === id ? last.pastes++ : 0;
  const away = STEP * (pastes + (isCut && isAtHome ? 0 : 1));
  const from = isAtHome
    ? rect
    : {
        x: Math.round(middle.x - rect.width / 2) - STEP,
        y: Math.round(middle.y - rect.height / 2) - STEP,
      };
  const at = { x: from.x + away, y: from.y + away };
  const ids = new Map<string, string>(elements.map((element) => [element.id, randomUUID()]));
  const newId = ids.get(root.id)!;
  const { rotation } = root.props;
  return {
    id: newId,
    rect: uprightAround(
      placeIn(spaceOf(tree, holder), {
        ...rect,
        ...at,
        rotation: typeof rotation === "number" ? rotation : 0,
      }),
    ),
    operations: [
      ...createIn(tree, holder, newId, root.type, { ...root.props, ...at }),
      ...held.map(({ id: from, parentId, order, type, props }): DesignOperation => ({
        type: "create",
        id: DesignElementId.make(ids.get(from)!),
        // One that is not in the copy goes to the server as it is, which refuses it.
        parentId: DesignElementId.make(ids.get(parentId ?? "") ?? from),
        order,
        elementType: type,
        props,
      })),
    ],
  };
}

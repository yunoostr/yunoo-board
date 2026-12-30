/** What a batch does to a file's tree, worked out before anything is written. */
import {
  DESIGN_LIMITS,
  DesignElementId,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import {
  componentsThatStay,
  DESIGN_COPY,
  type DesignShown,
  shownSizes,
} from "@yunoo/shared/designCopies";
import {
  designHoldProblem,
  isDesignElementType,
  patchDesignProps,
} from "@yunoo/shared/designElement";
import {
  DESIGN_KEPT,
  DESIGN_LIBRARY,
  isDesignShelf,
  isSavedDesign,
} from "@yunoo/shared/designLibrary";
import { compareDesignSiblings, isDesignOrderKey } from "@yunoo/shared/designOrder";
import * as Result from "effect/Result";

/** An element without its settings, which only the operations that change them read. */
export interface DesignNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly order: string;
  readonly type: string;
  readonly version: number;
  /** The file's revision when it last changed. */
  readonly revision: number;
  readonly bytes: number;
  readonly deletedAt: string | null;
  /** The element whose deletion took this one along: itself, or one that held it. */
  readonly deletedWith: string | null;
}

/** What an element says of components: it is one, it holds the states of one, or it shows one. */
export type DesignLink = Pick<DesignShown, "component" | "isComponent" | "holdsStates">;

/** What an element was before the batch. */
export type DesignBefore = Pick<DesignNode, "parentId" | "order"> & {
  readonly deleted: boolean;
  /** Only when the batch changed them. */
  readonly props?: DesignProps;
};

export type DesignRefusal =
  | { readonly reason: "invalid"; readonly message: string }
  | { readonly reason: "conflict"; readonly ids: ReadonlyArray<string> };

export interface DesignPlan {
  /** Every element the batch touches, as it becomes. */
  readonly nodes: ReadonlyArray<DesignNode>;
  /** What stays in a component that the batch deletes and a copy still shows. */
  readonly hidden: ReadonlySet<string>;
  /** The new settings of those whose settings change. */
  readonly props: ReadonlyMap<string, DesignProps>;
  /** Null for an element the batch creates. */
  readonly before: ReadonlyMap<string, DesignBefore | null>;
}

const encoder = new TextEncoder();
export const designPropsBytes = (props: DesignProps) =>
  encoder.encode(JSON.stringify(props)).length;

class Refused {
  readonly refusal: DesignRefusal;
  constructor(refusal: DesignRefusal) {
    this.refusal = refusal;
  }
}
const invalid = (message: string): never => {
  throw new Refused({ reason: "invalid", message });
};

/** What the settings of an element say of components. */
const designLinkIn = (type: string, props: DesignProps): DesignLink | undefined => {
  if (type === "frame" && props.role === "component") return { isComponent: true };
  if (type === "frame" && props.role === "variants") {
    return { isComponent: false, holdsStates: true };
  }
  if (type !== DESIGN_COPY) return undefined;
  const { component } = props;
  return { isComponent: false, ...(typeof component === "string" && { component }) };
};

/** The elements whose settings `operations` change, to read before planning. */
export const designPropsToRead = (operations: ReadonlyArray<DesignOperation>) => [
  ...new Set(operations.flatMap((operation) => (operation.type === "update" ? operation.id : []))),
];

export const planDesignBatch = (input: {
  /** Every element of the file, deleted ones included. */
  readonly nodes: ReadonlyMap<string, DesignNode>;
  readonly props: ReadonlyMap<string, DesignProps>;
  readonly operations: ReadonlyArray<DesignOperation>;
  readonly revision: number;
  readonly now: string;
  /** The settings come from a version of the file. */
  readonly isKept?: boolean;
  /** Of each component and copy of the file, deleted ones included. */
  readonly links?: ReadonlyMap<string, DesignLink>;
}): Result.Result<DesignPlan, DesignRefusal> => {
  const { operations, revision, now } = input;
  const original = input.nodes;
  const nodes = new Map(original);
  const props = new Map<string, DesignProps>();
  const touched = new Set<string>();
  const hidden = new Set<string>();
  const children = new Map<string, Set<string>>();
  const link = (node: DesignNode) => {
    if (node.parentId === null) return;
    const siblings = children.get(node.parentId);
    if (siblings === undefined) children.set(node.parentId, new Set([node.id]));
    else siblings.add(node.id);
  };
  for (const node of nodes.values()) link(node);
  const links = new Map(input.links);
  /** Every element that is not deleted, as it is at this point of the batch. */
  const shown = (from: ReadonlyMap<string, DesignNode>, of: ReadonlyMap<string, DesignLink>) =>
    [...from.values()].flatMap(({ id, parentId, deletedAt }): ReadonlyArray<DesignShown> =>
      deletedAt === null ? [{ id, parentId, isComponent: false, ...of.get(id) }] : [],
    );

  const live = (id: string) => {
    const node = nodes.get(id);
    return node !== undefined && node.deletedAt === null ? node : undefined;
  };
  /** The element and all it holds that is not deleted, each parent before what it holds. */
  const subtree = (id: string) => {
    const found = [id];
    for (const parent of found) {
      for (const child of children.get(parent) ?? []) if (live(child)) found.push(child);
    }
    return found;
  };
  /** Its version goes up once, however many operations touch it. */
  const put = (id: string, change: Partial<DesignNode>) => {
    const node = nodes.get(id)!;
    const version = (original.get(id)?.version ?? 0) + 1;
    nodes.set(id, { ...node, ...change, version, revision });
    touched.add(id);
  };

  /** Whether `type` may go into `parentId`, at `depth` levels of its own. */
  const checkPlace = (id: string, type: string, parentId: string | null, depth: number) => {
    if (type === "page") {
      if (parentId !== null) invalid("A page is not inside another element.");
      return;
    }
    // Done again, or taken back from a version, its deletion leaves a component to its copies.
    const kept = links.get(id);
    if (parentId === DESIGN_KEPT && (kept?.isComponent || kept?.holdsStates)) return;
    if (isSavedDesign(type) !== isDesignShelf(parentId)) {
      invalid(
        isSavedDesign(type)
          ? `A ${type} is saved for the whole file: it goes in "${DESIGN_LIBRARY}".`
          : `A ${type} cannot go in "${parentId}".`,
      );
    }
    if (isDesignShelf(parentId)) return;
    if (parentId === null) return invalid(`A ${type} goes on a page or into a frame or a group.`);
    const parent = live(parentId);
    if (parent === undefined) return invalid(`There is no element "${parentId}" in this file.`);
    const problem = designHoldProblem(parent.type, type);
    if (problem !== null) invalid(problem);
    if (parent.type === "combination") {
      const others = [...(children.get(parentId) ?? [])].filter(
        (other) => other !== id && live(other),
      );
      if (others.length >= DESIGN_LIMITS.combinedShapes) {
        invalid(`A combination holds ${DESIGN_LIMITS.combinedShapes} shapes at most.`);
      }
    }
    let level = depth;
    for (let at: DesignNode | undefined = parent; at !== undefined; level++) {
      if (at.id === id) invalid(`"${id}" cannot go inside itself.`);
      at = at.parentId === null ? undefined : nodes.get(at.parentId);
    }
    if (level > DESIGN_LIMITS.depth) {
      invalid(`Elements go ${DESIGN_LIMITS.depth} levels deep at most.`);
    }
  };
  const height = (id: string): number => {
    let levels = 0;
    for (let row = [id]; row.length > 0; levels++) {
      row = row.flatMap((parent) =>
        [...(children.get(parent) ?? [])].filter((child) => live(child)),
      );
    }
    return levels;
  };
  const checkOrder = (order: string) => {
    if (!isDesignOrderKey(order)) invalid(`"${order}" is not an order key.`);
  };
  const setProps = (id: string, type: string, current: DesignProps, patch: DesignProps) => {
    const next = patchDesignProps(type, current, patch, input.isKept);
    if (Result.isFailure(next)) return invalid(`"${id}": ${next.failure}`);
    const bytes = designPropsBytes(next.success);
    if (bytes > DESIGN_LIMITS.elementBytes) {
      invalid(
        `"${id}" is too large: an element holds ${DESIGN_LIMITS.elementBytes} bytes at most.`,
      );
    }
    props.set(id, next.success);
    const link = designLinkIn(type, next.success);
    if (link !== undefined) links.set(id, link);
    else links.delete(id);
    put(id, { bytes });
  };

  // What changed since the caller looked comes first, and all of it: one new look then settles it.
  const conflicts = new Set<string>();
  const created = new Set<string>();
  const restored = new Set<string>();
  /** Whether it is deleted by the time the operation comes: the batch may bring it back first. */
  const isDeletedYet = ({ deletedAt, deletedWith }: DesignNode) =>
    deletedAt !== null && !(deletedWith !== null && restored.has(deletedWith));
  for (const operation of operations) {
    if (operation.type === "create") created.add(operation.id);
    else if (!created.has(operation.id)) {
      const node = original.get(operation.id);
      if (node === undefined) {
        return Result.fail({
          reason: "invalid",
          message: `There is no element "${operation.id}" in this file.`,
        });
      }
      const isDeleted = isDeletedYet(node);
      if (
        node.version !== operation.expectedVersion ||
        isDeleted !== (operation.type === "restore")
      ) {
        conflicts.add(operation.id);
      }
      if (operation.type === "restore") restored.add(operation.id);
      if (operation.type === "delete" && !isDeleted) {
        for (const id of subtree(operation.id)) {
          if (original.get(id)!.revision > operation.seenRevision) conflicts.add(id);
        }
      }
    }
    if (operation.type === "create" || operation.type === "move") {
      const parent = operation.parentId === null ? undefined : original.get(operation.parentId);
      if (parent !== undefined && isDeletedYet(parent)) conflicts.add(parent.id);
    }
  }
  if (conflicts.size > 0) return Result.fail({ reason: "conflict", ids: [...conflicts] });

  const apply = (operation: DesignOperation) => {
    const { id } = operation;
    if (operation.type === "create") {
      const { elementType: type, parentId, order } = operation;
      if (isDesignShelf(id)) invalid(`"${id}" cannot be the id of an element.`);
      if (nodes.has(id)) invalid(`"${id}" is already the id of an element.`);
      if (!isDesignElementType(type)) invalid(`"${type}" is not a type of element.`);
      checkOrder(order);
      checkPlace(id, type, parentId, 1);
      const node: DesignNode = {
        id,
        parentId,
        order,
        type,
        version: 1,
        revision,
        bytes: 0,
        deletedAt: null,
        deletedWith: null,
      };
      nodes.set(id, node);
      link(node);
      setProps(id, type, {}, operation.props);
      return;
    }
    if (operation.type === "restore") {
      const node = nodes.get(id)!;
      if (node.deletedWith !== id) {
        invalid(`"${id}" was deleted with "${node.deletedWith}": bring that one back.`);
      }
      if (node.parentId !== null && live(node.parentId) === undefined) {
        invalid(`"${id}" was in "${node.parentId}", which is deleted: bring that one back first.`);
      }
      for (const [other, candidate] of nodes) {
        if (candidate.deletedWith === id) put(other, { deletedAt: null, deletedWith: null });
      }
      return;
    }
    const node = live(id);
    if (node === undefined) return invalid(`"${id}" is deleted by this same batch.`);
    switch (operation.type) {
      case "update":
        return setProps(id, node.type, props.get(id) ?? input.props.get(id) ?? {}, operation.props);
      case "move": {
        checkOrder(operation.order);
        checkPlace(id, node.type, operation.parentId, height(id));
        if (node.parentId !== null) children.get(node.parentId)?.delete(id);
        put(id, { parentId: operation.parentId, order: operation.order });
        link(nodes.get(id)!);
        return;
      }
      case "delete":
        // What follows a saved color or style still does: nothing changes its look.
        if (node.parentId === DESIGN_LIBRARY) return put(id, { parentId: DESIGN_KEPT });
        const removed = subtree(id);
        // Nor does a copy whose component goes.
        const { tops, staying } =
          links.size === 0
            ? { tops: [], staying: new Set<string>() }
            : componentsThatStay(shown(nodes, links), new Set(removed));
        for (const top of tops) {
          children.get(nodes.get(top)!.parentId!)?.delete(top);
          put(top, { parentId: DESIGN_KEPT });
          link(nodes.get(top)!);
        }
        for (const each of removed) {
          if (staying.has(each)) hidden.add(each);
          else put(each, { deletedAt: now, deletedWith: id });
        }
    }
  };

  const checkCopies = () => {
    const after = shown(nodes, links);
    for (const { id, component } of after) {
      if (nodes.get(id)!.type !== DESIGN_COPY) continue;
      if (component === undefined) {
        if (touched.has(id)) invalid(`"${id}" does not say which component it shows.`);
        continue;
      }
      if (!touched.has(id) && !touched.has(component)) continue;
      if (live(component) === undefined) {
        invalid(`"${id}" shows "${component}", which is not in this file.`);
      }
      if (!links.get(component)?.isComponent) {
        invalid(`"${id}" shows "${component}", which has to be a component.`);
      }
    }
    const sizes = shownSizes(after);
    if (sizes === null) return invalid("A component cannot show itself, not even through others.");
    const total = (all: ReadonlyArray<DesignShown>, of: ReadonlyMap<string, number>) =>
      all.reduce((sum, { component }) => sum + 1 + (of.get(component ?? "") ?? 0), 0);
    const now = total(after, sizes);
    if (now <= DESIGN_LIMITS.elements) return;
    const before = shown(original, input.links ?? new Map());
    // A file already past the limit can still be made smaller.
    if (now > total(before, shownSizes(before) ?? new Map())) {
      invalid(
        `A file shows ${DESIGN_LIMITS.elements} elements at most, those in the copies of its components included.`,
      );
    }
  };

  try {
    for (const operation of operations) apply(operation);
    if (links.size > 0) checkCopies();
    let elements = 0;
    let pages = 0;
    let bytes = 0;
    let bytesBefore = 0;
    let elementsBefore = 0;
    for (const node of nodes.values()) {
      if (node.deletedAt !== null) continue;
      elements++;
      bytes += node.bytes;
      if (node.type === "page") pages++;
    }
    for (const node of original.values()) {
      if (node.deletedAt !== null) continue;
      elementsBefore++;
      bytesBefore += node.bytes;
    }
    if (pages === 0) invalid("A file keeps at least one page.");
    // A file already past a limit can still be made smaller.
    if (elements > DESIGN_LIMITS.elements && elements > elementsBefore) {
      invalid(`A file holds ${DESIGN_LIMITS.elements} elements at most.`);
    }
    if (bytes > DESIGN_LIMITS.fileBytes && bytes > bytesBefore) {
      invalid(`A file holds ${DESIGN_LIMITS.fileBytes} bytes at most.`);
    }
  } catch (error) {
    if (error instanceof Refused) return Result.fail(error.refusal);
    throw error;
  }

  return Result.succeed({
    nodes: [...touched].map((id) => nodes.get(id)!),
    hidden,
    props,
    before: new Map(
      [...touched].map((id) => {
        const node = original.get(id);
        if (node === undefined) return [id, null];
        const { parentId, order, deletedAt } = node;
        const known = props.has(id) ? input.props.get(id) : undefined;
        return [
          id,
          { parentId, order, deleted: deletedAt !== null, ...(known && { props: known }) },
        ];
      }),
    ),
  });
};

/** The first of `ids` that is locked, or inside what is: the id of the element that holds the lock. */
export const designLockOver = (
  ids: Iterable<string>,
  get: (id: string) => { readonly parentId: string | null } | undefined,
  isLocked: (id: string) => boolean,
) => {
  for (const id of ids) {
    for (let at: string | null = id; at !== null; at = get(at)?.parentId ?? null) {
      if (isLocked(at)) return at;
    }
  }
  return undefined;
};

/**
 * Whether a planned move only gives an element another order key: siblings that share one are told
 * apart to make room for a new one. Its place stays the same among those the batch leaves alone,
 * and among those that are locked.
 */
export const keepsDesignRank = (
  id: string,
  before: ReadonlyMap<string, DesignNode>,
  /** Those the batch touches, as they become. */
  after: ReadonlyMap<string, DesignNode>,
  isLocked: (id: string) => boolean,
) => {
  const was = before.get(id);
  const is = after.get(id);
  if (was === undefined || is === undefined) return false;
  if (is.deletedAt !== null || is.parentId !== was.parentId) return false;
  for (const sibling of before.values()) {
    if (sibling.parentId !== was.parentId || sibling.deletedAt !== null) continue;
    const now = after.get(sibling.id);
    if (now !== undefined && !isLocked(sibling.id)) continue;
    if (compareDesignSiblings(was, sibling) !== compareDesignSiblings(is, now ?? sibling)) {
      return false;
    }
  }
  return true;
};

/** What a bot is told. Only the user locks, so a lock is always theirs. */
export const lockedForBots = (id: string) =>
  `The user locked "${id}". You cannot change, move, delete or unlock it, nor what it holds, nor delete what holds it. Ask the user to unlock it first.`;

/** The page a file shows before anything is drawn in it, saved with the first change. */
export const firstDesignPage = (fileId: string, timesEmptied: number) =>
  DesignElementId.make(`page-${fileId}-${timesEmptied}`);

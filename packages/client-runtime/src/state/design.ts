import {
  type DesignBotAtWork,
  type DesignElement,
  type DesignEvent,
  type DesignOperation,
  type DesignProps,
  WS_METHODS,
} from "@yunoo/contracts";
import { patchDesignProps } from "@yunoo/shared/designElement";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export type DesignElements = ReadonlyMap<string, DesignElement>;

export interface DesignFile {
  readonly format: number;
  readonly revision: number;
  /** An element keeps its object until it changes, so only what changed is drawn again. */
  readonly elements: DesignElements;
  /**
   * The last batches that are in it. The news of a batch can come before the answer to it, and
   * whoever still shows it on top would then count it twice.
   */
  readonly batches: ReadonlyArray<string>;
}
/** More than can be on their way at once. */
const KNOWN_BATCHES = 100;

interface Following {
  readonly file: DesignFile | null;
  /** The parts of a whole file that is still coming in. */
  readonly arriving: ReadonlyArray<DesignElement>;
}

const NOTHING: Following = { file: null, arriving: [] };

export function followDesign(state: Following, event: DesignEvent): Following {
  if (event.type === "snapshot") {
    const arriving = event.first ? event.elements : [...state.arriving, ...event.elements];
    if (!event.last) return { ...state, arriving };
    const known = state.file?.elements;
    return {
      file: {
        format: event.format,
        revision: event.revision,
        elements: new Map(
          arriving.map((element) => {
            const before = known?.get(element.id);
            return [element.id, before?.version === element.version ? before : element];
          }),
        ),
        batches: state.file?.batches ?? [],
      },
      arriving: [],
    };
  }
  if (state.file === null) return state;
  const elements = new Map(state.file.elements);
  for (const id of event.deleted) elements.delete(id);
  for (const element of event.elements) elements.set(element.id, element);
  const batches = [...state.file.batches, event.batchId].slice(-KNOWN_BATCHES);
  return { ...state, file: { ...state.file, revision: event.revision, elements, batches } };
}

/** What `parentId` holds, from back to front. `null` gives the pages, in their order. */
export const designChildren = (
  elements: DesignElements,
  parentId: string | null,
): ReadonlyArray<DesignElement> =>
  [...elements.values()]
    .filter((element) => element.parentId === parentId)
    .sort(compareDesignSiblings);

/**
 * The elements as a batch leaves them, versions included: what the screen shows until the server
 * answers. An operation that no longer fits what is there is passed over; the server decides.
 * `restored` are the deleted elements that the batch brings back, as they were.
 */
export function withDesignOperations(
  elements: DesignElements,
  operations: ReadonlyArray<DesignOperation>,
  restored: ReadonlyArray<DesignElement> = [],
): DesignElements {
  const next = new Map(elements);
  const put = (element: DesignElement, change: Partial<DesignElement>) =>
    next.set(element.id, {
      ...element,
      ...change,
      version: (elements.get(element.id)?.version ?? 0) + 1,
    });
  // Deleting it was one version, and bringing it back is another.
  for (const element of restored) {
    if (!next.has(element.id)) next.set(element.id, { ...element, version: element.version + 2 });
  }
  const patched = (type: string, props: DesignProps, patch: DesignProps) =>
    Result.getOrElse(patchDesignProps(type, props, patch), () => props);
  for (const operation of operations) {
    if (operation.type === "create") {
      const { id, parentId, order, elementType: type, props } = operation;
      if (next.has(id)) continue;
      next.set(id, { id, parentId, order, type, version: 1, props: patched(type, {}, props) });
      continue;
    }
    const element = next.get(operation.id);
    if (element === undefined) continue;
    if (operation.type === "update") {
      put(element, { props: patched(element.type, element.props, operation.props) });
    } else if (operation.type === "move") {
      put(element, { parentId: operation.parentId, order: operation.order });
    } else if (operation.type === "delete") {
      const removed = new Set<string>([element.id]);
      for (const id of removed) {
        next.delete(id);
        for (const child of next.values()) if (child.parentId === id) removed.add(child.id);
      }
    }
  }
  return next;
}

export function createDesignEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** The design file of a project or a thread, kept current by `design.subscribe`. */
    file: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:design:file",
      tag: WS_METHODS.designSubscribe,
      retryFailureOnNewSession: true,
      transform: (events) =>
        events.pipe(
          Stream.scan(() => NOTHING, followDesign),
          Stream.map((state) => state.file),
          Stream.filter((file) => file !== null),
          // The parts of a new snapshot leave the shown file as it is.
          Stream.changesWith((before, after) => before === after),
        ),
    }),
    /** The bots at work in the server's designs. None once the connection is lost. */
    bots: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:design:bots",
      tag: WS_METHODS.designBots,
      retryFailureOnNewSession: true,
      transform: (events) =>
        Stream.unwrap(
          Effect.map(EnvironmentSupervisor, ({ session }) =>
            Stream.merge(
              Stream.map(events, ({ bots }) => bots),
              SubscriptionRef.changes(session).pipe(
                Stream.filter(Option.isNone),
                Stream.map((): ReadonlyArray<DesignBotAtWork> => []),
              ),
            ),
          ),
        ),
    }),
    apply: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:design:apply",
      tag: WS_METHODS.designApply,
    }),
  };
}

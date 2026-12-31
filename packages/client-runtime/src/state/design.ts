import {
  DESIGN_FORMAT,
  type DesignBotAtWork,
  DesignElement,
  type DesignEvent,
  type DesignOperation,
  type DesignProps,
  type DesignReadVersionInput,
  type DesignSubscribeInput,
  type DesignTarget,
  type EnvironmentId,
  WS_METHODS,
} from "@yunoo/contracts";
import { componentsThatStay, DESIGN_COPY, designShown } from "@yunoo/shared/designCopies";
import { patchDesignProps } from "@yunoo/shared/designElement";
import { DESIGN_KEPT, DESIGN_LIBRARY } from "@yunoo/shared/designLibrary";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom } from "effect/reactivity";

import { emptyWhileAccessEnded } from "../connection/endedAccess.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import { runStream, subscribe } from "../rpc/client.ts";
import { keepLast, persistQuery } from "./queryPersistence.ts";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
  queryPersistenceKey,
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

const VERSION_FRESH_MS = 24 * 60 * 60_000;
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
        batches: event.batches ?? state.file?.batches ?? [],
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

/** Whether `id` is `outer` or something it holds. */
export function isInDesignElement(elements: DesignElements, id: string, outer: string): boolean {
  for (let at: string | null = id; at !== null; at = elements.get(at)?.parentId ?? null) {
    if (at === outer) return true;
  }
  return false;
}

/**
 * The elements as a batch leaves them, versions included: what the screen shows until the server
 * answers. An operation that no longer fits what is there is passed over; the server decides. No
 * element ever ends up inside itself, which going up from it would never come out of.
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
      const { parentId } = operation;
      if (parentId !== null && isInDesignElement(next, parentId, element.id)) continue;
      put(element, { parentId: operation.parentId, order: operation.order });
    } else if (operation.type === "delete" && element.parentId === DESIGN_LIBRARY) {
      // What follows it still does.
      put(element, { parentId: DESIGN_KEPT });
    } else if (operation.type === "delete") {
      const removed = new Set<string>([element.id]);
      for (const id of removed) {
        for (const child of next.values()) if (child.parentId === id) removed.add(child.id);
      }
      // Nor does a copy whose component goes.
      const { tops, staying } = [...next.values()].some(({ type }) => type === DESIGN_COPY)
        ? componentsThatStay([...next.values()].map(designShown), removed)
        : { tops: [], staying: new Set<string>() };
      for (const id of tops) put(next.get(id)!, { parentId: DESIGN_KEPT });
      for (const id of removed) if (!staying.has(id)) next.delete(id);
    }
  }
  return next;
}

/** The files that this device keeps, to show them without their server. */
const keptFiles = persistQuery(
  Schema.Struct({
    format: Schema.Number,
    revision: Schema.Number,
    elements: Schema.ReadonlyMap(Schema.String, DesignElement),
    batches: Schema.Array(Schema.String),
  }),
);
const keptKey = (target: DesignTarget) =>
  queryPersistenceKey("environment-data:design:file", { target });
/** Between two saves of a file: a bot draws in it all the time, and it is written whole. */
const KEEP_PAUSE = "5 seconds";

export function createDesignEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  /** `keepOnDevice`: saves the files that are looked at, for `kept`. */
  options: { readonly keepOnDevice?: boolean } = {},
) {
  /** The design file of a project or a thread, kept current by `design.subscribe`. */
  const file = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "environment-data:design:file",
    retryFailureOnNewSession: true,
    subscribe: ({ target }: Pick<DesignSubscribeInput, "target">, environmentId: EnvironmentId) =>
      subscribe(WS_METHODS.designSubscribe, { target, format: DESIGN_FORMAT }).pipe(
        Stream.scan(() => NOTHING, followDesign),
        Stream.map((state) => state.file),
        Stream.filter((file) => file !== null),
        // The parts of a new snapshot leave the shown file as it is.
        Stream.changesWith((before, after) => before === after),
        options.keepOnDevice === true
          ? keepLast(keptFiles, keptKey(target), KEEP_PAUSE)
          : (files) => files,
        emptyWhileAccessEnded<DesignFile | null>(environmentId, null),
      ),
  });
  return {
    file,
    /** The file as this device last had it, or null. Shown until the server sends its own. */
    kept: Atom.family(
      (key: { readonly environmentId: EnvironmentId; readonly target: DesignTarget }) =>
        runtime.atom(
          Stream.concat(
            Stream.fromEffect(
              keptFiles
                .load(key.environmentId, keptKey(key.target))
                .pipe(Effect.map(Option.getOrNull)),
            ),
            Stream.never,
          ).pipe(emptyWhileAccessEnded<DesignFile | null>(key.environmentId, null)),
        ),
    ),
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
    /** With the `designPages` capability: the names of the pages, without the drawing. */
    pages: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:design:pages",
      tag: WS_METHODS.designPages,
      retryFailureOnNewSession: true,
    }),
    /** With the `designCommentWork` capability, like the two commands that go with it. */
    commentWork: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:design:comment-work",
      tag: WS_METHODS.designCommentWork,
      retryFailureOnNewSession: true,
    }),
    /** With the `designWorkedPage` capability. */
    workedPage: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:design:worked-page",
      tag: WS_METHODS.designWorkedPage,
      retryFailureOnNewSession: true,
    }),
    undoComments: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:design:undo-comments",
      tag: WS_METHODS.designUndoComments,
    }),
    keepComments: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:design:keep-comments",
      tag: WS_METHODS.designKeepComments,
    }),
    apply: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:design:apply",
      tag: WS_METHODS.designApply,
    }),
    /** With the `designImages` capability, or `designFonts` for a font. Keeps a file beside the design, for `apply` to name. */
    addAsset: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:design:add-asset",
      tag: WS_METHODS.designAddAsset,
    }),
    /** With the `designVersions` capability, like all that follows. Asked again as the file changes. */
    versions: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:design:versions",
      tag: WS_METHODS.designVersions,
      staleTimeMs: 0,
      refreshTrigger: file,
    }),
    /** A version at one revision never changes. Kept for a minute: it is as large as the file. */
    version: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:design:version",
      staleTimeMs: VERSION_FRESH_MS,
      idleTtlMs: 60_000,
      execute: (input: DesignReadVersionInput) =>
        runStream(WS_METHODS.designReadVersion, { ...input, format: DESIGN_FORMAT }).pipe(
          Stream.runFold(() => NOTHING, followDesign),
          Effect.map((state) => state.file),
        ),
    }),
    restoreVersion: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:design:restore-version",
      tag: WS_METHODS.designRestoreVersion,
    }),
    copyVersion: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:design:copy-version",
      tag: WS_METHODS.designCopyVersion,
    }),
  };
}

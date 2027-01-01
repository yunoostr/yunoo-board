import {
  EnvironmentId,
  type OrchestrationV2ArchivedShellSnapshot,
  type ScopedThreadRef,
  type ThreadId,
} from "@yunoo/contracts";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { pipe } from "effect/Function";
import * as Order from "effect/Order";
import { AsyncResult, Atom } from "effect/reactivity";

import { threadKey } from "./entities.ts";
import type { AtomCommand } from "./runtime.ts";
import {
  type EnvironmentShellState,
  type ShellCommandReceipt,
  shellCommandHistoryInvalidated,
} from "./shell.ts";
import { hiddenThreadKeys, type TagFilteredEnvironment } from "./threadTagFilter.ts";

export interface ArchivedSnapshotEntry {
  readonly environmentId: EnvironmentId;
  readonly snapshot: OrchestrationV2ArchivedShellSnapshot;
}

export interface ArchivedThreadSnapshotsState {
  readonly snapshots: ReadonlyArray<ArchivedSnapshotEntry>;
  readonly error: string | null;
  readonly isLoading: boolean;
}

const ARCHIVED_THREADS_ENVIRONMENT_KEY_SEPARATOR = "\u001f";
const environmentIdOrder = Order.String as Order.Order<EnvironmentId>;

export function makeArchivedThreadsEnvironmentKey(
  environmentIds: ReadonlyArray<EnvironmentId>,
): string {
  return pipe(environmentIds, Arr.sort(environmentIdOrder), (sortedEnvironmentIds) =>
    sortedEnvironmentIds.join(ARCHIVED_THREADS_ENVIRONMENT_KEY_SEPARATOR),
  );
}

function parseArchivedThreadsEnvironmentKey(key: string): ReadonlyArray<EnvironmentId> {
  if (key.length === 0) {
    return [];
  }
  return pipe(
    key.split(ARCHIVED_THREADS_ENVIRONMENT_KEY_SEPARATOR),
    Arr.map((environmentId) => EnvironmentId.make(environmentId)),
  );
}

/**
 * The threads an unarchive or a delete takes out of the archive. Its list is read on request, so it
 * still holds them until it is read again.
 */
export function createArchiveDepartures(
  commandHistoryAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<EnvironmentShellState["commandHistory"]>,
) {
  interface Departure {
    readonly threadId: ThreadId;
    /** Null until the server accepts it. */
    readonly receipt: ShellCommandReceipt | null;
  }
  const departuresAtom = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make<ReadonlyArray<Departure>>([]).pipe(Atom.keepAlive),
  );
  const isCurrent = (
    { receipt }: Departure,
    history: EnvironmentShellState["commandHistory"],
  ): boolean => receipt === null || !shellCommandHistoryInvalidated(receipt.dispatched, history);

  /** For each thread, the sequence from which a list of the archive is right about it. */
  const leftArchiveAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ReadonlyMap<ThreadId, number> => {
      const history = get(commandHistoryAtom(environmentId));
      return new Map(
        get(departuresAtom(environmentId))
          .filter((departure) => isCurrent(departure, history))
          .map(({ threadId, receipt }) => [threadId, receipt?.value.sequence ?? Infinity]),
      );
    }),
  );

  const track = <Input extends { readonly threadId: ThreadId }, E>(
    command: AtomCommand<
      { readonly environmentId: EnvironmentId; readonly input: Input },
      ShellCommandReceipt,
      E
    >,
  ): typeof command => ({
    label: command.label,
    run: (registry, target) =>
      Effect.suspend(() => {
        const { environmentId } = target;
        const { threadId } = target.input;
        const atom = departuresAtom(environmentId);
        const replace = (departure: Departure, next: ReadonlyArray<Departure>) =>
          registry.update(atom, (current) => [
            ...current.filter((item) => item !== departure),
            ...next,
          ]);
        const sent: Departure = { threadId, receipt: null };
        const history = registry.get(commandHistoryAtom(environmentId));
        registry.update(atom, (current) => [
          ...current.filter((item) => item.threadId !== threadId && isCurrent(item, history)),
          sent,
        ]);
        return command
          .run(registry, target)
          .pipe(
            Effect.onExit((exit) =>
              Effect.sync(() =>
                replace(sent, Exit.isSuccess(exit) ? [{ threadId, receipt: exit.value }] : []),
              ),
            ),
          );
      }),
  });

  return { leftArchiveAtom, track };
}

export function createArchivedThreadSnapshotsAtomFamily<E>(options: {
  readonly getSnapshotAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<OrchestrationV2ArchivedShellSnapshot, E>>;
  readonly leftArchiveAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyMap<ThreadId, number>>;
  readonly hiddenThreadTagsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<string> | null>;
  /** Live threads the tag filter hides, so archived children of hidden parents stay hidden. */
  readonly hiddenThreadKeysAtom: Atom.Atom<ReadonlySet<string>>;
  /** Live threads, so archived children of loaded, visible parents stay visible. */
  readonly liveThreadRefsAtom: Atom.Atom<ReadonlyArray<ScopedThreadRef>>;
  /** Whether any connected environment hides tags, including ones outside this archive's scope. */
  readonly anyEnvironmentHidingAtom: Atom.Atom<boolean>;
  readonly labelPrefix: string;
}) {
  return Atom.family((environmentKey: string) =>
    Atom.make((get): ArchivedThreadSnapshotsState => {
      const snapshots: ArchivedSnapshotEntry[] = [];
      const environments: TagFilteredEnvironment[] = [];
      let error: string | null = null;
      let isLoading = false;

      for (const environmentId of parseArchivedThreadsEnvironmentKey(environmentKey)) {
        const result = get(options.getSnapshotAtom(environmentId));
        isLoading ||= result.waiting;

        const left = get(options.leftArchiveAtom(environmentId));
        const read = AsyncResult.getOrElse(result, () => null);
        const hasLeft = (threadId: ThreadId) =>
          read !== null && read.snapshotSequence < (left.get(threadId) ?? -Infinity);
        const snapshot =
          read !== null && read.threads.some((thread) => hasLeft(thread.id))
            ? { ...read, threads: read.threads.filter((thread) => !hasLeft(thread.id)) }
            : read;
        if (snapshot !== null) {
          snapshots.push({ environmentId, snapshot });
        }
        // A page that has not arrived still counts, so its tags apply to children elsewhere.
        environments.push({
          environmentId,
          threads: snapshot?.threads ?? [],
          hiddenTags: get(options.hiddenThreadTagsAtom(environmentId)),
        });

        if (error === null && result._tag === "Failure") {
          error = "Failed to load archived threads.";
        }
      }

      // One pass over every environment's page, so archived tasks follow parents archived elsewhere.
      // Any connected machine may hide an unloaded parent, so the global flag decides, not the scope.
      const hidingAnywhere = get(options.anyEnvironmentHidingAtom);
      const hidden = hiddenThreadKeys(
        environments,
        get(options.hiddenThreadKeysAtom),
        hidingAnywhere ? new Set(get(options.liveThreadRefsAtom).map(threadKey)) : undefined,
        hidingAnywhere,
      );
      if (hidden.size === 0) return { snapshots, error, isLoading };
      return {
        snapshots: snapshots.map(({ environmentId, snapshot }) => ({
          environmentId,
          snapshot: {
            ...snapshot,
            threads: snapshot.threads.filter(
              (thread) => !hidden.has(threadKey({ environmentId, threadId: thread.id })),
            ),
          },
        })),
        error,
        isLoading,
      };
    }).pipe(Atom.withLabel(`${options.labelPrefix}:${environmentKey}`)),
  );
}

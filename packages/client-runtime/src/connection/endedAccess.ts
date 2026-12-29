import type { EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import type * as Persistence from "../platform/persistence.ts";

/**
 * Environments whose server ended this device's access. Their machine stays listed, but nothing
 * of theirs is shown, saved or read back until it is paired again. The registry decides; this is
 * module state because plain functions that write images and queries ask it too.
 */
const ended = new Set<EnvironmentId>();
const listeners = new Set<(environmentId: EnvironmentId) => void>();

export const isEnvironmentAccessEnded = (environmentId: EnvironmentId) => ended.has(environmentId);

export function setEnvironmentAccessEnded(environmentId: EnvironmentId, isEnded: boolean): void {
  if (ended.has(environmentId) === isEnded) return;
  if (isEnded) ended.add(environmentId);
  else ended.delete(environmentId);
  for (const listener of listeners) listener(environmentId);
}

const accessChanges = (environmentId: EnvironmentId) =>
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener = (changedId: EnvironmentId) => {
          if (changedId === environmentId) Queue.offerUnsafe(queue, undefined);
        };
        listeners.add(listener);
        return listener;
      }),
      (listener) => Effect.sync(() => void listeners.delete(listener)),
    ),
  );

/** Shows `empty` instead of what an open screen holds in memory, for as long as access is ended. */
export const emptyWhileAccessEnded =
  <A>(environmentId: EnvironmentId, empty: A) =>
  <E, R>(states: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> =>
    Stream.suspend(() => {
      let latest = Option.none<A>();
      return Stream.merge(
        states.pipe(Stream.tap((state) => Effect.sync(() => (latest = Option.some(state))))),
        accessChanges(environmentId).pipe(
          Stream.filter(() => Option.isSome(latest)),
          Stream.map(() => Option.getOrElse(latest, () => empty)),
        ),
        { haltStrategy: "left" },
      ).pipe(Stream.map((state) => (isEnvironmentAccessEnded(environmentId) ? empty : state)));
    });

/**
 * Keeps nothing for an environment whose access ended. A save can be encoding when it ends, and
 * finish after the clear, so it then clears again.
 */
export function withoutEndedAccess(
  store: Persistence.EnvironmentCacheStore["Service"],
): Persistence.EnvironmentCacheStore["Service"] {
  const load = <A, E>(environmentId: EnvironmentId, read: Effect.Effect<A, E>, none: A) =>
    Effect.suspend(() => (isEnvironmentAccessEnded(environmentId) ? Effect.succeed(none) : read));
  const save = <E>(environmentId: EnvironmentId, write: Effect.Effect<void, E>) =>
    Effect.suspend(() =>
      isEnvironmentAccessEnded(environmentId)
        ? Effect.void
        : write.pipe(
            Effect.ensuring(
              Effect.suspend(() =>
                isEnvironmentAccessEnded(environmentId)
                  ? store.clear(environmentId).pipe(Effect.ignore({ log: "Warn" }))
                  : Effect.void,
              ),
            ),
          ),
    );
  return {
    ...store,
    loadShell: (id) => load(id, store.loadShell(id), Option.none()),
    saveShell: (id, snapshot, origin) => save(id, store.saveShell(id, snapshot, origin)),
    loadThread: (id, threadId) => load(id, store.loadThread(id, threadId), Option.none()),
    saveThread: (id, snapshot) => save(id, store.saveThread(id, snapshot)),
    loadServerConfig: (id) => load(id, store.loadServerConfig(id), Option.none()),
    saveServerConfig: (id, config) => save(id, store.saveServerConfig(id, config)),
    loadVcsRefs: (id, cwd) => load(id, store.loadVcsRefs(id, cwd), Option.none()),
    saveVcsRefs: (id, cwd, refs) => save(id, store.saveVcsRefs(id, cwd, refs)),
  };
}

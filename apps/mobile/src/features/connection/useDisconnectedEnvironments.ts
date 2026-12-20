import { useAtomValue } from "@effect/atom-react";
import { secondTick } from "@yunoo/client-runtime/clock";
import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";
import type { EnvironmentId } from "@yunoo/contracts";
import { useSyncExternalStore } from "react";

import {
  connectionTrackingStartedAt,
  environmentConnectionTracksAtom,
} from "../../state/environment-unreachable";
import { environmentDisconnected } from "../../state/environment-unreachable.logic";

const subscribeNever = () => () => undefined;

/**
 * The machines that still do not answer after the silent reconnection. The snapshot is the list
 * of their ids, so the one-second tick re-renders the caller only when that list changes.
 */
export function useDisconnectedEnvironments<
  E extends {
    readonly environmentId: EnvironmentId;
    readonly connectionState: EnvironmentConnectionPhase;
  },
>(environments: ReadonlyArray<E>): ReadonlyArray<E> {
  const tracks = useAtomValue(environmentConnectionTracksAtom);
  const waiting = environments.some((environment) => environment.connectionState !== "connected");
  const readIds = () => {
    const nowMs = secondTick.getSnapshot();
    return environments
      .filter((environment) =>
        environmentDisconnected(
          environment.connectionState,
          tracks.get(environment.environmentId),
          nowMs,
          connectionTrackingStartedAt,
        ),
      )
      .map((environment) => environment.environmentId)
      .join(",");
  };
  const ids = useSyncExternalStore(
    waiting ? secondTick.subscribe : subscribeNever,
    readIds,
    readIds,
  );
  return environments.filter((environment) => ids.split(",").includes(environment.environmentId));
}

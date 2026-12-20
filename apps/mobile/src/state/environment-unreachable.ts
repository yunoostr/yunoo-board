import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";
import type { EnvironmentId } from "@yunoo/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { type ConnectionTrack, trackConnections } from "./environment-unreachable.logic";
import { environmentPresentations } from "./presentation";

/** A machine that never answered has been silent since at least this moment. */
export const connectionTrackingStartedAt = Date.now();

const NO_TRACKS: ReadonlyMap<EnvironmentId, ConnectionTrack> = new Map();

/** Remembers, while mounted, when each environment stopped answering. Nothing is saved across runs. */
export const environmentConnectionTracksAtom = Atom.make(
  (get): ReadonlyMap<EnvironmentId, ConnectionTrack> => {
    const phases = new Map<EnvironmentId, EnvironmentConnectionPhase>();
    for (const [environmentId, presentation] of get(environmentPresentations.presentationsAtom)) {
      phases.set(environmentId, presentation.connection.phase);
    }
    return trackConnections(
      Option.getOrElse(get.self<ReadonlyMap<EnvironmentId, ConnectionTrack>>(), () => NO_TRACKS),
      phases,
      Date.now(),
    );
  },
).pipe(Atom.keepAlive, Atom.withLabel("mobile-environment-connection-tracks"));

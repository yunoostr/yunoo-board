import type {
  EnvironmentId,
  IssueCapabilities,
  IssueListResult,
  IssueScopeRef,
} from "@yunoo/contracts";

/** A tracker scope a new issue can be filed in, reached through the connection the list reads. */
export interface TrackerDestination {
  readonly environmentId: EnvironmentId;
  readonly input: IssueScopeRef;
  readonly capabilities: IssueCapabilities;
}

export const YUNOO_DESTINATION = "yunoo";

/** What is remembered of the last destination: Yunoo, or a scope of one environment's tracker. */
export const trackerDestinationKey = ({ environmentId, input }: TrackerDestination) =>
  [environmentId, input.tracker, input.host ?? "", input.scope].join("|");

/**
 * The scopes the list already reads that can file an issue. The list names every tracker with its
 * capabilities and whether it works, so the form never offers a scope that would refuse.
 */
export function creatableTrackerScopes(
  scopes: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly input: IssueScopeRef }>,
  answers: ReadonlyArray<readonly [EnvironmentId, IssueListResult]>,
): ReadonlyArray<TrackerDestination> {
  return scopes.flatMap(({ environmentId, input }) => {
    const answer = answers.find(([id]) => id === environmentId)?.[1];
    const tracker = answer?.trackers.find(
      (entry) =>
        entry.tracker === input.tracker && entry.host.toLowerCase() === input.host?.toLowerCase(),
    );
    return tracker?.configured && tracker.capabilities?.create === true
      ? [{ environmentId, input, capabilities: tracker.capabilities }]
      : [];
  });
}

/** The remembered destination while it is still offered, else Yunoo, else the first tracker. */
export function chosenDestination(
  key: string,
  yunooAvailable: boolean,
  trackers: ReadonlyArray<TrackerDestination>,
): TrackerDestination | typeof YUNOO_DESTINATION | null {
  const remembered = trackers.find((tracker) => trackerDestinationKey(tracker) === key);
  if (remembered !== undefined) return remembered;
  if (yunooAvailable) return YUNOO_DESTINATION;
  return trackers[0] ?? null;
}

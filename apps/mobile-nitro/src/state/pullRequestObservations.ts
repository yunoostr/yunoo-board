import { useAtomValue } from "@effect/atom-react";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import {
  comparePullRequestSummaries,
  type ObservedPullRequestStatus,
  reconcileThreadPullRequestSnapshots,
} from "@yunoo/client-runtime/state/pull-requests";
import { threadPullRequestKeyOf } from "@yunoo/client-runtime/thread-pull-requests";
import type {
  EnvironmentId,
  PullRequestSummary,
  ThreadPullRequestKey,
  ThreadPullRequestLink,
  ThreadPullRequestSnapshot,
} from "@yunoo/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { useCallback } from "react";

import { appAtomRegistry } from "./registry.ts";
import { environmentThreadShells } from "./threads.ts";

const MAX_OBSERVATIONS = 500;
const NO_LINKS: ReadonlyArray<ThreadPullRequestLink> = [];

type Observations = ReadonlyMap<string, ObservedPullRequestStatus>;

// Keyed by the host's own URL, so checkout selectors and linked references meet on one entry.
const pullRequestObservationsAtom = Atom.make<Observations>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("nitro:pull-request-observations"),
);

const observationKey = (
  environmentId: EnvironmentId,
  link: Pick<ThreadPullRequestLink, "host" | "repository" | "number">,
) => JSON.stringify([environmentId, threadPullRequestKeyOf(link)]);

/** Records a host answer so linked rows and badges show it over an older saved link. */
export function observePullRequestSummary(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  summary: PullRequestSummary,
): void {
  const link = sourceControlClients.parseChangeRequestUrl(summary.url)?.link;
  if (link === undefined) return;
  const key = observationKey(environmentId, link);
  const { state, isDraft, title, updatedAt } = summary;
  registry.update(pullRequestObservationsAtom, (current) => {
    const previous = current.get(key);
    // A late answer read before a merge must not reopen it.
    if (previous !== undefined && comparePullRequestSummaries(previous, summary) < 0) {
      return current;
    }
    const next = new Map(current);
    next.delete(key);
    next.set(key, { state, isDraft, title, updatedAt });
    for (const oldest of next.keys()) {
      if (next.size <= MAX_OBSERVATIONS) break;
      next.delete(oldest);
    }
    return next;
  });
}

// Returns `links` itself when nothing applies, so callers keep their identity checks.
function reconcile(
  observations: Observations,
  environmentId: EnvironmentId | null,
  links: ReadonlyArray<ThreadPullRequestLink>,
): ReadonlyArray<ThreadPullRequestLink> {
  return environmentId === null || observations.size === 0 || links.length === 0
    ? links
    : reconcileThreadPullRequestSnapshots(links, (link) =>
        observations.get(observationKey(environmentId, link)),
      );
}

/** The links with each saved snapshot overlaid by any newer host answer, as held right now. */
export function reconciledThreadPullRequests(
  environmentId: EnvironmentId,
  links: ReadonlyArray<ThreadPullRequestLink> | undefined,
): ReadonlyArray<ThreadPullRequestLink> {
  return reconcile(
    appAtomRegistry.get(pullRequestObservationsAtom),
    environmentId,
    links ?? NO_LINKS,
  );
}

/** Like `reconciledThreadPullRequests`, re-rendering when an answer changes one of these links. */
export function useReconciledThreadPullRequests(
  environmentId: EnvironmentId | null,
  links: ReadonlyArray<ThreadPullRequestLink> | undefined,
): ReadonlyArray<ThreadPullRequestLink> {
  const held = links ?? NO_LINKS;
  // A stable selector: useAtomValue re-runs a new one on every snapshot read, and an overlay
  // would then be a new array each time.
  const select = useCallback(
    (observations: Observations) => reconcile(observations, environmentId, held),
    [environmentId, held],
  );
  return useAtomValue(pullRequestObservationsAtom, select);
}

type HeldPullRequest = Pick<ObservedPullRequestStatus, "state" | "isDraft" | "title"> &
  Partial<Pick<ThreadPullRequestSnapshot, "updatedAt" | "checksState">>;

const heldPullRequestAtom = Atom.family((key: string) => {
  const [environmentId, link]: [EnvironmentId, ThreadPullRequestKey] = JSON.parse(key);
  return Atom.make((get): HeldPullRequest | null => {
    const observations = get(pullRequestObservationsAtom);
    const wanted = threadPullRequestKeyOf(link);
    let newest: HeldPullRequest | null =
      observations.get(observationKey(environmentId, link)) ?? null;
    for (const shell of get(environmentThreadShells.quietThreadShellsAtom)) {
      if (shell.environmentId !== environmentId) continue;
      const linked = shell.pullRequests.filter((entry) => threadPullRequestKeyOf(entry) === wanted);
      for (const { snapshot } of reconcile(observations, environmentId, linked)) {
        // The overlay already took a newer host answer, so a tie keeps the fuller snapshot.
        if (snapshot === null) continue;
        if (newest === null || (snapshot.updatedAt ?? "") >= (newest.updatedAt ?? "")) {
          newest = snapshot;
        }
      }
    }
    return newest;
  }).pipe(
    Atom.withEquality((previous, next) => JSON.stringify(previous) === JSON.stringify(next)),
    Atom.withLabel("nitro:held-pull-request"),
  );
});

/** What the phone already holds about a pull request. It asks the host nothing. */
export function useHeldPullRequest(environmentId: EnvironmentId, link: ThreadPullRequestKey) {
  const { host, repository, number } = link;
  return useAtomValue(
    heldPullRequestAtom(JSON.stringify([environmentId, { host, repository, number }])),
  );
}

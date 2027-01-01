import { type PullRequestRef, PullRequestUnavailableError } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import type * as PullRequestService from "./PullRequestService.ts";

/** Refuses a pull request outside the projects' repositories, for a session that only reads. */
export const requireProjectPullRequest = Effect.fn("requireProjectPullRequest")(function* (
  pullRequests: Pick<PullRequestService.PullRequestService["Service"], "isProjectRepository">,
  { host, repository }: Pick<PullRequestRef, "host" | "repository">,
) {
  // Without a host, a reference is only ever read from the project it names.
  if (host === undefined || (yield* pullRequests.isProjectRepository(host, repository))) return;
  return yield* new PullRequestUnavailableError({
    reason: "repository-without-project",
    repository,
  });
});

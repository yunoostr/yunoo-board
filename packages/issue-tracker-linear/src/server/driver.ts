import * as Effect from "effect/Effect";

import * as LinearApi from "./LinearApi.ts";
import * as LinearIssueTracker from "./LinearIssueTracker.ts";

/**
 * The Linear tracker over its own API client. Needs the platform HttpClient, and the server's
 * `IssueTrackerHost` for the API key saved in Settings.
 */
export const make = LinearIssueTracker.make.pipe(
  Effect.provideServiceEffect(LinearApi.LinearApi, LinearApi.make),
);

/** What the server's copy of a workspace reads and writes, with the `IssueTrackerAccount`'s key. */
export const makeWorkspaceReader = Effect.map(LinearApi.make, (api) => ({
  readWorkspace: api.readWorkspace,
  readIssues: api.readIssues,
  readViewIssueIds: api.readViewIssueIds,
  updateIssues: api.updateIssues,
}));

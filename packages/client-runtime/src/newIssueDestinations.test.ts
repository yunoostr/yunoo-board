import {
  EnvironmentId,
  IssueTrackerKind,
  PositiveInt,
  ProjectId,
  TrimmedNonEmptyString,
  type IssueCapabilities,
  type IssueListResult,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  YUNOO_DESTINATION,
  chosenDestination,
  creatableTrackerScopes,
  trackerDestinationKey,
} from "./newIssueDestinations.ts";

const mac = EnvironmentId.make("mac");
const capabilities = (create: boolean): IssueCapabilities => ({
  create,
  edit: true,
  comment: true,
  labels: true,
  assignees: true,
  reactions: false,
  templates: false,
  linkedPullRequests: false,
  events: false,
  search: false,
});
const summary = (tracker: string, host: string, create: boolean, configured = true) => ({
  tracker: IssueTrackerKind.make(tracker),
  host: TrimmedNonEmptyString.make(host),
  projectCount: PositiveInt.make(1),
  capabilities: capabilities(create),
  configured,
  detail: null,
});
const answer = (trackers: IssueListResult["trackers"]): IssueListResult => ({
  viewers: {},
  trackers,
  entries: [],
  errors: [],
  nextCursors: {},
});
const scope = (tracker: string, host: string, name: string) => ({
  environmentId: mac,
  input: {
    projectId: ProjectId.make("web"),
    tracker: IssueTrackerKind.make(tracker),
    host: TrimmedNonEmptyString.make(host),
    scope: TrimmedNonEmptyString.make(name),
  },
});

describe("creatableTrackerScopes", () => {
  it("keeps the scopes of a working tracker that can file issues", () => {
    const github = scope("github", "github.com", "yunoostr/app");
    const linear = scope("linear", "linear.app", "YB");
    const readOnly = scope("gitlab", "gitlab.com", "group/repo");
    const broken = scope("jira", "acme.atlassian.net", "ACME");
    const answers = [
      [
        mac,
        answer([
          summary("github", "GitHub.com", true),
          summary("linear", "linear.app", true),
          summary("gitlab", "gitlab.com", false),
          summary("jira", "acme.atlassian.net", true, false),
        ]),
      ],
    ] as const;
    expect(
      creatableTrackerScopes([github, linear, readOnly, broken], answers).map(
        (entry) => entry.input.scope,
      ),
    ).toEqual(["yunoostr/app", "YB"]);
  });
});

describe("chosenDestination", () => {
  const [linear] = creatableTrackerScopes(
    [scope("linear", "linear.app", "YB")],
    [[mac, answer([summary("linear", "linear.app", true)])]],
  );
  if (linear === undefined) throw new Error("expected a Linear destination");

  it("goes back to the destination used last while it is offered", () => {
    expect(chosenDestination(trackerDestinationKey(linear), true, [linear])).toBe(linear);
  });

  it("falls back to Yunoo, then to the first tracker", () => {
    expect(chosenDestination("mac|github||gone/repo", true, [linear])).toBe(YUNOO_DESTINATION);
    expect(chosenDestination(YUNOO_DESTINATION, false, [linear])).toBe(linear);
    expect(chosenDestination(YUNOO_DESTINATION, false, [])).toBeNull();
  });
});

import {
  type AutomationGraph,
  type IssueTrackerConnection,
  type IssueTrackerConnectionList,
  IssueTrackerAccountId,
  IssueTrackerKind,
  ProjectId,
  SourceControlProviderKind,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import { hostConnection, servicesOf, trackerConnection } from "./automationServices.ts";

const graph: AutomationGraph = {
  trigger: { type: "issueOpened", project: "/shop" },
  steps: [
    {
      id: "say",
      title: "",
      type: "issue",
      action: "comment",
      project: "shop",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      body: [{ text: "Thanks" }],
    },
  ],
  links: [],
};

it("names each service an automation goes through once, with the project it is used for", () => {
  const services = { shop: { issues: "linear", pullRequests: "github" } };
  const projectAt = (project: string | undefined) =>
    project === "/shop" || project === "shop" ? { id: "shop" } : undefined;
  expect(
    servicesOf(
      graph,
      (project) => (projectAt(project) === undefined ? undefined : services.shop),
      projectAt,
    ),
  ).toEqual([{ service: "linear", project: "shop" }]);
});

const linear = (account: string | null, accountId?: string): IssueTrackerConnection => ({
  tracker: IssueTrackerKind.make("linear"),
  displayName: "Linear",
  host: "linear.app",
  scopeNoun: "team",
  credential: { label: "Personal API key", helpUrl: null },
  connected: true,
  account,
  detail: null,
  scopes: [],
  ...(accountId === undefined ? {} : { accountId: IssueTrackerAccountId.make(accountId) }),
});

it("reads a tracker through the account its project is bound to", () => {
  const shop = ProjectId.make("shop");
  const list: IssueTrackerConnectionList = {
    trackers: [linear("Léa")],
    accounts: [linear(null, "second")],
    bindings: {},
    accountBindings: {
      [shop]: {
        tracker: IssueTrackerKind.make("linear"),
        accountId: IssueTrackerAccountId.make("second"),
        scope: "SHOP",
      },
    },
  };
  // Its key is refused, whatever the first account does.
  expect(trackerConnection(list, "linear", "shop")).toBe("disconnected");
  expect(trackerConnection(list, "linear", "kiln")).toBe("connected");
  expect(trackerConnection(list, "jira", "shop")).toBe("unknown");
});

it("tells a host that is signed out from one that could not be asked", () => {
  const github = (status: "authenticated" | "unauthenticated" | "unknown") =>
    hostConnection(
      {
        versionControlSystems: [],
        sourceControlProviders: [
          {
            kind: SourceControlProviderKind.make("github"),
            label: "GitHub",
            status: "available",
            version: Option.none(),
            installHint: "Install gh",
            detail: Option.none(),
            auth: {
              status,
              account: Option.none(),
              host: Option.none(),
              detail: Option.none(),
            },
          },
        ],
      },
      "github",
    );
  expect(github("authenticated")).toBe("connected");
  expect(github("unauthenticated")).toBe("disconnected");
  expect(github("unknown")).toBe("unknown");
});

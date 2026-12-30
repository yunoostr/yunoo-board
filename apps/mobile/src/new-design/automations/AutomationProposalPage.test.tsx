import {
  AutomationId,
  type AutomationProposal,
  BotId,
  EnvironmentId,
  type IssueTrackerConnectionList,
  IssueTrackerKind,
} from "@yunoo/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const { children, nothing, server, stubs } = vi.hoisted(() => ({
  stubs: () => import("../../features/automations/testing/nativeStubs"),
  nothing: () => null,
  children: (props: { readonly children?: ReactNode }) => props.children,
  server: {
    trackers: null as IssueTrackerConnectionList | null,
    proposal: null as AutomationProposal | null,
    navigate: vi.fn(),
  },
}));

vi.mock("react-native", stubs);
vi.mock("../../components/ui/AppActivityIndicator", stubs);
vi.mock("../../components/ui/AppBar", stubs);
vi.mock("../../components/ui/Button", stubs);
vi.mock("../../components/ui/ScreenScrollView", stubs);
vi.mock("../../components/BotFace", stubs);
vi.mock("../../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("@react-navigation/native", () => ({
  StackActions: {},
  useNavigation: () => ({ navigate: server.navigate }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("../../features/automations/AutomationIcon", () => ({ serviceName: () => "Linear" }));
vi.mock("../../features/automations/AutomationPublishAgain", () => ({ closesAddress: nothing }));
vi.mock("../../features/automations/AutomationRunNow", () => ({ Group: nothing }));
vi.mock("../../features/automations/automationStepText", () => ({
  useStepBots: () => [],
  useProjectAt: () => (id: string | undefined) => (id === undefined ? undefined : { id }),
}));
vi.mock("../../features/automations/automationText", () => ({
  useWhen: () => ({ past: () => "today" }),
  useWithheldText: () => String,
}));
vi.mock("../../features/automations/automationTryText", () => ({ useSilentText: () => nothing }));
vi.mock("../../features/automations/useForReal", () => ({
  hasUnknownStep: () => false,
  useForReal: () => nothing,
}));
vi.mock("../../features/layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => nothing,
}));
vi.mock("../../state/automations", () => ({
  automationEnvironment: {
    list: () => "list",
    proposals: () => "proposals",
    readProposal: "read",
    applyProposal: { permissionAtom: () => "may" },
  },
  useEnvironmentAutomations: () => ({ kind: "listed", isAway: false, label: "Studio" }),
}));
vi.mock("../../state/bot-directory", () => ({ useKnownBots: () => ({ entries: [] }) }));
vi.mock("@yunoo/client-runtime/state/automations-by-bot", () => ({
  findBot: () => ({ state: "unknown" }),
}));
vi.mock("../../state/entities", () => ({ useEnvironmentServerConfig: nothing }));
vi.mock("../../state/issueTrackers", () => ({
  issueTrackerEnvironment: { connections: () => "trackers" },
}));
vi.mock("../../state/sourceControl", () => ({
  sourceControlEnvironment: { discovery: () => "hosts" },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: string | null) => ({
    data:
      atom === "proposals"
        ? { proposals: [server.proposal], ended: [] }
        : atom === "list"
          ? { automations: [], services: { shop: { issues: "linear", pullRequests: null } } }
          : atom === "trackers"
            ? server.trackers
            : null,
    error: null,
    isPending: false,
    refresh: () => {},
  }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success", value: server.proposal }),
}));
vi.mock("../useRefreshOnReturn", () => ({ useRefreshOnReturn: () => {} }));
vi.mock("../NdEmptyState", () => ({ NdEmptyState: children }));
vi.mock("../NdRow", () => ({ NdSectionTitle: children }));
vi.mock("../NdText", () => ({ NdText: children }));
vi.mock("../rows/RowFormSurface", () => ({ RowFormSurface: children }));
vi.mock("./AutomationChanges", () => ({
  AutomationChanges: nothing,
  WholeAutomation: nothing,
  useNameOf: () => String,
}));
vi.mock("./AutomationSteps", () => ({ AutomationSteps: nothing }));
vi.mock("./PageFoot", () => ({ PageFoot: children }));
vi.mock("./useOwnRights", () => ({ useOwnRights: () => nothing }));

import { AutomationProposalPage } from "./AutomationProposalPage";

const AT = "2026-12-26T09:00:00.000Z";
const proposal: AutomationProposal = {
  id: AutomationId.make("a-1"),
  isNew: true,
  name: "Answer new tickets",
  botId: BotId.make("juno"),
  threadId: null,
  message: null,
  stamp: "one",
  isStale: false,
  createdAt: AT,
  updatedAt: AT,
  trigger: "issueOpened",
  triggerProject: "shop",
  steps: [],
  graph: { trigger: { type: "issueOpened", project: "shop" }, steps: [], links: [] },
  problems: [],
  lastTry: null,
  automation: null,
};
const linear = (account: string | null): IssueTrackerConnectionList => ({
  trackers: [
    {
      tracker: IssueTrackerKind.make("linear"),
      displayName: "Linear",
      host: "linear.app",
      scopeNoun: "team",
      credential: { label: "Personal API key", helpUrl: null },
      connected: true,
      account,
      detail: null,
      scopes: [],
    },
  ],
  bindings: {},
});

const page = document.createElement("div");
let root = createRoot(page);
const open = (trackers: IssueTrackerConnectionList | null) => {
  server.trackers = trackers;
  return act(async () =>
    root.render(
      <AutomationProposalPage
        route={{ params: { environmentId: EnvironmentId.make("studio"), automationId: "a-1" } }}
      />,
    ),
  );
};
const button = (label: string) =>
  [...page.querySelectorAll("button")].find(({ textContent }) => textContent === label);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  server.proposal = proposal;
  server.navigate.mockClear();
  root = createRoot(page);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("turns a new automation on only once its services are known to be connected", async () => {
  await open(null);
  expect(button("Turn on")?.disabled).toBe(true);
  expect(page.textContent).not.toContain("Linear is not connected");
  await open(linear("Léa"));
  expect(button("Turn on")?.disabled).toBe(false);
});

it("says which service is not connected, and where to connect it", async () => {
  await open(linear(null));
  expect(page.textContent).toContain("Linear is not connected");
  expect(button("Turn on")?.disabled).toBe(true);
  // What was prepared can still be thrown away.
  expect(button("Throw away")?.disabled).toBe(false);
  await act(async () => button("Connect Linear")?.click());
  expect(server.navigate).toHaveBeenCalledWith("SettingsIssueTracker", {
    environmentId: "studio",
    tracker: "linear",
  });
});

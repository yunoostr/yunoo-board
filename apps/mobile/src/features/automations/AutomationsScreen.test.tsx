import {
  type Automation,
  AutomationConflictError,
  AutomationGraphError,
  AutomationHistoryEntry,
  type AutomationHistoryResult,
  AutomationId,
  type AutomationInboxItem,
  AutomationLossError,
  AutomationNotFoundError,
  AutomationStorageError,
  type AutomationSummary,
  BotId,
  EnvironmentId,
  type WorkflowFilesReview,
  type WorkflowHistoryResult,
  type WorkflowRun,
  type WorkflowRunsSnapshot,
} from "@yunoo/contracts";
import {
  type AutomationWaits,
  heldAutomationRuns,
  type KnownBots,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { codeWorkflows } from "@yunoo/client-runtime/workflows";
import * as Schema from "effect/Schema";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentAutomations } from "../../state/automations";
import type { MachineCodeWorkflows } from "../../state/code-workflows";

type Answer = AsyncResult.AsyncResult<unknown, unknown>;
const { Children, server } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  server: {
    /** The server can say what goes on once automations restart, and what it says. */
    canSayHeld: false,
    held: null as unknown,
    /** The organization that keeps automations, or workflows, off. */
    offBy: null as string | null,
    areFilesAllowed: true,
    machines: [] as ReadonlyArray<EnvironmentAutomations>,
    known: { entries: [], read: [] } as KnownBots,
    waits: { inbox: [], runs: new Map() } as AutomationWaits,
    /** What this phone keeps folded. */
    folded: new Set<string>(),
    link: { name: null, trouble: null } as {
      name: string | null;
      trouble: "unlinked" | "off" | null;
    },
    /** The workflows written in code, and what is in the folder of those that are stopped. */
    code: null as MachineCodeWorkflows | null,
    files: null as WorkflowFilesReview | null,
    live: null as WorkflowRunsSnapshot | null,
    ran: null as WorkflowHistoryResult | null,
    history: null as AutomationHistoryResult | null,
    detail: null as Automation | null,
    mayWrite: true,
    /** Whether the computer counts what publishing gives up. */
    tellsLoss: false,
    /** Whether the computer pauses every automation at once. */
    canPauseAll: false,
    /** The name of the open space; null when every space shows. */
    space: null as string | null,
    /** What each automation waits on, by its id, the oldest first. */
    approvals: {} as Record<string, ReadonlyArray<object>>,
    sent: [] as Array<{ what: string; input: unknown }>,
    answers: {} as Record<string, () => Answer | Promise<Answer>>,
    navigate: vi.fn(),
    alert: vi.fn(),
    confirm: vi.fn(),
    refresh: vi.fn(),
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { flatten: () => ({}) },
  View: Children,
  ScrollView: Children,
  Pressable: (props: {
    accessibilityLabel?: string;
    disabled?: boolean;
    children?: ReactNode;
    onPress?: () => void;
  }) => (
    <button aria-label={props.accessibilityLabel} disabled={props.disabled} onClick={props.onPress}>
      {props.children}
    </button>
  ),
}));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: server.navigate, canGoBack: () => true, goBack: vi.fn() }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (atom: string) => valueOf(atom) }));
const valueOf = (atom: string) => (atom === "bots" ? [] : server.mayWrite);
vi.mock("@tabler/icons-react-native", () => ({
  IconGitPullRequest: () => null,
  IconInbox: () => null,
  IconSend: () => null,
  IconTicket: () => null,
}));
vi.mock("@tabler/icons-react-native/IconCode", () => ({ default: () => null }));
vi.mock("@tabler/icons-react-native/IconBolt", () => ({ default: () => null }));
vi.mock("@tabler/icons-react-native/IconRobot", () => ({ default: () => null }));
vi.mock("@tabler/icons-react-native/IconRobotOff", () => ({ default: () => null }));
vi.mock("../bots/ThreadGestureRow", () => ({
  useTitleLine: () => ({ height: 23, dotSize: 18, largeText: false }),
}));
vi.mock("../../components/ThreadDot", () => ({
  ThreadDot: (props: { state: { dot: string } }) => <i>{props.state.dot}</i>,
}));
vi.mock("../../state/peerLinks", () => ({ useLinkedMachine: () => server.link }));
vi.mock("../../state/collapsed-keys", () => ({
  useCollapsedKeys: () => {
    const [, render] = useState(0);
    const toggle = (key: string) => {
      if (!server.folded.delete(key)) server.folded.add(key);
      render((count) => count + 1);
    };
    return { collapsed: server.folded, toggle };
  },
}));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("../../components/ui/Sheet", () => import("./testing/nativeStubs"));
vi.mock("./AutomationIcon", () => ({
  AutomationIcon: () => null,
  serviceName: (kind: string) => (kind === "linear" ? "Linear" : kind),
  sourceName: (kind: string) => (kind === "linear" ? "Linear" : kind),
}));
vi.mock("./AutomationRunNow", () => ({
  AutomationRunNow: (props: { isOffered: boolean }) => (props.isOffered ? <p>Run now</p> : null),
}));
vi.mock("../workflows/WorkflowTimeline", () => ({ StepMark: () => null, usePalette: () => ({}) }));
vi.mock("../more/useMoreCounts", () => ({ useActiveScheduledTaskCount: () => 2 }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: { title: string; subtitle?: string | null }) => (
    <h1>{`${props.title} ${props.subtitle ?? ""}`}</h1>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: server.alert,
  confirm: server.confirm,
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: (props: { title: string; detail?: string; children?: ReactNode }) => (
    <>
      {props.title} {props.detail}
      {props.children}
    </>
  ),
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: (props: { label: string; detail?: string; onPress: () => void }) => (
    <button onClick={props.onPress}>{`${props.label} ${props.detail ?? ""}`}</button>
  ),
}));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: (props: { label: string; description?: string; meta?: ReactNode }) => (
    <>
      <p>{`${props.label} | ${props.description ?? ""}`}</p>
      {props.meta}
    </>
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: Children }));
vi.mock("../../components/ui/ListToggleRow", () => ({
  ListToggleRow: (props: {
    label: string;
    description?: string;
    value: boolean;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      role="switch"
      aria-checked={props.value}
      disabled={props.disabled}
      onClick={() => props.onValueChange(!props.value)}
    >
      {`${props.label} | ${props.description ?? ""}`}
    </button>
  ),
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    options: ReadonlyArray<{ value: string; label: string }>;
    onSelect: (value: string) => void;
  }) =>
    props.options.map(({ label, value }) => (
      <button key={value} onClick={() => props.onSelect(value)}>{`Tab ${label}`}</button>
    )),
}));
vi.mock("../../state/bot-directory", () => ({
  botEnvironmentsAtom: "bots",
  useKnownBots: () => server.known,
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "mac", id: "shop", title: "Shop" }],
  useEnvironmentServerConfig: () => ({
    environment: {
      capabilities: {
        automationsHeld: server.canSayHeld,
        automationsPauseAll: server.canPauseAll,
        automationPublishLoss: server.tellsLoss,
        workflowHistory: true,
      },
    },
    settings: { workflowsEnabled: server.areFilesAllowed },
    ...(server.offBy === null
      ? {}
      : {
          managedPolicy: {
            organization: server.offBy,
            lockedSettings: ["automationsEnabled", "workflowsEnabled"],
          },
        }),
  }),
}));
vi.mock("../../state/spaces", () => ({
  useSpaceView: () => ({ open: server.space === null ? null : { name: server.space } }),
}));
vi.mock("../../state/workspace", () => ({ useConnectionsReady: () => true }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    updateSettings: { name: "settings", permissionAtom: () => "may" },
    answerWorkflowQuestion: { name: "answer", permissionAtom: () => "may" },
    workflowFilesReview: () => "files",
    workflowsLive: () => "live",
    workflowHistory: ({ input }: { input: { withSkipped?: true } }) => {
      server.sent.push({ what: "history", input });
      return "ran";
    },
  },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScopeDenied: () => false }));
vi.mock("../../state/code-workflows", () => ({ useMachineCodeWorkflows: () => server.code }));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({
    presentation: {
      entry: { target: { label: "macbook" } },
      connection: { phase: "connected" },
    },
  }),
}));
vi.mock("../../state/automation-inbox", () => ({
  automationInbox: { answer: { permissionAtom: () => "may" } },
  useWaitingApprovals: (_: string, id: string) => server.approvals[id] ?? [],
}));
vi.mock("../../state/automations", () => ({
  readAutomationList: { name: "list" },
  readAutomationsHeld: { name: "readHeld" },
  automationEnvironment: {
    list: () => "list",
    held: () => "held",
    history: () => "history",
    setEnabled: { name: "setEnabled", permissionAtom: () => "may" },
    pauseAll: { name: "pauseAll", permissionAtom: () => "may" },
    resumeAll: { name: "resumeAll", permissionAtom: () => "may" },
    read: { name: "read" },
    publish: { name: "publish", permissionAtom: () => "may" },
    readPublishLoss: { name: "loss" },
  },
  automationDetail: () => "detail",
  isPausedAutomation: (each: AutomationSummary) => !each.enabled && each.publishedVersion !== null,
  useAutomations: () => server.machines,
  useAutomationWaits: () => server.waits,
  useEnvironmentAutomations: () => server.machines[0] ?? null,
}));
vi.mock("../../state/query", () => ({
  ENVIRONMENT_REQUEST_INTERRUPTED: "The connection dropped before this finished.",
  useEnvironmentQuery: (asked: string) => ({
    data:
      {
        history: server.history,
        detail: server.detail,
        held: server.held,
        files: server.files,
        live: server.live,
        ran: server.ran,
      }[asked] ?? null,
    error: null,
    failure: null,
    isPending: false,
    refresh: server.refresh,
  }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    ({ name }: { name: string }) =>
    async ({ input }: { input: unknown }) => {
      server.sent.push({ what: name, input });
      return server.answers[name]?.() ?? AsyncResult.success(undefined);
    },
}));

import { AutomationScreen } from "./AutomationScreen";
import { AutomationsScreen } from "./AutomationsScreen";
import { CodeWorkflowScreen } from "./CodeWorkflowScreen";

const NOW = new Date(2026, 11, 26, 9, 41);
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();
const MAC = EnvironmentId.make("mac");

/** An automation as `automations.list` gives it. */
const automation = (over: Partial<AutomationSummary> = {}): AutomationSummary => ({
  id: AutomationId.make("a-1"),
  name: "Morning summary",
  enabled: true,
  publishedVersion: 1,
  createdAt: at(1, 9),
  updatedAt: at(1, 9),
  trigger: "time",
  steps: [],
  lastRun: null,
  nextRunAt: at(27, 9),
  pausedAt: null,
  heldStarts: 0,
  ...over,
});
type Graph = Automation["draft"]["graph"];
const DAILY: Graph = {
  trigger: { type: "time", time: "09:00", timeZone: "Europe/Paris" },
  steps: [],
  links: [],
};
/** The same as every other method gives it: without its last run, its next time or its starts. */
const single = (over: Partial<Automation> = {}, graph = DAILY): Automation => ({
  id: AutomationId.make("a-1"),
  name: "Morning summary",
  enabled: true,
  publishedVersion: 1,
  createdAt: at(1, 9),
  updatedAt: at(1, 9),
  draft: { graph, revision: 1, updatedAt: at(1, 9), problems: [] },
  published: graph,
  ...over,
});
const listed = (
  automations: ReadonlyArray<AutomationSummary>,
  over: { readonly isAway?: boolean; readonly isStale?: boolean; readonly stopped?: boolean } = {},
): EnvironmentAutomations => ({
  environmentId: MAC,
  label: "macbook",
  kind: "listed",
  list: { automations, ...(over.stopped === true ? { stopped: true } : {}) },
  isAway: over.isAway ?? false,
  isStale: over.isStale ?? false,
});

const mount = (screen: () => ReactNode) => {
  const page = document.createElement("div");
  const root = createRoot(page);
  const render = () => act(() => root.render(screen()));
  render();
  const button = (label: string) =>
    [...page.querySelectorAll("button")].find((each) => each.textContent?.startsWith(label))!;
  return {
    page,
    render,
    button,
    toggle: () => page.querySelector<HTMLButtonElement>("[role=switch]")!,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
};
const list = () => mount(() => <AutomationsScreen />);
const one = () =>
  mount(() => (
    <AutomationScreen
      route={{
        params: { environmentId: "mac", automationId: "a-1" },
      }}
    />
  ));
const tap = async (element: HTMLElement, times = 1) =>
  act(async () => {
    for (let each = 0; each < times; each += 1) element.click();
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(server, {
    machines: [],
    known: { entries: [], read: [] },
    waits: { inbox: [], runs: new Map() },
    folded: new Set(),
    link: { name: null, trouble: null },
    canSayHeld: false,
    canPauseAll: false,
    space: null,
    offBy: null,
    areFilesAllowed: true,
    code: null,
    files: null,
    live: null,
    ran: null,
    held: null,
    history: null,
    detail: null,
    mayWrite: true,
    approvals: {},
  });
  server.sent.length = 0;
  server.answers = {};
  server.navigate.mockClear();
  server.alert.mockReset();
  server.confirm.mockReset();
  server.refresh.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("the list", () => {
  it("says of each automation how it went, and opens the run that stopped", async () => {
    server.machines = [
      listed([
        automation({
          lastRun: { status: "completed", startedAt: at(26, 9), endedAt: at(26, 9), detail: null },
        }),
        automation({
          id: AutomationId.make("a-2"),
          name: "Sort issues",
          lastRun: {
            status: "stopped",
            startedAt: at(26, 8, 9),
            endedAt: at(26, 8, 12),
            detail: "no such state",
            runId: "run-2",
            failedStep: "Move it",
          },
        }),
      ]),
    ];
    using screen = list();
    expect(screen.page.textContent).toContain("This morning at 9:00 AM: finished");
    expect(screen.page.textContent).toContain(
      "Stopped this morning at 8:12 AM: the step “Move it” failed",
    );
    expect(screen.page.textContent).not.toContain("no such state");
    await tap(screen.button("See the run"));
    expect(server.navigate).toHaveBeenCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: "a-2",
      runId: "run-2",
    });
  });

  it("says what it waits for before how it went, and opens the oldest request", async () => {
    const asks = (id: string, title: string) => ({
      id,
      kind: "approval",
      asked: { title, titleFrom: "bot", body: [] },
    });
    server.approvals = { "a-1": [asks("old", "Close VEL-48?"), asks("new", "Close VEL-55?")] };
    server.machines = [listed([automation({ cannotStart: "publish" })])];
    using screen = list();
    expect(screen.page.textContent).toContain(
      "Waits for your approval, in a bot's words: Close VEL-48?",
    );
    await tap(screen.button("Reply (2)"));
    expect(server.navigate).toHaveBeenCalledWith("InboxItem", {
      environmentId: "mac",
      itemId: "old",
    });
    // Not to who may only read.
    server.mayWrite = false;
    using readOnly = list();
    expect(readOnly.button("Reply (2)").disabled).toBe(true);
  });

  it("keeps to what is on or paused; a draft is neither", async () => {
    server.machines = [
      listed([
        automation({ name: "On" }),
        automation({
          id: AutomationId.make("a-2"),
          name: "Off",
          enabled: false,
          pausedAt: at(25, 18, 20),
        }),
        automation({
          id: AutomationId.make("a-3"),
          name: "Never",
          enabled: false,
          publishedVersion: null,
        }),
      ]),
    ];
    using screen = list();
    expect(screen.page.textContent).toContain("Paused since yesterday at 6:20 PM");
    expect(screen.page.textContent).toContain("Not published yet");
    await tap(screen.button("Tab Paused"));
    expect(screen.page.textContent).toContain("Off");
    expect(screen.page.textContent).not.toContain("Never");
    expect(screen.page.textContent).not.toContain("Next time");
  });

  it("asks for an update of a server that is too old, and says its automations run only if it knows", async () => {
    const old = { environmentId: MAC, label: "vps", kind: "outdated" } as const;
    server.machines = [
      { ...old, isOn: true },
      { ...old, environmentId: EnvironmentId.make("other"), label: "box", isOn: false },
    ];
    using screen = list();
    expect(screen.page.textContent).toContain("Update Yunoo on vps");
    expect(screen.page.textContent?.match(/keep running/g)).toHaveLength(1);
    await tap(screen.button("See how"));
    expect(server.navigate).toHaveBeenCalledWith("SettingsEnvironmentDetail", {
      environmentId: "mac",
    });
  });

  it("does not pass a last list off as what is true now", () => {
    server.machines = [listed([automation()], { isAway: true })];
    using screen = list();
    expect(screen.page.textContent).toContain("macbook is offline. Its items may be out of date.");
  });

  it("says that they could not be read, never that nothing runs, and reads them again", async () => {
    server.machines = [{ environmentId: MAC, label: "macbook", kind: "failed" }];
    {
      using screen = list();
      expect(screen.page.textContent).toContain("The automations could not be read.");
      expect(screen.page.textContent).not.toContain("Nothing runs yet");
      await tap(screen.button("Try again"));
      expect(server.refresh).toHaveBeenCalledTimes(1);
    }
    // One that failed after a list was read: the list stays, and may be old.
    server.machines = [listed([automation()], { isStale: true })];
    {
      using screen = list();
      expect(screen.page.textContent).toContain("Those shown may be out of date.");
      expect(screen.page.textContent).toContain("Morning summary");
      await tap(screen.button("Try again"));
      expect(server.refresh).toHaveBeenCalledTimes(2);
    }
    server.machines = [listed([], { isStale: true })];
    using screen = list();
    expect(screen.page.textContent).not.toContain("Nothing runs yet");
  });

  it("says what goes on once they restart, and nothing to tap before that is read", async () => {
    server.machines = [{ environmentId: MAC, label: "macbook", kind: "off" }];
    server.canSayHeld = true;
    {
      using screen = list();
      expect(screen.page.textContent).toContain("Automations are stopped");
      expect(screen.page.textContent).not.toContain("Restart");
    }
    server.held = {
      active: [{ id: "a1", name: "Monday report" }],
      unfinishedRuns: 2,
      pausedRuns: 0,
      waitingStarts: 0,
    };
    using screen = list();
    expect(screen.page.textContent).toContain("1 automation is on: Monday report.");
    expect(screen.page.textContent).toContain("2 unfinished runs go on where they stopped.");
    await tap(screen.button("Restart"));
    expect(server.sent).toEqual([
      { what: "settings", input: { patch: { automationsEnabled: true } } },
    ]);
  });

  it("restarts automations once for two taps, and says when that failed", async () => {
    server.machines = [{ environmentId: MAC, label: "macbook", kind: "off" }];
    server.answers["settings"] = () => AsyncResult.failure(Cause.fail(new Error("Refused")));
    using screen = list();
    await tap(screen.button("Restart"), 2);
    expect(server.sent).toEqual([
      { what: "settings", input: { patch: { automationsEnabled: true } } },
    ]);
    expect(server.alert).toHaveBeenCalledWith("Could not save settings", "Refused");
  });

  it("pauses them all once a person read what that does, and only once", async () => {
    server.canPauseAll = true;
    server.machines = [listed([automation()])];
    server.answers.readHeld = () =>
      AsyncResult.success({
        active: [],
        unfinishedRuns: 0,
        pausedRuns: 0,
        waitingStarts: 0,
        pausing: { active: 3, underWay: 1, waiting: 0 },
      });
    using screen = list();
    await tap(screen.button("Pause all"), 2);
    expect(server.confirm).toHaveBeenCalledTimes(1);
    const asked = server.confirm.mock.calls[0]![0] as {
      readonly title: string;
      readonly message: string;
      readonly onConfirm: () => void;
    };
    expect(asked.title).toBe("Pause all automations?");
    expect(asked.message).toContain("3 automations are on, scheduled tasks included.");
    expect(asked.message).toContain("1 run is under way: it goes to its end.");
    expect(asked.message).not.toContain("Workflow files");
    // Nothing is sent before the answer.
    expect(server.sent.map(({ what }) => what)).toEqual(["readHeld"]);
    await act(async () => {
      asked.onConfirm();
      asked.onConfirm();
    });
    expect(server.sent.map(({ what }) => what)).toEqual(["readHeld", "pauseAll"]);
    expect(server.refresh).toHaveBeenCalledTimes(1);
  });

  it("says in a space that pausing all, and undoing it, is for every space", async () => {
    server.canPauseAll = true;
    server.space = "Pottery";
    server.machines = [
      listed([
        automation(),
        automation({ id: AutomationId.make("a-2"), enabled: false, pausedTogether: true }),
      ]),
    ];
    server.answers.readHeld = () =>
      AsyncResult.success({
        active: [],
        unfinishedRuns: 0,
        pausedRuns: 0,
        waitingStarts: 0,
        pausing: { active: 1, underWay: 0, waiting: 0 },
      });
    using screen = list();
    expect(screen.page.textContent).toContain("This is for every space.");
    await tap(screen.button("Pause all"));
    expect(server.confirm.mock.calls[0]![0]).toMatchObject({
      title: "Pause all automations of every space?",
    });
  });

  it("turns back on those it paused together, and names those that cannot be", async () => {
    server.canPauseAll = true;
    server.machines = [
      listed([
        automation({ enabled: false, pausedAt: at(26, 9), pausedTogether: true }),
        automation({ id: AutomationId.make("a-2"), enabled: false, pausedAt: at(20, 9) }),
      ]),
    ];
    server.answers.resumeAll = () =>
      AsyncResult.success({ resumed: 0, refused: [{ id: "a-1", name: "Morning summary" }] });
    using screen = list();
    expect(screen.page.textContent).toContain("1 automation was paused with “Pause all”");
    expect(screen.button("Pause all")).toBeUndefined();
    await tap(screen.button("Turn them back on"), 2);
    expect(server.sent.map(({ what }) => what)).toEqual(["resumeAll"]);
    expect(server.alert).toHaveBeenCalledWith(
      "Some stay paused",
      "They cannot run as they are: Morning summary. Open them to see why.",
    );
  });

  it("offers no pause of all to who may only read, nor on an older computer", () => {
    server.machines = [
      listed([automation(), automation({ id: AutomationId.make("a-2"), pausedTogether: true })]),
    ];
    {
      using screen = list();
      expect(screen.button("Pause all")).toBeUndefined();
    }
    server.canPauseAll = true;
    server.mayWrite = false;
    using screen = list();
    expect(screen.page.textContent).toContain("paused with “Pause all”");
    expect(screen.button("Pause all")).toBeUndefined();
    expect(screen.button("Turn them back on")).toBeUndefined();
  });

  it("offers no restart where an organization keeps automations off", () => {
    server.machines = [{ environmentId: MAC, label: "macbook", kind: "off" }];
    server.canSayHeld = true;
    server.offBy = "Acme";
    using screen = list();
    expect(screen.page.textContent).toContain("Automations are stopped");
    expect(screen.page.textContent).toContain("Acme keeps them off.");
    expect(screen.button("Restart")).toBeUndefined();
  });

  it("leads to the scheduled tasks", async () => {
    server.machines = [listed([])];
    using screen = list();
    expect(screen.page.textContent).toContain("Nothing runs yet");
    await tap(screen.button("Scheduled tasks 2 active"));
    expect(server.navigate).toHaveBeenCalledWith("SettingsScheduledTasks");
  });
});

describe("publishing again", () => {
  const NOW_ISO = at(26, 9, 41);
  const stuck = (over: Partial<AutomationSummary> = {}) =>
    automation({ cannotStart: "publish", publishGivesUp: true, ...over });
  const read =
    (...automations: ReadonlyArray<AutomationSummary>) =>
    () =>
      AsyncResult.success({ services: {}, automations });
  /** As the server gives one whose version cannot be read: only its draft is left. */
  const unreadable =
    (graph: Graph = DAILY, over: Partial<Automation> = {}) =>
    () =>
      AsyncResult.success({ ...single({ published: null, ...over }, graph), services: {} });
  const published = () => AsyncResult.success(single({ publishedVersion: 2, updatedAt: NOW_ISO }));
  const sentTo = (method: string) => server.sent.filter(({ what }) => what === method);
  const opened = (screen: ReturnType<typeof mount>) => {
    const sheet = () => screen.page.querySelector("[role=dialog]");
    const button = (label: string) =>
      [...(sheet()?.querySelectorAll("button") ?? [])].find((each) => each.textContent === label);
    return { sheet, button, text: () => sheet()?.textContent ?? "" };
  };
  beforeEach(() => {
    server.machines = [listed([stuck()])];
    server.answers = { list: read(stuck()), read: unreadable(), publish: published };
    server.tellsLoss = false;
  });

  it("tells of runs stuck on an older version, and leads to the first", async () => {
    const stuckRuns = { runIds: ["r-1", "r-2"], holds: "queue" };
    server.machines = [listed([automation({ stuckRuns })])];
    using screen = one();
    expect(screen.page.textContent).toContain("2 runs are stuck");
    expect(screen.page.textContent).toContain("Meanwhile, new runs wait.");
    await tap(screen.button("See the run"));
    expect(server.navigate).toHaveBeenCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: "a-1",
      runId: "r-1",
    });
  });

  it("says of one nobody can read that it can only be deleted, on or paused", () => {
    for (const enabled of [true, false]) {
      server.machines = [listed([stuck({ enabled, cannotStart: "unreadable" })])];
      using screen = one();
      expect(screen.page.textContent).toContain(
        "update it first: that may be enough. Otherwise, you can delete it on a computer",
      );
      expect(screen.button("Publish")).toBeUndefined();
    }
  });

  it("says to update first, that turning it on is not enough, and how many starts wait", async () => {
    for (const [enabled, said] of [
      [true, "This automation cannot start. If the Yunoo it runs on"],
      [false, "This automation cannot start, even turned on. If the Yunoo it runs on"],
    ] as const) {
      server.machines = [listed([stuck({ enabled, heldStarts: 3 })])];
      using screen = one();
      expect(screen.page.textContent).toContain(said);
      expect(screen.page.textContent).toContain(
        "update it first: that may be enough. Otherwise, publish it again. 3 starts are waiting.",
      );
    }
    // Said again where it is published, though nothing is lost.
    server.machines = [listed([stuck()])];
    using screen = one();
    await tap(screen.button("Publish"));
    expect(opened(screen).text()).toContain("update it first: that may be enough.");
    expect(sentTo("publish")).toEqual([]);
  });

  it("counts what is lost as the server does, and shows it again when it is more by then", async () => {
    const losing = (starts: number) => ({ starts, deletesAddress: false, isMoreUnread: false });
    server.tellsLoss = true;
    server.machines = [listed([stuck({ enabled: false, heldStarts: 1 })])];
    server.answers["list"] = read(stuck({ enabled: false, heldStarts: 1 }));
    server.answers["loss"] = () => AsyncResult.success(losing(1));
    using screen = one();
    await tap(screen.button("Publish"));
    const { button, sheet, text } = opened(screen);
    expect(text()).toContain("1 start is waiting: it will be dropped and will never go.");
    expect(text()).not.toContain("What came in meanwhile");
    server.answers["publish"] = () =>
      AsyncResult.failure(Cause.fail(new AutomationLossError({ loss: losing(2) })));
    await tap(button("Publish")!);
    expect(text()).toContain("It was not published: more would be dropped");
    expect(text()).toContain("2 starts are waiting");
    server.answers["publish"] = () =>
      AsyncResult.success(single({ enabled: false, publishedVersion: 2, updatedAt: NOW_ISO }));
    await tap(button("Publish")!);
    expect(sheet()).toBeNull();
    expect(sentTo("publish")).toMatchObject([
      { input: { agreed: losing(1) } },
      { input: { agreed: losing(2) } },
    ]);
    // The list still tells of the starts that were given up.
    expect(screen.page.textContent).not.toMatch(/start(s are| is) waiting/);
  });

  it("not told what is lost, publishes only if nothing is", async () => {
    server.tellsLoss = true;
    server.answers["loss"] = () => AsyncResult.failure(Cause.fail(new Error("cut")));
    using screen = one();
    await tap(screen.button("Publish"));
    await tap(opened(screen).button("Publish")!);
    expect(sentTo("publish")).toMatchObject([
      { input: { agreed: { starts: 0, deletesAddress: false, isMoreUnread: false } } },
    ]);
  });

  it("says what will run and what is lost, then publishes once for two taps", async () => {
    using screen = one();
    expect(screen.page.textContent).toContain("Otherwise, publish it again.");
    expect(screen.page.textContent).not.toContain("Run now");
    await tap(screen.button("Publish"), 2);
    const { button, sheet, text } = opened(screen);
    expect(text()).toMatch(/Every day at 9:00 AM[^]*What came in meanwhile will start nothing\./);
    expect(sentTo("read")).toHaveLength(1);
    expect(sentTo("publish")).toEqual([]);
    await tap(button("Publish")!, 2);
    expect(sentTo("publish")).toEqual([
      { what: "publish", input: { id: "a-1", baseVersion: 1, revision: 1 } },
    ]);
    expect(sheet()).toBeNull();
    expect(screen.page.textContent).not.toContain("This automation cannot start");
    expect(screen.page.textContent).toContain("Run now");
  });

  it("shows what each step of the draft will write, and that it may never have run", async () => {
    const issue = [{ ref: { step: "trigger", path: ["url"] } }] as const;
    server.answers["read"] = unreadable({
      trigger: { type: "issueOpened", project: "shop" },
      steps: [
        // Reached by nothing: it never runs.
        { id: "lost", title: "", type: "notify", message: [{ text: "Never sent" }] },
        { id: "tell", title: "", type: "notify", message: [{ text: "It was refused." }] },
        { id: "ok", title: "", type: "approval", question: [{ text: "Move it?" }] },
        {
          id: "say",
          title: "Say thanks",
          type: "issue",
          action: "comment",
          project: "shop",
          issue,
          body: [{ text: "The new text,\non two lines." }],
        },
        { id: "move", title: "", type: "issue", action: "setState", issue, state: "Todo" },
        { id: "bot", title: "", type: "bot", bot: "juno", brief: [{ text: "Fix it for real" }] },
      ],
      links: [
        { from: "trigger", to: "say" },
        { from: "say", to: "move" },
        { from: "move", to: "bot" },
        { from: "bot", to: "ok" },
        { from: "ok", to: "tell", branch: "no" },
      ],
    });
    using screen = one();
    await tap(screen.button("Publish"));
    const { text } = opened(screen);
    expect(text()).toContain("The version that was running can no longer be read.");
    expect(text()).toContain("it may hold changes you have not published yet");
    const told = [
      "Comments on the issue",
      "The new text,\non two lines.",
      "Moves the issue to Todo",
      "Fix it for real",
      "Move it?",
      "maybe: Message in your inbox",
      "It was refused.",
    ].map((each) => text().indexOf(each));
    expect(told).not.toContain(-1);
    expect(told).toEqual([...told].sort((left, right) => left - right));
    expect(text()).not.toContain("Never sent");
    expect(sentTo("publish")).toEqual([]);
  });

  it.each<[string, Graph["trigger"], boolean, string | null]>([
    ["a call no longer starts it", DAILY.trigger, false, "because a call no longer starts it"],
    ["its calls are not signed", { type: "webhook" }, false, "because calls are no longer signed"],
    ["its calls are signed", { type: "webhook", verifySignature: true }, false, null],
    ["unsigned calls are allowed", { type: "webhook" }, true, null],
  ])(
    "says whether its address closes to the Internet when %s",
    async (_, trigger, allowsUnsigned, told) => {
      server.answers["read"] = unreadable(
        { ...DAILY, trigger },
        { internet: { isOpen: true, allowsUnsigned } },
      );
      using screen = one();
      await tap(screen.button("Publish"));
      const { text } = opened(screen);
      expect(text()).toContain("The version that was running can no longer be read.");
      if (told === null) expect(text()).not.toContain("closes to the Internet");
      else expect(text()).toContain(told);
    },
  );

  it("publishes nothing without a yes", async () => {
    using screen = one();
    await tap(screen.button("Publish"));
    const { button, sheet } = opened(screen);
    await tap(button("Cancel")!);
    expect(sheet()).toBeNull();
    expect(sentTo("publish")).toEqual([]);
    expect(screen.button("Publish").disabled).toBe(false);
  });

  it("publishes nothing when the computer did it already", async () => {
    server.answers["list"] = read(automation({ publishedVersion: 2, updatedAt: NOW_ISO }));
    using screen = one();
    await tap(screen.button("Publish"));
    expect(server.alert).not.toHaveBeenCalled();
    expect(opened(screen).sheet()).toBeNull();
    expect(sentTo("publish")).toEqual([]);
    expect(screen.page.textContent).not.toContain("This automation cannot start");
  });

  it("does not say it was published when no answer came, then looks before it asks again", async () => {
    server.answers["publish"] = () => AsyncResult.failure(Cause.fail(new Error("cut")));
    using screen = one();
    await tap(screen.button("Publish"));
    const { button, sheet, text } = opened(screen);
    await tap(button("Publish")!);
    expect(text()).toContain("No answer came: it may have been published.");
    expect(button("Publish")).toBeUndefined();
    expect(server.refresh).toHaveBeenCalled();
    await tap(button("Close")!);
    expect(screen.page.textContent).toContain("This automation cannot start");
    server.answers["list"] = read(automation({ publishedVersion: 2, updatedAt: NOW_ISO }));
    await tap(screen.button("Publish"));
    expect(sheet()).toBeNull();
    expect(sentTo("publish")).toHaveLength(1);
  });

  it("does not say it was not published when the server failed to save what comes after", async () => {
    server.answers["publish"] = () =>
      AsyncResult.failure(
        Cause.fail(new AutomationStorageError({ operation: "write", cause: "disk" })),
      );
    using screen = one();
    await tap(screen.button("Publish"));
    const { button, text } = opened(screen);
    await tap(button("Publish")!);
    expect(text()).toContain("It may have been published");
    expect(text()).not.toContain("It was not published");
    expect(button("Publish")).toBeUndefined();
    expect(server.refresh).toHaveBeenCalled();
  });

  it("publishes nothing when its address was opened meanwhile, and says it would close", async () => {
    using screen = one();
    await tap(screen.button("Publish"));
    const { button, text } = opened(screen);
    expect(text()).not.toContain("closes to the Internet");
    server.answers["read"] = unreadable(DAILY, {
      internet: { isOpen: true, allowsUnsigned: false },
    });
    await tap(button("Publish")!);
    expect(sentTo("publish")).toEqual([]);
    expect(text()).toContain("who can call its address changed meanwhile");
    expect(text()).toContain("Its address closes to the Internet");
    await tap(button("Publish")!);
    expect(sentTo("publish")).toHaveLength(1);
  });

  it.each(["read", "publish"])(
    "says it was deleted meanwhile, and offers no more to publish it: %s",
    async (method) => {
      using screen = one();
      await tap(screen.button("Publish"));
      const { button, sheet, text } = opened(screen);
      server.answers[method] = () =>
        AsyncResult.failure(
          Cause.fail(new AutomationNotFoundError({ id: AutomationId.make("a-1") })),
        );
      await tap(button("Publish")!);
      expect(text()).toContain("This automation was deleted.");
      expect(button("Publish")).toBeUndefined();
      // The list is read again once this was read: the automation leaves it, and its sheet with it.
      expect(server.refresh).not.toHaveBeenCalled();
      await tap(button("Close")!);
      expect(sheet()).toBeNull();
      expect(server.refresh).toHaveBeenCalled();
    },
  );

  it("publishes nothing when its address could not be read again", async () => {
    using screen = one();
    await tap(screen.button("Publish"));
    const { button, text } = opened(screen);
    server.answers["read"] = () => AsyncResult.failure(Cause.fail(new Error("cut")));
    await tap(button("Publish")!);
    expect(sentTo("publish")).toEqual([]);
    expect(text()).toContain("It was not published");
    expect(button("Publish")?.disabled).toBe(false);
  });

  it("does not publish what was changed meanwhile", async () => {
    server.answers["publish"] = () =>
      AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "draft" })));
    using screen = one();
    await tap(screen.button("Publish"));
    const { button, text } = opened(screen);
    await tap(button("Publish")!);
    expect(text()).toContain("It was not published: it was changed or published meanwhile.");
    expect(button("Publish")).toBeUndefined();
  });

  it("leaves a part it cannot show to the computer", async () => {
    server.answers["read"] = unreadable({
      ...DAILY,
      steps: [{ id: "odd", title: "", type: "issue", action: "archive" }],
      links: [{ from: "trigger", to: "odd" }],
    });
    using screen = one();
    await tap(screen.button("Publish"));
    expect(server.alert.mock.calls[0]?.[1]).toContain("one this version cannot show");
    expect(opened(screen).sheet()).toBeNull();
  });

  // Defensive: today's server never gives the version that ran with `cannotStart: "publish"`.
  it("leaves changes that never ran to the computer, should a server still read its version", async () => {
    server.answers["read"] = unreadable(DAILY, {
      published: { ...DAILY, trigger: { type: "manual" } },
    });
    using screen = one();
    await tap(screen.button("Publish"));
    expect(server.alert.mock.calls[0]?.[1]).toContain("Its draft holds changes");
    expect(sentTo("publish")).toEqual([]);
  });

  it("is offered in the list too", async () => {
    using screen = list();
    expect(screen.page.textContent).toContain("Cannot start");
    await tap(screen.button("Publish"), 2);
    await tap(opened(screen).button("Publish")!, 2);
    expect(sentTo("publish")).toHaveLength(1);
    expect(server.refresh).toHaveBeenCalled();
  });
});

describe("pausing and turning back on", () => {
  const now = at(26, 9, 41);
  const read =
    (...automations: ReadonlyArray<AutomationSummary>) =>
    () =>
      AsyncResult.success({ services: {}, automations });
  const answered = (over: Partial<Automation>) => () =>
    AsyncResult.success(single({ updatedAt: now, ...over }));
  const off = (over: Partial<AutomationSummary> = {}) =>
    automation({ enabled: false, nextRunAt: null, pausedAt: at(25, 18, 20), ...over });

  it("pauses once for two taps, and keeps what it knew of its last run", async () => {
    const lastRun = { status: "completed", startedAt: at(26, 9), endedAt: at(26, 9), detail: null };
    server.machines = [listed([automation({ lastRun })])];
    server.answers = {
      list: read(automation({ lastRun })),
      setEnabled: answered({ enabled: false }),
    };
    using screen = one();
    await tap(screen.toggle(), 2);
    expect(server.sent.map((each) => each.what)).toEqual(["list", "setEnabled"]);
    expect(server.sent[1]?.input).toEqual({ id: "a-1", enabled: false });
    expect(screen.toggle().textContent).toBe("Paused | Paused");
    expect(server.alert).not.toHaveBeenCalled();
  });

  it("says who paused it when it was still making the starts it kept", async () => {
    const releasing = automation({ heldStarts: 3, releasing: { perHour: 20 } });
    server.machines = [listed([releasing])];
    server.answers = { list: read(releasing), setEnabled: answered({ enabled: false }) };
    using screen = one();
    await tap(screen.toggle());
    expect(screen.page.textContent).toContain("It is paused. 3 starts are waiting.");
    expect(screen.page.textContent).not.toContain("Too many starts");
  });

  it("does not say it has not run yet of one that ran, once turned on", async () => {
    const lastRun = { status: "completed", startedAt: at(24, 9), endedAt: at(24, 9), detail: null };
    server.machines = [listed([off({ lastRun })])];
    server.answers = { list: read(off({ lastRun })), setEnabled: answered({ enabled: true }) };
    using screen = one();
    await tap(screen.toggle());
    expect(server.sent[1]?.input).toEqual({ id: "a-1", enabled: true });
    expect(screen.toggle().textContent).toContain("Active");
    expect(screen.toggle().textContent).toContain("finished");
  });

  it("no longer says that a time was missed once it is turned on", async () => {
    const lastRun = { status: "completed", startedAt: at(24, 9), endedAt: at(24, 9), detail: null };
    const missed = off({ lastRun, missedWhileOff: true });
    server.machines = [listed([missed])];
    server.answers = { list: read(missed), setEnabled: answered({ enabled: true }) };
    using screen = one();
    await tap(screen.toggle());
    expect(screen.toggle().textContent).toContain("Active");
    expect(screen.page.textContent).toContain("finished");
    expect(screen.page.textContent).not.toContain("was missed");
  });

  it("shows what the server answered over a list that came meanwhile, then a newer list", async () => {
    let answer = (_: Answer) => {};
    server.machines = [listed([automation()])];
    server.answers = {
      list: read(automation()),
      setEnabled: () => new Promise<Answer>((resolve) => (answer = resolve)),
    };
    using screen = one();
    await tap(screen.toggle());
    server.machines = [listed([automation()])];
    screen.render();
    await act(async () => answer(answered({ enabled: false })()));
    expect(screen.toggle().textContent).toContain("Paused");
    server.machines = [listed([automation({ updatedAt: at(26, 9, 42) })])];
    screen.render();
    expect(screen.toggle().textContent).toContain("Active");
  });

  it("does not say it is paused before the server answers", async () => {
    let answer = (_: Answer) => {};
    server.machines = [listed([automation()])];
    server.answers = {
      list: read(automation()),
      setEnabled: () => new Promise<Answer>((resolve) => (answer = resolve)),
    };
    using screen = one();
    await tap(screen.toggle());
    expect(screen.toggle().textContent).toContain("Active");
    expect(screen.toggle().disabled).toBe(true);
    await act(async () => answer(AsyncResult.failure(Cause.interrupt())));
    expect(screen.toggle().textContent).toContain("Active");
    expect(screen.toggle().getAttribute("aria-checked")).toBe("true");
    // It may have been done all the same: nothing says it was not, and the list is read again.
    expect(server.alert).toHaveBeenCalledWith(
      automation().name,
      "The connection dropped before this finished.",
    );
    expect(server.refresh).toHaveBeenCalled();
  });

  it("writes nothing when it cannot read what is kept, or when it is gone", async () => {
    server.machines = [listed([off()])];
    server.answers = { list: () => AsyncResult.failure(Cause.interrupt()) };
    using screen = one();
    await tap(screen.toggle());
    expect(server.alert).toHaveBeenLastCalledWith(
      "It could not be turned on",
      "The connection dropped before this finished.",
    );
    server.answers = { list: read(automation({ id: AutomationId.make("a-2") })) };
    await tap(screen.toggle());
    expect(server.alert).toHaveBeenLastCalledWith(
      "It could not be turned on",
      "This automation was deleted.",
    );
    expect(server.sent.map((each) => each.what)).toEqual(["list", "list"]);
  });

  it("writes nothing when the computer did it already", async () => {
    server.machines = [listed([automation()])];
    server.answers = { list: read(off({ updatedAt: now })) };
    using screen = one();
    await tap(screen.toggle());
    expect(server.sent.map((each) => each.what)).toEqual(["list"]);
    expect(screen.toggle().textContent).toContain("Paused");
  });

  it("asks what becomes of the starts it kept, even those this phone did not know of", async () => {
    server.machines = [listed([off()])];
    server.answers = {
      list: read(off({ heldStarts: 3 })),
      setEnabled: answered({ enabled: true }),
    };
    type Choice = { readonly text: string; readonly onPress: () => void };
    const choose = async (text: string) => {
      server.sent.length = 0;
      server.alert.mockClear();
      server.alert.mockImplementation((_title, _text, buttons: ReadonlyArray<Choice>) =>
        buttons.find((each) => each.text === text)?.onPress(),
      );
      using screen = one();
      await tap(screen.toggle());
      return server.sent.filter(({ what }) => what === "setEnabled").map((each) => each.input);
    };
    expect(await choose("Turn it on without them")).toEqual([
      { id: "a-1", enabled: true, held: "drop" },
    ]);
    expect(server.alert.mock.calls[0]?.[1]).toBe(
      "Too many starts in an hour: it was paused. 3 starts are waiting.",
    );
    // Android fills the last button: it is one of the two choices.
    const buttons: ReadonlyArray<Choice> = server.alert.mock.calls[0]?.[2];
    expect(buttons.map((each) => each.text)).toEqual([
      "Cancel",
      "Turn it on without them",
      "Turn it on and start them",
    ]);
    expect(await choose("Turn it on and start them")).toEqual([
      { id: "a-1", enabled: true, held: "start" },
    ]);
    expect(await choose("Cancel")).toEqual([]);
    // Turned on from the computer while the question was up: its starts are not dropped here.
    let reads = 0;
    server.answers["list"] = () =>
      read((reads += 1) === 1 ? off({ heldStarts: 3 }) : automation({ updatedAt: now }))();
    expect(await choose("Turn it on without them")).toEqual([]);
  });

  it("asks again when more starts came while the question was up", async () => {
    server.machines = [listed([off({ heldStarts: 3 })])];
    let reads = 0;
    server.answers = {
      list: () => read(off({ heldStarts: (reads += 1) === 1 ? 3 : 5 }))(),
      setEnabled: answered({ enabled: true }),
    };
    const asked: Array<string> = [];
    server.alert.mockImplementation(
      (_title, text, buttons: ReadonlyArray<{ text: string; onPress: () => void }>) => {
        asked.push(text);
        // Nothing is dropped before the owner was told of all of it.
        expect(server.sent.some(({ what }) => what === "setEnabled")).toBe(false);
        buttons.find((each) => each.text === "Turn it on without them")?.onPress();
      },
    );
    using screen = one();
    await tap(screen.toggle());
    expect(asked).toEqual([
      "Too many starts in an hour: it was paused. 3 starts are waiting.",
      "Too many starts in an hour: it was paused. 5 starts are waiting.",
    ]);
    expect(server.sent.filter(({ what }) => what === "setEnabled")).toHaveLength(1);
  });

  it("does not say of one just paused that it is not watching yet", async () => {
    const blind = automation({ trigger: "issueOpened", nextRunAt: null, watching: false });
    server.machines = [listed([blind])];
    server.answers = { list: read(blind), setEnabled: answered({ enabled: false }) };
    using screen = one();
    expect(screen.page.textContent).toContain("Not watching yet");
    await tap(screen.toggle());
    expect(screen.toggle().textContent).toBe("Paused | Paused");
    expect(screen.page.textContent).not.toContain("Not watching yet");
  });

  it("says that it keeps all it can before how its last run went", () => {
    server.machines = [
      listed([
        automation({
          trigger: "issueOpened",
          heldStarts: 100,
          heldFull: true,
          lastRun: {
            status: "stopped",
            startedAt: at(26, 8),
            endedAt: at(26, 8),
            detail: null,
            runId: "run-1",
          },
        }),
      ]),
    ];
    using screen = one();
    expect(screen.page.textContent).toContain(
      "100 starts are waiting, which is the most it keeps.",
    );
    expect(screen.page.textContent).not.toContain("its last run stopped");
  });

  it("says that the last planned time was missed, whatever the run before it did", () => {
    for (const status of ["completed", "unfinished"]) {
      const lastRun = { status, startedAt: at(26, 9), endedAt: at(26, 9), detail: null };
      server.machines = [listed([automation({ lastRun, missedWhileOff: true })])];
      using screen = list();
      expect(screen.page.textContent).toContain("The last planned time was missed: Yunoo was off");
      expect(screen.page.textContent).not.toMatch(/a step failed|did not finish|: finished/);
    }
  });

  it("says that a prompt was sent and its agent did not finish, with its run", async () => {
    const lastRun = {
      status: "unfinished",
      startedAt: at(26, 9),
      endedAt: at(26, 9),
      detail: "The provider's own words",
      runId: "run-1",
    };
    server.machines = [listed([automation({ lastRun, heldStarts: 3 })])];
    {
      using screen = list();
      expect(screen.page.textContent).toMatch(/Prompt sent .+, but the agent did not finish/);
      expect(screen.page.textContent).not.toContain("own words");
    }
    using screen = one();
    expect(screen.page.textContent).toContain(
      "Its last prompt was sent, but the agent did not finish.",
    );
    expect(screen.page.textContent).not.toContain("a step failed");
    await tap(screen.button("See the run"));
    expect(server.navigate).toHaveBeenCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: "a-1",
      runId: "run-1",
    });
  });

  it.each([
    [undefined, "It cannot run like this yet."],
    ["past", "The time it was to run has passed. Choose one to come."],
    ["access", "Your organization does not allow the access this scheduled task has."],
  ])("says that it cannot run like this: %s", async (detail, said) => {
    const problems =
      detail === undefined
        ? []
        : [{ code: "taskRefused", step: "trigger", detail, message: "In English" }];
    server.machines = [listed([off()])];
    server.answers = {
      list: read(off()),
      setEnabled: () => AsyncResult.failure(Cause.fail(new AutomationGraphError({ problems }))),
    };
    using screen = one();
    await tap(screen.toggle());
    expect(server.alert).toHaveBeenCalledWith("It could not be turned on", said);
    expect(screen.toggle().textContent).toContain("Paused");
  });

  it("cannot be switched without the right to, nor while its machine is away", () => {
    server.machines = [listed([automation()])];
    server.mayWrite = false;
    using readOnly = one();
    expect(readOnly.toggle().disabled).toBe(true);
    server.mayWrite = true;
    server.machines = [listed([automation()], { isAway: true })];
    using away = one();
    expect(away.toggle().disabled).toBe(true);
  });
});

describe("one automation", () => {
  // Decoded as it comes: a line the server never sends does not pass.
  const entry = Schema.decodeUnknownSync(AutomationHistoryEntry);
  const event = (id: string, about: { readonly code: string } | undefined, reason = "In English") =>
    entry({
      kind: "event",
      id,
      event: {
        id,
        kind: "skipped",
        reason,
        count: 1,
        firstAt: at(25, 9),
        lastAt: at(25, 9),
        ...(about === undefined ? {} : { about }),
      },
    });
  const run = (over: object) =>
    entry({
      kind: "run",
      runId: "run-1",
      version: 1,
      status: "completed",
      startedAt: at(26, 9),
      endedAt: at(26, 9, 1),
      resumesAt: null,
      did: [
        { step: "say", type: "issue", action: "comment", count: 1 },
        { step: "tell", type: "notify", count: 1 },
      ],
      detail: null,
      ...over,
    });

  it("says when it runs next and what starts it", () => {
    server.machines = [listed([automation()])];
    server.detail = single();
    using screen = one();
    expect(screen.toggle().textContent).toBe("Active | Next time tomorrow at 9:00 AM");
    expect(screen.page.textContent).toContain("Every day at 9:00 AM | Paris time");
  });

  it("reads a trigger and a state of a newer version as such", () => {
    server.machines = [
      listed([
        automation({
          nextRunAt: null,
          lastRun: { status: "dreaming", startedAt: at(26, 9), endedAt: null, detail: null },
        }),
      ]),
    ];
    server.detail = single(
      {},
      { ...DAILY, trigger: { type: "unsupported", original: { type: "tide" } } },
    );
    using screen = one();
    expect(screen.toggle().textContent).toContain("In a state this version of Yunoo does not know");
    expect(screen.page.textContent).toContain("A trigger of a newer version");
  });

  it("tells the history day by day, and opens a run", async () => {
    server.machines = [listed([automation()])];
    server.history = {
      entries: [run({}), event("e-1", { code: "skippedWhileOff" })],
      next: null,
    };
    using screen = one();
    const text = screen.page.textContent ?? "";
    expect(text.indexOf("Today")).toBeLessThan(text.indexOf("Yesterday"));
    expect(text).toContain("Comment posted, message sent");
    expect(text).toContain("Not started, Yunoo was off at that time");
    const line = screen.page.querySelector<HTMLButtonElement>("[aria-label^='Finished, Comment']")!;
    await tap(line);
    expect(server.navigate).toHaveBeenCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: "a-1",
      runId: "run-1",
    });
  });

  it("says why its address was closed, and that a reason is unknown", () => {
    server.machines = [listed([automation()])];
    server.history = {
      entries: [
        event("e-1", { code: "closedCopied" }),
        event("e-2", { code: "fromTheFuture" }),
        event("e-3", undefined, "Told by an older server"),
      ],
      next: null,
    };
    using screen = one();
    expect(screen.page.textContent).toContain(
      "Its address was closed to the Internet: Yunoo could not tell that you opened it here",
    );
    expect(screen.page.textContent).toContain(
      "No run started, for a reason this version of Yunoo does not know",
    );
    expect(screen.page.textContent).toContain("Told by an older server");
  });

  it("says that it is gone", () => {
    server.machines = [listed([])];
    using screen = one();
    expect(screen.page.textContent).toContain("This automation is not here");
  });
});

const ran = (over: Partial<WorkflowRun>): WorkflowRun => ({
  runId: "r1",
  workflow: "publication",
  version: 1,
  title: "Notes 0.6",
  status: "completed",
  startedAt: at(26, 9),
  updatedAt: at(26, 9, 5),
  endedAt: at(26, 9, 5),
  resumesAt: null,
  detail: null,
  result: null,
  pauses: 0,
  parentRunId: null,
  parentStep: null,
  retired: false,
  ...over,
});
const waiting = ran({ status: "waiting", endedAt: null });
const snapshot = (over: Partial<WorkflowRunsSnapshot> = {}): WorkflowRunsSnapshot => ({
  workflows: [{ name: "publication", version: 1, triggers: [] }],
  runs: [],
  questions: [],
  ...over,
});
const asks = (runId: string): WorkflowRunsSnapshot["questions"][number] => ({
  runId,
  name: "ok",
  request: { title: "Publish?" },
  askedAt: at(26, 9, 1),
  thread: null,
});
const allowed = (from: WorkflowRunsSnapshot, hasFileProblem = false): MachineCodeWorkflows => ({
  kind: "allowed",
  from: {
    environmentId: MAC,
    workflows: codeWorkflows(from),
    state: "read",
    hasFileProblem,
    hasLatestRuns: true,
    hasFilesReview: true,
  },
});

const VPS = EnvironmentId.make("vps");
const bot = (name: string) => ({
  id: BotId.make(name.toLowerCase()),
  name,
  role: "",
  picture: { kind: "yunoo" as const, color: "#e9e4da" as const, accessory: "beret" as const },
  projects: [],
  updatedAt: at(1, 9),
});

describe("grouped by bot", () => {
  const COLETTE = { stepBots: [{ bot: "colette" }], steps: ["bot" as const] };
  const own = (id: string, name: string, over: Partial<AutomationSummary> = {}) =>
    automation({ id: AutomationId.make(id), name, ...over });
  const headings = (page: HTMLElement) =>
    [...page.querySelectorAll("button")]
      .map((each) => each.getAttribute("aria-label") ?? "")
      .filter((label) => /\d automations?$/u.test(label));
  const rows = (page: HTMLElement) =>
    [...page.querySelectorAll("button")]
      .map((each) => each.getAttribute("aria-label") ?? "")
      .filter((label) => label !== "" && !/\d automations?$/u.test(label));
  const heading = (page: HTMLElement, name: string) =>
    page.querySelector<HTMLElement>(`[aria-label^="${name},"]`)!;

  beforeEach(() => {
    server.known = {
      entries: [
        { environmentId: MAC, bot: bot("Marin") },
        { environmentId: MAC, bot: bot("Colette") },
        { environmentId: VPS, bot: bot("Odile") },
      ],
      read: [MAC, VPS],
    };
  });

  it("follows the owner's order, with the deleted bots and those without a bot last", () => {
    server.machines = [
      listed([
        own("a-1", "Backup", { stepBots: [] }),
        own("a-2", "Old report", { stepBots: [{ bot: "gone" }] }),
        own("a-3", "Colette: weekly report", COLETTE),
        own("a-4", "Sort issues", { stepBots: [{ bot: "marin" }, { bot: "colette" }] }),
      ]),
    ];
    using screen = list();
    expect(headings(screen.page)).toEqual([
      "Marin, 1 automation",
      "Colette, 1 automation",
      "Deleted bot, 1 automation",
      "No bot, 1 automation",
    ]);
    // Without the name of the bot, which a screen reader still says with the automation.
    expect(screen.page.textContent).toContain("Weekly report");
    expect(screen.page.textContent).not.toContain("Colette: weekly report");
    expect(rows(screen.page)[1]).toMatch(/^Colette: weekly report, Active, /u);
    expect(screen.page.textContent).toContain(" · with Colette");
    expect(rows(screen.page)[0]).toMatch(/with Colette$/u);
  });

  it("is a plain list while no server says which bots an automation has", () => {
    server.machines = [listed([own("a-1", "Colette: weekly report", { steps: ["bot"] })])];
    using screen = list();
    expect(headings(screen.page)).toEqual([]);
    expect(screen.page.textContent).toContain("Colette: weekly report");
    expect(screen.page.textContent).not.toContain("Other automations");
  });

  it("folds a bot under one machine, still when the screen opens again or shows less", async () => {
    server.machines = [
      listed([own("a-1", "Sort issues", COLETTE)]),
      {
        ...listed([
          own("a-2", "Read the mail", { stepBots: [{ bot: "colette", environment: MAC }] }),
        ]),
        environmentId: VPS,
      },
    ];
    {
      using screen = list();
      await tap(heading(screen.page, "Colette"));
      expect(screen.page.textContent).not.toContain("Sort issues");
      expect(screen.page.textContent).toContain("Read the mail");
    }
    using screen = list();
    expect(screen.page.textContent).not.toContain("Sort issues");
    await tap(screen.button("Tab Active"));
    expect(screen.page.textContent).not.toContain("Sort issues");
    await tap(heading(screen.page, "Colette"));
    expect(screen.page.textContent).toContain("Sort issues");
  });

  it("says where a bot of another machine lives, and what keeps it from there", () => {
    server.machines = [
      listed([own("a-1", "Read the mail", { stepBots: [{ bot: "odile", environment: VPS }] })]),
    ];
    const said = (link: typeof server.link) => {
      server.link = link;
      using screen = list();
      return headings(screen.page)[0];
    };
    expect(said({ name: "Studio", trouble: null })).toBe("Odile, on Studio, 1 automation");
    expect(said({ name: null, trouble: null })).toBe("Odile, On another machine, 1 automation");
    expect(said({ name: "Studio", trouble: "off" })).toBe("Odile, Studio is off, 1 automation");
    expect(said({ name: null, trouble: "unlinked" })).toBe(
      "Odile, Its machine is not linked, 1 automation",
    );
  });

  it("puts the workflows written in code with those without a bot, and says what they wait for", () => {
    server.machines = [listed([own("a-1", "Sort issues", COLETTE)])];
    server.code = allowed(snapshot());
    {
      using screen = list();
      expect(headings(screen.page)).toEqual(["Colette, 1 automation", "No bot, 1 automation"]);
    }
    server.folded.add("mac\nnone");
    server.code = allowed(snapshot({ runs: [waiting], questions: [asks("r1")] }));
    using screen = list();
    expect(screen.page.textContent).not.toContain("written in code");
    expect(headings(screen.page)[1]).toBe("No bot, Waiting for your answer, 1 automation");
  });

  /** A run of the automation `a-1`, by the hour it started at. */
  const runOf = (runId: string, hour: number, over: Partial<WorkflowRun>) =>
    ran({ runId, workflow: "automation:a-1", startedAt: at(26, hour), endedAt: null, ...over });
  const waitsFor = (
    runs: ReadonlyArray<WorkflowRun>,
    items: ReadonlyArray<AutomationInboxItem> = [],
  ): AutomationWaits => ({
    inbox: items.map((item) => ({ environmentId: MAC, item })),
    runs: new Map([[MAC, heldAutomationRuns(runs)]]),
  });
  const item = {
    id: "i-1",
    automationId: AutomationId.make("a-1"),
    automationName: "Sort issues",
    runId: "old",
    step: "close",
    createdAt: at(26, 8),
  };
  const approval: AutomationInboxItem = {
    ...item,
    kind: "approval",
    question: "Close it?",
    approveLabel: "Yes",
    refuseLabel: "No",
    deadline: null,
    outcome: null,
    doneAt: null,
  };
  const older: ReadonlyArray<
    [string, WorkflowRun, ReadonlyArray<AutomationInboxItem>, string, string]
  > = [
    [
      "asks in its thread",
      runOf("old", 8, { status: "waiting", detail: "asks study" }),
      [],
      "Colette is waiting for your answer",
      "Waiting for your answer",
    ],
    [
      "waits for an approval",
      runOf("old", 8, { status: "waiting", detail: "ok" }),
      [approval],
      "Waits for your approval, in a bot's words: Close it?",
      "Waiting for your answer",
    ],
    [
      "is blocked on a step",
      runOf("old", 8, { status: "paused" }),
      [],
      "Colette could not finish",
      "Failed",
    ],
  ];
  const newer: ReadonlyArray<[string, Partial<WorkflowRun>]> = [
    ["queued", { status: "waiting", detail: "queue automation:a-1" }],
    ["at work", { status: "running" }],
    ["over", { status: "completed", endedAt: at(26, 9, 5) }],
  ];
  it.each(
    older.flatMap(([name, ...left]) =>
      newer.map(([newerName, over]) => [name, newerName, over, ...left] as const),
    ),
  )(
    "says that a run %s, and a tap opens it though a newer one is %s",
    async (_case, _newer, over, run, items, line, call) => {
      const last = runOf("new", 9, over);
      server.waits = waitsFor([last, run], items);
      if (items.length > 0) {
        server.approvals = {
          "a-1": [{ ...item, asked: { title: "Close it?", titleFrom: "bot", body: [] } }],
        };
      }
      server.machines = [listed([own("a-1", "Sort issues", { ...COLETTE, lastRun: last })])];
      using screen = list();
      expect(headings(screen.page)).toEqual(["Colette, 1 automation"]);
      await tap(screen.page.querySelector<HTMLElement>(`[aria-label*="${line}"]`)!);
      expect(server.navigate).toHaveBeenLastCalledWith("AutomationRun", {
        environmentId: "mac",
        automationId: "a-1",
        runId: "old",
      });
      // The row leads to the run, so the automation has a button.
      await tap(screen.button("See the automation"));
      expect(server.navigate).toHaveBeenLastCalledWith("Automation", {
        environmentId: "mac",
        automationId: "a-1",
      });
      await tap(heading(screen.page, "Colette"));
      expect(headings(screen.page)).toEqual([`Colette, ${call}, 1 automation`]);
    },
  );

  it("keeps what mends an automation while a run of it waits, with a button to that run", async () => {
    server.waits = waitsFor([runOf("old", 8, { status: "waiting", detail: "asks study" })]);
    server.machines = [listed([own("a-1", "Sort issues", { ...COLETTE, cannotStart: "publish" })])];
    using screen = list();
    expect(screen.page.textContent).toContain("Publish it again");
    expect(screen.page.textContent).not.toContain("is waiting for your answer");
    await tap(screen.button("See the run"));
    expect(server.navigate).toHaveBeenLastCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: "a-1",
      runId: "old",
    });
    await tap(screen.page.querySelector<HTMLElement>("[aria-label^='Sort issues,']")!);
    expect(server.navigate).toHaveBeenLastCalledWith("Automation", {
      environmentId: "mac",
      automationId: "a-1",
    });
  });
});

describe("the workflows written in code", () => {
  beforeEach(() => {
    server.machines = [listed([])];
  });

  it("are among the automations, and open on their history", async () => {
    server.code = allowed(snapshot());
    using screen = list();
    expect(screen.page.textContent).toContain("written in code");
    expect(screen.page.textContent).toContain("Has not run yet");
    expect(screen.page.textContent).not.toContain("Nothing runs yet");
    await tap(screen.page.querySelector<HTMLElement>("[aria-label^='publication,']")!);
    expect(server.navigate).toHaveBeenCalledWith("CodeWorkflow", {
      environmentId: "mac",
      workflow: "publication",
    });
    // Nothing pauses one: it is never among what is paused.
    await tap(screen.button("Tab Paused"));
    expect(screen.page.textContent).not.toContain("publication");
    expect(screen.page.textContent).toContain("No automation matches.");
  });

  it("leave open whether something runs until they are read", async () => {
    const code = allowed(snapshot());
    if (code.kind !== "allowed") throw new Error("They are allowed.");
    const untold = (state: "loading" | "unread") =>
      ({ kind: "allowed", from: { ...code.from, workflows: [], state } }) as const;
    server.code = untold("loading");
    {
      using screen = list();
      expect(screen.page.textContent).not.toMatch(/Nothing runs yet|No automation matches/);
      await tap(screen.button("Tab Paused"));
      expect(screen.page.textContent).toContain("No automation matches.");
    }
    server.code = untold("unread");
    using screen = list();
    expect(screen.page.textContent).toContain("could not be read");
    expect(screen.page.textContent).not.toContain("Nothing runs yet");
    await tap(screen.button("Tab Active"));
    expect(screen.page.textContent).toContain("No automation matches.");
  });

  it("lead to the run that asks, which can be one below", async () => {
    server.code = allowed(
      snapshot({
        runs: [waiting, { ...waiting, runId: "r2", workflow: "review", parentRunId: "r1" }],
        questions: [asks("r2")],
      }),
    );
    using screen = list();
    await tap(screen.button("Reply"));
    expect(server.navigate).toHaveBeenCalledWith("WorkflowRun", {
      environmentId: "mac",
      runId: "r2",
    });
  });

  it("offer no answer to who may not give one, nor for a run that only stopped", async () => {
    server.code = allowed(snapshot({ runs: [waiting], questions: [asks("r1")] }));
    server.mayWrite = false;
    {
      using screen = list();
      expect(screen.button("Reply")).toBeUndefined();
      expect(screen.button("See the run")).toBeDefined();
    }
    server.mayWrite = true;
    server.code = allowed(
      snapshot({ runs: [ran({ status: "paused", endedAt: null, detail: "Boom" })] }),
    );
    using screen = list();
    expect(screen.button("Reply")).toBeUndefined();
    await tap(screen.button("See the run"));
    expect(server.navigate).toHaveBeenCalledWith("WorkflowRun", {
      environmentId: "mac",
      runId: "r1",
    });
  });

  it("show with automations stopped too, and say when a file is wrong", () => {
    server.machines = [{ environmentId: MAC, label: "macbook", kind: "off" }];
    server.code = allowed(snapshot(), true);
    using screen = list();
    expect(screen.page.textContent).toContain("Automations are stopped");
    expect(screen.page.textContent).toContain("written in code");
    expect(screen.page.textContent).toContain(
      "Something is wrong with the workflow files on macbook.",
    );
  });

  it("wait to be allowed on a computer, where there is something to allow", () => {
    const files: WorkflowFilesReview = {
      isAllowed: false,
      offBy: null,
      directory: "/w",
      directoryLinksTo: null,
      single: false,
      files: [],
      unfinishedRuns: 0,
      digest: "d",
    };
    const said = (over: Partial<WorkflowFilesReview>) => {
      server.files = { ...files, ...over };
      using screen = list();
      return screen.page.textContent;
    };
    server.code = { kind: "stopped" };
    expect(said({})).not.toContain("workflow");
    expect(said({ unfinishedRuns: 2 })).toContain(
      "The workflow files are stopped until you allow them on a computer, with 2 unfinished runs.",
    );
    // A folder that cannot be read does not say that there is nothing in it.
    expect(said({ digest: null })).toContain(
      "The workflow files are stopped until you allow them on a computer.",
    );
    expect(said({ unfinishedRuns: 1, offBy: "Acme" })).toContain(
      "Acme keeps workflows off on macbook.",
    );
  });

  it("have a history, whose lines know what waits and open their run", async () => {
    server.live = snapshot({ runs: [waiting], questions: [asks("r1")] });
    server.ran = {
      entries: [waiting, ran({ runId: "r0", title: "Notes 0.5", startedAt: at(25, 9) })],
      next: null,
      skipped: 3,
    };
    using screen = mount(() => (
      <CodeWorkflowScreen route={{ params: { environmentId: "mac", workflow: "publication" } }} />
    ));
    expect(screen.page.textContent).toContain("Notes 0.6: Asks: Publish?");
    expect(screen.page.textContent).toContain("Yesterday");
    await tap(screen.page.querySelector<HTMLElement>("[aria-label*='Notes 0.5']")!);
    expect(server.navigate).toHaveBeenCalledWith("WorkflowRun", {
      environmentId: "mac",
      runId: "r0",
    });
    await tap(screen.button("Show 3 skipped"));
    expect(server.sent.at(-1)).toEqual({
      what: "history",
      input: { workflow: "publication", withSkipped: true },
    });
  });

  it("say on their own page who stopped them: a person allows them again, not an organization", () => {
    server.areFilesAllowed = false;
    const said = () => {
      using screen = mount(() => (
        <CodeWorkflowScreen route={{ params: { environmentId: "mac", workflow: "publication" } }} />
      ));
      return screen.page.textContent;
    };
    expect(said()).toContain("stopped until you allow them on a computer.");
    server.offBy = "Acme";
    expect(said()).toMatch(/Acme keeps workflows off on/);
    expect(said()).not.toContain("until you allow them");
  });
});

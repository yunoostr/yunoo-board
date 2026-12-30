import {
  type AutomationEvent,
  type AutomationHistoryEntry,
  automationHistoryPlace,
  type AutomationHistoryResult,
  type AutomationHistoryRun,
  type AutomationListResult,
  AutomationNotFoundError,
  AutomationRunError,
  AutomationStorageError,
  type AutomationRunSource,
  type AutomationStepToFix,
  type Bot,
  type EnvironmentId,
  type IssueTrackerConnectionList,
  ProjectId,
  WORKFLOW_RUN_CUT_OFF,
  WorkflowMovedOnError,
  WorkflowRequestError,
  type WorkflowRunDetail,
  type WorkflowRunsSnapshot,
  type WorkflowStep,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { NewDesignFrame } from "../../../test/newDesignFrame";
import { render, type Screen } from "../../../test/render";

const atelier: ReadonlyArray<EnvironmentProject> = [
  {
    id: ProjectId.make("p"),
    environmentId: "mac" as EnvironmentId,
    title: "Atelier",
    workspaceRoot: "/work/p",
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
  },
];

const server = vi.hoisted(() => ({
  source: null as AutomationRunSource | null,
  /** Set, the run is no longer there. */
  gone: false,
  isUnreadable: false,
  /** Set, its automation is no longer there. */
  deleted: false,
  detail: null as WorkflowRunDetail | null,
  /** What cannot be read of the run until it is asked for again. */
  unread: new Set<"source" | "steps">(),
  bots: [] as Array<{ readonly id: string; readonly name: string }>,
  /** Each page of the history by where it starts; the latest under "". */
  pages: {} as Record<string, AutomationHistoryResult>,
  /** The pages that cannot be read until they are asked for again. */
  unreadPages: new Set<string>(),
  /** The runs and the open questions of the live list. */
  live: null as Pick<WorkflowRunsSnapshot, "runs" | "questions"> | null,
  listeners: new Set<() => void>(),
  /** Whether the tracker's account works. */
  connected: false,
  /** What was asked of the server, and what it does then. */
  asked: [] as Array<{ readonly what: string; readonly input: object }>,
  onAsk: null as ((what: string) => void) | null,
  /** Refuses what is asked, finds the run gone from the pause it is asked about, or never answers. */
  refuse: false as boolean | "movedOn" | "lost",
  /** What the step the run is paused on was to write, and what is said of what is asked about it. */
  toFix: null as AutomationStepToFix | null,
  /** The projects whose issues were asked for. */
  searched: [] as Array<string>,
  mayFix: true,
  answers: {} as Record<string, object>,
  /** Holds every answer until it is over. */
  slow: null as Promise<void> | null,
}));

const setConnected = (connected: boolean) => {
  server.connected = connected;
  for (const listener of server.listeners) listener();
};

/** The run as its server gives it now, to whoever looks at it. */
const nowRan = (detail: WorkflowRunDetail) => {
  server.detail = detail;
  for (const listener of server.listeners) listener();
};

vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: (environmentId) => ({
    environmentId,
    bots: server.bots as unknown as ReadonlyArray<Bot>,
    loaded: true,
  }),
  useBotLayouts: () => [],
}));

vi.mock(import("~/state/linkedMachines"), () => ({ useLinkedMachines: () => new Map() }));

vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => atelier,
}));

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const { resumeWorkflowRun, cancelWorkflowRun } = actual.serverEnvironment;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      resumeWorkflowRun: { ...resumeWorkflowRun, permissionAtom: () => allowed },
      cancelWorkflowRun: { ...cancelWorkflowRun, permissionAtom: () => allowed },
    },
  };
});

vi.mock(import("~/state/automations"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { fixStep } = actual.automationEnvironment;
  return {
    ...actual,
    automationEnvironment: {
      ...actual.automationEnvironment,
      fixStep: { ...fixStep, permissionAtom: () => Atom.make(() => server.mayFix) },
    },
  };
});

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand:
    (command: { readonly label: string }) => async (call: { readonly input: object }) => {
      const what = command.label.split(":").at(-1) ?? "";
      server.asked.push({ what, input: call.input });
      const { refuse } = server;
      server.onAsk?.(what);
      if (refuse === "movedOn") {
        return AsyncResult.failure(Cause.fail(new WorkflowMovedOnError({})));
      }
      if (refuse === "lost") {
        return AsyncResult.failure(Cause.fail(new Error("The connection dropped")));
      }
      if (refuse) {
        return AsyncResult.failure(Cause.fail(new WorkflowRequestError({ message: "refused" })));
      }
      await server.slow;
      return AsyncResult.success(server.answers[what]);
    },
}));

vi.mock(import("~/state/query"), async (original) => {
  const real = await original();
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    server.listeners.add(listener);
    return () => server.listeners.delete(listener);
  };
  const useEnvironmentQuery: typeof real.useEnvironmentQuery = (atom, resolve) => {
    const detail = useSyncExternalStore(subscribe, () => server.detail);
    const live = useSyncExternalStore(subscribe, () => server.live);
    const pages = useSyncExternalStore(subscribe, () => server.pages);
    const unreadPages = useSyncExternalStore(subscribe, () => server.unreadPages);
    const connected = useSyncExternalStore(subscribe, () => server.connected);
    const view = real.useEnvironmentQuery(atom, resolve);
    const label = String(atom?.label?.[0] ?? "");
    const answer = (data: unknown) => ({ ...view, data: data as typeof view.data, error: null });
    const deleted = () => ({
      ...view,
      data: null,
      error: "deleted",
      failure: new AutomationNotFoundError({
        id: "a1" as AutomationNotFoundError["id"],
      }) as typeof view.failure,
    });
    if (label.includes("automations:history")) {
      if (server.deleted) return deleted();
      const before = /"before":"([^"]+)"/.exec(label)?.[1] ?? "";
      if (unreadPages.has(before)) {
        const refresh = () => {
          server.unreadPages = new Set();
          nowRan({ ...server.detail! });
        };
        return {
          ...view,
          data: null,
          error: "no answer",
          failure: null,
          isPending: false,
          refresh,
        };
      }
      return answer(pages[before] ?? null);
    }
    const unread = (what: "source" | "steps") => ({
      ...view,
      data: null,
      error: "no answer",
      failure: null,
      refresh: () => {
        server.unread.delete(what);
        nowRan(ran("completed", approved));
      },
    });
    if (label.includes("automations:step-to-fix")) return answer(server.toFix);
    if (label.includes("automations:names")) {
      return answer({ states: ["Triage", "Todo"], labels: null });
    }
    if (label.includes("issues:list")) {
      server.searched.push(/"projectId":"([^"]+)"/.exec(label)?.[1] ?? "");
      return answer({
        entries: [
          { displayKey: "VEL-58", title: "Export CSV sans lignes", url: OTHER.url },
          { displayKey: "VEL-59", title: "Panier", url: "https://linear.app/v/issue/VEL-59" },
        ],
      });
    }
    if (label.includes("automations:run")) {
      if (server.deleted) return deleted();
      if (server.unread.has("source")) return unread("source");
      if (server.isUnreadable) {
        const failure = new AutomationStorageError({
          operation: "read",
          cause: "steps",
          unreadable: true,
        });
        return { ...view, data: null, error: "no", failure: failure as typeof view.failure };
      }
      return server.gone
        ? {
            ...view,
            data: null,
            error: "gone",
            failure: new AutomationRunError({ problem: "gone" }) as typeof view.failure,
          }
        : answer(server.source);
    }
    if (label.includes("workflows:live")) return answer(live);
    if (label.includes("workflows:run")) {
      return server.unread.has("steps") ? unread("steps") : answer(detail);
    }
    if (label.includes("issue-trackers:connections")) {
      const linear = { tracker: "linear", displayName: "Linear" };
      return {
        ...answer({
          trackers: [
            { ...linear, connected: true, account: { login: "other" } },
            {
              ...linear,
              accountId: "second",
              connected: true,
              account: connected ? { login: "hugo" } : null,
            },
          ],
          bindings: { p: { tracker: "linear", accountId: "second", scope: "VEL" } },
        } as unknown as IssueTrackerConnectionList),
        dataUpdatedAt: Number.MAX_SAFE_INTEGER,
      };
    }
    if (label.includes("automations:list")) {
      return answer({
        automations: [
          {
            id: "a1",
            name: "Tri des issues",
            enabled: true,
            publishedVersion: 1,
            createdAt: "2026-12-20T09:00:00.000Z",
            updatedAt: "2026-12-20T09:00:00.000Z",
            lastRun: null,
          },
        ],
        services: { p: { issues: "linear", pullRequests: null } },
      } as unknown as AutomationListResult);
    }
    return view;
  };
  return { ...real, useEnvironmentQuery };
});

import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { AutomationRunPage } from "./AutomationRunPage";

/** An issue of the project a corrected step can be about. */
const OTHER = {
  name: "VEL-58",
  title: "Export CSV sans lignes",
  url: "https://linear.app/v/issue/VEL-58",
  service: "linear",
};
const NOW = new Date(2026, 11, 24, 16, 0);
/** A time of a day of December, on this computer's clock. */
const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 11, day, hours, minutes).toISOString();
const item = { name: "VEL-50", title: "Export CSV vide", url: "https://linear.app/v/issue/VEL-50" };

const source = (publishedVersion = 1): AutomationRunSource => ({
  version: 1,
  publishedVersion,
  trigger: { title: item.title, displayKey: item.name, url: item.url },
  item,
  graph: {
    trigger: { type: "issueOpened", project: "p" },
    steps: [
      {
        id: "ok",
        title: "Il manque des infos ?",
        type: "approval",
        question: [{ text: "On y va ?" }],
      },
      {
        id: "say",
        title: "Poser les questions",
        type: "issue",
        action: "comment",
        project: "p",
        issue: [{ ref: { step: "trigger", path: ["url"] } }],
        body: [{ text: "Bonjour, " }, { ref: { step: "trigger", path: ["title"] } }],
      },
      {
        id: "move",
        title: "Ranger l'issue",
        type: "issue",
        action: "setState",
        state: "Todo",
        project: "p",
        issue: [{ ref: { step: "trigger", path: ["url"] } }],
      },
    ],
    links: [
      { from: "trigger", to: "ok" },
      { from: "ok", to: "say", branch: "yes" },
      { from: "ok", to: "move", branch: "no" },
    ],
  },
});

const step = (name: string, more: Partial<WorkflowStep> = {}): WorkflowStep => ({
  name,
  kind: "step",
  status: "completed",
  attempts: 1,
  detail: null,
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: at(23, 17, 15),
  endedAt: at(23, 17, 18),
  ...more,
});
const approved = [
  step("ok/open"),
  step("ok", { kind: "ask", result: { choice: "approve" } }),
  step("ok/close"),
];
const ran = (
  status: WorkflowRunDetail["run"]["status"],
  steps: ReadonlyArray<WorkflowStep>,
  more: Partial<WorkflowRunDetail["run"]> = {},
): WorkflowRunDetail => ({
  run: {
    runId: "run-1",
    workflow: "automation:a1",
    version: 1,
    title: "Tri",
    status,
    detail: null,
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: at(23, 17, 15),
    updatedAt: at(23, 17, 18),
    endedAt: status === "completed" ? at(23, 17, 18) : null,
    ...more,
  },
  steps,
  references: [],
});
const line = (runId: string, startedAt: string, more: Partial<AutomationHistoryRun> = {}) =>
  ({
    kind: "run",
    runId,
    version: 1,
    status: "completed",
    startedAt,
    endedAt: startedAt,
    resumesAt: null,
    did: [],
    detail: null,
    ...more,
  }) satisfies AutomationHistoryEntry;

const seed = async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  server.source = source();
  server.gone = false;
  server.deleted = false;
  server.unread.clear();
  server.isUnreadable = false;
  server.unreadPages = new Set();
  server.bots = [];
  server.detail = null;
  server.pages = { "": { entries: [], next: null } };
  server.live = null;
  server.connected = false;
  server.asked = [];
  server.toFix = null;
  server.searched = [];
  server.mayFix = true;
  server.slow = null;
  server.answers = {};
  server.onAsk = null;
  server.refuse = false;
  vi.setSystemTime(NOW);
  return {
    [Symbol.asyncDispose]: async () => {
      vi.useRealTimers();
      await page.viewport(viewport.width, viewport.height);
    },
  };
};

function RoutedRun() {
  const [showHistory, setShowHistory] = useState(false);
  return (
    <AutomationRunPage
      environmentId={"mac" as EnvironmentId}
      automationId="a1"
      runId="run-1"
      showHistory={showHistory}
      onHistory={setShowHistory}
    />
  );
}

const panel = () => page.getByRole("complementary", { name: "What the run did here" });
const card = (screen: Screen, name: RegExp) =>
  screen.getByRole("region").getByRole("button", { name });
const openHistory = async (screen: Screen) => {
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  return screen.getByRole("complementary", { name: "History" });
};

it("draws the path a run took with what came of each step, and leaves the other faded", async () => {
  await using _window = await seed();
  server.detail = ran("completed", [...approved, step("say", { result: { commented: true } })]);
  await using screen = await render(<RoutedRun />);
  await expect.element(card(screen, /VEL-50: Export CSV vide.*Done/)).toBeVisible();
  await expect.element(card(screen, /Il manque des infos.*Approved.*Done/)).toBeVisible();
  const said = card(screen, /Poser les questions.*Comment posted.*Done/);
  await expect.element(said).toBeVisible();
  const other = card(screen, /Ranger l'issue/);
  await expect.element(other).not.toHaveAccessibleName(/Done/);
  expect(getComputedStyle(other.element()).opacity).toBe("0.5");
  await expect.element(screen.getByText("yesterday at", { exact: false }).first()).toBeVisible();
  // Nothing opens by itself on a run that went well, and nothing can be added.
  await expect.element(panel()).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^Add a step/ })).not.toBeInTheDocument();

  await userEvent.click(said);
  await expect.element(panel().getByText("What it wrote on VEL-50")).toBeVisible();
  await expect.element(panel().getByText("Bonjour, Export CSV vide")).toBeVisible();
  await userEvent.click(other);
  await expect.element(panel().getByText("This run did not go through this step")).toBeVisible();
});

it("opens the step a run stopped on, with why, how many tries and what it was going to write", async () => {
  await using _window = await seed();
  server.detail = ran("paused", [
    ...approved,
    step("say", {
      status: "failed",
      attempts: 3,
      detail: "401 from the server",
      failure: {
        code: "disconnected",
        service: "linear",
        project: "p",
        writes: "Deux questions avant de la traiter.",
      },
    }),
  ]);
  await using screen = await render(<RoutedRun />);
  await expect
    .element(card(screen, /Poser les questions.*Linear to reconnect.*stopped here/))
    .toBeVisible();
  await expect.element(panel().getByText(/^Failed yesterday at .+, after 3 tries$/)).toBeVisible();
  await expect
    .element(
      panel().getByText(
        "Linear turned the step down: its account is no longer connected. The step before it worked.",
      ),
    )
    .toBeVisible();
  await expect
    .element(panel().getByText("What the step was going to write on VEL-50"))
    .toBeVisible();
  await expect.element(panel().getByText("Deux questions avant de la traiter.")).toBeVisible();
  // The cause has its own words: the service's are not shown.
  await expect.element(panel().getByText(/401/)).not.toBeInTheDocument();
  await userEvent.click(panel().getByRole("button", { name: "Close" }));
  await expect.element(panel()).not.toBeInTheDocument();
});

/** Stopped on its comment, with nothing else to say than why. */
const stoppedOn = (failure: WorkflowStepFailure, more: Partial<WorkflowStep> = {}) =>
  ran("paused", [...approved, step("say", { status: "failed", failure, ...more })], { pauses: 1 });
const lostAccount = { code: "disconnected", service: "linear", project: "p", writes: "Bonjour" };

it("offers to reconnect the account, then to resume, and closes once the run goes on", async () => {
  await using _window = await seed();
  server.detail = stoppedOn(lostAccount);
  await using screen = await render(<RoutedRun />);
  await expect
    .element(panel().getByRole("link", { name: "Reconnect Linear" }))
    .toHaveAttribute("href", "/settings/source-control?machine=mac#issue-tracker-linear");
  const resume = panel().getByRole("button", { name: "Resume at this step" });
  await expect.element(resume).not.toBeInTheDocument();
  const failedCard = card(screen, /^Poser les questions/);
  await expect.element(failedCard).toHaveAccessibleName(/Linear to reconnect.*It stopped here/);

  // The project's own account, not the first one, which worked all along.
  setConnected(true);
  await expect.element(panel().getByText("Linear is reconnected")).toBeVisible();
  await expect
    .element(
      panel().getByText(
        "The connection works again. You can resume here: the step before it will not be done again.",
      ),
    )
    .toBeVisible();
  await expect.element(panel().getByText("Bonjour")).toBeVisible();
  await expect.element(failedCard).toHaveAccessibleName(/Ready to resume.*Waiting/);
  await expect.element(failedCard).not.toHaveAccessibleName(/reconnect|stopped/);
  // It waits for the click.
  expect(server.asked).toEqual([]);

  server.onAsk = () =>
    nowRan(ran("running", [...approved, step("say", { status: "failed", failure: lostAccount })]));
  await userEvent.dblClick(resume);
  await expect.element(panel()).not.toBeInTheDocument();
  await expect
    .element(
      screen.getByText(
        "Resumed at “Poser les questions”. The steps before it were not done again.",
      ),
    )
    .toBeVisible();
  expect(server.asked).toEqual([
    { what: "resume", input: { runId: "run-1", pausedAt: at(23, 17, 18), isDoubtShown: false } },
  ]);
  // On the step again, before the step says so.
  await expect.element(card(screen, /Poser les questions.*Running/)).toBeVisible();

  nowRan(
    ran("paused", [...approved, step("say", { status: "failed", failure: { code: "readOnly" } })], {
      pauses: 2,
    }),
  );
  await expect.element(panel().getByText(/can read there, not write/)).toBeVisible();
  await expect.element(failedCard).toHaveAccessibleName(/It stopped here/);
  // The note would hide the button of the panel that opened again.
  await expect.element(screen.getByText(/^Resumed at/), { timeout: 1_000 }).not.toBeInTheDocument();
});

it("offers to resume, not to reconnect, when the tool that reads a service is missing", async () => {
  await using _window = await seed();
  server.detail = stoppedOn(
    { ...lostAccount, code: "missingTool", service: "github" },
    { detail: "gh is not installed." },
  );
  await using _screen = await render(<RoutedRun />);
  await expect.element(panel().getByText(/GitHub with is not installed on this/)).toBeVisible();
  await expect.element(panel().getByRole("button", { name: "Technical details" })).toBeVisible();
  await expect.element(panel().getByRole("button", { name: "Resume at this step" })).toBeEnabled();
  await expect.element(panel().getByRole("link", { name: /connect/i })).not.toBeInTheDocument();
});

it("says a step may have written before it is resumed", async () => {
  await using _window = await seed();
  const lost = { code: "unavailable", service: "linear", unsure: true };
  server.detail = stoppedOn({ ...lost, checkable: true });
  await using _screen = await render(<RoutedRun />);
  await expect
    .element(panel().getByText(/^Linear did not say whether this went through\..*not done twice/))
    .toBeVisible();
  await expect.element(panel().getByRole("button", { name: "Resume at this step" })).toBeEnabled();

  // Nothing can be checked: it promises nothing, and shows where to look.
  nowRan(stoppedOn(lost));
  await expect.element(panel().getByText(/Look in Linear before you resume/)).toBeVisible();
  await expect.element(panel().getByText(/not done twice/)).not.toBeInTheDocument();
  await expect
    .element(panel().getByRole("link", { name: "Open VEL-50" }))
    .toHaveAttribute("href", item.url);

  nowRan(stoppedOn({ code: "unverified", service: "linear", unsure: true }));
  await expect
    .element(panel().getByText(/^The step was tried again, and nothing more was written\./))
    .toBeVisible();
  await expect.element(panel().getByText(/Look in Linear before you resume/)).toBeVisible();
});

it("says on which machine a bot may already be at work before its step is resumed", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({ code: "maybeStarted", name: "Mac", unsure: true });
  await using screen = await withDialog();
  await expect.element(panel().getByText(/may already be at work there/)).toBeVisible();
  await expect.element(panel().getByText(/^Look on Mac before you resume/)).toBeVisible();
  await expect.element(panel().getByRole("button", { name: "Resume at this step" })).toBeEnabled();
  await userEvent.click(panel().getByRole("button", { name: "Stop here" }));
  const question = screen.getByRole("alertdialog");
  await expect.element(question.getByText(/already be running on Mac\./)).toBeVisible();
});

it("says that a machine restarted, and warns before a step starts over", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({ code: "agentCut", name: "Mac" });
  await using screen = await withDialog();
  await expect.element(panel().getByText(/Mac restarted, and the bot was cut off\./)).toBeVisible();
  await expect.element(panel().getByText(/^Resuming goes on in the same thread/)).toBeVisible();

  nowRan(stoppedOn({ code: "agentThreadMoved", name: "Mac", unsure: true }));
  await expect
    .element(panel().getByText(/another turn since\. Yunoo added nothing to it\./))
    .toBeVisible();
  await expect.element(panel().getByText(/^Look on Mac at what is already done/)).toBeVisible();
  await userEvent.click(panel().getByRole("button", { name: "Stop here" }));
  const question = screen.getByRole("alertdialog");
  await expect.element(question.getByText(/thread of this step on Mac/)).toBeVisible();
});

it("takes a step as done on a person's word, and says so from then on", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({
    code: "unavailable",
    service: "linear",
    unsure: true,
    skippable: true,
    writes: "Bonjour",
  });
  await using _screen = await render(<RoutedRun />);
  await expect.element(panel().getByText(/if it is already done, go on without/)).toBeVisible();
  await expect.element(panel().getByRole("button", { name: "Do the step again" })).toBeEnabled();
  server.onAsk = () =>
    nowRan(
      ran("completed", [
        ...approved,
        step("say", { result: { commented: true, isSaidDone: true } }),
      ]),
    );
  await userEvent.click(panel().getByRole("button", { name: "It is already done, go on" }));
  expect(server.asked).toEqual([
    {
      what: "resume",
      input: { runId: "run-1", pausedAt: at(23, 17, 18), isDoubtShown: true, isStepDone: true },
    },
  ]);
  await expect.element(page.getByText("Comment marked as already posted")).toBeVisible();
});

it("says the same change is made again, without promising a check", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({
    code: "unavailable",
    service: "linear",
    unsure: true,
    checkable: true,
    repeats: true,
  });
  await using _screen = await render(<RoutedRun />);
  await expect.element(panel().getByText(/the same change is made again/)).toBeVisible();
  await expect.element(panel().getByText(/not done twice/)).not.toBeInTheDocument();
});

it("opens the project's issues to look for one that may have been filed", async () => {
  await using _window = await seed();
  const { graph } = source();
  server.source = {
    ...source(),
    graph: {
      ...graph,
      steps: graph.steps.map((each) =>
        each.id === "say"
          ? {
              id: "say",
              title: "",
              type: "issue",
              action: "create",
              project: "p",
              issueTitle: [{ text: "Suivi" }],
            }
          : each,
      ),
    },
  };
  server.detail = stoppedOn({ code: "unavailable", service: "linear", unsure: true });
  await using _screen = await render(<RoutedRun />);
  const link = panel().getByRole("link", { name: "Open the issues of the project" });
  await expect
    .element(link)
    .toHaveAttribute("href", expect.stringMatching(/^\/issues\?.*selectedProjectId=p/));
});

const withDialog = () =>
  render(
    <>
      <RoutedRun />
      <ConfirmDialogHost />
    </>,
  );

it("asks again when the run went on while its stop was being confirmed", async () => {
  await using _window = await seed();
  const failure = { code: "unavailable", service: "linear", writes: "Bonjour" };
  const failed = (
    run: Partial<WorkflowRunDetail["run"]>,
    more: Partial<WorkflowStepFailure> = {},
  ) =>
    ran(
      "paused",
      [...approved, step("say", { status: "failed", failure: { ...failure, ...more } })],
      run,
    );
  server.detail = failed({ pauses: 1 });
  await using screen = await withDialog();
  await userEvent.click(panel().getByRole("button", { name: "Stop here" }));
  const question = screen.getByRole("alertdialog");
  const confirm = question.getByRole("button", { name: "Stop here" });
  await expect.element(confirm).toBeVisible();

  // Its own try passes meanwhile, and may have written.
  const later = at(24, 16, 1);
  server.refuse = "movedOn";
  server.onAsk = () => nowRan(failed({ pauses: 2, updatedAt: later }, { unsure: true }));
  await userEvent.click(confirm);
  await expect.element(question.getByText(/Linear may have done this step already/)).toBeVisible();

  // Then once more, and it is at work this time.
  server.onAsk = () =>
    nowRan(
      ran("running", [...approved, step("say", { status: "running", endedAt: null })], {
        updatedAt: at(24, 16, 2),
      }),
    );
  await userEvent.click(confirm);
  await expect.element(question.getByText(/It is at work/)).toBeVisible();

  server.refuse = false;
  server.onAsk = () =>
    nowRan(ran("cancelled", approved, { endedAt: at(24, 16, 3), updatedAt: at(24, 16, 3) }));
  await userEvent.click(confirm);
  await expect.element(screen.getByText(/^This run was stopped before the end/)).toBeVisible();
  await expect.element(question).not.toBeInTheDocument();
  expect(server.asked).toEqual([
    { what: "cancel", input: { runId: "run-1", pausedAt: at(23, 17, 18) } },
    { what: "cancel", input: { runId: "run-1", pausedAt: later } },
    { what: "cancel", input: { runId: "run-1" } },
  ]);
});

const study = {
  id: "study",
  title: "Relire",
  type: "bot",
  bot: "hugo",
  environment: "studio",
} satisfies AutomationRunSource["graph"]["steps"][number];
const atWork = (detail: string, over: Partial<WorkflowRunDetail["run"]> = {}) =>
  ran("waiting", [step("study", { kind: "agent", status: "running", endedAt: null })], {
    detail,
    ...over,
  });

it("says which machine a run waits for, and stops it once asked", async () => {
  await using _window = await seed();
  server.source = {
    ...source(),
    graph: { ...source().graph, steps: [study], links: [{ from: "trigger", to: "study" }] },
  };
  server.detail = atWork("away study\nStudio");
  await using screen = await withDialog();
  const status = screen.getByRole("status");
  await expect.element(status.getByText(/^Waiting for Studio, which is off/)).toBeVisible();
  await expect.element(card(screen, /Relire.*Waiting for Studio, which is off/)).toBeVisible();
  await expect.element(screen.getByText(/at work/)).not.toBeInTheDocument();
  await userEvent.click(card(screen, /Relire/));
  await expect.element(panel().getByText(/^Studio is off/)).toBeVisible();

  await userEvent.click(status.getByRole("button", { name: "Stop" }));
  const question = screen.getByRole("alertdialog");
  await expect.element(question.getByText(/may still be at work on Studio/)).toBeVisible();
  await userEvent.click(question.getByRole("button", { name: "Cancel" }));
  await expect.element(question).not.toBeInTheDocument();
  expect(server.asked).toEqual([]);

  server.refuse = true;
  await userEvent.click(status.getByRole("button", { name: "Stop" }));
  await userEvent.click(question.getByRole("button", { name: "Stop here" }));
  await expect.element(screen.getByText("The run could not be stopped. Try again.")).toBeVisible();

  server.refuse = false;
  server.onAsk = () => nowRan(ran("cancelled", [], { endedAt: at(24, 16, 3) }));
  await userEvent.click(status.getByRole("button", { name: "Stop" }));
  await userEvent.click(question.getByRole("button", { name: "Stop here" }));
  await expect.element(screen.getByText(/^This run was stopped before the end/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  const asked = { what: "cancel", input: { runId: "run-1" } };
  expect(server.asked).toEqual([asked, asked]);
});

it("can be stopped at work, and says so in its history while it waits for a machine", async () => {
  await using _window = await seed();
  server.source = {
    ...source(),
    graph: { ...source().graph, steps: [study], links: [{ from: "trigger", to: "study" }] },
  };
  server.detail = atWork("agent study");
  server.pages[""] = {
    next: null,
    entries: [
      line("run-3", at(24, 14), { status: "waiting", detail: "away study\nStudio" }),
      line("run-2", at(24, 13), { status: "waiting", detail: "agent study" }),
    ],
  };
  await using screen = await withDialog();
  await userEvent.click(screen.getByRole("status").getByRole("button", { name: "Stop" }));
  const question = screen.getByRole("alertdialog");
  await expect.element(question.getByText(/may be done all the same/)).toBeVisible();
  await userEvent.click(question.getByRole("button", { name: "Stop here" }));
  await vi.waitFor(() =>
    expect(server.asked).toEqual([{ what: "cancel", input: { runId: "run-1" } }]),
  );
  const history = await openHistory(screen);
  await expect.element(history.getByText("Waiting for Studio, which is off")).toBeVisible();
  await expect.element(history.getByText("A bot is at work")).toBeVisible();
});

it.each([
  { waits: "for an approval", detail: "asks ok", on: step("ok", { kind: "ask" }) },
  { waits: "for a delay", detail: "sleep study", on: step("study", { kind: "sleep" }) },
  { waits: "for its turn", detail: "queue bots", on: step("study", { kind: "queue" }) },
])("does not say that anything is at work while it waits $waits", async ({ detail, on }) => {
  await using _window = await seed();
  server.detail = ran("waiting", [{ ...on, status: "running", endedAt: null }], { detail });
  await using screen = await withDialog();
  await userEvent.click(screen.getByRole("status").getByRole("button", { name: "Stop" }));
  const question = screen.getByRole("alertdialog");
  await expect.element(question.getByText(/cannot be resumed\.$/)).toBeVisible();
  await expect.element(question.getByText(/may be done all the same/)).not.toBeInTheDocument();
});

it("shows the pause a run came to while its stop was being confirmed", async () => {
  await using _window = await seed();
  server.detail = ran("running", [...approved, step("say", { status: "running", endedAt: null })]);
  await using screen = await withDialog();
  await userEvent.click(screen.getByRole("status").getByRole("button", { name: "Stop" }));
  const confirm = screen.getByRole("alertdialog").getByRole("button", { name: "Stop here" });
  await expect.element(confirm).toBeVisible();
  const paused = stoppedOn({ code: "unavailable", service: "linear", unsure: true });
  nowRan({ ...paused, run: { ...paused.run, updatedAt: at(24, 16) } });
  await userEvent.click(confirm);
  await expect
    .element(screen.getByText(/^The run had already moved on, so it was not stopped/))
    .toBeVisible();
  await expect.element(panel().getByRole("button", { name: "Stop here" })).toBeEnabled();
  expect(server.asked).toEqual([]);
});

it("asks once more when the run paused while it was asked again about its stop", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({ code: "missingItem" });
  await using screen = await withDialog();
  server.refuse = "movedOn";
  const working = [...approved, step("say", { status: "running", endedAt: null })];
  server.onAsk = () => nowRan(ran("running", working, { updatedAt: at(24, 16) }));
  await userEvent.click(panel().getByRole("button", { name: "Stop here" }));
  const question = screen.getByRole("alertdialog");
  await expect.element(question.getByText(/It is at work/)).toBeVisible();
  const paused = stoppedOn({ code: "unavailable", service: "linear", unsure: true });
  nowRan({ ...paused, run: { ...paused.run, pauses: 2, updatedAt: at(24, 16, 1) } });
  await userEvent.click(question.getByRole("button", { name: "Stop here" }));
  await expect.element(question.getByText(/Linear may have done this step already/)).toBeVisible();
  // Only the first click reached the server.
  expect(server.asked).toHaveLength(1);
});

it("says that no answer came, and nothing more once the run shows it was stopped", async () => {
  await using _window = await seed();
  server.detail = ran("running", [...approved, step("say", { status: "running", endedAt: null })]);
  server.refuse = "lost";
  await using screen = await withDialog();
  await userEvent.click(screen.getByRole("status").getByRole("button", { name: "Stop" }));
  await userEvent.click(screen.getByRole("alertdialog").getByRole("button", { name: "Stop here" }));
  const noAnswer = screen.getByText(/^No answer came\. Look at where the run is/);
  await expect.element(noAnswer).toBeVisible();
  await expect.element(screen.getByText(/could not be stopped/)).not.toBeInTheDocument();
  nowRan(ran("cancelled", approved, { endedAt: at(24, 16), updatedAt: at(24, 16) }));
  await expect.element(screen.getByText(/^This run was stopped before the end/)).toBeVisible();
  // Sooner than the note goes away by itself.
  await expect.element(noAnswer, { timeout: 1_000 }).not.toBeInTheDocument();
});

it("says that no answer came to a stop at a failed step", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({ code: "missingItem" });
  server.refuse = "lost";
  await using _screen = await withDialog();
  await userEvent.click(panel().getByRole("button", { name: "Stop here" }));
  await expect
    .element(panel().getByRole("alert"))
    .toHaveTextContent("No answer came. Look at where the run is before you try again.");
});

it("says what a service refused, in its words, and that nothing was written", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({
    code: "refused",
    service: "linear",
    said: "The comment is too long.",
    writes: "Bonjour",
  });
  await using _screen = await render(<RoutedRun />);
  await expect
    .element(panel().getByText(/^Linear refused this step, and nothing was written/))
    .toBeVisible();
  await expect.element(panel().getByText("Linear says: “The comment is too long.”")).toBeVisible();
  await expect.element(panel().getByText(/did not say whether/)).not.toBeInTheDocument();
  await expect.element(panel().getByRole("button", { name: "Resume at this step" })).toBeEnabled();
});

it("says a run had ended before it was stopped", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({ code: "missingItem" });
  server.refuse = "movedOn";
  server.onAsk = () =>
    nowRan(ran("completed", [...approved, step("say")], { updatedAt: at(24, 16) }));
  await using screen = await withDialog();
  await userEvent.click(panel().getByRole("button", { name: "Stop here" }));
  await expect.element(screen.getByText(/^The run had already ended/)).toBeVisible();
});

it.each([
  { how: "ended before the confirmation", status: "completed", isLate: false },
  { how: "ended, heard of after the answer", status: "completed", isLate: true },
  { how: "stopped", status: "cancelled", isLate: true },
] as const)("says whether a run at work was stopped or over: $how", async ({ status, isLate }) => {
  await using _window = await seed();
  const running = step("say", { status: "running", endedAt: null });
  server.detail = ran("running", [...approved, running]);
  await using screen = await withDialog();
  await userEvent.click(screen.getByRole("status").getByRole("button", { name: "Stop" }));
  const confirm = screen.getByRole("alertdialog").getByRole("button", { name: "Stop here" });
  await expect.element(confirm).toBeVisible();
  const end = () =>
    nowRan(ran(status, [...approved, step("say")], { endedAt: at(24, 16), updatedAt: at(24, 16) }));
  if (!isLate) end();
  // Asked about no pause, the server answers as if it had stopped the run.
  await userEvent.click(confirm);
  await vi.waitFor(() =>
    expect(server.asked).toEqual([{ what: "cancel", input: { runId: "run-1" } }]),
  );
  if (isLate) end();
  const nothingLeft = screen.getByText(/^The run had already ended/);
  if (status === "completed") {
    await expect.element(nothingLeft).toBeVisible();
  } else {
    await expect.element(screen.getByText(/was stopped before the end/)).toBeVisible();
    await expect.element(nothingLeft).not.toBeInTheDocument();
  }
});

it("does not say a run was resumed when it was stopped elsewhere", async () => {
  await using _window = await seed();
  const failure = { code: "unavailable", service: "linear" };
  const cancelled = ran("cancelled", [...approved, step("say", { status: "failed", failure })], {
    endedAt: at(24, 16),
    updatedAt: at(24, 16),
  });
  server.detail = stoppedOn(failure);
  server.refuse = "movedOn";
  server.onAsk = () => nowRan(cancelled);
  await using screen = await render(<RoutedRun />);
  const resume = panel().getByRole("button", { name: "Resume at this step" });
  await userEvent.click(resume);
  await expect.element(screen.getByText(/^The run had already moved on/)).toBeVisible();
  await expect.element(screen.getByText(/^Resumed at/)).not.toBeInTheDocument();

  // Resumed for good, then stopped by someone else a moment later.
  nowRan(stoppedOn(failure));
  server.refuse = false;
  server.onAsk = () => nowRan(ran("running", approved, { updatedAt: at(24, 16, 1) }));
  await userEvent.click(resume);
  await expect.element(screen.getByText(/^Resumed at/)).toBeVisible();
  nowRan(cancelled);
  // Sooner than the note goes away by itself.
  await expect.element(screen.getByText(/^Resumed at/), { timeout: 1_000 }).not.toBeInTheDocument();
});

it("does not go back to saying a run was resumed once its stop was asked", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({ code: "unavailable", service: "linear" });
  server.refuse = false;
  server.onAsk = () => nowRan(ran("running", approved, { updatedAt: at(24, 16) }));
  await using screen = await withDialog();
  await userEvent.click(panel().getByRole("button", { name: "Resume at this step" }));
  const resumed = screen.getByText(/^Resumed at/);
  await expect.element(resumed).toBeVisible();
  server.onAsk = () =>
    nowRan(ran("completed", approved, { endedAt: at(24, 16, 1), updatedAt: at(24, 16, 1) }));
  await userEvent.click(screen.getByRole("status").getByRole("button", { name: "Stop" }));
  await userEvent.click(screen.getByRole("alertdialog").getByRole("button", { name: "Stop here" }));
  const nothingLeft = screen.getByText(/^The run had already ended/);
  await expect.element(nothingLeft).toBeVisible();
  // Put away by its own timer. Looked at once: the other note would leave by itself too.
  await expect.element(nothingLeft, { timeout: 10_000 }).not.toBeInTheDocument();
  expect(resumed.elements()).toHaveLength(0);
});

it("says why a run cannot be resumed when its version is not loaded", async () => {
  await using _window = await seed();
  server.detail = ran(
    "paused",
    [...approved, step("say", { status: "failed", failure: { code: "missingItem" } })],
    { pauses: 1, retired: true },
  );
  await using _screen = await render(<RoutedRun />);
  await expect.element(panel().getByRole("button", { name: "Resume at this step" })).toBeDisabled();
  await expect.element(panel().getByText(/^This run cannot be resumed: the version/)).toBeVisible();
  await expect.element(panel().getByRole("button", { name: "Stop here" })).toBeEnabled();
});

it("asks before a stop that loses a text, and not before one that loses nothing", async () => {
  await using _window = await seed();
  server.detail = stoppedOn(lostAccount);
  await using screen = await render(
    <>
      <RoutedRun />
      <ConfirmDialogHost />
    </>,
  );
  const stop = panel().getByRole("button", { name: "Stop here" });
  await userEvent.click(stop);
  const question = screen.getByRole("alertdialog");
  await expect
    .element(question.getByText(/What it was going to write on VEL-50 is not written\./))
    .toBeVisible();
  await expect.element(question.getByRole("button", { name: "Stop here" })).toBeVisible();
  await userEvent.click(question.getByRole("button", { name: "Cancel" }));
  await expect.element(question).not.toBeInTheDocument();
  expect(server.asked).toEqual([]);

  nowRan(stoppedOn({ code: "missingItem" }));
  server.onAsk = () => nowRan({ ...stoppedOn({ code: "missingItem" }), run: cancelled });
  const cancelled = ran("cancelled", [], { endedAt: at(24, 16) }).run;
  await userEvent.click(stop);
  await expect.element(screen.getByText(/^This run was stopped before the end/)).toBeVisible();
  expect(server.asked).toEqual([
    { what: "cancel", input: { runId: "run-1", pausedAt: at(23, 17, 18) } },
  ]);
  await expect.element(stop).not.toBeInTheDocument();
});

it("says a run could not be resumed, and lets it be tried again", async () => {
  await using _window = await seed();
  server.detail = stoppedOn({ code: "unavailable", service: "linear" });
  server.refuse = true;
  await using _screen = await render(<RoutedRun />);
  const resume = panel().getByRole("button", { name: "Resume at this step" });
  await userEvent.click(resume);
  await expect
    .element(panel().getByRole("alert"))
    .toHaveTextContent("The run could not be resumed. Try again.");
  await expect.element(resume).toBeEnabled();
});

it("gives the service's own words for a failure it has none for, and when it tries again", async () => {
  await using _window = await seed();
  server.detail = ran(
    "paused",
    [
      ...approved,
      step("say", { status: "failed", detail: "Body is too long", failure: { code: "failed" } }),
    ],
    { resumesAt: at(24, 16, 5) },
  );
  await using screen = await render(<RoutedRun />);
  await expect.element(panel().getByText(/It tries again by itself today at/)).toBeVisible();
  // The app's own words come second, for who looks for the cause.
  await expect.element(panel().getByText("Body is too long")).not.toBeInTheDocument();
  await userEvent.click(panel().getByRole("button", { name: "Technical details" }));
  await expect.element(panel().getByText("Body is too long")).toBeVisible();
  await expect.element(card(screen, /Poser les questions/)).toBeVisible();
});

it("moves on as the run does, without being opened again", async () => {
  await using _window = await seed();
  server.detail = ran(
    "waiting",
    [step("ok/open"), step("ok", { kind: "ask", status: "running" })],
    {
      detail: "ok",
    },
  );
  await using screen = await render(<RoutedRun />);
  await expect.element(card(screen, /Il manque des infos.*Waiting for your answer/)).toBeVisible();
  nowRan(ran("running", [...approved, step("say", { status: "running", endedAt: null })]));
  await expect.element(card(screen, /Il manque des infos.*Approved/)).toBeVisible();
  await expect.element(card(screen, /Poser les questions.*Running.*Going on now/)).toBeVisible();
});

it("says a run went by an older version, or that it is no longer kept", async () => {
  await using _window = await seed();
  server.source = source(2);
  server.detail = ran("completed", approved);
  {
    await using screen = await render(<RoutedRun />);
    await expect
      .element(screen.getByText(/^The automation has changed since this run/))
      .toBeVisible();
  }
  server.gone = true;
  server.detail = null;
  await using screen = await render(<RoutedRun />);
  await expect.element(screen.getByText("This run is no longer kept.")).toBeVisible();
});

it("says that the version of a run cannot be read, and whether that stops it", async () => {
  await using _window = await seed();
  server.isUnreadable = true;
  const why = /^The version of the automation this run follows can no longer be read/;
  for (const [status, isOver] of [
    ["completed", true],
    ["running", false],
  ] as const) {
    server.detail = ran(status, approved);
    await using screen = await render(<RoutedRun />);
    await expect.element(screen.getByText(why)).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.getByText(/The run cannot go on\. .*update it first/).elements()).toHaveLength(
      isOver ? 0 : 1,
    );
    expect(screen.getByRole("button", { name: "Stop" }).elements()).toHaveLength(isOver ? 0 : 1);
  }
  await using screen = await withDialog();
  const sure = screen.getByRole("alertdialog").getByRole("button", { name: "Stop here" });
  // It paused while the question was up: what is asked is no longer about where it is.
  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  await expect.element(sure).toBeVisible();
  nowRan(ran("paused", approved));
  await userEvent.click(sure);
  await expect.element(screen.getByText(/so it was not stopped/)).toBeVisible();
  expect(server.asked).toEqual([]);
  nowRan(ran("running", approved));
  server.refuse = true;
  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  await userEvent.click(sure);
  await expect.element(screen.getByText("The run could not be stopped. Try again.")).toBeVisible();
  server.refuse = false;
  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  await userEvent.click(sure);
  await expect.element(screen.getByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  const asked = { what: "cancel", input: { runId: "run-1" } };
  expect(server.asked).toEqual([asked, asked]);
});

it.each([
  {
    name: "comments on another issue",
    step: { action: "comment", issue: [{ text: "https://linear.app/v/issue/VEL-77" }] },
  },
  {
    name: "files a new one",
    // It once commented on that issue: the setting it no longer reads is still there.
    step: {
      action: "create",
      issueTitle: [{ text: "Suivi" }],
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
    },
  },
] as const)("does not name the issue that started the run for a step that $name", async (each) => {
  await using _window = await seed();
  const { graph, ...rest } = source();
  const say = { id: "say", title: "", type: "issue", project: "p", ...each.step } as const;
  server.source = {
    ...rest,
    graph: { ...graph, steps: graph.steps.map((old) => (old.id === "say" ? say : old)) },
  };
  const failure = { code: "disconnected", service: "linear", writes: "Deux questions." };
  server.detail = ran("paused", [...approved, step("say", { status: "failed", failure })]);
  await using _screen = await render(<RoutedRun />);
  await expect
    .element(panel().getByText("What the step was going to write", { exact: true }))
    .toBeVisible();
  await expect.element(panel().getByText(/VEL-50/)).not.toBeInTheDocument();
});

it("says of a run cut off that it was, and leaves it to be resumed or stopped", async () => {
  await using _window = await seed();
  server.detail = ran("paused", [...approved, step("say", { status: "running", endedAt: null })], {
    detail: WORKFLOW_RUN_CUT_OFF,
  });
  await using screen = await render(<RoutedRun />);
  const status = screen.getByRole("status");
  await expect.element(status.getByText(/the run was cut off/)).toBeVisible();
  await expect.element(status.getByRole("button", { name: "Resume" })).toBeEnabled();
  await expect.element(status.getByRole("button", { name: "Stop" })).toBeEnabled();
});

it("resumes a run that stopped with none of its steps failed", async () => {
  await using _window = await seed();
  server.detail = ran("paused", [...approved, step("say", { status: "running", endedAt: null })]);
  await using screen = await render(<RoutedRun />);
  await expect.element(screen.getByText("This run has stopped before the end.")).toBeVisible();
  const resume = screen.getByRole("status").getByRole("button", { name: "Resume" });
  await expect.element(resume).toBeEnabled();
  await expect
    .element(screen.getByRole("status").getByRole("button", { name: "Stop" }))
    .toBeEnabled();
  await expect.element(card(screen, /Poser les questions.*Stopped here/)).toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Going on now" })).not.toBeInTheDocument();

  nowRan({ ...server.detail, run: { ...server.detail.run, resumesAt: at(24, 16, 5) } });
  await expect
    .element(screen.getByText(/before the end\. It tries again by itself today at 4:05/))
    .toBeVisible();

  server.refuse = true;
  await userEvent.click(resume);
  await expect.element(screen.getByText("The run could not be resumed. Try again.")).toBeVisible();
  server.refuse = false;
  server.asked.length = 0;
  const pausedAt = server.detail.run.updatedAt;
  server.onAsk = () =>
    nowRan(ran("running", [...approved, step("say", { status: "running", endedAt: null })]));
  await userEvent.click(resume);
  await expect
    .element(screen.getByRole("status").getByRole("button", { name: "Stop" }))
    .toBeEnabled();
  await expect.element(resume).not.toBeInTheDocument();
  await expect.element(screen.getByText(/could not be resumed/)).not.toBeInTheDocument();
  expect(server.asked).toEqual([
    { what: "resume", input: { runId: "run-1", pausedAt, isDoubtShown: false } },
  ]);
});

const pausedWithoutFailure = () =>
  ran("paused", [...approved, step("say", { status: "running", endedAt: null })]);

it("says that no answer came to Resume, and nothing more once the run goes on", async () => {
  await using _window = await seed();
  server.detail = pausedWithoutFailure();
  server.refuse = "lost";
  await using screen = await render(<RoutedRun />);
  await userEvent.click(screen.getByRole("status").getByRole("button", { name: "Resume" }));
  const noAnswer = screen.getByText(/^No answer came\. Look at where the run is/);
  await expect.element(noAnswer).toBeVisible();
  nowRan(
    ran("running", [...approved, step("say", { status: "running", endedAt: null })], {
      updatedAt: at(24, 16),
    }),
  );
  await expect.element(screen.getByRole("status").getByText("Running…")).toBeVisible();
  // Sooner than the note goes away by itself.
  await expect.element(noAnswer, { timeout: 1_000 }).not.toBeInTheDocument();
});

it("keeps what came of Stop when the answer to Resume comes after it", async () => {
  await using _window = await seed();
  server.detail = pausedWithoutFailure();
  const answer = Promise.withResolvers<void>();
  server.slow = answer.promise;
  await using screen = await withDialog();
  const banner = screen.getByRole("status");
  await userEvent.click(banner.getByRole("button", { name: "Resume" }));
  server.slow = null;
  await userEvent.click(banner.getByRole("button", { name: "Stop" }));
  server.refuse = "movedOn";
  const working = [...approved, step("say", { status: "running", endedAt: null })];
  server.onAsk = () => nowRan(ran("running", working, { updatedAt: at(24, 16) }));
  const question = screen.getByRole("alertdialog");
  await userEvent.click(question.getByRole("button", { name: "Stop here" }));
  await expect.element(question.getByText(/It is at work/)).toBeVisible();
  server.refuse = false;
  server.onAsk = () =>
    nowRan(ran("completed", approved, { endedAt: at(24, 16, 1), updatedAt: at(24, 16, 1) }));
  await userEvent.click(question.getByRole("button", { name: "Stop here" }));
  await expect
    .poll(() => server.asked.map(({ what }) => what))
    .toEqual(["resume", "cancel", "cancel"]);
  const nothingLeft = screen.getByText(/^The run had already ended/);
  await expect.element(nothingLeft).toBeVisible();
  answer.resolve();
  // The answer is in by the time a step chosen after it is on screen.
  await userEvent.click(card(screen, /Poser les questions/));
  await expect.element(panel()).toBeVisible();
  expect(nothingLeft.elements()).toHaveLength(1);
});

it("says what came of Resume when it was pressed after Stop", async () => {
  await using _window = await seed();
  server.detail = pausedWithoutFailure();
  server.refuse = true;
  await using screen = await withDialog();
  const banner = screen.getByRole("status");
  await userEvent.click(banner.getByRole("button", { name: "Stop" }));
  await userEvent.click(screen.getByRole("alertdialog").getByRole("button", { name: "Stop here" }));
  await expect.element(screen.getByText(/^The run could not be stopped/)).toBeVisible();
  await userEvent.click(banner.getByRole("button", { name: "Resume" }));
  // Sooner than the note on Stop goes away by itself.
  await expect
    .element(screen.getByText(/^The run could not be resumed/), { timeout: 1_000 })
    .toBeVisible();
  await expect.element(screen.getByText(/could not be stopped/)).not.toBeInTheDocument();
});

it("does not say again on another pause that no answer came to Resume", async () => {
  await using _window = await seed();
  server.detail = pausedWithoutFailure();
  server.refuse = "lost";
  await using screen = await render(<RoutedRun />);
  const banner = screen.getByRole("status");
  await userEvent.click(banner.getByRole("button", { name: "Resume" }));
  const noAnswer = screen.getByText(/^No answer came\. Look at where the run is/);
  await expect.element(noAnswer).toBeVisible();
  const working = [...approved, step("say", { status: "running", endedAt: null })];
  nowRan(ran("running", working, { updatedAt: at(24, 16) }));
  await expect.element(banner.getByText("Running…")).toBeVisible();
  const { pauses } = pausedWithoutFailure().run;
  nowRan(ran("paused", working, { pauses: pauses + 1, updatedAt: at(24, 16, 1) }));
  await expect.element(banner.getByRole("button", { name: "Resume" })).toBeEnabled();
  expect(noAnswer.elements()).toHaveLength(0);
});

it("does not resume a run whose version is no longer loaded, and says why", async () => {
  await using _window = await seed();
  server.detail = ran("paused", [...approved, step("say", { status: "running", endedAt: null })], {
    retired: true,
  });
  await using screen = await render(<RoutedRun />);
  await expect.element(screen.getByText(/version of the automation it follows/)).toBeVisible();
  const banner = screen.getByRole("status");
  await expect.element(banner.getByRole("button", { name: "Resume" })).toBeDisabled();
  await expect.element(banner.getByRole("button", { name: "Stop" })).toBeEnabled();
});

it("says which paused workflow a step waits for, where to resume it, and that it was stopped", async () => {
  await using _window = await seed();
  const { graph } = server.source!;
  const ship = { id: "ship", title: "Livrer", type: "workflow", workflow: "release" } as const;
  server.source = {
    ...server.source!,
    graph: { ...graph, steps: [ship], links: [{ from: "trigger", to: "ship" }] },
  };
  server.detail = {
    ...ran("waiting", [step("ship", { kind: "wait", status: "running", endedAt: null })]),
    pausedBelow: [{ step: "ship", workflow: "build", runId: "run-9" }],
  };
  await using screen = await render(<RoutedRun />);
  const shipped = card(screen, /Livrer/);
  await expect.element(shipped).toHaveAccessibleName(/Its workflow is paused/);
  await userEvent.click(shipped);
  const waits = panel().getByRole("region", { name: "What it waits for" });
  await expect
    .element(
      waits.getByText(
        "The workflow “build”, started by this step, is paused. The automation goes on once it is resumed.",
      ),
    )
    .toBeVisible();
  await expect
    .element(waits.getByRole("link", { name: "Open the workflow's run" }))
    .toHaveAttribute("href", "/automations/mac/code?run=run-9");
  await expect.element(panel().getByRole("button", { name: /resume/i })).not.toBeInTheDocument();

  nowRan({
    ...server.detail,
    pausedBelow: [
      { step: "ship", workflow: "build", runId: "run-9" },
      { step: "ship", workflow: "notes", runId: "run-10" },
    ],
  });
  for (const line of [
    "The workflow “build”, started by this step, is paused.",
    "The workflow “notes”, started by this step, is paused.",
    "The automation goes on once they are resumed.",
  ]) {
    await expect.element(waits.getByText(line, { exact: true })).toBeVisible();
  }
  expect(
    waits
      .getByRole("link", { name: "Open the workflow's run" })
      .elements()
      .map((link) => link.getAttribute("href")),
  ).toEqual(["/automations/mac/code?run=run-9", "/automations/mac/code?run=run-10"]);

  const { pausedBelow: _, ...going } = server.detail;
  nowRan(going);
  await expect.element(shipped).toHaveAccessibleName(/Running/);
  await expect.element(waits).not.toBeInTheDocument();

  const ended = ran("completed", [
    step("ship", { kind: "wait", result: { outcome: "cancelled", reason: "Stopped" } }),
  ]);
  nowRan({ ...ended, children: [{ ...ended.run, runId: "run-9", parentStep: "ship" }] });
  await expect.element(shipped).toHaveAccessibleName(/Its workflow was stopped/);
  await expect
    .element(
      panel().getByText("The workflow “release” was stopped before the end.", { exact: false }),
    )
    .toBeVisible();
  await expect
    .element(panel().getByRole("link", { name: "Open the workflow's run" }))
    .toHaveAttribute("href", "/automations/mac/code?run=run-9");
});

it("says that the workflow a step started waits for an answer, and where to give it", async () => {
  await using _window = await seed();
  const { graph } = server.source!;
  const ship = { id: "ship", title: "Livrer", type: "workflow", workflow: "release" } as const;
  server.source = {
    ...server.source!,
    graph: { ...graph, steps: [ship], links: [{ from: "trigger", to: "ship" }] },
  };
  server.detail = ran("waiting", [
    step("ship", { kind: "wait", status: "running", endedAt: null }),
  ]);
  const { run } = server.detail;
  const below = { detail: "go", parentRunId: run.runId, parentStep: "ship" };
  const child = { ...run, ...below, workflow: "build" };
  const question = { name: "go", request: { title: "Go?" }, askedAt: at(24, 15), thread: null };
  server.live = {
    runs: [run, { ...child, runId: "run-9" }],
    questions: [{ ...question, runId: "run-9" }],
  };
  await using screen = await render(<RoutedRun />);
  const banner = screen.getByRole("status");
  const there = "/automations/mac/code?run=run-9";
  await expect.element(banner.getByText("Waiting for your answer")).toBeVisible();
  await expect.element(banner.getByRole("link", { name: "Reply" })).toHaveAttribute("href", there);
  const shipped = card(screen, /Livrer/);
  await expect.element(shipped).toHaveAccessibleName(/Its workflow is waiting for your answer/);
  await userEvent.click(shipped);
  const waits = panel().getByRole("region", { name: "What it waits for" });
  await expect
    .element(
      waits.getByText("The workflow “build”, started by this step, is waiting for your answer."),
    )
    .toBeVisible();
  await expect.element(waits.getByRole("link", { name: "Reply" })).toHaveAttribute("href", there);

  // Answered, it runs again.
  server.live = { ...server.live, questions: [] };
  nowRan({ ...server.detail });
  await expect.element(banner.getByText("Running…")).toBeVisible();
  await expect.element(waits).not.toBeInTheDocument();
});

it("says which fields a workflow could not take, with nothing of what it was given", async () => {
  await using _window = await seed();
  const { graph } = server.source!;
  const ship = { id: "ship", title: "Livrer", type: "workflow", workflow: "release" } as const;
  server.source = {
    ...server.source!,
    graph: { ...graph, steps: [ship], links: [{ from: "trigger", to: "ship" }] },
  };
  const failure = {
    code: "badPayload",
    name: "release",
    misfit: { missing: ["title"], wrong: [], takes: [] },
  };
  const failed = (code: string) =>
    ran("paused", [
      step("ship", { status: "failed", detail: "Its reason", failure: { ...failure, code } }),
    ]);
  server.detail = failed("badPayload");
  await using screen = await render(<RoutedRun />);
  await expect
    .element(card(screen, /Livrer/))
    .toHaveAccessibleName(/The workflow “release” does not take what it is given/);
  await expect
    .element(panel().getByText(/It gets nothing for “title”\. To go on with this run/))
    .toBeVisible();
  await expect.element(panel().getByRole("button", { name: "Resume at this step" })).toBeVisible();
  await expect.element(panel().getByText("Technical details")).not.toBeInTheDocument();

  // As an app that does not know this cause says any it does not know.
  nowRan(failed("fromANewerServer"));
  await expect.element(panel().getByText("The step could not finish.")).toBeVisible();
  await expect.element(panel().getByText("Technical details")).toBeVisible();
});

it.each([
  { name: "its steps", unread: ["steps"] },
  { name: "both its version and its steps", unread: ["source", "steps"] },
] as const)(
  "says a run could not be read, and reads again $name when asked",
  async ({ unread }) => {
    await using _window = await seed();
    for (const what of unread) server.unread.add(what);
    await using screen = await render(<RoutedRun />);
    await expect.element(screen.getByText("This run could not be read.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await expect.element(card(screen, /Il manque des infos.*Approved.*Done/)).toBeVisible();
  },
);

it("says a bot worked, and nothing good of a run it does not understand", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  server.bots = [{ id: "hugo", name: "Hugo" }];
  const bot = { step: "study", type: "bot", count: 1 };
  server.pages[""] = {
    next: null,
    entries: [
      line("run-6", at(24, 14), { did: [{ ...bot, bot: "hugo" }] }),
      line("run-5", at(24, 13), { did: [{ ...bot, bot: "gone", count: 2 }] }),
      line("run-4", at(24, 12), { did: [{ ...bot, count: 2 }] }),
      line("run-3", at(24, 11), { did: [{ step: "read", type: "issue", count: 1 }] }),
      line("run-2", at(24, 10), { status: "archived", did: [{ ...bot, bot: "hugo" }] }),
      line("run-1", at(24, 9), { status: "paused" }),
      line("run-0", at(24, 8), { status: "paused", resumesAt: at(24, 16, 5) }),
    ],
  };
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await expect.element(history.getByRole("link")).toHaveLength(7);
  const said = history
    .getByRole("link")
    .elements()
    .map((link) => [
      link.querySelector("[role=img]")?.getAttribute("aria-label") ?? "",
      link.querySelector("span")?.textContent,
    ]);
  expect(said).toEqual([
    ["Finished", "Hugo worked"],
    ["Finished", "A bot worked"],
    ["Finished", "Bots worked"],
    ["Finished", "Finished, nothing to write"],
    ["", "In a state this version of Yunoo does not know"],
    ["Failed", "Stopped before the end"],
    ["Failed", expect.stringMatching(/^Stopped before the end, tries again today at 4:05/)],
  ]);
});

it("opens the thread a scheduled task wrote in, or says why it could not", async () => {
  await using _window = await seed();
  const graph = {
    trigger: { type: "scheduledTask", schedule: { type: "interval", everyMs: 60_000 } },
    steps: [{ id: "prompt", title: "", type: "prompt", prompt: "Tidy up.", threadTitle: "Tidy" }],
    links: [{ from: "trigger", to: "prompt" }],
  } as const;
  server.source = { ...server.source!, graph };
  server.detail = ran("completed", [step("prompt", { result: { threadId: "thread-1" } })]);
  {
    await using screen = await render(<RoutedRun />);
    await userEvent.click(screen.getByRole("button", { name: /^Tidy/ }));
    await expect.element(screen.getByText("Tidy up.")).toBeVisible();
    await expect
      .element(screen.getByRole("link", { name: "Open its thread" }))
      .toHaveAttribute("href", "/mac/thread-1");
  }
  const detail = "Project no longer exists.";
  server.detail = ran("stopped", [step("prompt", { result: null, status: "failed", detail })]);
  await using screen = await render(<RoutedRun />);
  await userEvent.click(screen.getByRole("button", { name: "Technical details" }));
  await expect.element(screen.getByText(detail)).toBeVisible();
});

it("writes a name that opens a line as it is, and says a secret taken out in its words", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  server.bots = [{ id: "hugo", name: "hugo" }];
  const bot = { step: "study", type: "bot", count: 1, bot: "hugo" };
  const failure = { code: "missingState" as const, service: "linear", name: "[withheld]" };
  server.pages[""] = {
    next: null,
    entries: [
      line("run-3", at(24, 14), { did: [bot] }),
      line("run-2", at(24, 13), { item: { ...item, name: "acme/api#12" }, did: [bot] }),
      line("run-1", at(24, 12), {
        status: "paused",
        failed: { step: "say", tries: 1, failure },
      }),
    ],
  };
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await expect.element(history.getByText("hugo worked", { exact: true })).toBeVisible();
  await expect
    .element(history.getByText("acme/api#12: hugo worked", { exact: true }))
    .toBeVisible();
  await expect
    .element(history.getByText("The state “[hidden]” no longer exists", { exact: true }))
    .toBeVisible();
});

it("says that nothing has started yet", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await expect.element(history.getByText(/^It has not started yet/)).toBeVisible();
});

it("lists by day what came of each run, and why others did not start", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  const comment = { step: "say", type: "issue", action: "comment" };
  server.pages[""] = {
    next: null,
    eventsKept: 50,
    entries: [
      line("run-3", at(24, 14, 2), {
        item: { ...item, name: "VEL-52" },
        did: [
          { ...comment, count: 2 },
          { ...comment, action: "setState", count: 1, to: "Todo" },
        ],
      }),
      line("run-2", at(24, 11), { status: "waiting", detail: "rest", at: "rest", atType: "wait" }),
      line("run-1", at(23, 17, 15), {
        status: "paused",
        item,
        failed: { step: "say", tries: 3, failure: { code: "disconnected", service: "linear" } },
      }),
      {
        kind: "event",
        id: "7",
        event: {
          kind: "skipped",
          reason: "It no longer matches.",
          about: {
            code: "noLongerMatches",
            field: "state",
            name: "Triage",
            item: { ...item, name: "VEL-47" },
          },
          firstAt: at(21, 16, 20),
          lastAt: at(21, 16, 20),
          count: 1,
        },
      },
      {
        kind: "event",
        id: "6",
        event: {
          kind: "newer",
          reason: "Said by a newer server.",
          about: { code: "newer" },
          firstAt: at(21, 10),
          lastAt: at(21, 12),
          count: 4,
        },
      },
      {
        kind: "event",
        id: "5",
        event: {
          kind: "failed",
          reason: "A run that was waiting could not be stopped, so it may still run.",
          about: { code: "notStopped" },
          firstAt: at(21, 9),
          lastAt: at(21, 9),
          count: 1,
        },
      },
      {
        kind: "event",
        id: "4b",
        event: {
          kind: "cancelled",
          reason: "Paused: bots on this machine started 60 times in an hour.",
          about: {
            code: "tooManyStartsHere",
            count: 60,
            busiest: [
              { name: "Sort", count: 30 },
              { name: "Remind", count: 18 },
            ],
          },
          firstAt: at(21, 8, 30),
          lastAt: at(21, 8, 30),
          count: 1,
        },
      },
      {
        kind: "event",
        id: "4a",
        event: {
          kind: "cancelled",
          reason: "Paused: too much came while it caught up.",
          about: { code: "tooManyMeanwhile", count: 120 },
          firstAt: at(21, 8, 15),
          lastAt: at(21, 8, 15),
          count: 1,
        },
      },
      {
        kind: "event",
        id: "4c",
        event: {
          kind: "missed",
          reason: "It could not start for an hour. It starts once it can.",
          about: { code: "stillFailing" },
          firstAt: at(21, 8, 10),
          lastAt: at(21, 8, 10),
          count: 1,
        },
      },
      {
        kind: "event",
        id: "4",
        event: {
          kind: "skipped",
          reason: "Said by an older server.",
          firstAt: at(21, 8),
          lastAt: at(21, 8),
          count: 1,
        },
      },
    ],
  };
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  const today = history.getByRole("region", { name: "today" });
  await expect
    .element(today.getByRole("link", { name: /VEL-52: 2 comments posted, moved to Todo/ }))
    .toHaveAttribute("href", "/automations/mac/a1/runs/run-3");
  await expect.element(today.getByText("Waiting before it goes on")).toBeVisible();
  const yesterday = history.getByRole("region", { name: "yesterday" });
  await expect
    .element(yesterday.getByRole("link", { name: /Failed.*VEL-50: Linear to reconnect/ }))
    .toHaveAttribute("aria-current", "true");
  const monday = history.getByRole("region", { name: "Monday, December 21" });
  await expect.element(monday.getByText("VEL-47: ignored, no longer in Triage")).toBeVisible();
  await expect
    .element(monday.getByText(/^no run started, for a reason .* does not know \(4 times\)$/i))
    .toBeVisible();
  await expect.element(monday.getByText(/a waiting run could not be stopped/i)).toBeVisible();
  await expect
    .element(monday.getByText("Paused by itself: 120 more starts came while it caught up"))
    .toBeVisible();
  await expect
    .element(monday.getByText(/60 times in an hour\. The most active: Sort \(30\), Remind \(18\)$/))
    .toBeVisible();
  await expect.element(monday.getByText(/it will start once it can$/)).toBeVisible();
  await expect.element(monday.getByText("Said by an older server.")).toBeVisible();
  await expect.element(monday.getByRole("link")).not.toBeInTheDocument();
  await expect.element(history.getByText(/only the latest 50 are kept/)).toBeVisible();
});

describe("what the history says of the sources of a project", () => {
  type About = NonNullable<AutomationEvent["about"]>;
  const linear = { name: "linear" };
  const github = { name: "github" };
  const said: ReadonlyArray<{
    readonly about: Omit<About, "project">;
    readonly en: string;
    readonly fr: string;
  }> = [
    {
      about: { code: "partlyConnected", field: "issues", sources: [github], others: [linear] },
      en: "GitHub is not connected for Atelier: only issues from Linear start this automation",
      fr: "GitHub n'est pas connecté pour Atelier : seuls les tickets de Linear démarrent cette automatisation",
    },
    {
      about: {
        code: "partlyFound",
        field: "pullRequests",
        sources: [
          { name: "github", scope: "acme/web" },
          { name: "github", scope: "acme/api" },
        ],
        others: [{ name: "github", scope: "acme/docs" }],
      },
      en: "acme/web and acme/api were not found for Atelier: only pull requests from acme/docs start this automation",
      fr: "acme/web et acme/api sont introuvables pour Atelier : seules les pull requests de acme/docs démarrent cette automatisation",
    },
    {
      about: { code: "nothingRead", sources: [linear, github] },
      en: "Nothing can start this automation: neither Linear nor GitHub can be read for Atelier",
      fr: "Rien ne peut démarrer cette automatisation : ni Linear ni GitHub ne peut être lu pour Atelier",
    },
    {
      about: { code: "nothingRead", sources: [linear] },
      en: "Nothing can start this automation: Linear cannot be read for Atelier",
      fr: "Rien ne peut démarrer cette automatisation : impossible de lire Linear pour Atelier",
    },
    {
      about: { code: "sourceGone", name: "linear", scope: "VEL" },
      en: "The team VEL has not been found in Atelier for about an hour. What comes there starts nothing. If it comes back, the automation starts again from then",
      fr: "L'équipe VEL est introuvable dans Atelier depuis environ une heure. Ce qui y arrive ne démarre rien. Si elle revient, l'automatisation repart de ce moment",
    },
    {
      about: { code: "unavailable", name: "linear", scope: "VEL" },
      en: "The team VEL does not answer for Atelier: what it holds will start once it is back",
      fr: "L'équipe VEL ne répond pas pour Atelier : ce qu'elle contient démarrera à son retour",
    },
    {
      about: { code: "answersAgain", name: "jira", scope: "OPS" },
      en: "The Jira project OPS answers again for Atelier",
      fr: "Le projet Jira OPS répond de nouveau pour Atelier",
    },
    {
      about: { code: "unavailable", name: "github", scope: "acme/web" },
      en: "The repository acme/web does not answer for Atelier: what it holds will start once it is back",
      fr: "Le dépôt acme/web ne répond pas pour Atelier : ce qu'il contient démarrera à son retour",
    },
    {
      about: { code: "unavailable", name: "linear" },
      en: "Linear did not answer for Atelier",
      fr: "Linear n'a pas répondu pour Atelier",
    },
  ];

  it.each(["en", "fr"] as const)(
    "names each, and warns only when none is read (%s)",
    async (to) => {
      await using _window = await seed();
      server.detail = ran("completed", approved);
      server.pages[""] = {
        next: null,
        entries: said.map(({ about }, index) => ({
          kind: "event",
          id: `${20 - index}`,
          event: {
            kind: "missed",
            reason: "In the words of the server.",
            about: { ...about, project: "p" },
            firstAt: at(24, 9, 30 - index),
            lastAt: at(24, 9, 30 - index),
            count: 1,
          },
        })),
      };
      await using screen = await render(<RoutedRun />, { locale: to });
      const name = to === "en" ? "History" : "Historique";
      await userEvent.click(screen.getByRole("button", { name, exact: true }));
      const history = screen.getByRole("complementary", { name });
      for (const each of said) {
        await expect.element(history.getByText(each[to], { exact: true })).toBeVisible();
      }
      await expect
        .element(history.getByRole("img", { name: to === "en" ? "Warning" : "Avertissement" }))
        .toHaveLength(2);
    },
  );
});

/** Its last entry says where the next page starts. */
const cutAfter = (...entries: ReadonlyArray<AutomationHistoryEntry>): AutomationHistoryResult => ({
  entries,
  next: automationHistoryPlace(entries.at(-1)!),
});

it("shows older ones when asked, under the day they go on with", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  const latest = cutAfter(line("run-9", at(24, 9)));
  server.pages = {
    "": latest,
    [latest.next!]: { entries: [line("run-8", at(24, 8)), line("run-7", at(23, 8))], next: null },
  };
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await expect.element(history.getByRole("link")).toHaveLength(1);
  await userEvent.click(history.getByRole("button", { name: "Show older ones" }));
  await expect.element(history.getByRole("link")).toHaveLength(3);
  await expect.element(history.getByRole("heading", { name: "today" })).toHaveLength(1);
  await expect.element(history.getByRole("heading", { name: "yesterday" })).toBeVisible();
  await expect
    .element(history.getByRole("button", { name: "Show older ones" }))
    .not.toBeInTheDocument();
});

it("keeps the lines read when the next ones cannot be, and lets them be asked for again", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  const latest = cutAfter(line("run-9", at(24, 9)));
  const before = latest.next!;
  server.pages = { "": latest, [before]: { entries: [line("run-8", at(24, 8))], next: null } };
  server.unreadPages = new Set([before]);
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await userEvent.click(history.getByRole("button", { name: "Show older ones" }));
  await expect.element(history.getByText("The older ones could not be read.")).toBeVisible();
  await expect.element(history.getByRole("link")).toHaveLength(1);
  await userEvent.click(history.getByRole("button", { name: "Try again" }));
  await expect.element(history.getByRole("link")).toHaveLength(2);
  await expect.element(history.getByRole("alert")).not.toBeInTheDocument();
});

it("keeps every line in place as new runs come above", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  const old = [line("run-8", at(24, 8)), line("run-7", at(24, 7))];
  const latest = cutAfter(line("run-9", at(24, 9)));
  server.pages = { "": latest, [latest.next!]: { entries: old, next: null } };
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await userEvent.click(history.getByRole("button", { name: "Show older ones" }));
  await expect.element(history.getByRole("link")).toHaveLength(3);

  // The latest page is full, and is cut in two.
  const first = cutAfter(line("run-11", at(24, 11)));
  const second = [line("run-10", at(24, 10)), line("run-9", at(24, 9))];
  server.pages = {
    ...server.pages,
    "": first,
    [first.next!]: { entries: second, next: null },
  };
  nowRan(ran("completed", approved, { updatedAt: at(24, 11) }));
  await expect.element(history.getByRole("link")).toHaveLength(5);
  const shown = history.getByRole("link").elements();
  expect(shown.map((each) => each.getAttribute("href")?.split("/").at(-1))).toEqual([
    "run-11",
    "run-10",
    "run-9",
    "run-8",
    "run-7",
  ]);
});

it("keeps the oldest line of a whole history on screen as one more joins", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  const old = [line("run-9", at(24, 9)), line("run-8", at(24, 8))];
  server.pages = { "": { entries: old, next: null } };
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await expect.element(history.getByRole("link")).toHaveLength(2);

  const first = cutAfter(line("run-10", at(24, 10)), line("run-9", at(24, 9)));
  server.pages = { "": first, [first.next!]: { entries: [old[1]!], next: null } };
  nowRan(ran("completed", approved, { updatedAt: at(24, 11) }));
  await expect.element(history.getByRole("link")).toHaveLength(3);
  await expect
    .element(history.getByRole("button", { name: "Show older ones" }))
    .not.toBeInTheDocument();
});

it("says where lines are missing when half of a page cannot be read", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  const old = line("run-8", at(24, 8));
  const latest = cutAfter(old);
  server.pages = {
    "": latest,
    [latest.next!]: { entries: [line("run-7", at(24, 7))], next: null },
  };
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await userEvent.click(history.getByRole("button", { name: "Show older ones" }));
  await expect.element(history.getByRole("link")).toHaveLength(2);

  const first = cutAfter(line("run-11", at(24, 11)));
  server.pages = {
    ...server.pages,
    "": first,
    [first.next!]: { entries: [line("run-10", at(24, 10)), old], next: null },
  };
  server.unreadPages = new Set([first.next!]);
  nowRan(ran("completed", approved, { updatedAt: at(24, 11) }));
  const missing = history.getByText("Some of what happened here could not be read.");
  await expect.element(missing).toBeVisible();
  const [above, ...below] = history.getByRole("link").elements();
  expect(below).toHaveLength(2);
  expect(above!.compareDocumentPosition(missing.element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(missing.element().compareDocumentPosition(below[0]!)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  await userEvent.click(history.getByRole("button", { name: "Try again" }));
  await expect.element(history.getByRole("link")).toHaveLength(4);
  await expect.element(missing).not.toBeInTheDocument();
});

it("says an automation was deleted, on the page of its run and in its history", async () => {
  await using _window = await seed();
  server.deleted = true;
  server.detail = ran("completed", approved);
  await using screen = await render(<RoutedRun />);
  await expect.element(screen.getByText("This automation was deleted.")).toBeVisible();
  const history = await openHistory(screen);
  await expect.element(history.getByText("This automation was deleted.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
});

it.each([
  {
    name: "paused before its turn came",
    status: "cancelled",
    more: { pausedBeforeStart: true },
    said: "VEL-50: not started, it was paused first",
  },
  {
    name: "that no longer suited its trigger",
    status: "skipped",
    more: {},
    said: "VEL-50: ignored, it no longer suits what starts it",
  },
] as const)("says why a run $name did nothing, as the history does", async (each) => {
  await using _window = await seed();
  server.source = { ...source(), ...each.more };
  server.detail = ran(each.status, [], { endedAt: at(23, 17, 18) });
  server.pages[""] = {
    entries: [line("run-1", at(23, 17, 15), { status: each.status, item, ...each.more })],
    next: null,
  };
  await using screen = await render(<RoutedRun />);
  await expect.element(screen.getByRole("status").getByText(each.said)).toBeVisible();
  await expect.element(screen.getByText(/stopped before the end/)).not.toBeInTheDocument();
  const history = await openHistory(screen);
  await expect.element(history.getByRole("link").getByText(each.said)).toBeVisible();
});

const refusedOn = (updatedAt: string, pauses = 1) =>
  ran(
    "paused",
    [
      ...approved,
      step("say", {
        status: "failed",
        failure: {
          code: "refused",
          service: "linear",
          said: "Too long.",
          writes: "Bonjour",
          fixable: true,
        },
      }),
    ],
    { updatedAt, pauses },
  );
const TO_FIX: AutomationStepToFix = {
  step: "say",
  project: "p",
  values: { item: item.url, body: "Bonjour" },
  item: { ...item, service: "linear" },
};

it("finds the other issues of a project the step names by its folder", async () => {
  await using _window = await seed();
  server.detail = refusedOn(at(23, 17, 18));
  server.toFix = { ...TO_FIX, project: "/work/p" };
  await using _screen = await render(<RoutedRun />);
  await panel()
    .getByRole("button", { name: /VEL-50: Export CSV vide/ })
    .click();
  await expect.element(page.getByRole("button", { name: /VEL-58/ })).toBeVisible();
  expect(new Set(server.searched)).toEqual(new Set(["p"]));
});

it("corrects a refused step for this run, and sends only what was changed", async () => {
  await using _window = await seed();
  server.detail = refusedOn(at(23, 17, 18));
  server.toFix = { ...TO_FIX, isApproved: true };
  server.answers = {
    "fix-item": { item: OTHER },
    "fix-step": { problems: [{ field: "body", code: "tooLong" }] },
  };
  await using _screen = await render(<RoutedRun />);
  await expect.element(panel().getByRole("heading", { name: "Correct the step" })).toBeVisible();
  await expect
    .element(panel().getByText(/Resuming asks for the same thing/))
    .not.toBeInTheDocument();
  await expect.element(panel().getByText(/not what was approved/)).not.toBeInTheDocument();

  await panel()
    .getByRole("button", { name: /VEL-50: Export CSV vide/ })
    .click();
  await page.getByRole("button", { name: /VEL-58/ }).click();
  // Its title is there before anything is sent, with what the person goes on typing.
  await expect
    .element(panel().getByRole("button", { name: /VEL-58: Export CSV sans lignes/ }))
    .toBeVisible();
  await panel().getByRole("textbox", { name: "Comment" }).fill("Bonjour encore");
  await expect.element(panel().getByText(/not what was approved/)).toBeVisible();

  await panel().getByRole("button", { name: "Resume at this step" }).click();
  await expect.element(panel().getByText("It is too long.")).toBeVisible();
  const sent = {
    id: "a1",
    runId: "run-1",
    pausedAt: at(23, 17, 18),
    step: "say",
    values: { item: OTHER.url, body: "Bonjour encore" },
  };
  expect(server.asked.at(-1)).toEqual({ what: "fix-step", input: sent });

  // Tried again by itself meanwhile: what was typed is still there, for the pause shown now.
  nowRan(ran("running", approved, { updatedAt: at(23, 17, 19), pauses: 1 }));
  nowRan(refusedOn(at(23, 17, 20), 2));
  await expect
    .element(panel().getByRole("textbox", { name: "Comment" }))
    .toHaveValue("Bonjour encore");
  server.answers = { "fix-step": { problems: [] } };
  await panel().getByRole("button", { name: "Resume at this step" }).click();
  await expect.element(page.getByText(/^Resumed at “Poser les questions”/)).toBeVisible();
  expect(server.asked.at(-1)?.input).toEqual({ ...sent, pausedAt: at(23, 17, 20) });
});

it("shows the address of an issue that could not be read", async () => {
  await using _window = await seed();
  server.detail = refusedOn(at(23, 17, 18));
  const { item: _unread, ...unread } = TO_FIX;
  server.toFix = unread;
  await using _screen = await render(<RoutedRun />);
  await expect
    .element(panel().getByRole("button", { name: "Issue", exact: true }))
    .toHaveTextContent(item.url);
});

it("says at once that an issue is closed or cannot be used, and keeps the one before", async () => {
  await using _window = await seed();
  server.detail = refusedOn(at(23, 17, 18));
  server.toFix = TO_FIX;
  server.answers = { "fix-item": { item: null, problem: "otherProject" } };
  await using _screen = await render(<RoutedRun />);
  const choose = async (address: string) => {
    await panel()
      .getByRole("button", { name: /VEL-50: / })
      .click();
    await page.getByRole("textbox", { name: "Search, or paste an address" }).fill(address);
    await userEvent.keyboard("{Enter}");
  };
  await choose("https://linear.app/v/issue/OTH-1");
  await expect.element(panel().getByText(/This issue is in another project/)).toBeVisible();
  await expect.element(panel().getByRole("button", { name: /VEL-50: / })).toBeVisible();
  server.answers = { "fix-item": { item: { ...OTHER, isClosed: true } } };
  await choose(OTHER.url);
  await expect.element(panel().getByText(/This issue is closed/)).toBeVisible();
  await expect.element(panel().getByRole("button", { name: /VEL-58: / })).toBeVisible();
});

it("does not resume on the issue before while another is looked up", async () => {
  await using _window = await seed();
  server.detail = refusedOn(at(23, 17, 18));
  server.toFix = TO_FIX;
  server.answers = { "fix-item": { item: OTHER }, "fix-step": { problems: [] } };
  await using _screen = await render(<RoutedRun />);
  const resume = panel().getByRole("button", { name: "Resume at this step" });
  const list = page.getByRole("textbox", { name: "Search, or paste an address" });
  await panel()
    .getByRole("button", { name: /VEL-50: / })
    .click();
  await expect.element(list).toBeVisible();
  // Aligned with its field: past it, the list would push the page aside.
  const edgeOf = (element: Element) => Math.round(element.getBoundingClientRect().right);
  const field = panel().getByRole("button", { name: /VEL-50: / });
  await expect
    .poll(() => edgeOf(list.element().closest('[data-slot="popover-popup"]')!))
    .toBe(edgeOf(field.element()));
  // Escape leaves the list alone, and not the panel under it.
  await userEvent.keyboard("{Escape}");
  await expect.element(list).not.toBeInTheDocument();
  await expect.element(resume).toBeEnabled();

  const found = Promise.withResolvers<void>();
  server.slow = found.promise;
  await panel()
    .getByRole("button", { name: /VEL-50: / })
    .click();
  await page.getByRole("button", { name: /VEL-58/ }).click();
  await expect.element(resume).toBeDisabled();
  // The keyboard stays where the choice was made.
  await expect.element(panel().getByRole("button", { name: /VEL-50: / })).toHaveFocus();
  found.resolve();
  await expect.element(panel().getByRole("button", { name: /VEL-58: / })).toHaveFocus();
  await resume.click();
  await expect.element(page.getByText(/^Resumed at “Poser les questions”/)).toBeVisible();
  expect(server.asked.at(-1)?.input).toMatchObject({ values: { item: OTHER.url } });
});

it("offers no correction to who may only read, nor while the write may have gone through", async () => {
  await using _window = await seed();
  server.detail = refusedOn(at(23, 17, 18));
  server.toFix = TO_FIX;
  server.mayFix = false;
  await using _screen = await render(<RoutedRun />);
  await expect.element(panel().getByText("Too long.", { exact: false }).first()).toBeVisible();
  await expect
    .element(panel().getByRole("heading", { name: "Correct the step" }))
    .not.toBeInTheDocument();
  await expect.element(panel().getByText("Bonjour", { exact: true })).toBeVisible();
});

it("says a step was corrected once it is done, and what it was done on", async () => {
  await using _window = await seed();
  const { graph, ...rest } = source();
  const steps = graph.steps.map((each) =>
    each.id === "say" && each.type === "issue" ? { ...each, issue: [{ text: OTHER.url }] } : each,
  );
  server.source = { ...rest, graph: { ...graph, steps }, fixed: ["say"] };
  const touched = [item, OTHER].map(({ name, title, url }) => ({
    kind: "issue",
    key: JSON.stringify(["linear", "linear.app", "vel", name]),
    address: {},
    title,
    url,
    state: null,
    steps: ["say"],
    origin: "step" as const,
  }));
  server.detail = {
    ...ran("completed", [...approved, step("say", { result: { commented: true } })]),
    references: touched,
  };
  await using screen = await render(<RoutedRun />);
  await userEvent.click(card(screen, /Poser les questions/));
  await expect.element(page.getByText(/^Done .*, after a correction$/)).toBeVisible();
  await expect
    .element(
      panel()
        .getByText(/VEL-58/)
        .first(),
    )
    .toBeVisible();
  await expect.element(panel().getByText(/VEL-50/)).not.toBeInTheDocument();
});

it("says a hidden word in the app's language, and sends the mark the server knows", async () => {
  await using _window = await seed();
  server.detail = refusedOn(at(23, 17, 18));
  server.toFix = {
    ...TO_FIX,
    values: { ...TO_FIX.values, body: "Clé [withheld]" },
    item: { ...item, title: "Fuite de [withheld]", service: "linear" },
  };
  server.answers = { "fix-step": { problems: [] } };
  await using _screen = await render(<RoutedRun />);
  await expect
    .element(panel().getByRole("button", { name: /VEL-50: Fuite de \[hidden\]/ }))
    .toBeVisible();
  const comment = panel().getByRole("textbox", { name: "Comment" });
  await expect.element(comment).toHaveValue("Clé [hidden]");
  await comment.fill("Clé [hidden] changée");
  await expect.element(comment).toHaveValue("Clé [hidden] changée");
  await panel().getByRole("button", { name: "Resume at this step" }).click();
  await expect.element(page.getByText(/^Resumed at “Poser les questions”/)).toBeVisible();
  expect(server.asked.at(-1)?.input).toMatchObject({ values: { body: "Clé [withheld] changée" } });
});

/** A run that could not read the description of what started it. */
const unreadStart = (
  failure: WorkflowStepFailure,
  run: Partial<WorkflowRunDetail["run"]> = {},
  more: Partial<WorkflowStep> = {},
) => ran("paused", [step("trigger/body", { status: "failed", failure, ...more })], run);

it.each([
  [
    { code: "disconnected", service: "linear", project: "p" },
    {},
    /Linear to reconnect/,
    /Linear turned the step down: its account is no longer connected/,
    "Reconnect Linear",
  ],
  [
    { code: "unavailable", service: "linear" },
    { resumesAt: at(23, 17, 23) },
    /Linear is not answering/,
    /Linear did not answer\. It tries again by itself/,
    "Resume at this step",
  ],
  [
    { code: "waiting", service: "linear" },
    { resumesAt: at(23, 17, 23) },
    /Linear asks to wait/,
    /Linear received too many requests and asks to wait\. It tries again by itself/,
    "Resume at this step",
  ],
  [
    { code: "missingItem", service: "linear" },
    {},
    /The issue or the pull request was not found/,
    /was not found: it was deleted, or the account can no longer see it/,
    "Resume at this step",
  ],
] as const)(
  "says why a run stopped on what started it, and what to do: %o",
  async (failure, run, short, long, action) => {
    await using _window = await seed();
    server.detail = unreadStart(failure, run);
    await using screen = await render(<RoutedRun />);
    const started = card(screen, /A new issue/);
    await expect.element(started).toHaveAccessibleName(short);
    await expect.element(started).toHaveAccessibleName(/stopped here/);
    await expect.element(started).not.toHaveAccessibleName(/Done/);
    await expect
      .element(panel().getByText(/^The description of VEL-50 could not be read\./))
      .toBeVisible();
    await expect.element(panel().getByText(long)).toBeVisible();
    await expect
      .element(
        panel().getByRole(action === "Reconnect Linear" ? "link" : "button", { name: action }),
      )
      .toBeVisible();
    await expect.element(panel().getByRole("button", { name: "Stop here" })).toBeVisible();
    await expect.element(panel().getByRole("link", { name: "Open VEL-50" })).toBeVisible();
    await expect.element(screen.getByText(/in Workflows/)).not.toBeInTheDocument();
  },
);

it("offers no correction when what stopped the run is what started it", async () => {
  await using _window = await seed();
  server.detail = unreadStart({ code: "missingItem", service: "linear", fixable: true });
  server.toFix = TO_FIX;
  await using _screen = await render(<RoutedRun />);
  await expect.element(panel().getByRole("button", { name: "Resume at this step" })).toBeVisible();
  await expect
    .element(panel().getByRole("heading", { name: "Correct the step" }))
    .not.toBeInTheDocument();
  await expect.element(panel().getByRole("textbox")).not.toBeInTheDocument();
});

it("resumes a run on what started it once its account works again", async () => {
  await using _window = await seed();
  server.detail = unreadStart({ code: "disconnected", service: "linear", project: "p" });
  await using screen = await render(<RoutedRun />);
  await expect.element(panel().getByRole("link", { name: "Reconnect Linear" })).toBeVisible();
  setConnected(true);
  await expect.element(card(screen, /A new issue.*Ready to resume/)).toBeVisible();
  server.onAsk = () =>
    nowRan(ran("running", [step("trigger/body", { status: "running", endedAt: null })]));
  await userEvent.click(panel().getByRole("button", { name: "Resume at this step" }));
  await expect.element(screen.getByText("Resumed at “A new issue”.")).toBeVisible();
  await expect.element(card(screen, /A new issue.*Running…/)).toBeVisible();
  nowRan(ran("running", [step("trigger/body"), step("ok/open", { status: "running" })]));
  await expect.element(card(screen, /A new issue.*VEL-50: Export CSV vide.*Done/)).toBeVisible();
  expect(server.asked.map(({ what }) => what)).toEqual(["resume"]);
});

it("keeps the service's words for a description it could not read, unexplained", async () => {
  await using _window = await seed();
  server.detail = unreadStart(
    { code: "failed", service: "linear" },
    {},
    { detail: "Linear says no [withheld]" },
  );
  await using _screen = await render(<RoutedRun />);
  await expect
    .element(panel().getByText("The description of VEL-50 could not be read."))
    .toBeVisible();
  await userEvent.click(panel().getByRole("button", { name: "Technical details" }));
  await expect.element(panel().getByText("Linear says no [hidden]")).toBeVisible();
});

it("says in the history that the description of what started a run could not be read", async () => {
  await using _window = await seed();
  server.detail = ran("completed", approved);
  const stopped = (runId: string, failure: WorkflowStepFailure) =>
    line(runId, at(23, 17), {
      status: "paused",
      endedAt: null,
      item,
      failed: { step: "trigger", tries: 1, failure },
    });
  server.pages = {
    "": {
      entries: [
        stopped("one", { code: "disconnected", service: "linear" }),
        stopped("two", { code: "failed" }),
      ],
      next: null,
    },
  };
  await using screen = await render(<RoutedRun />);
  const history = await openHistory(screen);
  await expect.element(history.getByText("VEL-50: Linear to reconnect")).toBeVisible();
  await expect
    .element(history.getByText("VEL-50: its description could not be read"))
    .toBeVisible();
});

it("in the new design, colours the path the run took and greys the other", async () => {
  await using _window = await seed();
  server.detail = ran("completed", [...approved, step("say", { result: { commented: true } })]);
  server.pages = { "": { entries: [line("run-1", at(23, 17, 15))], next: null } };
  await using screen = await render(
    <NewDesignFrame>
      <RoutedRun />
    </NewDesignFrame>,
  );
  await expect.element(card(screen, /Poser les questions.*Done/)).toBeVisible();
  const other = card(screen, /Ranger l'issue/);
  expect(getComputedStyle(other.element().firstElementChild!).opacity).toBe("0.4");
  const links = [...document.querySelectorAll("[data-link]")];
  expect(links.map((link) => link.getAttribute("data-link")).toSorted()).toEqual([
    "done",
    "done",
    "none",
  ]);
  const colours = new Set(links.map((link) => getComputedStyle(link).color));
  expect(colours.size).toBe(2);
  // Its runs show beside until a step is chosen.
  await expect
    .element(screen.getByRole("tab", { name: "Runs" }))
    .toHaveAttribute("aria-selected", "true");
  await expect
    .element(screen.getByRole("complementary", { name: "History" }).getByRole("link"))
    .toHaveAttribute("aria-current", "true");
  await userEvent.click(other);
  await expect.element(panel().getByText("This run did not go through this step")).toBeVisible();
});

it("in the new design, opens the step a run stopped on, to resume it", async () => {
  await using _window = await seed();
  server.detail = stoppedOn(lostAccount);
  server.connected = true;
  await using screen = await render(
    <NewDesignFrame>
      <RoutedRun />
    </NewDesignFrame>,
  );
  await expect
    .element(screen.getByRole("tab", { name: "Step" }))
    .toHaveAttribute("aria-selected", "true");
  await userEvent.click(panel().getByRole("button", { name: "Resume at this step" }));
  await vi.waitFor(() => expect(server.asked.map(({ what }) => what)).toEqual(["resume"]));
});

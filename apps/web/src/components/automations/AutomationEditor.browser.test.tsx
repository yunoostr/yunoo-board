import {
  type Automation,
  AutomationConflictError,
  AutomationGraphError,
  AutomationLossError,
  AutomationPausedError,
  type AutomationProblem,
  automationProblems,
  AutomationRunError,
  AutomationStorageError,
  type AutomationGraph,
  isAutomationStartInfo,
  type AutomationListResult,
  type AutomationTryInput,
  type AutomationTryResult,
  AutomationId,
  type AutomationPublishInput,
  type AutomationPublishLoss,
  type AutomationRunSource,
  type AutomationRunNowInput,
  type AutomationSetEnabledInput,
  type AutomationSummary,
  type AutomationUpdateDraftInput,
  AuthTerminalOperateScope,
  type Bot,
  BotId,
  type EnvironmentId,
  ProjectId,
  type ScheduledTask,
  ScheduledTaskId,
  ThreadId,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@yunoo/client-runtime/state/models";
import * as Cause from "effect/Cause";
import { useState } from "react";
import { AsyncResult } from "effect/reactivity";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { openCard, openedPanel, typeAtOnce, typesNothing } from "../../../test/automationPanel";
import { NewDesignFrame } from "../../../test/newDesignFrame";
import type { StartableWorkflows } from "@yunoo/client-runtime/state/codeWorkflows";
import type { LinkedMachine } from "~/state/linkedMachines";
import { act, fakeTimers, render, type Screen } from "../../../test/render";
import {
  completeConfirmDialogClose,
  readConfirmDialogState,
  respondToConfirmDialog,
  subscribeConfirmDialogHost,
} from "../../confirmDialog";

/** The automation as its server has it: a save on an older revision is a conflict. */
const server = vi.hoisted(() => ({
  graph: { trigger: { type: "manual" }, steps: [], links: [] } as AutomationGraph,
  revision: 1,
  saves: [] as Array<number>,
  /** How many times a graph was sent, the saves that failed among them. */
  sent: 0,
  /** Set, a save waits for it: a slow server. */
  held: null as Promise<void> | null,
  /** Reads of each automation wait for this, when set. */
  reads: new Map<string, Promise<void>>(),
  published: null as AutomationGraph | null,
  version: null as number | null,
  enabled: false,
  /** Whether this device may change automations. */
  mayWrite: true,
  /** Whether it may run code there: terminal access. */
  mayRunCode: true,
  /** The workflows written in code of its machine. */
  code: { names: [], state: "none" } as StartableWorkflows,
  /** Set, the next publish is refused for these. */
  refuse: null as ReadonlyArray<AutomationProblem> | null,
  /** Set, the next save fails. */
  failNext: false,
  /** Takes the next save, and its answer never comes back. */
  loseNext: false,
  names: [] as Array<string>,
  /** The name the server has. */
  name: "Rapport du lundi",
  /** What a try gives. */
  trial: null as AutomationTryResult | null,
  tryHeld: null as Promise<void> | null,
  /** What the automations page lists, when set. */
  list: null as AutomationListResult | null,
  /** The names asked for, as each request comes in. */
  nameAsked: [] as Array<string>,
  readCount: 0,
  /** Nothing of its draft makes sense to the server. */
  isUnreadable: false,
  /** Only its draft does not: it can start again from its published version. */
  canRestart: false,
  /** The runs asked to stop. */
  stopped: [] as Array<object>,
  /** Set, deleting it or stopping its run fails. */
  staysThere: false,
  /** Set, a name change waits for it. */
  nameHeld: null as Promise<void> | null,
  /** Set, a name change has had no answer in time once it resolves. */
  tooLate: null as Promise<void> | null,
  deletedIds: [] as Array<string>,
  /** How many times the list was asked for again. */
  listAsked: 0,
  /** The item each try was asked on, and the try each run for real was asked for. */
  tried: [] as Array<string | undefined>,
  ran: [] as Array<string | undefined>,
  /** Set, the next run for real fails with it. */
  runFails: null as AutomationRunError | Error | null,
  tryFails: null as AutomationRunError | null,
  /** The automation's newest run, as the live list and the run's own read give it. */
  runDetail: null as WorkflowRunDetail | null,
  /** The steps of `runDetail` as it ran them. */
  runSource: null as AutomationRunSource | null,
  /** Whether the thread of the bot at work has a question open; null before it is known. */
  threadAsks: null as boolean | null,
  /** When the draft last changed, as its server says it. */
  updatedAt: "2026-12-20T09:00:00.000Z",
  /** The projects of its machine, and the services the server gives for them. */
  projects: [] as ReadonlyArray<EnvironmentProject>,
  services: {} as NonNullable<Automation["services"]>,
  /** The bots of its machine. */
  bots: [] as Array<Bot>,
  /** What to do with the starts kept while paused, as each turning on asked. */
  heldAsked: [] as Array<string | undefined>,
  /** What is known of the linked machine a step names. */
  linked: { name: "Studio", isOff: false, isUnlinked: false, bots: null } as LinkedMachine,
  /** Set, a run for real waits for it. */
  runHeld: null as Promise<void> | null,
  /** Set, a publication waits for it, as for a start under way on the server. */
  publishHeld: null as Promise<void> | null,
  /** The scheduled tasks of its machine, and the thread they go on in. */
  tasks: [] as ReadonlyArray<ScheduledTask>,
  taskThread: null as Partial<EnvironmentThreadShell> | null,
  /** False: a server older than the changes of a task in the tab. */
  checksTasks: true,
  /** The folders whose branches were read, and what the read waits for. */
  branchesOf: [] as Array<string>,
  branchesHeld: null as Promise<void> | null,
  /** The branches of each project; null when they cannot be read. */
  branches: [] as ReadonlyArray<{ readonly name: string; readonly isDefault: boolean }> | null,
  /** The list of automations once read again; null for the one on screen. */
  listNow: null as AutomationListResult | null,
  /** What publishing gives up, counted as it is asked; null for a server that does not tell. */
  loss: null as AutomationPublishLoss | null,
  /** False: what it gives up cannot be read. */
  readsLoss: true,
  /** The drafts it was counted for, and what each publish said was agreed to. */
  counted: [] as Array<AutomationGraph["trigger"]>,
  agreed: [] as Array<AutomationPublishLoss | undefined>,
}));

const automation = (id = "a1"): Automation => ({
  id: AutomationId.make(id),
  name: id === "a1" ? server.name : "Tri des issues",
  enabled: server.enabled,
  publishedVersion: server.version,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: server.updatedAt,
  draft: {
    graph: server.graph,
    revision: server.revision,
    updatedAt: "2026-12-20T09:00:00.000Z",
    problems: [],
  },
  published: server.published,
  services: server.services,
});

/** Whether the server is connected yet, as the sidebar's connection says it. */
const connection = vi.hoisted(() => ({
  ids: ["mac" as EnvironmentId] as ReadonlyArray<EnvironmentId>,
  listeners: new Set<() => void>(),
  set(ids: ReadonlyArray<EnvironmentId>) {
    this.ids = ids;
    for (const listener of this.listeners) listener();
  },
}));

vi.mock(import("~/state/environments"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await original()),
    useEnvironment: ((environmentId: EnvironmentId) => ({
      environmentId,
      label: "Mac",
      serverConfig: {
        environment: {
          capabilities: {
            ...(server.checksTasks ? { automationTaskEdits: true } : {}),
            ...(server.loss === null ? {} : { automationPublishLoss: true }),
          },
        },
      },
    })) as never,
    useConnectedEnvironmentIds: () =>
      useSyncExternalStore(
        (listener) => {
          connection.listeners.add(listener);
          return () => connection.listeners.delete(listener);
        },
        () => connection.ids,
      ),
  };
});

vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: (environmentId) => ({ environmentId, bots: server.bots, loaded: true }),
  useBotLayouts: () => [],
}));

vi.mock(import("~/state/linkedMachines"), () => ({
  useLinkedMachines: (_, ids) => new Map(ids.map((id) => [id, server.linked])),
}));

vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => server.projects,
  useThreadShell: () =>
    server.threadAsks === null
      ? null
      : ({
          hasPendingUserInput: server.threadAsks,
          hasPendingApprovals: false,
        } as EnvironmentThreadShell),
}));

vi.mock(import("~/state/scheduledTaskThread"), () => ({
  useScheduledTaskThread: (_, threadId) =>
    threadId === null ? null : (server.taskThread as EnvironmentThreadShell | null),
}));
vi.mock("~/state/use-atom-query-runner", () => ({
  // The list of automations, as it is by now.
  useAtomQueryRunner: () => () =>
    Promise.resolve(AsyncResult.success(server.listNow ?? server.list ?? { automations: [] })),
}));

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScopeDenied: (_, scope) =>
    scope === AuthTerminalOperateScope ? !server.mayRunCode : !server.mayWrite,
}));

vi.mock(import("~/state/codeWorkflows"), async (original) => ({
  ...(await original()),
  useStartableWorkflows: () => server.code,
}));

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { cancelWorkflowRun } = actual.serverEnvironment;
  const allowed = Atom.make(true);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      cancelWorkflowRun: { ...cancelWorkflowRun, permissionAtom: () => allowed },
    },
  };
});

vi.mock(import("~/state/query"), async (original) => {
  const real = await original();
  // The list of automations answers from `server.list`; every other query as it is.
  const useEnvironmentQuery: typeof real.useEnvironmentQuery = (atom, resolve) => {
    const view = real.useEnvironmentQuery(atom, resolve);
    const label = String(atom?.label?.[0] ?? "");
    if (label.includes("automations:list")) {
      const refresh = () => {
        server.listAsked += 1;
        view.refresh();
      };
      return server.list === null
        ? { ...view, refresh }
        : { ...view, refresh, data: server.list as typeof view.data };
    }
    if (label.includes("scheduled-tasks:live")) {
      const data = { tasks: server.tasks, timeZone: "Europe/Paris" };
      return { ...view, data: data as typeof view.data };
    }
    if (label.includes("workflows:live") && server.runDetail !== null) {
      return {
        ...view,
        data: { workflows: [], runs: [server.runDetail.run], questions: [] } as typeof view.data,
      };
    }
    if (label.includes("workflows:run") && server.runDetail !== null) {
      return { ...view, data: server.runDetail as typeof view.data };
    }
    if (label.includes("automations:run") && server.runSource !== null) {
      return { ...view, data: server.runSource as typeof view.data };
    }
    return view;
  };
  return { ...real, useEnvironmentQuery };
});

vi.mock(import("./automationDraftSaves"), async (original) => {
  const real = await original();
  // The delay of a rename ends when a test says so, however slow the machine.
  const answeredWithin: typeof real.answeredWithin = (answer, ms, late) =>
    server.tooLate === null
      ? real.answeredWithin(answer, ms, late)
      : Promise.race([answer, server.tooLate.then(() => late)]);
  return { ...real, answeredWithin };
});

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand:
    (command: { readonly label: string }) =>
    async (call: {
      readonly input: AutomationUpdateDraftInput &
        Partial<
          AutomationPublishInput &
            AutomationSetEnabledInput &
            AutomationRunNowInput &
            AutomationTryInput & { readonly cwd: string }
        >;
    }) => {
      if (command.label.endsWith(":read-refs")) {
        server.branchesOf.push(call.input.cwd ?? "");
        await server.branchesHeld;
        return server.branches === null
          ? AsyncResult.failure(Cause.fail(new Error("no git")))
          : AsyncResult.success({ isRepo: true, refs: server.branches });
      }
      if (command.label.endsWith(":read")) {
        server.readCount += 1;
        await server.reads.get(call.input.id);
        if (server.isUnreadable) {
          return AsyncResult.failure(
            Cause.fail(
              new AutomationStorageError({
                operation: "read",
                cause: "steps",
                unreadable: true,
                ...(server.canRestart ? { canRestart: true } : {}),
              }),
            ),
          );
        }
        return AsyncResult.success(automation(call.input.id));
      }
      if (command.label.endsWith(":read-publish-loss")) {
        server.counted.push(server.graph.trigger);
        return server.readsLoss
          ? AsyncResult.success(server.loss)
          : AsyncResult.failure(Cause.fail(new Error("cut")));
      }
      if (command.label.endsWith(":publish") && server.refuse !== null) {
        return AsyncResult.failure(
          Cause.fail(new AutomationGraphError({ problems: server.refuse })),
        );
      }
      if (command.label.endsWith(":publish")) {
        await server.publishHeld;
        if (call.input.baseVersion !== server.version) {
          return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "version" })));
        }
        if (call.input.revision !== server.revision) {
          return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "draft" })));
        }
        const { agreed } = call.input;
        server.agreed.push(agreed);
        // As the server does: no more is given up than what was agreed to.
        if (server.loss !== null && agreed !== undefined && server.loss.starts > agreed.starts) {
          return AsyncResult.failure(Cause.fail(new AutomationLossError({ loss: server.loss })));
        }
        server.published = server.graph;
        server.version = (server.version ?? 0) + 1;
        return AsyncResult.success(automation());
      }
      if (command.label.endsWith(":run-now")) {
        if (!server.enabled) {
          return AsyncResult.failure(
            Cause.fail(new AutomationPausedError({ id: AutomationId.make(call.input.id) })),
          );
        }
        if (call.input.version !== server.version) {
          return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "version" })));
        }
        server.ran.push(call.input.tryId);
        await server.runHeld;
        if (server.runFails !== null) {
          const failure = server.runFails;
          server.runFails = null;
          return AsyncResult.failure(Cause.fail(failure));
        }
        return AsyncResult.success({});
      }
      if (command.label.endsWith(":try")) {
        server.tried.push(call.input.item);
        await server.tryHeld;
        if (server.tryFails !== null) return AsyncResult.failure(Cause.fail(server.tryFails));
        return AsyncResult.success(server.trial ?? { on: null, steps: [] });
      }
      if (command.label.endsWith(":cancel")) {
        if (server.staysThere) return AsyncResult.failure(Cause.fail(new Error("locked")));
        server.stopped.push(call.input);
        return AsyncResult.success({});
      }
      if (command.label.endsWith(":delete")) {
        if (server.staysThere) return AsyncResult.failure(Cause.fail(new Error("locked")));
        server.deletedIds.push(call.input.id);
        return AsyncResult.success({ stoppedRuns: 0 });
      }
      if (command.label.endsWith(":restart-draft")) {
        if (server.staysThere) return AsyncResult.failure(Cause.fail(new Error("locked")));
        server.isUnreadable = false;
        server.graph = server.published ?? server.graph;
        return AsyncResult.success(automation());
      }
      if (command.label.endsWith(":set-enabled")) {
        server.enabled = call.input.enabled ?? server.enabled;
        server.heldAsked.push(call.input.held);
        return AsyncResult.success(automation());
      }
      if (!command.label.endsWith(":update-draft")) throw new Error(command.label);
      // A name alone changes no revision, as the server does: it is not what a conflict guards.
      if (call.input.graph === undefined && call.input.name !== undefined) {
        const asked = call.input.name;
        server.nameAsked.push(asked);
        await server.nameHeld;
        server.names.push(asked);
        server.name = asked;
        return AsyncResult.success(automation());
      }
      server.sent += 1;
      await server.held;
      if (server.failNext) {
        server.failNext = false;
        return AsyncResult.failure(Cause.fail(new Error("offline")));
      }
      // As the server does: what the canvas cannot draw is refused.
      const problems =
        call.input.graph === undefined
          ? []
          : automationProblems(call.input.graph, { publishing: false });
      if (problems.length > 0) {
        return AsyncResult.failure(Cause.fail(new AutomationGraphError({ problems })));
      }
      server.saves.push(call.input.revision);
      if (call.input.revision !== server.revision) {
        return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "draft" })));
      }
      if (call.input.name !== undefined) server.names.push(call.input.name);
      server.graph = call.input.graph ?? server.graph;
      server.revision += 1;
      server.updatedAt = `2026-12-20T09:00:0${server.revision}.000Z`;
      if (server.loseNext) {
        server.loseNext = false;
        return AsyncResult.failure(Cause.fail(new Error("offline")));
      }
      return AsyncResult.success(automation());
    },
}));

import { AutomationEditor } from "./AutomationEditor";
import { infoPaths } from "./automationInfos";

/** The editor as its route draws it, with the history the address would keep. */
function RoutedEditor(props: { readonly automationId: string }) {
  const [showHistory, setShowHistory] = useState(false);
  return (
    <AutomationEditor
      environmentId={"mac" as EnvironmentId}
      automationId={props.automationId}
      showHistory={showHistory}
      onHistory={setShowHistory}
    />
  );
}

const editor = (automationId = "a1") => <RoutedEditor automationId={automationId} />;

/** Opens a1, then a2 when asked, as a link from one automation to another does. */
function Switcher() {
  const [automationId, setAutomationId] = useState("a1");
  return (
    <>
      <button type="button" onClick={() => setAutomationId("a2")}>
        Open the other one
      </button>
      {editor(automationId)}
    </>
  );
}

/** Leaves by the breadcrumb, as a person does. */
const leave = () => userEvent.click(page.getByRole("link", { name: "Automations" }));
const pathOf = (screen: Screen) => screen.router?.state.location.pathname;

/** What a try is on: under the title bar in the narrow window of these tests, not in it. */
const triedOn = (screen: Screen, item: string) => screen.getByText(`Try on ${item}`).last();

const addNotify = async () => {
  const adds = page.getByRole("button", { name: /^Add a step/ });
  await userEvent.click(adds.last());
  await userEvent.click(page.getByRole("button", { name: "Notify me in Yunoo" }));
};

const freshServer = () => {
  server.linked = { name: "Studio", isOff: false, isUnlinked: false, bots: null };
  server.graph = { trigger: { type: "manual" }, steps: [], links: [] };
  server.revision = 1;
  server.saves = [];
  server.sent = 0;
  server.held = null;
  server.reads = new Map();
  server.published = null;
  server.version = null;
  server.enabled = false;
  server.mayWrite = true;
  server.mayRunCode = true;
  server.code = { names: [], state: "none" };
  server.refuse = null;
  server.failNext = false;
  server.loseNext = false;
  server.names = [];
  server.name = "Rapport du lundi";
  server.nameAsked = [];
  server.list = null;
  server.trial = null;
  server.tryHeld = null;
  server.readCount = 0;
  server.isUnreadable = false;
  server.staysThere = false;
  server.canRestart = false;
  server.stopped = [];
  server.nameHeld = null;
  server.tooLate = null;
  server.deletedIds = [];
  server.listAsked = 0;
  server.tried = [];
  server.ran = [];
  server.runHeld = null;
  server.publishHeld = null;
  server.runFails = null;
  server.runDetail = null;
  server.runSource = null;
  server.tryFails = null;
  server.threadAsks = null;
  server.bots = [];
  server.projects = [];
  server.updatedAt = "2026-12-20T09:00:00.000Z";
  server.services = { p: { issues: "github", pullRequests: "github" } };
  server.heldAsked = [];
  server.tasks = [];
  server.taskThread = null;
  server.checksTasks = true;
  server.loss = null;
  server.readsLoss = true;
  server.counted = [];
  server.agreed = [];
  server.branchesOf = [];
  server.branchesHeld = null;
  server.branches = [
    { name: "main", isDefault: false },
    { name: "trunk", isDefault: true },
  ];
  server.listNow = null;
  connection.ids = ["mac" as EnvironmentId];
};

/** The app's confirm dialog, answered "stay" each time: what it was asked, in order. */
const confirmHost = (answer = false) => {
  const asked: Array<string> = [];
  const buttons: Array<string | undefined> = [];
  const unsubscribe = subscribeConfirmDialogHost(() => {
    const state = readConfirmDialogState();
    if (state.status === "confirming") {
      asked.push(state.message);
      buttons.push(state.confirmLabel);
      queueMicrotask(() => respondToConfirmDialog(answer));
    } else if (state.status === "closing") queueMicrotask(completeConfirmDialogClose);
  });
  return { asked, buttons, [Symbol.dispose]: unsubscribe };
};

it("left within the half second, sends the change at once", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await screen.unmount();
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(1));
});

it("left and opened again at once while a save is slow, loses nothing and conflicts with nothing", async () => {
  freshServer();
  const slow = Promise.withResolvers<void>();
  server.held = slow.promise;
  {
    await using first = await render(editor());
    await addNotify();
    await first.unmount();
  }
  await using second = await render(editor());
  // It opens once the save has its answer, on the step that save carried.
  await expect.element(second.getByRole("button", { name: /^Notify me/ })).not.toBeInTheDocument();
  slow.resolve();
  await expect.element(second.getByRole("button", { name: /^Notify me/ })).toBeVisible();
  await addNotify();
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(2), { timeout: 3_000 });
  expect(server.saves).toEqual([1, 2]);
  await expect
    .element(page.getByText("This automation was changed in another window."))
    .not.toBeInTheDocument();
});

it("changed in another window, erases nothing and says so", async () => {
  freshServer();
  await using screen = await render(editor());
  // Another window saves first.
  server.revision = 2;
  await addNotify();
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Notify me/ })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(1));
});

it("left while another window's change stands, asks first", async () => {
  freshServer();
  using host = confirmHost();
  await using screen = await render(editor());
  server.revision = 2;
  await addNotify();
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .toBeVisible();
  await leave();
  await vi.waitFor(() => expect(host.asked).toHaveLength(1));
  expect(pathOf(screen)).toBe("/");
});

it("left within the half second, waits for the save and asks only when it fails", async () => {
  freshServer();
  using host = confirmHost();
  {
    await using screen = await render(editor());
    await addNotify();
    await leave();
    await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations"));
    expect(server.graph.steps).toHaveLength(1);
    expect(host.asked).toEqual([]);
  }
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  // Another window saved in between: the save made on leaving is a conflict.
  server.revision = 5;
  await leave();
  await vi.waitFor(() => expect(host.asked).toHaveLength(1));
  expect(pathOf(screen)).toBe("/");
});

it("switched to another automation, never shows or changes the first one meanwhile", async () => {
  freshServer();
  const slowFirst = Promise.withResolvers<void>();
  server.reads.set("a1", slowFirst.promise);
  await using screen = await render(<Switcher />);
  await userEvent.click(screen.getByRole("button", { name: "Open the other one" }));
  await expect.element(screen.getByText("Tri des issues")).toBeVisible();
  slowFirst.resolve();
  await slowFirst.promise;
  // A change made after the first read came back: by then it would have taken the editor over.
  await addNotify();
  await expect.element(screen.getByText("Rapport du lundi")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Tri des issues")).toBeVisible();
});

it("kept after a refused Apply, turns on this window's version, not the other's", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await vi.waitFor(() => expect(server.revision).toBe(2));
  // The other window saves its own draft after this one.
  server.graph = {
    trigger: { type: "manual" },
    steps: [{ id: "other", title: "Other", type: "wait" }],
    links: [{ from: "trigger", to: "other" }],
  };
  server.revision = 3;
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .toBeVisible();
  expect(server.version).toBe(null);
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await vi.waitFor(() => expect(server.revision).toBe(4));
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() => expect(server.version).toBe(1));
  expect(server.published?.steps.map((step) => step.type)).toEqual(["notify"]);
});

/** Changed in another window once this one had saved: turning it on is refused. */
const refusedOnce = async (screen: Screen) => {
  await addNotify();
  await vi.waitFor(() => expect(server.revision).toBe(2));
  server.revision = 3;
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .toBeVisible();
};
const nameOfStep = (screen: Screen) => screen.getByRole("textbox", { name: "Name of the step" });

it("saves by itself what is typed while “Keep my version” reads the server", async () => {
  freshServer();
  await using screen = await render(editor());
  await refusedOnce(screen);
  const slow = Promise.withResolvers<void>();
  server.reads.set("a1", slow.promise);
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await userEvent.fill(nameOfStep(screen), "Tell me");
  slow.resolve();
  await vi.waitFor(() => expect(server.graph.steps[0]?.title).toBe("Tell me"), { timeout: 3_000 });
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() => expect(server.published?.steps[0]?.title).toBe("Tell me"));
});

it.each([
  {
    press: "Try again",
    before: async (screen: Screen) => {
      server.failNext = true;
      await addNotify();
      await expect.element(screen.getByText("The change was not saved.")).toBeVisible();
    },
  },
  {
    press: "Turn on",
    before: async () => {
      await addNotify();
      await vi.waitFor(() => expect(server.revision).toBe(2));
    },
  },
  { press: "Keep my version", before: refusedOnce },
])("“$press” takes the place of the save that was waiting", async ({ before, press }) => {
  freshServer();
  await using screen = await render(editor());
  await before(screen);
  const field = nameOfStep(screen).element();
  const button = screen.getByRole("button", { name: press }).element();
  const sent = server.sent;
  using _timers = fakeTimers();
  // The last key leaves a save waiting, and the one asked for is lost before it goes.
  await act(() => typeAtOnce(field, "Tell me"));
  server.failNext = true;
  await act(async () => void (button as HTMLButtonElement).click());
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(server.failNext).toBe(false);
  expect(server.sent - sent).toBe(1);
  expect(server.graph.steps[0]?.title ?? "").toBe("");
});

const notSaved = (screen: Screen) => screen.getByText("The change was not saved.");
const elsewhere = (screen: Screen) =>
  screen.getByText("This automation was changed in another window.");
/** The connection drops, and comes back. */
const reconnect = async () => {
  await act(() => connection.set([]));
  await act(() => connection.set(["mac" as EnvironmentId]));
};

it("typing on after “Keep my version” while the connection drops, saves it all by itself", async () => {
  freshServer();
  await using screen = await render(editor());
  await refusedOnce(screen);
  // The server takes the first save and its answer is lost; the next one never leaves.
  server.loseNext = true;
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await expect.element(notSaved(screen)).toBeVisible();
  expect(server.revision).toBe(4);
  server.failNext = true;
  await userEvent.fill(nameOfStep(screen), "Tell me");
  await vi.waitFor(() => expect(server.failNext).toBe(false), { timeout: 3_000 });
  await reconnect();
  await vi.waitFor(() => expect(server.graph.steps[0]?.title).toBe("Tell me"));
  await expect.element(notSaved(screen)).not.toBeInTheDocument();
  await expect.element(elsewhere(screen)).not.toBeInTheDocument();
});

it("whose last save lost its answer, stops saying it was not saved once connected again", async () => {
  freshServer();
  await using screen = await render(editor());
  server.loseNext = true;
  await addNotify();
  await expect.element(notSaved(screen)).toBeVisible();
  await reconnect();
  await expect.element(notSaved(screen)).not.toBeInTheDocument();
  await expect.element(elsewhere(screen)).not.toBeInTheDocument();
  expect(server.revision).toBe(2);
});

it("undone after a save that lost its answer, takes it back on the server too", async () => {
  freshServer();
  await using screen = await render(editor());
  server.loseNext = true;
  await addNotify();
  await expect.element(notSaved(screen)).toBeVisible();
  expect(server.graph.steps).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(0), { timeout: 3_000 });
  await expect.element(notSaved(screen)).not.toBeInTheDocument();
});

it("connected again after another window's change, still asks which one to keep", async () => {
  freshServer();
  await using screen = await render(editor());
  server.failNext = true;
  await addNotify();
  await expect.element(notSaved(screen)).toBeVisible();
  server.revision = 2;
  await reconnect();
  await expect.element(elsewhere(screen)).toBeVisible();
  expect(server.graph.steps).toHaveLength(0);
});

it("“Keep my version” is chosen once while it reads the server", async () => {
  freshServer();
  await using screen = await render(editor());
  await refusedOnce(screen);
  const slow = Promise.withResolvers<void>();
  server.reads.set("a1", slow.promise);
  const keep = screen.getByRole("button", { name: "Keep my version" });
  await userEvent.click(keep);
  await expect.element(keep).toBeDisabled();
  slow.resolve();
  await vi.waitFor(() => expect(server.revision).toBe(4));
  await expect.element(keep).not.toBeInTheDocument();
});

const notify = { id: "tell", title: "Tell me", type: "notify", message: [{ text: "Hi" }] } as const;

it("shows no change to apply when what runs has the same steps written in another order", async () => {
  freshServer();
  server.graph = {
    trigger: { type: "manual" },
    steps: [notify],
    links: [{ from: "trigger", to: "tell" }],
  };
  server.published = {
    links: [{ to: "tell", from: "trigger" }],
    steps: [{ message: [{ text: "Hi" }], type: "notify", title: "Tell me", id: "tell" }],
    trigger: { type: "manual" },
  };
  server.version = 1;
  await using screen = await render(editor());
  await expect.element(screen.getByRole("button", { name: /^Tell me/ })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Apply the changes" }))
    .not.toBeInTheDocument();
});

it("with a step of a newer version, shows it all and changes nothing", async () => {
  freshServer();
  server.graph = {
    trigger: { type: "manual" },
    steps: [
      {
        id: "later",
        title: "Later",
        type: "unsupported",
        original: { id: "later", title: "Later", type: "teleport" },
      },
    ],
    links: [{ from: "trigger", to: "later" }],
  };
  await using screen = await render(editor());
  await expect.element(screen.getByText(/comes from a newer version of Yunoo/)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /^Add a step/ }).first())
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  // Its name and deleting it are not the graph: they stay at hand.
  await expect.element(screen.getByRole("button", { name: "More" })).toBeVisible();
});

it("without the right to change automations, shows them and offers nothing to try again", async () => {
  freshServer();
  server.mayWrite = false;
  await using screen = await render(editor());
  await expect
    .element(screen.getByText("This device can look at automations, not change them."))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /^Add a step/ }).first())
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
});

it("adds a step that starts a workflow written in code, chosen among those of the machine", async () => {
  freshServer();
  server.code = { names: ["report", "tidy"], state: "read" };
  await using screen = await render(editor());
  await userEvent.click(page.getByRole("button", { name: /^Add a step/ }).last());
  await userEvent.click(page.getByRole("button", { name: "Run a workflow" }));
  const panel = page.elementLocator(await openedPanel());
  await userEvent.click(panel.getByRole("combobox", { name: "The workflow" }));
  expect(page.getByRole("option").elements()).toHaveLength(2);
  await userEvent.click(page.getByRole("option", { name: "tidy" }));
  await expect.element(screen.getByRole("button", { name: /^Run a workflow.*tidy/ })).toBeVisible();
  await userEvent.click(panel.getByRole("textbox", { name: "What it gives the workflow" }));
  await userEvent.keyboard("Monday");
  await expect
    .poll(() => server.graph.steps[0])
    .toMatchObject({ type: "workflow", workflow: "tidy", payload: [{ text: "Monday" }] });
});

it.each([
  { why: "no workflow runs there", code: { names: [], state: "none" }, mayRunCode: true },
  {
    why: "the device may not run code",
    code: { names: ["tidy"], state: "read" },
    mayRunCode: false,
  },
] as const)("does not offer a step that starts a workflow when $why", async (given) => {
  freshServer();
  server.code = given.code;
  server.mayRunCode = given.mayRunCode;
  await using _screen = await render(editor());
  await userEvent.click(page.getByRole("button", { name: /^Add a step/ }).last());
  await expect.element(page.getByRole("button", { name: "Notify me in Yunoo" })).toBeVisible();
  expect(page.getByRole("button", { name: "Run a workflow" }).elements()).toHaveLength(0);
});

it.each([
  { code: { names: [], state: "none" }, says: "No workflow written in code runs on this machine." },
  { code: { names: [], state: "unread" }, says: "The workflows could not be read." },
  {
    code: { names: ["report"], state: "read" },
    says: "No workflow of this name runs on this server.",
  },
] as const)("keeps the name of a workflow that is not there: $says", async ({ code, says }) => {
  freshServer();
  server.code = code;
  server.graph = {
    trigger: { type: "manual" },
    steps: [{ id: "it", title: "", type: "workflow", workflow: "tidy" }],
    links: [{ from: "trigger", to: "it" }],
  };
  await using _screen = await render(editor());
  await openCard("it");
  const panel = page.elementLocator(await openedPanel());
  await expect
    .element(panel.getByRole("combobox", { name: "The workflow" }))
    .toHaveTextContent("tidy");
  await expect.element(panel.getByText(says)).toBeVisible();
});

it("says once that a workflow is not there when that is why it was refused", async () => {
  freshServer();
  server.code = { names: ["report"], state: "read" };
  server.graph = {
    trigger: { type: "manual" },
    steps: [{ id: "it", title: "", type: "workflow", workflow: "tidy" }],
    links: [{ from: "trigger", to: "it" }],
  };
  server.refuse = [{ code: "unknownWorkflow", step: "it", detail: "workflow", message: "" }];
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await openCard("it");
  const panel = page.elementLocator(await openedPanel());
  const said = panel.getByText("No workflow of this name runs on this server.");
  await expect.element(said).toBeVisible();
  expect(said.elements()).toHaveLength(1);
});

it("takes a step out with Delete only from the canvas, and says so with the focus after it", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await expect.element(page.getByText("“Notify me in Yunoo” added")).toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^Notify me/ })).toHaveFocus();
  // From the panel, the key is not the canvas's: the step stays.
  (screen.getByRole("button", { name: "Close" }).element() as HTMLElement).focus();
  await userEvent.keyboard("{Delete}");
  await expect.element(screen.getByRole("button", { name: /^Notify me/ })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await userEvent.keyboard("{Delete}");
  await expect.element(screen.getByRole("button", { name: /^Notify me/ })).not.toBeInTheDocument();
  await expect.element(page.getByText("“Notify me” taken out")).toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^When I start it/ })).toHaveFocus();
  // Undone and done again, by its buttons.
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  await expect.element(screen.getByRole("button", { name: /^Notify me/ })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Redo" }));
  await expect.element(screen.getByRole("button", { name: /^Notify me/ })).not.toBeInTheDocument();
});

it("says why the server refused to apply, and marks the step", async () => {
  freshServer();
  server.refuse = [
    { code: "unknownTimeZone", step: "trigger", detail: "timeZone", message: "Unknown zone." },
  ];
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect
    .element(screen.getByText(/^\S.*: This server does not know its time zone\.$/))
    .toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Something is missing" })).toBeVisible();
});

it("after a save that failed, waits for its Try again and saves again", async () => {
  freshServer();
  server.failNext = true;
  using _timers = fakeTimers();
  await using screen = await render(editor());
  await addNotify();
  await vi.advanceTimersByTimeAsync(500);
  await expect.element(screen.getByText("The change was not saved.")).toBeVisible();
  // Well past the autosave delay, nothing was sent again behind the button.
  await vi.advanceTimersByTimeAsync(5000);
  expect(server.graph.steps).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(1));
  await expect.element(screen.getByText("The change was not saved.")).not.toBeInTheDocument();
});

it("left during a slow save, says it is saving", async () => {
  freshServer();
  const slow = Promise.withResolvers<void>();
  server.held = slow.promise;
  await using screen = await render(editor());
  await addNotify();
  await leave();
  await expect.element(screen.getByText("Saving…")).toBeVisible();
  slow.resolve();
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations"));
});

const step = (extra: Partial<AutomationGraph>): AutomationGraph => ({
  trigger: { type: "manual" },
  steps: [],
  links: [],
  ...extra,
});

it("opens a new one without holding anything against it", async () => {
  freshServer();
  server.graph = { trigger: null, steps: [], links: [] };
  await using screen = await render(editor());
  await expect
    .element(screen.getByRole("combobox", { name: "What starts it" }))
    .toHaveTextContent("Choose…");
  await expect.element(screen.getByText("Choose what starts it.")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("img", { name: "Something is missing" }))
    .not.toBeInTheDocument();
});

it("keeps steps added before the start is chosen, and says the start is missing", async () => {
  freshServer();
  server.graph = { trigger: null, steps: [], links: [] };
  const linked = [{ from: "trigger", to: expect.any(String) }];
  {
    await using first = await render(editor());
    await addNotify();
    await vi.waitFor(() => expect(server.graph).toMatchObject({ trigger: null, links: linked }));
    await expect.element(first.getByText("The change was not saved.")).not.toBeInTheDocument();
    await expect.element(first.getByRole("img", { name: "Something is missing" })).toBeVisible();
  }
  await using screen = await render(editor());
  await expect.element(screen.getByRole("button", { name: /^Notify me/ })).toBeVisible();
  await expect.element(screen.getByText("Not chosen yet")).toBeVisible();
  await expect.element(screen.getByText("Choose what starts it.")).toBeVisible();
  const { steps, links } = server.graph;
  await choose("What starts it", "When I start it");
  await expect.element(screen.getByText("Choose what starts it.")).not.toBeInTheDocument();
  await vi.waitFor(() =>
    expect(server.graph).toEqual({ trigger: { type: "manual" }, steps, links }),
  );
  // Another start, or none again, leaves the steps where they are.
  await choose("What starts it", "Over and over");
  await vi.waitFor(() => expect(server.graph.trigger?.type).toBe("interval"));
  await userEvent.keyboard("{Control>}zz{/Control}");
  await vi.waitFor(() => expect(server.graph).toEqual({ trigger: null, steps, links }));
  await expect.element(screen.getByText("Choose what starts it.")).toBeVisible();
});

it("holds nothing against a step just added, then says under the field what it still needs", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await expect.element(screen.getByText("Still to fill in.")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("img", { name: "Something is missing" }))
    .not.toBeInTheDocument();
  const message = screen.getByRole("textbox", { name: "The message" });
  await userEvent.click(message);
  await userEvent.keyboard("x");
  await expect.element(message).toHaveTextContent("x");
  await userEvent.keyboard("{Backspace}");
  await expect.element(screen.getByText("Still to fill in.")).toBeVisible();
});

it("renames from the breadcrumb and from its menu, at once, and deletes after asking", async () => {
  freshServer();
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Rename “Rapport du lundi”" }));
  await userEvent.fill(
    screen.getByRole("textbox", { name: "Name of the automation" }),
    "Point du lundi",
  );
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(server.names).toEqual(["Point du lundi"]));
  await expect
    .element(screen.getByRole("button", { name: "Rename “Point du lundi”" }))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Delete" }));
  await vi.waitFor(() => expect(server.deletedIds).toEqual(["a1"]));
  // The list of runs is not read here: it does not claim nothing runs.
  expect(host.asked).toEqual(["Delete “Point du lundi”? A run going on would stop now."]);
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations"));
  // The page it goes back to must not show it still.
  expect(server.listAsked).toBe(1);
});

it("keeps an info of an earlier step as a chip while text is written around it", async () => {
  freshServer();
  server.graph = step({
    trigger: { type: "issueOpened", project: "p" },
    steps: [
      {
        id: "tell",
        title: "",
        type: "notify",
        message: [{ ref: { step: "trigger", path: ["title"] } }],
      },
    ],
    links: [{ from: "trigger", to: "tell" }],
  });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  const message = screen.getByRole("textbox", { name: "The message" });
  await expect.element(message).toHaveTextContent("Title");
  await userEvent.click(message);
  await userEvent.keyboard("{End} is new");
  await vi.waitFor(() =>
    expect(server.graph.steps[0]).toMatchObject({
      message: [{ ref: { step: "trigger", path: ["title"] } }, { text: " is new" }],
    }),
  );
});

it("lets a number be emptied to type another, and puts it back when left empty", async () => {
  freshServer();
  server.graph = step({
    steps: [{ id: "pause", title: "", type: "wait", duration: { amount: 3, unit: "hours" } }],
    links: [{ from: "trigger", to: "pause" }],
  });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Wait 3 hours/ }));
  const amount = screen.getByRole("spinbutton", { name: "Wait" });
  await userEvent.clear(amount);
  await expect.element(amount).toHaveValue(null);
  await userEvent.click(screen.getByRole("textbox", { name: "Name of the step" }));
  await expect.element(amount).toHaveValue(3);
});

it("offers the item that started it only when the trigger brings one, and says so", async () => {
  freshServer();
  server.graph = step({
    steps: [
      {
        id: "ask",
        title: "",
        type: "issue",
        action: "comment",
        project: "p",
        issue: [{ ref: { step: "trigger", path: ["url"] } }],
        body: [{ text: "Hi" }],
      },
    ],
    links: [{ from: "trigger", to: "ask" }],
  });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Comment on the issue/ }));
  await expect.element(screen.getByText("What starts it brings no issue: name one.")).toBeVisible();
  await userEvent.click(screen.getByRole("combobox", { name: "Which issue" }));
  await expect
    .element(page.getByRole("option", { name: "The one that started it" }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  // Made a pull request step, it keeps its comment.
  await userEvent.click(screen.getByRole("combobox", { name: "What it does" }));
  await userEvent.click(page.getByRole("option", { name: "Comment on the pull request" }));
  await expect
    .element(screen.getByRole("textbox", { name: "The comment" }))
    .toHaveTextContent("Hi");
});

it("undoes a name typed in one field as one step", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await userEvent.fill(screen.getByRole("textbox", { name: "Name of the step" }), "Hello");
  await userEvent.type(screen.getByRole("textbox", { name: "Name of the step" }), " you");
  await expect.element(screen.getByRole("button", { name: /^Hello you/ })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  await expect.element(screen.getByRole("button", { name: /^Notify me/ })).toBeVisible();
});

it("read only, takes nothing out with Delete and announces nothing", async () => {
  freshServer();
  server.mayWrite = false;
  server.graph = step({
    steps: [{ id: "tell", title: "Tell me", type: "notify", message: [{ text: "Hi" }] }],
    links: [{ from: "trigger", to: "tell" }],
  });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Tell me/ }));
  await userEvent.keyboard("{Delete}");
  await expect.element(screen.getByRole("button", { name: /^Tell me/ })).toBeVisible();
  await expect.element(page.getByText("“Tell me” taken out")).not.toBeInTheDocument();
});

it("read only, takes nothing typed in the settings of a step", async () => {
  freshServer();
  server.mayWrite = false;
  server.graph = step({
    steps: [
      { id: "tell", title: "Tell me", type: "notify", message: [{ text: "Hi" }] },
      { id: "study", title: "Study", type: "bot", bot: "hugo", brief: [{ text: "Read it." }] },
    ],
    links: [
      { from: "trigger", to: "tell" },
      { from: "tell", to: "study" },
    ],
  });
  await using screen = await render(editor());
  for (const [id, name] of [
    ["tell", "Tell me"],
    ["study", "Study"],
  ] as const) {
    await expect
      .element(screen.getByRole("button", { name: new RegExp(`^${name}`) }))
      .toBeVisible();
    await openCard(id);
    await typesNothing(await openedPanel());
  }
});

it("shows a scheduled task whole, and changes nothing of it", async () => {
  freshServer();
  server.graph = {
    trigger: {
      type: "scheduledTask",
      schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
    },
    steps: [
      {
        id: "prompt",
        title: "",
        type: "prompt",
        prompt: "Write the weekly report.",
        threadTitle: "Weekly report",
        project: "p",
        threadMode: "fresh_session",
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      },
    ],
    links: [{ from: "trigger", to: "prompt" }],
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Every Monday at 9/ }));
  await expect.element(screen.getByText(/change it in Settings/)).toBeVisible();
  const panel = screen.getByRole("complementary", { name: "Settings of the step" });
  await expect.element(panel.getByRole("combobox")).not.toBeInTheDocument();
  await openCard("prompt");
  await expect.element(panel.getByText("Write the weekly report.")).toBeVisible();
  await expect.element(panel.getByText("One thread, fresh session each run")).toBeVisible();
  await expect.element(panel.getByText("gpt-5.4")).toBeVisible();
  await expect.element(panel.getByText("Take this step out")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /^Weekly report/ }));
  await userEvent.keyboard("{Delete}");
  await expect.element(screen.getByRole("button", { name: /^Weekly report/ })).toBeVisible();
});

it("keeps what a task sends when its condition goes, and says first what goes with it", async () => {
  freshServer();
  server.graph = {
    trigger: { type: "scheduledTask", schedule: { type: "interval", everyMs: 3_600_000 } },
    steps: [
      { id: "if", title: "Only if", type: "condition", rules: [] },
      { id: "tell", title: "Tell me", type: "notify", message: [] },
      { id: "prompt", title: "", type: "prompt", prompt: "Write.", threadTitle: "Weekly report" },
    ],
    links: [
      { from: "trigger", to: "if" },
      { from: "if", to: "tell", branch: "yes" },
      { from: "if", to: "prompt", branch: "no" },
    ],
  };
  await using screen = await render(editor());
  await openCard("tell");
  await expect.element(screen.getByText(/^This also takes out/)).not.toBeInTheDocument();
  await openCard("if");
  await expect.element(screen.getByText("This also takes out: “Tell me”.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Take this step out" }));
  await expect.element(screen.getByRole("button", { name: /^Weekly report/ })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Tell me/ })).not.toBeInTheDocument();
});

it.each([
  [{ type: "interval", everyMs: 90_000 }, /^Every 90 seconds/],
  [{ type: "once", runAt: "2026-12-28T09:00:00.000Z" }, /^Once, December 28, 2026/],
  [{ type: "webhook", signature: null }, /^When a service calls it/],
  [{ type: "lunar" }, /^A trigger of a newer version/],
])("says when a scheduled task runs: %o", async (schedule, said) => {
  freshServer();
  server.graph = { trigger: { type: "scheduledTask", schedule }, steps: [], links: [] };
  await using screen = await render(editor());
  await expect.element(screen.getByRole("button", { name: said })).toBeVisible();
});

it("says that no day chosen means every day", async () => {
  freshServer();
  server.graph = step({
    trigger: { type: "time", time: "09:00", weekdays: [], timeZone: "Europe/Paris" },
  });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Every day at/ }));
  await expect.element(screen.getByText("No day chosen: every day.")).toBeVisible();
});

it("keeps a new name made during another window's change, whichever version is kept", async () => {
  freshServer();
  await using screen = await render(editor());
  server.revision = 2;
  await addNotify();
  await expect
    .element(screen.getByText("This automation was changed in another window."))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Rename “Rapport du lundi”" }));
  await userEvent.fill(
    screen.getByRole("textbox", { name: "Name of the automation" }),
    "Point du lundi",
  );
  await userEvent.keyboard("{Enter}");
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await vi.waitFor(() => expect(server.names).toEqual(["Point du lundi"]));
});

it("puts the old name back when a new one gets no answer, and still lets you leave", async () => {
  freshServer();
  server.nameHeld = new Promise(() => {});
  server.tooLate = Promise.resolve();
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Rename “Rapport du lundi”" }));
  await userEvent.fill(
    screen.getByRole("textbox", { name: "Name of the automation" }),
    "Point du lundi",
  );
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText("The new name was not saved.")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Rename “Rapport du lundi”" }))
    .toBeVisible();
  await leave();
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations"));
});

it("keeps the commas of labels typed by hand, and splits them on leaving the field", async () => {
  freshServer();
  server.graph = step({
    steps: [
      {
        id: "tag",
        title: "",
        type: "issue",
        action: "replaceLabels",
        project: "p",
        issue: [{ text: "#1" }],
      },
    ],
    links: [{ from: "trigger", to: "tag" }],
  });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Set the issue's labels/ }));
  const labels = screen.getByRole("textbox", { name: "Its labels, in place of those it has" });
  await userEvent.type(labels, "bug, ui");
  await expect.element(labels).toHaveValue("bug, ui");
  await userEvent.keyboard("{Tab}");
  await vi.waitFor(() => expect(server.graph.steps[0]).toMatchObject({ labels: ["bug", "ui"] }));
});

it("refused, keeps a step just added marked until it is set", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(1));
  const step = server.graph.steps[0]!.id;
  server.refuse = [{ code: "required", step, detail: "message", message: "Empty." }];
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect.element(screen.getByRole("img", { name: "Something is missing" })).toBeVisible();
  // Another change clears the server's answer; the step's own lack still shows.
  await addNotify();
  await expect
    .element(
      screen
        .getByRole("button", { name: /^Notify me Message in your inbox Something is missing/ })
        .first(),
    )
    .toBeVisible();
});

const renameTo = async (screen: Screen, from: string, to: string) => {
  await userEvent.click(screen.getByRole("button", { name: `Rename “${from}”` }));
  await userEvent.fill(screen.getByRole("textbox", { name: "Name of the automation" }), to);
  await userEvent.keyboard("{Enter}");
};

it("sends one rename at a time, in the order they were made", async () => {
  freshServer();
  const held = Promise.withResolvers<void>();
  server.nameHeld = held.promise;
  await using screen = await render(editor());
  await renameTo(screen, "Rapport du lundi", "Point");
  await renameTo(screen, "Point", "Point du lundi");
  // The second waits for the first one's answer.
  expect(server.nameAsked).toEqual(["Point"]);
  held.resolve();
  await vi.waitFor(() => expect(server.names).toEqual(["Point", "Point du lundi"]));
  await expect
    .element(screen.getByRole("button", { name: "Rename “Point du lundi”" }))
    .toBeVisible();
});

it("past the delay, shows the name the server has rather than guessing", async () => {
  freshServer();
  server.nameHeld = new Promise(() => {});
  const late = Promise.withResolvers<void>();
  server.tooLate = late.promise;
  await using screen = await render(editor());
  // The server took it, but its answer is lost.
  server.name = "Point du lundi";
  await renameTo(screen, "Rapport du lundi", "Point du lundi");
  await vi.waitFor(() => expect(server.nameAsked).toEqual(["Point du lundi"]));
  expect(server.readCount).toBe(1);
  late.resolve();
  // Past the delay, it reads the automation again.
  await vi.waitFor(() => expect(server.readCount).toBe(2));
  await expect
    .element(screen.getByRole("button", { name: "Rename “Point du lundi”" }))
    .toBeVisible();
  await expect.element(screen.getByText("The new name was not saved.")).not.toBeInTheDocument();
});

it("says at the top when it is on but its last run stopped, with the run a click away", async () => {
  freshServer();
  server.enabled = true;
  server.version = 1;
  server.published = server.graph;
  server.list = {
    automations: [
      {
        id: AutomationId.make("a1"),
        name: "Rapport du lundi",
        enabled: true,
        publishedVersion: 1,
        createdAt: "2026-12-20T09:00:00.000Z",
        updatedAt: "2026-12-20T09:00:00.000Z",
        lastRun: {
          status: "stopped",
          startedAt: "2026-12-23T09:00:00.000Z",
          endedAt: "2026-12-23T09:00:05.000Z",
          detail: null,
          runId: "run-1",
          failedStep: "Ranger l'issue",
        },
      },
    ],
  };
  await using screen = await render(editor());
  await expect
    .element(
      screen.getByText("It is on, but its last run stopped: the step “Ranger l'issue” failed."),
    )
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "See the run" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a1/runs/run-1"));
});

const onIssue = (steps: AutomationGraph["steps"]): AutomationGraph => ({
  trigger: { type: "issueOpened", project: "p" },
  steps,
  links: steps.map((each, at) => ({ from: at === 0 ? "trigger" : steps[at - 1]!.id, to: each.id })),
});

it("inserts an info of an earlier step as a chip, chosen in a list, with nothing to type", async () => {
  freshServer();
  server.graph = onIssue([
    { id: "tell", title: "", type: "notify", message: [{ text: "About " }] },
  ]);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await userEvent.click(screen.getByRole("textbox", { name: "The message" }));
  await userEvent.keyboard("{End}");
  await userEvent.click(screen.getByRole("button", { name: "Insert an info" }));
  await expect.element(page.getByRole("group", { name: "A new issue" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Description/ })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: /^Title/ }));
  await vi.waitFor(() =>
    expect(server.graph.steps[0]).toMatchObject({
      message: [{ text: "About " }, { ref: { step: "trigger", path: ["title"] } }],
    }),
  );
  await expect
    .element(screen.getByRole("textbox", { name: "The message" }))
    .toHaveTextContent("About Title");
});

it("flags at once an info whose step was taken out, with the button that fixes it", async () => {
  freshServer();
  server.graph = onIssue([
    {
      id: "tell",
      title: "",
      type: "notify",
      message: [{ text: "Hi " }, { ref: { step: "gone", path: ["url"] } }],
    },
  ]);
  await using screen = await render(editor());
  await expect.element(screen.getByRole("img", { name: "Something is missing" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await expect.element(screen.getByText("An info it uses is no longer there.")).toBeVisible();
  await expect.element(screen.getByText("(its step is gone)")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Take these infos out" }));
  await vi.waitFor(() =>
    expect(server.graph.steps[0]).toMatchObject({ message: [{ text: "Hi " }] }),
  );
});

it("says which infos its start never gives, takes only those out, and undoes it", async () => {
  freshServer();
  const message = [
    { text: "Look: " },
    { ref: { step: "trigger", path: ["title"] } },
    { text: " at " },
    { ref: { step: "trigger", path: ["startedAt"] } },
  ];
  server.graph = {
    ...onIssue([{ id: "tell", title: "", type: "notify", message }]),
    trigger: { type: "manual" },
  };
  await using screen = await render(editor());
  // Marked before any step is opened, as what holds it back.
  await expect.element(screen.getByRole("img", { name: "Something is missing" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await expect
    .element(
      screen.getByText(
        "What starts it never gives “Title”. Remove what is missing, or choose another start.",
      ),
    )
    .toBeVisible();
  await expect.element(screen.getByText("(it will be empty)")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Take out “Title”" }));
  await vi.waitFor(() =>
    expect(server.graph.steps[0]).toMatchObject({
      message: [{ text: "Look: " }, { text: " at " }, message[3]],
    }),
  );
  await expect.element(screen.getByText(/^What starts it never gives/)).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("img", { name: "Something is missing" }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Control>}z{/Control}");
  await vi.waitFor(() => expect(server.graph.steps[0]).toMatchObject({ message }));
  await expect.element(screen.getByText(/^What starts it never gives/)).toBeVisible();
});

it("names in words what a time and a start by hand give", async () => {
  freshServer();
  const message = ["scheduledAt", "late", "startedBy", "startedAt"].map((name) => ({
    ref: { step: "trigger", path: [name] },
  }));
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message }]);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await expect
    .element(
      screen.getByText(
        "What starts it never gives “Planned time”, “Started late”, “Started by”, and “Start time”. Remove what is missing, or choose another start.",
      ),
    )
    .toBeVisible();
  expect(server.graph.steps[0]).toMatchObject({ message });
});

it("refuses to turn on with infos its start never gives, and names each step", async () => {
  freshServer();
  const [title, labels] = [["title"], ["labels", "name"]].map((path) => ({
    ref: { step: "trigger", path },
  }));
  server.graph = {
    ...onIssue([
      { id: "a", title: "Tell me", type: "notify", message: [title!] },
      {
        id: "b",
        title: "Is it a bug?",
        type: "condition",
        rules: [{ left: [labels!, title!], operator: "contains", right: [{ text: "bug" }] }],
      },
    ]),
    trigger: { type: "manual" },
  };
  await using screen = await render(editor());
  await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeEnabled();
  server.refuse = automationProblems(server.graph, { publishing: true });
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "Tell me: What starts it never gives “Title”. Remove what is missing, or choose another start. Is it a bug?: What starts it never gives “Labels” and “Title”. Remove what is missing, or choose another start.",
    );
  expect(server.published).toBeNull();
});

it("names every step that holds it back, though the server tells some of them only", async () => {
  freshServer();
  server.bots = [bot("juno", "Juno")];
  const title = { ref: { step: "trigger", path: ["title"] } };
  server.graph = {
    trigger: { type: "manual" },
    // Drawn in another order than they were added.
    steps: [
      { id: "last", title: "Rename", type: "workflow", workflow: "tidy" },
      // A comment on what no run has, on an issue that is not named.
      {
        id: "both",
        title: "Both",
        type: "issue",
        action: "comment",
        project: "p",
        issue: [],
        body: [title],
      },
      { id: "gap", title: "Gap", type: "notify", message: [] },
      { ...study, title: "Lost bot", project: "p" },
    ],
    links: [
      { from: "trigger", to: "study" },
      { from: "study", to: "gap" },
      { from: "gap", to: "last" },
      { from: "last", to: "both" },
    ],
  };
  // Its own checks go first: the message left empty is not among them.
  server.refuse = [
    { code: "unknownWorkflow", step: "last", detail: "workflow", message: "" },
    { code: "unknownBot", step: "study", detail: "bot", message: "" },
  ];
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  const alert = screen.getByRole("alert");
  await expect.element(alert).toBeVisible();
  const lines = () => (alert.element() as HTMLElement).innerText.split("\n");
  const names = () => lines().map((line) => line.split(":")[0]);
  expect(names()).toEqual(["Lost bot", "Gap", "Rename", "Both"]);
  expect(lines()[0]).toBe(
    "Lost bot: This bot was deleted. Choose another one: what it had to do is kept.",
  );
  // One corrected, its line goes; what the server said of the others stays.
  await userEvent.click(screen.getByRole("button", { name: /^Gap/ }));
  await userEvent.click(screen.getByRole("textbox", { name: "The message" }));
  await userEvent.keyboard("Hi");
  await vi.waitFor(() => expect(names()).not.toContain("Gap"));
  await vi.waitFor(() =>
    expect(server.graph.steps[2]).toMatchObject({ message: [{ text: "Hi" }] }),
  );
  expect(names()).toEqual(["Lost bot", "Rename", "Both"]);
});

it("names what a call gave in words once another start is chosen", async () => {
  freshServer();
  const email = { ref: { step: "trigger", path: ["body", "customer", "email"] } };
  server.graph = {
    ...onIssue([{ id: "tell", title: "", type: "notify", message: [email, { text: "!" }] }]),
    trigger: { type: "manual" },
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await expect
    .element(screen.getByText(/^What starts it never gives “Customer › Email”/))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Take out “Customer › Email”" }))
    .toBeVisible();
  await expect.element(screen.getByText(/body\.customer/)).not.toBeInTheDocument();
});

it("keeps the issue a step acts on when it takes out what its start never gives", async () => {
  freshServer();
  const issue = [{ ref: { step: "trigger", path: ["url"] } }];
  server.graph = {
    ...onIssue([
      {
        id: "ask",
        title: "",
        type: "issue",
        action: "comment",
        project: "p",
        issue,
        body: [{ text: "Hi " }, { ref: { step: "trigger", path: ["author", "login"] } }],
      },
    ]),
    trigger: { type: "manual" },
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Comment/ }));
  await userEvent.click(screen.getByRole("button", { name: /^Take out/ }));
  await vi.waitFor(() =>
    expect(server.graph.steps[0]).toMatchObject({ issue, body: [{ text: "Hi " }] }),
  );
});

it("takes them out of what a bot and a workflow are given too", async () => {
  const title = { ref: { step: "trigger", path: ["title"] } };
  const [bot, workflow] = [
    { id: "s", title: "Read it", type: "bot", brief: [{ text: "Read " }, title] },
    {
      id: "s",
      title: "Read it",
      type: "workflow",
      workflow: "w",
      payload: [{ text: "Read " }, title],
    },
  ] as const;
  for (const [step, left] of [
    [bot, { brief: [{ text: "Read " }] }],
    [workflow, { payload: [{ text: "Read " }] }],
  ] as const) {
    freshServer();
    server.graph = { ...onIssue([step]), trigger: { type: "manual" } };
    await using screen = await render(editor());
    await userEvent.click(screen.getByRole("button", { name: /^Read it/ }));
    await userEvent.click(screen.getByRole("button", { name: "Take out “Title”" }));
    await vi.waitFor(() => expect(server.graph.steps[0]).toMatchObject(left));
  }
});

it("says nothing of a text its action no longer uses", async () => {
  freshServer();
  const body = [{ ref: { step: "trigger", path: ["title"] } }];
  const issue = [{ text: "VEL-52" }];
  server.graph = {
    ...onIssue([
      { id: "ask", title: "", type: "issue", action: "comment", project: "p", issue, body },
    ]),
    trigger: { type: "manual" },
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Comment/ }));
  await expect.element(screen.getByText(/^What starts it never gives/)).toBeVisible();
  await userEvent.click(screen.getByRole("combobox", { name: "What it does" }));
  await userEvent.click(page.getByRole("option", { name: "Move the issue" }));
  // The text stays in the step, for its action to be changed back.
  await vi.waitFor(() => expect(server.graph.steps[0]).toMatchObject({ action: "setState", body }));
  await expect.element(screen.getByText(/^What starts it never gives/)).not.toBeInTheDocument();
  await expect.element(screen.getByRole("img", { name: "Something is missing" })).toBeVisible();
});

it("takes them out of both sides of a condition", async () => {
  freshServer();
  const [title, startedAt] = ["title", "startedAt"].map((name) => ({
    ref: { step: "trigger", path: [name] },
  }));
  server.graph = {
    ...onIssue([
      {
        id: "check",
        title: "Is it new?",
        type: "condition",
        rules: [
          { left: [startedAt!], operator: "contains", right: [{ text: "a " }, title!] },
          { left: [title!], operator: "equals", right: [{ text: "b" }] },
        ],
      },
    ]),
    trigger: { type: "manual" },
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Is it new/ }));
  await userEvent.click(screen.getByRole("button", { name: "Take out “Title”" }));
  await vi.waitFor(() =>
    expect(server.graph.steps[0]).toMatchObject({
      rules: [
        { left: [startedAt], operator: "contains", right: [{ text: "a " }] },
        { left: [], operator: "equals", right: [{ text: "b" }] },
      ],
    }),
  );
  await expect.element(screen.getByText(/^What starts it never gives/)).not.toBeInTheDocument();
});

it("never calls empty an info it offers", () => {
  for (const trigger of [
    { type: "issueOpened", project: "p" },
    { type: "issueChanged", project: "p" },
    { type: "pullRequestOpened", project: "p" },
    { type: "manual" },
    { type: "webhook" },
  ] as const) {
    const offered = infoPaths(trigger, { body: { order: { id: 1 } }, method: "POST" });
    expect(offered.filter((path) => !isAutomationStartInfo(trigger, path))).toEqual([]);
  }
});

it("chooses the info a rule looks at in the list, and offers all or one only with two rules", async () => {
  freshServer();
  server.graph = onIssue([
    {
      id: "check",
      title: "",
      type: "condition",
      rules: [{ left: [], operator: "contains", right: [] }],
    },
  ]);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Two paths/ }));
  await expect
    .element(screen.getByRole("combobox", { name: "It takes the yes path when" }))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "The info it looks at" }));
  await userEvent.click(page.getByRole("button", { name: /^Labels/ }));
  await vi.waitFor(() =>
    expect(server.graph.steps[0]).toMatchObject({
      rules: [{ left: [{ ref: { step: "trigger", path: ["labels", "name"] } }] }],
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Add a rule" }));
  await expect
    .element(screen.getByRole("combobox", { name: "It takes the yes path when" }))
    .toBeVisible();
});

it("tries the canvas on screen, shows what would be written, and says nothing was", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.trial = {
    on: "VEL-52",
    steps: [
      { step: "trigger", outcome: "read", text: "Paid twice" },
      { step: "tell", outcome: "held", text: "Hi, about Paid twice" },
    ],
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect.element(screen.getByText("Try: nothing was written in your apps")).toBeVisible();
  await expect.element(triedOn(screen, "VEL-52")).toBeVisible();
  await expect.element(screen.getByText("Message ready, not sent")).toBeVisible();
  await expect.element(screen.getByText("Hi, about Paid twice")).toBeVisible();
  await expect.element(screen.getByText("VEL-52: Paid twice")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Close the try" }));
  await expect
    .element(screen.getByText("Try: nothing was written in your apps"))
    .not.toBeInTheDocument();
});

const twoIssues = {
  tryId: "try-1",
  on: "VEL-52",
  url: "https://linear.app/t/issue/VEL-52",
  items: [
    { name: "VEL-52", title: "Paid twice", url: "https://linear.app/t/issue/VEL-52" },
    { name: "VEL-60", title: "Refund", url: "https://linear.app/t/issue/VEL-60" },
  ],
  steps: [
    { step: "trigger", outcome: "read" as const, text: "Paid twice" },
    { step: "tell", outcome: "held" as const, text: "Hi, about Paid twice" },
  ],
};

it("tries on another issue chosen in the list, or at an address", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.trial = twoIssues;
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect.element(triedOn(screen, "VEL-52")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Try on another one" }));
  await userEvent.click(screen.getByRole("button", { name: /VEL-60/ }));
  await vi.waitFor(() => expect(server.tried).toEqual([undefined, twoIssues.items[1]!.url]));
  await userEvent.click(screen.getByRole("button", { name: "Try on another one" }));
  await userEvent.type(
    screen.getByRole("textbox", { name: "Address of an issue or a pull request" }),
    "https://linear.app/t/issue/VEL-70",
  );
  await userEvent.click(screen.getByRole("button", { name: "Try on it" }));
  await vi.waitFor(() => expect(server.tried.at(-1)).toBe("https://linear.app/t/issue/VEL-70"));
});

it("says when no issue suits what starts it, and offers nothing to do for real", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.published = server.graph;
  server.version = 1;
  server.trial = { on: null, items: [], steps: [] };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect
    .element(screen.getByText("No issue or pull request suits what starts it yet"))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Do it for real" }))
    .not.toBeInTheDocument();
});

it("does it for real on the issue tried, after saying each write", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.trial = twoIssues;
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await vi.waitFor(() => expect(server.ran).toEqual(["try-1"]));
  expect(host.asked[0]?.split("\n").slice(0, 2)).toEqual([
    "Do it for real?",
    "It will really write:",
  ]);
  expect(host.asked[0]).toContain("Hi, about Paid twice");
});

it("opened from its address before its server is connected, reads it once connected", async () => {
  freshServer();
  connection.ids = [];
  await using screen = await render(editor());
  await expect
    .element(screen.getByText("This automation could not be read."))
    .not.toBeInTheDocument();
  expect(server.readCount).toBe(0);
  connection.set(["mac" as EnvironmentId]);
  await expect.element(screen.getByRole("button", { name: "Try", exact: true })).toBeVisible();
  expect(server.readCount).toBe(1);
});

describe("a bot of a linked machine", () => {
  const there = { ...study, title: "", environment: "studio" };
  const shown = async () => {
    server.graph = onIssue([there]);
    server.published = server.graph;
    server.version = 1;
    server.enabled = true;
    server.trial = twoIssues;
    return render(editor());
  };
  const runForReal = async (screen: Screen) => {
    await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  };

  it("that is off is not said to be deleted, and can be run", async () => {
    freshServer();
    // A bot of this machine with the same id is another one.
    server.bots = [bot("hugo", "Hugo")];
    server.linked = { name: "Studio", isOff: true, isUnlinked: false, bots: null };
    using _host = confirmHost(true);
    await using screen = await shown();
    await userEvent.click(screen.getByRole("button", { name: /^A bot.*Studio is off/ }));
    const settings = screen.getByRole("complementary", { name: "Settings of the step" });
    await expect
      .element(settings.getByRole("status").getByText(/^Studio is off\. A run waits/))
      .toBeVisible();
    await expect.element(screen.getByText(/deleted/i)).not.toBeInTheDocument();
    await runForReal(screen);
    await vi.waitFor(() => expect(server.ran).toEqual(["try-1"]));
  });

  it("says that a step fails there once its link is gone", async () => {
    freshServer();
    server.linked = { name: "Studio", isOff: false, isUnlinked: true, bots: null };
    await using screen = await shown();
    await userEvent.click(screen.getByRole("button", { name: /^A bot.*Studio is not linked/ }));
    const settings = screen.getByRole("complementary", { name: "Settings of the step" });
    await expect
      .element(settings.getByRole("status").getByText(/This step fails until you link it again/))
      .toBeVisible();
  });

  it("is named once that machine answers", async () => {
    freshServer();
    server.linked = {
      name: "Studio",
      isOff: false,
      isUnlinked: false,
      bots: [bot("hugo", "Hugo")],
    };
    await using screen = await shown();
    await expect.element(screen.getByRole("button", { name: /^Hugo.*On Studio/ })).toBeVisible();
  });

  it("is deleted once its machine no longer has it, and then nothing is run", async () => {
    freshServer();
    server.linked = { name: "Studio", isOff: false, isUnlinked: false, bots: [] };
    await using screen = await shown();
    await userEvent.click(screen.getByRole("button", { name: /^A bot.*This bot was deleted/ }));
    await runForReal(screen);
    await expect
      .element(screen.getByText("A step is still to set up: nothing was run."))
      .toBeVisible();
    expect(server.ran).toEqual([]);
  });

  it("gives its place to one of this machine", async () => {
    freshServer();
    server.bots = [bot("ines", "Ines")];
    await using screen = await shown();
    await userEvent.click(screen.getByRole("button", { name: /^A bot.*On Studio/ }));
    await userEvent.click(screen.getByRole("button", { name: "Bot", exact: true }));
    await userEvent.click(screen.getByText("Ines").first());
    await vi.waitFor(() => expect(lastStep()).toMatchObject({ bot: "ines" }));
    expect(lastStep()).not.toHaveProperty("environment");
  });
});

it("does it for real once on a double click, and stays off while it sends", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.trial = twoIssues;
  const slow = Promise.withResolvers<void>();
  server.runHeld = slow.promise;
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.dblClick(screen.getByRole("button", { name: "Do it for real" }));
  await expect.element(screen.getByRole("button", { name: "Do it for real" })).toBeDisabled();
  slow.resolve();
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked).toHaveLength(1);
});

it("does nothing for real while paused, and says so", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.published = server.graph;
  server.version = 1;
  server.trial = twoIssues;
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await expect
    .element(screen.getByText("It is paused: turn it on, then do it for real."))
    .toBeVisible();
  expect(host.asked).toEqual([]);
  expect(server.ran).toEqual([]);
});

it("does nothing for real while a step is still to set up, and says so", async () => {
  freshServer();
  server.graph = onIssue([
    { id: "file", title: "", type: "issue", project: "p" } as AutomationGraph["steps"][number],
  ]);
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.trial = twoIssues;
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await expect
    .element(screen.getByText("A step is still to set up: nothing was run."))
    .toBeVisible();
  expect(server.ran).toEqual([]);
});

it("does nothing for real once another window published again, and says so", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.trial = twoIssues;
  using _host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  server.version = 2;
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await expect
    .element(
      screen.getByText(
        "It was published again in another window: nothing was written. Reload it, then try again.",
      ),
    )
    .toBeVisible();
  expect(server.ran).toEqual([]);
});

const ranOn = (endedAt: string | null): WorkflowRunDetail => {
  const subject = {
    kind: "issue",
    key: '["linear","linear.app","vel","VEL-52"]',
    address: {},
    title: "Paid twice",
    url: "https://linear.app/t/issue/VEL-52",
  };
  const step = (name: string, status: "running" | "completed") => ({
    name,
    kind: "step" as const,
    status,
    attempts: 1,
    detail: null,
    threadId: null,
    environmentId: null,
    result: null,
    said: null,
    startedAt: "2026-12-24T11:57:00.000Z",
    endedAt: status === "running" ? null : "2026-12-24T11:57:01.000Z",
  });
  return {
    run: {
      runId: "run-1",
      workflow: "automation:a1",
      version: 1,
      title: "",
      status: endedAt === null ? "running" : "completed",
      detail: null,
      result: null,
      pauses: 0,
      retired: false,
      resumesAt: null,
      parentRunId: null,
      parentStep: null,
      subject,
      startedAt: "2026-12-24T11:57:00.000Z",
      updatedAt: "2026-12-24T11:57:01.000Z",
      endedAt,
    },
    steps: [
      step("tell", "completed"),
      step("say/comment", endedAt === null ? "running" : "completed"),
    ],
    references: [{ ...subject, state: null, steps: ["say/comment"], origin: "trigger" }],
  };
};

const toldAndSaid = () =>
  onIssue([
    {
      id: "tell",
      title: "Linear qui commente le ticket",
      type: "notify",
      message: [{ text: "Hi" }],
    },
    {
      id: "say",
      title: "",
      type: "issue",
      action: "comment",
      project: "p",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      body: [{ text: "Seen" }],
    },
  ]);

it("says at the top where its last run ran and what each step did, with links", async () => {
  freshServer();
  server.graph = toldAndSaid();
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.runDetail = ranOn("2026-12-24T11:57:01.000Z");
  // A moment after it ended, on a fixed clock.
  vi.setSystemTime(new Date("2026-12-24T11:57:20.000Z"));
  using _clock = { [Symbol.dispose]: () => void vi.useRealTimers() };
  await using screen = await render(editor());
  await expect.element(screen.getByText("Ran just now on VEL-52")).toBeVisible();
  await expect.element(screen.getByText("Commented on VEL-52")).toBeVisible();
  await expect.element(screen.getByText("Wrote a message in your inbox")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open", exact: true }))
    .toHaveAttribute("href", "https://linear.app/t/issue/VEL-52");
  await expect.element(screen.getByRole("link", { name: "Open the inbox" })).toBeVisible();
});

it("says once that a prompt was sent and its agent did not finish, with the thread", async () => {
  freshServer();
  server.graph = {
    trigger: { type: "scheduledTask", schedule: { type: "interval", everyMs: 60_000 } },
    steps: [
      {
        id: "prompt",
        title: "",
        type: "prompt",
        prompt: "Write the weekly report.",
        threadTitle: "Weekly report",
        project: "p",
        threadMode: "reuse",
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      },
    ],
    links: [{ from: "trigger", to: "prompt" }],
  };
  Object.assign(server, { published: server.graph, version: 1, enabled: true });
  const { run, steps } = ranOn("2026-12-24T11:57:01.000Z");
  const { subject: _subject, ...alone } = run;
  server.runDetail = {
    run: alone,
    steps: [{ ...steps[0]!, name: "prompt", result: { threadId: "thread-1" } }],
    references: [],
  };
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  const lastRun = { ...alone, status: "completed" };
  server.list = { automations: [{ ...summary, lastRun }] } as AutomationListResult;
  vi.setSystemTime(new Date("2026-12-24T11:57:20.000Z"));
  using _clock = { [Symbol.dispose]: () => void vi.useRealTimers() };
  {
    await using screen = await render(editor());
    await expect.element(screen.getByText("Ran just now")).toBeVisible();
    await expect.element(screen.getByText("Sent its prompt")).toBeVisible();
  }
  server.list = {
    automations: [{ ...summary, lastRun: { ...lastRun, status: "unfinished" } }],
  } as AutomationListResult;
  await using screen = await render(editor());
  await expect
    .element(screen.getByText("Prompt sent just now, but the agent did not finish"))
    .toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open the thread" }))
    .toHaveAttribute("href", "/mac/thread-1");
  await expect
    .element(screen.getByText(/a step failed|Sent its prompt|^Ran /))
    .not.toBeInTheDocument();
});

it("says what a step corrected in its last run did, and on which issue", async () => {
  freshServer();
  const move: AutomationGraph["steps"][number] = {
    id: "say",
    title: "",
    type: "issue",
    action: "setState",
    project: "p",
    issue: [{ ref: { step: "trigger", path: ["url"] } }],
    state: "Gone",
  };
  server.graph = onIssue([move]);
  Object.assign(server, { published: server.graph, version: 1, enabled: true });
  const ran = ranOn("2026-12-24T11:57:01.000Z");
  const [first] = ran.references;
  const other = {
    ...first!,
    key: '["linear","linear.app","vel","VEL-58"]',
    url: "https://linear.app/t/issue/VEL-58",
  };
  server.runDetail = {
    ...ran,
    steps: [{ ...ran.steps[1]!, name: "say" }],
    references: [
      { ...first!, steps: ["say"] },
      { ...other, steps: ["say"] },
    ],
  };
  server.runSource = {
    version: 1,
    publishedVersion: 1,
    graph: onIssue([{ ...move, issue: [{ text: other.url }], state: "Todo" }]),
    trigger: null,
    fixed: ["say"],
  };
  await using screen = await render(editor());
  await expect.element(screen.getByText(/VEL-58.*Todo|Todo.*VEL-58/)).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open", exact: true }))
    .toHaveAttribute("href", other.url);
});

it("opens the comment a step posted, when its tracker says where it is", async () => {
  freshServer();
  published(toldAndSaid());
  const ran = ranOn("2026-12-24T11:57:01.000Z");
  const url = "https://linear.app/t/issue/VEL-52#comment-7";
  const posted = { ...ran.steps[0]!, name: "say", result: { commented: true, url } };
  server.runDetail = { ...ran, steps: [...ran.steps, posted] };
  await using screen = await render(editor());
  await expect
    .element(screen.getByRole("link", { name: "Open", exact: true }))
    .toHaveAttribute("href", url);
});

it("says of a step a person took as done that its comment was there already", async () => {
  freshServer();
  published(toldAndSaid());
  const ran = ranOn("2026-12-24T11:57:01.000Z");
  const taken = { ...ran.steps[0]!, name: "say", result: { commented: true, isSaidDone: true } };
  server.runDetail = { ...ran, steps: [ran.steps[0]!, taken] };
  await using screen = await render(editor());
  await expect
    .element(screen.getByText("Comment on VEL-52 marked as already posted"))
    .toBeVisible();
  await expect.element(screen.getByText("Commented on VEL-52")).not.toBeInTheDocument();
});

it("says of a step that had nothing to write that it wrote nothing", async () => {
  freshServer();
  published(toldAndSaid());
  const ran = ranOn("2026-12-24T11:57:01.000Z");
  const posted = { ...ran.steps[0]!, name: "say", result: { empty: true } };
  server.runDetail = { ...ran, steps: [ran.steps[0]!, posted] };
  await using screen = await render(editor());
  await expect.element(screen.getByText("Nothing to write: its text was empty")).toBeVisible();
  await expect.element(screen.getByText("Commented on VEL-52")).not.toBeInTheDocument();
});

it("says a run is going on while it does", async () => {
  freshServer();
  server.graph = toldAndSaid();
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.runDetail = ranOn(null);
  await using screen = await render(editor());
  await expect.element(screen.getByText("Running on VEL-52…")).toBeVisible();
});

it("keeps under a step's chosen name what it really does and where", async () => {
  freshServer();
  server.graph = toldAndSaid();
  await using screen = await render(editor());
  await expect
    .element(
      screen.getByRole("button", { name: /^Linear qui commente le ticket Message in your inbox/ }),
    )
    .toBeVisible();
});

it("says in the confirmation what each step does, on which item", async () => {
  freshServer();
  server.graph = toldAndSaid();
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.trial = {
    ...twoIssues,
    steps: [
      { step: "trigger", outcome: "read", text: "Paid twice" },
      { step: "tell", outcome: "held", text: "Hi" },
      { step: "say", outcome: "held", text: "Seen" },
    ],
  };
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]).toContain("• Message in your inbox: Hi");
  expect(host.asked[0]).toContain("• Comments on VEL-52: Seen");
});

const VEL_52 = { name: "VEL-52", title: "Paid twice", url: "https://linear.app/t/issue/VEL-52" };
const comments = (id: string, body: string): AutomationGraph["steps"][number] => ({
  id,
  title: "",
  type: "issue",
  action: "comment",
  project: "p",
  issue: [{ text: VEL_52.url }],
  body: [{ text: body }],
});
const approves: AutomationGraph["steps"][number] = {
  id: "ok",
  title: "Ask me",
  type: "approval",
  question: [{ text: "Go?" }],
};
const onApproval = (asks: AutomationGraph["steps"][number]): AutomationGraph => ({
  trigger: { type: "manual" },
  steps: [asks, comments("yes", "Approved")],
  links: [
    { from: "trigger", to: "ok" },
    { from: "ok", to: "yes", branch: "yes" },
  ],
});
/** An approval that comments either way, and what its try showed. */
const eitherWay = (): AutomationTryResult => {
  published({
    trigger: { type: "manual" },
    steps: [approves, comments("yes", "Approved"), comments("no", "Refused")],
    links: [
      { from: "trigger", to: "ok" },
      { from: "ok", to: "yes", branch: "yes" },
      { from: "ok", to: "no", branch: "no" },
    ],
  });
  return {
    tryId: "try-1",
    on: null,
    steps: [
      { step: "trigger", outcome: "read" },
      { step: "ok", outcome: "held", branch: "yes", text: "Go?" },
      { step: "yes", outcome: "held", text: "Approved", on: VEL_52 },
    ],
    refusals: [
      { step: "ok", steps: [{ step: "no", outcome: "held", text: "Refused", on: VEL_52 }] },
    ],
  };
};

it("confirms what a yes and a no each write, apart", async () => {
  freshServer();
  server.trial = eitherWay();
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]?.split("\n")).toEqual([
    "Do it for real?",
    "It will really write:",
    "• Question in your inbox: Go?",
    "",
    "If you say yes to “Ask me”:",
    "• Comments on VEL-52: Approved",
    "",
    "If you say no to “Ask me”:",
    "• Comments on VEL-52: Refused",
  ]);
  expect(host.buttons).toEqual(["Write for real"]);
});

it("names what was refused before, for an approval that leads to two things", async () => {
  freshServer();
  const again: AutomationGraph["steps"][number] = { ...approves, id: "again", title: "Ask again" };
  published({
    trigger: { type: "manual" },
    steps: [approves, again, comments("no", "Refused")],
    links: [
      { from: "trigger", to: "ok" },
      { from: "ok", to: "again", branch: "yes" },
      { from: "ok", to: "again", branch: "no" },
      { from: "again", to: "no", branch: "no" },
    ],
  });
  const asked = { step: "again", outcome: "held", branch: "yes", text: "Go?" } as const;
  const said = (text: string) => ({ step: "no", outcome: "held", text, on: VEL_52 }) as const;
  server.trial = {
    tryId: "try-1",
    on: null,
    steps: [{ step: "trigger", outcome: "read" }, { ...asked, step: "ok" }, asked],
    refusals: [
      { step: "ok", after: [], steps: [asked] },
      { step: "again", after: ["ok"], steps: [said("Twice no")] },
      { step: "again", after: [], steps: [said("Once no")] },
    ],
  };
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]?.split("\n").slice(4)).toEqual([
    "If you say yes to “Ask me”:",
    "• Question in your inbox: Go?",
    "",
    "If you say no to “Ask me”:",
    "• Question in your inbox: Go?",
    "",
    "If you say no to “Ask again”, after a no to “Ask me”:",
    "• Comments on VEL-52: Twice no",
    "",
    "If you say no to “Ask again”:",
    "• Comments on VEL-52: Once no",
  ]);
});

it("says a run for real waits its turn while the one before it goes on", async () => {
  freshServer();
  published(onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = {
    automations: [
      {
        ...summary,
        lastRun: {
          status: "running",
          startedAt: "2026-12-23T09:00:00.000Z",
          endedAt: null,
          detail: null,
        },
      },
    ],
  };
  server.trial = twoIssues;
  using host = confirmHost(true);
  await using screen = await render(editor());
  await onTryOfVel52(screen);
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]?.split("\n").at(-1)).toBe(
    "The run before it is not over: this one starts once it is.",
  );
});

it("says a refusal leads somewhere when the try did not tell where", async () => {
  freshServer();
  const { refusals: _untold, ...trial } = eitherWay();
  server.trial = trial;
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]?.split("\n").slice(-3)).toEqual([
    "If you say no to “Ask me”:",
    "• What comes next, which this try did not show",
    `– maybe: Comments on ${VEL_52.url}: Refused`,
  ]);
});

it.each(["yes", "no"] as const)(
  "offers nothing for real once a step failed after a %s, and says where, with a new try",
  async (branch) => {
    freshServer();
    const { steps, refusals, ...rest } = eitherWay();
    const failed = { step: branch, outcome: "failed" as const, text: "Linear did not answer." };
    server.trial =
      branch === "yes"
        ? { ...rest, steps: [...steps.slice(0, 2), failed], refusals: refusals! }
        : { ...rest, steps, refusals: [{ step: "ok", steps: [failed] }] };
    using host = confirmHost(true);
    await using screen = await render(editor());
    await userEvent.click(screen.getByRole("button", { name: "Run it" }));
    await expect.element(screen.getByText(/^The try stopped at “/)).toBeVisible();
    await expect.element(screen.getByText("Linear did not answer.").first()).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Do it for real" }))
      .not.toBeInTheDocument();
    expect(host.asked).toEqual([]);
    expect(server.ran).toEqual([]);
    server.trial = { ...rest, steps, refusals: refusals! };
    await userEvent.click(screen.getByRole("button", { name: "Make a new try" }));
    await expect.element(screen.getByRole("button", { name: "Do it for real" })).toBeVisible();
  },
);

it("keeps a service's words under a stop nothing else explains", async () => {
  freshServer();
  const { steps, ...rest } = eitherWay();
  server.trial = {
    ...rest,
    steps: [
      ...steps.slice(0, 2),
      {
        step: "yes",
        outcome: "failed",
        text: "Linear says no [withheld]",
        failure: { code: "failed", service: "linear" },
      },
    ],
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await expect.element(screen.getByText("Linear says no [hidden]").first()).toBeVisible();
  await expect.element(screen.getByText("The step could not finish.").first()).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Make a new try" })).toBeVisible();
});

it("asks for no new try of a step this version cannot do", async () => {
  freshServer();
  const { steps, ...rest } = eitherWay();
  server.trial = {
    ...rest,
    steps: [
      ...steps.slice(0, 2),
      {
        step: "yes",
        outcome: "failed",
        text: "This step needs a newer version of Yunoo.",
        failure: { code: "unsupported" },
      },
    ],
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await expect.element(screen.getByText(/Update Yunoo to try it whole\.$/)).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Make a new try" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByText(/make a new try/i)).not.toBeInTheDocument();
});

it("confirms the whole text a step writes, and a text of that moment as such", async () => {
  freshServer();
  const long = `${"Hello ".repeat(60)}and the end that counts`;
  published({
    trigger: { type: "manual" },
    steps: [
      { ...comments("read", ""), title: "Look at it", action: "read" },
      comments("say", long),
      {
        id: "tell",
        title: "",
        type: "notify",
        message: [{ ref: { step: "read", path: ["title"] } }],
      },
    ] as AutomationGraph["steps"],
    links: [
      { from: "trigger", to: "read" },
      { from: "read", to: "say" },
      { from: "say", to: "tell" },
    ],
  });
  server.trial = {
    tryId: "try-1",
    on: null,
    steps: [
      { step: "read", outcome: "read", text: "Paid twice" },
      { step: "say", outcome: "held", text: long, on: VEL_52 },
      { step: "tell", outcome: "held", text: "Paid twice" },
    ],
  };
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]?.split("\n").slice(2)).toEqual([
    `• Comments on VEL-52: ${long}`,
    "• Message in your inbox: with what “Look at it” gives at that moment, so its text can differ from the try",
  ]);
});

it("names in the title the issue tried only when every step writes on it", async () => {
  freshServer();
  published(toldAndSaid());
  const tried = (url: string): AutomationTryResult => ({
    ...twoIssues,
    steps: [{ step: "say", outcome: "held", text: "Seen", on: { ...VEL_52, url } }],
  });
  using host = confirmHost(false);
  await using screen = await render(editor());
  for (const url of [VEL_52.url, "https://linear.app/t/issue/VEL-60"]) {
    server.trial = tried(url);
    await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
    await userEvent.click(screen.getByRole("button", { name: "Close the try" }));
  }
  await vi.waitFor(() => expect(host.asked).toHaveLength(2));
  expect(host.asked.map((message) => message.split("\n")[1])).toEqual([
    "It will really write on VEL-52:",
    "It will really write:",
  ]);
  expect(host.buttons).toEqual(["Write on VEL-52", "Write for real"]);
});

/** What the confirmation of a run for real says, past its title, and its button. */
const confirmationOf = async (graph: AutomationGraph, trial: AutomationTryResult) => {
  freshServer();
  published(graph);
  server.trial = { tryId: "try-1", ...trial };
  using host = confirmHost(true);
  await using screen = await render(editor());
  if (graph.trigger?.type === "manual") {
    await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  } else {
    await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  }
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  return { lines: host.asked[0]?.split("\n").slice(1), button: host.buttons[0] };
};
const files: AutomationGraph["steps"][number] = {
  id: "file",
  title: "",
  type: "issue",
  action: "create",
  project: "p",
  issueTitle: [{ text: "Refund" }],
  body: [{ text: "Asked twice.\nPaid on Monday." }],
};
const filed = {
  step: "file",
  outcome: "held" as const,
  text: "Refund",
  body: "Asked twice.\nPaid on Monday.",
};

it("shows an issue it files whole, before it is filed and in the try", async () => {
  const trial = { ...twoIssues, steps: [filed] };
  expect(await confirmationOf(onIssue([files]), trial)).toEqual({
    lines: [
      "It will really write:",
      "• Files an issue in p: Refund",
      "– Description: Asked twice. Paid on Monday.",
    ],
    button: "Write for real",
  });
  freshServer();
  published(onIssue([files]));
  server.trial = trial;
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: /^File an issue/ }));
  await expect.element(screen.getByText("Files an issue in p")).toBeVisible();
  await expect.element(screen.getByText(/^Asked twice\.\s+Paid on Monday\.$/)).toBeVisible();
});

it("says all that may be written on each way, when only the run knows which", async () => {
  const count = { id: "count", title: "Count", type: "workflow", workflow: "count" } as const;
  const big = {
    id: "big",
    title: "",
    type: "condition",
    rules: [
      {
        left: [{ ref: { step: "count", path: ["value"] } }],
        operator: "greaterThan",
        right: [{ text: "5" }],
      },
    ],
  } satisfies AutomationGraph["steps"][number];
  const onFiled: AutomationGraph["steps"][number] = {
    id: "next",
    title: "",
    type: "issue",
    action: "comment",
    project: "p",
    issue: [{ ref: { step: "file", path: ["url"] } }],
    body: [{ text: "By " }, { ref: { step: "count", path: ["value"] } }],
  };
  const { lines, button } = await confirmationOf(
    {
      trigger: { type: "issueOpened", project: "p" },
      steps: [count, big, close, files, onFiled],
      links: [
        { from: "trigger", to: "count" },
        { from: "count", to: "big" },
        { from: "big", to: "close", branch: "yes" },
        { from: "big", to: "file", branch: "no" },
        { from: "file", to: "next" },
      ],
    },
    {
      ...twoIssues,
      steps: [
        { step: "count", outcome: "skipped" },
        { step: "big", outcome: "skipped", needs: "count" },
      ],
    },
  );
  expect(lines).toEqual([
    "It will really write:",
    "• Count: a try does not start it, and it can write",
    "• Then what comes next, by what “Count” changes",
    "– maybe: Moves VEL-52 to Done",
    "– maybe: Files an issue in p: Refund",
    "– Description: Asked twice. Paid on Monday.",
    "– maybe: Comments on the issue “File an issue” gives: By [What it returned]",
  ]);
  expect(button).toBe("Write for real");
});

it("says that no answer goes on as a yes, and after how long", async () => {
  const asks = {
    ...approves,
    timeout: { amount: 2, unit: "hours" },
    onTimeout: "approve",
  } as const;
  const { lines } = await confirmationOf(onApproval(asks), {
    on: null,
    steps: [
      { step: "ok", outcome: "held", branch: "yes", text: "Go?" },
      { step: "yes", outcome: "held", text: "Approved", on: VEL_52 },
    ],
  });
  expect(lines).toEqual([
    "It will really write:",
    "• Question in your inbox: Go?",
    "– No answer within 2 hours counts as a yes",
    "",
    "If you say yes to “Ask me”:",
    "• Comments on VEL-52: Approved",
  ]);
  const refuses = await confirmationOf(onApproval({ ...asks, onTimeout: "refuse" }), {
    on: null,
    steps: [{ step: "ok", outcome: "held", branch: "yes", text: "Go?" }],
  });
  expect(refuses.lines?.join()).not.toContain("counts as a yes");
});

it("says a comment left empty writes nothing", async () => {
  const says = { ...comments("say", ""), body: [{ ref: { step: "trigger", path: ["title"] } }] };
  expect(
    await confirmationOf(onIssue([says as AutomationGraph["steps"][number]]), {
      ...twoIssues,
      steps: [{ step: "say", outcome: "held", text: "", on: VEL_52 }],
    }),
  ).toEqual({
    lines: [
      "It runs the automation as it is turned on. Nothing it does writes.",
      "• Comments on VEL-52: nothing to write, so nothing is written",
    ],
    button: "Run it",
  });
});

it("takes a try off the page once its issue changed, and tries again on that one", async () => {
  freshServer();
  published(toldAndSaid());
  server.trial = twoIssues;
  server.runFails = new AutomationRunError({ problem: "It changed.", code: "itemChanged" });
  using _host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await expect
    .element(
      screen.getByText(
        "VEL-52 changed since the try: nothing was written. Make a new try to see what will be written.",
      ),
    )
    .toBeVisible();
  await expect
    .element(screen.getByText("Try: nothing was written in your apps"))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Make a new try" }));
  await vi.waitFor(() => expect(server.tried).toEqual([undefined, VEL_52.url]));
});

it("shows an example of a message, and inserts an info from a button under the field", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [] }]);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }).first());
  await expect
    .element(screen.getByRole("textbox", { name: "The message" }))
    .toHaveAttribute("aria-placeholder", "A new issue to look at");
  await expect.element(screen.getByText("A new issue to look at")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Insert an info" })).toBeVisible();
  await expect
    .element(
      screen.getByText("The message arrives in your inbox, in Yunoo. It is sent nowhere else."),
    )
    .toBeVisible();
});

it("says Add a step under the last step", async () => {
  freshServer();
  await using screen = await render(editor());
  await expect.element(screen.getByText("Add a step", { exact: true })).toBeVisible();
});

it("says why a try could not be made: which service, and what to do", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.tryFails = new AutomationRunError({
    problem: "Could not list issues: Linear authentication is unavailable.",
    trouble: "disconnected",
    service: "linear",
  });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect
    .element(
      screen.getByText(
        "The try could not read Linear: it is not connected. Connect it, then try again.",
      ),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Connect" })).toBeVisible();
});

it("says the tool a service is read with is not installed, rather than not connected", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.tryFails = new AutomationRunError({
    problem: "Could not list issues.",
    trouble: "disconnected",
    toolMissing: true,
    service: "github",
  });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect
    .element(
      screen.getByText(
        "The try could not read GitHub: its tool is not installed on this computer. Install it, then try again.",
      ),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "See how to install it" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Connect" })).not.toBeInTheDocument();
});

it("names the service that did not answer a try, and never says there is nothing", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.trial = { tryId: "try-1", on: null, items: [], unanswered: ["github"], steps: [] };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect
    .element(
      screen.getByText(
        "GitHub did not answer: what it holds is not in this try. Try again in a moment.",
      ),
    )
    .toBeVisible();
  await expect
    .element(screen.getByText("No issue or pull request suits what starts it yet"))
    .not.toBeInTheDocument();
});

it("tells a service that asks to wait from one that did not answer", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.trial = {
    on: null,
    items: [],
    unanswered: ["github", "linear"],
    waiting: ["linear"],
    steps: [],
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect
    .element(
      screen.getByText(
        "GitHub did not answer: what it holds is not in this try. Linear asks to wait: what it holds is not in this try. Try again in a moment.",
      ),
    )
    .toBeVisible();
});

const stoppedOn = (failure: NonNullable<AutomationTryResult["steps"][number]["failure"]>) => {
  server.graph = onIssue([
    {
      id: "rule",
      title: "Big?",
      type: "condition",
      rules: [
        {
          left: [{ ref: { step: "trigger", path: ["title"] } }],
          operator: "greaterThan",
          right: [{ text: "3" }],
        },
      ],
    },
  ]);
  const { tryId: _none, ...rest } = twoIssues;
  server.trial = {
    ...rest,
    steps: [{ step: "rule", outcome: "failed", text: "In the server's words.", failure }],
  };
};

it("sends to the step a try can only stop on again, and says why in the app's words", async () => {
  freshServer();
  stoppedOn({ code: "notANumber", name: "Paid twice" });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect.element(screen.getByText(/Correct this step, then make a new try\.$/)).toBeVisible();
  await expect
    .element(screen.getByText("The step compares numbers, and “Paid twice” is not one.").first())
    .toBeVisible();
  await expect.element(screen.getByText("In the server's words.")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Make a new try" }))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Correct the step" }));
  await expect
    .element(screen.getByRole("complementary", { name: "Settings of the step" }))
    .toBeVisible();
});

it("keeps its buttons whole in a narrow window", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(420, 800);
  await using _window = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  freshServer();
  published(onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]));
  server.trial = twoIssues;
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  for (const name of ["Try on another one", "Do it for real", "Close the try", "More"]) {
    const shown = screen.getByRole("button", { name });
    await expect.element(shown).toBeVisible();
    const { left, right } = shown.element().getBoundingClientRect();
    expect([name, left >= 0, right <= 420]).toEqual([name, true, true]);
  }
});

it.each([
  { state: "a draft", version: null, changed: false },
  { state: "one that is on", version: 1, changed: false },
  { state: "one with changes to apply", version: 1, changed: true },
])("reads the name of $state in a narrow window, its buttons whole", async (its) => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(420, 800);
  await using _window = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  freshServer();
  published({ trigger: { type: "manual" }, steps: [], links: [] });
  server.version = its.version;
  if (its.changed) {
    server.graph = step({ steps: [notify], links: [{ from: "trigger", to: "tell" }] });
  }
  await using screen = await render(editor());
  const rename = screen.getByRole("button", { name: "Rename “Rapport du lundi”" });
  await expect.element(rename).toBeVisible();
  const name = rename.getByText("Rapport du lundi").element();
  expect(name.scrollWidth - name.clientWidth).toBeLessThanOrEqual(0);
  for (const shown of screen.getByRole("button").elements()) {
    const { left, right } = shown.getBoundingClientRect();
    expect([shown.textContent, left >= 0, right <= 420]).toEqual([shown.textContent, true, true]);
  }
});

it.each([
  { code: "disconnected" as const, does: "Connect" },
  { code: "missingTool" as const, does: "See how to install it" },
])("offers the way out of a try stopped by $code, then another try", async ({ code, does }) => {
  freshServer();
  stoppedOn({ code, service: "linear" });
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect.element(screen.getByRole("button", { name: "Make a new try" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: does }));
  await vi.waitFor(() => expect(pathOf(screen)).toMatch(/^\/settings\/source-control/));
});

const onTryOfVel52 = async (screen: Screen) => {
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
};

it.each([
  {
    code: "tryUsed",
    said: "It already ran for real since this try. Make a new try to run it once more.",
    on: twoIssues.url,
  },
  {
    code: "tryForgotten",
    said: "Yunoo no longer keeps this try: nothing was written. Make a new try first.",
    on: twoIssues.url,
  },
  {
    code: "callGone",
    said: "The call this try was on is no longer kept: nothing was written. Make a new try first.",
    on: undefined,
  },
  {
    code: "noLongerSuits",
    said: "VEL-52 no longer suits what starts it: nothing was written.",
    on: undefined,
  },
])("refused for real as $code, says so and offers to try again", async ({ code, said, on }) => {
  freshServer();
  published(onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]));
  server.trial = twoIssues;
  server.runFails = new AutomationRunError({ problem: "Refused.", code });
  using _host = confirmHost(true);
  await using screen = await render(editor());
  await onTryOfVel52(screen);
  await expect.element(screen.getByText(said)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Make a new try" }));
  await vi.waitFor(() => expect(server.tried).toEqual([undefined, on]));
  await expect.element(screen.getByText(said)).not.toBeInTheDocument();
});

it.each([
  new AutomationRunError({ problem: "Unknown.", code: "startUnknown" }),
  new Error("The connection was lost."),
])("not told whether it started, asks again for the same try: %s", async (failure) => {
  freshServer();
  published({
    trigger: { type: "manual" },
    steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }],
    links: [{ from: "trigger", to: "tell" }],
  });
  server.trial = {
    tryId: "try-1",
    on: null,
    steps: [{ step: "tell", outcome: "held", text: "Hi" }],
  };
  server.runFails = failure;
  using _host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await expect
    .element(
      screen.getByText(
        "It may not have started. You can safely do it for real again: the same try never runs twice.",
      ),
    )
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await vi.waitFor(() => expect(server.ran).toEqual(["try-1", "try-1"]));
  expect(server.tried).toHaveLength(1);
});

it("names in the confirmation the pull request a run by hand writes on", async () => {
  freshServer();
  published({
    trigger: { type: "manual" },
    steps: [
      {
        id: "say",
        title: "",
        type: "pullRequest",
        action: "comment",
        project: "p",
        pullRequest: [{ text: "https://github.com/acme/shop/pull/2" }],
        body: [{ text: "Seen" }],
      },
    ],
    links: [{ from: "trigger", to: "say" }],
  });
  const on = { name: "#2", title: "A note", url: "https://github.com/acme/shop/pull/2" };
  server.trial = {
    tryId: "try-1",
    on: null,
    steps: [{ step: "say", outcome: "held", text: "Seen", on }],
  };
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]).toBe("Do it for real?\nIt will really write:\n• Comments on #2: Seen");
});

it("gives a step added after one taken out an id of its own", async () => {
  freshServer();
  await using screen = await render(editor());
  await addNotify();
  await vi.waitFor(() => expect(server.graph.steps).toHaveLength(1));
  const before = server.graph.steps[0]!.id;
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  await addNotify();
  await vi.waitFor(() => {
    expect(server.graph.steps).toHaveLength(1);
    expect(server.graph.steps[0]!.id).not.toBe(before);
  });
});

it("says a run waits for the owner's answer while it does", async () => {
  freshServer();
  server.graph = toldAndSaid();
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  const going = ranOn(null);
  server.runDetail = { ...going, run: { ...going.run, status: "waiting" } };
  await using screen = await render(editor());
  await expect.element(screen.getByText("Waiting for your answer about VEL-52")).toBeVisible();
});

it("names what started a run from its trigger's item when the run declares none", async () => {
  freshServer();
  server.graph = toldAndSaid();
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  const ran = ranOn("2026-12-24T11:57:01.000Z");
  const { subject: _subject, ...run } = ran.run;
  server.runDetail = { ...ran, run };
  vi.setSystemTime(new Date("2026-12-24T11:57:20.000Z"));
  using _clock = { [Symbol.dispose]: () => void vi.useRealTimers() };
  await using screen = await render(editor());
  await expect.element(screen.getByText("Ran just now on VEL-52")).toBeVisible();
});

it.each([
  {
    problem: "disconnected",
    said: "GitHub is not connected: it cannot see what it watches.",
    offers: "Connect",
  },
  {
    problem: "missingTool",
    said: "The tool for GitHub is not installed on this computer: it cannot see what it watches.",
    offers: "See how to install it",
  },
])("on but blind to what it watches, says why and offers a way out: $problem", async (blind) => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.list = {
    automations: [
      {
        id: AutomationId.make("a1"),
        name: "Rapport du lundi",
        enabled: true,
        publishedVersion: 1,
        createdAt: "2026-12-20T09:00:00.000Z",
        updatedAt: "2026-12-20T09:00:00.000Z",
        problem: blind.problem,
        triggerService: "github",
      },
    ],
  };
  await using screen = await render(editor());
  await expect.element(screen.getByText(blind.said)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: blind.offers })).toBeVisible();
});

it("started by hand and on, runs from its own button after the same confirmation", async () => {
  freshServer();
  server.graph = {
    trigger: { type: "manual" },
    steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }],
    links: [{ from: "trigger", to: "tell" }],
  };
  server.published = server.graph;
  server.version = 1;
  server.enabled = true;
  server.trial = {
    tryId: "try-1",
    on: null,
    steps: [{ step: "tell", outcome: "held", text: "Hi" }],
  };
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Run it" }));
  await vi.waitFor(() => expect(server.ran).toEqual(["try-1"]));
  expect(host.asked[0]).toContain("• Message in your inbox: Hi");
});

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id: BotId.make(id),
  name,
  role: "Team lead",
  picture: { kind: "yunoo", color: "#e9e4da", accessory: "beret" },
  projects: [ProjectId.make("p")],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: ["triage", "research"],
  mergesAlone: false,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  ...extra,
});

const study = {
  id: "study",
  title: "Hugo studies the issue",
  type: "bot",
  bot: "hugo",
  brief: [{ text: "Read the issue" }],
  answers: [
    { key: "missing", label: "Something is unclear", kind: "yesNo" },
    { key: "questions", label: "Questions to ask", kind: "text" },
    {
      key: "priority",
      label: "Priority",
      kind: "choice",
      choices: ["1", "2", "3"],
      mayBeEmpty: true,
    },
  ],
} satisfies AutomationGraph["steps"][number];

const lastStep = () => server.graph.steps.at(-1);

it("adds a bot from the menu, says what it answers, and splits the path on its yes or no", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo"), bot("juno", "Juno")];
  server.graph = onIssue([]);
  await using screen = await render(editor());
  await userEvent.click(page.getByRole("button", { name: /^Add a step/ }).last());
  await userEvent.click(page.getByRole("button", { name: "Hugo", exact: true }));
  await expect.element(screen.getByText("What Hugo has to do")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Add an answer" }));
  await userEvent.fill(screen.getByRole("textbox", { name: "What it answers" }), "Unclear");
  await userEvent.click(screen.getByRole("combobox", { name: "Kind of answer" }));
  await userEvent.click(page.getByRole("option", { name: "Yes or no" }));
  await vi.waitFor(() =>
    expect(lastStep()).toMatchObject({
      type: "bot",
      bot: "hugo",
      answers: [{ key: expect.any(String), label: "Unclear", kind: "yesNo" }],
    }),
  );
  await userEvent.click(page.getByRole("button", { name: /^Add a step/ }).last());
  await userEvent.click(page.getByRole("button", { name: "Two paths, by a rule" }));
  await userEvent.click(screen.getByRole("button", { name: "Add a rule" }));
  await userEvent.click(screen.getByRole("button", { name: "The info it looks at" }));
  await userEvent.click(page.getByRole("button", { name: /^Unclear/ }));
  await vi.waitFor(() =>
    expect(lastStep()).toMatchObject({
      rules: [
        {
          left: [
            {
              ref: { step: expect.stringMatching(/^bot-/), path: ["answers", expect.any(String)] },
            },
          ],
          operator: "equals",
          right: [{ text: "true" }],
        },
      ],
    }),
  );
  await expect.element(screen.getByText("By the answer of Hugo")).toBeVisible();
  await userEvent.click(screen.getByRole("combobox", { name: "To this" }));
  await userEvent.click(page.getByRole("option", { name: "No", exact: true }));
  await vi.waitFor(() =>
    expect(lastStep()).toMatchObject({ rules: [{ right: [{ text: "false" }] }] }),
  );
});

it("flags a step whose bot was deleted, and keeps its brief and answers for another one", async () => {
  freshServer();
  server.bots = [bot("juno", "Juno", { permissions: "approval-required" })];
  server.graph = onIssue([{ ...study, runtimeMode: "full-access", project: "p" }]);
  await using screen = await render(editor());
  await expect.element(screen.getByText("This bot was deleted", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Something is missing" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^Hugo studies the issue/ }));
  await userEvent.click(screen.getByRole("button", { name: "Bot", exact: true }));
  await userEvent.click(page.getByRole("button", { name: "Juno", exact: true }));
  // Juno may not do more than ask first: the step's wider permission goes.
  await vi.waitFor(() => expect(lastStep()).toEqual({ ...study, bot: "juno", project: "p" }));
  await expect
    .element(screen.getByRole("img", { name: "Something is missing" }))
    .not.toBeInTheDocument();
});

it("offers a bot's step no permission above the bot's own, and asks first by default", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo", { permissions: "auto-accept-edits" })];
  server.graph = onIssue([study]);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Hugo studies the issue/ }));
  const options = screen.getByRole("button", { name: /^Advanced options/ });
  await expect.element(options).toHaveTextContent("Advanced optionsAsks before it acts");
  await userEvent.click(options);
  await userEvent.click(screen.getByRole("combobox", { name: "Permissions" }));
  await expect.element(page.getByRole("option", { name: "Supervised" })).toBeVisible();
  expect(page.getByRole("option").elements()).toHaveLength(2);
});

it("flags the info of an answer the bot is no longer asked for", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  server.graph = onIssue([
    { ...study, answers: [] },
    {
      id: "tell",
      title: "",
      type: "notify",
      message: [{ ref: { step: "study", path: ["answers", "questions"] } }],
    },
  ]);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await expect.element(screen.getByText("An info it uses is no longer there.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Take these infos out" }));
  await vi.waitFor(() => expect(lastStep()).toMatchObject({ message: [] }));
});

it("keeps flagging the info of an answer taken out once another is added", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  server.graph = onIssue([
    { ...study, answers: [{ key: "answer1", label: "Questions to ask", kind: "text" }] },
    {
      id: "tell",
      title: "",
      type: "notify",
      message: [{ ref: { step: "study", path: ["answers", "answer1"] } }],
    },
  ]);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Hugo studies the issue/ }));
  await userEvent.click(screen.getByRole("button", { name: /^Questions to ask/ }));
  await userEvent.click(screen.getByRole("button", { name: "Take this answer out" }));
  await userEvent.click(screen.getByRole("button", { name: "Add an answer" }));
  await userEvent.fill(screen.getByRole("textbox", { name: "What it answers" }), "Private notes");
  await vi.waitFor(() =>
    expect(server.graph.steps[0]).toMatchObject({ answers: [{ label: "Private notes" }] }),
  );
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await expect.element(screen.getByText("An info it uses is no longer there.")).toBeVisible();
});

it("flags a rule that compares to a choice the bot no longer has", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  server.graph = onIssue([
    study,
    {
      id: "urgent",
      title: "Urgent?",
      type: "condition",
      rules: [
        {
          left: [{ ref: { step: "study", path: ["answers", "priority"] } }],
          operator: "equals",
          right: [{ text: "Now" }],
        },
      ],
    },
  ]);
  await using screen = await render(editor());
  await expect.element(screen.getByRole("img", { name: "Something is missing" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^Urgent\?/ }));
  await expect.element(screen.getByText("Still to fill in.")).toBeVisible();
  await userEvent.click(screen.getByRole("combobox", { name: "To this" }));
  await userEvent.click(page.getByRole("option", { name: "1", exact: true }));
  await expect
    .element(screen.getByRole("img", { name: "Something is missing" }))
    .not.toBeInTheDocument();
});

it("closes a try once the canvas is undone or redone, and drops one that was on its way", async () => {
  freshServer();
  server.graph = onIssue([{ id: "tell", title: "", type: "notify", message: [{ text: "Hi" }] }]);
  server.trial = twoIssues;
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await userEvent.keyboard("{Delete}");
  const tryIt = screen.getByRole("button", { name: "Try", exact: true });
  for (const name of ["Undo", "Redo"]) {
    await userEvent.click(tryIt);
    await expect.element(triedOn(screen, "VEL-52")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name }));
    await expect.element(triedOn(screen, "VEL-52")).not.toBeInTheDocument();
  }
  const slow = Promise.withResolvers<void>();
  server.tryHeld = slow.promise;
  await userEvent.click(tryIt);
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  slow.resolve();
  await expect.element(tryIt).toBeEnabled();
  await expect.element(triedOn(screen, "VEL-52")).not.toBeInTheDocument();
});

it("for real, promises nothing that goes by what the bot answered on another issue", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo"), bot("juno", "Juno")];
  published(
    onIssue([
      study,
      { id: "tell", title: "", type: "notify", message: [{ text: "Studied" }] },
      {
        id: "ask",
        title: "",
        type: "issue",
        action: "comment",
        project: "p",
        issue: [{ ref: { step: "trigger", path: ["url"] } }],
        body: [{ ref: { step: "study", path: ["answers", "questions"] } }],
      },
    ]),
  );
  server.trial = {
    ...twoIssues,
    steps: [
      { step: "trigger", outcome: "read", text: "Paid twice" },
      { step: "study", outcome: "skipped", text: "Read Paid twice", lastAnswers: true },
      { step: "tell", outcome: "held", text: "Studied" },
      { step: "ask", outcome: "held", text: "Which card?" },
    ],
  };
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: /^Hugo studies the issue/ }));
  await expect
    .element(screen.getByText("The steps after it go by the answers of the last run."))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]?.split("\n").slice(2)).toEqual([
    "• Hugo studies the issue: works for real, and can write with its tools",
    "• Message in your inbox: Studied",
    "• Then what comes next, by what “Hugo studies the issue” answers",
    "– maybe: Comments on VEL-52: [Questions to ask]",
  ]);
});

const reread: AutomationGraph["steps"][number] = {
  id: "reread",
  title: "",
  type: "issue",
  action: "read",
  project: "p",
  issue: [{ ref: { step: "trigger", path: ["url"] } }],
};
const close: AutomationGraph["steps"][number] = {
  id: "close",
  title: "",
  type: "issue",
  action: "setState",
  project: "p",
  issue: [{ ref: { step: "trigger", path: ["url"] } }],
  state: "Done",
};

it.each([
  {
    after: "a bot",
    works: study,
    said: [
      "• Hugo studies the issue: works for real, and can write with its tools",
      "• Then what comes next, by what “Hugo studies the issue” changes",
      "– maybe: Moves VEL-52 to Done",
    ],
  },
  {
    after: "a workflow",
    works: { id: "study", title: "Tidy up", type: "workflow", workflow: "tidy" } as const,
    said: [
      "• Tidy up: a try does not start it, and it can write",
      "• Then what comes next, by what “Tidy up” changes",
      "– maybe: Moves VEL-52 to Done",
    ],
  },
])("for real, promises nothing past an issue read again after $after", async ({ works, said }) => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  published(onIssue([works, reread, close]));
  server.trial = {
    ...twoIssues,
    steps: [
      { step: "trigger", outcome: "read", text: "Paid twice" },
      { step: "study", outcome: "skipped" },
      { step: "reread", outcome: "read", text: "Paid twice" },
      { step: "close", outcome: "held", text: "Done" },
    ],
  };
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]?.split("\n").slice(2)).toEqual(said);
});

it("says once, in the confirmation, the state a run for real moves an issue to", async () => {
  freshServer();
  published(onIssue([close]));
  server.trial = {
    ...twoIssues,
    steps: [
      { step: "trigger", outcome: "read", text: "Paid twice" },
      { step: "close", outcome: "held", text: "Done" },
    ],
  };
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Do it for real" }));
  await vi.waitFor(() => expect(server.ran).toHaveLength(1));
  expect(host.asked[0]?.split("\n").slice(2)).toEqual(["• Moves VEL-52 to Done"]);
});

const botRan = (status: "running" | "completed"): WorkflowRunDetail => {
  const ran = ranOn(status === "running" ? null : "2026-12-24T11:58:12.000Z");
  const [first] = ran.steps;
  return {
    ...ran,
    run: {
      ...ran.run,
      status: status === "running" ? "waiting" : "completed",
      detail: status === "running" ? "asks study" : null,
    },
    steps: [
      {
        ...first!,
        name: "study",
        kind: "agent",
        status,
        threadId: "thread-hugo",
        endedAt: status === "running" ? null : "2026-12-24T11:58:12.000Z",
      },
      ...(status === "running"
        ? []
        : [
            {
              ...first!,
              name: "study/uses",
              result: {
                answers: { missing: true, questions: "Which card?", priority: null },
                used: [{ kind: "skill", name: "triage", count: 2, why: "sorted it" }],
                unused: [{ kind: "skill", name: "research" }],
                threadId: "thread-hugo",
              },
            },
          ]),
    ],
  };
};

const published = (graph: AutomationGraph) => {
  server.graph = graph;
  server.published = graph;
  server.version = 1;
  server.enabled = true;
};

it("shows what the bot answered and used the last time, with its thread", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  published(onIssue([study]));
  server.runDetail = botRan("completed");
  await using screen = await render(editor());
  await expect.element(screen.getByRole("listitem").getByText("Hugo has finished")).toBeVisible();
  await expect
    .element(screen.getByRole("img", { name: "used 2 times the last time" }))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^Hugo studies the issue/ }));
  await userEvent.click(screen.getByRole("button", { name: "Last time" }));
  await expect.element(screen.getByText("Finished in 1m 12s")).toBeVisible();
  const answer = screen.getByRole("region", { name: "Its answer" });
  await expect
    .element(answer)
    .toHaveTextContent("Its answerSomething is unclearYesQuestions to askWhich card?PriorityNone");
  await expect.element(screen.getByText("sorted it")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open the thread of Hugo" }))
    .toHaveAttribute("href", "/mac/thread-hugo");
});

it("says the bot waits for an answer, with its thread a click away", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  published(onIssue([study]));
  server.runDetail = botRan("running");
  await using screen = await render(editor());
  await expect
    .element(screen.getByRole("link", { name: "Hugo is waiting for your answer" }))
    .toHaveAttribute("href", "/mac/thread-hugo");
  await expect
    .element(screen.getByText("Hugo is waiting for your answer about VEL-52"))
    .toBeVisible();
});

it("says which machine the bot waits for, whatever its thread was last known to do", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  published(onIssue([study]));
  const ran = botRan("running");
  server.runDetail = { ...ran, run: { ...ran.run, detail: "away study\nStudio" } };
  server.threadAsks = false;
  await using screen = await render(editor());
  await expect.element(screen.getByText("Waiting for Studio, which is off").first()).toBeVisible();
  await expect.element(screen.getByText(/at work|Hugo works/)).not.toBeInTheDocument();
});

it.each([
  ["is at work", false],
  ["is waiting for your answer", true],
] as const)("says the bot %s as its thread does, before the run says so", async (says, asks) => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  published(onIssue([study]));
  const ran = botRan("running");
  server.runDetail = { ...ran, run: { ...ran.run, detail: `${asks ? "agent" : "asks"} study` } };
  server.threadAsks = asks;
  await using screen = await render(editor());
  await expect.element(screen.getByText(`Hugo ${says}`, { exact: true })).toBeVisible();
  await expect
    .element(
      screen.getByText(
        asks ? "Hugo is waiting for your answer about VEL-52" : "Running on VEL-52…",
      ),
    )
    .toBeVisible();
});

it("tries a bot's step without launching it, and says when it needs an answer no run gave", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  server.graph = onIssue([
    study,
    {
      id: "check",
      title: "Unclear?",
      type: "condition",
      rules: [
        {
          left: [{ ref: { step: "study", path: ["answers", "missing"] } }],
          operator: "equals",
          right: [{ text: "true" }],
        },
      ],
    },
  ]);
  server.trial = {
    on: "VEL-52",
    steps: [
      { step: "trigger", outcome: "read", text: "Paid twice" },
      { step: "study", outcome: "skipped", text: "Read Paid twice" },
      { step: "check", outcome: "skipped", needs: "study" },
    ],
  };
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  await expect.element(screen.getByText("Brief ready, bot not launched")).toBeVisible();
  await expect.element(screen.getByText("Read Paid twice")).toBeVisible();
  await expect
    .element(
      screen.getByText("Not known in advance: it goes by what “Hugo studies the issue” gives"),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Not known in advance" })).toBeVisible();
});

it("says a bot could not finish, on its card and above", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  published(onIssue([study]));
  const ran = botRan("running");
  server.runDetail = {
    ...ran,
    run: { ...ran.run, status: "paused", detail: "study: no result" },
    steps: ran.steps.map((step) => ({ ...step, status: "failed" as const })),
  };
  await using screen = await render(editor());
  const last = screen.getByRole("status");
  await expect.element(last.getByText("Hugo could not finish").first()).toBeVisible();
  await expect.element(last.getByRole("listitem").getByText("Hugo could not finish")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Hugo could not finish/ })).toBeVisible();
  await expect.element(screen.getByText(/^Running/)).not.toBeInTheDocument();
});

const github = { issues: "github", pullRequests: "github" };
const projectsOf = (...ids: ReadonlyArray<string>) =>
  ids.map((id): EnvironmentProject => ({
    id: ProjectId.make(id),
    environmentId: "mac" as EnvironmentId,
    title: `Project ${id}`,
    workspaceRoot: `/work/${id}`,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
  }));

it.each([
  { told: "by its id", services: { a: github, p: github } },
  { told: "by its folder", services: { a: github, "/work/p": github } },
  { told: "not at all", services: { a: github } },
])(
  "a step added after a start on a folder acts on that project, its services told $told",
  async ({ services }) => {
    freshServer();
    server.projects = projectsOf("a", "p");
    server.services = services;
    server.graph = { ...onIssue([]), trigger: { type: "issueOpened", project: "/work/p" } };
    await using _screen = await render(editor());
    await userEvent.click(page.getByRole("button", { name: /^Add a step/ }).last());
    await userEvent.click(page.getByRole("button", { name: /^GitHub/ }));
    await vi.waitFor(() => expect(lastStep()).toMatchObject({ type: "issue", project: "p" }));
  },
);

it("names the service of a folder the server tells by its name alone", async () => {
  freshServer();
  server.projects = projectsOf("p");
  server.services = { "/work/p": { issues: "linear", pullRequests: null } };
  server.graph = { ...onIssue([]), trigger: { type: "issueOpened", project: "/work/p" } };
  await using screen = await render(editor());
  await expect.element(screen.getByText("Linear, Project p")).toBeVisible();
});

it.each<{ readonly start: "issueOpened" | "pullRequestOpened"; readonly other: object }>([
  { start: "issueOpened", other: { issues: null, pullRequests: "github" } },
  { start: "pullRequestOpened", other: { issues: "github", pullRequests: null } },
])("after $start, a step of the other kind never goes to another project", async (each) => {
  freshServer();
  server.projects = projectsOf("a", "p");
  server.services = { a: { issues: null, pullRequests: null, ...each.other } };
  server.graph = { ...onIssue([]), trigger: { type: each.start, project: "/work/p" } };
  await using _screen = await render(editor());
  await userEvent.click(page.getByRole("button", { name: /^Add a step/ }).last());
  await userEvent.click(page.getByRole("button", { name: /^GitHub/ }));
  await vi.waitFor(() => expect(lastStep()).toMatchObject({ project: "p" }));
});

it("a step of a service the project of its start does not have acts on one that has it", async () => {
  freshServer();
  server.projects = projectsOf("a", "p");
  server.services = { a: github, p: { issues: "linear", pullRequests: null } };
  server.graph = { ...onIssue([]), trigger: { type: "issueOpened", project: "/work/p" } };
  await using _screen = await render(editor());
  await userEvent.click(page.getByRole("button", { name: /^Add a step/ }).last());
  await userEvent.click(page.getByRole("button", { name: /^GitHub/ }));
  await vi.waitFor(() => expect(lastStep()).toMatchObject({ type: "issue", project: "a" }));
});

it("only opened, a step or a start with a value it does not know is never written again", async () => {
  freshServer();
  server.projects = projectsOf("p");
  const step = { id: "tag", title: "Tag it", type: "issue", issue: [{ text: "VEL-9" }] } as const;
  const graph: AutomationGraph = {
    ...onIssue([
      { ...step, action: "setPriority", project: "p", priority: "blocker" },
      { ...step, id: "say", title: "Say it", action: "comment", project: "/work/p" },
      { id: "study", title: "Study it", type: "bot", bot: "no-such-bot", brief: [{ text: "Hi" }] },
    ]),
    trigger: { type: "issueOpened", project: "/work/p" },
  };
  server.graph = graph;
  using _timers = fakeTimers();
  await using screen = await render(editor());
  for (const card of ["tag", "say", "study", "trigger"]) {
    await openCard(card);
    await openedPanel();
    // Past the delay after which a change is sent.
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(server.saves).toEqual([]);
  // Nor as it closes.
  await screen.unmount();
  await vi.advanceTimersByTimeAsync(1000);
  expect(server.saves).toEqual([]);
  expect(server.graph).toBe(graph);
});

it.each([
  { what: "asks before what waits is dropped", goes: false, heldStarts: 3 },
  { what: "drops what waits once told to", goes: true, heldStarts: 1 },
])("applying another start $what", async ({ goes, heldStarts }) => {
  freshServer();
  published(onIssue([study]));
  server.graph = { ...onIssue([study]), trigger: { type: "webhook" } };
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, heldStarts }] };
  using host = confirmHost(goes);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await vi.waitFor(() =>
    expect(host.asked).toEqual([
      `Apply the changes?\nWhat starts it changes: the ${
        heldStarts === 1 ? "1 start that is" : "3 starts that are"
      } waiting will be dropped.`,
    ]),
  );
  if (goes) await vi.waitFor(() => expect(server.version).toBe(2));
  else {
    await expect.element(screen.getByRole("button", { name: "Apply the changes" })).toBeEnabled();
    expect(server.version).toBe(1);
  }
});

const losing = (starts: number): AutomationPublishLoss => ({
  starts,
  deletesAddress: false,
  isMoreUnread: false,
});
const WAITING_3 =
  "Apply the changes?\n3 starts are waiting: they will be dropped and will never go.";
/** Its draft starts on something else; the list on screen knows of nothing that waits. */
const startsElsewhere = (loss: AutomationPublishLoss) => {
  freshServer();
  published(onIssue([study]));
  server.graph = { ...onIssue([study]), trigger: { type: "webhook" } };
  server.loss = loss;
  server.list = { automations: [] };
};
const applyIn = (screen: Screen) => screen.getByRole("button", { name: "Apply the changes" });

it("asks with what the server counts, whatever the list knows, and Cancel changes nothing", async () => {
  startsElsewhere(losing(3));
  await using screen = await render(editor());
  {
    using host = confirmHost(false);
    await userEvent.click(applyIn(screen));
    await vi.waitFor(() => expect(host.asked).toEqual([WAITING_3]));
    await expect.element(applyIn(screen)).toBeEnabled();
    expect(server.agreed).toEqual([]);
    expect(server.version).toBe(1);
    expect(server.graph.trigger).toEqual({ type: "webhook" });
  }
  using _yes = confirmHost(true);
  await userEvent.click(applyIn(screen));
  await vi.waitFor(() => expect(server.version).toBe(2));
  expect(server.agreed).toEqual([losing(3)]);
});

it("shows that it works while the server takes its time to apply, then no more", async () => {
  startsElsewhere(losing(0));
  const slow = Promise.withResolvers<void>();
  server.publishHeld = slow.promise;
  await using screen = await render(editor());
  await expect.element(applyIn(screen)).toBeEnabled();
  const working = screen.getByRole("button", { name: "Loading Apply the changes" });
  await expect.element(working).not.toBeInTheDocument();
  await userEvent.click(applyIn(screen));
  await expect.element(working).toBeDisabled();
  slow.resolve();
  await vi.waitFor(() => expect(server.version).toBe(2));
  await expect.element(working).not.toBeInTheDocument();
});

it("asks nothing when nothing waits", async () => {
  startsElsewhere(losing(0));
  using host = confirmHost(false);
  await using screen = await render(editor());
  await userEvent.click(applyIn(screen));
  await vi.waitFor(() => expect(server.version).toBe(2));
  expect(host.asked).toEqual([]);
});

it("asks all the same when what it gives up could not be counted before", async () => {
  startsElsewhere(losing(3));
  server.readsLoss = false;
  using host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(applyIn(screen));
  await vi.waitFor(() => expect(server.version).toBe(2));
  expect(host.asked).toEqual([WAITING_3]);
  expect(server.agreed).toEqual([losing(0), losing(3)]);
});

it("counts for what is on screen, sent first", async () => {
  startsElsewhere(losing(3));
  server.graph = onIssue([study]);
  server.projects = projectsOf("p", "q");
  server.services = { p: github, q: github };
  server.published = { ...onIssue([study]), trigger: { type: "webhook" } };
  await using screen = await render(editor());
  await openCard("trigger");
  await userEvent.click(screen.getByRole("combobox", { name: "Project" }));
  await userEvent.click(page.getByRole("option", { name: "Project q" }));
  using _no = confirmHost(false);
  await userEvent.click(applyIn(screen));
  await vi.waitFor(() => expect(server.counted).toHaveLength(1));
  expect(server.counted[0]).toMatchObject({ project: "q" });
});

it("once applied, no longer tells of the starts it gave up, however late the list is", async () => {
  startsElsewhere(losing(3));
  server.enabled = false;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, heldStarts: 3 }] };
  using _yes = confirmHost(true);
  await using screen = await render(editor());
  await expect.element(screen.getByText(/3 starts are waiting/)).toBeVisible();
  server.updatedAt = "2026-12-20T10:00:00.000Z";
  await userEvent.click(applyIn(screen));
  await vi.waitFor(() => expect(server.version).toBe(2));
  await expect.element(screen.getByText(/3 starts are waiting/)).not.toBeInTheDocument();
});

const NOTHING_STARTS = "What came in meanwhile will start nothing.";
const UPDATE_FIRST =
  "If the Yunoo it runs on is not up to date, update it first: that may be enough.";
/** What is told each time a version nobody can read is replaced. */
const REPLACED = `${UPDATE_FIRST}\nThe version that was running can no longer be read. The draft on screen takes its place: it may hold changes you have not published yet.`;
const unreadable = () => {
  freshServer();
  server.projects = projectsOf("p", "q");
  server.services = { p: github, q: github };
  published(onIssue([study]));
  server.published = null;
  server.enabled = false;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  return {
    ...summary,
    heldStarts: 3,
    cannotStart: "publish",
    publishGivesUp: true,
    publishKeepsHeld: true,
  };
};
const anotherProject = async (screen: Screen) => {
  await openCard("trigger");
  await userEvent.click(screen.getByRole("combobox", { name: "Project" }));
  await userEvent.click(page.getByRole("option", { name: "Project q" }));
  await vi.waitFor(() => expect(server.graph.trigger).toMatchObject({ project: "q" }));
};

it("published over a version nobody can read, asks before what waits is dropped", async () => {
  const listed = unreadable();
  server.list = { automations: [listed] };
  await using screen = await render(editor());
  await expect.element(screen.getByText(/can still go/)).toBeVisible();
  await anotherProject(screen);
  // The list still tells of the draft as it was: these starts can no longer go.
  await expect.element(screen.getByText(/will start nothing/)).toBeVisible();
  await expect.element(screen.getByText(/can still go/)).not.toBeInTheDocument();
  const publish = screen.getByRole("button", { name: "Publish", exact: true });
  {
    using host = confirmHost(false);
    await userEvent.click(publish);
    await vi.waitFor(() =>
      expect(host.asked).toEqual([`Publish it again?\n${REPLACED}\n${NOTHING_STARTS}`]),
    );
    expect(host.buttons).toEqual(["Publish"]);
    await expect.element(publish).toBeEnabled();
    expect(server.version).toBe(1);
  }
  using _yes = confirmHost(true);
  await userEvent.click(publish);
  await vi.waitFor(() => expect(server.version).toBe(2));
});

it("follows the list once it tells of the draft with its new start", async () => {
  const listed = unreadable();
  server.list = { automations: [listed] };
  await using screen = await render(editor());
  await anotherProject(screen);
  await expect.element(screen.getByText(/will start nothing/)).toBeVisible();
  // Told of the new draft, which gives up nothing: the one it was compared with is this one.
  const { publishGivesUp: _gives, publishKeepsHeld: _keeps, ...told } = listed;
  server.list = { automations: [{ ...told, heldStarts: 0, updatedAt: server.updatedAt }] };
  await openCard("study");
  await expect.element(screen.getByText(/will start nothing/)).not.toBeInTheDocument();
  // Nothing is dropped, but a version a newer Yunoo may still read is replaced: asked all the same.
  const publish = screen.getByRole("button", { name: "Publish", exact: true });
  {
    using host = confirmHost(false);
    await userEvent.click(publish);
    await vi.waitFor(() => expect(host.asked).toEqual([`Publish it again?\n${REPLACED}`]));
    await expect.element(publish).toBeEnabled();
    expect(server.version).toBe(1);
  }
  using _yes = confirmHost(true);
  await userEvent.click(publish);
  await vi.waitFor(() => expect(server.version).toBe(2));
});

it.each([
  { version: "cannot be read", running: null, told: true },
  { version: "can be read", running: onIssue([]), told: false },
])("deleted when its version $version, says whether an update may be enough", async (each) => {
  freshServer();
  published(onIssue([]));
  server.published = each.running;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [summary] };
  await using screen = await render(editor());
  using host = confirmHost(false);
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Delete" }));
  await vi.waitFor(() => expect(host.asked).toHaveLength(1));
  expect(host.asked[0]?.includes(UPDATE_FIRST)).toBe(each.told);
});

it("on again but unable to start, still says how many starts wait", async () => {
  server.list = { automations: [{ ...unreadable(), enabled: true }] };
  server.enabled = true;
  await using screen = await render(editor());
  await expect
    .element(
      screen.getByText(
        /^This automation cannot start: .*update it first: that may be enough\. 3 starts are waiting\./,
      ),
    )
    .toBeVisible();
});

it("applying steps alone asks nothing: what waits still starts", async () => {
  freshServer();
  published(onIssue([study]));
  server.graph = onIssue([{ ...study, title: "Look at it" }]);
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, heldStarts: 3 }] };
  using host = confirmHost(false);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await vi.waitFor(() => expect(server.version).toBe(2));
  expect(host.asked).toEqual([]);
});

it("follows the pause its server made while it is open", async () => {
  freshServer();
  published(onIssue([]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [summary] };
  await using screen = await render(editor());
  await expect.element(screen.getByRole("button", { name: "Active" })).toBeVisible();
  server.list = { automations: [{ ...summary, enabled: false, heldStarts: 1 }] };
  await userEvent.click(screen.getByRole("region").getByRole("button").first());
  await expect.element(screen.getByRole("button", { name: "Paused" })).toBeVisible();
  await expect
    .element(screen.getByText("Too many starts in an hour: it was paused. 1 start is waiting."))
    .toBeVisible();
});

it.each([
  [
    "reads the rest later",
    onIssue([]),
    "Too many starts in an hour: it was paused. 200 starts are waiting, which is the most it keeps. The rest will be read once there is room.",
  ],
  [
    "refuses the calls after",
    { ...onIssue([]), trigger: { type: "webhook" } },
    "Too many starts in an hour: it was paused. 200 starts are waiting.",
  ],
] as const)("paused with as many starts as it keeps, %s", async (_, graph, said) => {
  freshServer();
  published(graph);
  server.enabled = false;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, heldStarts: 200, heldFull: true }] };
  await using screen = await render(editor());
  await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
});

it("does not take a run cancelled before its turn for the last one", async () => {
  freshServer();
  server.bots = [bot("hugo", "Hugo")];
  published(onIssue([study]));
  const ran = botRan("completed");
  server.runDetail = { ...ran, run: { ...ran.run, status: "cancelled" } };
  await using screen = await render(editor());
  await expect
    .element(screen.getByRole("button", { name: /^Hugo studies the issue/ }))
    .toBeVisible();
  await expect.element(screen.getByText(/^Ran /)).not.toBeInTheDocument();
});

it.each(["start", "drop"] as const)(
  "paused for starting too often, asks whether to %s what waited",
  async (held) => {
    freshServer();
    published(onIssue([]));
    server.enabled = false;
    const { draft: _draft, published: _published, services: _services, ...summary } = automation();
    server.list = { automations: [{ ...summary, heldStarts: 3 }] };
    await using screen = await render(editor());
    await expect
      .element(screen.getByText("Too many starts in an hour: it was paused. 3 starts are waiting."))
      .toBeVisible();
    await userEvent.click(
      screen.getByRole("button", {
        name: held === "start" ? "Turn it on and start them" : "Turn it on without them",
      }),
    );
    await vi.waitFor(() => expect(server.heldAsked).toEqual([held]));
  },
);

it.each([
  [
    "today",
    180,
    { perHour: 20, lastAt: new Date(2026, 11, 25, 17, 51).toISOString() },
    "180 starts are waiting. They go a few at a time, 20 an hour at most. Expected to finish around 6 PM.",
  ],
  [
    "tomorrow",
    200,
    { perHour: 20, lastAt: new Date(2026, 11, 26, 3, 14).toISOString() },
    "200 starts are waiting. They go a few at a time, 20 an hour at most. Expected to finish tomorrow around 3:15 AM.",
  ],
  [
    "at a time nothing tells",
    25,
    { perHour: 20 },
    "25 starts are waiting. They go a few at a time, 20 an hour at most.",
  ],
  [
    "once others leave it room",
    25,
    { perHour: 20, machineFull: 60 },
    "25 starts are waiting. They go a few at a time, 20 an hour at most. Your automations with a bot started 60 times in the last hour, the most allowed: this one waits for room.",
  ],
  ["with one left", 1, { perHour: 20 }, "1 start is waiting."],
  ["at no counted pace", 2, undefined, "2 starts are waiting."],
])("on again, says what it still has to start, done %s", async (_, heldStarts, releasing, said) => {
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.setSystemTime(new Date(2026, 11, 25, 14, 0));
  freshServer();
  published(onIssue([]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = {
    automations: [{ ...summary, heldStarts, ...(releasing === undefined ? {} : { releasing }) }],
  };
  await using screen = await render(editor());
  await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/it was paused/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Pause it" }));
  await vi.waitFor(() => expect(server.enabled).toBe(false));
});

const TURNS = "20 runs are waiting their turn, which is the most it keeps.";
const BLOCKED = "21 runs are blocked by an error, which is the most it keeps.";
const MIXED = "20 runs are waiting, which is the most it keeps.";
const KEPT = "200 starts are waiting, which is the most it keeps.";
const PACE = "They go a few at a time, 20 an hour at most.";
const LATER = "The rest will be read once there is room.";
const lastAt = new Date(2026, 11, 25, 17, 51).toISOString();
it.each<[string, Partial<AutomationSummary>]>([
  [`${TURNS} ${LATER}`, { trigger: "issueOpened", queueFull: { count: 20, by: "turn" } }],
  [`${MIXED} ${LATER}`, { trigger: "issueChanged", queueFull: { count: 20, by: "mixed" } }],
  [
    `${BLOCKED} The rest will be read once one of them finishes, or once you stop one.`,
    { trigger: "pullRequestOpened", queueFull: { count: 21, by: "blocked" } },
  ],
  // A call or a time that finds no room is not read again.
  [TURNS, { trigger: "webhook", queueFull: { count: 20, by: "turn" } }],
  [MIXED, { trigger: "interval", queueFull: { count: 20, by: "mixed" } }],
  [BLOCKED, { trigger: "time", queueFull: { count: 21, by: "blocked" } }],
  [
    `${KEPT} ${PACE} ${LATER}`,
    {
      trigger: "issueOpened",
      heldStarts: 200,
      heldFull: true,
      releasing: { perHour: 20, lastAt },
    },
  ],
  [
    `${KEPT} ${PACE} Expected to finish around 6 PM.`,
    { trigger: "webhook", heldStarts: 200, heldFull: true, releasing: { perHour: 20, lastAt } },
  ],
])("on with no room left, says %s", async (said, extra) => {
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.setSystemTime(new Date(2026, 11, 25, 14, 0));
  freshServer();
  published(onIssue([]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, ...extra }] };
  await using screen = await render(editor());
  await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
});

it("opens the history from the runs an error blocks, and offers it for no other", async () => {
  freshServer();
  published(onIssue([]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  const open = (by: string) => {
    server.list = { automations: [{ ...summary, queueFull: { count: 21, by } }] };
    return render(editor());
  };
  {
    await using screen = await open("turn");
    await expect.element(screen.getByText(/^21 runs are waiting their turn/)).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "See the history" }))
      .not.toBeInTheDocument();
  }
  await using screen = await open("blocked");
  await userEvent.click(screen.getByRole("button", { name: "See the history" }));
  await expect.element(screen.getByRole("complementary", { name: "History" })).toBeVisible();
});

it("says what it did before when its server predates what fills it", async () => {
  freshServer();
  published(onIssue([]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  const older = { trigger: "issueOpened", heldStarts: 200, releasing: { perHour: 20 } };
  server.list = { automations: [{ ...summary, ...older }] };
  await using screen = await render(editor());
  await expect
    .element(screen.getByText(`200 starts are waiting. ${PACE}`, { exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText(/the most it keeps/)).not.toBeInTheDocument();
});

const FAILED = "It is on, but its last run stopped: a step failed.";
const held = { heldStarts: 200, releasing: { perHour: 20 } };
const full = { ...held, heldFull: true };
const queued = { ...full, queueFull: { count: 20, by: "turn" } };
it.each<[string, Partial<AutomationSummary>]>([
  [
    "This automation cannot start. Publish it again to put it back to work. 200 starts are waiting.",
    { ...queued, cannotStart: "publish" },
  ],
  [
    "Its account is not connected: it cannot see what it watches.",
    { ...queued, problem: "disconnected" },
  ],
  // They fill it: what makes room is said, not that it is full.
  [
    "2 runs are stuck: the older version they follow can no longer run. Meanwhile, new runs wait.",
    { ...queued, stuckRuns: { runIds: ["r1", "r2"], holds: "queue" } },
  ],
  // Full, it no longer reads: that the service did not answer is what it saw before.
  [TURNS, { ...queued, problem: "unavailable" }],
  [`${KEPT} ${PACE}`, { ...full, problem: "unavailable" }],
  [
    "It cannot see what it watches for now: the service is not answering.",
    { ...held, problem: "unavailable" },
  ],
  [FAILED, held],
])("says one thing at a time at the top: %s", async (said, extra) => {
  freshServer();
  published(onIssue([]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  const lastRun = { status: "stopped", startedAt: summary.createdAt, endedAt: null, detail: null };
  server.list = { automations: [{ ...summary, lastRun, ...extra }] } as AutomationListResult;
  await using screen = await render(editor());
  await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
  for (const other of [TURNS, "200 starts are waiting", FAILED, "cannot see what it watches"]) {
    if (!said.includes(other))
      await expect.element(screen.getByText(other)).not.toBeInTheDocument();
  }
});

it("tells of a run stuck on an older version while paused too, and stops it once asked", async () => {
  freshServer();
  published(onIssue([]));
  server.enabled = false;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = {
    automations: [{ ...summary, stuckRuns: { runIds: ["r1"], holds: "skip" } }],
  };
  const ran = ranOn("2026-12-24T11:57:01.000Z");
  server.runDetail = { ...ran, run: { ...ran.run, runId: "r1", status: "running", endedAt: null } };
  await using screen = await render(editor());
  await expect
    .element(
      screen.getByText("1 run is stuck: the older version it follows can no longer run.", {
        exact: true,
      }),
    )
    .toBeVisible();
  const banner = screen.getByRole("status").filter({ hasText: "is stuck" });
  await expect.element(banner.getByRole("link", { name: "See the run" })).toBeVisible();
  const stop = banner.getByRole("button", { name: "Stop", exact: true });
  {
    using host = confirmHost(false);
    await userEvent.click(stop);
    await vi.waitFor(() => expect(host.asked).toHaveLength(1));
    await expect.element(stop).toBeEnabled();
    expect(server.stopped).toEqual([]);
  }
  using _yes = confirmHost(true);
  server.staysThere = true;
  await userEvent.click(stop);
  await expect.element(screen.getByText(/^No answer came/)).toBeVisible();
  server.staysThere = false;
  await userEvent.click(stop);
  await expect.element(stop).not.toBeInTheDocument();
  expect(server.stopped).toEqual([{ runId: "r1" }]);
});

it("paused by a person while it caught up, does not blame too many starts", async () => {
  freshServer();
  published(onIssue([]));
  server.enabled = false;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, heldStarts: 25, pausedByPerson: true }] };
  await using screen = await render(editor());
  await expect
    .element(screen.getByText("It is paused. 25 starts are waiting.", { exact: true }))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Turn it on and start them" }));
  await vi.waitFor(() => expect(server.heldAsked).toEqual(["start"]));
});

it("offers to publish again one that cannot start, and says so once it can", async () => {
  freshServer();
  published(onIssue([]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, cannotStart: "publish" }] };
  await using screen = await render(editor());
  const said = screen.getByText(
    "This automation cannot start. Publish it again to put it back to work.",
  );
  await expect.element(said).toBeVisible();
  const before = automation().publishedVersion ?? 0;
  server.list = { automations: [summary] };
  await userEvent.click(screen.getByRole("button", { name: "Publish", exact: true }));
  await vi.waitFor(() => expect(automation().publishedVersion).toBe(before + 1));
  await expect.element(said).not.toBeInTheDocument();
});

it("promises no start to one that is paused, and says what publishing gives up", async () => {
  freshServer();
  published(onIssue([]));
  server.enabled = false;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = {
    automations: [{ ...summary, cannotStart: "publish", publishGivesUp: true }],
  };
  await using screen = await render(editor());
  await expect
    .element(
      screen.getByText(
        "This automation cannot start, even turned on, until you publish it again. What came in meanwhile will start nothing.",
      ),
    )
    .toBeVisible();
});

it("says the starts a pause kept can still go, though the rest starts nothing", async () => {
  freshServer();
  published(onIssue([]));
  server.enabled = false;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = {
    automations: [
      {
        ...summary,
        cannotStart: "publish",
        publishGivesUp: true,
        publishKeepsHeld: true,
        heldStarts: 3,
      },
    ],
  };
  await using screen = await render(editor());
  await expect
    .element(
      screen.getByText(
        "This automation cannot start, even turned on, until you publish it again. Of what came in meanwhile, only the starts already waiting can still go.",
      ),
    )
    .toBeVisible();
  await expect.element(screen.getByText(/will start nothing/)).not.toBeInTheDocument();
});

it.each([
  {
    why: "the running version cannot be read",
    running: null,
    // The update first: it may be all there is to do.
    said: /^This automation cannot start: .*can no longer be read\. If .*update it first.*Otherwise, publish it again: the draft on screen/,
  },
  {
    why: "the draft was changed since",
    running: onIssue([]),
    said: /Publish it again to put it back to work\..*Your changes that are not applied yet will be published too\./,
  },
])("says before publishing again that it takes the changes along: $why", async (each) => {
  freshServer();
  published(onIssue([]));
  server.graph = onIssue([study]);
  server.published = each.running;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, cannotStart: "publish" }] };
  await using screen = await render(editor());
  await expect.element(screen.getByText(each.said)).toBeVisible();
});

const unread = (extra: Partial<AutomationSummary> = {}) => {
  freshServer();
  published(onIssue([]));
  server.isUnreadable = true;
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, ...extra }] };
};

it("nobody can read it: says why, and deletes it once its owner knows what goes with it", async () => {
  unread({
    cannotStart: "unreadable",
    heldStarts: 2,
    // The last is over: one before it can still go on.
    lastRun: {
      status: "completed",
      startedAt: "2026-12-20T09:00:00.000Z",
      endedAt: "2026-12-20T09:01:00.000Z",
      detail: null,
    },
  });
  server.staysThere = true;
  await using screen = await render(editor());
  await expect
    .element(screen.getByText(/^Its steps can no longer be read.*update it first/))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  const remove = screen.getByRole("button", { name: "Delete" });
  {
    using host = confirmHost(false);
    await userEvent.click(remove);
    await vi.waitFor(() => expect(host.asked).toHaveLength(1));
    expect(host.asked[0]?.split("\n")[1]).toBe(
      "Its steps, its settings and its history will be gone. Any run still going on stops now. 2 starts are waiting: they will be dropped and will never go. This cannot be undone.",
    );
    expect(host.asked[0]?.split("\n")[2]).toBe(UPDATE_FIRST);
    await expect.element(remove).toBeEnabled();
    expect(server.deletedIds).toEqual([]);
  }
  using _yes = confirmHost(true);
  await userEvent.click(remove);
  await expect.element(screen.getByText("It could not be deleted.")).toBeVisible();
  expect(server.listAsked).toBe(0);
  server.staysThere = false;
  await userEvent.click(remove);
  await vi.waitFor(() => expect(server.deletedIds).toEqual(["a1"]));
  await vi.waitFor(() => expect(server.listAsked).toBe(1));
});

it("only its draft cannot be read: says that it still runs, or that it is paused", async () => {
  unread({ enabled: true });
  {
    await using screen = await render(editor());
    await expect.element(screen.getByText(/It still runs as you last applied it/)).toBeVisible();
    await expect.element(screen.getByText(/cannot start/)).not.toBeInTheDocument();
  }
  unread({ enabled: false });
  await using screen = await render(editor());
  await expect.element(screen.getByText(/It is paused\./)).toBeVisible();
});

it("only its draft cannot be read: starts again from the published version, once asked", async () => {
  unread({ enabled: true });
  server.canRestart = true;
  await using screen = await render(editor());
  const restart = screen.getByRole("button", {
    name: "Start again from the version you last applied",
  });
  await expect.element(restart).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Delete" })).toBeVisible();
  {
    using host = confirmHost(false);
    await userEvent.click(restart);
    await vi.waitFor(() =>
      expect(host.asked).toEqual([
        `Start “Rapport du lundi” again from the version you last applied?\nThe changes you were making to it are replaced and cannot be had back. The version you last applied does not change.\n${UPDATE_FIRST}`,
      ]),
    );
    expect(host.buttons).toEqual(["Start again"]);
    await expect.element(restart).toBeEnabled();
    expect(server.isUnreadable).toBe(true);
  }
  using _yes = confirmHost(true);
  server.staysThere = true;
  await userEvent.click(restart);
  await expect.element(screen.getByText(/^It could not be started again/)).toBeVisible();
  server.staysThere = false;
  await userEvent.click(restart);
  // The editor opens on it, with nothing left to apply.
  await expect.element(screen.getByText("Rapport du lundi")).toBeVisible();
  await expect.element(restart).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Apply the changes" }))
    .not.toBeInTheDocument();
});

it("its draft cannot be read and its version would break: says that it cannot start either", async () => {
  unread({ enabled: true, cannotStart: "unreadable" });
  server.canRestart = true;
  await using screen = await render(editor());
  await expect.element(screen.getByText(/It cannot start either\./)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Start again/ })).toBeVisible();
});

it("nothing can be read: offers no version to start again from", async () => {
  unread({ cannotStart: "unreadable" });
  await using screen = await render(editor());
  await expect.element(screen.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /^Start again/ }))
    .not.toBeInTheDocument();
});

it("asks to change one that would break again, and says when all are stopped", async () => {
  freshServer();
  published(onIssue([]));
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  server.list = { automations: [{ ...summary, cannotStart: "change" }], stopped: true };
  await using screen = await render(editor());
  await expect
    .element(
      screen.getByText(
        "This automation cannot start. Change its steps, then publish it to put it back to work.",
      ),
    )
    .toBeVisible();
  await expect
    .element(screen.getByText("Automations are stopped for now. Yunoo tries again by itself."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Publish", exact: true }))
    .not.toBeInTheDocument();
});

it("shows the history in place of a step's settings, and a step in place of the history", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  await using _window = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  freshServer();
  server.graph = toldAndSaid();
  await using screen = await render(editor());
  const history = screen.getByRole("complementary", { name: "History" });
  const settings = screen.getByRole("complementary", { name: "Settings of the step" });
  const start = screen.getByRole("region").getByRole("button").first();
  await userEvent.click(start);
  await expect.element(settings).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  await expect.element(history).toBeVisible();
  await expect.element(settings).not.toBeInTheDocument();
  await userEvent.click(start);
  await expect.element(settings).toBeVisible();
  await expect.element(history).not.toBeInTheDocument();
});

it.each([
  [{ code: "running" }, "A run is still going on: nothing was written"],
  [{ code: "queueFull" }, "Too many runs already wait their turn: nothing was written"],
  [
    { trouble: "unavailable" as const, service: "linear" },
    "Linear could not be read: nothing was written",
  ],
])("says why it did not run for real, and keeps the try: %o", async (why, told) => {
  freshServer();
  published(toldAndSaid());
  server.trial = twoIssues;
  server.runFails = new AutomationRunError({ problem: "Not now.", ...why });
  using _host = confirmHost(true);
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Try", exact: true }));
  const forReal = screen.getByRole("button", { name: "Do it for real" });
  await userEvent.click(forReal);
  await expect.element(screen.getByText(told, { exact: false })).toBeVisible();
  await userEvent.click(forReal);
  await vi.waitFor(() => expect(server.ran).toEqual(["try-1", "try-1"]));
});

const TASK_PROMPT = {
  id: "prompt",
  title: "",
  type: "prompt",
  prompt: "Write the weekly report.",
  threadTitle: "Weekly report",
  project: "p",
  threadMode: "continue",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
} as const satisfies AutomationGraph["steps"][number];
type TaskPrompt = Extract<AutomationGraph["steps"][number], { type: "prompt" }>;
const EVERY_HOUR = { type: "interval", everyMs: 3_600_000 };
/** The automation of a scheduled task, as it runs, with its task in the settings. */
const heldTask = (
  given: {
    readonly schedule?: Extract<AutomationGraph["trigger"], { type: "scheduledTask" }>["schedule"];
    readonly prompt?: Partial<TaskPrompt>;
    readonly threadId?: string;
    readonly waitingCalls?: number;
  } = {},
) => {
  freshServer();
  published({
    trigger: { type: "scheduledTask", schedule: given.schedule ?? EVERY_HOUR },
    steps: [{ ...TASK_PROMPT, ...given.prompt }],
    links: [{ from: "trigger", to: "prompt" }],
  });
  server.projects = ["p", "q"].map(
    (id) =>
      ({
        id: ProjectId.make(id),
        environmentId: "mac",
        title: `Project ${id}`,
        workspaceRoot: `/work/${id}`,
      }) as EnvironmentProject,
  );
  const task = ScheduledTaskId.make("task");
  const { draft: _draft, published: _published, services: _services, ...summary } = automation();
  const { waitingCalls } = given;
  server.list = {
    automations: [{ ...summary, task, ...(waitingCalls === undefined ? {} : { waitingCalls }) }],
  };
  server.tasks = [
    {
      id: task,
      projectId: "p",
      threadId: given.threadId === undefined ? null : ThreadId.make(given.threadId),
      workspaceStrategy: given.prompt?.workspaceStrategy ?? TASK_PROMPT.workspaceStrategy,
    } as ScheduledTask,
  ];
};
const scheduleNow = () =>
  server.graph.trigger?.type === "scheduledTask" ? server.graph.trigger.schedule : undefined;
const promptNow = () => server.graph.steps.find((each) => each.type === "prompt");
const choose = async (label: string, option: string) => {
  await userEvent.click(page.getByRole("combobox", { name: label }));
  await userEvent.click(page.getByRole("option", { name: option, exact: true }));
};

it("changes when a scheduled task runs, and gives back the schedule that runs", async () => {
  heldTask({ schedule: { type: "fixed_time", timeOfDay: "9:05", weekdays: [1] } });
  await using screen = await render(editor());
  await openCard("trigger");
  const time = screen.getByLabelText("At");
  await expect.element(time).toHaveValue("09:05");
  await expect.element(screen.getByText(/^On its server's clock/)).toBeVisible();
  await userEvent.fill(time, "18:30");
  await userEvent.click(screen.getByRole("button", { name: "Tue" }));
  await vi.waitFor(() =>
    expect(scheduleNow()).toEqual({ type: "fixed_time", timeOfDay: "18:30", weekdays: [1, 2] }),
  );
  // An address is given in the settings only.
  await userEvent.click(screen.getByRole("combobox", { name: "What starts it" }));
  await expect.element(screen.getByRole("option", { name: "Over and over" })).toBeVisible();
  await expect
    .element(screen.getByRole("option", { name: "When a service calls it" }))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("option", { name: "Over and over" }));
  await userEvent.fill(screen.getByLabelText("Every so many minutes"), "30");
  await vi.waitFor(() => expect(scheduleNow()).toEqual({ type: "interval", everyMs: 1_800_000 }));
  await choose("What starts it", "Once");
  await userEvent.fill(screen.getByLabelText("Date and time"), "2027-01-04T08:00");
  await vi.waitFor(() =>
    expect(scheduleNow()).toEqual({
      type: "once",
      runAt: new Date("2027-01-04T08:00").toISOString(),
    }),
  );
  await choose("What starts it", "At a time");
  await vi.waitFor(() =>
    expect(scheduleNow()).toEqual({ type: "fixed_time", timeOfDay: "9:05", weekdays: [1] }),
  );
});

it("changes what a scheduled task sends, where, and what it may do", async () => {
  heldTask({ prompt: { workspaceStrategy: { type: "worktree", baseRef: "release" } } });
  await using screen = await render(editor());
  await expect.element(screen.getByRole("button", { name: /Full access/ })).toBeVisible();
  await openCard("prompt");
  // Emptied to write another, the rest stays to be changed.
  const prompt = screen.getByRole("textbox", { name: "Prompt" });
  await userEvent.clear(prompt);
  await expect.element(screen.getByRole("combobox", { name: "Permissions" })).toBeVisible();
  await userEvent.fill(prompt, "Write it in French.");
  await choose("Permissions", "Auto-accept edits");
  await expect
    .element(screen.getByRole("button", { name: /^Weekly report/ }))
    .not.toHaveTextContent("Full access");
  await choose("Thread", "New thread each run");
  await choose("Project", "Project q");
  await vi.waitFor(() =>
    expect(promptNow()).toEqual({
      ...TASK_PROMPT,
      prompt: "Write it in French.",
      runtimeMode: "auto-accept-edits",
      threadMode: "new_thread",
      project: "q",
      // From the usual branch of the new project, not the old one's.
      workspaceStrategy: { type: "worktree", baseRef: "trunk", startFromOrigin: true },
    }),
  );
});

const RELEASE = { type: "worktree", baseRef: "release" } as const;
const applyButton = () => page.getByRole("button", { name: "Apply the changes" });

it("applies a new project once its branch is read, with what is typed meanwhile", async () => {
  heldTask({ prompt: { workspaceStrategy: RELEASE } });
  const read = Promise.withResolvers<void>();
  server.branchesHeld = read.promise;
  await using screen = await render(editor());
  await openCard("prompt");
  await choose("Project", "Project q");
  await userEvent.fill(screen.getByRole("textbox", { name: "Prompt" }), "Typed since.");
  const project = screen.getByRole("combobox", { name: "Project" });
  await expect.element(project).toHaveTextContent("Project q");
  await expect.element(project).toBeDisabled();
  await expect.element(applyButton()).toBeDisabled();
  // Not saved with a branch nobody read, whatever happens to the page.
  await vi.waitFor(() => expect(promptNow()).toMatchObject({ prompt: "Typed since." }));
  expect(promptNow()).toMatchObject({ project: "p", workspaceStrategy: RELEASE });
  await openCard("trigger");
  read.resolve();
  await userEvent.click(applyButton());
  await vi.waitFor(() => expect(server.version).toBe(2));
  expect(server.branchesOf).toEqual(["/work/q"]);
  expect(server.published?.steps[0]).toMatchObject({
    project: "q",
    prompt: "Typed since.",
    workspaceStrategy: { type: "worktree", baseRef: "trunk", startFromOrigin: true },
  });
});

it("left while the branch of its new project is read, a task is moved all the same", async () => {
  heldTask({ prompt: { workspaceStrategy: RELEASE } });
  const read = Promise.withResolvers<void>();
  server.branchesHeld = read.promise;
  await using screen = await render(editor());
  await openCard("prompt");
  await choose("Project", "Project q");
  await leave();
  read.resolve();
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations"));
  expect(promptNow()).toMatchObject({
    project: "q",
    workspaceStrategy: { type: "worktree", baseRef: "trunk" },
  });
});

// The keys, as the panel covers the buttons on a screen as small as this one.
const pressUndo = () => userEvent.keyboard("{Control>}z{/Control}");
const pressRedo = () => userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");

it("undoes nothing while the branch of its new project is read, and all of it after", async () => {
  heldTask({ prompt: { workspaceStrategy: RELEASE } });
  const read = Promise.withResolvers<void>();
  server.branchesHeld = read.promise;
  await using screen = await render(editor());
  await openCard("prompt");
  const prompt = screen.getByRole("textbox", { name: "Prompt" });
  await userEvent.fill(prompt, "Typed first.");
  await choose("Project", "Project q");
  await pressUndo();
  await expect.element(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  read.resolve();
  await vi.waitFor(() =>
    expect(promptNow()).toMatchObject({ project: "q", prompt: "Typed first." }),
  );
  await pressUndo();
  await vi.waitFor(() =>
    expect(promptNow()).toMatchObject({
      project: "p",
      prompt: "Typed first.",
      workspaceStrategy: RELEASE,
    }),
  );
  // Undone, it can be done again, but not while another one is read.
  const again = Promise.withResolvers<void>();
  server.branchesHeld = again.promise;
  await choose("Project", "Project q");
  await expect.element(screen.getByRole("button", { name: "Redo" })).toBeDisabled();
  await pressRedo();
  again.resolve();
  await vi.waitFor(() => expect(promptNow()).toMatchObject({ project: "q" }));
  await pressUndo();
  await vi.waitFor(() => expect(promptNow()).toMatchObject({ project: "p" }));
});

it("never gives the branch of one project to another, undone while it is read", async () => {
  heldTask({ threadId: "thread-1" });
  await using screen = await render(editor());
  await openCard("prompt");
  await choose("Project", "Project q");
  await vi.waitFor(() => expect(promptNow()).toMatchObject({ project: "q" }));
  await choose("Project", "Project p");
  await vi.waitFor(() => expect(promptNow()).toMatchObject({ project: "p" }));
  const read = Promise.withResolvers<void>();
  server.branchesHeld = read.promise;
  server.branches = [{ name: "of-p", isDefault: true }];
  await choose("Thread", "New thread each run");
  await pressUndo();
  read.resolve();
  await userEvent.click(applyButton());
  await vi.waitFor(() => expect(server.version).toBe(2));
  expect(server.branchesOf).toEqual(["/work/q", "/work/p"]);
  expect(server.published?.steps[0]).toMatchObject({
    project: "p",
    threadMode: "new_thread",
    workspaceStrategy: { type: "worktree", baseRef: "of-p" },
  });
  await expect.element(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
});

it("says so when the branch of its new project never comes, and lets the rest be applied", async () => {
  heldTask({ prompt: { workspaceStrategy: RELEASE } });
  server.branchesHeld = new Promise(() => {});
  await using screen = await render(editor());
  await openCard("prompt");
  await userEvent.fill(screen.getByRole("textbox", { name: "Prompt" }), "Typed first.");
  await vi.waitFor(() => expect(promptNow()).toMatchObject({ prompt: "Typed first." }));
  await userEvent.click(screen.getByRole("combobox", { name: "Project" }));
  const option = screen.getByRole("option", { name: "Project q", exact: true }).element();
  {
    using _timers = fakeTimers();
    await act(async () => (option as HTMLElement).click());
    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect((applyButton().element() as HTMLButtonElement).disabled).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
  }
  const said = screen.getByText(/^The main branch of Project q could not be read/);
  await expect.element(said).toBeVisible();
  await expect.element(applyButton()).toBeEnabled();
  // Undone or done again, another canvas is on screen: what was said of the last change goes.
  await pressUndo();
  await expect.element(said).not.toBeInTheDocument();
  await pressRedo();
  await userEvent.click(applyButton());
  await vi.waitFor(() => expect(server.version).toBe(2));
  expect(server.published?.steps[0]).toMatchObject({
    project: "p",
    prompt: "Typed first.",
    workspaceStrategy: RELEASE,
  });
});

it("back in its project with nothing applied, a task has its own branch again", async () => {
  heldTask({ prompt: { workspaceStrategy: RELEASE } });
  await using _screen = await render(editor());
  await openCard("prompt");
  await choose("Project", "Project q");
  await vi.waitFor(() => expect(promptNow()).toMatchObject({ project: "q" }));
  await choose("Project", "Project p");
  await vi.waitFor(() =>
    expect(promptNow()).toMatchObject({ project: "p", workspaceStrategy: RELEASE }),
  );
  await expect.element(applyButton()).not.toBeInTheDocument();
});

it.each([
  { why: "cannot be read", branches: null },
  { why: "do not tell the main one", branches: [{ name: "work", isDefault: false }] },
])("changes nothing, and says so, when the branches of a project $why", async ({ branches }) => {
  heldTask({ prompt: { workspaceStrategy: RELEASE } });
  server.branches = branches;
  await using screen = await render(editor());
  await openCard("prompt");
  await choose("Project", "Project q");
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "The main branch of Project q could not be read, so nothing was changed. Try again, or make this change in Settings.",
    );
  await expect
    .element(screen.getByRole("combobox", { name: "Project" }))
    .toHaveTextContent("Project p");
  await expect.element(applyButton()).not.toBeInTheDocument();
  expect(promptNow()).toMatchObject({ project: "p", workspaceStrategy: RELEASE });
  // Said until something changes.
  await choose("Thread", "New thread each run");
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it.each([
  { key: "Undo", press: () => pressUndo() },
  { key: "Redo", press: () => pressRedo() },
])("$key, with nothing to go back to, takes away what a failed read said", async ({ press }) => {
  heldTask({ prompt: { workspaceStrategy: RELEASE } });
  server.branches = null;
  await using screen = await render(editor());
  await openCard("prompt");
  await choose("Project", "Project q");
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await press();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("in its thread, a task runs as that thread does, until it leaves it", async () => {
  heldTask({ threadId: "thread-1", prompt: { runtimeMode: "approval-required" } });
  server.taskThread = {
    title: "Reports",
    runtimeMode: "full-access",
    modelSelection: { instanceId: "claude", model: "opus" } as never,
  };
  await using screen = await render(editor());
  await expect.element(screen.getByRole("button", { name: /Full access/ })).toBeVisible();
  await openCard("prompt");
  await expect.element(screen.getByText(/^It goes on in this thread/)).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Reports" }))
    .toHaveAttribute("href", expect.stringContaining("/mac/thread-1"));
  await expect.element(screen.getByText("opus")).toBeVisible();
  await expect
    .element(screen.getByRole("combobox", { name: "Permissions" }))
    .not.toBeInTheDocument();
  await choose("Project", "Project q");
  await expect.element(screen.getByText(/^Once applied, it leaves this thread/)).toBeVisible();
  await expect
    .element(screen.getByRole("combobox", { name: "Permissions" }))
    .toHaveTextContent("Supervised");
  await expect.element(screen.getByText("Full access")).not.toBeInTheDocument();
});

it("offers no broader access than the bot of the task has", async () => {
  heldTask({ prompt: { bot: "hugo" } });
  server.bots = [{ ...bot("hugo", "Hugo"), permissions: "auto-accept-edits" }];
  await using screen = await render(editor());
  await openCard("prompt");
  const permissions = screen.getByRole("combobox", { name: "Permissions" });
  await expect.element(permissions).toHaveTextContent("Auto-accept edits");
  await expect.element(screen.getByText("Full access")).not.toBeInTheDocument();
  await userEvent.click(permissions);
  await expect.element(screen.getByRole("option", { name: "Supervised" })).toBeVisible();
  await expect.element(screen.getByRole("option", { name: "Full access" })).not.toBeInTheDocument();
});

// One that goes on in a thread has the permissions of that thread, which this does not read.
it.each([
  { threadMode: "new_thread", isShown: true },
  { threadMode: "continue", isShown: false },
])(
  "only shows a scheduled task of a server that would not check its changes: $threadMode",
  async ({ isShown, threadMode }) => {
    heldTask({ prompt: { threadMode } });
    server.checksTasks = false;
    await using screen = await render(editor());
    await openCard("prompt");
    await expect.element(screen.getByText(/change it in Settings/)).toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: "Prompt" }))
      .toHaveAttribute("contenteditable", "false");
    const access = screen.getByText("Full access");
    if (isShown) await expect.element(access).toBeVisible();
    else await expect.element(access).not.toBeInTheDocument();
  },
);

it.each([
  ["past", "The time it was to run has passed. Choose one to come."],
  ["tooOften", "It can start once a minute at most."],
  ["address", /^Calls start it: give it an address in Settings first/],
])("says why a scheduled task is not applied: %s", async (detail, said) => {
  heldTask();
  server.graph = {
    ...server.graph,
    trigger: { type: "scheduledTask", schedule: { ...EVERY_HOUR, everyMs: 60_000 } },
  };
  server.refuse = [{ code: "taskRefused", step: "trigger", detail, message: "No." }];
  await using screen = await render(editor());
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await openCard("trigger");
  const panel = screen.getByRole("complementary", { name: "Settings of the step" });
  await expect.element(panel.getByText(said)).toBeVisible();
});

it.each([
  { waitingCalls: undefined, dropped: "" },
  {
    waitingCalls: 2,
    dropped: " What starts it changes: the 2 starts that are waiting will be dropped.",
  },
])("says that calls no longer start a task, and drop $waitingCalls", async (given) => {
  heldTask({
    schedule: { type: "webhook", signature: null },
    ...(given.waitingCalls === undefined ? {} : { waitingCalls: given.waitingCalls }),
  });
  using host = confirmHost();
  await using screen = await render(editor());
  await openCard("trigger");
  await expect
    .element(screen.getByRole("link", { name: "Open in Settings" }))
    .toHaveAttribute("href", expect.stringContaining("taskId=task"));
  await choose("What starts it", "Over and over");
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await vi.waitFor(() =>
    expect(host.asked).toEqual([
      `Apply the changes?\nIts address will be deleted: calls to it will no longer start this task.${given.dropped}`,
    ]),
  );
  // Refused there, its address is back as it was.
  await choose("What starts it", "When a service calls it");
  await vi.waitFor(() => expect(scheduleNow()).toEqual({ type: "webhook", signature: null }));
});

it("counts the calls that wait as it asks, not as the list on screen has them", async () => {
  heldTask({ schedule: { type: "webhook", signature: null } });
  const [told] = server.list?.automations ?? [];
  server.listNow = { automations: [{ ...told!, waitingCalls: 3 }] };
  using host = confirmHost();
  await using screen = await render(editor());
  await openCard("trigger");
  await choose("What starts it", "Over and over");
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await vi.waitFor(() => expect(host.asked[0]).toContain("the 3 starts that are waiting"));
});

it("offers no archived project, but the one it has", async () => {
  heldTask();
  server.projects = server.projects.map((project) => ({
    ...project,
    archivedAt: "2026-12-20T09:00:00.000Z",
  }));
  await using screen = await render(editor());
  await openCard("prompt");
  await userEvent.click(screen.getByRole("combobox", { name: "Project" }));
  await expect.element(screen.getByRole("option", { name: "Project p" })).toBeVisible();
  await expect.element(screen.getByRole("option", { name: "Project q" })).not.toBeInTheDocument();
});

it("takes no step out from the keyboard while the history hides which", async () => {
  freshServer();
  server.graph = step({
    steps: [{ id: "tell", title: "Tell me", type: "notify", message: [] }],
    links: [{ from: "trigger", to: "tell" }],
  });
  await using screen = await render(editor());
  await openCard("tell");
  await userEvent.click(screen.getByRole("button", { name: "History" }));
  const card = document.querySelector<HTMLElement>('[data-step="trigger"]');
  act(() => card?.focus());
  await userEvent.keyboard("{Delete}{Backspace}");
  await expect.element(screen.getByRole("button", { name: /^Tell me/ })).toBeVisible();
});

describe("in the new design", () => {
  /** A computer's window: the step chosen shows beside the steps. */
  const wideWindow = async () => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1440, 900);
    return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
  };
  const framed = () => <NewDesignFrame>{editor()}</NewDesignFrame>;

  it("adds a step from the graph, sets it beside, and saves it when left at once", async () => {
    freshServer();
    await using _window = await wideWindow();
    await using screen = await render(framed());
    await expect
      .element(screen.getByRole("heading", { name: "Rename “Rapport du lundi”" }))
      .toBeVisible();
    await addNotify();
    const step = screen.getByRole("region").getByRole("button", { name: /^Inbox/ });
    await expect.element(step).toHaveAttribute("aria-pressed", "true");
    await expect
      .element(screen.getByRole("tab", { name: "Step" }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.fill(nameOfStep(screen), "Prévenir Félix");
    await screen.unmount();
    await vi.waitFor(() => expect(server.graph.steps[0]?.title).toBe("Prévenir Félix"));
  });

  it("writes a brief large, keeps what is typed there, and says when another window changed it", async () => {
    freshServer();
    const text = "_Read_ it.\n* a\n\n\nEnd";
    server.graph = {
      trigger: { type: "manual" },
      steps: [{ id: "do", title: "Fix the links", type: "bot", brief: [{ text }] }],
      links: [{ from: "trigger", to: "do" }],
    };
    await using _window = await wideWindow();
    await using screen = await render(framed());
    await openCard("do");
    const brief = screen.getByRole("textbox", { name: "What it has to do" });
    const settings = screen.getByRole("complementary", { name: "Settings of the step" });
    await userEvent.click(settings.getByRole("button", { name: "Enlarge" }));
    const large = screen.getByRole("region", { name: "The brief, with more room" });
    await expect.element(large.getByRole("textbox")).toHaveFocus();
    await expect.element(large.getByText("Saved")).toBeVisible();
    await userEvent.keyboard("{Control>}{End}{/Control} here");
    await vi.waitFor(() =>
      expect(server.graph.steps[0]).toMatchObject({ brief: [{ text: `${text} here` }] }),
    );
    await userEvent.keyboard("{Escape}");
    await expect.element(large).not.toBeInTheDocument();
    await expect.element(settings.getByRole("textbox", { name: /has to do/ })).toHaveFocus();

    // Saved from another window since: nothing of it is overwritten without a choice.
    const theirs = { ...server.graph, steps: [{ ...server.graph.steps[0]!, title: "Theirs" }] };
    server.graph = theirs;
    server.revision += 1;
    await userEvent.click(brief);
    await userEvent.keyboard("!");
    await expect
      .element(screen.getByText("This automation was changed in another window."))
      .toBeVisible();
    expect(server.graph).toBe(theirs);
  });

  it("stays to read while its server is disconnected, with nothing to press", async () => {
    freshServer();
    server.published = server.graph;
    server.version = 1;
    server.enabled = true;
    await using _window = await wideWindow();
    await using screen = await render(framed());
    const active = screen.getByRole("switch", { name: "Active" });
    const attempt = screen.getByRole("button", { name: "Try", exact: true });
    const more = screen.getByRole("button", { name: "More" });
    const said = screen.getByText("Mac is disconnected. You can act on this once it reconnects.");
    await expect.element(active).toBeEnabled();
    await expect.element(said).not.toBeInTheDocument();

    await act(() => connection.set([]));
    await expect.element(said).toBeVisible();
    await expect.element(screen.getByText("Rapport du lundi")).toBeVisible();
    for (const action of [active, attempt, more]) await expect.element(action).toBeDisabled();

    await act(() => connection.set(["mac" as EnvironmentId]));
    await expect.element(said).not.toBeInTheDocument();
    for (const action of [active, attempt, more]) await expect.element(action).toBeEnabled();
  });

  it("shows both paths of a branch, a wait and a step of a service, each to open", async () => {
    freshServer();
    server.graph = {
      trigger: { type: "manual" },
      steps: [
        { id: "if", title: "Du grès ?", type: "condition", rules: [] },
        { id: "wait", title: "", type: "wait", duration: { amount: 2, unit: "days" } },
        { id: "issue", title: "Commander", type: "issue", action: "comment", project: "p" },
      ],
      links: [
        { from: "trigger", to: "if" },
        { from: "if", to: "wait", branch: "yes" },
        { from: "if", to: "issue", branch: "no" },
      ],
    };
    await using _window = await wideWindow();
    await using screen = await render(framed());
    const graph = screen.getByRole("region");
    await expect.element(graph.getByText("Yes", { exact: true })).toBeVisible();
    await expect.element(graph.getByText("No", { exact: true })).toBeVisible();
    await openCard("wait");
    const settings = screen.getByRole("complementary", { name: "Settings of the step" });
    await expect.element(settings.getByRole("spinbutton")).toHaveValue(2);
    await userEvent.fill(settings.getByRole("spinbutton"), "3");
    await vi.waitFor(() =>
      expect(server.graph.steps[1]).toMatchObject({ duration: { amount: 3, unit: "days" } }),
    );
    await openCard("issue");
    await expect.element(settings.getByRole("heading", { name: "Commander" })).toBeVisible();
    // The history takes the place of the step, and gives it back.
    await userEvent.click(screen.getByRole("tab", { name: "Runs" }));
    await expect.element(settings).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Step" }));
    await expect.element(settings.getByRole("heading", { name: "Commander" })).toBeVisible();
  });
});

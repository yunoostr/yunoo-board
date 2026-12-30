import {
  type AutomationListResult,
  AutomationNotFoundError,
  AutomationId,
  AutomationRunError,
  AutomationStorageError,
  type AutomationRunSource,
  type AutomationStepToFix,
  EnvironmentId,
  WORKFLOW_RUN_CUT_OFF,
  WorkflowMovedOnError,
  type WorkflowRunDetail,
  type WorkflowStep,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentAutomations } from "../../state/automations";

type Reply = AsyncResult.AsyncResult<object | null, Error>;
const { server, stubs } = vi.hoisted(() => ({
  stubs: () => import("./testing/nativeStubs"),
  server: {
    machine: null as EnvironmentAutomations | null,
    source: null as AutomationRunSource | null,
    detail: null as WorkflowRunDetail | null,
    toFix: null as AutomationStepToFix | null,
    failure: null as Error | null,
    /** The runs and the open questions of the live list. */
    live: null as object | null,
    /** The approvals the automation waits on. */
    approvals: [] as ReadonlyArray<object>,
    /** What the server does with what it is sent. */
    does: {} as Record<string, () => Reply | Promise<Reply>>,
    sent: [] as Array<{ readonly what: string; readonly input: object }>,
    alert: vi.fn(),
    refresh: vi.fn(),
    navigate: vi.fn(),
  },
}));

vi.mock("react-native", stubs);
vi.mock("uniwind", stubs);
vi.mock("react-native-safe-area-context", stubs);
vi.mock("../../components/BotFace", stubs);
vi.mock("../../components/ui/AppActivityIndicator", stubs);
vi.mock("../../components/ui/AppBar", stubs);
vi.mock("../../components/ui/AppSymbol", stubs);
vi.mock("../../components/ui/AppText", stubs);
vi.mock("../../components/ui/Button", stubs);
vi.mock("../../components/ui/ScreenScrollView", stubs);
vi.mock("../../components/ui/Dialog", () => ({ alert: server.alert }));
vi.mock("../workflows/WorkflowTimeline", stubs);
vi.mock("../workflows/WorkflowStepCard", async () => ({
  Card: (await stubs()).Card,
  useWorkflowThreadOpener: () => () => null,
}));
vi.mock("./AutomationIcon", () => ({
  serviceName: (kind: string) => (kind === "linear" ? "Linear" : kind),
}));
vi.mock("./AutomationNotices", () => ({
  AutomationsNotListed: ({ machine }: { machine: EnvironmentAutomations }) => <p>{machine.kind}</p>,
}));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenWebLink: vi.fn() }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: vi.fn() },
  useNavigation: () => ({ navigate: server.navigate, dispatch: vi.fn() }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: string) => (atom === "bots" ? [] : true),
}));
vi.mock("../../state/bot-directory", () => ({ botEnvironmentsAtom: "bots" }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "mac", id: "shop", title: "Shop" }],
  useThreadShell: () => null,
}));
vi.mock("../../state/queries", () => ({ useDebouncedValue: (value: string) => value }));
vi.mock("../../state/issues", () => ({ issueEnvironment: { list: () => "issues" } }));
vi.mock("../../state/pull-requests", () => ({ composerPullRequests: { list: () => "prs" } }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    workflowRun: () => "steps",
    workflowsLive: () => "live",
    resumeWorkflowRun: { name: "resume", permissionAtom: () => "may" },
    cancelWorkflowRun: { name: "stop", permissionAtom: () => "may" },
  },
}));
vi.mock("../../state/automation-inbox", () => ({
  automationInbox: { answer: { permissionAtom: () => "may" } },
  useWaitingApprovals: () => server.approvals,
}));
vi.mock("../../state/automations", () => ({
  automationEnvironment: {
    run: () => "run",
    stepToFix: () => "toFix",
    names: () => "names",
    fixItem: { name: "fixItem" },
    fixStep: { name: "fixStep", permissionAtom: () => "may" },
  },
  useEnvironmentAutomations: () => server.machine,
}));
const dataOf = (asked: string | null) => {
  switch (asked) {
    case "run":
      return server.failure === null ? server.source : null;
    case "steps":
      return server.detail;
    case "live":
      return server.live;
    case "toFix":
      return server.toFix;
    case "names":
      return { states: ["Triage", "Todo"], labels: null };
    default:
      return null;
  }
};
vi.mock("../../state/query", () => ({
  ENVIRONMENT_REQUEST_INTERRUPTED: "The connection dropped before this finished.",
  useEnvironmentQuery: (asked: string | null) => {
    const failure = asked === "run" ? server.failure : null;
    return {
      data: dataOf(asked),
      error: failure === null ? null : failure.message,
      failure,
      isPending: false,
      refresh: server.refresh,
    };
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    ({ name }: { readonly name: string }) =>
    async ({ input }: { readonly input: object }) => {
      server.sent.push({ what: name, input });
      return server.does[name]?.() ?? AsyncResult.success(null);
    },
}));

import { AutomationRunScreen } from "./AutomationRunScreen";

const at = (hour: number, minute = 0) => new Date(2026, 11, 26, hour, minute).toISOString();
const PAUSED_AT = at(8, 12);
const URL = "https://linear.app/v/issue/VEL-50";
const issue = [{ ref: { step: "trigger", path: ["url"] } }] as const;
/** As `automations.run` gives it. */
const source: AutomationRunSource = {
  version: 1,
  publishedVersion: 1,
  trigger: { title: "Empty export", displayKey: "VEL-50", url: URL },
  item: { name: "VEL-50", title: "Empty export", url: URL },
  graph: {
    trigger: { type: "issueOpened", project: "shop" },
    steps: [
      {
        id: "say",
        title: "Say thanks",
        type: "issue",
        action: "comment",
        project: "shop",
        issue,
        body: [{ text: "Thanks for " }, { ref: { step: "trigger", path: ["title"] } }],
      },
      {
        id: "move",
        title: "Move it",
        type: "issue",
        action: "setState",
        state: "Next",
        project: "shop",
        issue,
      },
    ],
    links: [
      { from: "trigger", to: "say" },
      { from: "say", to: "move" },
    ],
  },
};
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
  startedAt: at(8, 9),
  endedAt: at(8, 10),
  ...more,
});
const run = (over: Partial<WorkflowRunDetail["run"]> = {}): WorkflowRunDetail["run"] => ({
  runId: "run-1",
  workflow: "automation:a-1",
  version: 1,
  title: "Sort issues",
  status: "paused",
  detail: null,
  result: null,
  pauses: 1,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: at(8, 9),
  updatedAt: PAUSED_AT,
  endedAt: null,
  ...over,
});
/** Stopped as its state is gone: the server lets it be corrected. */
const stateGone: WorkflowRunDetail = {
  run: run(),
  references: [],
  steps: [
    step("say"),
    step("move", {
      status: "failed",
      failure: { code: "missingState", service: "linear", fixable: true },
    }),
  ],
};
/** Stopped with no answer from the service: the comment may be there already. */
const unsure: WorkflowRunDetail = {
  run: run(),
  references: [],
  steps: [
    step("say", {
      status: "failed",
      failure: {
        code: "unavailable",
        service: "linear",
        unsure: true,
        skippable: true,
        writes: "Thanks for Empty export",
      },
    }),
  ],
};
const list: AutomationListResult = {
  services: {},
  automations: [
    {
      id: AutomationId.make("a-1"),
      name: "Sort issues",
      enabled: true,
      publishedVersion: 1,
      createdAt: at(1),
      updatedAt: at(1),
      lastRun: null,
    },
  ],
};

const refused = (error: Error) => AsyncResult.failure<never, Error>(Cause.fail(error));
const mount = () => {
  let params = { environmentId: "mac", automationId: "a-1", runId: "run-1" };
  const page = document.createElement("div");
  const root = createRoot(page);
  const render = () => act(() => root.render(<AutomationRunScreen route={{ params }} />));
  render();
  const button = (label: string) =>
    [...page.querySelectorAll("button")].find((each) => each.textContent?.startsWith(label))!;
  return {
    page,
    render,
    /** Shows a run of another machine in place of this one. */
    showOn: (environmentId: string) => {
      params = { ...params, environmentId };
      render();
    },
    button,
    tap: async (label: string, times = 1) =>
      act(async () => {
        const element = button(label);
        for (let each = 0; each < times; each += 1) element.click();
      }),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
};
/** Presses a button of the question on screen. */
const answer = (label: string) =>
  act(async () => {
    const buttons = server.alert.mock.calls.at(-1)?.[2] as ReadonlyArray<{
      readonly text: string;
      readonly onPress: () => void;
    }>;
    buttons.find((each) => each.text === label)?.onPress();
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26, 9, 41) });
  Object.assign(server, {
    machine: {
      environmentId: EnvironmentId.make("mac"),
      label: "macbook",
      kind: "listed",
      list,
      isAway: false,
      isStale: false,
    },
    source,
    detail: unsure,
    toFix: null,
    failure: null,
    live: null,
    approvals: [],
    does: {},
  });
  server.sent.length = 0;
  server.alert.mockReset();
  server.refresh.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("a step the service may have done already", () => {
  it("says it may be done, and marks it so once for two taps", async () => {
    using screen = mount();
    expect(screen.page.textContent).toContain("Thanks for Empty export");
    await screen.tap("It is already done", 2);
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toMatchObject({
      what: "resume",
      input: { runId: "run-1", pausedAt: PAUSED_AT, isDoubtShown: true, isStepDone: true },
    });
  });

  it("keeps its buttons until the run it changed is read", async () => {
    using screen = mount();
    await screen.tap("It is already done");
    expect(screen.button("Stop here").disabled).toBe(true);
    await screen.tap("Do the step again");
    expect(server.sent).toHaveLength(1);
    // Resumed, it stopped there once more: it is asked about again.
    server.detail = { ...unsure, run: run({ pauses: 2, updatedAt: at(8, 20) }) };
    screen.render();
    expect(screen.button("Do the step again").disabled).toBe(false);
  });

  it("sends the pause it showed again after a lost answer, so nothing is done twice", async () => {
    using screen = mount();
    server.does["resume"] = () => refused(new Error("The connection dropped"));
    await screen.tap("Do the step again");
    expect(server.alert).toHaveBeenLastCalledWith(
      "No answer came",
      expect.stringContaining("Look at where the run is before you try again."),
    );
    expect(server.refresh).toHaveBeenCalled();
    // It did go on: the pause this screen shows is over, and the server says so.
    server.does["resume"] = () => refused(new WorkflowMovedOnError({}));
    await screen.tap("Do the step again");
    expect(server.sent.map((each) => each.input)).toEqual([
      expect.objectContaining({ pausedAt: PAUSED_AT }),
      expect.objectContaining({ pausedAt: PAUSED_AT }),
    ]);
    expect(server.alert).toHaveBeenLastCalledWith("The run was not resumed", expect.any(String));
  });

  it("stops the run only once told what that loses", async () => {
    using screen = mount();
    await screen.tap("Stop here", 2);
    expect(server.alert).toHaveBeenCalledTimes(1);
    expect(server.alert.mock.calls[0]?.[1]).toContain("Linear may have done this step already");
    expect(server.sent).toEqual([]);
    await answer("Cancel");
    expect(server.sent).toEqual([]);
    await screen.tap("Stop here");
    await answer("Stop here");
    expect(server.sent).toEqual([{ what: "stop", input: { runId: "run-1", pausedAt: PAUSED_AT } }]);
  });

  it("says of a run cut off that it was, and that it waits to be resumed or stopped", () => {
    server.detail = {
      run: run({ detail: WORKFLOW_RUN_CUT_OFF }),
      references: [],
      steps: [step("say")],
    };
    using screen = mount();
    expect(screen.page.textContent).toContain("the run was cut off");
    expect(screen.page.textContent).not.toContain("This run has stopped before the end.");
    for (const label of ["Resume", "Stop this run"]) {
      expect(screen.button(label).disabled).toBe(false);
    }
  });

  it("resumes from here a run that stopped with no step failed, once for two taps", async () => {
    server.detail = { run: run(), references: [], steps: [step("say")] };
    server.does["resume"] = () => refused(new WorkflowMovedOnError({}));
    using screen = mount();
    expect(screen.page.textContent).toContain("This run has stopped before the end.");
    expect(screen.button("Stop this run").disabled).toBe(false);
    await screen.tap("Resume", 2);
    expect(server.sent).toEqual([
      { what: "resume", input: { runId: "run-1", pausedAt: PAUSED_AT, isDoubtShown: false } },
    ]);
    expect(server.alert).toHaveBeenCalledWith("The run was not resumed", expect.any(String));
    expect(server.refresh).toHaveBeenCalled();
  });

  it("does not offer to resume a run whose version is not loaded", () => {
    server.detail = { run: run({ retired: true }), references: [], steps: [step("say")] };
    using screen = mount();
    expect(screen.page.textContent).toContain("This run cannot be resumed");
    expect(screen.button("Resume").disabled).toBe(true);
    expect(screen.button("Stop this run").disabled).toBe(false);
  });

  it("names the machine where a bot may already be at work, also before the run is stopped", async () => {
    const failure = { code: "maybeStarted", name: "Mac", unsure: true };
    server.detail = {
      ...unsure,
      steps: [step("say", { status: "failed", detail: "Made up detail", failure })],
    };
    using screen = mount();
    expect(screen.page.textContent).toContain("the bot may already be at work there.");
    expect(screen.page.textContent).toContain("Look on Mac before you resume");
    expect(screen.page.textContent).not.toContain("Technical details");
    await screen.tap("Stop here");
    expect(server.alert.mock.calls[0]?.[1]).toContain("This step may already be running on Mac.");
  });

  it("says that a machine restarted, and warns before a step starts over", async () => {
    const stoppedBy = (failure: { code: string; name: string; unsure?: true }) => {
      server.detail = {
        ...unsure,
        steps: [step("say", { status: "failed", detail: "Made up detail", failure })],
      };
      return mount();
    };
    {
      using screen = stoppedBy({ code: "agentCut", name: "Mac" });
      expect(screen.page.textContent).toContain("Mac restarted, and the bot was cut off.");
      expect(screen.page.textContent).toContain("Resuming goes on in the same thread");
      expect(screen.page.textContent).not.toContain("Technical details");
    }
    using screen = stoppedBy({ code: "agentThreadGone", name: "Mac", unsure: true });
    expect(screen.page.textContent).toContain("Look on Mac at what is already done");
    await screen.tap("Stop here");
    expect(server.alert.mock.calls[0]?.[1]).toContain("no longer on Mac");
  });

  it("sends nothing to a machine that is away", () => {
    server.machine = { ...server.machine!, isAway: true } as EnvironmentAutomations;
    using screen = mount();
    for (const label of ["It is already done", "Do the step again", "Stop here"]) {
      expect(screen.button(label).disabled).toBe(true);
    }
  });
});

describe("a step that can be corrected", () => {
  beforeEach(() => {
    server.detail = stateGone;
    server.toFix = {
      step: "move",
      project: "shop",
      values: { item: URL, state: "Next" },
      item: { name: "VEL-50", title: "Empty export", url: URL, service: "linear" },
    };
  });

  it("waits for a state that exists, says it is for this time only, and sends it once", async () => {
    server.does["fixStep"] = () => AsyncResult.success({ problems: [] });
    using screen = mount();
    expect(screen.page.textContent).toContain("For this time only.");
    expect(screen.button("Resume at this step").disabled).toBe(true);
    await screen.tap("Choose another state");
    await screen.tap("Todo");
    await screen.tap("Resume at this step", 2);
    expect(server.sent).toEqual([
      {
        what: "fixStep",
        input: {
          id: "a-1",
          runId: "run-1",
          pausedAt: PAUSED_AT,
          step: "move",
          values: { state: "Todo" },
        },
      },
    ]);
  });

  it("forgets a correction once it was sent, and keeps one that was not", async () => {
    using screen = mount();
    await screen.tap("Choose another state");
    await screen.tap("Todo");
    server.does["fixStep"] = () => refused(new Error("The connection dropped"));
    await screen.tap("Resume at this step");
    expect(screen.button("Resume at this step").disabled).toBe(false);
    server.does["fixStep"] = () => AsyncResult.success({ problems: [] });
    await screen.tap("Resume at this step");
    // Resumed, it stopped there once more: the state is to be chosen again.
    server.detail = { ...stateGone, run: run({ pauses: 2, updatedAt: at(8, 20) }) };
    screen.render();
    expect(screen.button("Resume at this step").disabled).toBe(true);
    expect(screen.button("Choose another state")).toBeDefined();
  });

  it("keeps no correction for the run of another machine shown in its place", async () => {
    using screen = mount();
    await screen.tap("Choose another state");
    await screen.tap("Todo");
    expect(screen.button("Resume at this step").disabled).toBe(false);
    screen.showOn("vps");
    expect(screen.button("Resume at this step").disabled).toBe(true);
  });

  it("says beside its field why a value is not taken, and lets it be corrected", async () => {
    server.does["fixStep"] = () =>
      AsyncResult.success({ problems: [{ field: "state", code: "gone" }] });
    using screen = mount();
    await screen.tap("Choose another state");
    await screen.tap("Todo");
    await screen.tap("Resume at this step");
    expect(screen.page.textContent).toContain("It no longer exists. Choose another one.");
    expect(screen.button("Resume at this step").disabled).toBe(false);
  });

  it("does not say it resumed when the computer did it first", async () => {
    server.does["fixStep"] = () => refused(new WorkflowMovedOnError({}));
    using screen = mount();
    await screen.tap("Choose another state");
    await screen.tap("Todo");
    await screen.tap("Resume at this step");
    expect(server.alert).toHaveBeenCalledExactlyOnceWith(
      "The run was not resumed",
      expect.any(String),
    );
    expect(server.refresh).toHaveBeenCalled();
  });
});

it("leads from the approval it waits for to the request of this run, not of another", async () => {
  const ask = { id: "ask", title: "", type: "approval", question: [{ text: "Move it?" }] } as const;
  server.source = {
    ...source,
    graph: { ...source.graph, steps: [ask], links: [{ from: "trigger", to: "ask" }] },
  };
  server.detail = {
    run: run({ status: "waiting", detail: "asks ask", pauses: 0 }),
    references: [],
    steps: [step("ask", { status: "running", endedAt: null })],
  };
  server.approvals = [{ id: "other", runId: "run-0", step: "ask" }];
  using screen = mount();
  expect(screen.page.textContent).toContain("Move it?");
  expect(screen.button("Reply")).toBeUndefined();
  server.approvals = [...server.approvals, { id: "this", runId: "run-1", step: "ask" }];
  screen.render();
  await screen.tap("Reply");
  expect(server.navigate).toHaveBeenCalledWith("InboxItem", {
    environmentId: "mac",
    itemId: "this",
  });
});

const runsWorkflow = (): AutomationRunSource => {
  const ship = { id: "ship", title: "Ship it", type: "workflow", workflow: "release" } as const;
  return {
    ...source,
    graph: { ...source.graph, steps: [ship], links: [{ from: "trigger", to: "ship" }] },
  };
};

it("says that the workflow a step started waits for an answer, and leads there", async () => {
  server.source = runsWorkflow();
  const waiting = run({ status: "waiting", detail: "ship", pauses: 0 });
  server.detail = {
    run: waiting,
    references: [],
    steps: [step("ship", { kind: "wait", status: "running", endedAt: null })],
  };
  const child = { ...waiting, runId: "run-9", workflow: "build", parentRunId: "run-1" };
  server.live = {
    runs: [waiting, { ...child, parentStep: "ship" }],
    questions: [{ runId: "run-9", name: "go", request: {}, askedAt: at(9), thread: null }],
  };
  using screen = mount();
  expect(screen.page.textContent).toContain("Waiting for your answer");
  expect(screen.page.textContent).toContain(
    "The workflow “build”, started by this step, is waiting for your answer.",
  );
  await screen.tap("Reply");
  expect(server.navigate).toHaveBeenCalledWith("WorkflowRun", {
    environmentId: "mac",
    runId: "run-9",
  });
  server.live = { runs: [waiting], questions: [] };
  screen.render();
  expect(screen.page.textContent).not.toContain("your answer");
  expect(screen.button("Reply")).toBeUndefined();
});

it("says which fields a workflow could not take", () => {
  server.source = runsWorkflow();
  const failure = {
    code: "badPayload",
    name: "release",
    misfit: { missing: ["title"], wrong: [], takes: [] },
  };
  server.detail = {
    run: run(),
    references: [],
    steps: [step("ship", { status: "failed", detail: "Its reason", failure })],
  };
  using screen = mount();
  expect(screen.page.textContent).toContain("It gets nothing for “title”.");
  expect(screen.page.textContent).not.toContain("Its reason");
});

it("says that something is at work only when it is, before it stops a run", async () => {
  const steps = [step("ask", { status: "running", endedAt: null })];
  for (const [status, detail, says] of [
    ["waiting", "asks ask", false],
    ["running", null, true],
  ] as const) {
    server.detail = { run: run({ status, detail, pauses: 0 }), references: [], steps };
    using screen = mount();
    await screen.tap("Stop this run");
    const lost = String(server.alert.mock.lastCall?.[1]);
    expect(lost.includes("may be done all the same")).toBe(says);
    await answer("Cancel");
    server.alert.mockClear();
  }
});

it("shows the pause a run came to while its stop was being confirmed", async () => {
  const steps = [step("ask", { status: "running", endedAt: null })];
  server.detail = { run: run({ status: "running", pauses: 0 }), references: [], steps };
  using screen = mount();
  await screen.tap("Stop this run");
  server.detail = { run: run({ pauses: 1 }), references: [], steps: [] };
  screen.render();
  await answer("Stop here");
  expect(server.sent).toEqual([]);
  expect(server.alert).toHaveBeenLastCalledWith(
    "The run was not stopped",
    expect.stringMatching(/^The run had already moved on/),
  );
  expect(server.refresh).toHaveBeenCalled();
});

it("says a run at work had ended before it was stopped, and not of one that was stopped", async () => {
  const nothingLeft = "The run had already ended: there was nothing left to stop.";
  for (const [status, says] of [
    ["completed", true],
    ["cancelled", false],
  ] as const) {
    server.detail = {
      run: run({ status: "running", pauses: 0 }),
      references: [],
      steps: [step("ask", { status: "running", endedAt: null })],
    };
    using screen = mount();
    await screen.tap("Stop this run");
    server.detail = {
      run: run({ status, pauses: 0, endedAt: at(8, 30), updatedAt: at(8, 30) }),
      references: [],
      steps: [step("ask")],
    };
    screen.render();
    expect(screen.page.textContent).not.toContain(nothingLeft);
    // Asked about no pause, the server answers as if it had stopped the run.
    await answer("Stop here");
    expect(server.sent.at(-1)).toEqual({ what: "stop", input: { runId: "run-1" } });
    expect(screen.page.textContent.includes(nothingLeft)).toBe(says);
  }
});

describe("a run that waits for a machine that is off", () => {
  const study = { id: "study", title: "Study it", type: "bot", bot: "hugo", environment: "studio" };
  beforeEach(() => {
    server.source = {
      ...source,
      graph: { ...source.graph, steps: [study], links: [{ from: "trigger", to: "study" }] },
    } as AutomationRunSource;
    server.detail = {
      run: run({ status: "waiting", detail: "away study\nStudio", pauses: 0 }),
      references: [],
      steps: [step("study", { kind: "agent", status: "running", endedAt: null })],
    };
  });

  it("says which one, and is stopped once, after a question", async () => {
    using screen = mount();
    expect(screen.page.textContent).toContain("Waiting for Studio, which is off.");
    expect(screen.page.textContent).not.toContain("running");
    expect(screen.button("Resume or stop it")).toBeUndefined();
    await screen.tap("Stop this run", 2);
    expect(server.alert).toHaveBeenCalledOnce();
    expect(server.alert.mock.calls[0]?.[1]).toContain("may still be at work on Studio");
    await answer("Cancel");
    expect(server.sent).toEqual([]);
    await screen.tap("Stop this run");
    await answer("Stop here");
    expect(server.sent).toEqual([{ what: "stop", input: { runId: "run-1" } }]);
    expect(server.refresh).toHaveBeenCalled();
  });

  it("can be stopped though its version can no longer be read", async () => {
    server.failure = new AutomationStorageError({
      operation: "read",
      cause: "steps",
      unreadable: true,
    });
    using screen = mount();
    expect(screen.page.textContent).toMatch(/The run cannot go on\. .*update it first/);
    await screen.tap("Stop this run");
    await answer("Stop here");
    expect(server.sent).toEqual([{ what: "stop", input: { runId: "run-1" } }]);
  });

  it("says when no answer came, and asks nothing of a machine that is away", async () => {
    using screen = mount();
    server.does["stop"] = () => refused(new Error("The connection dropped"));
    await screen.tap("Stop this run");
    await answer("Stop here");
    expect(server.alert).toHaveBeenLastCalledWith("No answer came", expect.any(String));
    server.machine = { ...server.machine!, isAway: true } as EnvironmentAutomations;
    screen.render();
    expect(screen.button("Stop this run").disabled).toBe(true);
  });
});

it("tells a run no longer kept from one that could not be read", async () => {
  server.failure = new AutomationRunError({ problem: "This run is no longer kept." });
  using screen = mount();
  expect(screen.page.textContent).toContain("This run is no longer kept.");
  server.failure = new AutomationNotFoundError({ id: AutomationId.make("a-1") });
  screen.render();
  expect(screen.page.textContent).toContain("This automation was deleted.");
  server.failure = new AutomationStorageError({
    operation: "read",
    cause: "steps",
    unreadable: true,
  });
  screen.render();
  expect(screen.page.textContent).toContain("can no longer be read, so its steps cannot be shown.");
  expect(screen.button("Try again")).toBeUndefined();
  server.failure = new Error("The connection dropped");
  screen.render();
  expect(screen.page.textContent).toContain("This run could not be read.");
  await screen.tap("Try again");
  expect(server.refresh).toHaveBeenCalled();
});

it("asks a server that is too old for its update", () => {
  server.machine = {
    environmentId: EnvironmentId.make("mac"),
    label: "vps",
    kind: "outdated",
    isOn: true,
  };
  using screen = mount();
  expect(screen.page.textContent).toContain("outdated");
});

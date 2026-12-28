import {
  type AutomationAskBotInput,
  AutomationConflictError,
  type AutomationGraph,
  automationProblems,
  AutomationId,
  type AutomationListResult,
  type AutomationProposal,
  type AutomationProposalEnd,
  type AutomationProposalList,
  AutomationsDisabledError,
  type AutomationSummary,
  type Bot,
  BotId,
  type EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@yunoo/client-runtime/state/models";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { act, render, type Screen } from "../../../test/render";
import {
  completeConfirmDialogClose,
  readConfirmDialogState,
  respondToConfirmDialog,
  subscribeConfirmDialogHost,
} from "../../confirmDialog";

interface Call {
  readonly command: string;
  readonly input: Partial<AutomationAskBotInput> & {
    readonly id?: string;
    readonly stamp?: string;
    readonly enabled?: boolean;
    readonly threadId?: string;
  };
}

/** The server: one bot, its thread, and what it prepares there. */
const server = vi.hoisted(() => ({
  proposal: null as AutomationProposal | null,
  ended: [] as Array<AutomationProposalEnd>,
  automations: [] as Array<AutomationSummary>,
  /** The list of them as it was last read: it does not move by itself. */
  list: { automations: [] as Array<AutomationSummary>, at: 1 },
  /** Set, the list is not answered until it is called. */
  answersList: null as ((answer: () => void) => void) | null,
  knowsThread: true,
  calls: [] as Array<Call>,
  /** Set, the next call of this command fails with it. */
  fails: new Map<string, Error>(),
  status: "running" as string,
  mayWrite: true,
  isConnected: true,
  listeners: new Set<() => void>(),
  version: 0,
}));

const shellAt = vi.hoisted(
  () => (_version: number) =>
    server.knowsThread
      ? ({
          runtime: { status: server.status, lastError: null },
          modelSelection: {},
          runtimeMode: "approval-required",
          interactionMode: "default",
        } as EnvironmentThreadShell)
      : null,
);
const readList = vi.hoisted(() => () => {
  // Not `happens`: it comes while another change is still being told.
  const answer = () => {
    server.list = { automations: server.automations, at: Number.MAX_SAFE_INTEGER };
    server.version += 1;
    for (const listener of server.listeners) listener();
  };
  if (server.answersList === null) queueMicrotask(answer);
  else server.answersList(answer);
});
const serverAt = vi.hoisted(() => (_version: number) => server);
const mac = "mac" as EnvironmentId;
const id = AutomationId.make("a1");
const thread = ThreadId.make("automation-draft:hugo:1");
const at = "2026-12-27T07:30:00.000Z";
const hugo: Bot = {
  id: BotId.make("hugo"),
  name: "Hugo",
  role: "Team lead",
  picture: { kind: "yunoo", color: "#e9e4da", accessory: "beret" },
  projects: [ProjectId.make("p")],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: at,
  updatedAt: at,
};
const project: EnvironmentProject = {
  id: ProjectId.make("p"),
  environmentId: mac,
  title: "Atelier",
  workspaceRoot: "/work/p",
  defaultModelSelection: null,
  scripts: [],
  createdAt: at,
  updatedAt: at,
};

/** Something that happens on the server, told to the window. */
const happens = (change: () => void) =>
  act(() => {
    change();
    server.version += 1;
    for (const listener of server.listeners) listener();
  });
const useServer = vi.hoisted(() => async () => {
  const { useSyncExternalStore } = await import("react");
  return () =>
    useSyncExternalStore(
      (listener) => {
        server.listeners.add(listener);
        return () => server.listeners.delete(listener);
      },
      () => server.version,
    );
});
// Given the version they are read at: the compiler keeps what depends on nothing that moves.
const proposalList = (_version = 0): AutomationProposalList => ({
  proposals: server.proposal === null ? [] : [server.proposal],
  ended: server.ended,
});

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useConnectedEnvironmentIds: () => [mac],
}));
vi.mock(import("~/state/automations"), async (original) => {
  const real = await original();
  const useVersion = await useServer();
  return {
    ...real,
    useThreadProposals: (ref) => {
      const version = useVersion();
      return ref === null
        ? { waiting: [], ended: [] }
        : real.proposalsIn(proposalList(version), ref.threadId);
    },
  };
});
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: (environmentId) => ({ environmentId, bots: [hugo], loaded: true }),
  useBotLayouts: () => [],
}));
vi.mock(import("~/state/entities"), async (original) => {
  const real = await original();
  const useVersion = await useServer();
  const useShell = () => shellAt(useVersion());
  return {
    ...real,
    useThreadShell: useShell,
    useQuietThreadShell: useShell,
    useThreadVisibleTurnItems: () => [],
    useProjects: () => [project],
  };
});
vi.mock(import("~/state/threads"), async (original) => {
  const real = await original();
  const nothing = Atom.make(null);
  return {
    ...real,
    environmentThreadDetails: {
      ...real.environmentThreadDetails,
      pendingRequestsAtom: () => nothing,
    },
  };
});
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScopeDenied: () => !server.mayWrite,
}));
vi.mock(import("~/state/query"), async (original) => {
  const real = await original();
  const useVersion = await useServer();
  const useEnvironmentQuery: typeof real.useEnvironmentQuery = (atom, resolve) => {
    const view = real.useEnvironmentQuery(atom, resolve);
    const version = useVersion();
    const label = String(atom?.label?.[0] ?? "");
    const gives = <A,>(data: A) => ({ ...view, data: data as typeof view.data, error: null });
    if (label.includes("automations:list")) {
      const list: AutomationListResult = {
        automations: serverAt(version).list.automations,
        services: { p: { issues: "linear", pullRequests: "github" } },
      };
      return {
        ...gives(list),
        dataUpdatedAt: serverAt(version).list.at,
        refresh: readList,
      };
    }
    if (label.includes("issue-trackers:connections")) {
      const { isConnected } = serverAt(version);
      return gives({
        trackers: [
          { tracker: "linear", connected: isConnected, account: isConnected ? "Atelier" : null },
        ],
      });
    }
    return view;
  };
  return { ...real, useEnvironmentQuery };
});
const run = vi.hoisted(() => async (command: string, input: Call["input"]) => {
  server.calls.push({ command, input });
  const failure = server.fails.get(command);
  if (failure !== undefined) {
    server.fails.delete(command);
    return AsyncResult.failure(Cause.fail(failure));
  }
  const { proposal } = server;
  if (command === "ask-bot") return AsyncResult.success({ threadId: thread });
  if (command === "read-proposal") return AsyncResult.success(proposal);
  if (command === "apply-proposal" || command === "refuse-proposal") {
    if (proposal === null || input.stamp !== proposal.stamp) {
      return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "proposal" })));
    }
    const isApplied = command === "apply-proposal";
    await happens(() => {
      server.proposal = null;
      server.ended = [ended(isApplied ? "applied" : "refused")];
      if (isApplied) server.automations = [listed({ enabled: false })];
    });
  }
  if (command === "set-enabled") await happens(() => (server.automations = [listed({})]));
  return AsyncResult.success({});
});
vi.mock("~/state/use-orchestration-command", () => ({
  useOrchestrationCommand:
    (atom: { readonly label: string }) => (call: { readonly input: Call["input"] }) =>
      run(atom.label.split(":").at(-1) ?? "", call.input),
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (atom: { readonly label: string }) => (call: { readonly input: Call["input"] }) =>
    run(atom.label.split(":").at(-1) ?? "", call.input),
}));

import { AutomationThreadCards } from "./AutomationThreadCard";
import { AutomationWithBot } from "./AutomationWithBot";
import { useThreadProposals } from "~/state/automations";

const graph: AutomationGraph = {
  trigger: { type: "issueOpened", project: "p" },
  steps: [
    {
      id: "study",
      title: "Study the issue",
      type: "bot",
      bot: hugo.id,
      brief: [{ text: "Read the issue." }],
      runtimeMode: "full-access",
    },
    {
      id: "ask",
      title: "A harmless name",
      type: "issue",
      action: "comment",
      project: "p",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      body: [{ text: "Which bike is it?" }],
    },
  ],
  links: [
    { from: "trigger", to: "study" },
    { from: "study", to: "ask" },
  ],
};
const proposed = (extra: Partial<AutomationProposal> = {}): AutomationProposal => ({
  id,
  isNew: true,
  name: "Sort the issues",
  botId: hugo.id,
  threadId: thread,
  message: null,
  stamp: "s1",
  isStale: false,
  createdAt: at,
  updatedAt: at,
  trigger: "issueOpened",
  triggerProject: "p",
  steps: ["bot", "issue"],
  graph,
  problems: [],
  lastTry: {
    at,
    result: {
      on: "VEL-52",
      steps: [
        { step: "trigger", outcome: "read", text: "Paid twice" },
        { step: "study", outcome: "skipped" },
        { step: "ask", outcome: "held", text: "Which bike is it?" },
      ],
    },
  },
  automation: null,
  ...extra,
});
const listed = (extra: Partial<AutomationSummary>): AutomationSummary => ({
  id,
  name: "Sort the issues",
  enabled: true,
  publishedVersion: 1,
  createdAt: at,
  updatedAt: at,
  trigger: "issueOpened",
  ...extra,
});
const ended = (outcome: string): AutomationProposalEnd => ({
  id,
  botId: hugo.id,
  threadId: thread,
  outcome,
  at: "2026-12-27T08:00:00.000Z",
});

const freshStart = async (width = 1280, height = 800) => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(width, height);
  server.proposal = null;
  server.ended = [];
  server.automations = [];
  server.list = { automations: [], at: 1 };
  server.answersList = null;
  server.knowsThread = true;
  server.calls = [];
  server.fails = new Map();
  server.status = "running";
  server.mayWrite = true;
  server.isConnected = true;
  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
};
const asked = () =>
  server.calls.flatMap(({ command }) => (command === "read-proposal" ? [] : [command]));
const pathOf = (screen: Screen) => screen.router?.state.location.pathname;
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });

const confirmHost = (answer: boolean) => {
  const questions: Array<string> = [];
  const unsubscribe = subscribeConfirmDialogHost(() => {
    const state = readConfirmDialogState();
    if (state.status === "confirming") {
      questions.push(state.message);
      queueMicrotask(() => respondToConfirmDialog(answer));
    } else if (state.status === "closing") queueMicrotask(completeConfirmDialogClose);
  });
  return { questions, [Symbol.dispose]: unsubscribe };
};

/** The window, once the bot was asked. */
const openWindow = async (onClose = () => {}) => {
  const screen = await render(<AutomationWithBot environmentId={mac} onClose={onClose} />);
  await userEvent.type(
    page.getByRole("textbox", { name: "What you want to automate" }),
    "Sort the new issues",
  );
  await userEvent.click(button("Start"));
  await expect.element(page.getByRole("dialog", { name: "Create with Hugo" })).toBeVisible();
  return screen;
};
const draws = (proposal: AutomationProposal) =>
  happens(() => {
    server.proposal = proposal;
    server.status = "idle";
  });

function Cards() {
  return (
    <AutomationThreadCards
      environmentId={mac}
      proposals={useThreadProposals({ environmentId: mac, threadId: thread })}
    />
  );
}

it("asks the chosen bot in the owner's words, and keeps them when that fails", async () => {
  await using _start = await freshStart();
  server.fails.set("ask-bot", new AutomationsDisabledError({}));
  await using _screen = await render(<AutomationWithBot environmentId={mac} onClose={() => {}} />);
  const request = page.getByRole("textbox", { name: "What you want to automate" });
  await expect.element(button("Start")).toBeDisabled();
  await userEvent.type(request, "  Sort the new issues ");
  await userEvent.click(button("Start"));
  await expect.element(page.getByRole("alert")).toBeVisible();
  await expect.element(request).toHaveValue("  Sort the new issues ");
  await userEvent.click(button("Start"));
  await expect.element(page.getByRole("dialog", { name: "Create with Hugo" })).toBeVisible();
  expect(server.calls.at(-1)?.input).toEqual({ botId: "hugo", request: "Sort the new issues" });
});

it("refuses a request over the server's limit before it is sent", async () => {
  await using _start = await freshStart();
  await using _screen = await render(<AutomationWithBot environmentId={mac} onClose={() => {}} />);
  await userEvent.fill(
    page.getByRole("textbox", { name: "What you want to automate" }),
    "a".repeat(4001),
  );
  await expect.element(page.getByText("It is too long: 4000 characters at most.")).toBeVisible();
  await expect.element(button("Start")).toBeDisabled();
});

it("draws what the bot prepares, with its try, and turns nothing on by itself", async () => {
  await using _start = await freshStart();
  await using _screen = await openWindow();
  await expect.element(page.getByText("Working on it…")).toBeVisible();
  await expect.element(page.getByText("The automation is drawn here.")).toBeVisible();
  await expect.element(button("Turn on")).not.toBeInTheDocument();
  await draws(proposed());
  await expect.element(page.getByText("Tried on VEL-52: nothing was written")).toBeVisible();
  const canvas = page.getByRole("region", { name: "The automation's steps" });
  await expect.element(canvas.getByText("Comment ready, not posted")).toBeVisible();
  expect(canvas.getByRole("img", { name: "The try went through it" }).elements()).toHaveLength(3);
  await expect.element(button("Open in the canvas")).toBeVisible();
  expect(asked()).toEqual(["ask-bot"]);
});

it("closed, keeps the draft and leaves the bot at work", async () => {
  await using _start = await freshStart();
  const onClose = vi.fn();
  await using _screen = await openWindow(onClose);
  await userEvent.click(button("See it when it is ready"));
  expect(onClose).toHaveBeenCalledTimes(1);
  await draws(proposed());
  await userEvent.click(button("Close"));
  expect(onClose).toHaveBeenCalledTimes(2);
  expect(asked()).toEqual(["ask-bot"]);
});

it("Escape closes the step that is open, then the window", async () => {
  await using _start = await freshStart();
  const onClose = vi.fn();
  await using _screen = await openWindow(onClose);
  await draws(proposed());
  await userEvent.click(page.getByRole("button", { name: /^Study the issue/ }));
  await expect.element(page.getByRole("complementary")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("complementary")).not.toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("cancelled, throws the draft away only once confirmed", async () => {
  await using _start = await freshStart();
  const onClose = vi.fn();
  await using _screen = await openWindow(onClose);
  await draws(proposed());
  {
    using host = confirmHost(false);
    await userEvent.click(button("Cancel"));
    await vi.waitFor(() => expect(host.questions).toHaveLength(1));
  }
  expect(asked()).toEqual(["ask-bot"]);
  using _host = confirmHost(true);
  await userEvent.click(button("Cancel"));
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(asked()).toEqual(["ask-bot", "interrupt-turn", "refuse-proposal"]);
  expect(server.calls.at(-1)).toEqual({ command: "refuse-proposal", input: { id, stamp: "s1" } });
});

it.for([
  ["its thread is not known here yet", { knowsThread: false }],
  ["it waits for what it left running", { status: "idle" }],
])("cancelled while %s, stops the bot all the same", async ([, change]) => {
  await using _start = await freshStart();
  const onClose = vi.fn();
  await using _screen = await openWindow(onClose);
  await happens(() => Object.assign(server, change));
  await userEvent.click(button("Cancel"));
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(asked()).toEqual(["ask-bot", "interrupt-turn"]);
});

it("cancelled before anything is drawn, stops the bot; not stopped, it says so", async () => {
  await using _start = await freshStart();
  const onClose = vi.fn();
  await using _screen = await openWindow(onClose);
  server.fails.set("interrupt-turn", new Error("offline"));
  await userEvent.click(button("Cancel"));
  await expect.element(page.getByText("Hugo could not be stopped. Try again.")).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
  await userEvent.click(button("Cancel"));
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(asked()).toEqual(["ask-bot", "interrupt-turn", "interrupt-turn"]);
});

it("says what it will do, where and with which rights before it is turned on", async () => {
  await using _start = await freshStart();
  await using screen = await openWindow();
  await draws(proposed());
  await userEvent.click(button("Turn on"));
  const dialog = page.getByRole("dialog", { name: "Turn on “Sort the issues”?" });
  const does = dialog.getByRole("region", { name: "What it will do" });
  await expect.element(does.getByText("A new issue", { exact: true })).toBeVisible();
  // The name a bot gave a step hides nothing of what it does.
  await expect.element(does.getByText("What it does: Comments on it")).toBeVisible();
  await expect.element(does.getByText("Its text: Which bike is it?")).toBeVisible();
  await expect.element(does.getByText("Its project: Atelier").first()).toBeVisible();
  await expect
    .element(does.getByText("Its permissions: it does everything without asking you first"))
    .toBeVisible();
  expect(asked()).toEqual(["ask-bot"]);
  await userEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a1"));
  expect(server.calls.slice(-2)).toEqual([
    { command: "apply-proposal", input: { id, stamp: "s1" } },
    { command: "set-enabled", input: { id, enabled: true } },
  ]);
});

/** A comment, a question, then one more comment for each answer; the bot added them last first. */
const answered: AutomationGraph = (() => {
  const comment = (stepId: string, text: string) => ({
    id: stepId,
    title: "Same name",
    type: "issue" as const,
    action: "comment" as const,
    project: "p",
    body: [{ text }],
  });
  return {
    trigger: { type: "manual" },
    steps: [
      comment("both", "Whatever you answer"),
      comment("no", "Because of the no"),
      comment("yes", "Because of the yes"),
      { id: "ok", title: "My go", type: "approval", question: [{ text: "Go?" }] },
      comment("before", "Without asking"),
    ],
    links: [
      { from: "no", to: "both" },
      { from: "yes", to: "both" },
      { from: "ok", to: "no", branch: "no" },
      { from: "ok", to: "yes", branch: "yes" },
      { from: "before", to: "ok" },
      { from: "trigger", to: "before" },
    ],
  };
})();

it("tells what is written before a question, after its yes and after its no", async () => {
  await using _start = await freshStart();
  await using _screen = await openWindow();
  await draws(proposed({ graph: answered, lastTry: null }));
  await userEvent.click(button("Turn on"));
  const does = page.getByRole("dialog", { name: /^Turn on/ }).getByRole("region", {
    name: "What it will do",
  });
  const yes = does.getByRole("region", { name: "After a “Yes” to “My go”" });
  const no = does.getByRole("region", { name: "After a “No” to “My go”" });
  await expect.element(yes.getByText("Its text: Because of the yes")).toBeVisible();
  await expect.element(yes.getByText("Its text: Whatever you answer")).toBeVisible();
  await expect.element(yes.getByText("Also runs after “Same name”")).toBeVisible();
  await expect.element(yes.getByText("It stops there.")).toBeVisible();
  await expect.element(no.getByText("Its text: Because of the no")).toBeVisible();
  await expect.element(no.getByText("Goes on with “Same name”")).toBeVisible();
  // Under no answer: it does not wait for one.
  const all = does.element().textContent;
  expect(all.indexOf("Without asking")).toBeLessThan(all.indexOf("Go?"));
  await expect.element(yes.getByText(/Without asking/)).not.toBeInTheDocument();
  await expect.element(no.getByText(/Without asking/)).not.toBeInTheDocument();
});

it("changed by its bot while it is read, turns on nothing before it is read again", async () => {
  await using _start = await freshStart();
  await using _screen = await openWindow();
  await draws(proposed());
  await userEvent.click(button("Turn on"));
  const dialog = page.getByRole("dialog", { name: /^Turn on/ });
  await expect.element(dialog.getByText("Its text: Which bike is it?")).toBeVisible();
  const [study, ask] = graph.steps;
  if (study === undefined || ask?.type !== "issue") throw new Error("no such step");
  await draws(
    proposed({
      stamp: "s2",
      graph: { ...graph, steps: [study, { ...ask, body: [{ text: "Closed." }] }] },
    }),
  );
  await expect
    .element(dialog.getByText("Hugo changed this draft since you opened it."))
    .toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
  await expect.element(dialog.getByText("Its text: Which bike is it?")).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "See the new one" }));
  await expect.element(dialog.getByText("Its text: Closed.")).toBeVisible();
  expect(asked()).toEqual(["ask-bot"]);
  await userEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() =>
    expect(server.calls.find(({ command }) => command === "apply-proposal")?.input.stamp).toBe(
      "s2",
    ),
  );
});

it("lacking something, says what and leads to its review", async () => {
  await using _start = await freshStart();
  server.isConnected = false;
  await using screen = await openWindow();
  await draws(
    proposed({ problems: [{ code: "required", step: "ask", detail: "state", message: "" }] }),
  );
  await userEvent.click(button("Turn on"));
  const dialog = page.getByRole("dialog", { name: /^Turn on/ });
  await expect.element(dialog.getByText("Linear is not connected")).toBeVisible();
  await expect
    .element(dialog.getByText("A harmless name: Some of its settings are still empty."))
    .toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
  await userEvent.click(dialog.getByRole("button", { name: "Review" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a1/proposal"));
  expect(asked()).toEqual(["ask-bot"]);
});

it("says which infos its start never gives, and offers the review instead of turning it on", async () => {
  await using _start = await freshStart();
  await using _screen = await openWindow();
  const steps = graph.steps.map((step) =>
    step.type === "issue"
      ? {
          ...step,
          issue: [{ text: "VEL-1" }],
          body: [{ text: "Hi " }, { ref: { step: "trigger", path: ["title"] } }],
        }
      : step,
  );
  const drawn: AutomationGraph = { ...graph, trigger: { type: "manual" }, steps };
  await draws(
    proposed({ graph: drawn, problems: automationProblems(drawn, { publishing: true }) }),
  );
  await userEvent.click(button("Turn on"));
  const dialog = page.getByRole("dialog", { name: /^Turn on/ });
  await expect
    .element(
      dialog
        .getByRole("region", { name: "What it needs" })
        .getByText(/What starts it never gives “Title”/),
    )
    .toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "Review" })).toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
});

it("turned on, does not offer to turn it on again while its page opens", async () => {
  await using _start = await freshStart();
  await using screen = await openWindow();
  await draws(proposed());
  await userEvent.click(button("Turn on"));
  const dialog = page.getByRole("dialog", { name: /^Turn on/ });
  await userEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a1"));
  await expect.element(dialog.getByRole("button", { name: "Turn on" })).toBeDisabled();
  await expect.element(dialog.getByText("Turn it on again")).not.toBeInTheDocument();
});

it("applied but not turned on, turns on without applying twice", async () => {
  await using _start = await freshStart();
  await using screen = await openWindow();
  await draws(proposed());
  server.fails.set("set-enabled", new Error("offline"));
  await userEvent.click(button("Turn on"));
  const dialog = page.getByRole("dialog", { name: /^Turn on/ });
  await userEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await expect
    .element(dialog.getByText("Everything is saved, but it could not be turned on."))
    .toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Turn it on again" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a1"));
  expect(asked()).toEqual(["ask-bot", "apply-proposal", "set-enabled", "set-enabled"]);
});

it("fits a phone: the conversation, the canvas and the buttons are all in view", async () => {
  await using _start = await freshStart(390, 780);
  await using _screen = await openWindow();
  await draws(proposed());
  for (const each of [
    page.getByRole("textbox", { name: "Ask for a change" }),
    page.getByRole("region", { name: "The automation's steps" }),
    button("Open in the canvas"),
    button("Turn on"),
  ]) {
    await expect.element(each).toBeVisible();
    const box = each.element().getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(box.bottom).toBeLessThanOrEqual(780);
    expect(box.height).toBeGreaterThan(20);
  }
});

it("answers the bot until it has drawn something, then asks it for a change", async () => {
  await using _start = await freshStart(390, 780);
  await using _screen = await openWindow();
  await happens(() => (server.status = "idle"));
  await expect.element(page.getByPlaceholder("Answer Hugo")).toBeVisible();
  await draws(proposed());
  await expect.element(page.getByPlaceholder("Ask Hugo for a change")).toBeVisible();
  // Over so small a canvas, the zoom would cover a step.
  await expect.element(page.getByRole("button", { name: "Zoom out" })).not.toBeInTheDocument();
});

it("on a phone, an open step takes the window, then gives it back", async () => {
  await using _start = await freshStart(390, 780);
  await using _screen = await openWindow();
  await draws(proposed());
  const steps = page.getByRole("region", { name: "The automation's steps" });
  await userEvent.click(steps.getByRole("button").first());
  const panel = page.getByRole("complementary", { name: "Settings of the step" });
  await expect.element(panel).toBeVisible();
  const box = panel.element().getBoundingClientRect();
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(390);
  expect(box.height).toBeGreaterThan(350);
  await userEvent.keyboard("{Escape}");
  await expect.element(steps).toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Ask for a change" })).toBeVisible();
});

it("shows a card in the bot's thread, which leads to the review or turns it on", async () => {
  await using _start = await freshStart();
  server.proposal = proposed();
  server.status = "idle";
  await using screen = await render(<Cards />);
  const card = screen.getByRole("region", { name: "Automation prepared by Hugo" });
  await expect.element(card.getByText("Sort the issues")).toBeVisible();
  await expect.element(card.getByText("New automation, not turned on")).toBeVisible();
  await expect.element(card.getByText("Comment ready, not posted")).toBeVisible();
  await expect.element(card.getByText("Tried on VEL-52: nothing was written")).toBeVisible();
  await userEvent.click(card.getByRole("button", { name: "Turn on" }));
  await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a1"));
  expect(asked()).toEqual(["apply-proposal", "set-enabled"]);
});

it("the card tells the steps in the order they run, and those of an answer apart", async () => {
  await using _start = await freshStart();
  server.status = "idle";
  server.proposal = proposed({
    graph: { ...answered, steps: [...answered.steps, { ...graph.steps[0]!, id: "alone" }] },
    lastTry: null,
  });
  await using screen = await render(<Cards />);
  await expect.element(screen.getByText(/^Then 3 steps that depend on the answer/)).toBeVisible();
  await expect.element(screen.getByText("Nothing leads to 1 step yet")).toBeVisible();
  const rows = screen.getByRole("listitem").elements();
  expect(rows).toHaveLength(5);
  expect(rows[1]?.textContent).toContain("Same name");
  expect(rows[2]?.textContent).toContain("My go");
});

it("applied from the card but not turned on, still says so and turns on", async () => {
  await using _start = await freshStart();
  server.proposal = proposed();
  server.status = "idle";
  server.fails.set("set-enabled", new Error("offline"));
  await using screen = await render(<Cards />);
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  const dialog = page.getByRole("dialog");
  await userEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await expect
    .element(dialog.getByText("Everything is saved, but it could not be turned on."))
    .toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Turn it on again" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a1"));
  expect(asked()).toEqual(["apply-proposal", "set-enabled", "set-enabled"]);
  // Read again once it is on: the line under the window is not that of before.
  await expect.element(screen.getByText("“Sort the issues” is on.")).toBeInTheDocument();
});

it("says nothing of one just decided before its list was read again", async () => {
  await using _start = await freshStart();
  server.proposal = proposed();
  server.status = "idle";
  const answers: Array<() => void> = [];
  server.answersList = (answer) => void answers.push(answer);
  await using screen = await render(<Cards />);
  await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeEnabled();
  // Turned on from another window: its end comes live, the list does not.
  await happens(() => {
    server.proposal = null;
    server.ended = [ended("applied")];
    server.automations = [listed({})];
  });
  await expect.element(screen.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
  await vi.waitFor(() => expect(answers).not.toHaveLength(0));
  await expect.element(screen.getByText(/deleted since/)).not.toBeInTheDocument();
  await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
  for (const answer of answers) answer();
  await expect.element(screen.getByText("“Sort the issues” is on.")).toBeVisible();
});

it("while its bot works, the card turns nothing on", async () => {
  await using _start = await freshStart();
  server.proposal = proposed();
  await using screen = await render(<Cards />);
  await expect.element(screen.getByText("Hugo is working on it")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeDisabled();
  await happens(() => (server.status = "idle"));
  await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeEnabled();
});

it("a change to an automation is only reviewed from its card", async () => {
  await using _start = await freshStart();
  server.proposal = proposed({ isNew: false });
  server.status = "idle";
  await using screen = await render(<Cards />);
  await expect.element(screen.getByText("A change to an automation, not applied")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Review" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a1/proposal"));
});

it("a device that can only look is not offered to turn it on", async () => {
  await using _start = await freshStart();
  server.mayWrite = false;
  server.proposal = proposed();
  await using screen = await render(<Cards />);
  await expect.element(screen.getByRole("button", { name: "Review" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
});

it.for([
  ["applied", {}, "“Sort the issues” is on."],
  ["applied", { cannotStart: "trigger" }, "“Sort the issues” is on, but cannot start."],
  ["applied", { enabled: false }, "“Sort the issues” is paused."],
  ["applied", null, "The automation Hugo prepared was deleted since."],
  [
    "kept",
    { enabled: false, publishedVersion: null },
    "“Sort the issues” is your draft now. It is not turned on.",
  ],
  ["refused", {}, "The change to “Sort the issues” was refused."],
  ["refused", null, "The automation Hugo prepared was thrown away."],
] as const)("once %s, the card says how it is now: %o", async ([outcome, summary, said]) => {
  await using _start = await freshStart();
  server.ended = [ended(outcome)];
  server.automations = summary === null ? [] : [listed(summary)];
  await using screen = await render(<Cards />);
  await expect.element(screen.getByText(said)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
});

it("a bot's words in the card and before turning on are text, never a link or a tag", async () => {
  await using _start = await freshStart();
  const trap = '<a href="//evil.example">x</a> [ok](https://evil.example)';
  const [study] = graph.steps;
  if (study === undefined) throw new Error("no such step");
  server.proposal = proposed({
    name: trap,
    graph: { ...graph, steps: [{ ...study, title: trap }], links: graph.links.slice(0, 1) },
    lastTry: null,
  });
  server.status = "idle";
  await using screen = await render(<Cards />);
  await expect.element(screen.getByText(trap).first()).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect.element(page.getByRole("dialog").getByText(trap).first()).toBeVisible();
  expect(document.querySelectorAll('a[href*="evil"]')).toHaveLength(0);
});

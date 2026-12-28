import {
  type Automation,
  AutomationConflictError,
  type AutomationGraph,
  AutomationGraphError,
  AutomationId,
  type AutomationListResult,
  type AutomationNames,
  AutomationLossError,
  AutomationNotFoundError,
  type AutomationProblem,
  type AutomationPublishLoss,
  type AutomationProposal,
  type AutomationProposalEnd,
  type AutomationSummary,
  AutomationStep,
  AutomationTrigger,
  type AutomationUpdateDraftInput,
  type AutomationValue,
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
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { act, fakeTimers, render, type Screen } from "../../../test/render";
import {
  completeConfirmDialogClose,
  readConfirmDialogState,
  respondToConfirmDialog,
  subscribeConfirmDialogHost,
} from "../../confirmDialog";
import {
  openCard,
  openedPanel,
  seenIn,
  typeAtOnce,
  typesNothing,
} from "../../../test/automationPanel";

interface Call {
  readonly command: string;
  readonly input: Partial<AutomationUpdateDraftInput> & {
    readonly id?: string;
    readonly stamp?: string;
    readonly agreed?: AutomationPublishLoss;
    readonly enabled?: boolean;
    readonly request?: string;
    readonly botId?: string;
  };
}

/** The server: one proposal at most, which ends once decided, and the automation it becomes. */
const server = vi.hoisted(() => ({
  proposal: null as AutomationProposal | null,
  ended: [] as Array<AutomationProposalEnd>,
  automation: null as Automation | null,
  calls: [] as Array<Call>,
  /** Set, the next call of this command fails with it. */
  fails: new Map<string, Error>(),
  /** Set, a draft being kept is answered only once this is over. */
  keepWaits: null as Promise<void> | null,
  /** Set, a proposal is applied only once this is over. */
  applyWaits: null as Promise<void> | null,
  /** Set, the automation is read only once this is over. */
  readWaits: null as Promise<void> | null,
  mayWrite: true,
  /** What applying gives up, as counted when asked; null for a server that does not tell. */
  loss: null as AutomationPublishLoss | null,
  /** Hugo itself has to ask before it acts. */
  isSupervised: false,
  /** The bot's thread as the app knows it; null when it does not. */
  shell: null as EnvironmentThreadShell | null,
  turns: [] as Array<string>,
  /** The states and labels its tracker has; null when they did not come. */
  names: null as AutomationNames | null,
  /** What the general list says of the automation, and the services it gives. */
  summary: null as AutomationSummary | null,
  services: {} as NonNullable<Automation["services"]>,
  listeners: new Set<() => void>(),
  /** What the live list gives: another object each time it is told. */
  live: {
    proposals: [] as ReadonlyArray<AutomationProposal>,
    ended: [] as ReadonlyArray<AutomationProposalEnd>,
  },
}));

const mac = "mac" as EnvironmentId;
const id = AutomationId.make("a1");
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
  skills: ["triage"],
  mergesAlone: false,
  createdAt: at,
  updatedAt: at,
};

const supervised: Bot = { ...hugo, permissions: "approval-required" };
const projects = [
  ["p", "Atelier"],
  ["q", "Boutique"],
].map(([project = "", title = ""]): EnvironmentProject => ({
  id: ProjectId.make(project),
  environmentId: mac,
  title,
  workspaceRoot: `/work/${project}`,
  defaultModelSelection: null,
  scripts: [],
  createdAt: at,
  updatedAt: at,
}));

const tell = () => {
  const { ended, proposal } = server;
  server.live = { proposals: proposal === null ? [] : [proposal], ended };
  for (const listener of server.listeners) listener();
};
/** Something that happens on the server, told to the window. */
const happens = (change: () => void) =>
  act(() => {
    change();
    tell();
  });

const end = (outcome: string) => {
  const { proposal } = server;
  if (proposal === null) return;
  server.ended = [
    {
      id,
      botId: proposal.botId,
      threadId: ThreadId.make("t1"),
      outcome,
      at: "2026-12-27T08:00:00.000Z",
    },
  ];
  server.proposal = null;
};

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: ((environmentId: EnvironmentId) => ({
    environmentId,
    label: "Mac",
    serverConfig: {
      environment: {
        capabilities: server.loss === null ? {} : { automationPublishLoss: true },
      },
    },
  })) as never,
  useConnectedEnvironmentIds: () => ["mac" as EnvironmentId],
}));
vi.mock(import("~/state/automations"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await original()),
    useAutomationProposals: () =>
      useSyncExternalStore(
        (listener) => {
          server.listeners.add(listener);
          return () => server.listeners.delete(listener);
        },
        () => server.live,
      ).proposals.map((proposal) => ({ environmentId: mac, proposal })),
  };
});
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: (environmentId) => ({
    environmentId,
    bots: [server.isSupervised ? supervised : hugo],
    loaded: true,
  }),
  useBotLayouts: () => [],
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useThreadShell: () => server.shell,
  useProjects: () => projects,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScopeDenied: () => !server.mayWrite,
}));
vi.mock("~/state/use-orchestration-command", () => ({
  useOrchestrationCommand:
    () => async (call: { readonly input: { readonly message: { readonly text: string } } }) => {
      server.turns.push(call.input.message.text);
      return AsyncResult.success({});
    },
}));
vi.mock(import("~/state/query"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  const real = await original();
  const useEnvironmentQuery: typeof real.useEnvironmentQuery = (atom, resolve) => {
    const view = real.useEnvironmentQuery(atom, resolve);
    const live = useSyncExternalStore(
      (listener) => {
        server.listeners.add(listener);
        return () => server.listeners.delete(listener);
      },
      () => server.live,
    );
    const label = String(atom?.label?.[0] ?? "");
    const gives = <A,>(data: A) => ({ ...view, data: data as typeof view.data, error: null });
    if (label.includes("automations:proposals")) {
      return gives(live);
    }
    if (label.includes("automations:list")) {
      const list: AutomationListResult = {
        automations: server.summary === null ? [] : [server.summary],
        services: server.services,
      };
      return gives(list);
    }
    if (label.includes("automations:names") && server.names !== null) return gives(server.names);
    if (label.includes("issue-trackers:connections")) {
      return gives({ trackers: [{ tracker: "linear", connected: true, account: null }] });
    }
    return view;
  };
  return { ...real, useEnvironmentQuery };
});
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (atom: { readonly label: string }) => async (call: Pick<Call, "input">) => {
    const command = atom.label.split(":").at(-1) ?? "";
    server.calls.push({ command, input: call.input });
    const failure = server.fails.get(command);
    if (failure !== undefined) {
      server.fails.delete(command);
      return AsyncResult.failure(Cause.fail(failure));
    }
    if (command === "read-publish-loss") return AsyncResult.success(server.loss);
    if (command === "keep-proposal") await server.keepWaits;
    if (command === "apply-proposal") await server.applyWaits;
    if (command === "read") await server.readWaits;
    const { proposal } = server;
    if (command === "read-proposal") {
      return proposal === null
        ? AsyncResult.failure(Cause.fail(new AutomationNotFoundError({ id })))
        : AsyncResult.success(proposal);
    }
    if (command.endsWith("-proposal")) {
      if (proposal === null || call.input.stamp !== proposal.stamp) {
        return AsyncResult.failure(Cause.fail(new AutomationConflictError({ what: "proposal" })));
      }
      if (command !== "refuse-proposal") {
        server.automation = {
          id,
          name: proposal.name,
          enabled: false,
          createdAt: at,
          updatedAt: at,
          draft: { graph: proposal.graph, revision: 0, updatedAt: at, problems: [] },
          ...(command === "apply-proposal"
            ? { publishedVersion: 1, published: proposal.graph }
            : { publishedVersion: null, published: null }),
        };
      }
      end({ "apply-proposal": "applied", "keep-proposal": "kept" }[command] ?? "refused");
      tell();
      return AsyncResult.success(server.automation ?? undefined);
    }
    const own = server.automation;
    if (command === "ask-bot") return AsyncResult.success({ threadId: "t2" });
    if (command === "create") {
      const { graph, name = "" } = call.input;
      const made = { ...owned(graph ?? chain()), id: AutomationId.make("a2"), name };
      server.automation = made;
      return AsyncResult.success(made);
    }
    if (own === null) {
      return AsyncResult.failure(Cause.fail(new AutomationNotFoundError({ id })));
    }
    if (command === "set-enabled") server.automation = { ...own, enabled: true };
    if (command === "update-draft") {
      server.automation = {
        ...own,
        name: call.input.name ?? own.name,
        draft: {
          ...own.draft,
          graph: call.input.graph ?? own.draft.graph,
          revision: own.draft.revision + (call.input.graph === undefined ? 0 : 1),
        },
      };
    }
    if (command === "publish") {
      server.automation = { ...own, publishedVersion: 1, published: own.draft.graph };
    }
    return AsyncResult.success(server.automation);
  },
}));

import { AutomationProposalPage } from "./AutomationProposalPage";
import { SHOWN } from "./automationReview.logic";

function RoutedPage() {
  const [showHistory, setShowHistory] = useState(false);
  return (
    <AutomationProposalPage
      environmentId={mac}
      automationId="a1"
      showHistory={showHistory}
      onHistory={setShowHistory}
    />
  );
}

const notify: AutomationStep = {
  id: "tell",
  title: "",
  type: "notify",
  message: [{ text: "Hello" }],
};
const study: AutomationStep = {
  id: "study",
  title: "Hugo étudie l'issue",
  type: "bot",
  bot: hugo.id,
  brief: [{ text: "Read the issue." }],
};
const chain = (...steps: ReadonlyArray<AutomationStep>): AutomationGraph => ({
  trigger: { type: "issueOpened", project: "p" },
  steps,
  links: steps.map((step, index) => ({ from: steps[index - 1]?.id ?? "trigger", to: step.id })),
});

const proposed = (extra: Partial<AutomationProposal> = {}): AutomationProposal => ({
  id,
  isNew: true,
  name: "Tri des issues",
  botId: hugo.id,
  threadId: ThreadId.make("t1"),
  message: "I read each new issue.",
  stamp: "s1",
  isStale: false,
  createdAt: at,
  updatedAt: at,
  trigger: "issueOpened",
  triggerProject: "p",
  steps: ["bot", "notify"],
  graph: chain(study, notify),
  problems: [],
  lastTry: null,
  automation: null,
  ...extra,
});

/** An automation that runs `published`, whose draft is `draft`. */
const owned = (published: AutomationGraph, draft = published): Automation => ({
  id,
  name: "Tri des issues",
  enabled: true,
  publishedVersion: 1,
  createdAt: at,
  updatedAt: at,
  draft: { graph: draft, revision: 1, updatedAt: at, problems: [] },
  published,
});
const change = (extra: Partial<AutomationProposal> = {}) =>
  proposed({
    isNew: false,
    automation: owned(chain(study)),
    graph: chain({ ...study, brief: [{ text: "Read the issue. Say if it is a double." }] }, notify),
    ...extra,
  });

/** A server that holds nothing yet, in a window wide enough for the canvas and the panel. */
const freshStart = async () => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(1280, 800);
  server.proposal = null;
  server.ended = [];
  server.automation = null;
  server.calls = [];
  server.fails = new Map();
  server.mayWrite = true;
  server.keepWaits = null;
  server.applyWaits = null;
  server.readWaits = null;
  server.isSupervised = false;
  server.shell = null;
  server.turns = [];
  server.names = null;
  server.summary = null;
  server.loss = null;
  server.services = { p: { issues: "linear", pullRequests: "github" } };
  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
};

const open = (proposal: AutomationProposal) => {
  server.proposal = proposal;
  server.ended = [];
  tell();
  return render(<RoutedPage />);
};
/** What the window asked of the server, its reads aside. */
const asked = () =>
  server.calls.flatMap(({ command }) => (/^read(-proposal)?$/.test(command) ? [] : [command]));
const pathOf = (screen: Screen) => screen.router?.state.location.pathname;
const itsPage = "/automations/mac/a1";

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

it("shows a new draft with its bot's words, its try and what it lacks", async () => {
  await using _start = await freshStart();
  await using screen = await open(
    proposed({
      lastTry: {
        at,
        result: {
          on: "VEL-46",
          steps: [
            { step: "trigger", outcome: "read", text: "Brakes" },
            { step: "tell", outcome: "held", text: "Hello Ana" },
          ],
        },
      },
    }),
  );
  const panel = screen.getByRole("complementary", { name: "Hugo's draft" });
  await expect.element(panel.getByText("I read each new issue.")).toBeVisible();
  await expect.element(panel.getByRole("region", { name: "Its try, on VEL-46" })).toBeVisible();
  await expect.element(panel.getByText("Message ready, not sent")).toBeVisible();
  await expect.element(panel.getByText("Hello Ana")).toBeVisible();
  await expect.element(panel.getByText("Not connected")).toBeVisible();
  await expect
    .element(panel.getByRole("link", { name: "Reply to Hugo" }))
    .toHaveAttribute("href", "/mac/t1");
  // Nothing was decided by looking at it.
  expect(asked()).toEqual([]);
});

it("says in its review what will be empty, and applies it all the same", async () => {
  await using _start = await freshStart();
  const tell: AutomationStep = {
    id: "tell",
    title: "",
    type: "notify",
    message: [{ text: "Look: " }, { ref: { step: "trigger", path: ["title"] } }],
  };
  await using screen = await open(
    proposed({
      trigger: "manual",
      steps: ["notify"],
      graph: { ...chain(tell), trigger: { type: "manual" } },
    }),
  );
  // On the canvas too, and not as something that holds it back.
  await expect.element(screen.getByRole("img", { name: "An info will be empty" })).toBeVisible();
  await expect
    .element(screen.getByRole("img", { name: "Something is missing" }))
    .not.toBeInTheDocument();
  const empty = screen.getByRole("region", { name: "What will be empty" });
  await expect
    .element(
      empty.getByText("What starts it never gives “Title”: there will be nothing in its place."),
    )
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Turn on", exact: true }));
  await vi.waitFor(() => expect(asked()).toContain("apply-proposal"));
});

it("shows a bot's words as text, never as a link, a tag or a button", async () => {
  await using _start = await freshStart();
  const trap = '<button>Turn on</button> [ok](https://evil.example) <a href="//evil.example">x</a>';
  await using screen = await open(
    proposed({ message: trap, name: trap, graph: chain({ ...notify, title: trap }) }),
  );
  await expect.element(screen.getByText(trap).first()).toBeVisible();
  expect(screen.container.querySelectorAll('a[href*="evil"]')).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Turn on", exact: true }).elements()).toHaveLength(1);
});

it("turns a new draft on: applied as it was shown, then on, then at its own page", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
  expect(asked()).toEqual(["apply-proposal", "set-enabled"]);
  expect(server.calls.find((call) => call.command === "apply-proposal")?.input).toEqual({
    id,
    stamp: "s1",
  });
});

it("applied but not turned on, says so and turns on without applying twice", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  server.fails.set("set-enabled", new Error("offline"));
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect
    .element(screen.getByText("Everything is saved, but it could not be turned on."))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Turn it on again" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
  expect(asked()).toEqual(["apply-proposal", "set-enabled", "set-enabled"]);
});

it("becomes the owner's draft at their first change, then is published as theirs", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await userEvent.type(screen.getByRole("textbox", { name: "Name of the step" }), "Tell me");
  await expect
    .element(screen.getByText("This is your draft now: Hugo no longer changes it."))
    .toBeVisible();
  await vi.waitFor(() =>
    expect(server.automation?.draft.graph.steps.at(-1)).toMatchObject({ title: "Tell me" }),
  );
  expect(asked().filter((command) => command === "keep-proposal")).toHaveLength(1);
  // Still under the hands of the owner, on the same canvas.
  expect(pathOf(screen)).toBe("/");
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
  expect(asked().slice(-2)).toEqual(["publish", "set-enabled"]);
  expect(asked()).not.toContain("apply-proposal");
});

it("closed or left, a draft stays its bot's", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  await expect
    .element(screen.getByRole("complementary", { name: "Hugo's draft" }))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Hugo's draft" }));
  await expect.element(screen.getByRole("complementary", { name: "Hugo's draft" })).toBeVisible();
  await userEvent.click(screen.getByRole("link", { name: "Automations" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations"));
  expect(asked()).toEqual([]);
});

it("thrown away only once confirmed", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  {
    using host = confirmHost(false);
    await userEvent.click(screen.getByRole("button", { name: "Throw away" }));
    await vi.waitFor(() => expect(host.questions).toHaveLength(1));
  }
  expect(asked()).toEqual([]);
  using _host = confirmHost(true);
  await userEvent.click(screen.getByRole("button", { name: "Throw away" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations"));
  expect(asked()).toEqual(["refuse-proposal"]);
});

it("a draft its bot changed meanwhile cannot be turned on before it is seen", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  await happens(() => {
    server.proposal = proposed({ stamp: "s2", message: "I changed it." });
  });
  await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeDisabled();
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  // Nothing was typed here: there is no version of theirs to keep, nor anything to ask.
  await expect
    .element(screen.getByRole("button", { name: "Keep my version" }))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "See the new one" }));
  await expect.element(screen.getByText("I changed it.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeEnabled();
});

const typeName = async (screen: Screen, words: string) => {
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  // In one change: typed key by key on a slow machine, it would be saved more than once.
  await userEvent.fill(screen.getByRole("textbox", { name: "Name of the step" }), words);
};
const botChangesIt = () =>
  happens(() => {
    server.proposal = proposed({ stamp: "s2", message: "I changed it." });
  });
/** What was typed is saved by itself a moment later: the bot's change comes first all the same. */
const botChangesItFirst = async (screen: Screen, words: string) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  server.keepWaits = promise;
  await typeName(screen, words);
  // Sent by now: no save is left to go in the middle of the test.
  await vi.waitFor(() => expect(asked()).toContain("keep-proposal"));
  await botChangesIt();
  server.keepWaits = null;
  await act(resolve);
};
const cutOff = async (screen: Screen) => {
  server.fails.set("keep-proposal", new Error("The connection was lost."));
  await typeName(screen, "Tell me");
  await expect.element(screen.getByText("The change was not saved.")).toBeVisible();
};
const draftTitles = () => server.automation?.draft.graph.steps.map((step) => step.title);

it.each([
  { when: "once the connection is back", isCut: true },
  { when: "before it could be saved", isCut: false },
])("what the owner typed is kept over what the bot changed $when", async ({ isCut }) => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  if (isCut) {
    await cutOff(screen);
    await botChangesIt();
  } else await botChangesItFirst(screen, "Tell me");
  // Held until the owner chooses, which is not a device that may only look.
  await expect.element(screen.getByText(/This device can look at/)).not.toBeInTheDocument();
  // The first answer to this choice is lost too: nothing typed goes, and it can be made again.
  server.fails.set("keep-proposal", new Error("The connection was lost."));
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await expect.element(screen.getByText("The change was not saved.")).toBeVisible();
  expect(server.automation).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await expect
    .element(screen.getByText("This is your draft now: Hugo no longer changes it."))
    .toBeVisible();
  await vi.waitFor(() => expect(draftTitles()).toEqual([study.title, "Tell me"]));
});

it("once the owner's choice could not be saved, nothing saves it again but the owner", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  const field = screen.getByRole("textbox", { name: "Name of the step" }).element();
  const keepMine = screen.getByRole("button", { name: "Keep my version" });
  {
    using _timers = fakeTimers();
    // The last key leaves a save waiting, and the choice is made and lost before it goes.
    await act(() => typeAtOnce(field, "Tell me"));
    await botChangesIt();
    server.fails.set("keep-proposal", new Error("The connection was lost."));
    await act(async () => void (keepMine.element() as HTMLButtonElement).click());
    await act(() => vi.advanceTimersByTimeAsync(2_000));
  }
  expect(server.calls.filter(({ command }) => command === "keep-proposal")).toHaveLength(1);
  expect(server.automation).toBeNull();
  await expect.element(screen.getByText("The change was not saved.")).toBeVisible();
  await expect.element(keepMine).toBeEnabled();
});

it.each([true, false])(
  "asks before what the owner typed goes for the new one, cut off or not: %s",
  async (isCut) => {
    await using _start = await freshStart();
    await using screen = await open(proposed());
    if (isCut) {
      await cutOff(screen);
      await botChangesIt();
    } else await botChangesItFirst(screen, "Tell me");
    const seeIt = screen.getByRole("button", { name: "See the new one" });
    {
      using asks = confirmHost(false);
      await userEvent.click(seeIt);
      await vi.waitFor(() => expect(asks.questions).toHaveLength(1));
      expect(asks.questions[0]).toContain("will be lost");
    }
    await expect
      .element(screen.getByRole("textbox", { name: "Name of the step" }))
      .toHaveValue("Tell me");
    using _yes = confirmHost(true);
    await userEvent.click(seeIt);
    await expect.element(screen.getByText("I changed it.")).toBeVisible();
    // Given up, it is not sent as its canvas closes: the draft is still the bot's.
    await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeEnabled();
    expect(server.automation).toBeNull();
    expect(server.proposal?.stamp).toBe("s2");
  },
);

const decidedElsewhere = /^This draft was decided somewhere else meanwhile\./;

it.each(["applied", "kept"])(
  "%s somewhere else while the owner types, what they typed can go to its draft",
  async (outcome) => {
    await using _start = await freshStart();
    await using screen = await open(proposed());
    await cutOff(screen);
    await happens(() => {
      server.automation = owned(chain(study, notify));
      end(outcome);
    });
    await expect.element(screen.getByText(decidedElsewhere)).toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: "Name of the step" }))
      .toHaveValue("Tell me");
    await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeDisabled();
    expect(pathOf(screen)).toBe("/");
    // An answer that is lost loses nothing typed, and it can be done again.
    server.fails.set("update-draft", new Error("The connection was lost."));
    const keep = screen.getByRole("button", { name: "Keep my version" });
    await userEvent.click(keep);
    await expect.element(screen.getByText("The change was not saved.")).toBeVisible();
    await userEvent.click(keep);
    await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
    expect(draftTitles()).toEqual([study.title, "Tell me"]);
    // What runs is what was decided.
    expect(server.automation?.published).toEqual(chain(study, notify));
    expect(asked()).not.toContain("create");
  },
);

it("refused somewhere else while the owner types, what they typed can be an automation", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await cutOff(screen);
  await happens(() => end("refused"));
  await expect.element(screen.getByText(decidedElsewhere)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a2"));
  expect(draftTitles()).toEqual([study.title, "Tell me"]);
  expect(server.automation?.name).toBe("Tri des issues");
  // Nor is it sent again as this canvas closes.
  await screen.unmount();
  expect(asked().filter((command) => command === "create")).toHaveLength(1);
  expect(asked().at(-1)).toBe("create");
});

it("refused somewhere else, what is typed while the server is read is kept too", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await cutOff(screen);
  await happens(() => end("refused"));
  await expect.element(screen.getByText(decidedElsewhere)).toBeVisible();
  const { promise, resolve } = Promise.withResolvers<void>();
  server.readWaits = promise;
  await userEvent.click(screen.getByRole("button", { name: "Keep my version" }));
  await userEvent.fill(screen.getByRole("textbox", { name: "Name of the step" }), "Tell me now");
  resolve();
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/automations/mac/a2"));
  expect(draftTitles()).toEqual([study.title, "Tell me now"]);
});

it("ended somewhere else with nothing typed, or once that is undone, says what became of it", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await cutOff(screen);
  await happens(() => end("refused"));
  await expect.element(screen.getByText(decidedElsewhere)).toBeVisible();
  const name = screen.getByRole("textbox", { name: "Name of the step" });
  await userEvent.clear(name);
  await expect.element(screen.getByText("What Hugo prepared was refused.")).toBeVisible();
  expect(asked()).not.toContain("create");
});

it("reviews at once what its bot proposes for the draft its owner took over", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await typeName(screen, "Tell me");
  await vi.waitFor(() => expect(draftTitles()).toEqual([study.title, "Tell me"]));
  await happens(() => {
    server.proposal = change({ stamp: "s2", automation: server.automation });
  });
  const review = screen.getByRole("button", { name: "Review" });
  await expect.element(review).toBeVisible();
  // What is being typed is saved first: the change is shown against it.
  await userEvent.type(screen.getByRole("textbox", { name: "Name of the step" }), " now");
  server.fails.set("read-proposal", new Error("The connection was lost."));
  await userEvent.click(review);
  await expect.element(screen.getByText("This proposal could not be read.")).toBeVisible();
  expect(draftTitles()).toEqual([study.title, "Tell me now"]);
  await userEvent.click(review);
  await expect.element(screen.getByText("Changed by Hugo").first()).toBeVisible();
  // What becomes of that one is news again.
  await happens(() => end("refused"));
  await expect.element(screen.getByText("What Hugo prepared was refused.")).toBeVisible();
});

it("“Review” takes the place of the save that was waiting", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  await typeName(screen, "Tell me");
  await vi.waitFor(() => expect(draftTitles()).toEqual([study.title, "Tell me"]));
  await happens(() => {
    server.proposal = change({ stamp: "s2", automation: server.automation });
  });
  const review = screen.getByRole("button", { name: "Review" });
  await expect.element(review).toBeVisible();
  const field = screen.getByRole("textbox", { name: "Name of the step" }).element();
  const saves = () => asked().filter((command) => command === "update-draft").length;
  const before = saves();
  using _timers = fakeTimers();
  // The last key leaves a save waiting, and the one asked for is lost before it goes.
  await act(() => typeAtOnce(field, "Tell me now"));
  server.fails.set("update-draft", new Error("The connection was lost."));
  await act(async () => void (review.element() as HTMLButtonElement).click());
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(saves() - before).toBe(1);
  expect(draftTitles()).toEqual([study.title, "Tell me"]);
});

it("a service that starts it has its address and key once it is the owner's draft", async () => {
  await using _start = await freshStart();
  await using screen = await open(
    proposed({
      graph: { ...chain(notify), trigger: { type: "webhook", verifySignature: true } },
      problems: [{ code: "missingKey", step: "trigger", detail: "key", message: "" }],
    }),
  );
  server.fails.set(
    "apply-proposal",
    new AutomationGraphError({
      problems: [{ code: "missingKey", step: "trigger", detail: "key", message: "" }],
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await userEvent.click(screen.getByRole("button", { name: "Make it my draft" }));
  await expect.element(screen.getByRole("region", { name: "Address to call" })).toBeVisible();
  expect(asked()).toContain("keep-proposal");
});

it("shows what a change adds and changes, on the canvas and in words", async () => {
  await using _start = await freshStart();
  await using screen = await open(change());
  const panel = screen.getByRole("complementary", { name: "Hugo proposes a change" });
  const what = panel.getByRole("region", { name: "What changes" });
  await expect.element(what.getByText(/^Its brief gains:/)).toBeVisible();
  await expect.element(what.getByText("“Say if it is a double.”")).toBeVisible();
  const canvas = screen.getByRole("region", { name: "The automation's steps" });
  await expect.element(canvas.getByText("Changed by Hugo")).toBeVisible();
  await expect.element(canvas.getByText("Added by Hugo")).toBeVisible();
  // Looked at, not edited.
  await expect.element(screen.getByRole("button", { name: /^Add a step/ })).not.toBeInTheDocument();
  await userEvent.click(what.getByRole("button", { name: /Hugo étudie l'issue/ }));
  await expect.element(screen.getByRole("textbox", { name: "Name of the step" })).toBeDisabled();
});

it("tells the owner's waiting changes apart, and that applying runs them too", async () => {
  await using _start = await freshStart();
  const mine = { ...study, title: "Mine" };
  await using screen = await open(
    change({ automation: owned(chain(study), chain(mine)), graph: chain(mine, notify) }),
  );
  const own = screen.getByRole("region", { name: "Your own changes, not applied yet" });
  await expect.element(own.getByText("Applying this proposal makes them run too.")).toBeVisible();
  await expect.element(own.getByText("Mine").first()).toBeVisible();
  await expect.element(screen.getByText("Changed by you")).toBeVisible();
});

it("applies a change and goes to its automation", async () => {
  await using _start = await freshStart();
  await using screen = await open(change());
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
  expect(asked()).toEqual(["apply-proposal"]);
});

it("shows that it works while the server takes its time to apply a change", async () => {
  await using _start = await freshStart();
  const slow = Promise.withResolvers<void>();
  server.applyWaits = slow.promise;
  await using screen = await open(change());
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await expect
    .element(screen.getByRole("button", { name: "Loading Apply the changes" }))
    .toBeDisabled();
  slow.resolve();
  await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
});

const listed = (extra: Partial<AutomationSummary> = {}): AutomationSummary => {
  const { draft: _draft, published: _published, ...summary } = owned(chain(study));
  return { ...summary, lastRun: null, ...extra };
};
const elsewhere: AutomationTrigger = { type: "issueOpened", project: "q" };
const dropped =
  "Apply the changes?\nWhat starts it changes: the 3 starts that are waiting will be dropped.";
// The version it takes the place of may be sound for a newer Yunoo: said each time.
const overUnread =
  "Apply the changes?\nIf the Yunoo it runs on is not up to date, update it first: that may be enough.\nThe version that was running can no longer be read: this change takes its place.";
const givenUp = `${overUnread}\nWhat came in meanwhile will start nothing.`;
const stillGoes = `${overUnread}\nOf what came in meanwhile, only the starts already waiting can still go.`;
const called: AutomationTrigger = { type: "webhook" };
const reached = (allowsUnsigned: boolean) => ({
  ...owned({ ...chain(study), trigger: called }),
  internet: { isOpen: true, allowsUnsigned },
});
const stuck = { ...owned(chain(study)), published: null };

it.each<{
  readonly what: string;
  readonly summary: Partial<AutomationSummary>;
  readonly proposal: Partial<AutomationProposal>;
  readonly says: string | null;
}>([
  {
    what: "starts that wait, for another start",
    summary: { heldStarts: 3 },
    proposal: { graph: { ...chain(notify), trigger: elsewhere } },
    says: dropped,
  },
  {
    what: "starts that wait, for the same start",
    summary: { heldStarts: 3 },
    proposal: { graph: chain(notify) },
    says: null,
  },
  {
    what: "nothing that waits, for another start",
    summary: {},
    proposal: { graph: { ...chain(notify), trigger: elsewhere } },
    says: null,
  },
  {
    what: "one that cannot start, which gives up what came in",
    summary: { cannotStart: "publish", publishGivesUp: true },
    proposal: { automation: stuck, graph: chain(notify) },
    says: givenUp,
  },
  {
    what: "one that cannot start, whose starts that wait still go",
    summary: { cannotStart: "publish", publishGivesUp: true, publishKeepsHeld: true },
    proposal: { automation: stuck, graph: chain(notify) },
    says: stillGoes,
  },
  {
    what: "one that cannot start, for another start than its draft",
    summary: { cannotStart: "publish", publishGivesUp: true, publishKeepsHeld: true },
    proposal: { automation: stuck, graph: { ...chain(notify), trigger: elsewhere } },
    says: givenUp,
  },
  {
    what: "one that cannot start, which gives up nothing",
    summary: { cannotStart: "publish" },
    proposal: { automation: stuck, graph: chain(notify) },
    says: overUnread,
  },
  {
    what: "an address open to the Internet, which it closes",
    summary: {},
    proposal: { automation: reached(false), graph: { ...chain(notify), trigger: called } },
    says: "Apply the changes?\nIts address closes to the Internet, because calls are no longer signed: online services can no longer call it. You can open it again afterwards.",
  },
  {
    what: "nothing, but recalls what an address lets in",
    summary: {},
    proposal: { automation: reached(true), graph: { ...chain(notify), trigger: called } },
    says: "Apply the changes?\nIts address is open to the Internet, and you accepted calls without a signature: whoever knows it will start this new version.",
  },
])("before it is applied, says what is lost of $what", async ({ summary, proposal, says }) => {
  await using _start = await freshStart();
  server.summary = listed(summary);
  await using screen = await open(change(proposal));
  const apply = screen.getByRole("button", { name: "Apply the changes" });
  {
    using asks = confirmHost(false);
    await userEvent.click(apply);
    if (says === null) {
      await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
      expect(asks.questions).toEqual([]);
      return;
    }
    await vi.waitFor(() => expect(asks.questions).toEqual([says]));
    // Told no, nothing is applied; told yes, it is.
    await expect.element(apply).toBeEnabled();
    expect(asked()).toEqual([]);
  }
  using _yes = confirmHost(true);
  await userEvent.click(apply);
  await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
  expect(asked()).toEqual(["apply-proposal"]);
});

it("before it is applied, asks with what the server counts, and again when more came", async () => {
  await using _start = await freshStart();
  const losing = (starts: number) => ({ starts, deletesAddress: true, isMoreUnread: false });
  server.loss = losing(1);
  await using screen = await open(change());
  const apply = screen.getByRole("button", { name: "Apply the changes" });
  const one =
    "Apply the changes?\nIts address will be deleted: calls to it will no longer start this task. 1 start is waiting: it will be dropped and will never go.";
  {
    using asks = confirmHost(false);
    await userEvent.click(apply);
    await vi.waitFor(() => expect(asks.questions).toEqual([one]));
    await expect.element(apply).toBeEnabled();
    expect(asked()).toEqual(["read-publish-loss"]);
  }
  server.fails.set("apply-proposal", new AutomationLossError({ loss: losing(2) }));
  using asks = confirmHost(true);
  await userEvent.click(apply);
  await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
  expect(asks.questions).toEqual([one, expect.stringContaining("2 starts are waiting")]);
  expect(
    server.calls
      .filter(({ command }) => command === "apply-proposal")
      .map(({ input }) => input.agreed),
  ).toEqual([losing(1), losing(2)]);
});

it("applies a change to a paused automation without turning it on, and says so", async () => {
  await using _start = await freshStart();
  await using screen = await open(
    change({ automation: { ...owned(chain(study)), enabled: false } }),
  );
  await expect
    .element(screen.getByText("It is paused, and stays so once this is applied."))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
  expect(asked()).toEqual(["apply-proposal"]);
});

it.each<[Omit<AutomationProblem, "step" | "message">, string]>([
  [{ code: "mergeNeedsApproval" }, "A merge needs your approval before it, on every path."],
  [
    { code: "taskRefused", detail: "past" },
    "The time it was to run has passed. Choose one to come.",
  ],
  [
    { code: "taskRefused", detail: "access" },
    "Your organization does not allow the access this scheduled task has.",
  ],
  [{ code: "taskRefused" }, "This scheduled task cannot be turned on for now."],
])("refused for a reason, says it and keeps the proposal: %o", async (why, said) => {
  await using _start = await freshStart();
  const problem: AutomationProblem = { ...why, step: "tell", message: "In English" };
  await using screen = await open(change());
  server.fails.set("apply-proposal", new AutomationGraphError({ problems: [problem] }));
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  await expect.element(screen.getByText(`Notify me: ${said}`)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Apply the changes" })).toBeEnabled();
});

it("names the steps that a refusal is about, one on each line", async () => {
  await using _start = await freshStart();
  await using screen = await open(change());
  server.fails.set(
    "apply-proposal",
    new AutomationGraphError({
      problems: [
        { code: "required", step: "tell", detail: "message", message: "" },
        { code: "unknownBot", step: "study", detail: "bot", message: "" },
      ],
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Apply the changes" }));
  const alert = screen.getByRole("alert");
  await expect.element(alert).toBeVisible();
  expect((alert.element() as HTMLElement).innerText.split("\n")).toEqual([
    "Hugo étudie l'issue: This bot was deleted. Choose another one: what it had to do is kept.",
    "Notify me: Some of its settings are still empty.",
  ]);
});

it("keeps one line a step when its bot changes the draft that was refused", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed());
  server.fails.set(
    "apply-proposal",
    new AutomationGraphError({
      problems: ["study", "tell"].map((step) => ({
        code: "blockedByPolicy",
        step,
        message: "",
      })),
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  const said = () =>
    (screen.getByRole("alert").element() as HTMLElement).innerText
      .split("\n")
      .map((line) => line.split(":")[0]);
  await vi.waitFor(() => expect(said()).toEqual(["Hugo étudie l'issue", "Notify me"]));
  await happens(() => {
    server.proposal = proposed({ stamp: "s2", message: "I changed it." });
  });
  await expect.element(screen.getByText(/^Hugo changed this draft/).first()).toBeVisible();
  expect(said()).toEqual(expect.arrayContaining(["Hugo étudie l'issue", "Notify me"]));
});

it("out of date, cannot be applied and asks its bot, in its thread, only when told to", async () => {
  await using _start = await freshStart();
  server.shell = {
    modelSelection: { instanceId: "x", model: "y" },
    runtimeMode: "auto",
    interactionMode: "default",
  } as unknown as EnvironmentThreadShell;
  await using screen = await open(change({ isStale: true }));
  await expect.element(screen.getByRole("button", { name: "Apply the changes" })).toBeDisabled();
  await expect.element(screen.getByText("Changed by Hugo")).not.toBeInTheDocument();
  expect(server.turns).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "Ask Hugo to make it again" }));
  await expect
    .element(screen.getByText("You asked Hugo to make it again. The new one will show here."))
    .toBeVisible();
  expect(server.turns).toHaveLength(1);
  expect(server.turns[0]).toContain("(id a1)");
  // Taken back to be made again, then ready: it shows by itself.
  await happens(() => {
    server.proposal = null;
  });
  await expect
    .element(screen.getByText("Hugo is making it again. It will show here once it is ready."))
    .toBeVisible();
});

it("asks in a new thread when the first one is gone", async () => {
  await using _start = await freshStart();
  await using screen = await open(change({ isStale: true, threadId: null }));
  await userEvent.click(screen.getByRole("button", { name: "Ask Hugo to make it again" }));
  await vi.waitFor(() => expect(asked()).toEqual(["ask-bot"]));
});

it("decided in another window, goes to the automation or says it was refused", async () => {
  await using _start = await freshStart();
  {
    await using screen = await open(change());
    await expect.element(screen.getByText("Changed by Hugo")).toBeVisible();
    await happens(() => end("applied"));
    await vi.waitFor(() => expect(pathOf(screen)).toBe(itsPage));
  }
  await using screen = await open(change());
  await expect.element(screen.getByText("Changed by Hugo")).toBeVisible();
  await happens(() => end("refused"));
  await expect.element(screen.getByText("What Hugo prepared was refused.")).toBeVisible();
});

it("gone with its automation, says so and leads to the list", async () => {
  await using _start = await freshStart();
  await using screen = await open(change());
  await expect.element(screen.getByText("Changed by Hugo")).toBeVisible();
  await happens(() => {
    server.proposal = null;
  });
  await expect
    .element(screen.getByText("Hugo took it back, or the automation it changes was deleted."))
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "See the automations" })).toBeVisible();
});

it("only looked at by a device that may not change automations", async () => {
  await using _start = await freshStart();
  server.mayWrite = false;
  await using screen = await open(proposed());
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Throw away" })).not.toBeInTheDocument();
});

const says = (words: string) => [{ text: words }];
const isStep = (part: AutomationStep | AutomationTrigger): part is AutomationStep =>
  "id" in part && "title" in part;
/** An automation with that step, or that start, and the card it has. */
const graphWith = (part: AutomationStep | AutomationTrigger) =>
  isStep(part)
    ? { graph: chain(part), card: part.id }
    : { graph: { ...chain(notify), trigger: part }, card: "trigger" };
const gives = (step: string, ...path: ReadonlyArray<string>) => ({ ref: { step, path } });
const answering: AutomationStep = {
  ...study,
  answers: [
    { key: "level", label: "How bad", kind: "choice", choices: ["1", "2", "3", "4"] },
    { key: "double", label: "A double", kind: "yesNo" },
  ],
};
/** The lines of a section of the panel that say one setting, once it shows. */
const linesOf = async (screen: Screen, section: string, setting: string) => {
  await expect.element(screen.getByRole("region", { name: section })).toBeVisible();
  return [...document.querySelectorAll(`section[aria-label="${section}"] li span.block`)]
    .map((line) => (line.textContent ?? "").replace(/\s+/g, " "))
    .filter((line) => line.startsWith(setting));
};
/** Steps and starts with every setting a bot can write, and how each of them reads. */
const written: ReadonlyArray<{
  readonly part: AutomationStep | AutomationTrigger;
  readonly reads: { readonly [setting: string]: RegExp };
}> = [
  { part: { type: "manual" }, reads: {} },
  { part: { type: "interval", everyMinutes: 47 }, reads: { everyMinutes: /47/ } },
  {
    part: {
      type: "time",
      time: "07:41",
      weekdays: [2],
      timeZone: "Asia/Tokyo",
      ifMissed: "skip",
    },
    reads: {
      time: /07:41/,
      weekdays: /pressed Tue/,
      timeZone: /Tokyo/,
      ifMissed: /missed while this computer was off: it does not start/,
    },
  },
  {
    part: {
      type: "issueOpened",
      project: "p",
      team: "VEL",
      state: "Triage",
      labels: ["urgent"],
      author: "dana",
    },
    reads: {
      project: /Atelier/,
      team: /Only in the team: VEL/,
      state: /The state: Triage/,
      labels: /urgent/,
      author: /Only when opened by: dana/,
    },
  },
  {
    part: { type: "issueChanged", project: "p", change: "label", to: "regression", team: "VEL" },
    reads: {
      project: /Atelier/,
      change: /A label added/,
      to: /regression/,
      team: /Only in the team: VEL/,
    },
  },
  {
    part: { type: "pullRequestOpened", project: "p", labels: ["urgent"], author: "dana" },
    reads: { project: /Atelier/, labels: /urgent/, author: /Only when opened by: dana/ },
  },
  {
    part: {
      type: "webhook",
      verifySignature: false,
      signature: { header: "x-signed", encoding: "hex" },
      ignoreDuplicates: false,
    },
    reads: {
      verifySignature: /It checks the signature of calls: No/,
      signature: /x-signed/,
      ignoreDuplicates: /It ignores a call that came already: No/,
    },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "condition",
      match: "any",
      rules: [
        { left: says("zebra"), operator: "equals", right: says("giraffe") },
        { left: says("okapi"), operator: "equals", right: says("gnu") },
      ],
    },
    reads: {
      match: /At least one holds/,
      rules: /Its rules: “zebra” is “giraffe” · “okapi” is “gnu”/,
    },
  },
  {
    part: { id: "it", title: "It", type: "wait", duration: { amount: 43, unit: "days" } },
    reads: { duration: /43/ },
  },
  {
    part: { id: "it", title: "It", type: "notify", message: says("zebra") },
    reads: { message: /zebra/ },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "approval",
      question: says("zebra"),
      approveLabel: "Send them",
      refuseLabel: "Leave them",
      timeout: { amount: 29, unit: "days" },
      onTimeout: "approve",
    },
    reads: {
      question: /zebra/,
      approveLabel: /Send them/,
      refuseLabel: /Leave them/,
      timeout: /How long it waits for your answer: 29 days/,
      onTimeout: /it goes on as if you had approved/,
    },
  },
  {
    part: { id: "it", title: "It", type: "workflow", workflow: "nightly", payload: says("zebra") },
    reads: { workflow: /nightly/, payload: /What it gives the workflow: zebra/ },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "issue",
      action: "comment",
      project: "p",
      issue: says("VEL-9"),
      body: says("zebra"),
    },
    reads: {
      action: /Comment on the issue/,
      project: /Its project: Atelier/,
      issue: /VEL-9/,
      body: /zebra/,
    },
  },
  {
    part: { id: "it", title: "It", type: "issue", action: "create", issueTitle: says("okapi") },
    reads: { issueTitle: /okapi/ },
  },
  {
    part: { id: "it", title: "It", type: "issue", action: "setState", state: "Todo" },
    reads: { state: /Todo/ },
  },
  {
    part: { id: "it", title: "It", type: "issue", action: "setPriority", priority: "urgent" },
    reads: { priority: /Urgent/ },
  },
  {
    part: { id: "it", title: "It", type: "issue", action: "replaceLabels", labels: ["regression"] },
    reads: { labels: /regression/ },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "issue",
      action: "replaceAssignees",
      assignee: says("dana"),
    },
    reads: { assignee: /dana/ },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "bot",
      bot: hugo.id,
      brief: says("zebra"),
      answers: [{ key: "double", label: "Is it a double" }],
      project: "q",
      runtimeMode: "full-access",
      timeout: { amount: 29, unit: "days" },
    },
    reads: {
      bot: /Hugo/,
      brief: /zebra/,
      answers: /Is it a double/,
      project: /Its project: Boutique/,
      runtimeMode: /Its permissions: it does everything without asking you first/,
      timeout: /The time it has: 29 days/,
    },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "bot",
      bot: "lea",
      environment: "vps",
      project: "far-away",
      runtimeMode: "auto",
      timeout: { amount: 29, unit: "days" },
    },
    reads: {
      bot: /Its bot: lea/,
      environment: /Its machine: vps/,
      project: /Its project: .+/,
      runtimeMode: /Its permissions: it does routine things without asking you/,
      timeout: /The time it has: 29 days/,
    },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "pullRequest",
      action: "comment",
      project: "p",
      pullRequest: says("pull/9"),
      body: says("zebra"),
    },
    reads: {
      action: /Comment on the pull request/,
      project: /Its project: Atelier/,
      pullRequest: /pull\/9/,
      body: /zebra/,
    },
  },
  {
    part: { type: "scheduledTask", schedule: { type: "interval", everyMs: 90_000 } },
    reads: { schedule: /When it starts: Every 90 seconds/ },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "prompt",
      prompt: "zebra",
      threadTitle: "giraffe",
      project: "q",
      bot: hugo.id,
      threadMode: "fresh_session",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "plan",
    },
    reads: {
      prompt: /Its prompt: zebra/,
      threadTitle: /The title of its thread: giraffe/,
      project: /Its project: Boutique/,
      bot: /Its bot: Hugo/,
      threadMode: /Where it writes: One thread, fresh session each run/,
      workspaceStrategy: /Its workspace: .*root/,
      modelSelection: /Its model: .*gpt-5\.4/,
      runtimeMode: /Its permissions: it does everything without asking you first/,
      interactionMode: /How it works: plan/,
    },
  },
  {
    part: { id: "it", title: "It", type: "pullRequest", action: "label", labels: ["regression"] },
    reads: { labels: /regression/ },
  },
  {
    part: { id: "it", title: "It", type: "pullRequest", action: "merge", mergeMethod: "squash" },
    reads: { mergeMethod: /How it merges: squash/ },
  },
];

// The formats a bot is given hold these same settings: `automationFormats.test.ts` checks it.
it("a setting added to a step or a start has to be shown or said to the owner", () => {
  const settingsOf = (union: typeof AutomationStep | typeof AutomationTrigger) =>
    union.members.flatMap((member) =>
      "schema" in member && "type" in member.schema.fields
        ? [
            [
              String(member.schema.fields.type.ast.literal),
              Object.keys(member.schema.fields)
                .filter((name) => !["id", "title", "type"].includes(name))
                .toSorted(),
            ] as const,
          ]
        : [],
    );
  const read = new Map<string, Set<string>>();
  for (const { part, reads } of written) {
    read.set(part.type, new Set([...(read.get(part.type) ?? []), ...Object.keys(reads)]));
  }
  expect(
    Object.fromEntries([...read].map(([type, names]) => [type, [...names].toSorted()])),
  ).toEqual(Object.fromEntries([...settingsOf(AutomationTrigger), ...settingsOf(AutomationStep)]));
});

it.each(written.map((each) => [each.part.type, Object.keys(each.reads).join(", "), each] as const))(
  "each setting of a new %s is in plain sight or said: %s",
  async (_type, _settings, { part, reads }) => {
    await using _start = await freshStart();
    const { graph, card } = graphWith(part);
    await using screen = await open(proposed({ graph }));
    await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
    const said = seenIn(
      document.querySelector('section[aria-label="What the canvas does not show"]'),
    );
    await openCard(card);
    const panel = seenIn(await openedPanel());
    for (const [setting, looks] of Object.entries(reads)) {
      expect(`${said}\n${panel}`, setting).toMatch(looks);
    }
  },
);

const known = { states: ["Todo", "Done"], labels: ["urgent"] };
const lost = [gives("study", "answers", "level", "x")];
const isLost = /answers\.level\.x/;
/**
 * What the panel shows by itself, set to a value the app does not know and the server takes. Where
 * it takes only what the app knows, as an hour or a day, to one no field starts with.
 */
const unknown: typeof written = [
  { part: { type: "interval", everyMinutes: 527_040 }, reads: { everyMinutes: /527040/ } },
  {
    part: { type: "time", time: "23:59", weekdays: [0, 6], timeZone: "Mars/Olympus" },
    reads: {
      time: /23:59/,
      weekdays: /pressed Sat[^]*pressed Sun/,
      timeZone: /Mars\/Olympus/,
    },
  },
  {
    part: { type: "issueOpened", project: "gone", labels: ["no-such-label"] },
    reads: { project: /gone/, labels: /no-such-label/ },
  },
  {
    part: { type: "issueChanged", project: "gone", change: "milestone", to: "v2" },
    reads: { project: /gone/, change: /milestone/, to: /v2/ },
  },
  {
    part: { type: "issueChanged", project: "p", change: "state", to: "No such state" },
    reads: { to: /No such state/ },
  },
  {
    part: { type: "pullRequestOpened", project: "gone", labels: ["no-such-label"] },
    reads: { project: /gone/, labels: /no-such-label/ },
  },
  {
    part: { id: "it", title: "It", type: "wait", duration: { amount: 43, unit: "weeks" } },
    reads: { duration: /weeks[^]*43/ },
  },
  {
    part: { id: "it", title: "It", type: "notify", message: lost },
    reads: { message: isLost },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "approval",
      question: lost,
      approveLabel: "Send them",
      refuseLabel: "Leave them",
    },
    reads: { question: isLost, approveLabel: /Send them/, refuseLabel: /Leave them/ },
  },
  {
    part: { id: "it", title: "It", type: "workflow", workflow: "no-such-workflow" },
    reads: { workflow: /no-such-workflow/ },
  },
  {
    part: { id: "it", title: "It", type: "issue", action: "archive", project: "p", issue: lost },
    reads: { action: /archive/, issue: isLost },
  },
  {
    part: { id: "it", title: "It", type: "issue", action: "comment", issue: lost, body: lost },
    reads: { body: isLost },
  },
  {
    part: { id: "it", title: "It", type: "issue", action: "create", issueTitle: lost },
    reads: { issueTitle: isLost },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "issue",
      action: "setState",
      project: "p",
      issue: lost,
      state: "No such state",
    },
    reads: { state: /No such state/ },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "issue",
      action: "setPriority",
      issue: lost,
      priority: "blocker",
    },
    reads: { priority: /blocker/ },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "issue",
      action: "replaceLabels",
      project: "p",
      issue: lost,
      labels: ["no-such-label"],
    },
    reads: { labels: /no-such-label/ },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "issue",
      action: "replaceAssignees",
      issue: lost,
      assignee: lost,
    },
    reads: { assignee: isLost },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "bot",
      bot: "no-such-bot",
      brief: lost,
      answers: [{ key: "due", label: "Due on", kind: "date" }],
    },
    reads: { bot: /Deleted bot/, brief: isLost, answers: /Due on[^]*date/ },
  },
  {
    part: { id: "it", title: "It", type: "pullRequest", action: "close", pullRequest: lost },
    reads: { action: /close/, pullRequest: isLost },
  },
  {
    part: { id: "it", title: "It", type: "pullRequest", action: "comment", body: lost },
    reads: { body: isLost },
  },
  {
    part: {
      id: "it",
      title: "It",
      type: "pullRequest",
      action: "label",
      project: "p",
      labels: ["no-such-label"],
    },
    reads: { labels: /no-such-label/ },
  },
];

const takesStep = Schema.is(AutomationStep);
const takesStart = Schema.is(AutomationTrigger);
it("what a panel shows by itself has to be tried with a value the app does not know", () => {
  const tried = new Map<string, Set<string>>();
  for (const { part, reads } of unknown) {
    tried.set(part.type, new Set([...(tried.get(part.type) ?? []), ...Object.keys(reads)]));
  }
  expect(
    Object.fromEntries([...tried].map(([type, names]) => [type, [...names].toSorted()])),
  ).toEqual(
    Object.fromEntries(
      Object.entries(SHOWN).flatMap(([type, names]) =>
        names.length === 0 ? [] : [[type, names.toSorted()]],
      ),
    ),
  );
});

it.each(unknown.map((each) => [each.part.type, Object.keys(each.reads).join(", "), each] as const))(
  "a value the app does not know in a %s reads as it is written: %s",
  async (_type, _settings, { part, reads }) => {
    await using _start = await freshStart();
    server.names = known;
    // The server takes it in a draft.
    expect(isStep(part) ? takesStep(part) : takesStart(part)).toBe(true);
    const { graph, card } = isStep(part)
      ? { graph: chain(answering, part), card: part.id }
      : graphWith(part);
    await using screen = await open(proposed({ graph }));
    await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
    const said = seenIn(
      document.querySelector('section[aria-label="What the canvas does not show"]'),
    );
    await openCard(card);
    const panel = seenIn(await openedPanel());
    for (const [setting, looks] of Object.entries(reads)) {
      expect(`${said}\n${panel}`, setting).toMatch(looks);
    }
  },
);

const asksToChoose = /Choose(…| an? (?:info|bot))/;
it.each<{ readonly what: string; readonly part: AutomationStep | AutomationTrigger }>([
  { what: "the project of a start", part: { type: "issueOpened", project: "gone" } },
  { what: "what changes", part: { type: "issueChanged", project: "p", change: "size", to: "v2" } },
  {
    what: "a start of a newer version",
    part: { type: "unsupported", original: { type: "commitPushed" } },
  },
  {
    what: "the unit of a wait",
    part: { id: "it", title: "It", type: "wait", duration: { amount: 2, unit: "weeks" } },
  },
  {
    what: "the project, the action and the priority of an issue",
    part: {
      id: "it",
      title: "It",
      type: "issue",
      action: "setPriority",
      project: "gone",
      issue: says("VEL-9"),
      priority: "blocker",
    },
  },
  {
    what: "the item that started it, of another kind",
    part: {
      id: "it",
      title: "It",
      type: "pullRequest",
      action: "merge",
      project: "p",
      pullRequest: [gives("trigger", "url")],
    },
  },
  {
    what: "a bot that is not there",
    part: { id: "it", title: "It", type: "bot", bot: "no-such-bot", brief: says("Hi") },
  },
  {
    what: "the info and the choice of a rule",
    part: {
      id: "it",
      title: "It",
      type: "condition",
      rules: [
        { left: says("okapi"), operator: "soundsLike", right: says("gnu") },
        { left: [gives("study", "answers", "level")], operator: "equals", right: says("9") },
        { left: [gives("study", "answers", "double")], operator: "equals", right: lost },
      ],
    },
  },
])("never asks to choose what is set: $what", async ({ part }) => {
  await using _start = await freshStart();
  server.names = known;
  const { graph, card } = isStep(part)
    ? { graph: chain(answering, part), card: part.id }
    : graphWith(part);
  await using screen = await open(proposed({ graph }));
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  await openCard(card);
  expect(seenIn(await openedPanel())).not.toMatch(asksToChoose);
});

it("still asks to choose what is not set", async () => {
  await using _start = await freshStart();
  await using screen = await open(
    proposed({ graph: chain({ id: "it", title: "It", type: "issue" }) }),
  );
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  await openCard("it");
  expect(seenIn(await openedPanel())).toMatch(asksToChoose);
});

it("shows the rule of a condition whole in its panel, whatever a bot wrote in it", async () => {
  await using _start = await freshStart();
  const rules = [
    { left: [{ text: "v2 " }, gives("trigger", "title")], operator: "soundsLike", right: lost },
    { left: [gives("study", "answers", "level")], operator: "greaterThan", right: says("9") },
    { left: [gives("study", "answers", "double")], operator: "equals", right: lost },
  ];
  const graph = chain(answering, { id: "it", title: "It", type: "condition", rules });
  await using screen = await open(proposed({ graph }));
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  await openCard("it");
  expect(seenIn(await openedPanel())).toMatch(
    /v2[^]*Title[^]*soundsLike[^]*answers\.level\.x[^]*How bad[^]*is more than[^]*9[^]*A double[^]*answers\.level\.x/,
  );
});

it("shows permissions and a project of its bot it does not know as they are written", async () => {
  await using _start = await freshStart();
  const step: AutomationStep = { ...study, runtimeMode: "unbound", project: "gone" };
  await using screen = await open(proposed({ graph: chain(step) }));
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  await openCard(step.id);
  await openedPanel();
  await userEvent.click(screen.getByRole("button", { name: /^Advanced options/ }));
  await expect
    .element(screen.getByRole("combobox", { name: "Permissions" }))
    .toHaveTextContent("unbound");
  await expect.element(screen.getByRole("combobox", { name: "Project" })).toHaveTextContent("gone");
});

it.each<{
  readonly what: string;
  readonly project: string;
  readonly said: string;
  readonly shown: string;
}>([
  { what: "its id", project: "q", said: "Boutique", shown: "Boutique" },
  { what: "its folder", project: "/work/q", said: "Boutique", shown: "Boutique" },
  { what: "its folder and a slash", project: "/work/q/", said: "Boutique", shown: "Boutique" },
  {
    what: "a folder of no project",
    project: "/work/none",
    said: "/work/none",
    shown: "/work/none",
  },
])("always says the project a step writes in, by $what", async ({ project, said, shown }) => {
  const steps: ReadonlyArray<AutomationStep> = [
    {
      id: "it",
      title: "File it",
      type: "issue",
      action: "create",
      project,
      issueTitle: says("Hi"),
    },
    {
      id: "it",
      title: "Merge it",
      type: "pullRequest",
      action: "merge",
      project,
      pullRequest: says("pull/9"),
    },
  ];
  for (const step of steps) {
    await using _start = await freshStart();
    await using screen = await open(proposed({ graph: chain(step) }));
    expect(await linesOf(screen, "What the canvas does not show", "Its project")).toEqual([
      `Its project: ${said}`,
    ]);
    await openCard("it");
    await openedPanel();
    await expect
      .element(screen.getByRole("combobox", { name: "Project" }))
      .toHaveTextContent(shown);
  }
});

it("says that the bot of a step was deleted, in the change as in the settings", async () => {
  await using _start = await freshStart();
  const gone = BotId.make("no-such-bot");
  await using screen = await open(change({ graph: chain({ ...study, bot: gone }) }));
  await expect.element(screen.getByText("Changed by Hugo")).toBeVisible();
  expect(seenIn(document.body)).toContain("Deleted bot");
  expect(seenIn(document.body)).not.toContain("no-such-bot");
  await openCard("study");
  await expect
    .element(page.getByRole("button", { name: "Bot", exact: true }))
    .toHaveTextContent("Deleted bot");
  expect(seenIn(document.body)).toContain("Deleted bot");
  expect(seenIn(document.body)).not.toContain("no-such-bot");
});

it("knows the service of a project named by its folder", async () => {
  await using _start = await freshStart();
  const trigger: AutomationTrigger = { type: "issueOpened", project: "/work/p" };
  await using screen = await open(proposed({ graph: { ...chain(notify), trigger } }));
  const panel = screen.getByRole("complementary", { name: "Hugo's draft" });
  await expect.element(panel.getByText("Not connected")).toBeVisible();
  await expect.element(screen.getByText("Linear, Atelier")).toBeVisible();
});

it.each(
  written
    // Neither has a place to type in.
    .filter(({ part }) => part.type !== "manual" && part.type !== "scheduledTask")
    .map((each) => [each.part.type, Object.keys(each.reads).join(", "), each] as const),
)(
  "typing in a proposed %s changes nothing of what it shows: %s",
  async (_type, _names, { part }) => {
    await using _start = await freshStart();
    const { graph, card } = graphWith(part);
    await using screen = await open(change({ graph }));
    await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
    await openCard(card);
    await typesNothing(await openedPanel());
    expect(asked()).toEqual([]);
  },
);

it("opens a change with every step in sight, in a window too small for them", async () => {
  await using _start = await freshStart();
  await page.viewport(1100, 640);
  const tell = (name: string): AutomationStep => ({ ...notify, id: name, title: name });
  const names = ["one", "two", "three", "four"];
  const graph: AutomationGraph = {
    trigger: { type: "issueOpened", project: "p" },
    steps: [
      { ...study, id: "first" },
      { id: "ask", title: "Ask", type: "approval", question: says("Send them?") },
      ...names.map(tell),
    ],
    links: [
      { from: "trigger", to: "first" },
      { from: "first", to: "ask" },
      { from: "ask", branch: "yes", to: "one" },
      { from: "ask", branch: "no", to: "two" },
      { from: "one", to: "three" },
      { from: "two", to: "four" },
    ],
  };
  await using screen = await open(change({ graph }));
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  const box = screen
    .getByRole("region", { name: "The automation's steps" })
    .element()
    .getBoundingClientRect();
  const cards = [...document.querySelectorAll("[data-step]")].map((card) =>
    card.getBoundingClientRect(),
  );
  expect(cards).toHaveLength(7);
  for (const card of cards) {
    expect(card.top).toBeGreaterThanOrEqual(box.top);
    expect(card.left).toBeGreaterThanOrEqual(box.left);
    expect(card.right).toBeLessThanOrEqual(box.right);
    expect(card.bottom).toBeLessThanOrEqual(box.bottom);
  }
});

it("never opens a long change smaller than what can be read", async () => {
  await using _start = await freshStart();
  const steps = Array.from({ length: 14 }, (_, index): AutomationStep => ({
    ...notify,
    id: `tell${index}`,
  }));
  await using screen = await open(change({ graph: chain(...steps) }));
  await expect.element(screen.getByText(/^75.%$/)).toBeVisible();
});

const changesSaid = (screen: Screen) => linesOf(screen, "What changes", "Its permissions");

const decides: Extract<AutomationStep, { readonly type: "condition" }> = {
  id: "level",
  title: "Is it urgent",
  type: "condition",
  rules: [
    { left: [gives("study", "answers", "level")], operator: "greaterThan", right: says("2") },
    { left: [gives("study", "answers", "level")], operator: "lessThan", right: says("4") },
    { left: [gives("study", "answers", "level")], operator: "contains", right: says("3") },
    { left: [gives("study", "answers", "double")], operator: "equals", right: says("true") },
    {
      left: [{ text: "v2 " }, gives("trigger", "title"), gives("read", "title")],
      operator: "equals",
      right: [{ text: "v2 " }, gives("trigger", "labels", "name")],
    },
    { left: [gives("trigger", "body")], operator: "isEmpty", right: says("okapi") },
  ],
};
const reading: AutomationStep = {
  id: "read",
  title: "Read the other",
  type: "issue",
  action: "read",
  project: "p",
  issue: says("VEL-9"),
};
const decided =
  "Its rules: [How bad, from “Hugo étudie l'issue”] is more than “2”" +
  " · [How bad, from “Hugo étudie l'issue”] is less than “4”" +
  " · [How bad, from “Hugo étudie l'issue”] contains “3”" +
  " · [A double, from “Hugo étudie l'issue”] is Yes" +
  " · “v2 [Title][Title, from “Read the other”]” is “v2 [Labels]”" +
  " · [Description] is empty";

it("says the rules of a new condition whole, its list of comparisons having them or not", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed({ graph: chain(answering, reading, decides) }));
  const section = "What the canvas does not show";
  expect(await linesOf(screen, section, "Its rules")).toEqual([decided]);
  expect(await linesOf(screen, section, "It takes the yes path when")).toEqual([
    "It takes the yes path when: All the rules hold",
  ]);
  // Its card sums them up: said whole, they are not summed up above it too.
  expect(seenIn(document.querySelector(`section[aria-label="${section}"]`))).not.toMatch(
    /By .*rule/,
  );
});

it("says that a new condition has no rule", async () => {
  await using _start = await freshStart();
  await using screen = await open(proposed({ graph: chain({ ...decides, rules: [] }) }));
  expect(await linesOf(screen, "What the canvas does not show", "Its rules")).toEqual([
    "Its rules: none",
  ]);
});

it("says the rules of a condition added to an automation, and of one changed", async () => {
  await using _start = await freshStart();
  {
    await using screen = await open(
      change({
        automation: owned(chain(answering, reading)),
        graph: chain(answering, reading, decides),
      }),
    );
    expect(await linesOf(screen, "What changes", "Its rules")).toEqual([decided]);
  }
  const [rule] = decides.rules;
  if (rule === undefined) throw new Error("It has rules.");
  const more = (words: string): AutomationStep => ({
    ...decides,
    rules: [{ ...rule, right: says(words) }],
  });
  await using screen = await open(
    change({
      automation: owned(chain(answering, more("2"))),
      graph: chain(answering, more("3")),
    }),
  );
  expect(await linesOf(screen, "What changes", "Its rules")).toEqual([
    expect.stringMatching(/is more than “2” → .*is more than “3”$/),
  ]);
});

const comments = (extra: { readonly issue?: AutomationValue }): AutomationStep => ({
  id: "it",
  title: "It",
  type: "issue",
  action: "comment",
  project: "p",
  body: says("Hi"),
  ...extra,
});
it.each<{
  readonly what: string;
  readonly graph: AutomationGraph;
  readonly said: ReadonlyArray<string>;
}>([
  {
    what: "nothing of the issue that starts it, which its field names",
    graph: chain(comments({ issue: [gives("trigger", "url")] })),
    said: [],
  },
  {
    what: "another info of what starts it",
    graph: chain(comments({ issue: [gives("trigger", "title")] })),
    said: ["What it acts on: [Title]"],
  },
  {
    what: "an info without a name, whole",
    graph: chain(comments({ issue: [gives("trigger", "parent", "url")] })),
    said: ["What it acts on: [parent.url]"],
  },
  {
    what: "the link another step gives",
    graph: chain(reading, comments({ issue: [gives("read", "url")] })),
    said: ["What it acts on: VEL-9", "What it acts on: [Link, from “Read the other”]"],
  },
  {
    what: "what starts it when that is no issue",
    graph: {
      ...chain(comments({ issue: [gives("trigger", "url")] })),
      trigger: { type: "pullRequestOpened", project: "p" },
    },
    said: ["What it acts on: [Link]"],
  },
  {
    what: "another info for a pull request too",
    graph: {
      ...chain({
        id: "it",
        title: "It",
        type: "pullRequest",
        action: "merge",
        project: "p",
        pullRequest: [gives("trigger", "body")],
      }),
      trigger: { type: "pullRequestOpened", project: "p" },
    },
    said: ["What it acts on: [Description]"],
  },
])("says what a step acts on: $what", async ({ graph, said }) => {
  await using _start = await freshStart();
  await using screen = await open(proposed({ graph }));
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  const lines = [...document.querySelectorAll("aside li span.block")]
    .map((line) => (line.textContent ?? "").replace(/\s+/g, " "))
    .filter((line) => line.startsWith("What it acts on"));
  expect(lines).toEqual(said);
});

it("does not show another info of what starts it as the issue that starts it", async () => {
  await using _start = await freshStart();
  await using screen = await open(
    proposed({ graph: chain(comments({ issue: [gives("trigger", "title")] })) }),
  );
  await expect.element(screen.getByText("I read each new issue.")).toBeVisible();
  await openCard("it");
  const panel = seenIn(await openedPanel());
  expect(panel).not.toContain("The one that started it");
  expect(panel).toMatch(/One I name[^]*Title/);
});

it("says that a bot asks no more when another start takes that away, its step unchanged", async () => {
  await using _start = await freshStart();
  const hourly: AutomationGraph = {
    ...chain(study),
    trigger: { type: "interval", everyMinutes: 60 },
  };
  const proposal = change({ automation: owned(chain(study)), graph: hourly });
  {
    await using screen = await open(proposal);
    expect(await changesSaid(screen)).toEqual([
      expect.stringMatching(
        /it asks you before it acts → .*it does everything without asking you first$/,
      ),
    ]);
    // Not to be read past: in the colour of a warning, as when the step itself says it.
    await expect
      .element(screen.getByText("it does everything without asking you first"))
      .toHaveClass("text-warning-foreground");
  }
  // This bot always asks: the other start gives it nothing more.
  server.isSupervised = true;
  await using screen = await open(proposal);
  expect(await changesSaid(screen)).toEqual([]);
});

it("says what the bot of a new automation may do when its step says nothing of it", async () => {
  await using _start = await freshStart();
  const graph: AutomationGraph = { ...chain(study), trigger: { type: "manual" } };
  await using screen = await open(proposed({ graph }));
  expect(await linesOf(screen, "What the canvas does not show", "Its permissions")).toEqual([
    "Its permissions: it does everything without asking you first",
  ]);
  await expect
    .element(screen.getByText("it does everything without asking you first"))
    .toHaveClass("text-warning-foreground");
});

it("says how freely a step lets its bot act, never more than the bot itself may", async () => {
  await using _start = await freshStart();
  const freely: AutomationStep = { ...study, runtimeMode: "full-access" };
  const proposal = change({
    automation: owned(chain({ ...study, runtimeMode: "auto" })),
    graph: chain(freely, { ...freely, id: "more", title: "More" }),
  });
  {
    await using screen = await open(proposal);
    expect(await changesSaid(screen)).toEqual([
      expect.stringMatching(/routine things without asking you → .*everything without asking you/),
      "Its permissions: it does everything without asking you first",
    ]);
  }
  server.isSupervised = true;
  await using screen = await open(proposal);
  expect(await changesSaid(screen)).toEqual([
    "Its permissions: changed, with the same words",
    "Its permissions: it asks you before it acts",
  ]);
});

it("says what a step's bot may do once its own setting is taken away", async () => {
  await using _start = await freshStart();
  await using screen = await open(
    change({ automation: owned(chain({ ...study, runtimeMode: "auto" })), graph: chain(study) }),
  );
  // Anyone may open the issue that starts it: its bot asks first.
  expect(await changesSaid(screen)).toEqual([
    expect.stringMatching(/routine things without asking you → .*it asks you before it acts$/),
  ]);
});

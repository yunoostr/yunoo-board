import { AsyncResult, Atom } from "effect/reactivity";
import * as Cause from "effect/Cause";
import {
  EnvironmentId,
  WorkflowRequestError,
  type WorkflowQuestion,
  type WorkflowRun,
} from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page as browserPage, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WorkflowInbox, type WorkflowsScope } from "./WorkflowInbox";

const environmentId = EnvironmentId.make("laptop");
const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();
const run = (runId: string, title: string): WorkflowRun => ({
  runId,
  workflow: "issue-triage",
  version: 1,
  title,
  status: "waiting",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: at(0),
  updatedAt: at(0),
  endedAt: null,
});
const question = (runId: string, minute: number): WorkflowQuestion => ({
  runId,
  name: "triage",
  request: { title: `${runId}: bug or intended?`, choices: ["Bug", "Intended"] },
  askedAt: at(minute),
  thread: null,
});

const state = vi.hoisted(() => ({
  live: { query: "live" },
  snapshot: { workflows: [], runs: [], questions: [] } as {
    workflows: ReadonlyArray<unknown>;
    runs: ReadonlyArray<unknown>;
    questions: ReadonlyArray<unknown>;
  },
  /** Runs the list leaves out, as the server reads one on its own. */
  unlisted: {} as Record<string, { run: unknown; questions: ReadonlyArray<unknown> }>,
  /** Set when reading a run on its own fails other than with the server's answer. */
  lookupError: null as string | null,
  commands: [] as Array<unknown>,
  fail: null as string | null,
  /** The server's own refusal of the answer. */
  refusal: null as WorkflowRequestError | null,
  references: {} as Record<string, ReadonlyArray<unknown>>,
  // What the live subscription says once an answer lands.
  onAnswer: null as (() => void) | null,
  // Holds the answer's reply until it settles, as on a slow connection.
  reply: null as Promise<void> | null,
}));
const canOperate = Atom.make(true);

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      workflowsLive: (() => state.live) as never,
      workflowRun: ((target: { readonly input: { readonly runId: string } }) =>
        target.input) as never,
      answerWorkflowQuestion: {
        ...actual.serverEnvironment.answerWorkflowQuestion,
        permissionAtom: () => canOperate,
      },
    },
  };
});
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((request: unknown) => {
    const answered = (data: unknown) => ({ data, error: null, isPending: false, refresh: vi.fn() });
    if (request === null) return answered(null);
    if (request === state.live) return answered(state.snapshot);
    const runId = (request as { runId?: string }).runId ?? "";
    if (state.snapshot.runs.some((listed) => (listed as { runId?: string }).runId === runId)) {
      return answered({ run: null, steps: [], references: state.references[runId] ?? [] });
    }
    // A run the list leaves out is read on its own; the server has no run a stale link names.
    const unlisted = state.unlisted[runId];
    if (unlisted !== undefined) {
      return answered({ ...unlisted, steps: [], references: state.references[runId] ?? [] });
    }
    const message = `Workflow run ${runId} was not found.`;
    return {
      data: null,
      error: state.lookupError ?? message,
      failure:
        state.lookupError === null ? new WorkflowRequestError({ message }) : new Error("offline"),
      isPending: false,
      refresh: vi.fn(),
    };
  }) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: { readonly input: unknown }) => {
    state.commands.push(value.input);
    if (state.fail === null) state.onAnswer?.();
    const result =
      state.refusal !== null
        ? AsyncResult.failure(Cause.fail(state.refusal))
        : state.fail === null
          ? AsyncResult.success(undefined)
          : AsyncResult.failure(Cause.fail({ problem: state.fail }));
    return (state.reply ?? Promise.resolve()).then(() => result);
  }) as never,
}));
// Doubles for the Issues and Pull requests pages' own views: no tracker is read or written.
vi.mock("../issue/IssueDetailPanel", () => ({
  IssueDetailPanel: ({ reference }: { readonly reference: { scope: string; key: string } }) => (
    <div>
      <p>{`Issue view ${reference.scope}#${reference.key}`}</p>
      <button type="button">Close issue</button>
    </div>
  ),
}));
vi.mock("../pullRequest/PullRequestDetailPanel", () => ({
  PullRequestDetailPanel: ({
    reference,
  }: {
    readonly reference: { repository: string; number: number };
  }) => (
    <div>
      <p>{`Pull request view ${reference.repository}#${reference.number}`}</p>
      {/* The real view keeps its composer mounted as a non-modal popup. */}
      <div role="dialog" aria-label="Pull request composer" />
    </div>
  ),
}));
vi.mock("./WorkflowThreadPane", () => ({
  default: () => null,
  WorkflowThreadTabLabel: () => "Agent",
  useOpenThreadPage: () => vi.fn(),
}));
vi.mock(import("../../state/peerLinks"), async (original) => ({
  ...(await original()),
  useLinkedEnvironments: (() => new Map()) as never,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: ((id: EnvironmentId | null) =>
    id === environmentId ? { environmentId, label: "Laptop" } : null) as never,
}));
// The run detail is the Runs view's own; here only where it shows and how it comes back matters.
vi.mock(import("./WorkflowRunFeed"), async (original) => ({
  ...(await original()),
  WorkflowRunFeed: (({
    node,
    onDecide,
    context,
    referencesAfter,
  }: {
    readonly node: { readonly run: { readonly title: string } };
    readonly onDecide?: () => void;
    readonly context?: React.ReactNode;
    readonly referencesAfter?: React.ReactNode;
  }) => (
    <div>
      {context}
      <p>{`Run detail ${node.run.title}`}</p>
      {referencesAfter}
      <button type="button" onClick={() => onDecide?.()}>
        Go to decision
      </button>
    </div>
  )) as never,
}));
vi.mock("../ChatMarkdown", () => ({
  default: ({ text }: { readonly text: string }) => <div>{text}</div>,
}));

async function desktop() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  await browserPage.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => browserPage.viewport(width, height) };
}

const selectedRow = () => document.querySelector("[role=option][aria-selected=true]")?.textContent;

/** Fresh mock state for each test, before it sets its own. */
function setup() {
  state.unlisted = {};
  state.lookupError = null;
  state.commands = [];
  state.fail = null;
  state.refusal = null;
  state.references = {};
  state.onAnswer = null;
  state.reply = null;
}

describe("WorkflowInbox", () => {
  it("answers only on confirm, stays put on failure, advances on success, and ends clear", async () => {
    setup();
    await using _ = await desktop();
    state.snapshot = {
      workflows: [],
      runs: [run("a", "#1 Crash"), run("b", "#2 Slow")],
      questions: [question("a", 1), question("b", 2)],
    };
    state.commands = [];
    state.fail = "This question is no longer open";
    await using screen = await render(
      <WorkflowInbox
        environmentId={environmentId}
        scope="needs-you"
        selectedRunId={null}
        runOpen={false}
        onOpenRunDetail={vi.fn()}
        onCloseRunDetail={vi.fn()}
        onOpenRun={vi.fn()}
        shownTab={null}
        onOpenReference={vi.fn()}
        onCloseLinked={vi.fn()}
        onOpenThread={vi.fn()}
        onOpenDefinitions={vi.fn()}
      />,
    );
    await expect.element(screen.getByText("a: bug or intended?")).toBeVisible();

    // A number arms the choice; nothing is sent until Enter.
    await userEvent.keyboard("1");
    expect(state.commands).toEqual([]);
    await expect.element(screen.getByText("Answer Bug? Press", { exact: false })).toBeVisible();

    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByText("This question is no longer open", { exact: false }))
      .toBeVisible();
    expect(selectedRow()).toContain("#1 Crash");

    state.fail = null;
    await userEvent.keyboard("1");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("b: bug or intended?")).toBeVisible();
    // The answered row keeps its place, showing what was said.
    expect(document.querySelector("[role=option]")?.textContent).toContain("Bug");

    await screen.getByRole("button", { name: /Intended/ }).click();
    await expect.element(screen.getByText("Queue clear.")).toBeVisible();
    expect(state.commands).toEqual([
      { runId: "a", name: "triage", choice: "Bug" },
      { runId: "a", name: "triage", choice: "Bug" },
      { runId: "b", name: "triage", choice: "Intended" },
    ]);
  });

  const inbox = (scope: WorkflowsScope, selectedRunId: string | null = null) => (
    <WorkflowInbox
      environmentId={environmentId}
      scope={scope}
      selectedRunId={selectedRunId}
      runOpen={false}
      onOpenRunDetail={vi.fn()}
      onCloseRunDetail={vi.fn()}
      onOpenRun={vi.fn()}
      shownTab={null}
      onOpenReference={vi.fn()}
      onCloseLinked={vi.fn()}
      onOpenThread={vi.fn()}
      onOpenDefinitions={vi.fn()}
    />
  );
  const asking = {
    workflows: [],
    runs: [run("a", "#1 Crash"), run("b", "#2 Slow")],
    questions: [question("a", 1), question("b", 2)],
  };
  /** The other window's answer was taken: the question is gone and its run is over. */
  const answeredElsewhere = {
    workflows: [],
    runs: [{ ...run("a", "#1 Crash"), status: "completed", endedAt: at(3) }, run("b", "#2 Slow")],
    questions: [question("b", 2)],
  };
  const refusedFor = (message: string, isAnswered?: true) =>
    new WorkflowRequestError({ message, ...(isAnswered ? { isAnswered } : {}) });
  const taken = "Another answer to “a: bug or intended?” was already taken, so yours was not.";
  const closed = "The question “a: bug or intended?” is closed now, and your answer was not taken.";

  it.each([
    { where: "Needs you", scope: "needs-you", runId: null },
    { where: "the page of a run", scope: "all", runId: "a" },
  ] as const)(
    "keeps saying in $where that another answer was taken, as the question closes under it",
    async ({ scope, runId }) => {
      setup();
      await using _ = await desktop();
      state.snapshot = asking;
      state.refusal = refusedFor("Taken.", true);
      // The window lags: the question closes and the refusal comes at the same moment.
      let arrive = () => {};
      state.reply = new Promise((resolve) => {
        arrive = resolve;
      });
      await using screen = await render(inbox(scope, runId));
      await screen.getByRole("button", { name: /Intended/ }).click();
      state.snapshot = answeredElsewhere;
      arrive();
      await expect.element(screen.getByRole("alert")).toHaveTextContent(taken);

      // Nothing takes it away but the person.
      await screen.rerender(inbox(scope, runId));
      await screen.getByRole("option", { name: /#2 Slow/ }).click();
      await expect.element(screen.getByRole("alert")).toHaveTextContent(taken);
      expect(document.body.textContent).not.toMatch(/try again|\.\./i);
      await screen.getByRole("button", { name: "Dismiss" }).click();
      expect(screen.getByRole("alert").query()).toBeNull();
    },
  );

  it("says that another answer was taken before the question is seen to close", async () => {
    setup();
    await using _ = await desktop();
    state.snapshot = asking;
    state.refusal = refusedFor("Taken.", true);
    await using screen = await render(inbox("all"));
    await screen.getByRole("button", { name: /Intended/ }).click();
    await expect.element(screen.getByRole("alert")).toHaveTextContent(taken);
    // Nothing is left to answer, though the list does not know it yet.
    expect(screen.getByRole("button", { name: /Intended/ }).query()).toBeNull();
    expect(document.body.textContent).not.toMatch(/try again/i);
    state.snapshot = answeredElsewhere;
    await screen.rerender(inbox("all"));
    await expect.element(screen.getByText("Run detail #1 Crash")).toBeVisible();
    await expect.element(screen.getByRole("alert")).toHaveTextContent(taken);
    await screen.getByRole("button", { name: "Dismiss" }).click();
  });

  it("offers another try of a refused answer only while its question is open", async () => {
    setup();
    await using _ = await desktop();
    state.snapshot = asking;
    state.refusal = refusedFor("Yunoo could not save this.");
    await using screen = await render(inbox("all"));
    await screen.getByRole("button", { name: /Intended/ }).click();
    await expect
      .element(
        screen.getByText("Not answered: Yunoo could not save this. Nothing changed; try again."),
      )
      .toBeVisible();
    expect(screen.getByRole("alert").query()).toBeNull();
    state.snapshot = answeredElsewhere;
    await screen.rerender(inbox("all"));
    await expect.element(screen.getByRole("alert")).toHaveTextContent(closed);
    await screen.getByRole("button", { name: "Dismiss" }).click();
  });
});

import {
  EnvironmentId,
  WorkflowRequestError,
  type WorkflowHistoryInput,
  type WorkflowRun,
  type WorkflowRunsSnapshot,
} from "@yunoo/contracts";
import { type ReactNode, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import type { CodeWorkflowSearch } from "./codeWorkflow.logic";
import { CodeWorkflowPage } from "./CodeWorkflowPage";

const laptop = EnvironmentId.make("laptop");
const at = (day: number) => `2026-12-${String(day).padStart(2, "0")}T09:00:00.000Z`;
const run = (runId: string, day: number, extra: Partial<WorkflowRun> = {}): WorkflowRun => ({
  runId,
  workflow: "release",
  version: 1,
  title: `Release ${runId}`,
  status: "completed",
  detail: null,
  result: `out ${runId}`,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: at(day),
  updatedAt: at(day),
  endedAt: at(day),
  ...extra,
});
const summary = { name: "release", version: 1, triggers: [], file: "release.ts" };

const state = vi.hoisted(() => ({
  snapshot: { workflows: [], runs: [], questions: [] } as WorkflowRunsSnapshot,
  /** Every run the server keeps, the latest first. */
  kept: [] as ReadonlyArray<WorkflowRun>,
  asked: [] as Array<WorkflowHistoryInput>,
  isOn: true,
  isConnected: true,
  hasHistory: true,
  hasConsent: true,
  cannotRead: false,
}));

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const request = (kind: string) => (target: { readonly input: object }) =>
    `${kind} ${JSON.stringify(target.input)}`;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      workflowsLive: request("live") as never,
      workflowRun: request("run") as never,
      workflowHistory: request("history") as never,
      workflowDefinition: request("definition") as never,
    },
  };
});
vi.mock(import("~/state/query"), async (original) => {
  // One object for each answer, as a query gives until it is read again.
  const answers = new Map<string, unknown>();
  const answer = (kind: string, input: { runId?: string } & Partial<WorkflowHistoryInput>) => {
    if (kind === "live") return state.snapshot;
    if (kind === "definition") return { files: [{ name: "old.ts", workflows: ["release@1"] }] };
    if (kind === "run") {
      const found = state.kept.find((each) => each.runId === input.runId);
      return found === undefined ? null : { run: found, steps: [], references: [], questions: [] };
    }
    state.asked.push(input as WorkflowHistoryInput);
    const place = (each: WorkflowRun) => `${each.startedAt} run:${each.runId}`;
    const all = state.kept
      .filter((each) => input.withSkipped === true || each.status !== "skipped")
      .filter((each) => input.before === undefined || place(each) < input.before)
      .filter((each) => input.until === undefined || place(each) >= input.until);
    const entries = all.slice(0, 2);
    const last = entries.at(-1);
    return {
      entries,
      next: all.length > 2 && last !== undefined ? place(last) : null,
      skipped: state.kept.filter((each) => each.status === "skipped").length,
    };
  };
  return {
    ...(await original()),
    useEnvironmentQuery: ((request: string | null) => {
      const view = { error: null, failure: null, isPending: false, refresh: vi.fn() };
      if (request === null) return { ...view, data: null };
      const [kind = "", ...rest] = request.split(" ");
      const key = `${request} ${state.kept.length}`;
      if (kind === "live") return { ...view, data: state.snapshot };
      if (!answers.has(key)) answers.set(key, answer(kind, JSON.parse(rest.join(" "))));
      const data = answers.get(key);
      if (data !== null) return { ...view, data };
      const failure = new WorkflowRequestError({ message: "No such run." });
      return { ...view, data: null, error: failure.message, failure };
    }) as never,
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useConnectedEnvironmentIds: (() => (state.isConnected ? [laptop] : [])) as never,
  useEnvironment: (() => ({
    environmentId: laptop,
    label: "Laptop",
    serverConfig: {
      environment: {
        capabilities: { workflowHistory: state.hasHistory, workflowFilesConsent: state.hasConsent },
      },
    },
  })) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScopeDenied: () => state.cannotRead,
}));
vi.mock(import("../workflows/useWorkflowEnvironmentIds"), async (original) => ({
  ...(await original()),
  useWorkflowEnvironmentIds: () => (state.isOn && state.isConnected ? [laptop] : []),
  useWorkflowFilesEnvironmentIds: () => [laptop],
  useWorkflowsStarting: () => false,
}));
vi.mock(import("../workflows/WorkflowFilesConsent"), () => ({
  WorkflowFilesConsent: ({ label }: { readonly label: string }) => <p>{`Review of ${label}`}</p>,
}));
vi.mock(import("../workflows/WorkflowFilesStop"), () => ({
  WorkflowFilesStop: () => <button type="button">Stop…</button>,
}));
vi.mock("../workflows/WorkflowDefinitionEditor", () => ({
  default: (props: {
    readonly file: string | null;
    readonly away: string | null;
    readonly onOpen: (file: string | null) => void;
    readonly below: ReactNode;
  }) => (
    <div>
      {props.below}
      <p>{`Editor of ${props.file ?? "every file"}, away: ${props.away ?? "no"}`}</p>
      <button type="button" onClick={() => props.onOpen(null)}>
        Leave the file
      </button>
    </div>
  ),
}));
// They import the feed themselves: its mock would wait for them, and they for it.
vi.mock("../issue/IssueDetailPanel", () => ({ IssueDetailPanel: () => null }));
vi.mock("../pullRequest/PullRequestDetailPanel", () => ({ PullRequestDetailPanel: () => null }));
vi.mock(import("../workflows/WorkflowRunFeed"), async (original) => ({
  ...(await original()),
  WorkflowRunFeed: (({
    node,
    onOpenThread,
    onSelect,
  }: {
    readonly node: { readonly run: WorkflowRun };
    readonly onOpenThread: (thread: { threadId: string; environmentId: null }) => void;
    readonly onSelect: (runId: string) => void;
  }) => (
    <div>
      <p>{`Run of ${node.run.title}`}</p>
      <button type="button" onClick={() => onOpenThread({ threadId: "t1", environmentId: null })}>
        Open the agent
      </button>
      <button type="button" onClick={() => onSelect("child")}>
        Open the run it started
      </button>
    </div>
  )) as never,
}));
vi.mock("../workflows/WorkflowThreadPane", () => ({ default: () => <p>The agent at work</p> }));

/** Where the page last went. */
let shown: CodeWorkflowSearch = {};
/** The page on its address, as its route holds it. */
function Page(props: { readonly from: CodeWorkflowSearch }) {
  const [search, setSearch] = useState(props.from);
  const go = (next: CodeWorkflowSearch) => {
    shown = next;
    setSearch(next);
  };
  return <CodeWorkflowPage environmentId={laptop} search={search} onGo={go} />;
}

const seed = (runs: ReadonlyArray<WorkflowRun>, listed = runs) => {
  state.snapshot = { workflows: [summary], runs: listed, questions: [] };
  state.kept = runs;
  state.asked = [];
  state.isOn = true;
  state.isConnected = true;
  state.hasHistory = true;
  state.hasConsent = true;
  state.cannotRead = false;
};
/** A window this wide, until the test ends. */
const windowOf = async (width: number) => {
  const before = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(before.width, before.height) };
};
const five = [5, 4, 3, 2, 1].map((day) => run(`r${day}`, day));

it("shows its latest run, and every run it ever had a page at a time", async () => {
  // The live list has the latest alone: the server has them all.
  seed([...five, run("skip", 1, { status: "skipped", detail: "not mine" })], five.slice(0, 1));
  await using screen = await render(<Page from={{ workflow: "release", history: true }} />);
  await expect.element(screen.getByText("Run of Release r5")).toBeVisible();
  const history = screen.getByRole("complementary", { name: "History" });
  await expect.element(history.getByText("Release r5: out r5")).toBeVisible();
  await expect.element(history.getByText("Release r3: out r3")).not.toBeInTheDocument();
  await history.getByRole("button", { name: "Show older ones" }).click();
  await expect.element(history.getByText("Release r3: out r3")).toBeVisible();
  await history.getByRole("button", { name: "Show older ones" }).click();
  await expect.element(history.getByText("Release r1: out r1")).toBeVisible();
  await expect
    .element(history.getByRole("button", { name: "Show older ones" }))
    .not.toBeInTheDocument();

  await expect.element(history.getByText(/not mine/)).not.toBeInTheDocument();
  await history.getByRole("button", { name: "Show 1 skipped" }).click();
  await expect.element(history.getByRole("button", { name: "Hide skipped" })).toBeVisible();
  expect(state.asked.at(-1)).toMatchObject({ workflow: "release", withSkipped: true });
});

it("opens an old run the live list leaves out, and says when one is no longer kept", async () => {
  seed(five, five.slice(0, 1));
  await using _wide = await windowOf(1280);
  await using screen = await render(<Page from={{ run: "r2", history: true }} />);
  await expect.element(screen.getByText("Run of Release r2")).toBeVisible();
  const link = screen.getByRole("link", { name: /Release r5/ });
  await expect
    .element(link)
    .toHaveAttribute("href", "/automations/laptop/code?workflow=release&run=r5&history=true");
  await expect.element(link).not.toHaveAttribute("aria-current");

  await screen.rerender(<Page key="gone" from={{ workflow: "release", run: "gone" }} />);
  await expect.element(screen.getByText("This run is no longer kept.")).toBeVisible();
});

it("says so when an older server may not have every run", async () => {
  seed(five);
  state.hasHistory = false;
  await using screen = await render(<Page from={{ workflow: "release", history: true }} />);
  const history = screen.getByRole("complementary", { name: "History" });
  await expect.element(history.getByText("Release r1: out r1")).toBeVisible();
  await expect.element(history.getByText(/Older runs may be missing here/)).toBeVisible();
  expect(state.asked).toEqual([]);
});

it("moves between the runs and the code, and comes back to the same run", async () => {
  seed(five);
  await using _wide = await windowOf(1280);
  await using screen = await render(<Page from={{ workflow: "release", run: "r3" }} />);
  await screen.getByRole("button", { name: "Code", exact: true }).click();
  await expect.element(screen.getByText("Editor of release.ts, away: no")).toBeVisible();
  await screen.getByRole("button", { name: "Leave the file" }).click();
  await expect.element(screen.getByText("Run of Release r3")).toBeVisible();

  // An older server says it in its files alone.
  state.snapshot = {
    ...state.snapshot,
    workflows: [{ name: "release", version: 1, triggers: [] }],
  };
  await screen.rerender(<Page key="old" from={{ workflow: "release" }} />);
  await screen.getByRole("button", { name: "Code", exact: true }).click();
  await expect.element(screen.getByText("Editor of old.ts, away: no")).toBeVisible();
});

it("opens an agent over the run, and goes back to it with Escape", async () => {
  seed(five);
  await using screen = await render(<Page from={{ workflow: "release" }} />);
  const opener = screen.getByRole("button", { name: "Open the agent" });
  await opener.click();
  await expect.element(screen.getByText("The agent at work")).toBeVisible();
  expect(shown).toMatchObject({ run: "r5", pane: [{ thread: "t1" }] });
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByText("The agent at work")).not.toBeInTheDocument();
  await expect.element(opener).toHaveFocus();
});

it("stays on the run it opened on when another one starts and asks", async () => {
  seed(five);
  await using screen = await render(<Page from={{ workflow: "release" }} />);
  await expect.element(screen.getByText("Run of Release r5")).toBeVisible();
  const asking = run("r6", 6, { status: "waiting", endedAt: null });
  seed([asking, ...five]);
  state.snapshot = {
    ...state.snapshot,
    questions: [{ runId: "r6", name: "ok", request: {}, askedAt: at(6), thread: null }],
  };
  await screen.rerender(<Page from={{ workflow: "release" }} />);
  await expect.element(screen.getByText("Run of Release r5")).toBeVisible();
  // Opened afresh, it shows the one that waits.
  await screen.rerender(<Page key="again" from={{ workflow: "release" }} />);
  await expect.element(screen.getByText("Run of Release r6")).toBeVisible();
});

it("says that its file was deleted, and offers no code to open", async () => {
  seed(five);
  const gone = { name: "release", version: 1, triggers: [], hasProblem: true, isFileGone: true };
  state.snapshot = { ...state.snapshot, workflows: [gone] };
  await using screen = await render(<Page from={{ workflow: "release" }} />);
  await expect.element(screen.getByText(/^Its file was deleted/)).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Code", exact: true }))
    .not.toBeInTheDocument();
});

it("follows a run into another workflow, by the run's own name", async () => {
  seed([...five, run("child", 5, { workflow: "build", title: "Build 12" })]);
  await using screen = await render(<Page from={{ workflow: "release" }} />);
  await screen.getByRole("button", { name: "Open the run it started" }).click();
  await expect.element(screen.getByText("Run of Build 12")).toBeVisible();
  await expect.element(screen.getByText("build", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("This workflow is not loaded now: nothing starts it."))
    .toBeVisible();
});

it("sends a run of an automation to that automation's page", async () => {
  seed([run("auto", 5, { workflow: "automation:a1" })]);
  await using screen = await render(<Page from={{ run: "auto" }} />, { router: "/start" });
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/automations/laptop/a1/runs/auto"),
  );
});

it("says why there is no run to show", async () => {
  seed([]);
  await using screen = await render(<Page from={{ workflow: "release" }} />);
  await expect.element(screen.getByText("Has not run yet")).toBeVisible();
  await screen.rerender(<Page key="unknown" from={{ workflow: "other" }} />);
  await expect
    .element(screen.getByText("This workflow is not loaded now: nothing starts it."))
    .toBeVisible();
});

it("asks for the consent while the files are stopped, and keeps a draft while away", async () => {
  seed(five);
  state.isOn = false;
  state.cannotRead = true;
  await using screen = await render(<Page from={{ files: true }} />);
  await expect.element(screen.getByText("Review of Laptop")).toBeVisible();

  state.isConnected = false;
  await screen.rerender(<Page key="away" from={{ files: true, file: "a.ts" }} />);
  await expect.element(screen.getByText("Editor of a.ts, away: Laptop")).toBeVisible();
  await screen.rerender(<Page key="run" from={{ workflow: "release" }} />);
  await expect.element(screen.getByText("Laptop is not connected")).toBeVisible();

  state.isConnected = true;
  state.isOn = true;
  await screen.rerender(<Page key="denied" from={{ files: true }} />);
  await expect.element(screen.getByText("The code cannot be shown")).toBeVisible();
});

it("lists the workflows left without a file, and opens the history of one", async () => {
  seed([...five, run("gone-1", 2, { workflow: "retired", title: "Retired 1", result: "all out" })]);
  await using screen = await render(<Page from={{ files: true }} />);
  await expect.element(screen.getByRole("button", { name: "Stop…" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Without a file" })).toBeVisible();
  const links = screen.getByRole("region", { name: "Without a file" }).getByRole("link");
  expect(links.elements()).toHaveLength(1);
  await expect
    .element(links)
    .toHaveAttribute("href", "/automations/laptop/code?workflow=retired&history=true");

  await screen.rerender(<Page key="retired" from={{ workflow: "retired", history: true }} />);
  await expect.element(screen.getByText("Run of Retired 1")).toBeInTheDocument();
  await expect
    .element(screen.getByText("This workflow is not loaded now: nothing starts it."))
    .toBeInTheDocument();
  await expect.element(screen.getByRole("complementary", { name: "History" })).toBeVisible();
  expect(state.asked.at(-1)).toMatchObject({ workflow: "retired" });
  await expect
    .element(screen.getByRole("button", { name: "Code", exact: true }))
    .not.toBeInTheDocument();
});

it("asks to update an older machine whose files are off", async () => {
  seed(five);
  state.isOn = false;
  state.hasConsent = false;
  await using screen = await render(<Page from={{ files: true }} />);
  await expect
    .element(
      screen.getByText("Update Yunoo on this machine to read its workflow files and allow them."),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Stop…" })).not.toBeInTheDocument();
});

it("makes way for the run picked in a narrow window", async () => {
  seed(five);
  await using _narrow = await windowOf(390);
  await using screen = await render(<Page from={{ workflow: "release", history: true }} />);
  await expect
    .element(screen.getByRole("link", { name: /Release r4/ }))
    .toHaveAttribute("href", "/automations/laptop/code?workflow=release&run=r4");
});

it("leads back from the code by the workflow's name, where its buttons leave no room", async () => {
  seed(five);
  await using _narrow = await windowOf(390);
  await using screen = await render(<Page from={{ workflow: "release", run: "r3" }} />);
  await screen.getByRole("button", { name: "Code", exact: true }).click();
  await expect.element(screen.getByText("Editor of release.ts, away: no")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Runs" })).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("link", { name: "release", exact: true }))
    .toHaveAttribute("href", "/automations/laptop/code?workflow=release&run=r3");
});

import { InboxItem, type EnvironmentId } from "@yunoo/contracts";
import { Schema } from "effect";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

const thread = vi.hoisted(() => ({
  runs: [] as Array<{ ordinal: number; status: string }>,
  messages: [] as Array<{ role: string; text: string }>,
  pullRequests: [] as Array<object>,
  archivedAt: null as string | null,
  status: "live",
}));

vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({ entries: [], loaded: true, answered: [] }),
}));
vi.mock(import("~/state/threads"), async (original) => ({
  ...(await original()),
  useEnvironmentThread: () =>
    ({
      status: thread.status,
      error: { _tag: "None" },
      data: {
        _tag: "Some",
        value: {
          thread: { archivedAt: thread.archivedAt, pullRequests: thread.pullRequests },
          runs: thread.runs,
          messages: thread.messages,
        },
      },
    }) as never,
}));

import { InboxDoneDetail } from "./InboxDoneDetail";

const item = Schema.decodeSync(InboxItem)({
  id: "i1",
  threadId: "t1",
  botId: null,
  projectId: "p1",
  title: "Fix the login page",
  summary: "",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: "2026-01-02T10:00:00.000Z",
  outcome: "merged",
  kind: "pr-ready",
  ticket: { source: "issue", key: "yb-12", label: "YB-12", title: "Fix the login page", url: null },
  ask: { type: "merge", number: 362 },
  pullRequest: {
    url: "https://github.com/acme/app/pull/362",
    host: "github.com",
    repository: "acme/app",
    number: 362,
    title: "Fix the login page",
    headBranch: "fix-login",
    baseBranch: "main",
    reviewDecision: null,
    additions: 1,
    deletions: 1,
    changedFiles: 1,
  },
});

const link = (number: number, state: string) => ({
  host: "github.com",
  repository: "acme/app",
  number,
  url: `https://github.com/acme/app/pull/${number}`,
  snapshot: { state },
});

const reset = () => {
  thread.runs = [];
  thread.messages = [];
  thread.pullRequests = [];
  thread.archivedAt = null;
  thread.status = "live";
};
const show = () => render(<InboxDoneDetail item={item} environmentId={"env" as EnvironmentId} />);

it("says the bot works on the ticket while its last run is running, with the hint", async () => {
  reset();
  thread.runs = [
    { ordinal: 1, status: "completed" },
    { ordinal: 2, status: "running" },
  ];
  await using screen = await show();
  await expect.element(screen.getByText("A bot is working on YB-12")).toBeInTheDocument();
  await expect
    .element(screen.getByText("You'll get a question here if it needs you."))
    .toBeInTheDocument();
});

it("says finished only for a completed last run, with the first line of its message", async () => {
  reset();
  thread.runs = [
    { ordinal: 1, status: "running" },
    { ordinal: 2, status: "completed" },
  ];
  thread.messages = [{ role: "assistant", text: "Fixed the redirect.\nMore detail." }];
  await using screen = await show();
  await expect.element(screen.getByText("A bot finished")).toBeInTheDocument();
  await expect.element(screen.getByText("Fixed the redirect.")).toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("More detail");
  expect(screen.container.textContent).not.toContain("You'll get a question");
});

it("tells a failed or a stopped run apart from a finished one", async () => {
  reset();
  thread.runs = [{ ordinal: 1, status: "failed" }];
  await using failed = await show();
  await expect.element(failed.getByText("A bot failed")).toBeInTheDocument();
  expect(failed.container.textContent).not.toContain("finished");
  reset();
  thread.runs = [{ ordinal: 1, status: "cancelled" }];
  await using stopped = await show();
  await expect.element(stopped.getByText("A bot was stopped")).toBeInTheDocument();
});

it("reads the pull request of the item, not the first of the thread", async () => {
  reset();
  thread.pullRequests = [link(100, "closed"), link(362, "merged")];
  await using screen = await show();
  await expect.element(screen.getByText("PR #362 is merged")).toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("PR #100");
});

it("says a closed pull request and an archived thread", async () => {
  reset();
  thread.pullRequests = [link(362, "closed")];
  thread.archivedAt = "2026-01-03T10:00:00.000Z";
  await using screen = await show();
  await expect.element(screen.getByText("PR #362 was closed")).toBeInTheDocument();
  await expect.element(screen.getByText("The thread is closed")).toBeInTheDocument();
});

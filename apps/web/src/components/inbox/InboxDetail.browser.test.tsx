import { InboxItem, InboxPullRequestReadyItem, type EnvironmentId } from "@yunoo/contracts";
import { Schema } from "effect";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

const respond = vi.hoisted(() => vi.fn());
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: () => respond,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({ entries: [], loaded: true, answered: [] }),
}));
vi.mock(import("./InboxPullRequestDetail"), async (original) => ({
  ...(await original()),
  InboxPullRequestDetail: () => <></>,
}));

import { InboxDetail } from "./InboxDetail";

const item = Schema.decodeSync(InboxPullRequestReadyItem)({
  id: "i1",
  threadId: "t1",
  botId: null,
  projectId: "p1",
  title: "Fix the login page",
  summary: "",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "pr-ready",
  ticket: {
    source: "pull-request",
    key: "github.com/acme/app#362",
    label: "#362",
    title: "Fix the login page",
    url: "https://github.com/acme/app/pull/362",
  },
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
    additions: 10,
    deletions: 2,
    changedFiles: 1,
  },
});

const detail = (value: typeof item | InboxItem) => (
  <InboxDetail
    item={value}
    environmentId={"env" as EnvironmentId}
    bot={undefined}
    showEnvironment={false}
    answered={false}
    onSent={() => {}}
    onOpenThread={() => {}}
  />
);
const renderDetail = (value: typeof item | InboxItem) => render(detail(value));

const taskDone = Schema.decodeSync(InboxItem)({
  id: "i2",
  threadId: "t2",
  botId: null,
  projectId: "p1",
  title: "Old decision",
  summary: "Details of the old decision",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "task-done",
  result: "",
});

const agentQuestion = Schema.decodeSync(InboxItem)({
  id: "i3",
  threadId: "t3",
  botId: null,
  projectId: "p1",
  title: "Pick a fix",
  summary: "Which fix should I apply?",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "question",
  requestId: "r1",
  ask: { type: "answer" },
  questions: [
    {
      id: "a",
      header: "Fix",
      question: "Which fix should I apply?",
      options: [{ label: "Retry", description: "Smallest change" }],
    },
  ],
});

it("shows an agent question once, without its label", async () => {
  await using screen = await renderDetail(agentQuestion);
  await expect
    .element(screen.getByRole("heading", { level: 2 }))
    .toHaveTextContent("Which fix should I apply?");
  expect(screen.getByText("Which fix should I apply?").elements()).toHaveLength(1);
  expect(screen.getByText("Fix", { exact: true }).elements()).toEqual([]);
});

it("keeps the title as heading and the summary as context for an item without ask", async () => {
  await using screen = await renderDetail(taskDone);
  await expect.element(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Old decision");
  await expect.element(screen.getByText("Details of the old decision")).toBeInTheDocument();
});

const report = Schema.decodeSync(InboxItem)({
  id: "i4",
  threadId: "t4",
  botId: null,
  projectId: "p1",
  title: "Daily report",
  summary: "**2 articles** to update:",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "task-done",
  result:
    "**2 articles** to update:\n\n- [Fire safety](https://acme.dev/fire): the date changed.\n- `GZ 30` is repealed.",
});

it("renders a bot's report in Markdown, its first line once", async () => {
  await using screen = await renderDetail(report);
  await expect
    .element(screen.getByRole("listitem").first())
    .toHaveTextContent("Fire safety: the date changed.");
  expect(
    screen
      .getByRole("link", { name: /Fire safety/ })
      .element()
      .getAttribute("href"),
  ).toBe("https://acme.dev/fire");
  expect(screen.getByText("2 articles").elements()).toHaveLength(1);
  expect(screen.container.textContent).not.toContain("**");
});

const LONG_LINE = `New article B004: ${"the periodic checks of a public building, ".repeat(4)}see [the preview](https://acme.dev/preview).`;
const longReport = Schema.decodeSync(InboxItem)({
  id: "i5",
  threadId: "t5",
  botId: null,
  projectId: "p1",
  title: "Daily report",
  // As the server clips it: 199 characters and an ellipsis, here inside the link.
  summary: `${LONG_LINE.slice(0, 199)}…`,
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "task-done",
  result: `${LONG_LINE}\n\n- Angle: the labour code.`,
});

it("shows a report with a long first line once, without the cut summary", async () => {
  await using screen = await renderDetail(longReport);
  await expect.element(screen.getByRole("link", { name: /the preview/ })).toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("…");
  expect(screen.getByText("New article B004:", { exact: false }).elements()).toHaveLength(1);
});

const markdownQuestion = Schema.decodeSync(InboxItem)({
  id: "i6",
  threadId: "t6",
  botId: null,
  projectId: "p1",
  title: "Pick a fix",
  summary: "Which **fix** should I apply?",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "question",
  requestId: "r6",
  ask: { type: "answer" },
  questions: [
    {
      id: "Which **fix** should I apply?",
      header: "Fix",
      question: "Which **fix** should I apply?",
      options: [{ label: "Retry", description: "Smallest change" }],
    },
  ],
});

it("titles an item in plain text, without Markdown", async () => {
  await using screen = await renderDetail(markdownQuestion);
  await expect
    .element(screen.getByRole("heading", { level: 2 }))
    .toHaveTextContent("Which fix should I apply?");
});

it("shows the ticket line, the question as title and the pull request link in the context", async () => {
  const onOpenThread = vi.fn();
  await using screen = await render(
    <InboxDetail
      item={item}
      environmentId={"env" as EnvironmentId}
      bot={undefined}
      showEnvironment={false}
      answered={false}
      onSent={() => {}}
      onOpenThread={onOpenThread}
    />,
  );
  await expect
    .element(screen.getByRole("heading", { level: 2 }))
    .toHaveTextContent("Merge PR #362?");
  await expect
    .element(screen.getByRole("link", { name: /acme\/app#362/ }))
    .toHaveAttribute("href", "https://github.com/acme/app/pull/362");
  await userEvent.click(screen.getByRole("button", { name: /#362 · Fix the login page/ }));
  expect(onOpenThread).toHaveBeenCalledOnce();
});

it("says why the bot could not merge a pull request alone", async () => {
  await using screen = await renderDetail({
    ...item,
    pullRequest: {
      ...item.pullRequest,
      headSha: "abc123",
      mergeFailure: "The head is now def456, not abc123. Review the new commits first.",
    },
  });
  await expect
    .element(screen.getByText(/The bot could not merge PR #362 alone: The head is now def456/))
    .toBeInTheDocument();
});

const appApproval = Schema.decodeSync(InboxItem)({
  id: "i6",
  threadId: "t6",
  botId: "plume",
  projectId: "p1",
  title: "Send the quote",
  summary: "The whole call in one text",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "approval",
  requestId: "r6",
  requestKind: "mcp-elicitation",
  command: "The whole call in one text",
  reason: null,
  worktreePath: null,
  runtimeMode: "approval-required",
  options: [],
  projectRules: null,
  ask: { type: "approve" },
  appCall: {
    bot: { id: "plume", name: "Plume" },
    askers: [],
    app: { slug: "gmail", name: "Gmail" },
    account: { label: "dana@example.com" },
    tool: { name: "GMAIL_SEND_EMAIL", title: "Send Email", kind: "write" },
    arguments: { recipient_email: "sophie@example.com", body: "Hello" },
  },
});

it("shows a bot's call to an app as its card, and no button once it was answered elsewhere", async () => {
  await using screen = await renderDetail(appApproval);
  await expect
    .element(screen.getByRole("heading", { level: 2 }))
    .toHaveTextContent("Let Plume use Gmail?");
  const card = screen.getByRole("group", { name: "Plume wants to send an email" });
  await expect.element(card.getByText("sophie@example.com")).toBeVisible();
  await expect.element(card.getByRole("button", { name: "Refuse" })).toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("The whole call in one text");
  await screen.rerender(
    <InboxDetail
      item={appApproval}
      environmentId={"env" as EnvironmentId}
      bot={undefined}
      showEnvironment={false}
      answered
      onSent={() => {}}
      onOpenThread={() => {}}
    />,
  );
  await expect.element(screen.getByRole("status")).toHaveTextContent("No longer waiting");
  await expect.element(screen.getByRole("button", { name: "Refuse" })).not.toBeInTheDocument();
});

it("only refuses an approval it does not know how to accept, with rules or for an app", async () => {
  // An `ask` this version does not know reads as none.
  const { ask: _ask, ...unknown } = appApproval as Extract<InboxItem, { kind: "approval" }>;
  const { appCall: _appCall, ...command } = unknown;
  await using screen = await renderDetail({
    ...command,
    projectRules: { rules: ["Bash(npm test:*)"], file: "settings.json" },
  });
  await expect.element(screen.getByRole("button", { name: "Deny" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /allow/i }).elements()).toEqual([]);

  await using app = await renderDetail(unknown);
  await expect.element(app.getByRole("button", { name: "Refuse" })).toBeInTheDocument();
  expect(app.getByRole("button", { name: "Send" }).elements()).toEqual([]);
});

it("only refuses an approval whose text has not arrived, and allows it a moment after it has", async () => {
  using now = vi.spyOn(Date, "now").mockReturnValue(0);
  const { appCall: _appCall, ...command } = appApproval as Extract<InboxItem, { kind: "approval" }>;
  const early = {
    ...command,
    command: null,
    detailPending: true as const,
    projectRules: { rules: ["Bash(npm test:*)"], file: "settings.json" },
  };
  respond.mockReset().mockResolvedValue({ _tag: "Success" });
  await using screen = await renderDetail(early);
  now.mockReturnValue(1000);
  await expect
    .element(screen.getByText("The text of this request has not arrived yet."))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
  expect(screen.getByRole("button", { name: /allow/i }).elements()).toEqual([]);
  await userEvent.keyboard("y");
  expect(respond).not.toHaveBeenCalled();

  using clock = vi.spyOn(performance, "now").mockReturnValue(1_000_000);
  const { detailPending: _detailPending, ...written } = { ...early, command: "npm test" };
  await screen.rerender(detail(written));
  await expect.element(screen.getByText("npm test", { exact: true })).toBeVisible();
  const allow = screen.getByRole("button", { name: "Allow", exact: true });
  await userEvent.keyboard("y");
  (allow.element() as HTMLElement).click();
  expect(respond).not.toHaveBeenCalled();
  // Y waits on its own clock too.
  clock.mockReturnValue(1_000_500);
  await userEvent.keyboard("y");
  expect(respond).not.toHaveBeenCalled();
  now.mockReturnValue(2000);
  (allow.element() as HTMLElement).click();
  expect(respond).toHaveBeenCalledExactlyOnceWith({
    environmentId: "env",
    input: { threadId: "t6", requestId: "r6", decision: "accept" },
  });
});

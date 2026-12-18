import { assert, describe, it } from "@effect/vitest";
import {
  type InboxItem,
  InboxItemId,
  type InboxTicket,
  IssueTrackerKind,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  type ThreadIssueLink,
  type ThreadPullRequestLink,
  YunooIssueId,
} from "@yunoo/contracts";

import {
  hiddenItems,
  itemTicket,
  publishedItems,
  threadTicket,
  ticketTitle,
} from "./inboxTickets.ts";

const threadId = ThreadId.make("thread:a");
const projectId = ProjectId.make("project:a");

const issue = (key: string, linkedAt: string): ThreadIssueLink => ({
  tracker: IssueTrackerKind.make("linear"),
  host: "linear.app",
  scope: "acme",
  key,
  projectId,
  url: `https://linear.app/acme/issue/${key}`,
  source: "manual",
  linkedAt,
  displayKey: key,
  title: `Issue ${key}`,
});

const pullRequest = (
  number: number,
  state: "open" | "merged",
  source: ThreadPullRequestLink["source"] = "created",
): ThreadPullRequestLink => ({
  host: "GitHub.com",
  repository: "Acme/App",
  number,
  url: `https://github.com/Acme/App/pull/${number}`,
  source,
  linkedAt: "2026-12-10T08:00:00.000Z",
  snapshot: {
    state,
    title: `Change ${number}`,
    headBranch: `change-${number}`,
    baseBranch: "main",
    isDraft: false,
    updatedAt: "2026-12-10T08:30:00.000Z",
    syncedAt: "2026-12-10T08:31:00.000Z",
    checksState: "passing",
    mergeability: "mergeable",
  },
  stack: null,
});

describe("threadTicket", () => {
  const thread = { id: threadId, title: "Cache" };

  it("takes the oldest linked issue first", () => {
    const ticket = threadTicket({
      ...thread,
      issues: [
        issue("YB-2", "2026-12-10T09:00:00.000Z"),
        issue("YB-1", "2026-12-10T08:00:00.000Z"),
      ],
      pullRequests: [pullRequest(7, "open")],
    });
    assert.strictEqual(ticket.source, "issue");
    assert.strictEqual(ticket.label, "YB-1");
    assert.strictEqual(ticketTitle(ticket), "YB-1 · Issue YB-1");
    assert.strictEqual(ticket.url, "https://linear.app/acme/issue/YB-1");
  });

  it("falls back on the first open pull request, then on the thread", () => {
    const ticket = threadTicket({
      ...thread,
      pullRequests: [
        pullRequest(5, "merged"),
        pullRequest(6, "open", "stack-dismissed"),
        pullRequest(7, "open"),
      ],
    });
    assert.deepStrictEqual(ticket, {
      source: "pull-request",
      key: "github.com/acme/app#7",
      label: "#7",
      title: "Change 7",
      url: "https://github.com/Acme/App/pull/7",
    });
    const alone = threadTicket({ ...thread, pullRequests: [pullRequest(5, "merged")] });
    assert.deepStrictEqual(alone, {
      source: "thread",
      key: threadId,
      label: null,
      title: "Cache",
      url: null,
    });
    assert.strictEqual(ticketTitle(alone), "Cache");
  });
});

const base = {
  threadId,
  botId: null,
  projectId,
  title: "Cache",
  summary: "",
  readAt: null,
  doneAt: null,
};
const byIssue: InboxTicket = {
  source: "issue",
  key: "yb-1",
  label: "YB-1",
  title: "Cache",
  url: null,
};
const byPullRequest: InboxTicket = {
  source: "pull-request",
  key: "github.com/acme/app#7",
  label: "#7",
  title: "Change 7",
  url: null,
};

const question = (name: string, createdAt: string, ticket: InboxTicket): InboxItem => ({
  ...base,
  id: InboxItemId.make(`question:${name}`),
  kind: "question",
  createdAt,
  ticket,
  requestId: RuntimeRequestId.make(name),
  responseCapability: "live",
  questions: [],
});
const approval = (name: string, createdAt: string, ticket: InboxTicket): InboxItem => ({
  ...base,
  id: InboxItemId.make(`approval:${name}`),
  kind: "approval",
  createdAt,
  ticket,
  requestId: RuntimeRequestId.make(name),
  requestKind: "command",
  command: null,
  reason: null,
  worktreePath: null,
  runtimeMode: "approval-required",
  options: [],
  projectRules: null,
});
const ready = (ticket: InboxTicket, createdAt = "2026-12-10T07:00:00.000Z"): InboxItem => ({
  ...base,
  id: InboxItemId.make("pr-ready:github.com:acme/app:7"),
  kind: "pr-ready",
  createdAt,
  ticket,
  pullRequest: {
    url: "https://github.com/acme/app/pull/7",
    host: "github.com",
    repository: "acme/app",
    number: 7,
    title: "Change 7",
    headBranch: "change-7",
    baseBranch: "main",
    reviewDecision: null,
    additions: null,
    deletions: null,
    changedFiles: null,
  },
});
const ids = (items: ReadonlyArray<InboxItem>) => items.map((item) => item.id);

describe("itemTicket", () => {
  const plan: InboxItem = {
    ...base,
    id: InboxItemId.make("issue-plan:1:1"),
    kind: "issue-plan",
    title: "Plan the cache",
    createdAt: "2026-12-10T08:00:00.000Z",
    issueId: YunooIssueId.make("issue:1"),
    identifier: "YUN-4",
    plan: "",
  };

  it("gives a plan its thread's issue, or its own identifier", () => {
    assert.strictEqual(itemTicket(plan, byIssue), byIssue);
    assert.deepStrictEqual(itemTicket(plan, byPullRequest), {
      source: "issue",
      key: "YUN-4",
      label: "YUN-4",
      title: "Plan the cache",
      url: null,
    });
  });

  it("gives other items their thread's ticket, or the thread when unknown", () => {
    const item = question("a", "2026-12-10T08:00:00.000Z", byIssue);
    assert.strictEqual(itemTicket(item, byPullRequest), byPullRequest);
    assert.strictEqual(itemTicket(item, undefined).key, threadId);
  });
});

describe("publishedItems", () => {
  it("shows the most urgent open request of each ticket, the oldest on a tie", () => {
    const items = [
      ready(byIssue),
      question("late", "2026-12-10T09:00:00.000Z", byIssue),
      question("early", "2026-12-10T08:00:00.000Z", byIssue),
      question("other", "2026-12-10T10:00:00.000Z", byPullRequest),
    ];
    assert.deepStrictEqual(ids(publishedItems(items)), ["question:other", "question:early"]);
    const urgent = approval("run", "2026-12-10T11:00:00.000Z", byIssue);
    assert.deepStrictEqual(ids(publishedItems([...items, urgent])), [
      "approval:run",
      "question:other",
    ]);
  });

  it("shows decided items and the next request of their ticket", () => {
    const answered = { ...question("a", "2026-12-10T09:00:00.000Z", byIssue) };
    const done: InboxItem = {
      ...answered,
      doneAt: "2026-12-10T10:00:00.000Z",
      outcome: "answered",
    };
    assert.deepStrictEqual(ids(publishedItems([done, ready(byIssue)])), [
      "question:a",
      "pr-ready:github.com:acme/app:7",
    ]);
  });

  it("lists a pull request two threads link once, under an issue when one has it", () => {
    const [shown, ...rest] = publishedItems([ready(byPullRequest), ready(byIssue)]);
    assert.strictEqual(rest.length, 0);
    assert.strictEqual(shown?.ticket?.key, "yb-1");
    const merged: InboxItem = {
      ...ready(byPullRequest),
      doneAt: "2026-12-10T10:00:00.000Z",
      outcome: "merged",
    };
    assert.deepStrictEqual(publishedItems([ready(byIssue), merged]), [merged]);
  });
});

describe("hiddenItems", () => {
  it("keeps the open requests their ticket does not show, once each", () => {
    const early = question("early", "2026-12-10T08:00:00.000Z", byIssue);
    const items = [
      ready(byIssue),
      ready(byPullRequest),
      question("late", "2026-12-10T09:00:00.000Z", byIssue),
      early,
    ];
    const shown = publishedItems(items);
    assert.deepStrictEqual(ids(shown), ["question:early"]);
    const hidden = hiddenItems(items, shown);
    assert.deepStrictEqual(ids(hidden), ["question:late", "pr-ready:github.com:acme/app:7"]);
    // The pull request under its issue, as it would be listed.
    assert.strictEqual(hidden[1]?.ticket?.key, "yb-1");
    assert.deepStrictEqual(hiddenItems([early], publishedItems([early])), []);
  });
});

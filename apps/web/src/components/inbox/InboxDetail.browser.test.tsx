import { InboxPullRequestReadyItem, type EnvironmentId } from "@yunoo/contracts";
import { Schema } from "effect";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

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

it("shows the ticket line, the question as title and the pull request link in the context", async () => {
  const onOpenThread = vi.fn();
  await using screen = await render(
    <InboxDetail
      item={item}
      environmentId={"env" as EnvironmentId}
      bot={undefined}
      projectTitle={null}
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
  await userEvent.click(screen.getByRole("button", { name: "Open thread" }));
  expect(onOpenThread).toHaveBeenCalledOnce();
});

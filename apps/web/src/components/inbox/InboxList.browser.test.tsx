import { InboxItem, type EnvironmentId } from "@yunoo/contracts";
import { Schema } from "effect";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { InboxList } from "./InboxList";

vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useProject: ((ref: { projectId: string } | null) =>
    ref?.projectId === "p1"
      ? {
          environmentId: "env",
          id: "p1",
          title: "site-vitrine",
          workspaceRoot: "/work/site-vitrine",
          faviconPath: null,
          projectIcon: { kind: "monogram", text: "SV", color: "amber" },
          isScratch: false,
        }
      : null) as never,
}));

const decode = Schema.decodeSync(InboxItem);
const encodeItem = Schema.encodeSync(InboxItem);
const environmentId = "env" as EnvironmentId;
const row = (id: string, readAt: string | null, extra: object = {}) =>
  decode({
    id,
    threadId: `t-${id}`,
    botId: null,
    projectId: "p1",
    title: `Title ${id}`,
    summary: "",
    createdAt: "2026-01-01T10:00:00.000Z",
    readAt,
    doneAt: null,
    kind: "pr-ready",
    pullRequest: {
      url: "https://example.com/pull/362",
      host: "example.com",
      repository: "example/repo",
      number: 362,
      title: "Fix it",
      headBranch: "fix",
      baseBranch: "main",
      reviewDecision: null,
      additions: null,
      deletions: null,
      changedFiles: null,
    },
    ticket: {
      source: "pull-request",
      key: "example/repo#362",
      label: "#362",
      title: "Fix it",
      url: null,
    },
    ask: { type: "merge", number: 362 },
    ...extra,
  });

const props = {
  selected: null,
  showEnvironment: false,
  botFor: () => undefined,
  botName: () => null,
  onOpen: () => {},
};

it("lists the ticket, the question and an unread dot, then says how many topics move on", async () => {
  await using screen = await render(
    <InboxList
      {...props}
      done={false}
      othersCount={3}
      entries={[
        { source: "thread", environmentId, item: row("a", null) },
        { source: "thread", environmentId, item: row("b", "2026-01-01T10:05:00.000Z") },
      ]}
    />,
  );
  await expect.element(screen.getByText("#362 · Fix it").first()).toBeInTheDocument();
  await expect.element(screen.getByText("Merge PR #362?").first()).toBeInTheDocument();
  expect(screen.container.querySelectorAll(".bg-info")).toHaveLength(1);
  await expect
    .element(screen.getByText("3 other topics are moving without you"))
    .toBeInTheDocument();
});

it("says one other topic moves on, and nothing for zero", async () => {
  await using one = await render(
    <InboxList {...props} done={false} othersCount={1} entries={[]} />,
  );
  await expect.element(one.getByText("1 other topic is moving without you")).toBeInTheDocument();
  await using none = await render(
    <InboxList {...props} done={false} othersCount={0} entries={[]} />,
  );
  expect(none.container.textContent).not.toContain("moving without you");
});

it("shows the decision sentence and no dot in Done", async () => {
  await using screen = await render(
    <InboxList
      {...props}
      done
      othersCount={5}
      entries={[
        {
          source: "thread",
          environmentId,
          item: row("c", null, { doneAt: "2026-01-01T11:00:00.000Z", outcome: "merged" }),
        },
      ]}
    />,
  );
  await expect.element(screen.getByText("You merged PR #362")).toBeInTheDocument();
  expect(screen.container.querySelectorAll(".bg-info")).toHaveLength(0);
  expect(screen.container.textContent).not.toContain("moving without you");
});

it("shows a bot's report as its first line and an excerpt, without Markdown or full URLs", async () => {
  const report = decode({
    id: "r1",
    threadId: "t-r1",
    botId: null,
    projectId: "p1",
    title: "Daily report",
    summary: "**New article** B004",
    createdAt: "2026-01-01T10:00:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "task-done",
    result:
      "**New article** B004\n\n- Preview: https://acme.dev/blog/preview/b004\n- `GZ 30` is repealed.",
  });
  await using screen = await render(
    <InboxList
      {...props}
      done={false}
      othersCount={0}
      entries={[{ source: "thread", environmentId, item: report }]}
    />,
  );
  const text = screen.getByTestId("inbox-item-r1").element().textContent;
  expect(text).toContain("New article B004");
  expect(text).toContain("Preview: acme.dev GZ 30 is repealed.");
  expect(text).not.toMatch(/\*\*|`|https:/);
});

it("puts the project's icon before the thread's name; none without a project", async () => {
  const question = (id: string, projectId: string) =>
    decode({
      id,
      threadId: `t-${id}`,
      botId: null,
      projectId,
      title: `Title ${id}`,
      summary: "",
      createdAt: "2026-01-01T10:00:00.000Z",
      readAt: null,
      doneAt: null,
      kind: "question",
      requestId: "request",
      responseCapability: "live",
      questions: [],
    });
  await using screen = await render(
    <InboxList
      {...props}
      done={false}
      othersCount={0}
      entries={[
        { source: "thread", environmentId, item: question("a", "p1") },
        { source: "thread", environmentId, item: question("b", "scratch") },
        // What the server sends for a thread with no issue nor pull request: the thread as ticket.
        {
          source: "thread",
          environmentId,
          item: decode({
            ...encodeItem(question("c", "p1")),
            ticket: { source: "thread", key: "t-c", label: null, title: "Title c", url: null },
          }),
        },
        // An item about a pull request names it, not the thread: no project icon there.
        { source: "thread", environmentId, item: row("d", null, { projectId: "p1" }) },
      ]}
    />,
  );
  const first = screen.getByTestId("inbox-item-a").element();
  await expect.element(screen.getByText("Title a").first()).toBeInTheDocument();
  const icon = first.querySelector("[data-slot=project-monogram]");
  expect(icon?.compareDocumentPosition(screen.getByText("Title a").first().element())).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  const iconIn = (id: string) =>
    screen.getByTestId(`inbox-item-${id}`).element().querySelector("[data-slot=project-monogram]");
  expect(iconIn("b")).toBeNull();
  expect(iconIn("c")).not.toBeNull();
  expect(iconIn("d")).toBeNull();
});

import { InboxItem, type EnvironmentId } from "@yunoo/contracts";
import { Schema } from "effect";
import { userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

const environmentId = "env" as EnvironmentId;
const decode = Schema.decodeSync(InboxItem);
const pr = (n: number, extra: object = {}) =>
  decode({
    id: `i${n}`,
    threadId: `t${n}`,
    botId: null,
    projectId: "p1",
    title: `Title ${n}`,
    summary: "",
    createdAt: `2026-01-01T10:0${9 - n}:00.000Z`,
    readAt: null,
    doneAt: null,
    kind: "pr-ready",
    pullRequest: {
      url: "https://example.com/pull/1",
      host: "example.com",
      repository: "example/repo",
      number: 300 + n,
      title: `Title ${n}`,
      headBranch: "f",
      baseBranch: "main",
      reviewDecision: null,
      additions: null,
      deletions: null,
      changedFiles: null,
    },
    ask: { type: "merge", number: 300 + n },
    ...extra,
  });

const question = (id: string, createdAt: string) =>
  decode({
    id,
    threadId: "t-ticket",
    botId: null,
    projectId: "p1",
    title: "YB-12 · Inbox v2",
    summary: "",
    createdAt,
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId: `request-${id}`,
    questions: [],
  });

const store = vi.hoisted(() => ({
  items: [] as Array<InboxItem>,
  done: [] as Array<InboxItem>,
  hidden: [] as Array<InboxItem>,
  connected: false,
}));

// The real state keeps one entry per item between renders; so does the mock.
const entries = new WeakMap<InboxItem, { environmentId: EnvironmentId; item: InboxItem }>();
const entryOf = (item: InboxItem) => {
  const entry = entries.get(item) ?? { environmentId, item };
  entries.set(item, entry);
  return entry;
};

vi.mock(import("~/state/inbox"), async (original) => ({
  ...(await original()),
  useEnvironmentInbox: () => ({
    items: store.items.map(entryOf),
    updates: [],
    done: store.done.map(entryOf),
    loaded: true,
    multipleEnvironments: false,
    othersCount: 0,
    hidden: store.hidden.map(entryOf),
  }),
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  // Marking read is what the server does: the item comes back with a read date.
  useAtomCommand: vi
    .fn()
    .mockReturnValue(async (input: { input: { ids: ReadonlyArray<string> } }) => {
      store.items = store.items.map((item) =>
        input.input.ids.includes(item.id) ? { ...item, readAt: "2026-01-01T12:00:00.000Z" } : item,
      );
    }),
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({ entries: [], loaded: true, answered: [] }),
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: vi.fn().mockImplementation(() => ({
    environments: store.connected
      ? [
          {
            environmentId,
            label: "Mac",
            connection: { phase: "connected" },
            entry: { enabled: true },
          },
        ]
      : [],
  })),
}));
vi.mock(import("./InboxDetail"), async (original) => ({
  ...(await original()),
  InboxDetail: (props: { item: { id: string }; answered: boolean; onSent: () => void }) => (
    <div>
      <div data-testid="detail">
        {props.item.id}
        {props.answered ? " answered elsewhere" : ""}
      </div>
      <button
        type="button"
        onClick={() => {
          // As the real state does: the answered item leaves the list as the answer goes out.
          props.onSent();
          store.items = store.items.filter((item) => item.id !== props.item.id);
        }}
      >
        send
      </button>
    </div>
  ),
}));

import { InboxPage } from "./InboxPage";

const seed = () => {
  store.connected = false;
  store.hidden = [];
  store.items = [pr(1), pr(2), pr(3)];
  store.done = [pr(4, { doneAt: "2026-01-02T10:00:00.000Z", outcome: "merged" })];
};

const dots = (container: Element) => container.querySelectorAll(".bg-info").length;

it("has two tabs, counts the open items and drops the retired preferences key", async () => {
  localStorage.setItem("yunoo:inbox-preferences", "{}");
  seed();
  await using screen = await render(<InboxPage />);
  const tabs = screen.container.querySelectorAll("[data-slot=toggle]");
  await expect.poll(() => Array.from(tabs, (tab) => tab.textContent)).toEqual(["For you3", "Done"]);
  expect(screen.container.textContent).not.toContain("Updates");
  expect(localStorage.getItem("yunoo:inbox-preferences")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  await expect.element(screen.getByText("You merged PR #304")).toBeInTheDocument();
});

it("walks the flat list with j and k and clears the dot of an opened item", async () => {
  seed();
  await using screen = await render(<InboxPage />);
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i1");
  expect(dots(screen.container)).toBe(3);
  await userEvent.keyboard("j");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
  await userEvent.keyboard("j");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i3");
  await userEvent.keyboard("j");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i3");
  await userEvent.keyboard("k");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
  expect(dots(screen.container)).toBe(1);
});

it("opens the item that takes the place of the answered one, or the last", async () => {
  seed();
  await using screen = await render(<InboxPage />);
  await userEvent.keyboard("j");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
  await userEvent.click(screen.getByRole("button", { name: "send" }));
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i3");
  await userEvent.click(screen.getByRole("button", { name: "send" }));
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i1");
  await userEvent.click(screen.getByRole("button", { name: "send" }));
  await expect.element(screen.getByText("You're all caught up")).toBeInTheDocument();
});

describe("a request that leaves the list", () => {
  const shown = question("q-shown", "2026-01-01T10:00:00.000Z");
  const urgent = question("q-urgent", "2026-01-01T09:00:00.000Z");

  it("hidden behind a more urgent one of its ticket, is not answered elsewhere", async () => {
    store.connected = true;
    store.done = [];
    store.hidden = [];
    store.items = [shown];
    await using screen = await render(<InboxPage />);
    await expect.element(screen.getByTestId("detail")).toHaveTextContent("q-shown");
    store.items = [urgent];
    store.hidden = [shown];
    await screen.rerender(<InboxPage />);
    await expect.element(screen.getByTestId("detail")).toHaveTextContent("q-urgent");
    expect(screen.getByTestId("detail").element().textContent).not.toContain("answered");
  });

  it("gone from both lists, was answered elsewhere", async () => {
    store.connected = true;
    store.done = [];
    store.hidden = [];
    store.items = [shown];
    await using screen = await render(<InboxPage />);
    await expect.element(screen.getByTestId("detail")).toHaveTextContent("q-shown");
    store.items = [];
    await screen.rerender(<InboxPage />);
    await expect
      .element(screen.getByTestId("detail"))
      .toHaveTextContent("q-shown answered elsewhere");
  });
});

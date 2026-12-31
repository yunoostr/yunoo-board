import {
  AutomationId,
  type AutomationInboxItem,
  InboxItem,
  type EnvironmentId,
} from "@yunoo/contracts";
import { Schema } from "effect";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { NewDesignFrame } from "../../../../test/newDesignFrame";
import { render } from "../../../../test/render";

const environmentId = "env" as EnvironmentId;
const vps = "vps" as EnvironmentId;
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
  automations: [] as Array<AutomationInboxItem>,
  items: [] as Array<InboxItem>,
  done: [] as Array<InboxItem>,
  hidden: [] as Array<InboxItem>,
  /** Items of a second environment, always connected. */
  elsewhere: [] as Array<InboxItem>,
  connected: false,
  /** Listed but not connected, as an environment that dropped off. */
  offline: false,
  /** Every automation message put away, once per call. */
  putAway: [] as Array<string>,
  /** Those put away by hand, not for having been read. */
  byHand: [] as Array<string>,
}));

const automationEntries = new WeakMap<
  AutomationInboxItem,
  { environmentId: EnvironmentId; item: AutomationInboxItem }
>();
const automationEntryOf = (item: AutomationInboxItem) => {
  const entry = automationEntries.get(item) ?? { environmentId, item };
  automationEntries.set(item, entry);
  return entry;
};

// The real state keeps one entry per item between renders; so does the mock.
const entries = new WeakMap<InboxItem, { environmentId: EnvironmentId; item: InboxItem }>();
const entryOf = (item: InboxItem) => {
  const entry = entries.get(item) ?? { environmentId, item };
  entries.set(item, entry);
  return entry;
};
const elsewhereOf = (item: InboxItem) => {
  const entry = entries.get(item) ?? { environmentId: vps, item };
  entries.set(item, entry);
  return entry;
};

vi.mock(import("~/state/inbox"), async (original) => ({
  ...(await original()),
  useEnvironmentInbox: () => ({
    items: [...store.items.map(entryOf), ...store.elsewhere.map(elsewhereOf)],
    updates: [],
    done: store.done.map(entryOf),
    loaded: true,
    multipleEnvironments: false,
    othersCount: 0,
    hidden: store.hidden.map(entryOf),
  }),
  useAutomationInbox: () => {
    const waiting = (item: AutomationInboxItem) =>
      item.kind === "approval" ? item.outcome === null : item.doneAt === null;
    return {
      waiting: store.automations.filter(waiting).map(automationEntryOf),
      done: store.automations.filter((item) => !waiting(item)).map(automationEntryOf),
      loaded: true,
    };
  },
  useInboxBadgeCount: () =>
    store.items.length +
    store.automations.filter((item) =>
      item.kind === "approval" ? item.outcome === null : item.doneAt === null,
    ).length,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  // Marking read is what the server does: the item comes back with a read date. A message of an
  // automation put away comes back done.
  useAtomCommand: vi
    .fn()
    .mockReturnValue(async (input: { input: { ids?: ReadonlyArray<string>; putAway?: true } }) => {
      const ids = input.input.ids ?? [];
      store.items = store.items.map((item) =>
        ids.includes(item.id) ? { ...item, readAt: "2026-01-01T12:00:00.000Z" } : item,
      );
      store.automations = store.automations.map((item) => {
        if (!ids.includes(item.id)) return item;
        store.putAway.push(item.id);
        if (input.input.putAway === true) store.byHand.push(item.id);
        return { ...item, doneAt: "2026-01-01T12:00:00.000Z" };
      });
      return { _tag: "Success" };
    }),
}));
// The owner may answer, as a paired device with the right to run automations can.
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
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
    environments: [
      ...(store.connected || store.offline
        ? [
            {
              environmentId,
              label: "Mac",
              connection: { phase: store.connected ? "connected" : "disconnected" },
              entry: { enabled: true },
            },
          ]
        : []),
      ...(store.elsewhere.length > 0
        ? [
            {
              environmentId: vps,
              label: "VPS",
              connection: { phase: "connected" },
              entry: { enabled: true },
            },
          ]
        : []),
    ],
  })),
}));
vi.mock(import("./ThreadRequest"), async (original) => ({
  ...(await original()),
  ThreadRequest: (props: { item: { id: string }; answered: boolean; onSent: () => void }) => (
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

import { InboxView } from "./InboxView";

/** Past the moment a request takes no answer, so a press meant for the last one is not taken. */
const clock = { now: 1_000 };
vi.spyOn(performance, "now").mockImplementation(() => clock.now);
const settle = () => void (clock.now += 550);

const inbox = () => (
  <NewDesignFrame>
    <InboxView />
  </NewDesignFrame>
);

const seed = () => {
  store.automations = [];
  store.connected = false;
  store.offline = false;
  store.elsewhere = [];
  store.putAway = [];
  store.byHand = [];
  store.hidden = [];
  store.items = [pr(1), pr(2), pr(3)];
  store.done = [pr(4, { doneAt: "2026-01-02T10:00:00.000Z", outcome: "merged" })];
};

const wide = () => page.viewport(1280, 800);
await wide();
/** A phone's window, until the test is over. */
const narrow = async () => {
  await page.viewport(390, 844);
  return { [Symbol.asyncDispose]: wide };
};

/** How many rows still have to be opened: their text is darker. */
const unread = (container: Element) =>
  container.querySelectorAll("[data-testid^=inbox-item] .text-nd-text").length;

it("has two tabs, counts the open items and drops the retired preferences key", async () => {
  localStorage.setItem("yunoo:inbox-preferences", "{}");
  seed();
  await using screen = await render(inbox());
  await expect.element(screen.getByRole("tab", { name: "For you 3" })).toBeVisible();
  expect(screen.container.textContent).not.toContain("Updates");
  expect(localStorage.getItem("yunoo:inbox-preferences")).toBeNull();
  await userEvent.click(screen.getByRole("tab", { name: "Decided" }));
  await expect.element(screen.getByText("You merged PR #304")).toBeInTheDocument();
});

it("walks the flat list with j and k and marks an opened item read", async () => {
  seed();
  await using screen = await render(inbox());
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i1");
  expect(unread(screen.container)).toBe(3);
  await userEvent.keyboard("j");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
  await userEvent.keyboard("j");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i3");
  await userEvent.keyboard("j");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i3");
  await userEvent.keyboard("k");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
  expect(unread(screen.container)).toBe(1);
});

it("keeps the item read when a newer one comes, though it was not picked", async () => {
  seed();
  store.items = [pr(2)];
  await using screen = await render(inbox());
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
  store.items = [pr(1), pr(2)];
  await screen.rerender(inbox());
  await expect.element(screen.getByTestId("inbox-item-i1")).toBeVisible();
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
});

it("opens the item that takes the place of the answered one, or the last", async () => {
  seed();
  await using screen = await render(inbox());
  await userEvent.keyboard("j");
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
  await userEvent.click(screen.getByRole("button", { name: "send" }));
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i3");
  await userEvent.click(screen.getByRole("button", { name: "send" }));
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i1");
  await userEvent.click(screen.getByRole("button", { name: "send" }));
  await expect.element(screen.getByText(/^Your bots are getting on with it/)).toBeInTheDocument();
});

it("keeps the item read on screen, its buttons held, while its server is away", async () => {
  seed();
  store.connected = true;
  store.items = [pr(1)];
  store.elsewhere = [pr(2)];
  await using screen = await render(inbox());
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i1");

  // Its items hidden, the other environment's item would otherwise open, buttons and all.
  store.connected = false;
  store.offline = true;
  store.items = [];
  await screen.rerender(inbox());
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i1");
  await expect.element(screen.getByRole("button", { name: "send" })).toBeDisabled();
  await expect
    .element(screen.getByText("Mac is disconnected. You can act on this once it reconnects."))
    .toBeVisible();

  store.connected = true;
  store.offline = false;
  store.items = [pr(1)];
  await screen.rerender(inbox());
  await expect.element(screen.getByTestId("detail")).toHaveTextContent("i1");
  await expect.element(screen.getByRole("button", { name: "send" })).toBeEnabled();
});

describe("a request that leaves the list", () => {
  const shown = question("q-shown", "2026-01-01T10:00:00.000Z");
  const urgent = question("q-urgent", "2026-01-01T09:00:00.000Z");

  it("hidden behind a more urgent one of its ticket, is not answered elsewhere", async () => {
    seed();
    store.connected = true;
    store.done = [];
    store.hidden = [];
    store.items = [shown];
    await using screen = await render(inbox());
    await expect.element(screen.getByTestId("detail")).toHaveTextContent("q-shown");
    store.items = [urgent];
    store.hidden = [shown];
    await screen.rerender(inbox());
    await expect.element(screen.getByTestId("detail")).toHaveTextContent("q-urgent");
    expect(screen.getByTestId("detail").element().textContent).not.toContain("answered");
  });

  it("gone from both lists, was answered elsewhere", async () => {
    seed();
    store.connected = true;
    store.done = [];
    store.hidden = [];
    store.items = [shown];
    await using screen = await render(inbox());
    await expect.element(screen.getByTestId("detail")).toHaveTextContent("q-shown");
    store.items = [];
    await screen.rerender(inbox());
    await expect
      .element(screen.getByTestId("detail"))
      .toHaveTextContent("q-shown answered elsewhere");
  });
});

describe("an automation's request", () => {
  const approval = (id: string, createdAt: string, extra: object = {}): AutomationInboxItem =>
    ({
      id,
      automationId: AutomationId.make("auto-1"),
      automationName: "Doublons d'issues",
      runId: id,
      step: "ok",
      createdAt,
      doneAt: null,
      kind: "approval",
      question: `Fermer ${id} ?`,
      approveLabel: `Fermer ${id}`,
      refuseLabel: "Garder",
      deadline: null,
      outcome: null,
      ...extra,
    }) as AutomationInboxItem;
  const message = (id: string, createdAt: string): AutomationInboxItem =>
    ({
      id,
      automationId: AutomationId.make("auto-1"),
      automationName: "Point du lundi",
      runId: id,
      step: "tell",
      createdAt,
      doneAt: null,
      kind: "message",
      text: `Message ${id}`,
    }) as AutomationInboxItem;

  it("opens the request a link names, on its machine", async () => {
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [
      approval("VEL-55", "2026-01-01T10:00:00.000Z"),
      approval("VEL-56", "2026-01-01T09:00:00.000Z"),
    ];
    await using screen = await render(inbox(), { router: "/?env=env&item=VEL-56" });
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-56" })).toBeVisible();
  });

  it("says a linked request was handled, and never opens another one in its place", async () => {
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [
      approval("VEL-55", "2026-01-01T10:00:00.000Z"),
      approval("VEL-57", "2026-01-01T08:00:00.000Z", {
        outcome: "approved",
        doneAt: "2026-01-01T09:00:00.000Z",
      }),
    ];
    await using ended = await render(inbox(), { router: "/?env=env&item=VEL-57" });
    await expect.element(ended.getByRole("heading", { name: "Fermer VEL-57 ?" })).toBeVisible();
    await expect
      .element(ended.getByRole("button", { name: "Fermer VEL-57" }))
      .not.toBeInTheDocument();
    await expect
      .element(ended.getByRole("button", { name: "Fermer VEL-55" }))
      .not.toBeInTheDocument();
  });

  it("says a request a link names is handled when it is gone", async () => {
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [approval("VEL-55", "2026-01-01T10:00:00.000Z")];
    await using gone = await render(inbox(), { router: "/?env=env&item=VEL-40" });
    await expect.element(gone.getByText("This request has already been handled.")).toBeVisible();
    await expect
      .element(gone.getByRole("button", { name: "Fermer VEL-55" }))
      .not.toBeInTheDocument();
  });

  it("says a linked request waits for its machine, not that it was handled", async () => {
    seed();
    store.connected = false;
    store.offline = true;
    store.items = [];
    store.automations = [];
    await using away = await render(inbox(), { router: "/?env=env&item=VEL-40" });
    await expect
      .element(away.getByText("Mac is disconnected. This request opens once it reconnects."))
      .toBeVisible();
    await expect
      .element(away.getByText("This request has already been handled."))
      .not.toBeInTheDocument();
  });

  it("lists what the other machines ask while that of the linked request is away", async () => {
    seed();
    store.offline = true;
    store.items = [];
    store.elsewhere = [pr(2)];
    await using away = await render(inbox(), { router: "/?env=env&item=VEL-40" });
    await expect
      .element(away.getByText("Mac is disconnected. This request opens once it reconnects."))
      .toBeVisible();
    await expect.element(away.getByTestId("detail")).not.toBeInTheDocument();
    await away.getByTestId("inbox-item-i2").click();
    await expect.element(away.getByTestId("detail")).toHaveTextContent("i2");
  });

  it("stays the one read when a newer one comes, though it was not picked", async () => {
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [approval("VEL-56", "2026-01-01T09:00:00.000Z")];
    await using screen = await render(inbox());
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-56" })).toBeVisible();
    store.automations = [approval("VEL-55", "2026-01-01T10:00:00.000Z"), ...store.automations];
    await screen.rerender(inbox());
    await expect.element(screen.getByTestId("inbox-automation-VEL-55")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-56" })).toBeVisible();
  });

  it("stays on screen without choices when it expires, then is answered elsewhere", async () => {
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [
      approval("VEL-55", "2026-01-01T10:00:00.000Z"),
      approval("VEL-56", "2026-01-01T09:00:00.000Z"),
    ];
    await using screen = await render(inbox());
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-55" })).toBeVisible();

    store.automations = [
      approval("VEL-55", "2026-01-01T10:00:00.000Z", {
        outcome: "expired",
        doneAt: "2026-01-01T11:00:00.000Z",
      }),
      store.automations[1]!,
    ];
    await screen.rerender(inbox());
    await expect
      .element(screen.getByText("No answer came in time. The automation went on without it."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Fermer VEL-56" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Fermer VEL-55" }))
      .not.toBeInTheDocument();

    // The owner opens the other one, which is then answered in another window.
    await userEvent.click(screen.getByTestId("inbox-automation-VEL-56"));
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-56" })).toBeVisible();
    store.automations = [
      store.automations[0]!,
      approval("VEL-56", "2026-01-01T09:00:00.000Z", {
        outcome: "approved",
        doneAt: "2026-01-01T11:05:00.000Z",
      }),
    ];
    await screen.rerender(inbox());
    await expect
      .element(screen.getByText("You chose “Fermer VEL-56”. The automation went on."))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: /Fermer/ })).not.toBeInTheDocument();
  });

  it("walks on with j and k from where the request read was, once it left", async () => {
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [
      approval("VEL-1", "2026-01-01T10:00:00.000Z"),
      approval("VEL-2", "2026-01-01T09:00:00.000Z"),
      approval("VEL-3", "2026-01-01T08:00:00.000Z"),
    ];
    await using screen = await render(inbox());
    await userEvent.click(screen.getByTestId("inbox-automation-VEL-2"));
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-2" })).toBeVisible();
    store.automations = [
      store.automations[0]!,
      approval("VEL-2", "2026-01-01T09:00:00.000Z", {
        outcome: "expired",
        doneAt: "2026-01-01T11:00:00.000Z",
      }),
      store.automations[2]!,
    ];
    await screen.rerender(inbox());
    await expect
      .element(screen.getByRole("button", { name: "Fermer VEL-2" }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("j");
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-3" })).toBeVisible();
  });

  it("puts a message away once it is left, and keeps an approval until it is answered", async () => {
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [
      message("m1", "2026-01-01T10:00:00.000Z"),
      approval("VEL-1", "2026-01-01T09:00:00.000Z"),
      message("m2", "2026-01-01T08:00:00.000Z"),
    ];
    await using screen = await render(inbox());
    await expect.element(screen.getByRole("heading", { name: "Message m1" })).toBeVisible();
    await userEvent.keyboard("j");
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-1" })).toBeVisible();
    await expect.poll(() => store.putAway).toEqual(["m1"]);
    await userEvent.keyboard("j");
    await expect.element(screen.getByRole("heading", { name: "Message m2" })).toBeVisible();
    await screen.unmount();
    await expect.poll(() => store.putAway).toEqual(["m1", "m2"]);
  });

  it("keeps the message of a stopped run once it is left, until it is put away", async () => {
    seed();
    store.connected = true;
    store.items = [];
    const failed = {
      ...approval("r1", "2026-01-01T10:00:00.000Z"),
      kind: "runFailed",
      stepTitle: "Ask",
      tries: 1,
      failure: { code: "disconnected", service: "linear" },
    } as AutomationInboxItem;
    store.automations = [failed, message("m1", "2026-01-01T09:00:00.000Z")];
    await using screen = await render(inbox());
    const heading = screen.getByRole("heading", { name: /^A run stopped/ });
    await expect.element(heading).toBeVisible();
    await userEvent.keyboard("j");
    await expect.element(screen.getByRole("heading", { name: "Message m1" })).toBeVisible();
    await userEvent.keyboard("k");
    await expect.element(heading).toBeVisible();
    // The message left after it is put away; the run's is still there.
    await expect.poll(() => store.putAway).toEqual(["m1"]);
    settle();
    await userEvent.click(screen.getByRole("button", { name: "Put away" }));
    await expect.poll(() => store.putAway).toEqual(["m1", "r1"]);
  });

  it.each([
    {
      what: "a paused workflow",
      waits: { pausedWorkflow: { workflow: "build", runId: "run-9", stepTitle: "Ship" } },
      title: /The workflow “build”, started by the step “Ship”, is paused/,
    },
    {
      what: "a machine that is off",
      waits: { waitsFor: { machine: "Mac" } },
      title: /^Waiting for Mac, which is off/,
    },
    {
      what: "a bot that may still be at work",
      waits: { mayStillWork: { machine: "Mac", stepTitle: "Ship" } },
      title: "The bot of the step “Ship” may still be at work on Mac",
      button: "The bot has stopped, close the step",
    },
  ])("keeps the message on $what once it is left, until it is put away", async (told) => {
    seed();
    store.connected = true;
    store.items = [];
    const waiting = {
      ...message("w1", "2026-01-01T10:00:00.000Z"),
      ...told.waits,
    } as AutomationInboxItem;
    store.automations = [waiting, message("m1", "2026-01-01T09:00:00.000Z")];
    await using screen = await render(inbox());
    const heading = screen.getByRole("heading", { name: told.title });
    await expect.element(heading).toBeVisible();
    await userEvent.keyboard("j");
    await expect.element(screen.getByRole("heading", { name: "Message m1" })).toBeVisible();
    await userEvent.keyboard("k");
    await expect.element(heading).toBeVisible();
    await expect.poll(() => store.putAway).toEqual(["m1"]);
    settle();
    await userEvent.click(screen.getByRole("button", { name: told.button ?? "Put away" }));
    await expect.poll(() => store.putAway).toEqual(["m1", "w1"]);
  });

  it("keeps the message of a service that is down once it is left, until it is put away", async () => {
    seed();
    store.connected = true;
    store.items = [];
    const down = {
      ...message("f1", "2026-01-01T10:00:00.000Z"),
      kind: "failure",
      service: "linear",
      trouble: "disconnected",
      items: "issues",
      projects: ["atelier"],
      automations: ["Triage"],
    } as AutomationInboxItem;
    store.automations = [down, message("m1", "2026-01-01T09:00:00.000Z")];
    await using screen = await render(inbox());
    const reconnect = screen.getByRole("link", { name: "Reconnect Linear" });
    await expect.element(reconnect).toBeVisible();
    await userEvent.keyboard("j");
    await expect.element(screen.getByRole("heading", { name: "Message m1" })).toBeVisible();
    await userEvent.keyboard("k");
    await expect.element(reconnect).toBeVisible();
    await expect.poll(() => store.putAway).toEqual(["m1"]);
    settle();
    await userEvent.click(screen.getByRole("button", { name: "Put away" }));
    await expect.poll(() => store.putAway).toEqual(["m1", "f1"]);
    expect(store.byHand).toEqual(["f1"]);
  });

  it("after an answer, opens what the run writes next, not an older message", async () => {
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [
      approval("VEL-9", "2026-01-01T10:00:00.000Z"),
      message("m2", "2026-01-01T08:00:00.000Z"),
    ];
    await using screen = await render(inbox());
    settle();
    await userEvent.click(screen.getByRole("button", { name: "Fermer VEL-9" }));
    // The server closes the request, and the run goes on and writes to the inbox.
    store.automations = [
      { ...message("m3", "2026-01-01T10:00:05.000Z"), runId: "VEL-9" },
      approval("VEL-9", "2026-01-01T10:00:00.000Z", {
        outcome: "approved",
        doneAt: "2026-01-01T10:00:04.000Z",
      }),
      message("m2", "2026-01-01T08:00:00.000Z"),
    ];
    await screen.rerender(inbox());
    await expect.element(screen.getByRole("heading", { name: "Message m3" })).toBeVisible();
  });

  it("shows the list, then one request with a way back, in a narrow window", async () => {
    await using _narrow = await narrow();
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [
      message("m1", "2026-01-01T10:00:00.000Z"),
      approval("VEL-1", "2026-01-01T09:00:00.000Z"),
    ];
    await using screen = await render(inbox());
    const row = screen.getByTestId("inbox-automation-VEL-1");
    await expect.element(row).toBeVisible();
    await expect.element(screen.getByRole("heading", { level: 2 })).not.toBeInTheDocument();

    await userEvent.click(row);
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-1" })).toBeVisible();
    await expect.element(row).not.toBeInTheDocument();
    // The message at the top of the list was never on screen: it is not read.
    expect(store.putAway).toEqual([]);
    const back = screen.getByRole("button", { name: "Back to the list" });
    await expect.element(back).toHaveFocus();
    await userEvent.click(back);
    await expect.element(screen.getByTestId("inbox-automation-m1")).toHaveFocus();
    await expect.element(screen.getByRole("heading", { level: 2 })).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("inbox-automation-m1"));
    await expect.element(screen.getByRole("heading", { name: "Message m1" })).toBeVisible();
    await userEvent.click(back);
    await expect.poll(() => store.putAway).toEqual(["m1"]);
  });

  it("moves focus to the tab after the last request is answered, in a narrow window", async () => {
    await using _narrow = await narrow();
    seed();
    store.items = [pr(1)];
    await using screen = await render(inbox());
    await userEvent.click(screen.getByTestId("inbox-item-i1"));
    await userEvent.click(screen.getByRole("button", { name: "send" }));
    await expect.element(screen.getByRole("tab", { name: "For you" })).toHaveFocus();
  });

  it("shows the list and the request together only where both have room", async () => {
    await page.viewport(700, 800);
    await using _narrow = { [Symbol.asyncDispose]: wide };
    seed();
    await using screen = await render(inbox());
    await expect.element(screen.getByTestId("inbox-item-i1")).toBeVisible();
    await expect.element(screen.getByTestId("detail")).not.toBeInTheDocument();
    await page.viewport(800, 800);
    await expect.element(screen.getByTestId("detail")).toBeVisible();
    const row = screen.getByTestId("inbox-item-i1").element().getBoundingClientRect();
    expect(row.width).toBeLessThan(330);
  });

  it("opens the request a link names first in a narrow window", async () => {
    await using _narrow = await narrow();
    seed();
    store.connected = true;
    store.items = [];
    store.automations = [
      approval("VEL-55", "2026-01-01T10:00:00.000Z"),
      approval("VEL-56", "2026-01-01T09:00:00.000Z"),
    ];
    await using screen = await render(inbox(), { router: "/?env=env&item=VEL-56" });
    await expect.element(screen.getByRole("button", { name: "Fermer VEL-56" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Back to the list" }));
    await expect.element(screen.getByTestId("inbox-automation-VEL-55")).toBeVisible();
  });

  it("moves focus to the request an answer opens, then back to the list, in a narrow window", async () => {
    await using _narrow = await narrow();
    seed();
    await using screen = await render(inbox());
    await userEvent.click(screen.getByTestId("inbox-item-i1"));
    await userEvent.click(screen.getByRole("button", { name: "send" }));
    await expect.element(screen.getByTestId("detail")).toHaveTextContent("i2");
    const back = screen.getByRole("button", { name: "Back to the list" });
    await expect.element(back).toHaveFocus();
    await userEvent.keyboard("j");
    await expect.element(screen.getByTestId("detail")).toHaveTextContent("i3");
    await expect.element(back).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByTestId("inbox-item-i2")).toHaveFocus();
  });

  it("goes back to the first row, or the tab, from a request that is not in the list", async () => {
    await using _narrow = await narrow();
    seed();
    store.connected = true;
    store.items = [];
    const handled = {
      ...approval("VEL-54", "2026-01-01T08:00:00.000Z"),
      outcome: "approved",
      doneAt: "2026-01-01T11:00:00.000Z",
    } as AutomationInboxItem;
    store.automations = [approval("VEL-55", "2026-01-01T10:00:00.000Z"), handled];
    {
      await using screen = await render(inbox(), { router: "/?env=env&item=VEL-54" });
      await userEvent.click(screen.getByRole("button", { name: "Back to the list" }));
      await expect.element(screen.getByTestId("inbox-automation-VEL-55")).toHaveFocus();
    }
    store.automations = [handled];
    await using screen = await render(inbox(), { router: "/?env=env&item=VEL-54" });
    await userEvent.click(screen.getByRole("button", { name: "Back to the list" }));
    await expect.element(screen.getByRole("tab", { name: "For you" })).toHaveFocus();
  });

  it("counts on the tab what the icon counts: an approval and two messages", async () => {
    seed();
    store.items = [];
    store.automations = [
      approval("VEL-55", "2026-01-01T10:00:00.000Z"),
      message("m1", "2026-01-01T09:00:00.000Z"),
      message("m2", "2026-01-01T08:00:00.000Z"),
    ];
    await using screen = await render(inbox());
    await expect.element(screen.getByRole("tab", { name: "For you 3" })).toBeVisible();
  });
});

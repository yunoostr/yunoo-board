import "~/index.css";

import {
  type Bot,
  type BotId,
  type ContextMenuItem,
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ThreadId,
} from "@yunoo/contracts";
import { useLocation } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const ENV = EnvironmentId.make("workshop");
const MAIN = ThreadId.make("main");
const state = vi.hoisted(() => ({
  shells: [] as ReadonlyArray<{ readonly id: string; readonly title: string }>,
  mail: [] as ReadonlyArray<never> | null,
  mayTriage: true,
  settle: vi.fn(),
  rename: vi.fn(),
  menu: vi.fn(),
  groupDialog: vi.fn(),
}));

vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: () => state.shells as never,
  useThreadShell: ((ref: { threadId: string } | null) =>
    state.shells.find((thread) => thread.id === ref?.threadId) ?? null) as never,
  readThreadShell: ((ref: { threadId: string }) =>
    state.shells.find((thread) => thread.id === ref.threadId) ?? null) as never,
  readEnvironmentServerConfigLoaded: () => true,
}));
vi.mock(import("../../state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotsOf: (environmentId) => ({ environmentId, bots: [felix], loaded: true }),
  useLoadedBotMail: () => state.mail,
}));
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  threadTriagePermitted: () => state.mayTriage,
  useOrchestrationCommand: (() => state.rename) as never,
}));
vi.mock(import("../../hooks/useThreadActions"), async (importOriginal) => ({
  ...(await importOriginal()),
  canTurnThreadIntoProject: () => false,
  useThreadActions: (() => ({ settleThread: state.settle })) as never,
}));
vi.mock(import("../../localApi"), async (importOriginal) => ({
  ...(await importOriginal()),
  readLocalApi: (() => ({ contextMenu: { show: state.menu, close: () => {} } })) as never,
}));

vi.mock(import("../ThreadGroupDialog"), async (importOriginal) => ({
  ...(await importOriginal()),
  openThreadGroupDialog: state.groupDialog,
}));

import { act, render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  updateClientSettings,
} from "../../hooks/useSettings";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { ThreadTabs } from "./ThreadTabs";

const felix = {
  id: "felix" as BotId,
  name: "Félix",
  role: "Website",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  mainThreadId: MAIN,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;

/** The higher the number, the older the thread. */
const thread = (number: number, fields: object = {}) => ({
  id: `t${number}`,
  title: `Thread ${number}`,
  environmentId: ENV,
  projectId: "pottery",
  createdAt: new Date(Date.UTC(2026, 11, 20) - number * 60_000).toISOString(),
  updatedAt: "2026-12-20T10:00:00.000Z",
  settledAt: null,
  settledOverride: null,
  archivedAt: null,
  deletedAt: null,
  pinnedAt: null,
  snoozedUntil: null,
  branch: null,
  worktreePath: null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  latestRun: null,
  latestUserMessageAt: null,
  runtime: null,
  pullRequests: [],
  source: {
    botId: felix.id,
    latestVisibleMessage: null,
    lineage: { relationshipToParent: null },
  },
  lineage: { parentThreadId: null, relationshipToParent: null },
  ...fields,
});
const main = { ...thread(99), id: MAIN, title: "Félix" };
/** Its pull request is merged, which is what a finished thread is. */
const merged = {
  pullRequests: [
    {
      url: "https://example.test/pottery/pull/1",
      host: "example.test",
      repository: "pottery",
      number: 1,
      snapshot: { state: "merged" },
    },
  ],
};

const row = (
  threadId: string,
  width = 700,
  botId: BotId | null = felix.id,
  parentThreadLink: ComponentProps<typeof ThreadTabs>["parentThreadLink"] = null,
) => (
  <SharedTooltipProvider>
    <div style={{ display: "flex", width }}>
      <ThreadTabs
        threadBotId={botId}
        autoOpenBotTab={false}
        activeThreadEnvironmentId={ENV}
        activeThreadId={ThreadId.make(threadId)}
        activeThreadTitle=""
        isServerThread
        activeProject={null}
        parentThreadLink={parentThreadLink}
        onOpenThread={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
        onFindInThread={() => {}}
      />
    </div>
  </SharedTooltipProvider>
);
type Screen = Awaited<ReturnType<typeof render>>;
const tabs = (screen: Screen) => [...screen.container.querySelectorAll<HTMLElement>("[role=tab]")];
const names = (screen: Screen) => tabs(screen).map((tab) => tab.textContent);
const places = (screen: Screen) => tabs(screen).map((tab) => tab.getBoundingClientRect().left);
const cross = (screen: Screen, title: string) =>
  screen.getByRole("button", { name: `Close ${title}`, exact: true });
const pathOf = (screen: Screen) => screen.router?.state.location.pathname;
const settledIds = () => state.settle.mock.calls.map(([ref]) => ref.threadId);
const working = {
  runtime: { status: "running", activeRunId: "run" },
  latestRun: { status: "running" },
};
const openOthers = async (screen: Screen) => {
  await screen.getByRole("button", { name: /^Other threads/ }).click();
  await expect.element(page.getByRole("textbox", { name: "Search threads" })).toHaveFocus();
};
const listed = () =>
  [...document.querySelectorAll("[data-other-thread]")].map((button) =>
    button.getAttribute("data-other-thread"),
  );

const forty = Array.from({ length: 40 }, (_, index) => thread(index + 1));
/** The row on one of the bot's threads, with nothing done yet. */
const renderRow = (threadId: string, shells: ReadonlyArray<ReturnType<typeof thread>> = forty) => {
  // The browser keeps the settings another test file saved, and the bar's choice changes this row.
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  state.shells = [main, ...shells];
  state.mail = [];
  state.mayTriage = true;
  state.settle.mockReset().mockImplementation((ref: { readonly threadId: string }) => {
    state.shells = state.shells.map((shell) =>
      shell.id === ref.threadId
        ? { ...shell, settledOverride: "settled", settledAt: "2026-12-20T10:00:00.000Z" }
        : shell,
    );
    return Promise.resolve(AsyncResult.success(undefined));
  });
  state.rename.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.menu.mockReset().mockResolvedValue(null);
  state.groupDialog.mockReset();
  return render(row(threadId), { router: `/${ENV}/${threadId}` });
};

it("fits the first of forty threads in the row and always shows the open one", async () => {
  await using screen = await renderRow("t1");
  const first = names(screen);
  expect(first.length).toBeGreaterThan(3);
  expect(first).toEqual(first.map((_, index) => `Thread ${index + 1}`));

  await screen.rerender(row("t33"));
  expect(names(screen)).toEqual([...first.slice(0, -1), "Thread 33"]);
  await expect
    .element(screen.getByRole("tab", { name: /Thread 33$/ }))
    .toHaveAttribute("aria-selected", "true");
  const after = names(screen);
  // The thread brought into the row stays when another tab is chosen.
  await screen.rerender(row("t1"));
  expect(names(screen)).toEqual(after);

  const strip = screen.container.querySelector("[data-thread-tabs]")!;
  expect(strip.scrollWidth).toBeLessThanOrEqual(strip.clientWidth);
  await screen.rerender(row("t33", 150));
  // The row measures its new width a frame later.
  await expect.poll(() => names(screen)).toEqual(["Thread 33"]);
  expect(strip.scrollWidth).toBeLessThanOrEqual(strip.clientWidth);
});

it("shows no tab for the bot's main chat", async () => {
  await using screen = await renderRow(MAIN);
  expect(names(screen)).not.toContain("Félix");
  expect(tabs(screen).every((tab) => tab.getAttribute("aria-selected") === "false")).toBe(true);
});

it("moves no tab when a thread changes its title or its state", async () => {
  await using screen = await renderRow("t2");
  const before = places(screen);
  state.shells = state.shells.map((shell) =>
    shell.id === "t1"
      ? { ...shell, title: "A much longer title, written by the agent", hasPendingUserInput: true }
      : shell,
  );
  await screen.rerender(row("t2"));
  expect(names(screen)[0]).toBe("A much longer title, written by the agent");
  expect(places(screen)).toEqual(before);
});

it("puts a pinned thread first", async () => {
  await using screen = await renderRow("t1", [
    ...forty,
    thread(60, { pinnedAt: "2026-12-20T10:00:00.000Z" }),
  ]);
  expect(names(screen).slice(0, 2)).toEqual(["Thread 60", "Thread 1"]);
});

it("opens a thread and its menu from the keyboard", async () => {
  await using screen = await renderRow("t1");
  await screen.getByRole("tab", { name: /Thread 1$/ }).click();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(screen.getByRole("tab", { name: /Thread 2$/ })).toHaveFocus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await vi.waitFor(() => expect(state.menu).toHaveBeenCalledOnce());
  const items = state.menu.mock.calls[0]![0] as ReadonlyArray<ContextMenuItem>;
  expect(items[0]?.id).toBe("rename");
  expect(items.at(-1)?.id).toBe("delete");
  expect(state.menu.mock.calls[0]![2]).toBe("keyboard");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/workshop/t2"));
});

it("renames a thread in its tab, even one that had none", async () => {
  await using screen = await renderRow("t1");
  state.menu.mockResolvedValue("rename");
  await openOthers(screen);
  await page.getByRole("button", { name: /Thread 30/ }).click({ button: "right" });
  const input = screen.getByRole("textbox", { name: "Thread title" });
  await expect.element(input).toHaveValue("Thread 30");
  await input.fill("Kiln schedule");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(state.rename).toHaveBeenCalledWith({
      environmentId: ENV,
      input: { threadId: "t30", title: "Kiln schedule" },
    }),
  );
  await expect.element(input).not.toBeInTheDocument();
});

it("gives a renamed tab its new width and the focus", async () => {
  await using screen = await renderRow("t1");
  const widthOf = () => tabs(screen)[0]!.getBoundingClientRect().width;
  const before = widthOf();
  await screen.getByRole("tab", { name: /Thread 1$/ }).dblClick();
  await userEvent.keyboard("Kiln schedule for January{Enter}");
  await vi.waitFor(() => expect(document.activeElement).toBe(tabs(screen)[0]));
  // The new title comes back from the server a moment later.
  state.shells = state.shells.map((shell) =>
    shell.id === "t1" ? { ...shell, title: "Kiln schedule for January" } : shell,
  );
  await screen.rerender(row("t1"));
  expect(widthOf()).toBeGreaterThan(before + 40);
});

it("leaves the title alone when a rename is given up or empty", async () => {
  await using screen = await renderRow("t1");
  const tab = screen.getByRole("tab", { name: /Thread 1$/ });
  await tab.dblClick();
  await userEvent.keyboard("Other{Escape}");
  await expect.element(tab).toBeInTheDocument();
  await tab.dblClick();
  await userEvent.keyboard("{Backspace}{Enter}");
  await expect.element(tab).toBeInTheDocument();
  expect(state.rename).not.toHaveBeenCalled();
});

it("points out a waiting thread under the list and finds any thread by name", async () => {
  await using screen = await renderRow(
    "t1",
    forty.map((shell) => (shell.id === "t35" ? { ...shell, hasPendingUserInput: true } : shell)),
  );
  await expect
    .element(screen.getByRole("button", { name: "Other threads, 1 waiting for your answer" }))
    .toBeInTheDocument();
  await openOthers(screen);
  expect(listed()[0]).toBe("t35");
  expect(listed()).toHaveLength(40 - tabs(screen).length);

  await userEvent.keyboard("thread 1");
  await vi.waitFor(() => expect(listed()[0]).toBe("t1"));
  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(listed()).toEqual(["t12"]));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/workshop/t12"));
  await expect
    .element(page.getByRole("textbox", { name: "Search threads" }))
    .not.toBeInTheDocument();
});

it("walks the list with the arrow keys and gives the focus back on Escape", async () => {
  await using screen = await renderRow("t1");
  await openOthers(screen);
  await userEvent.keyboard("{ArrowDown}{ArrowDown}");
  expect(document.activeElement?.getAttribute("data-other-thread")).toBe(listed()[1]);
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: /^Other threads/ })).toHaveFocus();
});

it("goes back to the bot when the open thread is settled, unless the user has moved on", async () => {
  await using screen = await renderRow("t1");
  const pathname = () => screen.router?.state.location.pathname;
  const settleFromMenu = async () => {
    state.menu.mockResolvedValue("settle");
    await screen.getByRole("tab", { name: /Thread 1$/ }).click({ button: "right" });
    await vi.waitFor(() => expect(state.settle).toHaveBeenCalled());
  };
  const settled = state.settle.getMockImplementation()!;
  const answer = Promise.withResolvers<void>();
  state.settle.mockImplementation(async (ref) => {
    await answer.promise;
    return settled(ref);
  });
  await settleFromMenu();
  await screen.getByRole("tab", { name: /Thread 2$/ }).click();
  await vi.waitFor(() => expect(pathname()).toBe("/workshop/t2"));
  await act(() => answer.resolve());
  expect(pathname()).toBe("/workshop/t2");

  await act(() => screen.router?.navigate({ href: "/workshop/t1" }));
  state.settle.mockReset().mockImplementation(settled);
  await settleFromMenu();
  await vi.waitFor(() => expect(pathname()).toBe(`/workshop/${MAIN}`));
});

it("holds a group's menu above its threads, even those in tabs", async () => {
  const group = { id: "classes", name: "Classes" };
  await using screen = await renderRow("t1", [
    thread(1, { group }),
    thread(2),
    thread(3, { group }),
  ]);
  state.menu.mockResolvedValue("rename");
  await openOthers(screen);
  expect(listed()).toEqual(["t1", "t3"]);
  await page.getByRole("button", { name: "Group actions for Classes" }).click();
  const members = [expect.objectContaining({ id: "t1" }), expect.objectContaining({ id: "t3" })];
  await vi.waitFor(() =>
    expect(state.groupDialog).toHaveBeenCalledWith({ kind: "rename", group, threads: members }),
  );
  const items = state.menu.mock.calls[0]![0] as ReadonlyArray<ContextMenuItem>;
  expect(items.map((item) => item.id)).toEqual(["new-thread:0", "settle", "rename", "dissolve"]);
  // The dialog takes the place of the list.
  await expect
    .element(page.getByRole("textbox", { name: "Search threads" }))
    .not.toBeInTheDocument();

  state.menu.mockResolvedValue("dissolve");
  await openOthers(screen);
  await page.getByText("Classes").click({ button: "right" });
  await vi.waitFor(() =>
    expect(state.groupDialog).toHaveBeenLastCalledWith({
      kind: "dissolve",
      group,
      threads: members,
    }),
  );
});

it("settles the finished threads together, but not one the user keeps", async () => {
  await using screen = await renderRow("t2", [
    thread(1, merged),
    thread(2, merged),
    thread(3),
    thread(4, { ...merged, pinnedAt: "2026-12-20T10:00:00.000Z" }),
    thread(5, { ...merged, autoSettleDisabledAt: "2026-12-20T10:00:00.000Z" }),
  ]);
  await openOthers(screen);
  await page.getByRole("button", { name: "Settle the 2 finished threads" }).click();
  await vi.waitFor(() =>
    expect(state.settle.mock.calls.map(([ref]) => ref.threadId)).toEqual(["t1", "t2"]),
  );
  // The open one is closed: the user is back with the bot.
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe(`/workshop/${MAIN}`));
});

it("calls no thread finished before the bots' mail is there", async () => {
  await using screen = await renderRow("t1", [thread(1), thread(2, merged)]);
  state.mail = null;
  await screen.rerender(row("t1"));
  await openOthers(screen);
  await expect
    .element(page.getByRole("button", { name: "See settled threads" }))
    .toBeInTheDocument();
  expect(page.getByRole("button", { name: /^Settle the/ }).query()).toBeNull();
});

it("finds the closed threads", async () => {
  await using screen = await renderRow("t1", [
    thread(1),
    thread(2, { settledAt: "2026-12-19T10:00:00.000Z", settledOverride: "settled" }),
    thread(3, { snoozedUntil: "2099-01-01T00:00:00.000Z" }),
  ]);
  expect(names(screen)).toEqual(["Thread 1"]);
  await openOthers(screen);
  await expect.element(page.getByText("All your threads are in tabs.")).toBeInTheDocument();
  await page.getByRole("button", { name: "See settled threads" }).click();
  expect(listed()).toEqual(["t3", "t2"]);
  await expect.element(page.getByRole("link", { name: "Archived threads" })).toBeInTheDocument();
  await act(() => screen.rerender(row("t2")));
  // An open closed thread has its tab like any other.
  expect(names(screen)).toEqual(["Thread 1", "Thread 2"]);
});

it("names the open bot before its tabs only while the bar lists the threads", async () => {
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  const own = thread(3, { source: { ...thread(3).source, botId: null } });
  await using screen = await renderRow("t1", [thread(1), thread(2), own]);
  const bot = screen.getByTestId("open-bot");
  await expect.element(screen.getByRole("tab", { name: /Thread 1$/ })).toBeVisible();
  await expect.element(bot).not.toBeInTheDocument();

  await act(() => updateClientSettings({ sidebarMode: "threads" }));
  await expect.element(bot).toHaveTextContent("Félix");
  const [firstTab] = places(screen);
  expect(bot.element().getBoundingClientRect().right).toBeLessThanOrEqual(firstTab!);

  // In a narrow row its face is enough, and the open tab keeps its place.
  const strip = screen.container.querySelector("[data-thread-tabs]")!;
  await screen.rerender(row("t1", 150));
  // The row reads its new width once the browser has laid it out.
  await expect.poll(() => names(screen)).toEqual(["Thread 1"]);
  expect(strip.scrollWidth).toBeLessThanOrEqual(strip.clientWidth);

  // A thread with no bot names nobody.
  state.shells = [own];
  await screen.rerender(row("t3", 700, null));
  await expect.element(screen.getByRole("tab", { name: /Thread 3$/ })).toBeVisible();
  await expect.element(bot).not.toBeInTheDocument();
});

it("closes three tabs in a row without opening one, and moves none before the click", async () => {
  await using screen = await renderRow(
    "t1",
    [1, 2, 3, 4, 5].map((number) => thread(number)),
  );
  const tab = screen.getByRole("tab", { name: /Thread 2$/ });
  const places = () =>
    tabs(screen).map((element) => {
      const { left, width } = element.getBoundingClientRect();
      return [left, width];
    });
  const before = places();
  await tab.hover();
  await expect.element(cross(screen, "Thread 2")).toHaveStyle({ opacity: "1" });
  expect(places()).toEqual(before);
  expect(getComputedStyle(cross(screen, "Thread 3").element()).opacity).toBe("0");
  expect(getComputedStyle(cross(screen, "Thread 1").element()).opacity).toBe("1");

  // The server answers none of them: each tab leaves on its own click.
  state.settle.mockImplementation(() => new Promise(() => {}));
  for (const [title, left] of [
    ["Thread 2", ["Thread 1", "Thread 3", "Thread 4", "Thread 5"]],
    ["Thread 3", ["Thread 1", "Thread 4", "Thread 5"]],
    ["Thread 4", ["Thread 1", "Thread 5"]],
  ] as const) {
    await screen.getByRole("tab", { name: new RegExp(`${title}$`) }).hover();
    await cross(screen, title).click();
    expect(names(screen)).toEqual(left);
  }
  expect(settledIds()).toEqual(["t2", "t3", "t4"]);
  expect(pathOf(screen)).toBe("/workshop/t1");
});

it("closes one tab on a double click, and opens nothing", async () => {
  await using screen = await renderRow("t1", [thread(1), thread(2), thread(3)]);
  await screen.getByRole("tab", { name: /Thread 2$/ }).hover();
  await cross(screen, "Thread 2").dblClick();
  expect(settledIds()).toEqual(["t2"]);
  expect(names(screen)).toEqual(["Thread 1", "Thread 3"]);
  expect(screen.getByRole("textbox", { name: "Thread title" }).query()).toBeNull();
  expect(pathOf(screen)).toBe("/workshop/t1");

  // What follows the last tab does not take the second click either.
  await screen.getByRole("tab", { name: /Thread 3$/ }).hover();
  await cross(screen, "Thread 3").dblClick();
  expect(settledIds()).toEqual(["t2", "t3"]);
  expect(pathOf(screen)).toBe("/workshop/t1");
});

it("goes back to the bot when the open tab is closed, and never shows it again on the way", async () => {
  await using screen = await renderRow("t2", [thread(1), thread(2), thread(3)]);
  // As in the app, the row shows the thread of the address.
  function RoutedRow() {
    return row(useLocation({ select: ({ pathname }) => pathname.split("/")[2]! }));
  }
  await screen.rerender(<RoutedRow />);
  const seen: Array<string> = [];
  const observer = new MutationObserver(() => seen.push(names(screen).join()));
  observer.observe(screen.container, { childList: true, subtree: true });
  await cross(screen, "Thread 2").click();
  await vi.waitFor(() => expect(pathOf(screen)).toBe(`/workshop/${MAIN}`));
  await vi.waitFor(() => expect(screen.container.querySelector("[aria-selected=true]")).toBeNull());
  observer.disconnect();
  expect(new Set(seen)).toEqual(new Set(["Thread 1,Thread 3"]));
});

it("keeps the tab of a thread at work in its place, and says why", async () => {
  await using screen = await renderRow("t2", [thread(1), thread(2, working), thread(3)]);
  const answer = Promise.withResolvers<void>();
  state.settle.mockImplementation(async (ref) => {
    // The client settles the thread at once, and takes it back when the server refuses.
    const before = state.shells;
    state.shells = before.map((shell) =>
      shell.id === ref.threadId
        ? { ...shell, settledOverride: "settled", settledAt: "now" }
        : shell,
    );
    await answer.promise;
    state.shells = before;
    return AsyncResult.failure(Cause.fail(new Error("Thread 2 is still working.")));
  });
  await cross(screen, "Thread 2").click();
  await screen.rerender(row("t2"));
  expect(names(screen)).toEqual(["Thread 1", "Thread 2", "Thread 3"]);
  // Asking again while the server thinks changes nothing.
  await cross(screen, "Thread 2").click();
  using added = vi.spyOn(toastManager, "add");
  await act(() => answer.resolve());
  await vi.waitFor(() => expect(added).toHaveBeenCalledOnce());
  expect(JSON.stringify(added.mock.calls[0])).toContain("Thread 2 is still working.");
  expect(settledIds()).toEqual(["t2"]);
  expect(names(screen)).toEqual(["Thread 1", "Thread 2", "Thread 3"]);
  expect(pathOf(screen)).toBe("/workshop/t2");
});

it("closes no thread that waits for the user, and says so", async () => {
  await using screen = await renderRow("t1", [thread(1), thread(2), thread(3)]);
  using added = vi.spyOn(toastManager, "add");
  // The question comes after the last render.
  state.shells = state.shells.map((shell) =>
    shell.id === "t2" ? { ...shell, hasPendingUserInput: true } : shell,
  );
  await screen.getByRole("tab", { name: /Thread 2$/ }).hover();
  await cross(screen, "Thread 2").click();
  expect(added).toHaveBeenCalledOnce();
  expect(JSON.stringify(added.mock.calls[0])).toContain(
    "“Thread 2” is waiting for your answer. Answer it first.",
  );
  tabs(screen)[1]!.focus();
  await userEvent.keyboard("{Delete}");
  expect(added).toHaveBeenCalledTimes(2);
  expect(state.settle).not.toHaveBeenCalled();
  expect(names(screen)).toEqual(["Thread 1", "Thread 2", "Thread 3"]);
  expect(pathOf(screen)).toBe("/workshop/t1");
});

it("has no cross on a pinned thread, nor without the right to close one", async () => {
  const pinnedAt = "2026-12-20T10:00:00.000Z";
  await using screen = await renderRow("t1", [
    thread(1, { pinnedAt }),
    thread(2),
    thread(3, { autoSettleDisabledAt: pinnedAt }),
  ]);
  const crosses = () =>
    [...screen.container.querySelectorAll("[aria-label^='Close ']")].map((button) =>
      button.getAttribute("aria-label"),
    );
  expect(crosses()).toEqual(["Close Thread 2", "Close Thread 3"]);
  tabs(screen)[0]!.focus();
  await userEvent.keyboard("{Delete}");
  expect(state.settle).not.toHaveBeenCalled();

  state.mayTriage = false;
  await screen.rerender(row("t2"));
  expect(crosses()).toEqual([]);
  // A closed thread is in the row only while it is open: leaving it changes nothing on the server.
  state.shells = [main, thread(1), thread(4, { settledAt: "now", settledOverride: "settled" })];
  await screen.rerender(row("t4"));
  expect(crosses()).toEqual(["Close Thread 4"]);
  await cross(screen, "Thread 4").click();
  await vi.waitFor(() => expect(pathOf(screen)).toBe(`/workshop/${MAIN}`));
  expect(state.settle).not.toHaveBeenCalled();
});

it("goes back to the parent when a subagent's tab is closed", async () => {
  const lineage = { parentThreadId: "t1", rootThreadId: "t1", relationshipToParent: "subagent" };
  const subagent = thread(5, { lineage, source: { ...thread(5).source, lineage } });
  await using screen = await renderRow("t5", [thread(1), thread(2), subagent]);
  await screen.rerender(
    row("t5", 700, felix.id, { threadId: ThreadId.make("t1"), title: "Thread 1" }),
  );
  await cross(screen, "Thread 5").click();
  await vi.waitFor(() => expect(pathOf(screen)).toBe("/workshop/t1"));
  expect(state.settle).not.toHaveBeenCalled();
});

it("closes a tab from the keyboard and gives the focus to the one beside it", async () => {
  await using screen = await renderRow("t1", [thread(1), thread(2), thread(3)]);
  const tab = (name: RegExp) => screen.getByRole("tab", { name });
  tabs(screen)[0]!.focus();
  for (const key of ["Meta", "Control", "Alt", "Shift"]) {
    await userEvent.keyboard(`{${key}>}{Delete}{Backspace}{/${key}}`);
  }
  expect(state.settle).not.toHaveBeenCalled();
  await userEvent.keyboard("{ArrowRight}{Delete}");
  await expect.element(tab(/Thread 3$/)).toHaveFocus();
  // The last one gives it to the one before.
  await userEvent.keyboard("{Backspace}");
  await expect.element(tab(/Thread 1$/)).toHaveFocus();
  expect(settledIds()).toEqual(["t2", "t3"]);
  expect(pathOf(screen)).toBe("/workshop/t1");
});

it("opens the tab's menu from its cross", async () => {
  await using screen = await renderRow("t1", [thread(1), thread(2)]);
  await screen.getByRole("tab", { name: /Thread 2$/ }).hover();
  await cross(screen, "Thread 2").click({ button: "right" });
  await vi.waitFor(() => expect(state.menu).toHaveBeenCalledOnce());
  expect(state.settle).not.toHaveBeenCalled();
});

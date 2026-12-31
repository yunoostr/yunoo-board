import { taskDotThread } from "@yunoo/client-runtime/state/botStatus";
import { presentThreadShell, type EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { BotId, EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";
import {
  botLaunchProject,
  botLaunchProjects,
  botPageTasks,
  botTaskAccessibilityLabel,
  botTaskList,
  botTaskMessage,
  botTaskTitle,
  botThreadGroupKey,
  showsBotThreads,
  shownBotThreads,
  threadRowIsFaded,
} from "./bot-page.logic";

const atelier = EnvironmentId.make("atelier");
const arthur = BotId.make("arthur");

const runtime = (status: "running" | "idle") => ({
  status,
  providerName: "Codex",
  providerInstanceId: ProviderInstanceId.make("codex"),
  activeRunId: null,
  lastError: null,
  updatedAt: "2026-12-19T09:00:00.000Z",
});

function thread(
  id: string,
  updatedAt: string,
  overrides: Partial<EnvironmentThreadShell> = {},
  botId: BotId | null = arthur,
): EnvironmentThreadShell {
  const raw = makeRawThreadShell({
    id: ThreadId.make(id),
    ...(botId === null ? {} : { botId }),
    updatedAt: DateTime.makeUnsafe(updatedAt),
  });
  return { ...presentThreadShell(atelier, raw), ...overrides };
}

const failedChild = (parent: EnvironmentThreadShell) =>
  thread(`${parent.id}-child`, "2026-12-19T09:00:00.000Z", {
    lineage: { ...parent.lineage, parentThreadId: parent.id, relationshipToParent: "subagent" },
    source: {
      ...parent.source,
      queue: {
        queuedAt: "2026-12-19T09:00:00.000Z",
        waitsFor: [],
        hold: { type: "start_failed", message: "" },
      },
    },
  });

describe("threadRowIsFaded", () => {
  it("greys what is done or put away, but never a failure", () => {
    const listed = { settled: false, snoozed: false };
    const settled = { settled: true, snoozed: false };
    expect(threadRowIsFaded("done", listed)).toBe(true);
    expect(threadRowIsFaded("replied", listed)).toBe(false);
    expect(threadRowIsFaded("replied", settled)).toBe(true);
    expect(threadRowIsFaded("failed", listed)).toBe(false);
    expect(threadRowIsFaded("failed", settled)).toBe(false);
  });
});

describe("botPageTasks", () => {
  const shells = [
    thread("old-done", "2026-12-17T09:00:00.000Z"),
    thread("recent-done", "2026-12-19T08:00:00.000Z"),
    thread("working", "2026-12-18T09:00:00.000Z", { runtime: runtime("running") }),
    thread("waiting", "2026-12-16T09:00:00.000Z", { hasPendingUserInput: true }),
    thread("other-bot", "2026-12-19T09:00:00.000Z", {}, BotId.make("romane")),
    thread("no-bot", "2026-12-19T09:00:00.000Z", {}, null),
  ];

  it("lists the bot's own tasks, the ones at work first and each group newest first", () => {
    expect(
      botPageTasks(shells, atelier, arthur, false, undefined).map(({ thread }) => thread.id),
    ).toEqual(["working", "waiting", "recent-done", "old-done"]);
  });

  it("lists the threads the bot launched, as its sheet counts them, but not its main chat", () => {
    const main = thread("main", "2026-12-19T09:00:00.000Z");
    const launched = thread("launched", "2026-12-19T09:30:00.000Z", {
      source: { ...main.source, originBot: { botId: arthur }, spawnedBy: { threadId: main.id } },
    });
    expect(
      botPageTasks([main, launched], atelier, arthur, false, main.id).map(
        ({ thread }) => thread.id,
      ),
    ).toEqual(["launched"]);
  });

  it("puts the pinned tasks first, done or not", () => {
    const pinned = [
      ...shells,
      thread("pinned-done", "2026-12-10T09:00:00.000Z", { pinnedAt: "2026-12-19T09:00:00.000Z" }),
    ];
    expect(
      botPageTasks(pinned, atelier, arthur, false, undefined).map(({ thread }) => thread.id)[0],
    ).toBe("pinned-done");
  });

  it("keeps a settled thread, and gives a thread the failed subagent its dot shows", () => {
    const settledAt = "2026-12-19T09:00:00.000Z";
    const parent = thread("parent", "2026-12-19T09:00:00.000Z");
    const failed = failedChild(parent);
    const settled = thread("settled", "2026-12-18T09:00:00.000Z", { settledAt });
    const tasks = botPageTasks([parent, failed, settled], atelier, arthur, false, undefined);
    expect(tasks.map(({ thread }) => thread.id)).toEqual(["parent", "settled"]);
    expect(tasks.map((task) => taskDotThread(task).id)).toEqual(["parent-child", "settled"]);
  });

  it("keeps a thread at work on top when one of its subagents failed", () => {
    const working = shells.find(({ id }) => id === "working")!;
    const tasks = botPageTasks(
      [...shells, failedChild(working)],
      atelier,
      arthur,
      false,
      undefined,
    );
    expect(tasks.map(({ thread }) => thread.id)).toEqual([
      "working",
      "waiting",
      "recent-done",
      "old-done",
    ]);
    expect(taskDotThread(tasks[0]!).id).toBe("working-child");
  });

  it("shows an offline machine's task as last seen, not as a lost connection", () => {
    const lost = thread("t", "2026-12-19T09:00:00.000Z", { runtime: runtime("running") });
    const [task] = botPageTasks(
      [{ ...lost, connectionPhase: "offline" }],
      atelier,
      arthur,
      true,
      undefined,
    );
    expect(task?.thread.connectionPhase).toBeUndefined();
  });
});

describe("botTaskList", () => {
  const pay = { id: "pay", name: "Payment" };
  const site = { id: "site", name: "Site" };
  const day = (hour: number) => `2026-12-19T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const done = { settledAt: day(8) };
  const list = (
    shells: ReadonlyArray<EnvironmentThreadShell>,
    input: { openGroups?: Record<string, boolean>; limit?: number; waiting?: string } = {},
  ) =>
    botTaskList({
      tasks: botPageTasks(shells, atelier, arthur, false, undefined),
      waitsOnBot: (task) => task.thread.id === input.waiting,
      keyOf: (groupId) => botThreadGroupKey(atelier, arthur, groupId),
      openGroups: input.openGroups ?? {},
      limit: input.limit ?? 50,
    });
  const ids = (threads: ReadonlyArray<{ readonly id: string }>) => threads.map(({ id }) => id);

  const shells = [
    thread("site-1", day(1), { group: site, ...done }),
    thread("site-2", day(2), { group: site, ...done }),
    thread("pay-done", day(3), { group: pay, ...done }),
    thread("pay-working", day(4), { group: pay, runtime: runtime("running") }),
    thread("alone", day(5)),
  ];

  it("files the threads under their groups, done ones included, and folds a finished group last", () => {
    const { ungrouped, groups } = list(shells);
    expect(ids(ungrouped.map(({ thread }) => thread))).toEqual(["alone"]);
    expect(
      groups.map(({ group, tasks, doneCount, open }) => [
        group.name,
        ids(tasks.map(({ thread }) => thread)).toSorted(),
        doneCount,
        open,
      ]),
    ).toEqual([
      ["Payment", ["pay-done", "pay-working"], 1, true],
      ["Site", ["site-1", "site-2"], 2, false],
    ]);
  });

  it("keeps a group open while one of its threads waits for another bot", () => {
    const { groups } = list(shells, { waiting: "site-1" });
    expect(groups.find(({ group }) => group.id === "site")).toMatchObject({
      doneCount: 1,
      open: true,
    });
  });

  it("keeps what the user opened or folded by hand", () => {
    const openGroups = {
      [botThreadGroupKey(atelier, arthur, "pay")]: false,
      [botThreadGroupKey(atelier, arthur, "site")]: true,
      [botThreadGroupKey(atelier, BotId.make("romane"), "site")]: false,
    };
    const shown = list(shells, { openGroups });
    expect(shown.groups.map(({ group, open }) => [group.id, open])).toEqual([
      ["pay", false],
      ["site", true],
    ]);
    expect(ids(shownBotThreads(shown)).toSorted()).toEqual(["alone", "site-1", "site-2"]);
  });

  it("counts a page on the threads in no group, so a group is never cut", () => {
    const many = [
      ...Array.from({ length: 60 }, (_, index) => thread(`t${index}`, day(9))),
      ...Array.from({ length: 55 }, (_, index) =>
        thread(`g${index}`, day(1), { group: site, ...done }),
      ),
    ];
    const first = list(many);
    expect(first.ungrouped).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    expect(first.groups[0]).toMatchObject({ doneCount: 55, finished: true });
    expect(first.groups[0]!.tasks).toHaveLength(55);
    expect(list(many, { limit: 100 }).hasMore).toBe(false);
  });

  it("lists every thread flat when none has a group", () => {
    const flat = list(shells.map((shell) => ({ ...shell, group: null })));
    expect(flat.groups).toEqual([]);
    expect(flat.ungrouped).toHaveLength(5);
  });
});

describe("botTaskTitle", () => {
  it("leads with the ticket's key when the task has one", () => {
    const linked = thread("t", "2026-12-19T09:00:00.000Z", {
      title: "Date picker",
      issues: [
        {
          displayKey: "COU-859",
        } as NonNullable<EnvironmentThreadShell["issues"]>[number],
      ],
    });
    expect(botTaskTitle(linked, linked.title)).toBe("COU-859 · Date picker");
    expect(botTaskTitle({ ...linked, issues: [] }, linked.title)).toBe("Date picker");
  });
});

describe("botTaskMessage", () => {
  it("is empty while the server sends no last message", () => {
    expect(botTaskMessage(thread("t", "2026-12-19T09:00:00.000Z"))).toBe("");
  });
});

describe("botLaunchProjects", () => {
  const project = (id: string, extra: { archivedAt?: string; isScratch?: true } = {}) => ({
    environmentId: atelier,
    id: ProjectId.make(id),
    archivedAt: null,
    ...extra,
  });
  const shop = project("shop");
  const api = project("api");
  const projects = [
    shop,
    api,
    project("old", { archivedAt: "2026-12-01T00:00:00.000Z" }),
    project("scratch", { isScratch: true }),
    { ...project("elsewhere"), environmentId: EnvironmentId.make("bureau") },
  ];

  it("lists the bot's own projects in its order", () => {
    const choices = botLaunchProjects({
      environmentId: atelier,
      botProjects: [ProjectId.make("api"), ProjectId.make("shop")],
      projects,
    });
    expect(choices).toEqual([api, shop]);
  });

  it("offers every project of the environment to a bot with none", () => {
    expect(botLaunchProjects({ environmentId: atelier, botProjects: [], projects })).toEqual([
      shop,
      api,
    ]);
  });

  it("falls back to the environment when the bot's projects are gone or archived", () => {
    const choices = botLaunchProjects({
      environmentId: atelier,
      botProjects: [ProjectId.make("old"), ProjectId.make("deleted")],
      projects,
    });
    expect(choices).toEqual([shop, api]);
  });

  it("keeps the draft's project when the bot may use it, else the first", () => {
    expect(botLaunchProject([shop, api], api.id)).toBe(api);
    expect(botLaunchProject([shop, api], ProjectId.make("other"))).toBe(shop);
    expect(botLaunchProject([shop, api], undefined)).toBe(shop);
    expect(botLaunchProject([], undefined)).toBeNull();
  });
});

describe("botTaskAccessibilityLabel", () => {
  it("says the state before the title and skips what is empty", () => {
    expect(
      botTaskAccessibilityLabel({
        title: "COU-868 · Login",
        state: "Decision needed",
        flags: [],
        message: "Waiting for review.",
        time: "10:12",
      }),
    ).toBe("Decision needed, COU-868 · Login, Waiting for review., 10:12");
    expect(
      botTaskAccessibilityLabel({ title: "Task", state: "Done", flags: [], message: "", time: "" }),
    ).toBe("Done, Task");
  });

  it("says settled, snoozed and pinned after the title", () => {
    expect(
      botTaskAccessibilityLabel({
        title: "Task",
        state: "Done",
        flags: ["Settled", "Snoozed", "Pinned"],
        message: "Merged.",
        time: "10:12",
      }),
    ).toBe("Done, Task, Settled, Snoozed, Pinned, Merged., 10:12");
  });
});

describe("showsBotThreads", () => {
  it("opens the profile unless the threads or their composer were asked for", () => {
    expect(showsBotThreads({})).toBe(false);
    expect(showsBotThreads({ focusComposer: false })).toBe(false);
    expect(showsBotThreads({ view: "threads" })).toBe(true);
    expect(showsBotThreads({ focusComposer: true })).toBe(true);
    expect(showsBotThreads({ openChat: true })).toBe(true);
  });
});

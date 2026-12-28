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
  botTaskMessage,
  botTaskTitle,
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
    const failed = thread("child", "2026-12-19T09:00:00.000Z", {
      lineage: {
        ...parent.lineage,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
      source: {
        ...parent.source,
        queue: { queuedAt: settledAt, waitsFor: [], hold: { type: "start_failed", message: "" } },
      },
    });
    const settled = thread("settled", "2026-12-18T09:00:00.000Z", { settledAt });
    const tasks = botPageTasks([parent, failed, settled], atelier, arthur, false, undefined);
    expect(tasks.map(({ thread }) => thread.id)).toEqual(["parent", "settled"]);
    expect(tasks.map((task) => taskDotThread(task).id)).toEqual(["child", "settled"]);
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
    expect(botTaskTitle(linked)).toBe("COU-859 · Date picker");
    expect(botTaskTitle({ ...linked, issues: [] })).toBe("Date picker");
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

import {
  type Bot,
  BotGroupId,
  BotId,
  type BotLayout,
  EnvironmentId,
  IsoDateTime,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { presentThreadShell, type EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { ProjectId, ThreadId } from "@yunoo/contracts";

import {
  buildBotDirectory,
  directoryBots,
  type DirectoryEnvironment,
} from "../../state/bot-directory.logic";
import { makeRawThreadShell } from "../../test-fixtures";
import {
  botFaceIsStale,
  botLine,
  buildBotsListItems,
  formatBotTime,
  groupCollapseKey,
  inProjects,
  orderWithoutBotThreads,
  type BotsSearch,
  type WithoutBotSection,
} from "./bots-list.logic";

const atelier = EnvironmentId.make("atelier");
const portable = EnvironmentId.make("portable");
const decodeIso = Schema.decodeSync(IsoDateTime);
const decodeBotId = Schema.decodeSync(BotId);

const bot = (id: string): Bot => ({
  id: decodeBotId(id),
  name: id,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: decodeIso("2026-12-01T09:00:00.000Z"),
  updatedAt: decodeIso("2026-12-01T09:00:00.000Z"),
});
const [hugo, arthur, romane, camille] = ["hugo", "arthur", "romane", "camille"].map(bot) as [
  Bot,
  Bot,
  Bot,
  Bot,
];

const layout = (ungrouped: ReadonlyArray<Bot>, groups: Record<string, ReadonlyArray<Bot>>) =>
  ({
    ungrouped: ungrouped.map((entry) => entry.id),
    groups: Object.entries(groups).map(([name, bots]) => ({
      id: BotGroupId.make(name),
      name,
      botIds: bots.map((entry) => entry.id),
    })),
  }) satisfies BotLayout;

const environment = (
  environmentId: EnvironmentId,
  bots: ReadonlyArray<Bot> | null,
  saved: BotLayout | null,
): DirectoryEnvironment => ({
  environmentId,
  label: environmentId,
  bots,
  layout: saved,
  offline: false,
  away: false,
  fromCache: false,
});

const items = (
  environments: ReadonlyArray<DirectoryEnvironment>,
  collapsed: ReadonlyArray<string> = [],
) =>
  buildBotsListItems(
    buildBotDirectory({ environments, shells: [], selection: null, now: 0 }),
    new Set(collapsed),
  ).map((item) =>
    item.type === "bot"
      ? `bot:${item.bot.bot.name}`
      : item.type === "group"
        ? `group:${item.name}${item.collapsed ? ":collapsed" : ""}`
        : item.type,
  );

describe("buildBotsListItems", () => {
  const dev = environment(
    atelier,
    [hugo, arthur, romane, camille],
    layout([hugo], { Dev: [arthur, romane], Design: [camille] }),
  );

  it("lists every bot once, the ungrouped bots before the groups", () => {
    expect(items([dev])).toEqual([
      "bot:hugo",
      "group:Dev",
      "bot:arthur",
      "bot:romane",
      "group:Design",
      "bot:camille",
    ]);
  });

  it("keeps a folded group's heading and drops its bots", () => {
    expect(items([dev], [groupCollapseKey(atelier, "Dev")])).toEqual([
      "bot:hugo",
      "group:Dev:collapsed",
      "group:Design",
      "bot:camille",
    ]);
  });

  it("lists a single bot as a plain row", () => {
    expect(items([environment(atelier, [hugo], layout([hugo], {}))])).toEqual(["bot:hugo"]);
  });

  it("lists ungrouped bots without a heading", () => {
    const flat = environment(atelier, [hugo, arthur], layout([hugo, arthur], {}));
    expect(items([flat])).toEqual(["bot:hugo", "bot:arthur"]);
  });

  it("keeps the heading of a group whose only bot is the first one", () => {
    const solo = environment(atelier, [hugo, arthur], layout([], { Lead: [hugo], Dev: [arthur] }));
    expect(items([solo])).toEqual(["group:Lead", "bot:hugo", "group:Dev", "bot:arthur"]);
  });

  it("folds the group of the first bot like any other", () => {
    const solo = environment(atelier, [hugo, arthur], layout([], { Lead: [hugo], Dev: [arthur] }));
    expect(items([solo], [groupCollapseKey(atelier, "Lead")])).toEqual([
      "group:Lead:collapsed",
      "group:Dev",
      "bot:arthur",
    ]);
  });

  it("follows each environment's block with its own groups", () => {
    const two = [
      environment(atelier, [hugo, arthur], layout([hugo], { Dev: [arthur] })),
      environment(portable, [camille], layout([], { Dev: [camille] })),
    ];
    expect(items(two, [groupCollapseKey(portable, "Dev")])).toEqual([
      "bot:hugo",
      "group:Dev",
      "bot:arthur",
      "group:Dev:collapsed",
    ]);
  });

  it("names the environment on a group only with several of them", () => {
    const heading = (environments: ReadonlyArray<DirectoryEnvironment>) =>
      buildBotsListItems(
        buildBotDirectory({ environments, shells: [], selection: null, now: 0 }),
        new Set(),
      ).find((item) => item.type === "group");
    expect(heading([dev])).toMatchObject({ environmentId: null });
    const two = [dev, environment(portable, [], null)];
    expect(heading(two)).toMatchObject({ environmentId: atelier });
  });

  it("shows a loading state until a list arrives, then an empty one", () => {
    expect(items([environment(atelier, null, null)])).toEqual(["loading"]);
    expect(items([environment(atelier, [], null)])).toEqual(["empty"]);
  });

  it("says nothing answers instead of inviting to create a bot when every machine is offline", () => {
    const offline = { ...environment(atelier, null, null), offline: true, away: true };
    expect(items([offline])).toEqual(["silent"]);
    expect(items([offline, environment(portable, [], null)])).toEqual(["empty"]);
    const reached = { ...environment(atelier, null, null), offline: true };
    expect(items([reached])).toEqual(["loading"]);
  });
});

const plainThread = (id: string, title: string, projectId: string): EnvironmentThreadShell => ({
  ...presentThreadShell(atelier, makeRawThreadShell({ id: ThreadId.make(id) })),
  title,
  projectId: ProjectId.make(projectId),
});

describe("buildBotsListItems with threads without a bot", () => {
  const reviewer: Bot = { ...bot("lea"), role: "Relit les PR" };
  const dev = environment(atelier, [hugo, reviewer], layout([hugo, reviewer], {}));
  const directory = buildBotDirectory({
    environments: [dev],
    shells: [],
    selection: null,
    now: 0,
  });
  const gradle = plainThread("t1", "Corriger le build Android", "boutique");
  const ci = plainThread("t2", "Pourquoi la CI est lente", "api");
  const buried = plainThread("t3", "Ranger les tests de la CI", "api");
  const section = (collapsed = false): WithoutBotSection => ({
    threads: [gradle, ci],
    pending: [],
    collapsed,
    projectTitle: (_environmentId, projectId) => (projectId === "boutique" ? "Boutique" : "API"),
    hiddenSettledCount: 0,
    olderState: null,
    filteredProject: null,
  });
  // The search of the hook ranks every thread; here a thread matches when its title has the query.
  const searchOf = (query: string, status: BotsSearch["status"] = "done"): BotsSearch => ({
    query,
    status,
    results: [gradle, ci, buried]
      .filter((thread) => thread.title.toLowerCase().includes(query.trim().toLowerCase()))
      .map((thread) => ({ thread, match: null })),
    botOf: (thread) => (thread === buried ? directoryBots(directory)[0]! : null),
  });
  const labels = (query = "", collapsed = false) =>
    buildBotsListItems(
      directory,
      new Set(),
      section(collapsed),
      query === "" ? null : searchOf(query),
    ).map((item) =>
      item.type === "bot"
        ? `bot:${item.bot.bot.name}`
        : item.type === "thread"
          ? `thread:${item.thread.title}`
          : item.type === "threads-header"
            ? `header:${item.count}${item.collapsed ? ":collapsed" : ""}${item.searching ? ":searching" : ""}`
            : item.type,
    );

  it("ends the list with a heading and one row per thread, in the order given", () => {
    expect(labels()).toEqual([
      "bot:hugo",
      "bot:lea",
      "header:2",
      "thread:Corriger le build Android",
      "thread:Pourquoi la CI est lente",
    ]);
  });

  it("keeps the heading of a folded section and drops its rows", () => {
    expect(labels("", true)).toEqual(["bot:hugo", "bot:lea", "header:2:collapsed"]);
  });

  it("has no heading when no thread is left without a bot", () => {
    expect(
      buildBotsListItems(directory, new Set(), { ...section(), threads: [] }).map(
        (item) => item.type,
      ),
    ).toEqual(["bot", "bot"]);
  });

  it("still lists the threads when there is no bot to show", () => {
    const none = buildBotDirectory({
      environments: [environment(atelier, [], null)],
      shells: [],
      selection: null,
      now: 0,
    });
    expect(buildBotsListItems(directory, new Set()).length).toBe(2);
    expect(buildBotsListItems(none, new Set(), section()).map((item) => item.type)).toEqual([
      "empty",
      "threads-header",
      "thread",
      "thread",
    ]);
  });

  it("finds a bot by its role, then every thread the search found, a bot's included", () => {
    expect(labels("relit")).toEqual(["bot:lea"]);
    expect(labels("ci")).toEqual([
      "header:2:searching",
      "thread:Pourquoi la CI est lente",
      "thread:Ranger les tests de la CI",
    ]);
  });

  it("gives a thread of a bot its face and a thread found by its messages its excerpt", () => {
    const found = {
      ...searchOf("ci"),
      results: [{ thread: buried, match: { messageId: "m1" } as never }],
    };
    const [, thread] = buildBotsListItems(directory, new Set(), section(), found);
    expect(thread).toMatchObject({ type: "thread", bot: { bot: { name: "hugo" } } });
    expect(thread).toMatchObject({ match: { messageId: "m1" } });
  });

  it("matches the bots without caring for case or accents and needs every word", () => {
    expect(labels("RELIT les")).toEqual(["bot:lea"]);
    expect(labels("rélit")).toEqual(["bot:lea"]);
    expect(labels("relit zzz")).toEqual(["no-results"]);
  });

  it("lists the matches of a search whatever the folded state", () => {
    expect(labels("ci", true)).toContain("thread:Pourquoi la CI est lente");
  });

  it("says nothing matches, with the query as typed, or that it is still looking", () => {
    const state = (status: BotsSearch["status"]) =>
      buildBotsListItems(directory, new Set(), section(), {
        ...searchOf("  zzz ", status),
      }).map((item) => (item.type === "no-results" ? [item.query, item.status] : item.type));
    expect(state("done")).toEqual([["zzz", "done"]]);
    expect(state("searching")).toEqual([["zzz", "searching"]]);
    expect(state("failed")).toEqual([["zzz", "failed"]]);
  });

  it("lists the tasks waiting to be sent that match, by title or project", () => {
    const task = {
      key: "p1",
      title: "Ecrire la doc",
      projectId: ProjectId.make("api"),
      environmentId: atelier,
    } as never;
    const found = buildBotsListItems(
      directory,
      new Set(),
      { ...section(), pending: [task] },
      searchOf("doc"),
    );
    expect(found.map((item) => item.type)).toEqual(["threads-header", "pending"]);
  });

  it("says no thread is in a project the list is narrowed to, instead of dropping the section", () => {
    const emptied = { ...section(), threads: [], filteredProject: "Boutique" };
    expect(
      buildBotsListItems(directory, new Set(), emptied).map((item) =>
        item.type === "no-threads" ? item.project : item.type,
      ),
    ).toEqual(["bot", "bot", "Boutique"]);
  });

  it("ends the section with Show more while older settled threads are left", () => {
    const more = { ...section(), hiddenSettledCount: 12, olderState: "failed" as const };
    const rows = buildBotsListItems(directory, new Set(), more);
    expect(rows.at(-1)).toMatchObject({ type: "show-more", hiddenCount: 12, state: "failed" });
    expect(rows.find((item) => item.type === "threads-header")).toMatchObject({ count: 14 });
  });

  it("goes back to the whole list when the query is blank", () => {
    expect(labels("   ")).toEqual(labels(""));
  });
});

describe("inProjects", () => {
  const task = (projectId: string) => ({
    environmentId: atelier,
    projectId: ProjectId.make(projectId),
  });

  it("narrows threads and tasks waiting to be sent to the chosen project alike", () => {
    const items = [task("boutique"), task("api")];
    expect(inProjects(items, new Set(["atelier:api"]))).toEqual([items[1]]);
    expect(inProjects(items, null)).toBe(items);
  });
});

describe("orderWithoutBotThreads", () => {
  const at = (id: string, updatedAt: string, patch: Partial<EnvironmentThreadShell> = {}) => ({
    ...plainThread(id, id, "api"),
    updatedAt,
    ...patch,
  });
  const order = (threads: ReadonlyArray<EnvironmentThreadShell>, settledLimit = 10) =>
    orderWithoutBotThreads({
      threads,
      now: "2026-12-20T12:00:00.000Z",
      settlementEnvironmentIds: new Set([atelier]),
      snoozeEnvironmentIds: new Set([atelier]),
      queuedThreadKeys: new Set(),
      settledLimit,
    });

  it("puts the pinned threads first, then the newest on top", () => {
    const { threads } = order([
      at("old", "2026-12-01T10:00:00.000Z"),
      at("new", "2026-12-19T10:00:00.000Z"),
      at("pinned", "2026-11-01T10:00:00.000Z", { pinnedAt: decodeIso("2026-12-02T10:00:00.000Z") }),
    ]);
    expect(threads.map((thread) => thread.title)).toEqual(["pinned", "new", "old"]);
  });

  it("orders by the time a row shows, so settling a thread does not move it", () => {
    const said = (id: string, messageAt: string) => {
      const base = at(id, "2026-12-20T11:00:00.000Z");
      return {
        ...base,
        source: {
          ...base.source,
          latestVisibleMessage: { updatedAt: DateTime.makeUnsafe(messageAt) } as never,
        },
      };
    };
    const { threads } = order([
      said("quiet", "2026-12-01T10:00:00.000Z"),
      said("recent", "2026-12-19T10:00:00.000Z"),
    ]);
    expect(threads.map((thread) => thread.title)).toEqual(["recent", "quiet"]);
  });

  it("lists settled threads up to the limit and counts the rest for Show more", () => {
    const settled = (id: string, day: number) =>
      at(id, `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`, {
        settledOverride: "settled",
      });
    const all = [
      settled("s1", 1),
      settled("s2", 2),
      settled("s3", 3),
      at("live", "2026-11-01T10:00:00.000Z"),
    ];
    const first = order(all, 2);
    expect(first.threads.map((thread) => thread.title)).toEqual(["s3", "s2", "live"]);
    expect(first.hiddenSettledCount).toBe(1);
    expect(order(all, 3).hiddenSettledCount).toBe(0);
  });
});

describe("botLine", () => {
  it("leads with the state, and says offline over any state once the machine is away", () => {
    expect(botLine({ mood: "working", away: false })).toBe("working");
    expect(botLine({ mood: "waiting", away: false })).toBe("waiting");
    expect(botLine({ mood: "error", away: false })).toBe("error");
    expect(botLine({ mood: "idle", away: false })).toBe("rest");
    expect(botLine({ mood: "done", away: false })).toBe("rest");
    expect(botLine({ mood: "working", away: true })).toBe("offline");
  });

  it("stops the face when the bot is offline or shown from the cache", () => {
    expect(botFaceIsStale({ offline: false, fromCache: false })).toBe(false);
    expect(botFaceIsStale({ offline: true, fromCache: false })).toBe(true);
    expect(botFaceIsStale({ offline: false, fromCache: true })).toBe(true);
  });
});

describe("formatBotTime", () => {
  const now = new Date(2026, 11, 20, 12, 0).getTime();
  const at = (day: number, hour = 10, minute = 42) =>
    new Date(2026, 11, day, hour, minute).toISOString();
  const format = (when: string, locale = "fr") =>
    formatBotTime({ at: when, now, locale, yesterday: "hier" });

  it("shows the time today, then yesterday, the weekday, then the date", () => {
    expect(format(at(20))).toBe("10:42");
    expect(format(at(19, 23, 59))).toBe("hier");
    expect(format(at(15))).toBe("mar.");
    expect(format(at(1))).toBe("1 déc.");
  });

  it("follows the locale", () => {
    expect(format(at(20), "en")).toBe("10:42 AM");
    expect(format(at(15), "en")).toBe("Tue");
  });

  it("shows nothing for a date it cannot read", () => {
    expect(format("")).toBe("");
  });
});

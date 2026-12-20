import {
  type Bot,
  BotGroupId,
  BotId,
  type BotLayout,
  EnvironmentId,
  IsoDateTime,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { presentThreadShell, type EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { ProjectId, ThreadId } from "@yunoo/contracts";

import { buildBotDirectory, type DirectoryEnvironment } from "../../state/bot-directory.logic";
import { makeRawThreadShell } from "../../test-fixtures";
import {
  botFaceIsStale,
  botLine,
  buildBotsListItems,
  formatBotTime,
  groupCollapseKey,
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
    item.type === "bot" || item.type === "featured"
      ? `${item.type}:${item.bot.bot.name}`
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

  it("puts the first bot large, the ungrouped bots before the groups", () => {
    expect(items([dev])).toEqual([
      "featured:hugo",
      "group:Dev",
      "bot:arthur",
      "bot:romane",
      "group:Design",
      "bot:camille",
    ]);
  });

  it("keeps a folded group's heading and drops its bots", () => {
    expect(items([dev], [groupCollapseKey(atelier, "Dev")])).toEqual([
      "featured:hugo",
      "group:Dev:collapsed",
      "group:Design",
      "bot:camille",
    ]);
  });

  it("lists ungrouped bots without a heading when the first one is featured", () => {
    const flat = environment(atelier, [hugo, arthur], layout([hugo, arthur], {}));
    expect(items([flat])).toEqual(["featured:hugo", "bot:arthur"]);
  });

  it("drops the heading of a group whose only bot is featured", () => {
    const solo = environment(atelier, [hugo, arthur], layout([], { Lead: [hugo], Dev: [arthur] }));
    expect(items([solo])).toEqual(["featured:hugo", "group:Dev", "bot:arthur"]);
  });

  it("follows each environment's block with its own groups", () => {
    const two = [
      environment(atelier, [hugo, arthur], layout([hugo], { Dev: [arthur] })),
      environment(portable, [camille], layout([], { Dev: [camille] })),
    ];
    expect(items(two, [groupCollapseKey(portable, "Dev")])).toEqual([
      "featured:hugo",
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
  const section = (collapsed = false): WithoutBotSection => ({
    threads: [gradle, ci],
    pending: [],
    collapsed,
    projectTitle: (_environmentId, projectId) => (projectId === "boutique" ? "Boutique" : "API"),
  });
  const labels = (query = "", collapsed = false) =>
    buildBotsListItems(directory, new Set(), section(collapsed), query).map((item) =>
      item.type === "bot" || item.type === "featured"
        ? `${item.type}:${item.bot.bot.name}`
        : item.type === "thread"
          ? `thread:${item.thread.title}`
          : item.type === "threads-header"
            ? `header:${item.count}${item.collapsed ? ":collapsed" : ""}${item.searching ? ":searching" : ""}`
            : item.type,
    );

  it("ends the list with a heading and one row per thread, in the order given", () => {
    expect(labels()).toEqual([
      "featured:hugo",
      "bot:lea",
      "header:2",
      "thread:Corriger le build Android",
      "thread:Pourquoi la CI est lente",
    ]);
  });

  it("keeps the heading of a folded section and drops its rows", () => {
    expect(labels("", true)).toEqual(["featured:hugo", "bot:lea", "header:2:collapsed"]);
  });

  it("has no heading when no thread is left without a bot", () => {
    expect(
      buildBotsListItems(directory, new Set(), { ...section(), threads: [] }).map(
        (item) => item.type,
      ),
    ).toEqual(["featured", "bot"]);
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

  it("finds a bot by its role and a thread by its project, bots first", () => {
    expect(labels("relit")).toEqual(["bot:lea"]);
    expect(labels("boutique")).toEqual(["header:1:searching", "thread:Corriger le build Android"]);
    expect(labels("a")).toEqual([
      "bot:lea",
      "header:2:searching",
      "thread:Corriger le build Android",
      "thread:Pourquoi la CI est lente",
    ]);
  });

  it("matches without caring for case or accents and needs every word", () => {
    expect(labels("CORRIGER build")).toEqual([
      "header:1:searching",
      "thread:Corriger le build Android",
    ]);
    expect(labels("Pourquoi la CI est lente boutique")).toEqual(["no-results"]);
    expect(labels("córrigér")).toEqual(["header:1:searching", "thread:Corriger le build Android"]);
  });

  it("lists the matches of a search whatever the folded state", () => {
    expect(labels("ci", true)).toEqual(["header:1:searching", "thread:Pourquoi la CI est lente"]);
  });

  it("says nothing matches, with the query as typed", () => {
    expect(
      buildBotsListItems(directory, new Set(), section(), "  zzz ").map((item) =>
        item.type === "no-results" ? item.query : item.type,
      ),
    ).toEqual(["zzz"]);
  });

  it("goes back to the whole list when the query is blank", () => {
    expect(labels("   ")).toEqual(labels(""));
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

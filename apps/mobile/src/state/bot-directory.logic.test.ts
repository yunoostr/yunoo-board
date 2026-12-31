import { presentThreadShell, type EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  type Bot,
  BotGroupId,
  BotId,
  type BotLayout,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell } from "../test-fixtures";
import {
  buildBotDirectory,
  directoryBots,
  knownBots,
  nextMoodExpiry,
  resolveBotLookup,
  threadsWithoutBot,
  type DirectoryEnvironment,
  type EnvironmentSelection,
} from "./bot-directory.logic";

const NOW = Date.parse("2026-12-19T10:00:00.000Z");
const atelier = EnvironmentId.make("atelier");
const portable = EnvironmentId.make("portable");

const decodeIso = Schema.decodeSync(IsoDateTime);
const decodeBotId = Schema.decodeSync(BotId);
const bot = (id: string, createdAt: string): Bot => ({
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
  createdAt: decodeIso(createdAt),
  updatedAt: decodeIso(createdAt),
});
const arthur = bot("arthur", "2026-12-01T09:00:00.000Z");
const romane = bot("romane", "2026-12-01T10:00:00.000Z");
const camille = bot("camille", "2026-12-01T11:00:00.000Z");
const hugo = bot("hugo", "2026-12-01T12:00:00.000Z");

const layout = (
  ungrouped: ReadonlyArray<Bot>,
  groups: ReadonlyArray<{ name: string; bots: ReadonlyArray<Bot> }> = [],
): BotLayout => ({
  ungrouped: ungrouped.map((entry) => entry.id),
  groups: groups.map((group) => ({
    id: BotGroupId.make(group.name),
    name: group.name,
    botIds: group.bots.map((entry) => entry.id),
  })),
});

const environment = (
  environmentId: EnvironmentId,
  bots: ReadonlyArray<Bot> | null,
  saved: BotLayout | null,
  offline = false,
  fromCache = false,
  away = offline,
): DirectoryEnvironment => ({
  environmentId,
  label: environmentId,
  bots,
  layout: saved,
  offline,
  away,
  fromCache,
});

const runtime = (status: "running" | "idle") => ({
  status,
  providerName: "Codex",
  providerInstanceId: ProviderInstanceId.make("codex"),
  activeRunId: null,
  lastError: null,
  updatedAt: "2026-12-19T09:00:00.000Z",
});

function thread(
  input: {
    readonly id: string;
    readonly environmentId?: EnvironmentId;
    readonly bot?: Bot;
    readonly message?: { readonly text: string; readonly at: string };
    readonly updatedAt?: string;
  } & Partial<Omit<EnvironmentThreadShell, "id" | "environmentId" | "updatedAt">>,
): EnvironmentThreadShell {
  const { id, environmentId = atelier, bot: owner, message, updatedAt, ...overrides } = input;
  const raw = makeRawThreadShell({
    id: ThreadId.make(id),
    ...(owner === undefined ? {} : { botId: owner.id }),
    ...(updatedAt === undefined ? {} : { updatedAt: DateTime.makeUnsafe(updatedAt) }),
    latestVisibleMessage:
      message === undefined
        ? null
        : {
            id: MessageId.make(`${id}-message`),
            role: "assistant",
            text: message.text,
            updatedAt: DateTime.makeUnsafe(message.at),
          },
  });
  return { ...presentThreadShell(environmentId, raw), ...overrides };
}

const directory = (
  environments: ReadonlyArray<DirectoryEnvironment>,
  shells: ReadonlyArray<EnvironmentThreadShell> = [],
  selection: EnvironmentSelection = null,
) => buildBotDirectory({ environments, shells, selection, now: NOW });

const names = (bots: ReadonlyArray<{ readonly bot: Pick<Bot, "name"> }>) =>
  bots.map((entry) => entry.bot.name);

describe("buildBotDirectory", () => {
  it("keeps the first bot in its own section, the ungrouped bots first", () => {
    const result = directory([
      environment(
        atelier,
        [arthur, romane, camille],
        layout([arthur, romane], [{ name: "Dev", bots: [camille] }]),
      ),
    ]);
    expect(names(result.blocks[0]?.ungrouped ?? [])).toEqual(["arthur", "romane"]);
    expect(names(result.blocks[0]?.groups[0]?.bots ?? [])).toEqual(["camille"]);
  });

  it("follows the first bot of the desktop order, whichever bot was made first", () => {
    const first = directory([environment(atelier, [arthur, romane], layout([arthur, romane]))]);
    const moved = directory([environment(atelier, [arthur, romane], layout([romane, arthur]))]);
    expect(names(directoryBots(first))).toEqual(["arthur", "romane"]);
    expect(names(directoryBots(moved))).toEqual(["romane", "arthur"]);
  });

  it("keeps every bot of a group when nothing is ungrouped", () => {
    const result = directory([
      environment(atelier, [arthur, romane], layout([], [{ name: "Dev", bots: [romane, arthur] }])),
    ]);
    expect(names(result.blocks[0]?.groups[0]?.bots ?? [])).toEqual(["romane", "arthur"]);
  });

  it("orders the blocks as the environments are given and each block as its own layout", () => {
    const result = directory([
      environment(portable, [camille, hugo], layout([hugo, camille])),
      environment(atelier, [arthur, romane], layout([arthur], [{ name: "Dev", bots: [romane] }])),
    ]);
    expect(result.blocks.map((block) => block.environmentId)).toEqual([portable, atelier]);
    expect(names(result.blocks[0]?.ungrouped ?? [])).toEqual(["hugo", "camille"]);
    expect(names(result.blocks[1]?.ungrouped ?? [])).toEqual(["arthur"]);
    expect(names(result.blocks[1]?.groups[0]?.bots ?? [])).toEqual(["romane"]);
  });

  it("does not merge the groups of two environments", () => {
    const result = directory([
      environment(atelier, [arthur], layout([], [{ name: "Dev", bots: [arthur] }])),
      environment(portable, [camille], layout([], [{ name: "Dev", bots: [camille] }])),
    ]);
    expect(result.blocks.map((block) => block.groups.length)).toEqual([1, 1]);
  });

  it("puts a bot the layout does not name last among the ungrouped", () => {
    const result = directory([
      environment(
        atelier,
        [arthur, romane, camille],
        layout([camille], [{ name: "Dev", bots: [arthur] }]),
      ),
    ]);
    expect(names(result.blocks[0]?.ungrouped ?? [])).toEqual(["camille", "romane"]);
  });

  it("keeps the order the bots were made in until a layout arrives", () => {
    const result = directory([environment(atelier, [arthur, romane], null)]);
    expect(names(directoryBots(result))).toEqual(["arthur", "romane"]);
  });

  it("lists only the chosen environment but still shows environments when several are connected", () => {
    const result = directory(
      [
        environment(atelier, [arthur], layout([arthur])),
        environment(portable, [camille], layout([camille])),
      ],
      [],
      portable,
    );
    expect(result.blocks.map((block) => block.environmentId)).toEqual([portable]);
    expect(names(directoryBots(result))).toEqual(["camille"]);
    expect(result.showEnvironment).toBe(true);
  });

  it("shows the bots of several chosen environments, and of no other", () => {
    const environments = [
      environment(atelier, [arthur], null),
      environment(portable, [camille], null),
    ];
    expect(names(directoryBots(directory(environments, [], [atelier, portable])))).toEqual([
      "arthur",
      "camille",
    ]);
    expect(names(directoryBots(directory(environments, [], [portable])))).toEqual(["camille"]);
  });

  it("hides the environment with a single one", () => {
    expect(directory([environment(atelier, [arthur], null)]).showEnvironment).toBe(false);
  });

  it("is loading while a connected environment has no list yet", () => {
    expect(directory([environment(atelier, null, null)]).loading).toBe(true);
    expect(directory([environment(atelier, [], null)]).loading).toBe(false);
    expect(directory([environment(atelier, null, null, true)]).loading).toBe(false);
    expect(
      directory(
        [environment(atelier, [arthur], null), environment(portable, null, null)],
        [],
        atelier,
      ).loading,
    ).toBe(false);
  });

  it("loads while a machine is still being reached, and goes silent only once it is away", () => {
    const reached = directory([environment(atelier, null, null, true, false, false)]);
    expect(reached.silent).toEqual([]);
    expect(reached.loading).toBe(true);
    const away = directory([environment(atelier, null, null, true)]);
    expect(away.silent).toEqual([atelier]);
    expect(away.loading).toBe(false);
  });

  it("names the machines that stay silent when none has a bot to show", () => {
    const silent = (environments: ReadonlyArray<DirectoryEnvironment>) =>
      directory(environments).silent;
    expect(silent([environment(atelier, null, null, true)])).toEqual([atelier]);
    expect(
      silent([environment(atelier, null, null, true), environment(portable, [], null, true)]),
    ).toEqual([atelier, portable]);
    expect(silent([environment(atelier, [arthur], null, true)])).toEqual([]);
    expect(
      silent([environment(atelier, null, null, true), environment(portable, [], null)]),
    ).toEqual([]);
    expect(silent([])).toEqual([]);
  });

  it("lists the bots of a later block when the first one is empty", () => {
    const result = directory([
      environment(atelier, [], null),
      environment(portable, [camille], layout([camille])),
    ]);
    expect(names(directoryBots(result))).toEqual(["camille"]);
    expect(result.blocks).toHaveLength(2);
  });

  it("lists no bot when there is none", () => {
    expect(directoryBots(directory([environment(atelier, null, null)]))).toEqual([]);
  });
});

it("knows the bots in the owner's order, and which machines say that a bot is gone", () => {
  const known = knownBots([
    environment(
      atelier,
      [arthur, romane, camille],
      layout([camille], [{ name: "Shop", bots: [romane] }]),
    ),
    environment(portable, [hugo], null, true, true),
    environment(EnvironmentId.make("silent"), null, null),
  ]);
  expect(known.entries.map((each) => `${each.environmentId} ${each.bot.name}`)).toEqual([
    "atelier camille",
    "atelier arthur",
    "atelier romane",
    "portable hugo",
  ]);
  // A list kept from another day does not say who was deleted since.
  expect(known.read).toEqual([atelier]);
});

describe("a bot of the directory", () => {
  const only = (
    shells: ReadonlyArray<EnvironmentThreadShell>,
    offline = false,
    fromCache = false,
  ) => {
    const result = directory([environment(atelier, [arthur], null, offline, fromCache)], shells);
    const [bot] = directoryBots(result);
    if (bot === undefined) throw new Error("no bot");
    return bot;
  };

  it("starts working when one of its threads runs", () => {
    expect(only([thread({ id: "t1", bot: arthur })]).mood).toBe("idle");
    expect(only([thread({ id: "t1", bot: arthur, runtime: runtime("running") })]).mood).toBe(
      "working",
    );
  });

  it("counts the threads that wait for a decision", () => {
    const result = only([
      thread({ id: "t1", bot: arthur, hasPendingApprovals: true }),
      thread({ id: "t2", bot: arthur, hasPendingUserInput: true }),
      thread({ id: "t3", bot: arthur }),
    ]);
    expect(result.mood).toBe("waiting");
    expect(result.waiting).toEqual({ count: 2 });
    expect(only([thread({ id: "t3", bot: arthur })]).waiting).toBeNull();
  });

  it("carries the latest message of its most recent thread", () => {
    const result = only([
      thread({ id: "t1", bot: arthur, message: { text: "old", at: "2026-12-19T08:00:00.000Z" } }),
      thread({ id: "t2", bot: arthur, message: { text: "new", at: "2026-12-19T09:30:00.000Z" } }),
      thread({ id: "t3", bot: arthur }),
      thread({
        id: "other",
        bot: romane,
        message: { text: "not mine", at: "2026-12-19T09:45:00.000Z" },
      }),
    ]);
    expect(result.latestMessage).toMatchObject({
      text: "new",
      role: "assistant",
      at: "2026-12-19T09:30:00.000Z",
    });
    expect(only([thread({ id: "t3", bot: arthur })]).latestMessage).toBeNull();
  });

  it("dates its activity by the thread that moved last, message or not", () => {
    const result = only([
      thread({ id: "t1", bot: arthur, updatedAt: "2026-12-19T08:00:00.000Z" }),
      thread({ id: "t2", bot: arthur, updatedAt: "2026-12-19T09:10:00.000Z" }),
      thread({ id: "other", bot: romane, updatedAt: "2026-12-19T09:45:00.000Z" }),
    ]);
    expect(result.activityAt).toBe("2026-12-19T09:10:00.000Z");
    expect(only([]).activityAt).toBeNull();
  });

  it("is unread when a run ended after the last visit", () => {
    const run = {
      runId: RunId.make("run-1"),
      status: "completed" as const,
      requestedAt: null,
      startedAt: "2026-12-19T08:00:00.000Z",
      completedAt: "2026-12-19T08:30:00.000Z",
      assistantMessageId: null,
    };
    expect(
      only([
        thread({
          id: "t1",
          bot: arthur,
          latestRun: run,
          lastVisitedAt: "2026-12-19T08:00:00.000Z",
        }),
      ]).unread,
    ).toBe(true);
    expect(
      only([
        thread({
          id: "t1",
          bot: arthur,
          latestRun: run,
          lastVisitedAt: "2026-12-19T09:00:00.000Z",
        }),
      ]).unread,
    ).toBe(false);
  });

  it("shows done until two minutes after its run ended, and says when it lapses", () => {
    const completedAt = "2026-12-19T09:59:00.000Z";
    const result = only([
      thread({
        id: "t1",
        bot: arthur,
        latestRun: {
          runId: RunId.make("run-1"),
          status: "completed",
          requestedAt: null,
          startedAt: "2026-12-19T09:50:00.000Z",
          completedAt,
          assistantMessageId: null,
        },
      }),
    ]);
    expect(result.mood).toBe("done");
    expect(result.moodExpiresAt).toBe(Date.parse(completedAt) + 2 * 60 * 1000);
    expect(nextMoodExpiry([result, { moodExpiresAt: null }])).toBe(result.moodExpiresAt);
    expect(nextMoodExpiry([{ moodExpiresAt: null }])).toBeNull();
  });

  it("is online with an environment that answers", () => {
    expect(only([]).offline).toBe(false);
  });

  it("is offline and keeps its last state when its environment does not answer", () => {
    const working = thread({
      id: "t1",
      bot: arthur,
      runtime: runtime("running"),
      connectionPhase: "offline",
    });
    const result = only([working], true);
    expect(result.offline).toBe(true);
    expect(result.mood).toBe("working");
    expect(result.bot).toBe(arthur);
  });

  it("says when it is shown from the cache, even with a connected environment", () => {
    expect(only([]).fromCache).toBe(false);
    const cached = only([], false, true);
    expect(cached.fromCache).toBe(true);
    expect(cached.offline).toBe(false);
  });

  it("names its environment", () => {
    expect(only([]).environmentLabel).toBe(atelier);
  });
});

describe("threadsWithoutBot", () => {
  const environments = [
    environment(atelier, [arthur], null),
    environment(portable, [camille], null),
  ];

  it("leaves the threads a bot owns and lists the others newest first", () => {
    const shells = [
      thread({ id: "old", updatedAt: "2026-12-19T08:00:00.000Z" }),
      thread({ id: "mine", bot: arthur, updatedAt: "2026-12-19T09:00:00.000Z" }),
      thread({ id: "new", environmentId: portable, updatedAt: "2026-12-19T09:30:00.000Z" }),
    ];
    expect(threadsWithoutBot(shells, environments, null).map((entry) => entry.id)).toEqual([
      ThreadId.make("new"),
      ThreadId.make("old"),
    ]);
  });

  it("keeps the chosen environment", () => {
    const shells = [thread({ id: "a" }), thread({ id: "b", environmentId: portable })];
    expect(threadsWithoutBot(shells, environments, portable).map((entry) => entry.id)).toEqual([
      ThreadId.make("b"),
    ]);
  });

  it("drops archived threads", () => {
    const shells = [
      thread({ id: "a", archivedAt: "2026-12-19T09:00:00.000Z" }),
      thread({ id: "b" }),
    ];
    expect(threadsWithoutBot(shells, environments, null).map((entry) => entry.id)).toEqual([
      ThreadId.make("b"),
    ]);
  });

  it("keeps a bot's threads out while its list has not arrived", () => {
    const shells = [thread({ id: "mine", bot: arthur }), thread({ id: "free" })];
    const waiting = [environment(atelier, null, null)];
    expect(threadsWithoutBot(shells, waiting, null).map((entry) => entry.id)).toEqual([
      ThreadId.make("free"),
    ]);
  });

  it("does not count an offline environment that never sent its bots as loaded", () => {
    const shells = [
      thread({ id: "mine", bot: arthur }),
      thread({ id: "theirs", environmentId: portable, bot: camille }),
      thread({ id: "free" }),
    ];
    const silent = [environment(atelier, [arthur], null), environment(portable, null, null, true)];
    expect(threadsWithoutBot(shells, silent, null).map((entry) => entry.id)).toEqual([
      ThreadId.make("free"),
    ]);
  });
});

describe("resolveBotLookup", () => {
  const lookup = (
    overrides: Partial<Parameters<typeof resolveBotLookup>[0]> & {
      readonly bots?: ReadonlyArray<Bot> | null;
      readonly away?: boolean;
    },
  ) =>
    resolveBotLookup({
      environment:
        "environment" in overrides
          ? overrides.environment
          : {
              ...environment(
                atelier,
                overrides.bots === undefined ? [arthur] : overrides.bots,
                null,
              ),
              away: overrides.away ?? false,
            },
      disabled: false,
      ready: true,
      botId: arthur.id,
      shells: [],
      now: NOW,
      ...overrides,
    });

  it("finds the bot", () => {
    expect(lookup({}).status).toBe("found");
  });

  it("says the machine does not answer when it is away and has no saved list", () => {
    expect(lookup({ bots: null, away: true })).toEqual({ status: "unreachable", label: "atelier" });
  });

  it("keeps loading while a reachable machine has not sent its list", () => {
    expect(lookup({ bots: null }).status).toBe("loading");
  });

  it("keeps loading while the catalog has not loaded, even for an unknown bot or machine", () => {
    expect(lookup({ ready: false, bots: [romane] }).status).toBe("loading");
    expect(lookup({ ready: false, environment: undefined }).status).toBe("loading");
  });

  it("says the bot is gone once everything has loaded", () => {
    expect(lookup({ bots: [romane] }).status).toBe("missing");
    expect(lookup({ environment: undefined }).status).toBe("missing");
  });

  it("says the environment is disabled", () => {
    expect(lookup({ environment: undefined, disabled: true }).status).toBe("disabled");
  });
});

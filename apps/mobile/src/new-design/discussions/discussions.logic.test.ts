import type { ListedSpace } from "@yunoo/client-runtime/state/open-space";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import {
  BotGroupId,
  BotId,
  type BotLayout,
  EnvironmentId,
  IsoDateTime,
  SpaceId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import type { BotsListItem } from "../../features/bots/bots-list.logic";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import {
  discussionItems,
  discussionLine,
  groupOf,
  itemsBySpace,
  putInGroup,
  sameDiscussion,
} from "./discussions.logic";

const decodeIso = Schema.decodeSync(IsoDateTime);
const at = decodeIso("2026-12-01T09:00:00.000Z");
const bot = (id: string, role = ""): ShownBot => ({
  id: BotId.make(id),
  name: id,
  role,
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  updatedAt: at,
});
const [colette, felix, nour] = [bot("colette", "Newsletter"), bot("felix"), bot("nour")];
const entry = (changes: Partial<DirectoryBot> = {}): DirectoryBot => ({
  environmentId: EnvironmentId.make("atelier"),
  environmentLabel: "Atelier",
  bot: colette,
  mood: "idle",
  moodExpiresAt: null,
  latestMessage: { text: "The photos are ready.", role: "assistant", at },
  activityAt: at,
  unread: false,
  waiting: null,
  offline: false,
  away: false,
  fromCache: false,
  ...changes,
});
const machine = (id: string) => ({ environmentId: EnvironmentId.make(id), label: id });

describe("discussionItems", () => {
  const items: ReadonlyArray<BotsListItem> = [
    { type: "bot", key: "bot:colette", bot: entry() } as BotsListItem,
  ];
  const keys = (changes: Partial<Parameters<typeof discussionItems>[0]>) =>
    discussionItems({
      items,
      newDesignNote: false,
      pressure: false,
      away: [],
      searching: false,
      ...changes,
    }).map((item) => item.key);

  it("puts what is wrong with the machines above the bots", () => {
    expect(keys({ pressure: true, away: [machine("a"), machine("b")] })).toEqual([
      "pressure",
      "away:a",
      "away:b",
      "bot:colette",
    ]);
  });
  it("puts the note on the new design first", () => {
    expect(keys({ newDesignNote: true, pressure: true })).toEqual([
      "new-design",
      "pressure",
      "bot:colette",
    ]);
  });
  it("gathers many silent machines in one row", () => {
    expect(keys({ away: [machine("a"), machine("b"), machine("c")] })).toEqual([
      "away",
      "bot:colette",
    ]);
  });
  it("shows only the results of a search", () => {
    expect(
      keys({ newDesignNote: true, pressure: true, away: [machine("a")], searching: true }),
    ).toEqual(["bot:colette"]);
  });
});

describe("itemsBySpace", () => {
  const space = (id: string): ListedSpace => ({
    environmentId: EnvironmentId.make("atelier"),
    parts: [EnvironmentId.make("atelier")],
    id: SpaceId.make(id),
    name: id,
    color: "#c8643c",
    icon: null,
    isDefault: id === "pottery",
    createdAt: at,
    updatedAt: at,
  });
  const block = (id: string, ungrouped: ReadonlyArray<ShownBot>, grouped: ShownBot[]) => ({
    environmentId: EnvironmentId.make("atelier"),
    label: "Atelier",
    offline: false,
    space: space(id),
    ungrouped: ungrouped.map((each) => entry({ bot: each })),
    groups:
      grouped.length === 0
        ? []
        : [
            {
              id: BotGroupId.make("site"),
              name: "Site",
              bots: grouped.map((each) => entry({ bot: each })),
            },
          ],
  });

  const noThreads: Parameters<typeof itemsBySpace>[2] = {
    threads: [],
    pending: [],
    collapsed: false,
    projectTitle: () => null,
    hiddenSettledCount: 0,
    olderState: null,
    filteredProject: null,
  };

  it("never lets the bots of a space follow the last group of another", () => {
    const items = itemsBySpace(
      {
        blocks: [block("pottery", [], [felix]), block("books", [nour], []), block("empty", [], [])],
        showEnvironment: false,
        loading: false,
        silent: [],
      },
      new Set(),
      noThreads,
    );
    const drawn = items.map((item) =>
      item.type === "space" ? item.space.name : item.type === "bot" ? item.bot.bot.name : item.type,
    );
    expect(drawn).toEqual(["pottery", "group", "felix", "books", "nour"]);
  });

  it("gives a space that two machines hold one title, over the bots of both", () => {
    const drawn = itemsBySpace(
      {
        blocks: [
          block("pottery", [felix], []),
          { ...block("pottery", [nour], []), environmentId: EnvironmentId.make("studio") },
        ],
        showEnvironment: true,
        loading: false,
        silent: [],
      },
      new Set(),
      noThreads,
    ).map((item) => (item.type === "bot" ? item.bot.bot.name : item.type));
    expect(drawn).toEqual(["space", "felix", "nour"]);
  });
});

describe("itemsBySpace", () => {
  const space = (id: string): ListedSpace => ({
    environmentId: EnvironmentId.make("atelier"),
    parts: [EnvironmentId.make("atelier")],
    id: SpaceId.make(id),
    name: id,
    color: "#c8643c",
    icon: null,
    isDefault: id === "pottery",
    createdAt: at,
    updatedAt: at,
  });
  const block = (id: string, ungrouped: ReadonlyArray<ShownBot>, grouped: ShownBot[]) => ({
    environmentId: EnvironmentId.make("atelier"),
    label: "Atelier",
    offline: false,
    space: space(id),
    ungrouped: ungrouped.map((each) => entry({ bot: each })),
    groups:
      grouped.length === 0
        ? []
        : [
            {
              id: BotGroupId.make("site"),
              name: "Site",
              bots: grouped.map((each) => entry({ bot: each })),
            },
          ],
  });

  const noThreads: Parameters<typeof itemsBySpace>[2] = {
    threads: [],
    pending: [],
    collapsed: false,
    projectTitle: () => null,
    hiddenSettledCount: 0,
    olderState: null,
    filteredProject: null,
  };

  it("never lets the bots of a space follow the last group of another", () => {
    const items = itemsBySpace(
      {
        blocks: [block("pottery", [], [felix]), block("books", [nour], []), block("empty", [], [])],
        showEnvironment: false,
        loading: false,
        silent: [],
      },
      new Set(),
      noThreads,
    );
    const drawn = items.map((item) =>
      item.type === "space" ? item.space.name : item.type === "bot" ? item.bot.bot.name : item.type,
    );
    expect(drawn).toEqual(["pottery", "group", "felix", "books", "nour"]);
  });

  it("gives a space that two machines hold one title, over the bots of both", () => {
    const drawn = itemsBySpace(
      {
        blocks: [
          block("pottery", [felix], []),
          { ...block("pottery", [nour], []), environmentId: EnvironmentId.make("studio") },
        ],
        showEnvironment: true,
        loading: false,
        silent: [],
      },
      new Set(),
      noThreads,
    ).map((item) => (item.type === "bot" ? item.bot.bot.name : item.type));
    expect(drawn).toEqual(["space", "felix", "nour"]);
  });
});

describe("discussionLine", () => {
  it("says the last words of the bot, and its role before it spoke", () => {
    expect(discussionLine(entry(), null)).toBe("The photos are ready.");
    expect(discussionLine(entry({ latestMessage: null }), null)).toBe("Newsletter");
  });
  it("names where the bot is first when nothing else says it", () => {
    expect(discussionLine(entry(), "Atelier")).toBe("Atelier · The photos are ready.");
    expect(discussionLine(entry({ bot: felix, latestMessage: null }), "Atelier")).toBe("Atelier");
  });
});

describe("sameDiscussion", () => {
  it("skips a copy that draws the same row", () => {
    expect(sameDiscussion(entry(), entry({ moodExpiresAt: 12 }))).toBe(true);
  });
  it.each<[string, Partial<DirectoryBot>]>([
    ["words", { latestMessage: { text: "Done.", role: "assistant", at } }],
    ["mood", { mood: "working" }],
    ["unread mark", { unread: true }],
    ["decisions", { waiting: { count: 2 } }],
    ["connection", { offline: true }],
    ["bot", { bot: { ...colette, name: "Nina" } }],
  ])("draws again for other %s", (_, changes) => {
    expect(sameDiscussion(entry(), entry(changes))).toBe(false);
  });
});

describe("putInGroup", () => {
  const [site, shop] = [BotGroupId.make("site"), BotGroupId.make("shop")];
  const layout: BotLayout = {
    ungrouped: [colette.id],
    groups: [
      { id: site, name: "Site", botIds: [felix.id] },
      { id: shop, name: "Shop", botIds: [] },
    ],
  };
  const bots = [colette, felix, nour];

  it("puts a bot last in a group and keeps the rest in place", () => {
    const next = putInGroup(bots, layout, colette.id, site);
    expect(next?.groups[0]?.botIds).toEqual([felix.id, colette.id]);
    expect(next?.ungrouped).toEqual([nour.id]);
    expect(next?.groups[1]).toEqual(layout.groups[1]);
  });
  it("takes a bot out of its group", () => {
    const next = putInGroup(bots, layout, felix.id, null);
    expect(next?.groups[0]?.botIds).toEqual([]);
    expect(next?.ungrouped).toEqual([colette.id, nour.id, felix.id]);
  });
  it("writes nothing when the bot is there already, or the group is gone", () => {
    expect(putInGroup(bots, layout, felix.id, site)).toBeNull();
    expect(putInGroup(bots, layout, nour.id, null)).toBeNull();
    expect(putInGroup(bots, layout, colette.id, BotGroupId.make("gone"))).toBeNull();
  });
  it("tells the group of a bot, none for one the layout does not know", () => {
    expect(groupOf(layout, felix.id)).toBe(site);
    expect(groupOf(layout, nour.id)).toBeNull();
  });
});

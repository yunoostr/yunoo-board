import type { Bot, BotGroupId, BotId, BotLayout, EnvironmentId, ProjectId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  isBotInScope,
  scopeProjectIds,
  shownSidebarBots,
  threadsInScope,
  visibleBotIds,
  visibleGroups,
  type BotProjectScope,
} from "./botProjectScope.logic";

const mac = "mac" as EnvironmentId;
const vps = "vps" as EnvironmentId;
const lab = "lab" as EnvironmentId;
const entry = (environmentId: EnvironmentId, id: string, projects: string[]) => ({
  environmentId,
  bot: {
    id: id as BotId,
    name: id,
    role: "",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: projects as ProjectId[],
    model: null,
    effort: null,
    permissions: "full-access",
    skills: [],
    mergesAlone: false,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  } satisfies Bot,
});
const scope: BotProjectScope = {
  name: "yunoo",
  refs: [{ environmentId: mac, projectId: "p1" as ProjectId }],
};
const entries = [
  entry(mac, "linked", ["p1", "p2"]),
  entry(mac, "other", ["p2"]),
  entry(mac, "none", []),
  // The same project id in another environment is another project.
  entry(vps, "elsewhere", ["p1"]),
];

describe("visibleBotIds", () => {
  it("shows every bot when no project is chosen", () => {
    expect(visibleBotIds(entries, null)).toBeNull();
  });
  it("keeps the bots linked to the project of their own environment", () => {
    expect([...(visibleBotIds(entries, scope) ?? [])]).toEqual(["linked"]);
  });
  it("is empty when no bot is linked", () => {
    expect(visibleBotIds([entries[1]!, entries[2]!], scope)?.size).toBe(0);
  });
  it("reads a bot without project as out", () => {
    expect(isBotInScope(scope, mac, entries[2]!.bot)).toBe(false);
  });
});

describe("scopeProjectIds", () => {
  const grouped: BotProjectScope = {
    name: "yunoo",
    refs: [
      { environmentId: mac, projectId: "p1" as ProjectId },
      { environmentId: mac, projectId: "p3" as ProjectId },
      { environmentId: vps, projectId: "p1" as ProjectId },
    ],
  };
  it("lists the projects of the environment only, and any of them links a bot", () => {
    expect(scopeProjectIds(grouped, mac)).toEqual(["p1", "p3"]);
    expect(isBotInScope(grouped, mac, entry(mac, "x", ["p3"]).bot)).toBe(true);
    expect(scopeProjectIds(scope, lab)).toEqual([]);
  });
});

describe("visibleGroups", () => {
  const layout: BotLayout = {
    ungrouped: [],
    groups: [
      { id: "a" as BotGroupId, name: "A", botIds: ["linked" as BotId, "other" as BotId] },
      { id: "b" as BotGroupId, name: "B", botIds: ["other" as BotId] },
    ],
  };
  it("hides the group that lost all its bots", () => {
    const groups = visibleGroups(layout, visibleBotIds(entries, scope));
    expect(groups.map((group) => group.id)).toEqual(["a"]);
  });
  it("keeps every group without a scope", () => {
    expect(visibleGroups(layout, null)).toHaveLength(2);
  });
});

describe("a scope of two projects", () => {
  const two: BotProjectScope = {
    name: "a, b",
    refs: [
      { environmentId: mac, projectId: "p1" as ProjectId },
      { environmentId: mac, projectId: "p2" as ProjectId },
    ],
  };
  it("adds a bot to the first project and removes it from all of them", () => {
    const [first] = scopeProjectIds(two, mac);
    expect(first).toBe("p1");
    expect(scopeProjectIds(two, mac)).toEqual(["p1", "p2"]);
  });
  it("shows a bot linked to either", () => {
    expect([...(visibleBotIds(entries, two) ?? [])]).toEqual(["linked", "other"]);
  });
});

describe("threadsInScope", () => {
  const thread = (environmentId: EnvironmentId, projectId: string) => ({
    environmentId,
    projectId: projectId as ProjectId,
  });
  it("keeps the threads of the scope's projects, in their own environment", () => {
    const threads = [thread(mac, "p1"), thread(mac, "p2"), thread(vps, "p1")];
    expect(threadsInScope(threads, scope)).toEqual([thread(mac, "p1")]);
    expect(threadsInScope(threads, null)).toBe(threads);
  });
});

describe("shownSidebarBots", () => {
  const layout = (ungrouped: string[], groups: Array<[string, string[]]>): BotLayout => ({
    ungrouped: ungrouped as BotId[],
    groups: groups.map(([id, botIds]) => ({
      id: id as BotGroupId,
      name: id,
      botIds: botIds as BotId[],
    })),
  });
  const layouts = [
    { environmentId: mac, layout: layout(["none"], [["dev", ["linked", "other"]]]) },
    { environmentId: vps, layout: layout(["elsewhere"], []) },
  ];
  const names = (list: ReadonlyArray<{ bot: { id: string } }>) => list.map((item) => item.bot.id);

  it("lists each environment's ungrouped bots, then each group, in the sidebar's order", () => {
    const shown = shownSidebarBots({
      layouts,
      bots: entries,
      scope: null,
      isGroupCollapsed: () => false,
    });
    expect(names(shown)).toEqual(["none", "linked", "other", "elsewhere"]);
  });

  it("leaves out a folded group's bots and the bots out of the project scope", () => {
    const folded = shownSidebarBots({
      layouts,
      bots: entries,
      scope: null,
      isGroupCollapsed: (environmentId, groupId) => environmentId === mac && groupId === "dev",
    });
    expect(names(folded)).toEqual(["none", "elsewhere"]);
    expect(
      names(shownSidebarBots({ layouts, bots: entries, scope, isGroupCollapsed: () => false })),
    ).toEqual(["linked"]);
  });
});

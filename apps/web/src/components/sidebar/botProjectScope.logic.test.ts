import type { Bot, BotGroupId, BotId, BotLayout, EnvironmentId, ProjectId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  isBotInScope,
  scopeProjectIds,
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

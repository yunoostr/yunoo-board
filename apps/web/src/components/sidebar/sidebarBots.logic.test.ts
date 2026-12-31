import type { Bot, BotGroupId, BotId, BotLayout, EnvironmentId, ProjectId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { shownSidebarBots } from "./sidebarBots.logic";

const mac = "mac" as EnvironmentId;
const vps = "vps" as EnvironmentId;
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
const entries = [
  entry(mac, "linked", ["p1", "p2"]),
  entry(mac, "other", ["p2"]),
  entry(mac, "none", []),
  // The same project id in another environment is another project.
  entry(vps, "elsewhere", ["p1"]),
];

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
      isGroupCollapsed: () => false,
    });
    expect(names(shown)).toEqual(["none", "linked", "other", "elsewhere"]);
  });

  it("leaves out a folded group's bots", () => {
    const folded = shownSidebarBots({
      layouts,
      bots: entries,
      isGroupCollapsed: (environmentId, groupId) => environmentId === mac && groupId === "dev",
    });
    expect(names(folded)).toEqual(["none", "elsewhere"]);
  });
});

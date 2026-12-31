import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { BotId, EnvironmentId, ProjectId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { messageBotProject, messageBots } from "./new-message.logic";

const workshop = EnvironmentId.make("workshop");
const bakery = EnvironmentId.make("bakery");

const bot = (projects: ReadonlyArray<string>): ShownBot => ({
  id: BotId.make("ines"),
  name: "Inès",
  role: "",
  picture: { kind: "yunoo", color: "#8b5cf6", accessory: "magnifier" },
  projects: projects.map((id) => ProjectId.make(id)),
  updatedAt: "2026-12-29T10:00:00.000Z",
});

const project = (environmentId: EnvironmentId, id: string): EnvironmentProject => ({
  environmentId,
  id: ProjectId.make(id),
  title: id,
  workspaceRoot: `/${environmentId}/${id}`,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
});

describe("messageBotProject", () => {
  const site = project(workshop, "site");
  const shop = project(workshop, "shop");
  const elsewhere = project(bakery, "shop");
  const projects = [site, shop, elsewhere];
  const start = (own: ReadonlyArray<string>, current: EnvironmentProject | null) =>
    messageBotProject({ environmentId: workshop, bot: bot(own) }, projects, current);

  it("keeps the draft's project only when the bot works in it", () => {
    expect(start([], shop)).toBe(shop);
    expect(start(["site"], shop)).toBe(site);
  });

  it("finds the same project on the bot's machine", () => {
    expect(start([], elsewhere)).toBe(shop);
  });

  it("has none on a machine without projects", () => {
    expect(messageBotProject({ environmentId: bakery, bot: bot([]) }, [site], site)).toBeNull();
  });
});

describe("messageBots", () => {
  it("shows the bot of a kept draft even when the space shown does not have it", () => {
    const chosen = { environmentId: bakery, bot: bot([]), machine: "Bakery" };
    expect(messageBots([], false, chosen)).toMatchObject([{ ...chosen, state: "ready" }]);
  });
});

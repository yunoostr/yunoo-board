import type { Bot, BotSkill, EnvironmentId, ProjectId } from "@yunoo/contracts";
import type { ComposerProjectCandidate } from "@yunoo/client-runtime/composerThreadItems";
import { describe, expect, it } from "vite-plus/test";

import {
  botComposerSkills,
  matchComposerBotThreadItems,
  splitBotSlashItems,
} from "./composerBotItems";

const skill = (name: string, source: BotSkill["source"]) =>
  ({ name, description: "", path: `/${name}/SKILL.md`, source }) as BotSkill;

describe("botComposerSkills", () => {
  it("keeps the bot's folder skills and the enabled ones, and nothing else", () => {
    const skills = [skill("own", "bot"), skill("enabled", "claude"), skill("other", "claude")];
    expect(botComposerSkills(skills, { skills: ["enabled"] }).map((entry) => entry.name)).toEqual([
      "own",
      "enabled",
    ]);
  });

  it("offers none for a bot with no skills", () => {
    expect(botComposerSkills([skill("other", "claude")], { skills: [] })).toEqual([]);
  });
});

describe("splitBotSlashItems", () => {
  it("separates the skills from the commands, keeping each group's order", () => {
    const items = [
      { id: "a", type: "slash-command" },
      { id: "b", type: "skill" },
      { id: "c", type: "provider-slash-command" },
      { id: "d", type: "skill" },
    ];
    const split = splitBotSlashItems(items);
    expect(split.skills.map((item) => item.id)).toEqual(["b", "d"]);
    expect(split.commands.map((item) => item.id)).toEqual(["a", "c"]);
  });
});

describe("matchComposerBotThreadItems", () => {
  const environmentId = "env" as EnvironmentId;
  const bot = (id: string, projects: string[]) =>
    ({ id, name: id, role: "", projects }) as unknown as Bot;
  const project = (id: string, archivedAt: string | null = null): ComposerProjectCandidate =>
    ({
      id: id as ProjectId,
      environmentId,
      title: id,
      workspaceRoot: `/work/${id}`,
      archivedAt,
    }) as ComposerProjectCandidate;
  const run = (query: string) =>
    matchComposerBotThreadItems({
      bot: bot("arthur", ["a", "b", "gone"]),
      bots: [bot("arthur", []), bot("camille", [])],
      projects: [project("a"), project("b"), project("other"), project("gone", "x")],
      environmentId,
      query,
      searchTarget: { environmentId, cwd: null, query },
      headings: { projects: "Projects", bots: "Bots" },
    });

  it("lists the bot's live projects, then the other bots, each group under its heading", () => {
    const items = run("");
    expect(items.map((item) => item.id)).toEqual(["project:env:a", "project:env:b", "bot:camille"]);
    expect(items.map((item) => ("heading" in item ? item.heading?.title : undefined))).toEqual([
      "Projects",
      undefined,
      "Bots",
    ]);
  });

  it("filters both groups by the query", () => {
    expect(run("cam").map((item) => item.id)).toEqual(["bot:camille"]);
    expect(run("b").map((item) => item.id)).toEqual(["project:env:b"]);
  });
});

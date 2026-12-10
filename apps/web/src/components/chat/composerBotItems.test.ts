import type { BotSkill } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botComposerSkills, splitBotSlashItems } from "./composerBotItems";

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

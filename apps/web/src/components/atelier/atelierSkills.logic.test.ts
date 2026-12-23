import { BotId, type SkillLibraryEntry } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { filterSkills, givenToNone, mostUsed, NO_FILTER } from "./atelierSkills.logic";

const hugo = BotId.make("hugo");
const juno = BotId.make("juno");
const skill = (
  name: string,
  botIds: ReadonlyArray<BotId>,
  origin = "claude",
  description = "",
): SkillLibraryEntry => ({
  name,
  description,
  category: "code",
  versions: [{ path: `/${name}/SKILL.md`, source: "claude", origin, description }],
  botIds,
});
const library = [
  skill("tdd", [hugo]),
  skill("pr-review", [hugo, juno], "agents", "Reviews a pull request"),
  skill("release-notes", [], "codex"),
];
const names = (skills: ReadonlyArray<SkillLibraryEntry>) => skills.map((entry) => entry.name);

describe("filterSkills", () => {
  it("searches the name and the description", () => {
    expect(names(filterSkills(library, NO_FILTER, "PULL"))).toEqual(["pr-review"]);
    expect(names(filterSkills(library, NO_FILTER, "notes"))).toEqual(["release-notes"]);
  });

  it("keeps given, unused, a source or one bot's skills", () => {
    expect(names(filterSkills(library, { ...NO_FILTER, unused: true }, ""))).toEqual([
      "release-notes",
    ]);
    expect(names(filterSkills(library, { ...NO_FILTER, given: true, unused: true }, ""))).toEqual(
      names(library),
    );
    expect(names(filterSkills(library, { ...NO_FILTER, sources: ["codex"] }, ""))).toEqual([
      "release-notes",
    ]);
    expect(names(filterSkills(library, { ...NO_FILTER, botId: juno }, ""))).toEqual(["pr-review"]);
  });

  it("puts the skills given to the most bots first", () => {
    expect(names(mostUsed(library))).toEqual(["pr-review", "tdd"]);
    expect(names(givenToNone(library))).toEqual(["release-notes"]);
  });
});

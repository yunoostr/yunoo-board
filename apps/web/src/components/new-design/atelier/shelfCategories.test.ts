import type { BotId, SkillLibraryEntry } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import type { AtelierApp } from "../../atelier/apps/atelierApps.logic";
import { categoryShelves, firstOf } from "./shelfCategories";

const app = (slug: string, categories: ReadonlyArray<string>, connected = false): AtelierApp => ({
  slug,
  name: slug,
  description: "",
  categories,
  yunoo: null,
  needsOwnApp: false,
  noSignIn: false,
  darkLogo: false,
  site: null,
  connection: connected ? { state: "connected", accounts: 1, bots: [], lost: [] } : null,
  searchName: slug,
  searchText: slug,
});
const skill = (
  name: string,
  category: SkillLibraryEntry["category"],
  bots: ReadonlyArray<string> = [],
): SkillLibraryEntry => ({
  name,
  description: "",
  category,
  botIds: bots as ReadonlyArray<BotId>,
  versions: [],
});

it("puts apps and skills of the same kind together and leaves out what is empty", () => {
  const shelves = categoryShelves(
    [app("figma", ["design"]), app("gmail", ["messages"])],
    [skill("photos", "design"), skill("letter", "writing"), skill("misc", "other")],
  );
  expect(shelves.map((shelf) => [shelf.id, shelf.apps.length, shelf.skills.length])).toEqual([
    ["messages", 1, 0],
    ["writing", 0, 1],
    ["design", 1, 1],
    ["other", 0, 1],
  ]);
});

it("shows what is connected or given first", () => {
  const [shelf] = categoryShelves(
    [app("canva", ["design"]), app("webflow", ["design"]), app("figma", ["design"], true)],
    [skill("crop", "design"), skill("photos", "design", ["ines"])],
  );
  if (shelf === undefined) throw new Error("no shelf");
  const first = firstOf(shelf, 3);
  expect(first.apps.map((each) => each.slug)).toEqual(["figma", "canva"]);
  expect(first.skills.map((each) => each.name)).toEqual(["photos"]);
});

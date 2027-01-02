import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { movedTo } from "./moved.ts";
import { headingId } from "./search.ts";

const headings = (slug: string) => {
  const page = NodeFS.readFileSync(new URL(`../../docs/user/${slug}.md`, import.meta.url), "utf8");
  return [...page.matchAll(/^#{2,4} (.+)$/gm)].map((match) => headingId(match[1] ?? ""));
};

describe("links to a part that moved", () => {
  // Every part /docs/bots had before it was cut in five.
  it.each([
    ["create-a-bot", "bots"],
    ["which-environment-a-bot-lives-on", "bots"],
    ["order-and-groups", "bots-work"],
    ["the-bouille", "bots-work"],
    ["change-its-face", "bots-settings"],
    ["set-up-what-it-does", "bots-settings"],
    ["merging-alone", "bots-settings"],
    ["creating-bots", "bots-settings"],
    ["skills", "bots-settings"],
    ["memory", "bots-settings"],
    ["main-chat", "bots-work"],
    ["where-it-lives", "bots-files"],
    ["automations", "bots-automations"],
    ["let-the-bot-schedule-itself", "bots-automations"],
    ["limits", "bots-automations"],
    ["where-you-see-and-edit-them", "bots-automations"],
    ["how-a-run-goes", "bots-automations"],
    ["templates", "bots"],
    ["team-lead", "bots"],
    ["working-with-a-bot", "bots-work"],
  ])("/docs/bots#%s leads to %s", (id, slug) => {
    if (slug === "bots") {
      expect(headings("bots")).toContain(id);
      return;
    }
    const [page, part] = movedTo("/bots", id)?.split("#") ?? [];
    expect(page).toBe(`/${slug}`);
    if (part !== undefined) expect(headings(slug)).toContain(part);
  });

  it("sends the parts of the former home page to How Yunoo works", () => {
    expect(movedTo("/", "core-concepts")).toBe("/how-yunoo-works#core-concepts");
  });

  it("leaves every other link alone", () => {
    expect(movedTo("/bots", "constructor")).toBeUndefined();
    expect(movedTo("/vps", "memory")).toBeUndefined();
  });
});

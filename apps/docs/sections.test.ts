import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { allPages, placeOf, readIndex } from "./sections.ts";

const docs = new URL("../../docs/user/", import.meta.url);
const readme = NodeFS.readFileSync(new URL("README.md", docs), "utf8");

/** The real index with one edit, which must apply for the test to mean anything. */
const edited = (from: string, to: string) => {
  expect(readme).toContain(from);
  return readme.replace(from, to);
};

describe("the index of docs/user/README.md", () => {
  it("fills the eight sections, with pages that exist", () => {
    const sections = readIndex(readme);
    expect(sections).toHaveLength(8);
    for (const { slug } of allPages(sections).slice(1)) {
      expect(NodeFS.existsSync(new URL(`${slug}.md`, docs)), slug).toBe(true);
    }
  });

  it("lists every page of docs/user once", () => {
    const files = NodeFS.readdirSync(docs).filter((file) => /^(?!README).*\.md$/.test(file));
    const listed = allPages(readIndex(readme)).slice(1);
    expect(listed.map(({ slug }) => `${slug}.md`).toSorted()).toEqual(files.toSorted());
  });

  it("cuts Bots in five tabs, which follow each other and share its place", () => {
    const sections = readIndex(readme);
    const bots = allPages(sections).filter(({ article }) => article === "Bots");
    expect(bots.map(({ title }) => title)).toEqual([
      "Create",
      "Work",
      "Settings",
      "Automations",
      "Files",
    ]);
    const { section, page } = placeOf(sections, "/bots-automations");
    expect([section?.title, page?.title]).toEqual(["Your team", "Bots"]);
  });

  it("names a line it cannot read", () => {
    expect(() => readIndex(edited("- [Bots](./bots.md)", "- [Bots](bots.md)"))).toThrow(
      "Unreadable line in the index of docs/user/README.md: - [Bots](bots.md)",
    );
  });

  it("names a section that has no card, and a card that has no section", () => {
    expect(() => readIndex(edited("### Providers", "### New section\n\n### Providers"))).toThrow(
      'apps/docs/sections.ts has no card for "New section".',
    );
    expect(() => readIndex(edited("### Providers", ""))).toThrow(
      'apps/docs/sections.ts: "Providers" left the index.',
    );
  });

  it("wants the first tab of an article to be the article", () => {
    const tab = /^ {2}- \[.+?\]\(\.\/bots\.md\).*\n/m.exec(readme)?.[0] ?? "no tab";
    expect(() => readIndex(edited(tab, ""))).toThrow(
      'docs/user/README.md: the first tab of "Bots" must be its own page.',
    );
  });
});

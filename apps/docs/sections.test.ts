import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { homeCards } from "./sections.ts";

const readme = NodeFS.readFileSync(new URL("../../docs/user/README.md", import.meta.url), "utf8");

/** The real index with one edit, which must apply for the test to mean anything. */
const edited = (from: string, to: string) => {
  expect(readme).toContain(from);
  return readme.replace(from, to);
};

describe("the index of docs/user/README.md", () => {
  it("fills every card of the docs home page", () => {
    const cards = homeCards(readme);
    expect(cards).toHaveLength(8);
    for (const card of cards) expect(card.links.length).toBeGreaterThan(0);
  });

  it("names a line it cannot read", () => {
    expect(() => homeCards(edited("- [Bots](./bots.md)", "- [Bots](bots.md)"))).toThrow(
      "Unreadable line in the index of docs/user/README.md: - [Bots](bots.md)",
    );
  });

  it("names a section that has no card", () => {
    expect(() => homeCards(edited("### Providers", "### New section\n\n### Providers"))).toThrow(
      'apps/docs/sections.ts has no card for "New section".',
    );
  });

  it("names a featured page that left its section", () => {
    const line = /^- \[Bots\]\(\.\/bots\.md\).*\n/m.exec(readme)?.[0] ?? "";
    expect(() => homeCards(edited(line, ""))).toThrow(
      'apps/docs/sections.ts: "bots" left "Your team".',
    );
  });
});

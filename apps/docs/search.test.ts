import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { PROBLEMS } from "./problems.ts";
import { search, searchParts, splitPage } from "./search.ts";
import { readIndex } from "./sections.ts";

const read = (file: string) =>
  NodeFS.readFileSync(new URL(`../../docs/user/${file}`, import.meta.url), "utf8");
const parts = searchParts(readIndex(read("README.md")), read);
const first = (query: string) => {
  const part = search(parts, query)[0]?.part;
  return part && (part.id ? `${part.slug}#${part.id}` : part.slug);
};

describe("the search of the docs", () => {
  it.each(PROBLEMS.map(({ question, answer }) => [question, answer]))("answers %s", (...row) => {
    expect(first(row[0])).toBe(row[1]);
  });

  // The same five problems, in the words someone in trouble types.
  it.each([
    ["phone not connecting", "remote-access#troubleshooting"],
    ["claude not found", "faq#why-is-my-provider-not-showing-up"],
    ["stop asking for approval", "permission-modes"],
    ["laptop sleep", "background-service"],
    ["disk full", "faq#worktrees-are-eating-my-disk-how-do-i-clean-them-up"],
  ])("answers %s", (query, answer) => {
    expect(first(query)).toBe(answer);
  });

  // Questions of beginners, with words the docs do not always use.
  it.each([
    ["how do I use it on my phone", "remote-access"],
    ["make a bot do something every morning", "bots-automations"],
    ["where do I put my api key", "bot-keys"],
    ["how do I get started", "install"],
    ["my bot forgot what I told it", "bots-settings"],
    ["two bots working together", "bot-mail"],
    ["undo what the agent did", "composer"],
    ["is my code sent somewhere", "faq"],
    ["run it on a server", "vps"],
    ["talk instead of typing", "voice-input"],
    ["delete a bot", "bots-files"],
  ])("has the page of %s in its first three answers", (query, slug) => {
    const pages = search(parts, query).map(({ part }) => part.slug);
    expect(pages.slice(0, 3)).toContain(slug);
  });

  it("finds a page by its name, and a part by its heading", () => {
    expect(first("permission modes")).toBe("permission-modes");
    expect(first("keybindings")).toBe("keybindings");
    expect(first("team lead")).toBe("bots#team-lead");
  });

  it("has nothing to say about a word the docs do not use", () => {
    expect(search(parts, "zzyzx")).toEqual([]);
    expect(search(parts, "<zzyzx>(")).toEqual([]);
  });

  it("gives the lines that hold the answer, with the words found in them", () => {
    const passage = search(parts, "worktrees disk")[0]?.passage ?? [];
    expect(passage.filter(({ hit }) => hit).map(({ piece }) => piece.toLowerCase())).toContain(
      "worktrees",
    );
  });

  it("does not take a comment in a command for a heading", () => {
    const page =
      "# Page\n\nTop.\n\n```bash\n## not a heading\n```\n\n## Use `yunoo <id>`\n\nText.\n";
    expect(splitPage("page", "Page", page).map(({ id, heading }) => [id, heading])).toEqual([
      ["", "Page"],
      ["use-yunoo-id", "Use yunoo <id>"],
    ]);
  });
});

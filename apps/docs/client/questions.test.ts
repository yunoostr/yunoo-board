import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { type Part, searchParts } from "../search.ts";
import { readIndex } from "../sections.ts";
import { type Answer, createQuestions } from "./questions.ts";

const read = (file: string) =>
  NodeFS.readFileSync(new URL(`../../../docs/user/${file}`, import.meta.url), "utf8");
const parts = searchParts(readIndex(read("README.md")), read);

/** The search while search-parts.json is held back. */
function held() {
  const { promise, resolve, reject } = Promise.withResolvers<readonly Part[]>();
  const shown: Answer[] = [];
  const opened: (string | undefined)[] = [];
  const questions = createQuestions(
    () => promise,
    (answer) => shown.push(answer),
    () => opened.push(shown.at(-1)?.results[0]?.part.id),
  );
  return {
    questions,
    shown,
    opened,
    arrive: () => resolve(parts),
    fail: () => reject(new Error()),
  };
}

describe("a question asked before the docs are there", () => {
  it("opens nothing on Enter, then its own first answer", async () => {
    const { questions, shown, opened, arrive } = held();
    const asked = questions.ask("disk");
    questions.enter();
    // The common problems leave at the first letter.
    expect(shown).toEqual([{ query: "disk", results: [], message: "" }]);
    expect(opened).toEqual([]);
    arrive();
    await asked;
    expect(opened).toEqual(["worktrees-are-eating-my-disk-how-do-i-clean-them-up"]);
  });

  it("forgets Enter when something else is typed", async () => {
    const { questions, shown, opened, arrive } = held();
    const first = questions.ask("disk");
    questions.enter();
    const second = questions.ask("disk full");
    arrive();
    await Promise.all([first, second]);
    expect(opened).toEqual([]);
    expect(shown.map(({ query }) => query)).toEqual(["disk", "disk full", "disk full"]);
  });

  it("shows nothing late once the field is empty again", async () => {
    const { questions, shown, arrive } = held();
    const asked = questions.ask("disk");
    await questions.ask("");
    arrive();
    await asked;
    expect(shown.at(-1)).toEqual({ query: "", results: [], message: "" });
  });

  it("says that the docs did not load", async () => {
    const { questions, shown, fail } = held();
    const asked = questions.ask("disk");
    fail();
    await asked;
    expect(shown.at(-1)?.message).toContain("did not load");
  });
});

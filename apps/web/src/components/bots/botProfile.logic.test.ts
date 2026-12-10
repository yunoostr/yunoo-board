import { describe, expect, it } from "vite-plus/test";

import { parseBotProfileSearch, parseMemoryIndex } from "./botProfile.logic";

describe("parseMemoryIndex", () => {
  it("lists the lines that link to a note, with the date of the line or of the file", () => {
    const entries = parseMemoryIndex(
      [
        "# Memory",
        "",
        "- 2026-12-10 [Sign-up form](memory/2026-12-10-signup-form.md): field names",
        "- [UI language](./memory/2026-12-09-ui-language.md)",
        "- [Undated](memory/notes.md)",
      ].join("\n"),
    );
    expect(entries.map(({ title, path, date }) => [title, path, date])).toEqual([
      ["Sign-up form", "memory/2026-12-10-signup-form.md", "2026-12-10"],
      ["UI language", "memory/2026-12-09-ui-language.md", "2026-12-09"],
      ["Undated", "memory/notes.md", null],
    ]);
  });

  it("skips links that leave memory/", () => {
    expect(
      parseMemoryIndex(
        "- [Soul](SOUL.md)\n- [Up](memory/../bot.json)\n- [Web](https://example.com/a.md)",
      ),
    ).toEqual([]);
  });
});

describe("parseBotProfileSearch", () => {
  it("keeps a known tab and drops a missing or unknown one", () => {
    expect(parseBotProfileSearch({ tab: "memory" })).toEqual({ tab: "memory" });
    expect(parseBotProfileSearch({})).toEqual({});
    expect(parseBotProfileSearch({ tab: "nope" })).toEqual({});
  });
});

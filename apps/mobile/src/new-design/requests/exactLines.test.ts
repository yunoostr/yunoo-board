import { describe, expect, it } from "vite-plus/test";

import { exactLines, unbrokenPieces } from "./exactLines";

const joined = (parts: ReadonlyArray<{ readonly text: string }>) =>
  parts.map(({ text }) => text).join("");
const pieces = (line: string) => unbrokenPieces([{ text: line }]).map(({ text }) => text);

describe("exactLines", () => {
  it("keeps every line, empty ones too, in order", () => {
    expect(exactLines("cd shop\n\n  npm run bake").map(joined)).toEqual([
      "cd shop",
      "",
      "  npm run bake",
    ]);
  });

  it("never shortens a long text", () => {
    const text = `echo ${"a".repeat(150_000)} && rm -rf kiln`;
    expect(exactLines(text).map(joined)).toEqual([text]);
  });

  it("names a character that would not be drawn", () => {
    const [line] = exactLines("rm \u202Etxt.kiln");
    expect(line?.find(({ named }) => named)?.text).toContain("U+202E");
  });
});

describe("unbrokenPieces", () => {
  it("keeps options and short paths whole", () => {
    expect(pieces("rsync -av --delete ../glazes/")).toEqual([
      "rsync ",
      "-av ",
      "--delete ",
      "../glazes/",
    ]);
  });

  it("lets a long path wrap after a slash", () => {
    expect(pieces("pottery@example.com:/var/www/pottery/photos/")).toEqual([
      "pottery@example.com:/",
      "var/",
      "www/",
      "pottery/",
      "photos/",
    ]);
  });

  it("gives back the line sign for sign", () => {
    for (const line of ["  a   b ", "\tx  /", "curl https://example.com//a//b/c?d=/e/f/g/h"]) {
      expect(joined(unbrokenPieces([{ text: line }]))).toBe(line);
    }
  });
});

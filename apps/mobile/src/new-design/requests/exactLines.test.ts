import { describe, expect, it } from "vite-plus/test";

import { exactBlocks, exactLines, unbrokenPieces } from "./exactLines";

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

describe("exactBlocks", () => {
  /** The text the rows make, put back together. */
  const text = (source: string) =>
    exactBlocks(source)
      .flat()
      .map((row) => (row.number === null || row.number === 1 ? "" : "\n") + joined(row.parts))
      .join("");

  it("keeps the words of a short text whole, in one block", () => {
    const blocks = exactBlocks("cd shop\nnpm run bake");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.map(({ number, whole }) => ({ number, whole }))).toEqual([
      { number: 1, whole: true },
      { number: 2, whole: true },
    ]);
  });

  it("gives back a very long text sign for sign, in bearable pieces", () => {
    const line = `echo ${"clay and glaze  ".repeat(5_000)}&& rm -rf kiln`;
    const lines = Array.from({ length: 3_000 }, (_, index) => `mv pot-${index} kiln/`);
    for (const source of [line, lines.join("\n"), `${line}\n\n${line}`]) {
      expect(text(source)).toBe(source);
      const blocks = exactBlocks(source);
      expect(Math.max(...blocks.map((rows) => rows.length))).toBeLessThanOrEqual(40);
      const parts = blocks.flat().reduce((sum, { parts }) => sum + parts.length, 0);
      expect(parts).toBeLessThan(6_000);
      for (const row of blocks.flat()) expect(joined(row.parts).length).toBeLessThan(2_100);
    }
  });

  it("never cuts a word, however long", () => {
    const word = "a".repeat(9_000);
    const rows = exactBlocks(`${"clay ".repeat(2_000)}${word} end`).flat();
    expect(rows.some(({ parts }) => joined(parts).includes(word))).toBe(true);
  });

  it("numbers a long line once", () => {
    const rows = exactBlocks("clay ".repeat(2_000)).flat();
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map(({ number }) => number).filter((number) => number !== null)).toEqual([1]);
  });
});

import { describe, expect, it } from "vite-plus/test";

import { splitTablePairs } from "./tablePairs";

const kinds = (markdown: string) => splitTablePairs(markdown).map((part) => part.kind);

describe("splitTablePairs", () => {
  it("reads a two-column table as pairs, between the texts around it", () => {
    const markdown = [
      "Trois cas, et tout passe.",
      "",
      "| Cas | Résultat |",
      "| --- | :-: |",
      "| La dixième personne | Elle a la dernière place |",
      "| La `a \\| b` | Rang 1 |",
      "",
      "La suite.",
    ].join("\n");
    const parts = splitTablePairs(markdown);
    expect(parts).toEqual([
      { kind: "markdown", offset: 0, markdown: "Trois cas, et tout passe.\n" },
      {
        kind: "pairs",
        offset: markdown.indexOf("| Cas"),
        heads: ["Cas", "Résultat"],
        pairs: [
          ["La dixième personne", "Elle a la dernière place"],
          ["La `a | b`", "Rang 1"],
        ],
      },
      { kind: "markdown", offset: markdown.indexOf("\nLa suite."), markdown: "\nLa suite." },
    ]);
  });

  it("keeps wider tables, code and prose as they are written", () => {
    for (const markdown of [
      "| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |",
      "```\n| a | b |\n| - | - |\n| 1 | 2 |\n```",
      "    | a | b |\n    | - | - |\n    | 1 | 2 |",
      "Choisir a | b ici.",
      "| a | b |\n| - | - |",
      "| a | b |\n| - | - |\n|  | 2 |",
      "Un texte\n| a | b |\n| - | - |\n| 1 | 2 |",
    ]) {
      expect(splitTablePairs(markdown)).toEqual([{ kind: "markdown", offset: 0, markdown }]);
    }
  });

  it("keeps a row whose answer is still being written", () => {
    expect(kinds("| a | b |\n| - | - |\n| 1")).toEqual(["pairs"]);
    expect(splitTablePairs("| a | b |\n| - | - |\n| 1")[0]).toMatchObject({ pairs: [["1", ""]] });
  });

  it("finds a table after a closed code block, and two in one reply", () => {
    expect(
      kinds("```ts\nx\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n| c | d |\n| - | - |\n| 3 | 4 |"),
    ).toEqual(["markdown", "pairs", "pairs"]);
  });
});

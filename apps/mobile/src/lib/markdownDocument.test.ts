import { describe, expect, it } from "vite-plus/test";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  markdownForNativeRendering,
  markdownLinks,
  markdownWithCodeLabels,
} from "./markdownDocument";
const render = (markdown: string) =>
  markdownForNativeRendering(markdown, ENRICHED_INLINE_FILE_LINK_REGEX);

describe("bare URLs next to CJK text", () => {
  it.each([
    [
      "参考链接：https://github.com/yunoostr/yunoo-board",
      "参考链接：<https://github.com/yunoostr/yunoo-board>",
    ],
    [
      "详见 https://github.com/yunoostr/yunoo-board，这里有说明",
      "详见 <https://github.com/yunoostr/yunoo-board>，这里有说明",
    ],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each([
    "Control: see https://github.com/yunoostr/yunoo-board here",
    "参考：<https://example.com>",
  ])("are left alone when md4c already decides them: %s", (markdown) => {
    expect(render(markdown)).toBe(markdown);
  });
});

describe("the links of a message", () => {
  const uses = (markdown: string) => Object.fromEntries(markdownLinks(markdown).uses);

  it("are found with every text given to them, but not in code or as pictures", () => {
    expect(
      uses(
        [
          "See https://a.example/x and [the page](https://a.example/x).",
          "[ref][r] and `https://code.example`",
          "![photo](https://pic.example/p.png) [![logo](https://pic.example/l.png)](https://b.example)",
          "",
          "    https://indented.example",
          "",
          "[r]: https://c.example/r",
        ].join("\n"),
      ),
    ).toMatchObject({
      "https://a.example/x": { labels: ["https://a.example/x", "the page"] },
      "https://c.example/r": { labels: ["ref"] },
    });
    expect(Object.keys(uses("`https://code.example` ![p](https://pic.example/p.png)"))).toEqual([]);
  });

  it("say how much room is around them", () => {
    expect(uses("- a\n  - > https://a.example/x\n")).toMatchObject({
      "https://a.example/x": { depth: 3, inTable: false },
    });
    expect(uses("| a |\n| - |\n| https://a.example/x |\n")).toMatchObject({
      "https://a.example/x": { depth: 0, inTable: true },
    });
  });

  it("may still be growing only when bare and last", () => {
    const grows = (markdown: string) => Object.values(uses(markdown)).map(({ mayGrow }) => mayGrow);
    expect(grows("See https://a.example/iss")).toEqual([true]);
    expect(grows("See https://a.example/iss ")).toEqual([false]);
    expect(grows("See https://a.example/iss and")).toEqual([false]);
    expect(grows("See [the page](https://a.example/iss)")).toEqual([false]);
    expect(grows("- one\n- https://a.example/iss")).toEqual([true]);
  });

  it("are written with a small text, whatever their shape", () => {
    const url = "https://a.example/x";
    const small = (markdown: string) =>
      markdownWithCodeLabels(markdown, markdownLinks(markdown), new Set([url]));
    expect(small(`See ${url}, then`)).toBe(`See [\`${url}\`](<${url}>), then`);
    expect(small(`See <${url}> then`)).toBe(`See [\`${url}\`](<${url}>) then`);
    expect(small(`See [ENG-12](${url}) then`)).toBe(`See [\`ENG-12\`](${url}) then`);
    expect(small(`See [**ENG-12**](${url}) then`)).toBe(`See [\`ENG-12\`](${url}) then`);
    expect(small("See [x](https://other.example)")).toBe("See [x](https://other.example)");
    // Read again, each still leads to the same place.
    for (const markdown of [`${url} b`, `- <${url}>`, `| a |\n| - |\n| ${url} |`]) {
      expect([...markdownLinks(small(markdown)).uses.keys()]).toEqual([url]);
    }
  });
});

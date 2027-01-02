import { describe, expect, it } from "vite-plus/test";

import { splitTablePairs } from "../new-design/chat/tablePairs";
import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  markdownLinks,
  markdownWithCodeLabels,
  markdownWithTextDirection,
  wholeMarkdownLinks,
} from "./markdownDocument";
import {
  nativeMarkdown,
  nativeTextDirection,
  wholeNativeMarkdown,
  type NativeMarkdownOptions,
} from "./nativeMarkdownStream";

const fileLink = ENRICHED_INLINE_FILE_LINK_REGEX;
const fileEmbedLabel = (href: string, standalone: boolean) =>
  standalone && /\.(?:png|txt)$/.test(href) ? href.split("/").pop()! : null;

const THREAD = "https://app.example.com/environment-1/0b5c1a52-9d0b-4b7c-a2f4-0a1f5f0f9a11";

const replies = {
  "file links, URLs and a heading": [
    "Here is a change in `apps/mobile/src/features/threads/ThreadFeed.tsx` that streams.",
    "See https://github.com/yunoostr/yunoo-board/pull/1 or `src/index.ts:42` for **details**.",
    "A bare path /Users/me/project/src/app.ts and a Windows one `C:\\work\\file.ts` too.",
    "### Heading with `src/b.ts`",
    "Final paragraph with `inline code` and a [link](<C:\\work\\.yunoo\\a.ts>).",
  ].join("\n\n"),
  "lists, quotes and fences": [
    "1. First item with `src/a.ts`\n2. Second item\n\n   Loose paragraph inside item two.",
    "> Quote with https://example.com/x and\n> a second line.",
    "```tsx\nconst m = new Map<string, number>();\n\nreturn <View>hi</View>;\n```",
    "Run `git checkout <branch>` when i<n holds.",
  ].join("\n\n"),
  "tables, images and embeds": [
    "Intro paragraph with https://example.com/a.\n| Name | Link |\n| --- | --- |\n| one | b |",
    "![diagram](/tmp/assets/diagram.png)",
    "Caption line\n![embed](/tmp/assets/shot.png)",
    "Closing ![inline](/tmp/a.txt) text.",
  ].join("\n\n"),
  "tables drawn as pairs, between texts": [
    "What changed in `src/a.ts`:",
    "| Name | Value |\n| --- | --- |\n| Speed | https://example.com/speed |\n| File | `src/b.ts` |",
    "Then a wider one.",
    "| A | B | C |\n| - | - | - |\n| 1 | `src/c.ts` | https://example.com/c |",
    "After both, /tmp/d.ts.",
  ].join("\n\n"),
  "badges: threads, tickets, pages and mentions": [
    `Handed to [@Megumi](yunoo-bot:megumi) in [the thread](${THREAD}).`,
    "## Ticket https://linear.app/acme/issue/ENG-12/fix-the-login-page",
    "- **https://linear.app/acme/issue/ENG-12/fix-the-login-page**\n- write to me@example.com",
    "A lone ``double`` run, then <https://example.com/b> and www.example.com.",
    `| Thread |\n| - |\n| ${THREAD} |`,
    "Last one: [`ENG-12`](https://linear.app/acme/issue/ENG-12/fix-the-login-page)",
  ].join("\n\n"),
  "an address that only comes after a mail address": [
    "Write to me@example.com.",
    "Or read https://example.com/help.",
  ].join("\n\n"),
  "right-to-left text and script punctuation": [
    "Hello world and **bold** text.",
    "مرحبا بالعالم هذا نص عربي طويل مع English words and `src/app.ts`.",
    "English مرحبا بالعالم هذا نص عربي طويل https://example.com/rtl",
    "参考链接：https://github.com/yunoostr/yunoo-board。",
  ].join("\n\n"),
  "math and a link definition": [
    "Inline math $a+b$ and https://example.com/price/$5.",
    "See [docs][ref].",
    "[ref]: https://example.com/docs",
    "$$\nx^2\n$$",
  ].join("\n\n"),
  "headings that repeat, hold links or are underlined": [
    "## Result of `src/a.ts` & [docs](https://example.com/a)",
    "Text with https://example.com/b.",
    "## Result",
    "مرحبا `src/b.ts`\n---",
    "## Result",
    "Underlined https://example.com/c\n===",
    "- item\n-",
    "Last `src/c.ts`.",
  ].join("\n\n"),
  "inline math": ["So $a+b$ and \\(c\\).", "Then $d$ in `src/a.ts`.", "End."].join("\n\n"),
  "raw HTML that reaches other blocks": [
    "A `",
    "![alt][shot]",
    "[shot]<!--note-->: /tmp/a.txt",
    "B ` and <details><summary>More</summary>",
    "hidden https://example.com/b</details>",
  ].join("\n\n"),
  "a URL in a tag left open by an earlier block": [
    "Look at <img alt=x",
    'src="https://example.com/a.png"> and https://example.com/b.',
    "Then https://example.com/c.",
  ].join("\n\n"),
  "a path that only the whole reply's check finds": [
    "See /Users/me/x.ts[docs](https://x.dev/a).",
    "And /tmp/b.ts too.",
  ].join("\n\n"),
  "CRLF line endings": "One `src/a.ts`\r\n\r\ntwo https://example.com\r\n",
};

const cases = Object.entries(replies).flatMap(([name, reply]) =>
  [undefined, fileEmbedLabel].map((label) => ({
    name: `${name} (embeds ${label !== undefined})`,
    reply,
    options: { fileLink, fileEmbedLabel: label } satisfies NativeMarkdownOptions,
  })),
);

/** What the native view is given for a text: prepared, its badges written, then its direction. */
const drawn = (
  markdown: string,
  options: NativeMarkdownOptions,
  steps: {
    readonly prepare: typeof wholeNativeMarkdown;
    readonly links: typeof markdownLinks;
    readonly direction: typeof markdownWithTextDirection;
  },
) => {
  const prepared = steps.prepare(markdown, options);
  const links = steps.links(prepared.markdown);
  const small = markdownWithCodeLabels(prepared.markdown, links, new Set(links.uses.keys()));
  return {
    prepared: prepared.markdown,
    fileHrefs: [...prepared.fileHrefs],
    uses: [...links.uses],
    codeLabels: links.codeLabels,
    plain: steps.direction(prepared.markdown),
    small: steps.direction(small),
  };
};
const STREAMED = {
  prepare: nativeMarkdown,
  links: markdownLinks,
  direction: nativeTextDirection,
};
const WHOLE = {
  prepare: wholeNativeMarkdown,
  links: wholeMarkdownLinks,
  direction: markdownWithTextDirection,
};

describe("nativeMarkdown", () => {
  it.each(cases)("prepares a streaming reply as it would whole: $name", ({ reply, options }) => {
    for (let end = 0; end <= reply.length; end += 1) {
      // The chat draws a table with two columns on its own, and the texts around it apart.
      const texts = splitTablePairs(reply.slice(0, end)).flatMap((part) =>
        part.kind === "pairs" ? [...part.heads, ...part.pairs.flat()] : [part.markdown],
      );
      for (const text of [reply.slice(0, end), ...texts]) {
        expect(drawn(text, options, STREAMED)).toEqual(drawn(text, options, WHOLE));
      }
    }
  });

  it("prepares a finished block once while the reply grows", () => {
    let labelled = 0;
    const options: NativeMarkdownOptions = {
      fileLink,
      fileEmbedLabel: (href) => {
        labelled += 1;
        return href;
      },
    };
    const reply = [
      "## Shots of `src/a.ts` & more",
      "![shot](/tmp/shot.png)",
      "## Shots of `src/a.ts` & more",
      "The next paragraph is still being written",
    ].join("\n\n");
    for (let end = reply.indexOf("The next") + 1; end <= reply.length; end += 1) {
      nativeMarkdown(reply.slice(0, end), options);
    }
    expect(labelled).toBe(1);
  });
});

describe("text where no file opens", () => {
  const plain = (markdown: string) =>
    nativeMarkdown(markdown, { fileLink: undefined, fileEmbedLabel }).markdown;

  it("keeps a path as it is written", () => {
    const text = "- `src/auth/signIn.ts`: 1 line moved\n- /Users/me/project/app.ts:3\n\nDone.";
    expect(plain(text)).toBe(text);
  });

  it("keeps the words of a link to a file, and every other link", () => {
    expect(
      plain("See [the **plan**](docs/plan.md:3) and [the site](https://example.com/plan.html)."),
    ).toBe("See the **plan** and [the site](https://example.com/plan.html).");
    expect(plain("Before\n\n![the chart](/tmp/chart.png)\n\nAfter")).toBe(
      "Before\n\nthe chart\n\nAfter",
    );
    expect(plain("![remote](https://example.com/a.png)")).toContain("https://example.com/a.png");
  });
});

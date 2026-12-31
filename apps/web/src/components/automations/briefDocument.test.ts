import type { AutomationValue } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { briefBlocks, INFO, openBrief, openWhole, writeBrief } from "./briefDocument";
import { briefSchema } from "./briefNodes";

const schema = briefSchema();
const title = { ref: { step: "trigger", path: ["title"] } };
const link = { ref: { step: "read", path: ["answers", "links"] } };

/** As a bot writes one: headings, nested lists, code, skills, files, a table. */
const LONG = `## Before you start

Read \`docs/plan.md\`, then @docs/journal.md and [menu.ts](src/pages/menu.ts).
If the list is empty, **stop there** and say so.

## For each link

1. Open its page with $browse-the-site.
2. Look for the address in \`skills/browse/references/sites.md\`:
   - the old one;
   - the new one, see [the catalog](https://pottery.example/catalog_winter).
3. Note both in \`docs/journal.md\`

   with the date.
- [ ] checked
- [X] sent

\`\`\`sh
pnpm install

pnpm links:check   # $review stays code
\`\`\`

| Page | Link |
|------|------|
| \`/a\` | $review |

> Never guess.
> Ask.

---
Done, with €review, _calmly_ and ***quickly***.
`;

/** What the chat shows as chips, copied as text. */
const CONTEXT = "[Terminal 1 lines 5-6](yunoo-context://v1/terminal/terminal_1)";
const CITATION =
  "[Assistant quote](yunoo-citation://v1/a/b/c?text=A+quote.&start=0&end=8&prefix=&suffix=)";

const BRIEFS: ReadonlyArray<string> = [
  "Hello.",
  "  ends with spaces  ",
  "a\n\n\nb\n\n",
  "\n\na",
  "a  \nb\\\nc",
  "Title\n===\nx\n---",
  "- a\n  goes on\n- b\n    - c\n  - d\n\n- e",
  "* a\n* b\n+ c\n1) d\n01. e\n\ttab",
  "text\n- a\ntext\n- b\n\n\ntext",
  "- a\n\n## b",
  "- [ ] a\n- [X] b\n- [x] c",
  "- \n-\n1.",
  "```\n\n```",
  "```\n```\nafter",
  "```js\nopen $review",
  "~~~\n```\n~~~\n",
  "> a\nb\n>c\n>> d\n> - e",
  "a\n---\nb\n***",
  "---",
  "---\n",
  "---\n\n",
  "- - -\n---",
  "a\r\nb\r\n\r\n- c\r\n- [X] d\r\n```\r\nx\r\n```\r\n",
  "<details>\n<summary>x</summary>\n\n* y\n</details>",
  "**a****b** **~~c~~** *d**e* __f__ \\*g\\* ** h ** `i` ``j ` k``",
  "snake_case 2 * 3 * 4 $HOME/x $5 $review, ($review) $review",
  "€review a ₿review b",
  "$$\nx $review y\n$$\n- a\nb",
  '@docs/a.md. @"a b.md" [a.md](docs/a.md) @nobody',
  "![image](a.png) [x](https://a.example/b_c?d=1#e) <https://a.example>",
  "a\u00a0b\u200bc\ufeffd e\u0301 👩‍🚀 \ufffc \u{f0001} \u{100000}",
  CONTEXT,
  CITATION,
  `- a\n- ${CITATION}, **${CONTEXT}** b\n\n## ${CONTEXT}`,
  LONG,
  LONG.replaceAll("\n", "\r\n"),
];

const reopened = (value: AutomationValue) => {
  const { doc, opened } = openBrief(schema, value);
  doc.check();
  return { doc, opened, saved: writeBrief(doc, opened) };
};

/** The brief once `text` is typed at the end of the first line that holds `after`. */
const typedAfter = (value: AutomationValue, after: string, text: string) => {
  const { doc, opened } = openBrief(schema, value);
  let at = -1;
  doc.descendants((node, pos) => {
    if (at === -1 && node.isTextblock && node.textContent.includes(after)) {
      at = pos + 1 + node.content.size;
    }
  });
  const next = doc.replace(at, at, briefBlocksSlice(text));
  return writeBrief(next, opened);
};
const briefBlocksSlice = (text: string) => {
  const block = briefBlocks(schema, [{ text }])[0]!;
  return block.slice(0, block.content.size);
};

describe("a brief that is opened and not changed", () => {
  it.each(BRIEFS)("keeps every character of %j", (text) => {
    const value = [{ text }];
    const { doc, opened, saved } = reopened(value);
    expect(saved).toBe(value);
    // Not because nothing was compared: what the document writes is the text itself.
    expect(writeBrief(doc, { ...opened, value: [] })).toEqual([]);
  });

  it("keeps the infos of earlier steps, and the parts they are in", () => {
    const value = [
      { text: "## " },
      title,
      { text: "\n\n- a **" },
      link,
      { text: "**\n- `" },
      title,
      { text: "`\n```\ncurl " },
      link,
      { text: "\n```\nend" },
      title,
    ];
    const { doc, saved } = reopened(value);
    expect(saved).toBe(value);
    let infos = 0;
    doc.descendants((node) => {
      if (node.type.name === INFO) infos += 1;
    });
    expect(infos).toBe(5);
  });
});

describe("a brief the contract or the format does not foresee", () => {
  it("opens and takes a text longer than a part may be", () => {
    const text = "a".repeat(10_001);
    const { doc, opened, saved } = reopened([{ text }]);
    expect(doc.textContent).toBe(text);
    expect(saved).toBe(opened.value);
    expect(typedAfter([{ text }], "a", "b").map((part) => "text" in part && part.text)).toEqual([
      "a".repeat(10_000),
      "ab",
    ]);
    expect(briefBlocks(schema, [{ text }])[0]!.textContent).toBe(text);
  });

  it.each([CONTEXT, CITATION])("takes %s as text, in a list too", (text) => {
    expect(briefBlocks(schema, [{ text }])[0]!.textContent).toBe(text);
    expect(briefBlocks(schema, [{ text }], true)[0]!.textContent).toBe(text);
  });

  it("is not opened when it cannot be read, for its field to show plain text", () => {
    expect(openWhole(schema, [{ text: "a" }, { ref: undefined }] as never)).toBeNull();
  });
});

describe("a brief that is changed", () => {
  it.each(BRIEFS.filter((text) => /[a-z]/.test(text)))("changes nothing else in %j", (text) => {
    const { doc, opened } = openBrief(schema, [{ text }]);
    const last = schema.nodes.paragraph!.create(null, schema.text("typed"));
    const next = doc.copy(doc.content.addToEnd(last));
    const [saved] = writeBrief(next, opened);
    expect(saved).toMatchObject({ text: expect.stringMatching(/\ntyped$/) });
    // A fence left open is closed before what follows it; the rest is as it was.
    expect(JSON.stringify(saved)).toContain(JSON.stringify(text).slice(1, -1).trimEnd());
  });

  it("writes only the line that was typed in", () => {
    expect(typedAfter([{ text: LONG }], "Ask.", " Twice.")).toEqual([
      { text: LONG.replace("Ask.", "Ask. Twice.") },
    ]);
    expect(typedAfter([{ text: "- a\nb\n\n€review c" }], "a", "!")).toEqual([
      { text: "- a!\nb\n\n€review c" },
    ]);
  });

  it("cuts a text longer than a part may be", () => {
    const value = [{ text: "é".repeat(9_000) }];
    const saved = typedAfter(value, "é", "🙂".repeat(1_000));
    expect(saved.map((part) => ("text" in part ? String(part.text).length : 0))).toEqual([
      10_000, 1_000,
    ]);
  });
});

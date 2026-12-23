import { splitSkillMarkdown } from "@yunoo/shared/skillMarkdown";
import { describe, expect, it } from "vite-plus/test";

import { readSkillFrontmatter } from "./botSkills.ts";
import { editSkillMarkdown } from "./skillFolder.ts";

const HEADERS: Record<string, string | null> = {
  absent: null,
  empty: "",
  simple: "name: kit\ndescription: Old text.\nmodel: opus",
  "single quotes": "name: kit\ndescription: 'Old: text'\nmodel: opus",
  "double quotes": 'name: kit\ndescription: "Old \\"text\\""\nmodel: opus',
  "|": "name: kit\ndescription: |\n  First.\n\n  Second.\nmodel: opus",
  "|-": "name: kit\ndescription: |-\n  First.\n\n  Second.\nmodel: opus",
  "|+ last": "name: kit\nmodel: opus\ndescription: |+\n  First.\n\n  Second.\n",
  ">": "name: kit\ndescription: >\n  First.\n\n  Second.\n\nmodel: opus",
  ">-": "name: kit\ndescription: >-\n  First.\n\n  Second.\nmodel: opus",
  comments: "# Kept\nname: kit # the name\ndescription: Old text. # why\nmodel: opus",
  "anchor and alias": "base: &b opus\nname: kit\ndescription: Old text.\nmodel: *b",
  "colon in description": "name: kit\ndescription: Use when: asked\nmodel: opus",
  "colon in another key": "name: kit\ndescription: Old text.\nnote: one: two",
  "empty fields": "name:\ndescription:\nmodel: opus",
};

const TEXTS = [
  "One line.",
  "Two\nlines.",
  "A blank line\n\nin the middle.",
  "",
  "Use when: asked",
  "# not a comment",
  `"Double" and 'single'`,
  "Emoji 🎉 inside",
  "  Indented start",
  "---",
  "Before\n---\nafter",
];

const BODY = "# Kit\nFirst line.\n";

/** The lines of a file outside its `description` pair, which runs on indented and blank lines. */
const otherLines = (text: string, eol: string) => {
  const lines = text.split(eol);
  const start = lines.findIndex((line) => line.startsWith("description:"));
  if (start === -1) return lines;
  let end = start + 1;
  while (end < lines.length && /^([ \t]|$)/.test(lines[end] ?? "")) end++;
  return [...lines.slice(0, start), ...lines.slice(end)].filter((line) => line !== "");
};

describe("editSkillMarkdown", () => {
  const CASES = [false, true].flatMap((crlf) =>
    Object.entries(HEADERS).map(([form, header]) => ({
      name: `${form}${crlf ? " in CRLF" : ""}`,
      header,
      crlf,
      form,
    })),
  );
  it.each(CASES)("writes each description over a header $name", ({ header, crlf, form }) => {
    const eol = crlf ? "\r\n" : "\n";
    const previous = (header === null ? BODY : `---\n${header}\n---\n\n${BODY}`)
      .split("\n")
      .join(eol);
    for (const text of TEXTS) {
      const result = editSkillMarkdown({
        previous,
        fields: { name: "kit", description: text },
        changed: ["description"],
        body: BODY,
      });
      // A refusal writes nothing, which keeps the file; anything written reads back as asked.
      if ("unsafe" in result) continue;
      const edited = result.text;
      const read = readSkillFrontmatter(edited);
      expect(read.description, `${form} / ${JSON.stringify(text)}`).toBe(text);
      expect(splitSkillMarkdown(edited).body).toBe(BODY.split("\n").join(eol));
      if (header === null) expect(read.name).toBe("kit");
      // Every line outside the description is the old one, in its place. A header written
      // anew adds its own lines; one with empty fields fills them.
      if (header !== null && header !== "") {
        expect(otherLines(edited, eol), `${form} / ${JSON.stringify(text)}`).toEqual(
          otherLines(previous, eol),
        );
      }
    }
  });

  it("refuses only what it cannot write back", () => {
    const refused = Object.entries(HEADERS).flatMap(([form, header]) =>
      TEXTS.flatMap((text) =>
        "unsafe" in
        editSkillMarkdown({
          previous: header === null ? BODY : `---\n${header}\n---\n\n${BODY}`,
          fields: { name: "kit", description: text },
          changed: ["description"],
          body: BODY,
        })
          ? [`${form} / ${JSON.stringify(text)}`]
          : [],
      ),
    );
    expect(refused).toEqual([]);
  });

  it("leaves a header untouched when nothing changed", () => {
    for (const header of Object.values(HEADERS)) {
      const previous = header === null ? BODY : `---\n${header}\n---\n\n${BODY}`;
      expect(
        editSkillMarkdown({
          previous,
          fields: { name: "kit", description: "Old text." },
          changed: [],
          body: BODY,
        }),
      ).toEqual({ text: previous });
    }
  });

  it("names the key that stands in the way", () => {
    const edit = (header: string) =>
      editSkillMarkdown({
        previous: `---\n${header}\n---\n\n${BODY}`,
        fields: { name: "kit", description: "New." },
        changed: ["description"],
        body: BODY,
      });
    expect(edit("name: kit\nmodel: a\nmodel: b\ndescription: Old.")).toEqual({ unsafe: "model" });
    expect(edit("name: kit\ndescription: &d Old.\nsummary: *d")).toEqual({ unsafe: "summary" });
  });
});

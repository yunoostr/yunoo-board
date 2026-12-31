import { describe, expect, it } from "vite-plus/test";

import { ComposerLinks, type DraftEdit } from "./composerLinks";

const ISSUE = "https://linear.app/pottery/issue/ATL-12/fire-the-january-kiln";
const PULL = "https://github.com/acme/site/pull/48";
const SITE = "https://pottery.example/a_b_c?x=1&y=2";

/** A draft edited as the native editor does; `|` is the caret, a badge is one key to erase. */
function draft(first = "") {
  const links = new ComposerLinks();
  let edit: DraftEdit = { value: "", selection: { start: 0, end: 0 } };
  const select = (start: number, end: number) => {
    edit = { ...edit, selection: { start, end } };
    links.select(edit.selection);
  };
  const replace = (start: number, end: number, text: string) => {
    const caret = start + text.length;
    edit = links.edit(
      {
        value: edit.value.slice(0, start) + text + edit.value.slice(end),
        selection: { start: caret, end: caret },
      },
      edit,
    );
  };
  const self = {
    /** The app writes the draft itself: one put back, a message taken back from the queue. */
    set(value: string) {
      edit = { value, selection: { start: value.length, end: value.length } };
      links.badgesOf(value);
      return self;
    },
    caret(at: number) {
      select(at, at);
      return self;
    },
    select(start: number, end: number) {
      select(start, end);
      return self;
    },
    paste(text: string) {
      replace(edit.selection.start, edit.selection.end, text);
      return self;
    },
    type(text: string) {
      for (const key of text) replace(edit.selection.start, edit.selection.end, key);
      return self;
    },
    erase() {
      const at = edit.selection.start;
      const badge = links.badgesOf(edit.value).find(({ end }) => end === at);
      replace(badge?.start ?? Math.max(0, at - 1), at, "");
      return self;
    },
    /** What the bot receives. */
    get value() {
      return edit.value;
    },
    get caretPlace() {
      return edit.selection.start;
    },
    /** The draft as it reads: each badge between brackets. */
    get reads() {
      return links
        .badgesOf(edit.value)
        .toReversed()
        .reduce(
          (text, { start, end }) =>
            `${text.slice(0, start)}[${text.slice(start, end)}]${text.slice(end)}`,
          edit.value,
        );
    },
  };
  return first === "" ? self : self.set(first);
}

describe("a pasted text", () => {
  it.each([
    { pasted: ISSUE, reads: `[${ISSUE}]` },
    { pasted: `see ${PULL}, then go`, reads: `see [${PULL}], then go` },
    { pasted: `(${SITE})`, reads: `([${SITE}])` },
    { pasted: `- ${SITE}\n- **${PULL}**`, reads: `- [${SITE}]\n- **[${PULL}]**` },
    { pasted: `\`${ISSUE}\` ok`, reads: `\`${ISSUE}\` ok` },
    { pasted: `\`\`\`\n${ISSUE}\n\`\`\``, reads: `\`\`\`\n${ISSUE}\n\`\`\`` },
    { pasted: `[the kiln](${ISSUE})`, reads: `[the kiln](${ISSUE})` },
    { pasted: `<${ISSUE}>`, reads: `<${ISSUE}>` },
    { pasted: "https://a.example/$x$ ok", reads: "[https://a.example/$x$] ok" },
    { pasted: `\\(x ${SITE}\\) ok`, reads: `\\(x ${SITE}\\) ok` },
    { pasted: "见https://a.example/窑。好", reads: null },
    { pasted: "https://a.example/kiln。好", reads: "[https://a.example/kiln]。好" },
    { pasted: "www.a.example a@a.example", reads: "[www.a.example] a@a.example" },
    { pasted: "ftp://a.example javascript://a.example", reads: null },
    { pasted: `\uFEFF${SITE}`, reads: `\uFEFF[${SITE}]` },
  ])("sends $pasted to the letter", ({ pasted, reads }) => {
    const pastedDraft = draft().paste(pasted);
    expect(pastedDraft.value).toBe(pasted);
    if (reads !== null) expect(pastedDraft.reads).toBe(reads);
    expect(draft(pasted).reads).toBe(pastedDraft.reads);
    expect(draft(pasted).value).toBe(pasted);
  });

  it("parts an address only from what would lengthen it", () => {
    expect(draft("ab").caret(1).paste(PULL).value).toBe(`a ${PULL} b`);
    expect(draft().paste("https://a.example/").paste(PULL).reads).toBe(
      `[https://a.example/] [${PULL}]`,
    );
    expect(draft("a b").caret(2).paste(PULL).value).toBe(`a ${PULL} b`);
    expect(draft("(").paste(PULL).value).toBe(`(${PULL}`);
  });

  it.each([
    { around: "``", at: 1 },
    { around: "`ab`", at: 2 },
    { around: "<>", at: 1 },
    { around: "[a]()", at: 4 },
    { around: "```\nab\n```", at: 5 },
  ])("adds nothing in $around, where no space makes the address a link", ({ around, at }) => {
    const pasted = draft(around).caret(at).paste(PULL);
    expect(pasted.value).toBe(around.slice(0, at) + PULL + around.slice(at));
    expect(pasted.reads).toBe(pasted.value);
  });

  it("adds nothing in code", () => {
    expect(draft("```\na\n```").caret(5).paste(ISSUE).value).toBe(`\`\`\`\na${ISSUE}\n\`\`\``);
    expect(draft("`ab`").caret(2).paste(ISSUE).reads).toBe(`\`a${ISSUE}b\``);
  });
});

describe("writing around a badge", () => {
  it.each([
    { typed: "x", draft: `${SITE} x`, reads: `[${SITE}] x` },
    { typed: "ok", draft: `${SITE} ok`, reads: `[${SITE}] ok` },
    { typed: ".", draft: `${SITE}.`, reads: `[${SITE}].` },
    { typed: ".Next", draft: `${SITE}. Next`, reads: `[${SITE}]. Next` },
    { typed: "/more", draft: `${SITE} /more`, reads: `[${SITE}] /more` },
    { typed: "\nnext", draft: `${SITE}\nnext`, reads: `[${SITE}]\nnext` },
    { typed: "` a", draft: `${SITE}\` a`, reads: null },
  ])("keeps the address whole when $typed follows it", (row) => {
    const typed = draft().paste(SITE).type(row.typed);
    expect(typed.value).toBe(row.draft);
    if (row.reads !== null) expect(typed.reads).toBe(row.reads);
  });

  it("parts it from a word written before it", () => {
    const typed = draft().paste(SITE).caret(0).type("see");
    expect(typed.value).toBe(`see ${SITE}`);
    expect(typed.caretPlace).toBe(3);
  });

  it("reaches it with Backspace when a word follows, and erases it whole", () => {
    const typed = draft(`${SITE} word`)
      .caret(SITE.length + 1)
      .erase();
    expect([typed.reads, typed.caretPlace]).toEqual([`[${SITE}] word`, SITE.length]);
    expect(typed.erase().value).toBe(" word");
  });

  it("erases one of two addresses that begin alike", () => {
    const typed = draft(`${PULL} ${PULL}1`).caret(PULL.length).erase();
    expect(typed.reads).toBe(` [${PULL}1]`);
  });

  it("is text again in code, and a badge once out of it", () => {
    const typed = draft(`${ISSUE} ${PULL}`).caret(0).type("`").caret(999).type("");
    const end = typed.value.length;
    expect(typed.caret(end).type("`").reads).toBe(`\`${ISSUE} ${PULL}\``);
    expect(typed.value).toBe(`\`${ISSUE} ${PULL}\``);
    expect(typed.erase().type(" ").reads).toBe(`\`[${ISSUE}] [${PULL}] `);
  });

  it("reads the draft a few times for many addresses pasted in code", () => {
    const many = Array.from({ length: 300 }, (_, index) => `${PULL}${index}`).join(",");
    const code = draft("```\n\n```").caret(4).paste(many);
    expect(code.value).toBe(`\`\`\`\n${many}\n\`\`\``);
    expect(code.reads).toBe(code.value);
  });

  it("closes many badges in code at once", () => {
    const many = Array.from({ length: 300 }, (_, index) => `${PULL}${index}`).join(" ");
    expect(draft(`\`${many}`).type("`").value).toBe(`\`${many}\``);
  });
});

it("draws an address again when a sent draft comes back", () => {
  const sent = draft().type("see https://a.example/kiln");
  expect(sent.reads).toBe("see https://a.example/kiln");
  expect(sent.set("").set("see https://a.example/kiln").reads).toBe("see [https://a.example/kiln]");
});

describe("a typed address", () => {
  it("waits for a space, with the mark that closes the sentence", () => {
    const typed = draft().type("see https://a.example/kiln");
    expect(typed.reads).toBe("see https://a.example/kiln");
    expect(typed.type(",").reads).toBe("see https://a.example/kiln,");
    expect(typed.type(" so").reads).toBe("see [https://a.example/kiln], so");
    expect(typed.value).toBe("see https://a.example/kiln, so");
  });

  it("is not cut in the middle when a word already follows", () => {
    const typed = draft(" word").caret(0).type("https://www.a.example/kiln");
    expect(typed.value).toBe("https://www.a.example/kiln word");
  });

  it("is a badge at once when the app writes it", () => {
    expect(draft().type("see #kiln").set(`see ${ISSUE} `).reads).toBe(`see [${ISSUE}] `);
  });
});

const at = (value: string, start = value.length, end = start): DraftEdit => ({
  value,
  selection: { start, end },
});

it("parts the letters typed before the editor had shown the space", () => {
  const links = new ComposerLinks();
  let shown = links.edit(at(SITE), at(""));
  shown = links.edit(at(`${SITE}o`), shown);
  expect(shown).toEqual(at(`${SITE} o`));
  shown = links.edit(at(`${SITE}ok`), shown);
  expect(shown).toEqual(at(`${SITE} ok`));
  expect(links.edit(at(`${SITE}oki`), shown)).toEqual(at(`${SITE} oki`));
});

it("finds the links of each edit as reading the whole draft does", () => {
  const drafts = [
    `see ${PULL} for the kiln`,
    `a **${PULL}** and \`${ISSUE}\` kiln`,
    `\`\`\`js\n${PULL}\n\`\`\`\nkiln ${ISSUE} end`,
    `[a]: ${PULL}\nkiln\n\n    ${ISSUE}\n1 kiln`,
    `| a | ${PULL} |\n| --- | --- |\n| kiln | ${ISSUE} |`,
    `<div>\n${PULL} kiln\n</div>\n\n${ISSUE}, kiln`,
    `$x ${PULL} y$ kiln\n===\n- ${ISSUE} "kiln"`,
  ];
  const keys = ["a", " ", ".", "1", "-", ":", "(", "`", "*", "\n", "```", "    ", "www.a.example "];
  for (const text of drafts) {
    for (let at = 0; at <= text.length; at += 7) {
      for (const key of keys) {
        const edited = draft(text).caret(at).paste(key);
        // An address that writing has just made waits to be one, so all of ours are to be true.
        const all = draft(edited.value).reads;
        const shown = edited.reads.match(/\[(?:https?:|www\.)[^\]]*\]/g) ?? [];
        for (const badge of shown) expect(all, `${key} at ${at} of ${text}`).toContain(badge);
        const isInAddress = [PULL, ISSUE].some((address) => {
          const start = text.indexOf(address);
          return at >= start && at <= start + address.length;
        });
        if (/^[a1]$/.test(key) && !isInAddress)
          expect(edited.reads, `${key} at ${at} of ${text}`).toBe(all);
      }
    }
  }
});

/** An address, and a longer one that begins as it does. */
const LONGER = [
  ["https://github.com/acme/site/pull/74", "https://github.com/acme/site/pull/746"],
  ["https://pottery.example", "https://pottery.example/kiln"],
  [
    "https://linear.app/pottery/issue/ATL-1",
    "https://linear.app/pottery/issue/ATL-12/fire-the-kiln",
  ],
  ["https://github.com/acme/site", "https://github.com/acme/site/pull/48"],
] as const;

describe.each(LONGER)("after %s, pasting %s", (first, longer) => {
  it("keeps it whole in the draft after a send", () => {
    const next = draft().paste(first).set("").paste(longer);
    expect([next.value, next.reads]).toEqual([longer, `[${longer}]`]);
  });

  it("keeps it whole over the first one, selected", () => {
    const over = draft().paste(first).select(0, first.length).paste(longer);
    expect([over.value, over.reads]).toEqual([longer, `[${longer}]`]);
    const inside = draft(`see ${first} now`)
      .select(4, 4 + first.length)
      .paste(longer);
    expect(inside.reads).toBe(`see [${longer}] now`);
  });

  it("keeps it whole over the first one on Android, which closes the selection before", () => {
    const links = new ComposerLinks();
    const shown = links.edit(at(first), at(""));
    links.select({ start: 0, end: first.length });
    links.select(at(first).selection);
    const replaced = { start: 0, end: first.length };
    expect(links.edit({ ...at(longer), replaced }, shown).value).toBe(longer);

    // The same, but the caret was put after the badge to write there.
    const next = new ComposerLinks();
    next.edit(at(first), at(""));
    next.select({ start: 0, end: first.length });
    next.select(at(first).selection);
    const typed = { start: first.length, end: first.length };
    expect(next.edit({ ...at(`${first}o`), replaced: typed }, shown).value).toBe(`${first} o`);
  });

  it("keeps it whole when the app had the draft emptied but not drawn again", () => {
    const links = new ComposerLinks();
    links.edit(at(first), at(""));
    expect(links.edit(at(longer), { value: "", selection: at(first).selection }).value).toBe(
      longer,
    );
  });

  it("adds nothing when the editor did not say where the edit was made", () => {
    const links = new ComposerLinks();
    const shown = links.edit(at(`${first} and more`), at(""));
    links.select({ start: 2, end: 2 });
    const edit = at(`${longer} and more`, longer.length);
    expect(links.edit(edit, shown)).toBe(edit);
  });
});

// The search of the docs. It answers with a part of a page, not with a page: its heading, where it
// is, and the lines that hold the answer.

import { OTHER_WORDS, PROBLEMS } from "./problems.ts";
import { allPages, HOW_YUNOO_WORKS, type Sections } from "./sections.ts";

export interface Part {
  readonly slug: string;
  /** The id of the heading, empty for the top of the page. */
  readonly id: string;
  readonly page: string;
  readonly heading: string;
  readonly text: string;
  /** The common problem this part answers. */
  readonly question?: string;
  /** Words people type that the part does not use. */
  readonly words?: string;
}

const withoutLinks = (markdown: string) => markdown.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");

/** Markdown as one line of plain text. */
function plain(markdown: string) {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    // A tag goes, except in code, where `<id>` is the text.
    .replace(/(`[^`]*`)|<\/?[a-z][^>]*>/gi, (_, code: string | undefined) => code ?? " ")
    .replace(/^\|[\s:|-]+\|$/gm, " ")
    .replace(/^\|(.*)\|\s*$/gm, (_, row: string) => {
      const cells = row.split(/(?<!\\)\|/).map((cell) => cell.trim());
      return `${cells.filter(Boolean).join(": ")}.`;
    })
    .replace(/^\s*(?:[-*]|\d+\.|>)\s+/gm, "");
  return withoutLinks(text)
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The id the site gives a heading, the same as GitHub's. */
export const headingId = (heading: string) =>
  withoutLinks(heading)
    .replace(/[`*]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

export function splitPage(slug: string, page: string, markdown: string): Part[] {
  const body = markdown
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    // The index lists the other pages: each answers for itself.
    .replace(/^## Documentation index$[\s\S]*/m, "")
    // Out of the way first: a comment in a command looks like a heading.
    .replace(/^ *```[\s\S]*?^ *```/gm, " ");
  const seen = new Map<string, number>();
  return body.split(/^(?=#{2,4} )/m).flatMap((block) => {
    const title = /^#{2,4} (.+)/.exec(block)?.[1];
    const text = plain(block.replace(/^#{1,4} .+$/m, ""));
    if (title === undefined) return [{ slug, id: "", page, heading: page, text }];
    const id = headingId(title);
    const again = seen.get(id) ?? 0;
    seen.set(id, again + 1);
    // A heading followed by a smaller one has nothing to say itself.
    if (!text) return [];
    return [{ slug, id: again ? `${id}-${again}` : id, page, heading: plain(title), text }];
  });
}

/** Every part of every page. `read` gives the Markdown of a file of docs/user. */
export function searchParts(sections: Sections, read: (file: string) => string): Part[] {
  const parts = allPages(sections).flatMap(({ slug, title, article }) =>
    splitPage(
      slug,
      article ? `${article}: ${title}` : title,
      read(slug === HOW_YUNOO_WORKS ? "README.md" : `${slug}.md`),
    ),
  );
  const known = new Map<string, Pick<Part, "question" | "words">>(
    PROBLEMS.map(({ answer, question, words }) => [answer, { question, words }]),
  );
  const others = new Map(Object.entries(OTHER_WORDS).map(([slug, words]) => [slug, { words }]));
  const found = new Set<string>();
  const result = parts.map((part) => {
    const address = part.id ? `${part.slug}#${part.id}` : part.slug;
    const extra = known.get(address) ?? others.get(address);
    if (extra) found.add(address);
    return { ...part, ...extra };
  });
  const lost = [...known.keys(), ...others.keys()].find((address) => !found.has(address));
  if (lost) throw new Error(`apps/docs/problems.ts: the docs have no "${lost}".`);
  return result;
}

const IGNORED = new Set(
  (
    "a an and are as at be by can cant cannot do does doesnt dont for from get how i if in is isnt " +
    "it its me my no not of on or so that the their them then there this to was we what when where " +
    "why will with wont you your yunoo"
  ).split(" "),
);
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/['’]/g, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];
/** "connecting", "connected" and "connection" are the same word here. */
const rootOf = (word: string) =>
  word.length > 4 ? word.replace(/(?:ions?|ings?|ed|es|s)$/, "") : word;

export function search(parts: readonly Part[], query: string, limit = 6) {
  const typed = wordsOf(query);
  const useful = typed.filter((word) => !IGNORED.has(word));
  const asked = [...new Set((useful.length > 0 ? useful : typed).map(rootOf))];
  if (asked.length === 0) return [];
  const scored = parts
    .map((part) => ({ part, score: scoreOf(part, asked) }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score);
  const best = scored[0]?.score ?? 0;
  const perPage = new Map<string, number>();
  return scored
    .filter(({ part, score }) => {
      const shown = perPage.get(part.slug) ?? 0;
      perPage.set(part.slug, shown + 1);
      return shown < 2 && score > best / 4;
    })
    .slice(0, limit)
    .map(({ part }) => ({ part, passage: passageOf(part.text, asked) }));
}

/** The words of the docs, kept from one letter typed to the next. */
const indexed = new Map<string, string[]>();

function scoreOf(part: Part, asked: readonly string[]) {
  const indexedWords = (text: string) => {
    const words = indexed.get(text) ?? wordsOf(text);
    indexed.set(text, words);
    return words;
  };
  const count = (text: string | undefined, word: string) =>
    text ? indexedWords(text).filter((entry) => entry.startsWith(word)).length : 0;
  let score = 0;
  let found = 0;
  for (const word of asked) {
    const points =
      (count(part.question, word) > 0 ? 14 : 0) +
      (count(part.words, word) > 0 ? 8 : 0) +
      (count(part.heading, word) > 0 ? (part.id ? 9 : 12) : 0) +
      (count(part.page, word) > 0 ? 6 : 0) +
      Math.min(4, 1.5 * Math.log2(1 + count(part.text, word)));
    if (points > 0) found += 1;
    score += points;
  }
  // "Memory" answers "memory" before "Memory pressure on Linux" does.
  const heading = wordsOf(part.heading).filter((word) => !IGNORED.has(word));
  if (heading.every((word) => asked.some((entry) => word.startsWith(entry)))) score += 4;
  // A part that has every word comes before one that repeats a single word.
  return score * (found / asked.length) ** 3;
}

/** The sentences that hold the most of the words asked, in pieces: `hit` marks a word found. */
function passageOf(text: string, asked: readonly string[]) {
  const isHit = (word: string) => asked.some((entry) => word.toLowerCase().startsWith(entry));
  const sentences = text.split(/(?<=[.:!?])\s+(?=[\p{Lu}\d])/u);
  const hits = sentences.map(
    (sentence) => asked.filter((word) => wordsOf(sentence).some((w) => w.startsWith(word))).length,
  );
  const from = hits.indexOf(Math.max(...hits));
  const passage = sentences.slice(from, from + 4).join(" ");
  const short = passage.length > 340 ? `${passage.slice(0, 340).replace(/\s\S*$/, "")}…` : passage;
  return short.split(/([\p{L}\p{N}]+)/u).map((piece) => ({ piece, hit: isHit(piece) }));
}

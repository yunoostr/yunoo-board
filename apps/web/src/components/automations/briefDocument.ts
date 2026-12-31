import {
  AUTOMATION_LIMITS,
  type AutomationReference,
  type AutomationValue,
} from "@yunoo/contracts";
import type { JSONContent } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";

import { splitPromptIntoComposerSegments } from "~/composer-editor-mentions";
import {
  buildDocJson,
  buildTiptapContent,
  gapBeforeBlock,
  isClosingFence,
  parseOpeningFence,
  selectionDoc,
  serializeEditorDoc,
} from "~/composer-rich-text-doc";

/** The node of an info an earlier step gives. */
export const INFO = "automationInfo";
/** The node of a link to a page: its words show, its address is kept. */
export const PAGE_LINK = "automation-link";
export const SKILL = "composer-skill";
export const MENTION = "composer-mention";

/**
 * A brief written as one text, each info of an earlier step a single character of a private range:
 * the Markdown around it reads as if it were a word.
 */
interface FlatBrief {
  readonly text: string;
  readonly references: Array<AutomationReference>;
  readonly firstCode: number;
}

const PRIVATE_RANGE = 0x10_0000;
const REFERENCES_KEPT = 1024;

/** The character that stands for an info; the same info has the same one. */
const codeOf = (
  flat: Pick<FlatBrief, "references" | "firstCode">,
  reference: AutomationReference,
) => {
  const wanted = JSON.stringify([reference.step, reference.path]);
  const found = flat.references.findIndex(
    (each) => JSON.stringify([each.step, each.path]) === wanted,
  );
  if (found !== -1) return String.fromCodePoint(flat.firstCode + found);
  flat.references.push(reference);
  return String.fromCodePoint(flat.firstCode + flat.references.length - 1);
};

/** Told by its shape: a pasted text can be longer than the contract lets a part be. */
export const isTextPart = (
  part: AutomationValue[number],
): part is Extract<AutomationValue[number], { readonly text: string }> =>
  "text" in part && typeof part.text === "string";

const flatten = (value: AutomationValue): FlatBrief => {
  const texts = value.flatMap((part) => (isTextPart(part) ? [part.text] : []));
  let firstCode = PRIVATE_RANGE;
  const isTaken = () =>
    texts.some((text) =>
      Array.from(text).some((char) => {
        const code = char.codePointAt(0)!;
        return code >= firstCode && code < firstCode + REFERENCES_KEPT;
      }),
    );
  while (isTaken()) firstCode += REFERENCES_KEPT;
  const flat = { references: new Array<AutomationReference>(), firstCode };
  const text = value
    .map((part) => (isTextPart(part) ? part.text : codeOf(flat, part.ref)))
    .join("");
  return { ...flat, text };
};

const referenceOf = (flat: FlatBrief, char: string) =>
  flat.references[char.codePointAt(0)! - flat.firstCode];

/** The text cut where the contract asks for another part, never inside a character. */
export const textParts = (text: string): AutomationValue => {
  const parts: Array<{ text: string }> = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + AUTOMATION_LIMITS.text);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end -= 1;
    parts.push({ text: text.slice(start, end) });
    start = end;
  }
  return parts;
};

const unflatten = (flat: FlatBrief, text: string): AutomationValue => {
  const parts: Array<AutomationValue[number]> = [];
  let pending = "";
  const flush = () => {
    parts.push(...textParts(pending));
    pending = "";
  };
  for (const char of text) {
    const reference = referenceOf(flat, char);
    if (reference === undefined) {
      pending += char;
      continue;
    }
    flush();
    parts.push({ ref: reference });
  }
  flush();
  return parts.every((part) => isTextPart(part) && part.text.trim() === "") ? [] : parts;
};

/** A skill as the composer reads it, or one a sentence goes on right after: `$review.` */
const SKILL_BEFORE_PUNCTUATION =
  /(^|[\s(«“"'])\$([a-z][a-z0-9]*(?:[-_:][a-z0-9]+)*)(?=[.,;:!?)»”"'…]+(?:\s|$))/g;
/** `@docs/plan.md`, which the composer leaves as text for it could name a package. */
const FILE = /(^|[\s(«“"'])@((?:[\w.~-]+\/)+[\w.-]*\.[a-zA-Z0-9]{1,8})(?=[.,;:!?)»”"'…]*(?:\s|$))/g;
const LINK = /(?<!!)\[([^[\]\n]+)\]\((https?:\/\/[^\s()]+)\)/g;

/** A file's link a sentence goes on right after, which the composer reads as text. */
const FILE_LINK_BEFORE_PUNCTUATION =
  /(?<!!)\[(?:\\.|[^[\]\n\\])+\]\([^\s()]+\)(?=[.,;:!?)»”"'…]+(?:\s|$))/g;

/** What a typed `$name` can be: a variable such as `$HOME` is text. */
const isSkillName = (name: string) => /^[a-z][a-z0-9:_-]*$/.test(name);

const skillNode = (name: string): JSONContent => ({
  type: SKILL,
  attrs: { skillName: name, skillLabel: name, skillDescription: null },
});

/** The chips the composer's reader does not know, in place of their text. */
const withChips = (flat: FlatBrief, node: JSONContent): Array<JSONContent> => {
  if (node.type === "codeBlock") return [node];
  if (node.type !== "text") {
    return [
      node.content === undefined
        ? node
        : { ...node, content: node.content.flatMap((child) => withChips(flat, child)) },
    ];
  }
  const text = node.text ?? "";
  const found: Array<{ start: number; end: number; chip: JSONContent }> = [];
  const isCode = node.marks?.some((mark) => mark.type === "code") === true;
  if (!isCode) {
    for (const match of text.matchAll(LINK)) {
      found.push({
        start: match.index,
        end: match.index + match[0].length,
        chip: { type: PAGE_LINK, attrs: { label: match[1], url: match[2], source: match[0] } },
      });
    }
    for (const match of text.matchAll(FILE_LINK_BEFORE_PUNCTUATION)) {
      const [link] = splitPromptIntoComposerSegments(match[0]);
      if (link?.type !== "mention" || link.source !== match[0]) continue;
      const chip = { type: MENTION, attrs: { path: link.path, source: link.source } };
      found.push({ start: match.index, end: match.index + match[0].length, chip });
    }
    for (const match of text.matchAll(SKILL_BEFORE_PUNCTUATION)) {
      const start = match.index + match[1]!.length;
      found.push({ start, end: match.index + match[0].length, chip: skillNode(match[2]!) });
    }
    for (const match of text.matchAll(FILE)) {
      const start = match.index + match[1]!.length;
      const source = `@${match[2]!}`;
      const chip = { type: MENTION, attrs: { path: match[2]!, source } };
      found.push({ start, end: start + source.length, chip });
    }
  }
  for (const match of text.matchAll(/[\u{100000}-\u{10FFFD}]/gu)) {
    const reference = referenceOf(flat, match[0]);
    if (reference === undefined) continue;
    found.push({
      start: match.index,
      end: match.index + match[0].length,
      chip: { type: INFO, attrs: { step: reference.step, path: [...reference.path] } },
    });
  }
  const pieces: Array<JSONContent> = [];
  let at = 0;
  const addText = (piece: string) => {
    if (piece !== "") pieces.push({ ...node, text: piece });
  };
  for (const each of found.toSorted((left, right) => left.start - right.start)) {
    if (each.start < at) continue;
    addText(text.slice(at, each.start));
    pieces.push({ ...each.chip, ...(node.marks === undefined ? {} : { marks: node.marks }) });
    at = each.end;
  }
  addText(text.slice(at));
  return pieces;
};

const skillMetaOf = (name: string) =>
  isSkillName(name) ? { label: name, description: null } : null;

/** A chip of the chat that a brief does not have, a citation for one, as the text it stands for. */
const known = (schema: Schema, node: JSONContent): JSONContent =>
  node.type !== undefined && schema.nodes[node.type] === undefined
    ? {
        type: "text",
        text: String(node.attrs?.source ?? ""),
        ...(node.marks === undefined ? {} : { marks: node.marks }),
      }
    : node.content === undefined
      ? node
      : { ...node, content: node.content.map((child) => known(schema, child)) };

const blocksOf = (schema: Schema, text: string): Array<JSONContent> =>
  (buildDocJson(text, skillMetaOf).content as Array<JSONContent>).map((node) =>
    known(schema, node),
  );

const rawLines = (text: string): Array<JSONContent> =>
  text.split("\n").map((line) => ({
    type: "paragraph",
    ...(line === "" ? {} : { content: [{ type: "text", text: line }] }),
  }));

const isEmptyParagraph = (block: ProseMirrorNode | undefined) =>
  block?.type.name === "paragraph" && block.content.size === 0;

const isListOrQuote = (block: ProseMirrorNode | undefined) =>
  block !== undefined &&
  ["bulletList", "orderedList", "taskList", "blockquote"].includes(block.type.name);

/** How many lines of the source, from `lines[at]`, the block was read from. */
const linesRead = (block: ProseMirrorNode, lines: ReadonlyArray<string>, at: number): number => {
  if (block.type.name === "codeBlock") {
    const opening = parseOpeningFence(lines[at] ?? "");
    if (opening === null) return Number.NaN;
    const close = lines.findIndex(
      (line, index) => index > at && isClosingFence(line, opening.fence),
    );
    return (close === -1 ? lines.length : close + 1) - at;
  }
  if (block.isTextblock) return block.textContent.split("\n").length;
  if (block.type.name === "horizontalRule") return 1;
  return block.children.reduce((sum, child) => sum + linesRead(child, lines, at), 0);
};

/** What a brief was when it opened, for what is not touched to be written back as it was. */
export interface OpenedBrief {
  readonly value: AutomationValue;
  readonly flat: FlatBrief;
  /** The blocks the format writes another way, by what it writes: what their author wrote. */
  readonly kept: ReadonlyMap<string, string>;
}

/** One block as the format writes it. */
const written = new WeakMap<ProseMirrorNode, WeakMap<FlatBrief, readonly [string, string]>>();

const writeBlock = (flat: FlatBrief, block: ProseMirrorNode, isLast: boolean): string => {
  const known = written.get(block)?.get(flat);
  if (known !== undefined) return known[isLast ? 1 : 0];
  const { nodes, topNodeType } = block.type.schema;
  const write = (doc: ProseMirrorNode) => {
    const map = serializeEditorDoc(doc);
    let text = map.value;
    for (const run of map.runs.toReversed()) {
      if (run.nodeName !== INFO) continue;
      const info = doc.nodeAt(run.pmPos);
      if (info === null) continue;
      const at = run.mdStart + run.openLen;
      const reference = { step: String(info.attrs.step), path: info.attrs.path as Array<string> };
      text = text.slice(0, at) + codeOf(flat, reference) + text.slice(at);
    }
    return text;
  };
  const last = write(topNodeType.create(null, block));
  // A fence left open closes once something follows it.
  const followed =
    block.type.name === "codeBlock"
      ? write(topNodeType.create(null, [block, nodes.paragraph!.create()])).slice(0, -1)
      : last;
  const both = [followed, last] as const;
  const byFlat = written.get(block) ?? new WeakMap();
  byFlat.set(flat, both);
  written.set(block, byFlat);
  return both[isLast ? 1 : 0];
};

const gapAt = (doc: ProseMirrorNode, index: number): string => {
  const { gap } = doc.child(index).attrs;
  return index > 0 && typeof gap === "string" ? gap : gapBeforeBlock(doc, index);
};

const writeFlat = (doc: ProseMirrorNode, brief: Pick<OpenedBrief, "flat" | "kept">): string =>
  doc.children
    .map((block, index) => {
      const text = writeBlock(brief.flat, block, index === doc.childCount - 1);
      return (index === 0 ? "" : gapAt(doc, index)) + (brief.kept.get(text) ?? text);
    })
    .join("");

interface ReadBlock {
  readonly blocks: ReadonlyArray<ProseMirrorNode>;
  /** What came before it in the source, when it is not what the format puts there. */
  readonly gap: string;
}

/** Each block with what it was read from; null when the source cannot be followed line by line. */
const readBlocks = (schema: Schema, flat: FlatBrief) => {
  const { text } = flat;
  const doc = schema.nodeFromJSON({ type: "doc", content: blocksOf(schema, text) });
  const lines = text.split("\n");
  const kept = new Map<string, string>();
  const read: Array<ReadBlock> = [];
  let at = 0;
  for (const [index, block] of doc.children.entries()) {
    const previous = index === 0 ? undefined : doc.child(index - 1);
    let gap = index === 0 ? "" : "\n";
    // The line the format opens under a rule that ends the text is not in the source.
    if (at === lines.length && index === doc.childCount - 1 && isEmptyParagraph(block)) {
      read.push({ blocks: [block], gap: "" });
      break;
    }
    if (isListOrQuote(previous)) {
      let blank = 0;
      while (lines[at + blank] === "") blank += 1;
      let empty = 0;
      while (isEmptyParagraph(doc.maybeChild(index + empty) ?? undefined)) empty += 1;
      if (blank === empty + 1) {
        gap = "\n\n";
        at += 1;
      }
    }
    const count = linesRead(block, lines, at);
    if (!(at + count <= lines.length)) return null;
    const source = lines.slice(at, at + count).join("\n");
    at += count;
    // An info has no place in a block of code: its lines show as they are written.
    const isRaw =
      block.type.name === "codeBlock" &&
      Array.from(source).some((char) => referenceOf(flat, char) !== undefined);
    const shown = (isRaw ? rawLines(source) : [block.toJSON() as JSONContent])
      .flatMap((json) => withChips(flat, json))
      .map((json) => schema.nodeFromJSON(json));
    read.push({ blocks: shown, gap });
    if (isRaw) continue;
    const isLast = index === doc.childCount - 1;
    const now = writeBlock(flat, shown[0]!, isLast);
    if (now === source) continue;
    // The same text once written by the format, or the block was not read from these lines.
    const again = schema.nodeFromJSON({
      type: "doc",
      content: blocksOf(schema, source).flatMap((json) => withChips(flat, json)),
    });
    if (writeFlat(again, { flat, kept: new Map() }) !== now) return null;
    kept.set(now, source);
  }
  return at === lines.length ? { read, kept } : null;
};

/** The brief as a document whose text is, to the character, the one that was saved. */
export const openBrief = (
  schema: Schema,
  value: AutomationValue,
): { readonly doc: ProseMirrorNode; readonly opened: OpenedBrief } => {
  const flat = flatten(value);
  const { nodes, topNodeType } = schema;
  const followed = readBlocks(schema, flat);
  if (followed !== null) {
    const bare = followed.read.flatMap(({ blocks, gap }) =>
      blocks.map((block, index) => ({ block, gap: index === 0 ? gap : "\n" })),
    );
    const plain = topNodeType.create(
      null,
      bare.map(({ block }) => block),
    );
    const doc = topNodeType.create(
      null,
      bare.map(({ block, gap }, index) =>
        gap === gapBeforeBlock(plain, index)
          ? block
          : block.type.create({ ...block.attrs, gap }, block.content, block.marks),
      ),
    );
    const opened = { value, flat, kept: followed.kept };
    if (writeFlat(doc, opened) === flat.text) return { doc, opened };
  }
  // What the format cannot give back whole shows as it is written, line by line.
  const lines = rawLines(flat.text)
    .flatMap((json) => withChips(flat, json))
    .map((json) => schema.nodeFromJSON(json));
  return {
    doc: topNodeType.create(
      null,
      Fragment.from(lines.length === 0 ? nodes.paragraph!.create() : lines),
    ),
    opened: { value, flat, kept: new Map() },
  };
};

/** The opened brief, or null when it cannot be shown whole: it is then written as plain text. */
export const openWhole = (schema: Schema, value: AutomationValue) => {
  try {
    const brief = openBrief(schema, value);
    return writeFlat(brief.doc, brief.opened) === brief.opened.flat.text ? brief : null;
  } catch {
    return null;
  }
};

/** The brief to save. Nothing changed gives back the very value that was opened. */
export const writeBrief = (doc: ProseMirrorNode, opened: OpenedBrief): AutomationValue => {
  const text = writeFlat(doc, opened);
  return text === opened.flat.text ? opened.value : unflatten(opened.flat, text);
};

/** What is selected of a brief, infos included. */
export const copyBrief = (
  doc: ProseMirrorNode,
  opened: OpenedBrief,
  from: number,
  to: number,
): AutomationValue => unflatten(opened.flat, writeFlat(selectionDoc(doc, from, to), opened));

/** Text put in a brief, as the blocks it reads as; in a list or a quote, as lines of it. */
export const briefBlocks = (
  schema: Schema,
  value: AutomationValue,
  isNested = false,
): ReadonlyArray<ProseMirrorNode> => {
  const flat = flatten(value);
  const blocks = isNested
    ? (
        buildTiptapContent(flat.text, skillMetaOf, {
          blocks: false,
          underscoreEmphasis: false,
        }) as Array<JSONContent>
      ).map((node) => known(schema, node))
    : blocksOf(schema, flat.text);
  return blocks.flatMap((json) => withChips(flat, json)).map((json) => schema.nodeFromJSON(json));
};

/** Two briefs of the same text and infos, however their text is cut in parts. */
export const isSameBrief = (left: AutomationValue, right: AutomationValue): boolean =>
  left === right || briefKey(left) === briefKey(right);

const briefKey = (value: AutomationValue): string => {
  const { references, text } = flatten(value);
  return JSON.stringify([text, references.map(({ step, path }) => [step, path])]);
};

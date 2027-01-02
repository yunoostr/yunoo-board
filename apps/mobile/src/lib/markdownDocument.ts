import type { Root, RootContent } from "mdast";
import { unified, type Processor } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { remarkKeepWindowsProsePaths } from "@yunoo/shared/markdownWindowsPaths";
import {
  isBareLink,
  remarkEndAutolinksAtScriptPunctuation,
} from "@yunoo/shared/markdownScriptPunctuationAutolinks";
import {
  absoluteFilePathMatches,
  inlineCodeFilePathCandidate,
  parseMarkdownFileLink,
} from "@yunoo/shared/markdownLinks";
import { isWindowsAbsolutePath } from "@yunoo/shared/path";
import { markdownMathRanges } from "@yunoo/shared/markdownMath";
import { createMarkdownBlockFold } from "@yunoo/shared/markdownStreamBlocks";
import { hasRightToLeftLetter, textDirection } from "@yunoo/shared/textDirection";

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkKeepWindowsProsePaths);
export type MarkdownNode = Root | RootContent;

// A message usually reaches native unchanged by the HTML pass, so the file link pass after it
// would parse the same text again (~20 ms for a long reply on Android). These passes only read
// the tree; parseMarkdownDocument hands its tree out, so it parses its own.
let lastParse: { readonly markdown: string; readonly root: Root } | null = null;
function parse(markdown: string): Root {
  if (lastParse?.markdown !== markdown) lastParse = { markdown, root: parser.parse(markdown) };
  return lastParse.root;
}

interface MarkdownEdit {
  readonly start: number;
  readonly end: number;
  readonly content: string;
}

/** remark-parse omits one initial BOM from its source offsets, so they index the text after it. */
export function splitLeadingBom(markdown: string): readonly [bom: string, source: string] {
  return markdown.startsWith("\uFEFF") ? ["\uFEFF", markdown.slice(1)] : ["", markdown];
}

function applyMarkdownEdits(markdown: string, edits: MarkdownEdit[]): string {
  if (edits.length === 0) return markdown;
  const [bom, source] = splitLeadingBom(markdown);
  const parts: string[] = [bom];
  let offset = 0;
  // AST traversal emits disjoint edits in source order.
  for (const edit of edits) {
    parts.push(source.slice(offset, edit.start), edit.content);
    offset = edit.end;
  }
  parts.push(source.slice(offset));
  return parts.join("");
}

function decodeCodePoint(codePoint: number, entity: string): string {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
    return entity;
  }
  return String.fromCodePoint(codePoint);
}

export function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|amp|apos|gt|lt|nbsp|quot);/gi,
    (entity, decimal: string | undefined, hexadecimal: string | undefined) => {
      if (decimal) {
        return decodeCodePoint(Number.parseInt(decimal, 10), entity);
      }
      if (hexadecimal) {
        return decodeCodePoint(Number.parseInt(hexadecimal, 16), entity);
      }
      switch (entity.toLowerCase()) {
        case "&amp;":
          return "&";
        case "&apos;":
          return "'";
        case "&gt;":
          return ">";
        case "&lt;":
          return "<";
        case "&nbsp;":
          return "\u00a0";
        case "&quot;":
          return '"';
        default:
          return entity;
      }
    },
  );
}

const HTML_TAG = /<!--[\s\S]*?-->|<\/?[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi;

function attribute(tag: string, name: string): string | null {
  const attributes = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const match of tag.matchAll(attributes)) {
    if (match[1]?.toLowerCase() === name) {
      return decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? "");
    }
  }
  return null;
}

function markdownDestination(url: string): string {
  const normalized = url.replace(/[\r\n]/g, "");
  const escaped = normalized.replace(/&/g, isWindowsAbsolutePath(normalized) ? "&amp;" : "\\&");
  return `<${escaped.replace(/</g, "%3C").replace(/>/g, "%3E").replace(/\|/g, "%7C")}>`;
}

const ANCHOR_TAG = /^<\/?a[\s/>]/i;

/** Replacements for the anchor tags still ahead, and how many emitted links are open. */
type AnchorState = { readonly pending: string[]; open: number };

// Code spans keep their text; an odd trailing backslash would escape the closing "]".
function escapeLinkLabel(text: string): string {
  return text
    .replace(/(`+)[\s\S]*?\1|\\*[[\]]/g, (match) =>
      match.startsWith("`") || match.length % 2 === 0
        ? match
        : `${match.slice(0, -1)}\\${match.slice(-1)}`,
    )
    .replace(/\\+$/, (slashes) => (slashes.length % 2 ? `${slashes}\\` : slashes));
}

// An unescaped "!" before the inserted "[" would turn the link into an image.
function bangBefore(text: string, index: number): boolean {
  if (text[index - 1] !== "!") return false;
  let backslashes = 0;
  while (text[index - 2 - backslashes] === "\\") backslashes += 1;
  return backslashes % 2 === 0;
}

/**
 * Pairs `<a>` tags in order. Only a closed anchor with an http(s) or mailto href becomes a
 * Markdown link; any other anchor keeps its text unlinked.
 */
function anchorMarkdown(tags: readonly string[]): AnchorState {
  const replacements = tags.map(() => "");
  const open: Array<{ index: number; href: string | undefined }> = [];
  tags.forEach((tag, index) => {
    if (tag[1] !== "/") {
      const href = attribute(tag, "href")?.trim();
      open.push({ index, href: href && /^(?:https?|mailto):/i.test(href) ? href : undefined });
      return;
    }
    const opening = open.pop();
    if (!opening?.href) return;
    replacements[opening.index] = "[";
    replacements[index] = `](${markdownDestination(opening.href)})`;
  });
  return { pending: replacements, open: 0 };
}

const REST_OF_LINE_BLANK = /[^\S\r\n]*(?:\r|\n|$)/y;
const BACKTICK_FENCE_INFO = /[^`\r\n]*(?:\r|\n|$)/y;

function isLineStart(content: string, index: number): boolean {
  let pos = index;
  while (pos > 0 && content[pos - 1] === " " && index - pos < 3) pos -= 1;
  return pos === 0 || content[pos - 1] === "\n" || content[pos - 1] === "\r";
}

function isEscaped(content: string, index: number): boolean {
  let backslashes = 0;
  while (content[index - 1 - backslashes] === "\\") backslashes += 1;
  return backslashes % 2 === 1;
}

function isFenceOpening(content: string, opening: RegExpExecArray): boolean {
  if (opening[0].length < 3 || !isLineStart(content, opening.index)) return false;
  if (opening[0][0] === "~") return true;
  BACKTICK_FENCE_INFO.lastIndex = opening.index + opening[0].length;
  return BACKTICK_FENCE_INFO.test(content);
}

export function markdownHtmlTags(content: string): RegExpExecArray[] {
  // An HTML block such as <details> can also contain Markdown fences and code spans.
  const codeRanges: Array<{ start: number; end: number }> = [];
  const tags = [...content.matchAll(HTML_TAG)];
  const delimiters = [...content.matchAll(/`+|~{3,}/g)];
  let tagIndex = 0;
  let lastCodeEnd = 0;
  for (let index = 0; index < delimiters.length; index += 1) {
    const opening = delimiters[index]!;
    while (
      tags[tagIndex] &&
      (tags[tagIndex]!.index + tags[tagIndex]![0].length <= opening.index ||
        tags[tagIndex]!.index < lastCodeEnd)
    ) {
      tagIndex += 1;
    }
    if (tags[tagIndex] && opening.index >= tags[tagIndex]!.index) continue;
    const fenced = isFenceOpening(content, opening);
    if (opening[0][0] === "~" && !fenced) continue;
    const escaped = !fenced && isEscaped(content, opening.index);
    const opener = escaped ? opening[0].slice(1) : opening[0];
    if (!opener) continue;
    const openerStart = opening.index + (escaped ? 1 : 0);
    let closingIndex = -1;
    for (let candidate = index + 1; candidate < delimiters.length; candidate += 1) {
      const closing = delimiters[candidate]!;
      if (!fenced && isFenceOpening(content, closing)) break;
      if (!fenced && closing[0] === opener) {
        closingIndex = candidate;
        break;
      }
      if (!fenced || closing[0][0] !== opener[0] || closing[0].length < opener.length) continue;
      REST_OF_LINE_BLANK.lastIndex = closing.index + closing[0].length;
      if (isLineStart(content, closing.index) && REST_OF_LINE_BLANK.test(content)) {
        closingIndex = candidate;
        break;
      }
    }
    if (closingIndex === -1) {
      if (!fenced) continue;
      // An unclosed fence runs to the end of the content, so no later opener matters.
      codeRanges.push({ start: opening.index, end: content.length });
      break;
    }
    const closing = delimiters[closingIndex]!;
    lastCodeEnd = closing.index + closing[0].length;
    codeRanges.push({ start: openerStart, end: lastCodeEnd });
    index = closingIndex;
  }
  return tags.filter(
    (tag) => !codeRanges.some((range) => tag.index >= range.start && tag.index < range.end),
  );
}

/**
 * Called only for parsed HTML nodes, so Markdown code examples keep their literal tags.
 * `anchors` is shared across sibling inline HTML nodes because each of those carries a single tag.
 */
export function markdownHtmlContent(
  content: string,
  options: { readonly anchors?: AnchorState; readonly inTableCell?: boolean } = {},
): string {
  const tags = markdownHtmlTags(content);
  const anchors =
    options.anchors ??
    anchorMarkdown(tags.map((tag) => tag[0]).filter((tag) => ANCHOR_TAG.test(tag)));
  let result = "";
  let end = 0;
  for (const match of tags) {
    const text = content.slice(end, match.index);
    result += anchors.open > 0 ? escapeLinkLabel(text) : text;
    const replacement = htmlTagMarkdown(match[0], anchors, options);
    if (replacement === "[" && bangBefore(result, result.length))
      result = `${result.slice(0, -1)}\\!`;
    result +=
      anchors.open > 0 && /[\s[]/.test(result.at(-1) ?? "")
        ? replacement.replace(/^ /, "")
        : replacement;
    end = match.index + match[0].length;
  }
  const text = content.slice(end);
  return result + (anchors.open > 0 ? escapeLinkLabel(text) : text);
}

function htmlTagMarkdown(
  tag: string,
  anchors: AnchorState,
  options: { readonly inTableCell?: boolean },
): string {
  if (tag.startsWith("<!--")) return "";
  if (ANCHOR_TAG.test(tag)) {
    const replacement = anchors.pending.shift() ?? "";
    if (replacement === "[") anchors.open += 1;
    else if (replacement) anchors.open -= 1;
    return replacement;
  }
  if (/^<img\b/i.test(tag)) {
    const src = attribute(tag, "src");
    if (!src) return "";
    const alt = (attribute(tag, "alt") ?? "").replace(/[\\[\]&]/g, "\\$&");
    return `![${alt}](${markdownDestination(src)})`;
  }
  // A raw newline would end the table row; both parsers decode this reference to one inside the cell.
  const cellBreak = "&#10;";
  // A blank line inside an open link label would end the paragraph before its "]".
  const blockBreak = anchors.open > 0 ? " " : options.inTableCell ? cellBreak : "\n\n";
  if (/^<summary\b/i.test(tag)) return `${blockBreak}**`;
  if (/^<\/summary\s*>/i.test(tag)) return `**${blockBreak}`;
  if (/^<br\b/i.test(tag)) return options.inTableCell ? cellBreak : "  \n";
  if (/^<\/?(?:p|div|details)\b/i.test(tag)) return blockBreak;
  return "";
}

const MAY_HOLD_HTML = /<(?:!--|\/?[a-z])/i;

/** Whether `markdownWithHtml` has raw HTML to rewrite: a tag or comment outside code. */
export function markdownHasHtml(markdown: string): boolean {
  if (!MAY_HOLD_HTML.test(markdown)) return false;
  const holdsHtml = (node: MarkdownNode): boolean =>
    node.type === "html" || ("children" in node && node.children.some(holdsHtml));
  return holdsHtml(parse(markdown));
}

export function markdownWithHtml(markdown: string): string {
  if (!MAY_HOLD_HTML.test(markdown)) return markdown;
  const [, source] = splitLeadingBom(markdown);
  const edits: Array<{ start: number; end: number; content: string }> = [];
  const visit = (node: MarkdownNode, inTableCell: boolean, inLink: boolean) => {
    if (!("children" in node)) return;
    inTableCell ||= node.type === "tableCell";
    const children: readonly MarkdownNode[] = node.children;
    // Inline HTML arrives one tag per node, so anchors pair across phrasing siblings.
    const anchors =
      node.type === "root" || node.type === "blockquote" || node.type === "listItem"
        ? undefined
        : anchorMarkdown(
            children.flatMap((child) =>
              child.type === "html"
                ? markdownHtmlTags(child.value)
                    .map((tag) => tag[0])
                    .filter((tag) => ANCHOR_TAG.test(tag))
                : [],
            ),
          );
    for (const child of children) {
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      const linkLabel = inLink || (anchors?.open ?? 0) > 0;
      if (child.type === "text") {
        if (linkLabel && start !== undefined && end !== undefined) {
          const content = escapeLinkLabel(source.slice(start, end));
          if (content !== source.slice(start, end)) edits.push({ start, end, content });
        }
        continue;
      }
      if (child.type !== "html") {
        visit(child, inTableCell, linkLabel);
        continue;
      }
      const content = markdownHtmlContent(child.value, { anchors, inTableCell });
      if (start === undefined || end === undefined) continue;
      // Text before an outermost link is never edited, so this edit cannot overlap another.
      if (content.startsWith("[") && !linkLabel && bangBefore(source, start))
        edits.push({ start: start - 1, end: start, content: "\\!" });
      edits.push({ start, end, content });
    }
  };
  visit(parse(markdown), false, false);
  return applyMarkdownEdits(markdown, edits);
}

/** Reference definitions as authored, one line each, so a Windows destination keeps its backslashes. */
export function markdownReferenceDefinitions(markdown: string): string[] {
  if (!markdown.includes("]:")) return [];
  // Flattened as the renderer does it: a raw HTML block hides the definitions inside it.
  const flattened = markdownWithHtml(markdown);
  const [, source] = splitLeadingBom(flattened);
  const definitions: string[] = [];
  const visit = (node: MarkdownNode, quotes: number) => {
    if (node.type === "definition") {
      // A wrapped definition drops its indent and the enclosing quotes' markers, not a literal ">".
      const wrap = new RegExp(`(?:\\r\\n|\\r|\\n)(?:[ \\t]*>){0,${quotes}}[ \\t]*`, "g");
      definitions.push(
        source.slice(node.position?.start.offset, node.position?.end.offset).replace(wrap, " "),
      );
    }
    if (!("children" in node)) return;
    for (const child of node.children) visit(child, quotes + (node.type === "blockquote" ? 1 : 0));
  };
  visit(parse(flattened), 0);
  return definitions;
}

/**
 * A reply split into folds and cards renders each fragment as its own document, so each one
 * carries the reply's definitions. The first definition of a label wins, so the fragment's own
 * lead: the renderer then prefers them by its own label matching, with none reimplemented here.
 */
export function withReferenceDefinitions(
  fragment: string,
  replyDefinitions: ReadonlyArray<string>,
): string {
  if (replyDefinitions.length === 0 || !fragment.includes("[")) return fragment;
  const definitions = new Set([...markdownReferenceDefinitions(fragment), ...replyDefinitions]);
  return `${[...definitions].join("\n")}\n\n${fragment}`;
}

// Start only at the beginning of a backtick run to avoid retrying every suffix.
const INLINE_CODE_SPAN = /(?<!`)`+([^`]+)(?=`)/g;
const INLINE_CODE_LINE_ENDING = /\r\n|[\r\n]/g;
const INLINE_CODE_SOURCE_CONTINUATION = /(?:\r\n|[\r\n])(?:[ \t]*>[ \t]?)*/g;

// The native regex stops at whitespace; the shared classifier decides paths with spaces.
function isInlineCodeFileLink(code: string, fileLink: RegExp): boolean {
  return fileLink.test(code) || (/\s/.test(code) && inlineCodeFilePathCandidate(code) !== null);
}

/**
 * Whether inline code and prose may hold file paths to link. Each is one check of the whole text
 * that decides for all of it, so text prepared in pieces passes every piece the document's.
 */
export interface FileLinkChecks {
  readonly inlineCode: boolean;
  readonly prose: boolean;
}

/** `markdown` is as `markdownForNativeParsing` returns it. */
export function fileLinkChecks(markdown: string, fileLink: RegExp): FileLinkChecks {
  let inlineCode = false;
  for (const [, code] of markdown.matchAll(INLINE_CODE_SPAN)) {
    if (
      isInlineCodeFileLink(code!.replace(INLINE_CODE_SOURCE_CONTINUATION, " ").trim(), fileLink)
    ) {
      inlineCode = true;
      break;
    }
  }
  return { inlineCode, prose: absoluteFilePathMatches(markdown).length > 0 };
}

export function markdownWithInlineFileLinks(
  markdown: string,
  fileLink: RegExp | undefined,
  documentChecks?: FileLinkChecks,
): string {
  return transformNativeMarkdown(markdown, fileLink, false, documentChecks);
}

function transformNativeMarkdown(
  markdown: string,
  fileLink: RegExp | undefined,
  tableBreaks: boolean,
  documentChecks?: FileLinkChecks,
): string {
  const breakTables = tableBreaks && mayHaveTableUnderText(markdown);
  const checks = fileLink ? fileLinkChecks(markdown, fileLink) : undefined;
  const linkFiles =
    checks !== undefined && (checks.inlineCode || documentChecks?.inlineCode === true);
  const linkProseFiles = checks !== undefined && (checks.prose || documentChecks?.prose === true);
  // The document's checks also reach blocks without the backtick inline code needs, or the
  // separator `absoluteFilePathMatches` needs.
  const mayLinkFiles =
    (linkFiles && markdown.includes("`")) || (linkProseFiles && markdown.includes("/"));
  if (!mayLinkFiles && !breakTables) return markdown;
  const [, source] = splitLeadingBom(markdown);
  const edits: MarkdownEdit[] = [];
  const fileEdits: MarkdownEdit[] = [];
  let rewritesPipe = false;
  const visit = (node: MarkdownNode) => {
    if (linkFiles && node.type === "inlineCode") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      const code = node.value.replace(INLINE_CODE_LINE_ENDING, " ");
      const escaped = code.replace(/[\\[\]&|]/g, "\\$&");
      if (
        start !== undefined &&
        end !== undefined &&
        fileLink !== undefined &&
        isInlineCodeFileLink(code, fileLink) &&
        parseMarkdownFileLink(code) !== null &&
        !/[<>]/.test(code)
      ) {
        const edit = {
          start,
          end,
          content: `[${escaped}](<${escaped}>)`,
        };
        edits.push(edit);
        fileEdits.push(edit);
        if (code.includes("|")) rewritesPipe = true;
      }
    } else if (
      linkProseFiles &&
      node.type === "text" &&
      node.position?.start.offset !== undefined
    ) {
      const start = node.position.start.offset;
      const raw = source.slice(start, node.position.end.offset);
      for (const { index, path } of absoluteFilePathMatches(raw)) {
        // Source offsets stay valid for paths whose own text needs no Markdown decoding.
        if (raw !== node.value && /[\\&]/.test(path)) continue;
        const escaped = path.replace(/[\\[\]&]/g, "\\$&");
        const edit = {
          start: start + index,
          end: start + index + path.length,
          content: `[${escaped}](<${escaped}>)`,
        };
        edits.push(edit);
        fileEdits.push(edit);
      }
    } else if (node.type !== "link" && node.type !== "linkReference" && "children" in node)
      node.children.forEach((child, index) => {
        const previous = node.children[index - 1];
        const start = child.position?.start;
        if (
          breakTables &&
          child.type === "table" &&
          previous?.type === "paragraph" &&
          start?.offset !== undefined &&
          previous.position?.end.line === start.line - 1
        ) {
          let lineStart = start.offset;
          while (lineStart > 0 && !/[\r\n]/.test(source[lineStart - 1]!)) lineStart -= 1;
          // Replace only the container prefix, leaving cell edits disjoint from the table break.
          const [, header = "", , ending = "\n", markers = ""] =
            /^([ \t>]*)([^\r\n]*)(\r\n|\r|\n)([ \t>]*)/.exec(source.slice(lineStart)) ?? [];
          edits.push({
            start: lineStart,
            end: lineStart + header.length,
            content: `${markers.trimEnd()}${ending}${markers}`,
          });
        }
        visit(child);
      });
  };
  visit(parse(markdown));
  // Rewritten pipes can change table structure, so preserve the original pass ordering.
  if (breakTables && rewritesPipe)
    return markdownWithTableBreaks(applyMarkdownEdits(markdown, fileEdits));
  return applyMarkdownEdits(markdown, edits);
}

// A delimiter row such as `|---|:--:|`, possibly inside a blockquote or list item.
function isTableDelimiterRow(line: string): boolean {
  if (!line.includes("-")) return false;
  const row = line.replace(/^[ \t>]+/, "").trim();
  return row
    .replace(/^\||\|$/g, "")
    .split("|")
    .every((cell) => /^:?-+:?$/.test(cell.trim()));
}

function mayHaveTableUnderText(markdown: string): boolean {
  if (!markdown.includes("|")) return false;
  const lines = markdown.split(/\r\n|\r|\n/);
  for (let index = 2; index < lines.length; index += 1) {
    if (isTableDelimiterRow(lines[index]!) && /[^\s>]/.test(lines[index - 2]!)) return true;
  }
  return false;
}

/** md4c starts tables only at paragraph starts; insert breaks to match GFM. */
export function markdownWithTableBreaks(markdown: string): string {
  return transformNativeMarkdown(markdown, undefined, true);
}

// `>` covers a destination continued on a blockquote line.
const WINDOWS_DESTINATION = /\](?:\(|:)[\s>]*<?(?:[A-Za-z]:[\\/]|\\\\)/;

interface DestinationToken {
  readonly start: { readonly offset: number };
  readonly end: { readonly offset: number };
}

/**
 * Markdown reads `C:\work\.yunoo` as `C:\work.yunoo`. Web keeps authored Windows destinations
 * literally (see `remarkKeepWindowsPaths` in shared), so escape their backslashes to give
 * both parsers here the same path.
 * Expects authored Markdown: already escaped output would be escaped twice.
 */
function markdownWithWindowsPathDestinations(markdown: string): string {
  // Skips the extra parse for the common message that has no Windows destination.
  if (!WINDOWS_DESTINATION.test(markdown)) return markdown;
  const [, source] = splitLeadingBom(markdown);
  const edits: MarkdownEdit[] = [];
  function record(
    this: { resume(): string; sliceSerialize(token: DestinationToken): string },
    token: DestinationToken,
  ) {
    this.resume();
    const authored = this.sliceSerialize(token);
    if (!isWindowsAbsolutePath(authored) || !authored.includes("\\") || /[<>]/.test(authored))
      return;
    const start = token.start.offset;
    const end = token.end.offset;
    const escaped = authored.replaceAll("\\", "\\\\");
    // A bare destination ends at an unescaped `)`, so wrap it to keep `\)` inside.
    const angled = source[start - 1] === "<";
    edits.push({ start, end, content: angled ? escaped : `<${escaped}>` });
  }
  unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(function (this: Processor) {
      (this.data().fromMarkdownExtensions ??= []).push({
        exit: { resourceDestinationString: record, definitionDestinationString: record },
      });
    })
    .parse(markdown);
  return applyMarkdownEdits(markdown, edits);
}

// Only a bare image paragraph gets a native image slot; a linked one would draw full width.
const isImage = (node: MarkdownNode) => node.type === "image" || node.type === "imageReference";
const isSpace = (node: MarkdownNode) =>
  node.type === "break" || (node.type === "text" && node.value.trim() === "");

/**
 * Native Markdown sizes an image as a block only when it starts its paragraph. These are the
 * images web puts on their own line: one alone on its source line, and the images that end a
 * paragraph after its text, like a screenshot after its caption. A row of those can't sit side
 * by side natively, so each gets its own paragraph.
 */
function markdownWithImageParagraphs(markdown: string): string {
  if (!markdown.includes("![")) return markdown;
  const [, source] = splitLeadingBom(markdown);
  const edits = new Map<number, MarkdownEdit>();
  const split = (start: number, gap: string) => {
    const ending = /\r\n?|\n/.exec(gap)?.[0] ?? "\n";
    edits.set(start, { start, end: start + gap.length, content: ending.repeat(2) });
  };
  for (const block of parse(markdown).children) {
    const blockStart = block.position?.start.offset;
    const blockEnd = block.position?.end.offset;
    if (block.type !== "paragraph" || blockStart === undefined || blockEnd === undefined) continue;
    let trailingStart: number | undefined;
    for (let index = block.children.length - 1; index >= 0; index--) {
      const child = block.children[index]!;
      if (isImage(child)) trailingStart = index;
      else if (!isSpace(child)) break;
    }
    block.children.forEach((child, index) => {
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      if (!isImage(child) || start === undefined || end === undefined) return;
      const before = source.slice(blockStart, start);
      const after = source.slice(end, blockEnd);
      const ownsLine = /(?:^|\r|\n)[ \t]*$/.test(before) && /^[ \t]*\\?(?:\r\n?|\n|$)/.test(after);
      if (before.trim() && (ownsLine || (trailingStart !== undefined && index >= trailingStart))) {
        const gap = /[ \t]*(?:\\?(?:\r\n?|\n)[ \t]*)?$/.exec(before)![0];
        split(start - gap.length, gap);
      }
      if (ownsLine && after.trim()) split(end, /^[ \t]*\\?(?:\r\n?|\n)[ \t]*/.exec(after)![0]);
    });
  }
  return applyMarkdownEdits(
    markdown,
    [...edits.values()].sort((a, b) => a.start - b.start),
  );
}

// HTML wrappers can expose Markdown that wasn't in the first AST, so normalize them first.
function normalizedMarkdown(markdown: string): string {
  return markdownWithWindowsPathDestinations(markdownWithHtml(markdown));
}

const autolinkParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkKeepWindowsProsePaths)
  .use(remarkEndAutolinksAtScriptPunctuation);

// md4c links a bare URL only between whitespace and ASCII punctuation; ASCII neighbors it already handles.
const blocksNativeAutolink = (text: string | undefined) =>
  text !== undefined && /[^\0-\x7f\s]/u.test(text);

function mayNeedNativeAutolinks(markdown: string): boolean {
  if (!/[^\0-\x7f]/u.test(markdown)) return false;
  // A bare URL matches its source and contains no whitespace. Let the parser decide
  // where it ends if any non-ASCII text follows the scheme before the next space.
  for (const match of markdown.matchAll(/https?:\/\/\S*/gi)) {
    if (blocksNativeAutolink(markdown[match.index - 1]) || blocksNativeAutolink(match[0])) {
      return true;
    }
  }
  return false;
}

/**
 * Wraps bare URLs that touch CJK text or full-width punctuation as `<url>` so md4c links them,
 * ending each where web does.
 */
export function markdownWithNativeAutolinks(markdown: string): string {
  if (!mayNeedNativeAutolinks(markdown)) return markdown;
  const [, source] = splitLeadingBom(markdown);
  const edits: MarkdownEdit[] = [];
  const visit = (node: MarkdownNode) => {
    if (node.type === "link") {
      const label = node.children.length === 1 ? node.children[0] : undefined;
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (
        label?.type === "text" &&
        label.value === node.url &&
        /^https?:\/\/[^\s<>\\]+$/i.test(node.url) &&
        start !== undefined &&
        end !== undefined &&
        isBareLink(node, source) &&
        (blocksNativeAutolink(source[start - 1]) || blocksNativeAutolink(source[end]))
      ) {
        edits.push({ start, end, content: `<${node.url}>` });
      }
      return;
    }
    // md4c may read `$`, `\(` or `\[` as math when math rendering is on, and a URL inside math is not a link.
    const inlineBlock =
      node.type === "paragraph" || node.type === "heading" || node.type === "tableCell";
    if (
      inlineBlock &&
      /\$|\\[([]/.test(source.slice(node.position?.start.offset, node.position?.end.offset))
    )
      return;
    if (node.type !== "linkReference" && "children" in node) node.children.forEach(visit);
  };
  visit(autolinkParser.runSync(autolinkParser.parse(source), source));
  return applyMarkdownEdits(markdown, edits);
}

export interface BareLink {
  readonly start: number;
  readonly end: number;
  readonly href: string;
}

let lastBareLinks: { readonly text: string; readonly links: ReadonlyArray<BareLink> } | null = null;

/**
 * The web addresses written as themselves in a draft, as offsets in it: those the sent message
 * turns into links. An address in code, in `<…>`, in a formula or behind a text of its own is not
 * one.
 */
export function markdownBareLinks(text: string): ReadonlyArray<BareLink> {
  if (!/:\/\/|www\./i.test(text)) return [];
  if (lastBareLinks?.text === text) return lastBareLinks.links;
  const [bom, source] = splitLeadingBom(text);
  const math = markdownMathRanges(text);
  const links: BareLink[] = [];
  const visit = (node: MarkdownNode) => {
    if (node.type !== "link") {
      if (node.type !== "linkReference" && "children" in node) node.children.forEach(visit);
      return;
    }
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined || !isBareLink(node, source)) return;
    const link = { start: start + bom.length, end: end + bom.length, href: node.url };
    if (
      /^(?:https?:\/\/|www\.)/i.test(source.slice(start, end)) &&
      !math.some((formula) => link.start < formula.end && link.end > formula.start)
    ) {
      links.push(link);
    }
  };
  visit(autolinkParser.runSync(autolinkParser.parse(source), source));
  lastBareLinks = { text, links };
  return links;
}

export function markdownForNativeParsing(markdown: string): string {
  return markdownWithImageParagraphs(markdownWithNativeAutolinks(normalizedMarkdown(markdown)));
}

export function parseMarkdownDocument(markdown: string): Root {
  return parser.parse(normalizedMarkdown(markdown));
}

/** A link to a file becomes its text, and an image of one its description. */
export function markdownWithoutFileLinks(markdown: string): string {
  if (!markdown.includes("](")) return markdown;
  const [, source] = splitLeadingBom(markdown);
  const edits: MarkdownEdit[] = [];
  const visit = (node: MarkdownNode) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (
      (node.type === "link" || node.type === "image") &&
      start !== undefined &&
      end !== undefined &&
      parseMarkdownFileLink(node.url) !== null
    ) {
      const content =
        node.type === "image"
          ? (node.alt ?? "")
          : source.slice(
              node.children[0]?.position?.start.offset ?? end,
              node.children.at(-1)?.position?.end.offset ?? end,
            );
      edits.push({ start, end, content });
    } else if ("children" in node) node.children.forEach(visit);
  };
  visit(parse(markdown));
  return applyMarkdownEdits(markdown, edits);
}

export function markdownForNativeRendering(
  markdown: string,
  fileLink: RegExp | undefined,
  documentChecks?: FileLinkChecks,
): string {
  return transformNativeMarkdown(
    markdownForNativeParsing(markdown),
    fileLink,
    true,
    documentChecks,
  );
}

/** Native media slots only cover standalone images; nested file embeds must become links. */
export function markdownWithFileEmbeds(
  markdown: string,
  label: (href: string, standalone: boolean) => string | null,
): { markdown: string; fileHrefs: ReadonlySet<string> } {
  const fileHrefs = new Set<string>();
  if (!markdown.includes("![")) return { markdown, fileHrefs };
  const root = parse(markdown);
  const topLevelBlocks = new Set<MarkdownNode>(root.children);
  const definitions = new Map<string, string>();
  const collect = (node: MarkdownNode) => {
    if (node.type === "definition") {
      const identifier = node.identifier.toUpperCase();
      if (!definitions.has(identifier)) definitions.set(identifier, node.url);
    }
    if ("children" in node) node.children.forEach(collect);
  };
  collect(root);
  const edits: Array<{ start: number; end: number; content: string }> = [];
  const visit = (node: MarkdownNode, standalone = false, insideLink = false) => {
    if (node.type === "image" || node.type === "imageReference") {
      const href =
        node.type === "image" ? node.url : definitions.get(node.identifier.toUpperCase());
      const name = href === undefined ? null : label(href, standalone);
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (href !== undefined && name !== null && start !== undefined && end !== undefined) {
        const text = name.replace(/[\\[\]`*_~|&<>]/g, "\\$&");
        const url = href.replace(/[\\&]/g, "\\$&").replace(/</g, "%3C").replace(/>/g, "%3E");
        edits.push({ start, end, content: insideLink ? text : `[${text}](<${url}>)` });
        fileHrefs.add(href);
      }
    }
    if ("children" in node)
      node.children.forEach((child) =>
        visit(
          child,
          node.type === "paragraph" && node.children.length === 1 && topLevelBlocks.has(node),
          insideLink || node.type === "link" || node.type === "linkReference",
        ),
      );
  };
  visit(root);
  return { markdown: applyMarkdownEdits(markdown, edits), fileHrefs };
}

const DIRECTION_MARK = { ltr: "‎", rtl: "‏" } as const;

function proseText(node: MarkdownNode): string {
  if (node.type === "text") return node.value;
  if (node.type === "inlineCode" || node.type === "code") return " ";
  if (!("children" in node)) return "";
  const text = node.children.map(proseText).join("");
  return node.type === "paragraph" || node.type === "heading" || node.type === "tableCell"
    ? ` ${text} `
    : text;
}

// The native renderer scans inline code too when it picks a paragraph's direction.
function renderedText(node: MarkdownNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if (!("children" in node)) return "";
  return node.children.map(renderedText).join("");
}

// A mark inside `[label]` or `<url>` would break the reference or autolink.
function firstLeafOffset(node: MarkdownNode): number | undefined {
  if (
    !("children" in node) ||
    node.children.length === 0 ||
    node.type === "link" ||
    node.type === "linkReference"
  ) {
    return node.position?.start.offset;
  }
  return firstLeafOffset(node.children[0]!);
}

/** The parser decodes numeric character references, which can spell right-to-left letters. */
export function mayHoldRightToLeft(markdown: string): boolean {
  return (
    hasRightToLeftLetter(markdown) ||
    (markdown.includes("&#") && hasRightToLeftLetter(decodeHtmlEntities(markdown)))
  );
}

/**
 * The native renderer gives each paragraph the direction of its first letter, so an Arabic
 * line that opens with an English name renders left to right. Like the web's
 * `rehypeTextDirection`, each top-level block follows the majority of its words, and a
 * paragraph whose first letter disagrees gets a direction mark that the renderer reads first.
 */
export function markdownWithTextDirection(markdown: string): string {
  if (!mayHoldRightToLeft(markdown)) return markdown;
  const edits: MarkdownEdit[] = [];
  for (const block of parse(markdown).children) {
    if (block.type === "code" || block.type === "html") continue;
    const direction = textDirection(proseText(block));
    if (!direction) continue;
    const mark = (node: MarkdownNode) => {
      if (node.type === "paragraph" || node.type === "heading" || node.type === "tableCell") {
        const offset = firstLeafOffset(node);
        const first = renderedText(node).match(/\p{L}/u)?.[0];
        if (offset !== undefined && first && textDirection(first) !== direction) {
          edits.push({ start: offset, end: offset, content: DIRECTION_MARK[direction] });
        }
        return;
      }
      if ("children" in node) node.children.forEach(mark);
    };
    mark(block);
  }
  return applyMarkdownEdits(markdown, edits);
}

/** One address of a message, wherever the message links to it. */
export interface MarkdownLinkUse {
  /** Every text the message gives it. */
  readonly labels: ReadonlyArray<string>;
  /** The most lists and quotes around it; each takes room from its line. */
  readonly depth: number;
  readonly inTable: boolean;
  /** The levels of the headings it is in; 0 for any other text. */
  readonly headings: ReadonlyArray<number>;
  readonly isBold: boolean;
  /** `codeLabels` writes it everywhere, so it is never drawn at the size of its heading. */
  readonly hasCodeLabel: boolean;
  /** Bare, with nothing after it: a message being written may still be spelling it. */
  readonly mayGrow: boolean;
}

/** The links of a message, read once: they are asked for each time it is drawn. */
export interface MarkdownLinks {
  readonly uses: ReadonlyMap<string, MarkdownLinkUse>;
  /** What writes the text of each link as inline code, in source order. */
  readonly codeLabels: ReadonlyArray<MarkdownEdit & { readonly url: string }>;
}

/** An edit of `markdownLinks.codeLabels` before its backticks, which the whole text decides. */
interface CodeLabel {
  readonly start: number;
  readonly end: number;
  readonly before: string;
  readonly label: string;
  readonly after: string;
}

/** What one piece of a message says of its links. */
interface LinkReading {
  readonly uses: ReadonlyMap<string, MarkdownLinkUse>;
  readonly codeLabels: ReadonlyArray<CodeLabel & { readonly url: string }>;
  /** The lengths of its runs of backticks. */
  readonly backticks: ReadonlySet<number>;
  readonly length: number;
}

const MAY_HAVE_LINK = /https?:|www\.|\]\(|\]:|\]\[/i;
const NO_LINKS: MarkdownLinks = { uses: new Map(), codeLabels: [] };

interface LinkPlace {
  readonly depth: number;
  readonly inTable: boolean;
  readonly heading: number;
  readonly isBold: boolean;
}

const add = <T>(values: ReadonlyArray<T> | undefined, value: T): ReadonlyArray<T> =>
  values?.includes(value) ? values : [...(values ?? []), value];

/** Backticks no other text of a message could close or be closed by. */
function unusedCodeFence(used: ReadonlySet<number>): string {
  let length = 1;
  while (used.has(length)) length += 1;
  return "`".repeat(length);
}

type LinkNode = Extract<MarkdownNode, { type: "link" | "linkReference" }>;

function readLinks(markdown: string): LinkReading {
  const root = parse(markdown);
  const [, source] = splitLeadingBom(markdown);
  const uses = new Map<string, MarkdownLinkUse>();
  const codeLabels: Array<CodeLabel & { readonly url: string }> = [];
  let definitions: Map<string, string> | null = null;
  const definitionOf = (identifier: string) => {
    if (definitions === null) {
      const found = new Map<string, string>();
      const collect = (node: MarkdownNode) => {
        if (node.type === "definition") {
          const key = node.identifier.toUpperCase();
          if (!found.has(key)) found.set(key, node.url);
        }
        if ("children" in node) node.children.forEach(collect);
      };
      collect(root);
      definitions = found;
    }
    return definitions.get(identifier.toUpperCase());
  };
  const visit = (node: MarkdownNode, place: LinkPlace) => {
    if (node.type === "link" || node.type === "linkReference") {
      const url = node.type === "link" ? node.url : definitionOf(node.identifier);
      const label = linkLabelText(node);
      if (url === undefined || label === null || label.trim() === "") return;
      const bare = node.type === "link" && isBareLink(node, source);
      const known = uses.get(url);
      // The text pass of GFM links without saying where.
      const atEnd = bare && (node.position?.end.offset ?? source.lastIndexOf(label) + label.length);
      const edit = codeLabelEdit(node, url, label, bare, source);
      uses.set(url, {
        labels: add(known?.labels, label),
        depth: Math.max(place.depth, known?.depth ?? 0),
        inTable: place.inTable || (known?.inTable ?? false),
        headings: add(known?.headings, place.heading),
        isBold:
          place.isBold ||
          node.children.some((child) => child.type === "strong") ||
          (known?.isBold ?? false),
        hasCodeLabel: edit !== null && (known?.hasCodeLabel ?? true),
        mayGrow: atEnd === source.length && (known?.mayGrow ?? true),
      });
      if (edit !== null) codeLabels.push({ ...edit, url });
      return;
    }
    if (!("children" in node)) return;
    const isHeading = node.type === "heading";
    const inner: LinkPlace = {
      depth: place.depth + (node.type === "list" || node.type === "blockquote" ? 1 : 0),
      inTable: place.inTable || node.type === "table",
      heading: isHeading ? node.depth : place.heading,
      isBold: place.isBold || isHeading || node.type === "strong",
    };
    node.children.forEach((child, index) =>
      // The first row of a table is its header.
      visit(child, node.type === "table" && index === 0 ? { ...inner, isBold: true } : inner),
    );
  };
  visit(root, { depth: 0, inTable: false, heading: 0, isBold: false });
  const backticks = new Set((source.match(/`+/g) ?? []).map((run) => run.length));
  return { uses, codeLabels, backticks, length: markdown.length };
}

function joinedLinks(readings: ReadonlyArray<LinkReading>): LinkReading {
  const uses = new Map<string, MarkdownLinkUse>();
  const codeLabels: Array<CodeLabel & { readonly url: string }> = [];
  const backticks = new Set<number>();
  let length = 0;
  for (const reading of readings) {
    for (const [url, use] of reading.uses) {
      const known = uses.get(url);
      uses.set(
        url,
        known === undefined
          ? use
          : {
              labels: use.labels.reduce(add, known.labels),
              depth: Math.max(known.depth, use.depth),
              inTable: known.inTable || use.inTable,
              headings: use.headings.reduce(add, known.headings),
              isBold: known.isBold || use.isBold,
              hasCodeLabel: known.hasCodeLabel && use.hasCodeLabel,
              mayGrow: known.mayGrow && use.mayGrow,
            },
      );
    }
    for (const label of reading.codeLabels) {
      codeLabels.push({ ...label, start: label.start + length, end: label.end + length });
    }
    for (const run of reading.backticks) backticks.add(run);
    length += reading.length;
  }
  return { uses, codeLabels, backticks, length };
}

function linksFrom({ uses, codeLabels, backticks }: LinkReading): MarkdownLinks {
  const fence = unusedCodeFence(backticks);
  return {
    uses,
    codeLabels: codeLabels.map(({ start, end, url, before, label, after }) => ({
      start,
      end,
      url,
      content: `${before}${fence}${label}${fence}${after}`,
    })),
  };
}

/** `markdownLinks`, from one pass over all of `markdown`. */
export function wholeMarkdownLinks(markdown: string): MarkdownLinks {
  return MAY_HAVE_LINK.test(markdown) ? linksFrom(readLinks(markdown)) : NO_LINKS;
}

const foldLinks = createMarkdownBlockFold(readLinks, joinedLinks, { headingIds: false });

/**
 * The addresses a message links to, by address, before the native view has read it. While the
 * message is written, each update reads only the block still being written.
 */
export function markdownLinks(markdown: string): MarkdownLinks {
  if (!MAY_HAVE_LINK.test(markdown)) return NO_LINKS;
  const blocks = foldLinks(markdown);
  return blocks === null
    ? wholeMarkdownLinks(markdown)
    : linksFrom(joinedLinks([blocks.finished, readLinks(blocks.tail)]));
}

/** A link's text; null when it holds a picture, which stays one. */
function linkLabelText(node: MarkdownNode): string | null {
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if (node.type === "break") return "\n";
  if (node.type === "image" || node.type === "imageReference") return null;
  if (!("children" in node)) return "";
  let text = "";
  for (const child of node.children) {
    const part = linkLabelText(child);
    if (part === null) return null;
    text += part;
  }
  return text;
}

function codeLabelEdit(
  node: LinkNode,
  url: string,
  label: string,
  bare: boolean,
  source: string,
): CodeLabel | null {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return null;
  if (/[`|\r\n]/.test(label) || label !== label.trim()) return null;
  if (bare || source[start] === "<") {
    if (/[\s<>|\\]/.test(url)) return null;
    // What is before it would make a picture of the link, or show how it is written.
    if (bangBefore(source, start) || isEscaped(source, start)) return null;
    return { start, end, before: "[", label, after: `](${markdownDestination(url)})` };
  }
  // The label of a shorter reference is also the name it looks its address up by.
  if (node.type === "linkReference" && node.referenceType !== "full") return null;
  const first = node.children[0]?.position?.start.offset;
  const last = node.children.at(-1)?.position?.end.offset;
  if (first === undefined || last === undefined) return null;
  return { start: first, end: last, before: "", label, after: "" };
}

/** Writes the text of the links to `urls` as inline code, the only text iOS lets differ in size. */
export function markdownWithCodeLabels(
  markdown: string,
  { codeLabels }: MarkdownLinks,
  urls: ReadonlySet<string>,
): string {
  return applyMarkdownEdits(
    markdown,
    codeLabels.filter(({ url }) => urls.has(url)),
  );
}

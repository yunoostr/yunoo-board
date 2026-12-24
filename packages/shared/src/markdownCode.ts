// What a Markdown reader calls code in a text: fenced and indented blocks, inline code, raw HTML.
import type { Nodes } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";

/** One stretch of code, by offsets into the text. */
export interface MarkdownCode {
  readonly start: number;
  readonly end: number;
  readonly kind: "block" | "inline" | "html";
  /** A fenced block's info string; null for the rest. */
  readonly lang: string | null;
}

// HTML tags whose content is code.
const CODE_TAG = /^<(code|pre|kbd|samp|tt)\b[^>]*>$/i;

/** Past this, a text is not read: a trap file takes the reader ten times longer at twice this. */
export const MARKDOWN_CODE_MAX_CHARS = 8000;

/** The code stretches of a CommonMark text, or null when it is too long or does not read. */
export const markdownCode = (text: string): ReadonlyArray<MarkdownCode> | null => {
  if (text.length > MARKDOWN_CODE_MAX_CHARS) return null;
  const found: Array<MarkdownCode> = [];
  const visit = (node: Nodes) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start !== undefined && end !== undefined) {
      if (node.type === "code") {
        found.push({ start, end, kind: "block", lang: node.lang ?? null });
        return;
      }
      if (node.type === "inlineCode") {
        found.push({ start, end, kind: "inline", lang: null });
        return;
      }
      if (node.type === "html") {
        found.push({ start, end, kind: "html", lang: null });
        return;
      }
    }
    if (!("children" in node)) return;
    const children: ReadonlyArray<Nodes> = node.children;
    for (const [index, child] of children.entries()) {
      visit(child);
      // Inline <code>, <pre>, <kbd>, <samp> or <tt>: what sits up to its closing tag is code too.
      const tag =
        child.type === "html" ? CODE_TAG.exec(child.value)?.[1]?.toLowerCase() : undefined;
      const start = child.position?.end.offset;
      if (tag === undefined || start === undefined) continue;
      const closing = children
        .slice(index + 1)
        .find((later) => later.type === "html" && later.value.toLowerCase().startsWith(`</${tag}`));
      const end = closing?.position?.start.offset;
      if (end !== undefined) found.push({ start, end, kind: "html", lang: null });
    }
  };
  // Deep nesting can outgrow the stack: any failure, reading or walking, gives null.
  try {
    visit(unified().use(remarkParse).parse(text));
  } catch {
    return null;
  }
  return [...found].sort((left, right) => left.start - right.start);
};

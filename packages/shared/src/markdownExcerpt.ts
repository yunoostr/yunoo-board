import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

/** "https://www.acme.dev/a/b" reads "acme.dev". */
const urlDomain = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const INLINE = new Set<Nodes["type"]>(["emphasis", "strong", "delete", "linkReference"]);

function nodeText(node: Nodes): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value;
    case "code":
      return ` ${node.value} `;
    case "image":
      return node.alt ?? "";
    case "html":
      // "Promise<void>" or "<Foo>" in a sentence reads as written.
      return node.value;
    case "link": {
      const label = node.children.map(nodeText).join("");
      // A bare URL, with or without its protocol ("www.acme.dev/a"), is its own label: the
      // domain says enough in one line.
      const bare =
        label === node.url ||
        [`http://${label}`, `https://${label}`, `mailto:${label}`].includes(node.url);
      return bare ? urlDomain(node.url) : label;
    }
    case "break":
      return " ";
    default: {
      if (!("children" in node)) return "";
      const text = node.children.map(nodeText).join("");
      // Blocks (paragraphs, list items, cells) end a sentence: keep them apart.
      return INLINE.has(node.type) ? text : ` ${text} `;
    }
  }
}

/** Markdown as one line of the text it renders, without markup, bare URLs cut to their domain. */
export function markdownExcerpt(markdown: string): string {
  return nodeText(parser.parse(markdown)).replace(/\s+/g, " ").trim();
}

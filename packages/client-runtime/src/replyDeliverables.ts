import type { ListItem, Paragraph, PhrasingContent, RootContent } from "mdast";
import { isMarkdownFileLinkLabel, resolveMarkdownFileLink } from "@yunoo/shared/markdownLinks";
import { remarkKeepWindowsPaths } from "@yunoo/shared/markdownWindowsPaths";
import { isAbsolutePath, workspaceRelativeFilePath } from "@yunoo/shared/path";
import { parsePullRequestAnchor } from "@yunoo/shared/pullRequestAnchor";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { sourceControlClients } from "./sourceControlClients.ts";
import { needsWorkspaceBasenameLookup } from "./workspaceBasenameLookup.ts";

export type ReplyDeliverable =
  | {
      readonly kind: "file";
      readonly path: string;
      /** The path as written, when it is relative: agents often write from a package's folder. */
      readonly relativePath: string | null;
      /** What the agent wrote on the link, when it says more than the file's name. */
      readonly text: string | null;
      /** The link itself, for a file a row cannot open. */
      readonly markdown: string;
    }
  | {
      readonly kind: "change-request";
      readonly url: string;
      /** What the agent wrote on the link, when it says more than the address or number. */
      readonly text: string | null;
    };

export interface ReplyParts {
  /** The reply without the links that became deliverables. */
  readonly body: string;
  /** Pull requests first, then files, each in the order the reply names them. */
  readonly deliverables: ReadonlyArray<ReplyDeliverable>;
}

/** A longer list is an inventory, such as every file a change touched, and reads better as links. */
const MAX_DELIVERABLES = 10;

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkKeepWindowsPaths).freeze();

/** "PR #42", "42": a number its row shows anyway. */
const CHANGE_REQUEST_REFERENCE = /^(?:(?:PR|MR|pull request|merge request)\s*)?[#!]?(\d+)$/iu;

const CHANGE_REQUEST_LABEL = /^\s*(?:PR|MR|pull request|merge request)\s*:?\s*$/iu;

const plainText = (nodes: ReadonlyArray<PhrasingContent>): string | null => {
  let text = "";
  for (const node of nodes) {
    if (node.type === "text" || node.type === "inlineCode") text += node.value;
    else if (node.type === "strong" || node.type === "emphasis") {
      const inner = plainText(node.children);
      if (inner === null) return null;
      text += inner;
    } else return null;
  }
  return text;
};

function linkDeliverable(
  link: Extract<PhrasingContent, { type: "link" }>,
  source: string,
  cwd: string,
): ReplyDeliverable | null {
  const label = plainText(link.children)?.trim();
  if (!label) return null;
  const changeRequest = sourceControlClients.parseChangeRequestUrl(link.url);
  if (changeRequest !== null && parsePullRequestAnchor(link.url) === null) {
    const isReference =
      label === link.url ||
      CHANGE_REQUEST_REFERENCE.exec(label)?.[1] === String(changeRequest.link.number);
    return {
      kind: "change-request",
      url: link.url,
      text: isReference ? null : label,
    };
  }
  const file = resolveMarkdownFileLink(link.url, cwd);
  if (
    file === null ||
    // A line points into the code. A bare name needs a search to find its file.
    file.position.line !== undefined ||
    needsWorkspaceBasenameLookup(file.sourcePath) ||
    // A row opens nothing outside the workspace, and the link does.
    workspaceRelativeFilePath(file.position.path, cwd) === null ||
    /(?:[\\/]|\.app)$/u.test(file.position.path)
  ) {
    return null;
  }
  return {
    kind: "file",
    path: file.position.path,
    relativePath: isAbsolutePath(file.sourcePath) ? null : file.sourcePath,
    text: isMarkdownFileLinkLabel(label, link.url) ? null : label,
    markdown: source.slice(link.position?.start.offset, link.position?.end.offset),
  };
}

function phrasingDeliverables(
  nodes: ReadonlyArray<PhrasingContent>,
  source: string,
  cwd: string,
): ReadonlyArray<ReplyDeliverable> | null {
  const found: ReplyDeliverable[] = [];
  for (const [index, node] of nodes.entries()) {
    if (node.type === "break" || (node.type === "text" && node.value.trim() === "")) continue;
    if (node.type === "strong" || node.type === "emphasis") {
      const inner = phrasingDeliverables(node.children, source, cwd);
      if (inner === null) return null;
      found.push(...inner);
      continue;
    }
    if (node.type === "link") {
      const deliverable = linkDeliverable(node, source, cwd);
      if (deliverable === null) return null;
      found.push(deliverable);
      continue;
    }
    // "PR: <url>" says nothing its row does not.
    const next = nodes[index + 1];
    if (
      node.type === "text" &&
      CHANGE_REQUEST_LABEL.test(node.value) &&
      next?.type === "link" &&
      linkDeliverable(next, source, cwd)?.kind === "change-request"
    ) {
      continue;
    }
    return null;
  }
  return found;
}

function blockDeliverables(
  block: RootContent | ListItem["children"][number],
  source: string,
  cwd: string,
): ReadonlyArray<ReplyDeliverable> | null {
  if (block.type === "paragraph") {
    return phrasingDeliverables((block satisfies Paragraph).children, source, cwd);
  }
  if (block.type !== "list") return null;
  const found: ReplyDeliverable[] = [];
  for (const item of block.children) {
    if (typeof item.checked === "boolean" || item.children.length === 0) return null;
    for (const child of item.children) {
      const inner = child.type === "paragraph" ? blockDeliverables(child, source, cwd) : null;
      if (inner === null) return null;
      found.push(...inner);
    }
  }
  return found;
}

/**
 * Splits off the files and pull requests a finished reply hands over: the links that stand alone,
 * without a sentence around them, in its last paragraphs or lists. Any other link stays a link, and
 * so does a list with one. Reads only the text: a long conversation asks the server nothing here.
 */
export function splitReplyDeliverables(text: string, cwd: string | undefined): ReplyParts {
  const whole: ReplyParts = { body: text, deliverables: [] };
  const lastLine = text.slice(text.trimEnd().lastIndexOf("\n") + 1);
  if (cwd === undefined || !/\]\(|https?:\/\//iu.test(lastLine)) return whole;

  let start: number | undefined;
  const found: ReplyDeliverable[] = [];
  for (const block of [...processor.parse(text).children].reverse()) {
    const inner = blockDeliverables(block, text, cwd);
    const offset = block.position?.start.offset;
    if (inner === null || inner.length === 0 || offset === undefined) break;
    start = offset;
    found.unshift(...inner);
  }
  // The same file twice under two texts is two rows: neither text is lost.
  const unique = new Map(
    found.map((entry) => [
      JSON.stringify([entry.kind === "file" ? entry.path : entry.url, entry.text]),
      entry,
    ]),
  );
  if (start === undefined || unique.size > MAX_DELIVERABLES) return whole;
  const deliverables = [...unique.values()];
  return {
    body: text.slice(0, start).trimEnd(),
    deliverables: [
      ...deliverables.filter((entry) => entry.kind === "change-request"),
      ...deliverables.filter((entry) => entry.kind === "file"),
    ],
  };
}

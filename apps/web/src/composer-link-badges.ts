import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import {
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";

import { collectComposerPromptInlineTokens } from "~/composer-editor-mentions";
import { COMPOSER_LINK, linkBadgeReplacements, serializeEditorDoc } from "~/composer-rich-text-doc";
import { isPasteTransaction, markAsClipboardEdit } from "~/composer-undo-grouping";

/** Where the addresses start that were badges and are text again: writing on leaves them so. */
const settleKey = new PluginKey<ReadonlyArray<number>>("composer-link-badges");

/** Marks an edit that writes a badge's address back as text. */
export const asWrittenAddress = (tr: Transaction) => tr.setMeta(settleKey, "text");

/** The addresses that this edit, or this undo, turned from badges to text. */
function writtenBack(tr: Transaction, before: ProseMirrorNode): number[] {
  if (!tr.docChanged || (!isHistoryTransaction(tr) && tr.getMeta(settleKey) !== "text")) return [];
  const back = tr.mapping.invert();
  return linkBadgeReplacements(tr.doc).flatMap(({ from, node }) => {
    const was = before.nodeAt(Math.min(back.map(from, -1), before.content.size));
    return was?.type === node.type && String(node.attrs.source).startsWith(String(was.attrs.source))
      ? [from]
      : [];
  });
}

/** What can close a sentence or a quote right after an address, without being part of it. */
const CLOSING = /^[.,;:!?)\]}"'»”’…*_~]*/;
const TYPED_AFTER_ADDRESS = /^[.,;:!?)\]}"'»”’…*_~]*\s$/;

/** Turning an address into a badge is an undo step of its own: undone, it is text again. */
function asOwnStep(state: EditorState, replacements: ReturnType<typeof linkBadgeReplacements>) {
  if (replacements.length === 0) return null;
  const tr = state.tr;
  for (const { from, to, node } of replacements.toReversed()) tr.replaceWith(from, to, node);
  return closeHistory(markAsClipboardEdit(tr, "paste"));
}

/** The pasted addresses as badges, once their text is in the document. */
export function pastedLinkBadges(state: EditorState, pasted: string): Transaction | null {
  const sources = new Set(
    collectComposerPromptInlineTokens(pasted).flatMap((token) =>
      token.type === "link" ? [token.source] : [],
    ),
  );
  if (sources.size === 0) return null;
  return asOwnStep(
    state,
    linkBadgeReplacements(state.doc).filter(({ node }) => sources.has(String(node.attrs.source))),
  );
}

/** The address `typed` just ended with a space or a new line, as a badge. */
export function typedLinkBadge(state: EditorState, typed: Transaction): Transaction | null {
  const { doc, selection } = state;
  if (
    !selection.empty ||
    isHistoryTransaction(typed) ||
    isPasteTransaction(typed) ||
    doc.content.size <= typed.before.content.size
  ) {
    return null;
  }
  const { $from, from } = selection;
  if ($from.parentOffset > 0 && !/\s$/.test($from.nodeBefore?.text ?? "")) return null;
  const kept = settleKey.getState(state) ?? [];
  return asOwnStep(
    state,
    linkBadgeReplacements(doc).filter(
      ({ from: start, to }) =>
        to < from &&
        !kept.includes(start) &&
        TYPED_AFTER_ADDRESS.test(doc.textBetween(to, from, "\n", "\uFFFC")),
    ),
  );
}

const linksOf = (markdown: string) =>
  collectComposerPromptInlineTokens(markdown).filter((token) => token.type === "link");

/** Whether `text` has a link of its own exactly there. */
const isLinkAt = (text: string, start: number, end: number) =>
  linksOf(text).some((link) => link.start === start && link.end === end);

/** Where a space never goes: against a backtick, which closes a code, and inside `<address>`. */
const refusesSpace = (before: string, after: string) =>
  after.startsWith("`") || (before.endsWith("<") && after.startsWith(">"));

/**
 * The spaces that the addresses at the ends of a pasted text need to read as links between
 * `before` and `after`. None where a space would not make them links, as in code or in brackets.
 */
export function spacesAroundPaste(paste: {
  readonly before: string;
  readonly pasted: string;
  readonly after: string;
  /** The address the pasted text starts with, and the one it ends with. */
  readonly first: string | null;
  readonly last: string | null;
  /** A chip glued to an address would no longer read as one. */
  readonly isAfterChip: boolean;
}): { readonly start: string; readonly end: string } {
  const { before, pasted, after, first, last } = paste;
  const isGlued = paste.isAfterChip && /[\p{L}\p{N}]$/u.test(before);
  const ends = last === null || refusesSpace(before, after) ? [""] : ["", " "];
  let best = { start: "", end: "", links: 0 };
  for (const start of first === null ? [""] : ["", " "]) {
    for (const end of ends) {
      const text = before + start + pasted + end + after;
      const from = before.length + start.length;
      const to = from + pasted.length;
      const links =
        Number(
          first !== null && !(isGlued && start === "") && isLinkAt(text, from, from + first.length),
        ) + Number(last !== null && isLinkAt(text, to - last.length, to));
      if (links > best.links) best = { start, end, links };
      if (best.links === Number(first !== null) + Number(last !== null)) return best;
    }
  }
  return best;
}

/** What makes one badge true again: a space at a place, or its address as text. */
type Repair =
  | { readonly type: "space"; readonly at: number }
  | { readonly type: "text"; readonly from: number; readonly to: number };

function mend(tr: Transaction, step: Repair): void {
  const { schema } = tr.doc.type;
  if (step.type === "text") {
    const node = tr.doc.nodeAt(step.from)!;
    tr.replaceWith(step.from, step.to, schema.text(String(node.attrs.source), node.marks));
    asWrittenAddress(tr);
    return;
  }
  const { selection } = tr;
  tr.insert(step.at, schema.text(" "));
  // Before the space, so that the next Backspace reaches the badge.
  if (selection.empty && selection.from === step.at) {
    tr.setSelection(TextSelection.create(tr.doc, step.at));
  }
}

/** What each badge that is no longer a link of its own needs, in the document's order. */
function neededRepairs(doc: ProseMirrorNode): Repair[] {
  const map = serializeEditorDoc(doc);
  const links = new Set(linksOf(map.value).map((link) => `${link.start} ${link.end}`));
  const repairs: Repair[] = [];
  // A space changes how the rest of its line reads: the badges after it wait for the next look.
  let spacedLineEnd = -1;
  let read = { line: "", links: linksOf("") };
  for (const run of map.runs) {
    if (run.nodeName !== COMPOSER_LINK) continue;
    const node = doc.nodeAt(run.pmPos);
    if (node === null) continue;
    const source = String(node.attrs.source);
    const start = run.mdStart + run.openLen;
    const end = start + source.length;
    if (links.has(`${start} ${end}`) || start < spacedLineEnd) continue;
    const after = run.pmPos + node.nodeSize;
    const lineStart = map.value.lastIndexOf("\n", start - 1) + 1;
    const nextLine = map.value.indexOf("\n", end);
    const lineEnd = nextLine === -1 ? map.value.length : nextLine;
    const line = map.value.slice(lineStart, lineEnd);
    const from = start - lineStart;
    const to = end - lineStart;
    const isWholeWithSpaceAt = (offset: number) =>
      linksOf(`${line.slice(0, offset)} ${line.slice(offset)}`).some(
        (link) => link.start === (offset <= from ? from + 1 : from) && link.source === source,
      );
    // A line of many badges is read once for all of them.
    if (read.line !== line) read = { line, links: linksOf(line) };
    // Whole on its line, it is broken by what surrounds the line, which no space mends.
    const following = doc.resolve(after).nodeAfter?.text ?? "";
    // A backtick is written as typed, for a code whose other end may come later.
    const isMendable =
      !refusesSpace(line.slice(0, from), following) &&
      !node.marks.some((mark) => mark.type.spec.code) &&
      !read.links.some((link) => link.start === from && link.end === to);
    const closing = CLOSING.exec(following)![0].length;
    const at = !isMendable
      ? null
      : closing > 0 && isWholeWithSpaceAt(to + closing)
        ? after + closing
        : isWholeWithSpaceAt(to)
          ? after
          : /[^\s<([`]/.test(line[from - 1] ?? " ") && isWholeWithSpaceAt(from)
            ? run.pmPos
            : null;
    if (at === null) {
      repairs.push({ type: "text", from: run.pmPos, to: after });
    } else {
      repairs.push({ type: "space", at });
      spacedLineEnd = lineEnd;
    }
  }
  return repairs;
}

/** A textblock's text from one place to another, each badge as its address. */
const writtenText = (block: ProseMirrorNode, from: number, to = block.content.size) =>
  block.textBetween(from, to, undefined, (leaf) =>
    leaf.type.name === COMPOSER_LINK ? String(leaf.attrs.source) : "\uFFFC",
  );

/**
 * The closing backtick of a code that holds badges: they become text first, so that the code forms
 * as it does around any text. Null for any other key.
 */
function badgesInTypedCode(state: EditorState, typed: string): Transaction | null {
  const { $from, empty } = state.selection;
  if (typed !== "`" || !empty || !writtenText($from.parent, 0, $from.parentOffset).includes("`")) {
    return null;
  }
  const { tr } = state;
  const inCode = neededRepairs(state.tr.insertText(typed).doc).filter(
    (step) => step.type === "text" && step.from >= $from.start() && step.to <= $from.pos,
  );
  for (const step of inCode.toReversed()) mend(tr, step);
  return tr.docChanged ? tr : null;
}

/**
 * What keeps every badge true: the address the bot receives, and the badge the sent message shows,
 * are its own. Text written against it could lengthen the address, so a space parts them. In code,
 * or as the target of a Markdown link, the address is text.
 */
function repair(state: EditorState): Transaction | null {
  let badges = 0;
  state.doc.descendants((node) => {
    if (node.type.name === COMPOSER_LINK) badges += 1;
  });
  const { tr } = state;
  // Each look mends at least one badge, so there are never more looks than badges.
  for (let look = 0; look < badges; look++) {
    const repairs = neededRepairs(tr.doc);
    if (repairs.length === 0) break;
    for (const step of repairs.toReversed()) mend(tr, step);
  }
  return tr.docChanged ? tr : null;
}

/** ProseMirror ends its own composition a little after the browser does. */
const COMPOSITION_END_MS = 50;

export function settleLinkBadges(): Plugin {
  let isComposing = () => false;
  return new Plugin({
    key: settleKey,
    state: {
      init: (): ReadonlyArray<number> => [],
      apply: (tr, kept, before) =>
        tr.docChanged
          ? [...kept.map((start) => tr.mapping.map(start)), ...writtenBack(tr, before.doc)]
          : kept,
    },
    view(view) {
      isComposing = () => view.composing;
      return {};
    },
    appendTransaction(transactions, _, state) {
      // An edit in the middle of a composition would break the input method's own.
      if (isComposing() || transactions.some(isHistoryTransaction)) return null;
      return transactions.some((tr) => tr.docChanged || tr.getMeta(settleKey) !== undefined)
        ? repair(state)
        : null;
    },
    props: {
      handleTextInput(view, _from, _to, typed) {
        const asText = view.composing ? null : badgesInTypedCode(view.state, typed);
        if (asText === null) return false;
        view.dispatch(asText);
        // The places the event came with are those before the badges became text.
        const { from, to } = view.state.selection;
        const isHandled = view.someProp("handleTextInput", (handle) =>
          handle(view, from, to, typed, () => view.state.tr.insertText(typed, from, to)),
        );
        if (isHandled !== true) view.dispatch(view.state.tr.insertText(typed, from, to));
        return true;
      },
      handleDOMEvents: {
        compositionend: (view) => {
          setTimeout(() => {
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(settleKey, true));
          }, COMPOSITION_END_MS);
          return false;
        },
      },
    },
  });
}

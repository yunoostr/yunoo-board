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
  return asOwnStep(
    state,
    linkBadgeReplacements(doc).filter(
      ({ to }) => to < from && TYPED_AFTER_ADDRESS.test(doc.textBetween(to, from, "\n", "\uFFFC")),
    ),
  );
}

const linksOf = (markdown: string) =>
  collectComposerPromptInlineTokens(markdown).filter((token) => token.type === "link");

/**
 * What keeps a badge true: the address the bot receives, and the badge the sent message shows, are
 * its own. Text written against it could lengthen the address, so a space parts them. In code, or
 * as the target of a Markdown link, the address is text.
 */
function repair(state: EditorState): Transaction | null {
  let hasBadge = false;
  state.doc.descendants((node) => {
    hasBadge ||= node.type.name === COMPOSER_LINK;
    return !hasBadge;
  });
  if (!hasBadge) return null;
  const map = serializeEditorDoc(state.doc);
  const links = linksOf(map.value);
  for (const run of map.runs) {
    if (run.nodeName !== COMPOSER_LINK) continue;
    const node = state.doc.nodeAt(run.pmPos);
    if (node === null) continue;
    const source = String(node.attrs.source);
    const start = run.mdStart + run.openLen;
    const end = start + source.length;
    if (links.some((link) => link.start === start && link.end === end)) continue;
    const isWholeWithSpaceAt = (offset: number) => {
      const spaced = `${map.value.slice(0, offset)} ${map.value.slice(offset)}`;
      const at = offset <= start ? start + 1 : start;
      return linksOf(spaced).some((link) => link.start === at && link.source === source);
    };
    const after = run.pmPos + node.nodeSize;
    const following = state.doc.resolve(after).nodeAfter;
    const closing = CLOSING.exec(following?.text ?? "")![0].length;
    const space =
      closing > 0 && isWholeWithSpaceAt(end + closing)
        ? after + closing
        : isWholeWithSpaceAt(end)
          ? after
          : /[^\s<([`]/.test(map.value[start - 1] ?? " ") && isWholeWithSpaceAt(start)
            ? run.pmPos
            : null;
    const { tr } = state;
    if (space === null) {
      return tr.replaceWith(run.pmPos, after, state.schema.text(source, node.marks));
    }
    tr.insert(space, state.schema.text(" "));
    // Before the space, so that the next Backspace reaches the badge.
    if (state.selection.empty && state.selection.from === space) {
      tr.setSelection(TextSelection.create(tr.doc, space));
    }
    return tr;
  }
  return null;
}

const settleKey = new PluginKey("composer-link-badges");
/** ProseMirror ends its own composition a little after the browser does. */
const COMPOSITION_END_MS = 50;

export function settleLinkBadges(): Plugin {
  let isComposing = () => false;
  return new Plugin({
    key: settleKey,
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

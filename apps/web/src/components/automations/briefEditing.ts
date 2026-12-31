import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as ProseMirrorNode, Slice } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { AutomationValue } from "@yunoo/contracts";
import { serializeComposerFileLink } from "@yunoo/shared/composerTrigger";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { collapseShownMarkdownSource } from "~/composer-markdown-source";
import { hasAncestor, isInCode, isInCodeBlock } from "~/composer-rich-writing";
import { markAsClipboardEdit } from "~/composer-undo-grouping";
import { readPastedComposerClipboard } from "../composerInlineTokenPaste";
import { briefBlocks, copyBrief, INFO, type OpenedBrief, isTextPart } from "./briefDocument";
import type { BriefPick, BriefTrigger } from "./BriefMenu";

/** What a copied brief carries in its HTML: its text and its infos, for another brief. */
const COPIED = "data-automation-brief";
const CopiedBrief = Schema.fromJsonString(AutomationValue);
const readCopied = Schema.decodeUnknownOption(CopiedBrief);
const writeCopied = Schema.encodeOption(CopiedBrief);

const LOOKED_BACK = 120;
const PLACEHOLDER = "\uFFFC";

/** The sign just typed before the caret, with the start of a name. */
export const triggerAt = (view: EditorView): BriefTrigger | null => {
  const { selection } = view.state;
  if (!(selection instanceof TextSelection) || !selection.empty || isInCode(view)) return null;
  const { $from } = selection;
  const before = $from.parent.textBetween(
    Math.max(0, $from.parentOffset - LOOKED_BACK),
    $from.parentOffset,
    undefined,
    PLACEHOLDER,
  );
  const typed = /(?:^|[\s\uFFFC(«“"'])([$@/])([^\s\uFFFC$@]*)$/.exec(before);
  const words = typed?.[2] ?? "";
  // An amount, as in “$5”.
  if (typed === null || (typed[1] === "$" && /^\d/.test(words))) return null;
  return { sign: typed[1] as BriefTrigger["sign"], words, from: $from.pos - words.length - 1 };
};

/** Puts what was chosen in place of what was typed to find it. */
export const insertPick = (view: EditorView, trigger: BriefTrigger, pick: BriefPick) => {
  const { schema, selection, tr } = view.state;
  const put =
    pick.kind === "info"
      ? Fragment.from(
          schema.nodes[INFO]!.create({ step: pick.reference.step, path: [...pick.reference.path] }),
        )
      : // A file's link reads as its badge once a space follows it, which the text after it gives.
        Fragment.from(
          briefBlocks(schema, [
            {
              text:
                pick.kind === "skill"
                  ? `$${pick.name}`
                  : `${serializeComposerFileLink(pick.path)} `,
            },
          ])[0]?.firstChild,
        );
  const next = selection.$from.nodeAfter?.text?.[0] ?? "";
  tr.replaceWith(
    trigger.from,
    selection.from,
    /[\s.,;:!?)]/.test(next) ? put : put.append(Fragment.from(schema.text(" "))),
  );
  // Undone on its own, it gives back what was typed.
  view.dispatch(closeHistory(tr).scrollIntoView());
  view.focus();
};

/** Types the sign that opens the menu where the caret is, or at the end of a brief not typed in. */
export const typeSign = (editor: Editor, wasTypedIn: boolean) => {
  const { view } = editor;
  view.focus();
  if (!wasTypedIn) view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
  if (isInCode(view)) {
    // Code takes no badge: it goes on after it.
    const { $from } = view.state.selection;
    const { tr } = view.state;
    if (isInCodeBlock(view)) {
      tr.insert($from.after(), view.state.schema.nodes.paragraph!.create());
      tr.setSelection(TextSelection.create(tr.doc, $from.after() + 1));
    } else {
      tr.setSelection(TextSelection.create(tr.doc, $from.end())).setStoredMarks([]);
    }
    view.dispatch(tr);
  }
  const { $from } = view.state.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, PLACEHOLDER);
  const { tr } = view.state;
  view.dispatch(tr.insertText(/(?:^|\s)$/.test(before) ? "@" : " @").scrollIntoView());
};

/** Copies what is selected: Markdown for anywhere else, and the infos too for another brief. */
export const copySelection = (
  view: EditorView,
  data: DataTransfer,
  opened: OpenedBrief,
  nameOf: (info: { readonly step: string; readonly path: ReadonlyArray<string> }) => string,
): boolean => {
  const { doc, selection } = view.state;
  const value = selection.empty ? [] : copyBrief(doc, opened, selection.from, selection.to);
  if (value.length === 0) return false;
  const holder = document.createElement("div");
  holder.append(...view.serializeForClipboard(selection.content()).dom.childNodes);
  const copied = Option.getOrNull(writeCopied(value));
  if (copied !== null) holder.setAttribute(COPIED, copied);
  data.clearData();
  data.setData("text/html", holder.outerHTML);
  data.setData(
    "text/plain",
    value.map((part) => (isTextPart(part) ? part.text : nameOf(part.ref))).join(""),
  );
  return true;
};

const copiedIn = (data: DataTransfer): AutomationValue | null => {
  const html = data.getData("text/html");
  if (!html.includes(COPIED)) return null;
  const holder = new DOMParser().parseFromString(html, "text/html").querySelector(`[${COPIED}]`);
  return Option.getOrNull(readCopied(holder?.getAttribute(COPIED)));
};

/** What is pasted or dropped, read as a brief is; in code, as the characters it is made of. */
export const takeIn = (
  editor: Editor,
  data: DataTransfer,
  takesInfos: boolean,
  mark: (tr: Transaction) => Transaction,
): boolean => {
  const { view } = editor;
  const inCode = isInCode(view);
  const { text } = readPastedComposerClipboard(data, inCode);
  if (inCode) {
    if (text === "") return false;
    const line = isInCodeBlock(view) ? text : text.replace(/\n+/g, " ");
    view.dispatch(mark(view.state.tr.insertText(line)).scrollIntoView());
    return true;
  }
  const copied = takesInfos ? copiedIn(data) : null;
  // An info copied from another setting has only its own HTML to tell it.
  if (copied === null && takesInfos && data.getData("text/html").includes("data-automation-info")) {
    return false;
  }
  const value = copied ?? (text === "" ? [] : [{ text }]);
  if (value.length === 0) return false;
  return editor
    .chain()
    .command(({ tr }) => {
      mark(tr);
      return true;
    })
    .command(collapseShownMarkdownSource)
    .command(({ tr }) => {
      const { $from } = tr.selection;
      const isNested = ["listItem", "taskItem", "blockquote"].some((name) =>
        hasAncestor($from, name),
      );
      const blocks = briefBlocks(tr.doc.type.schema, value, isNested);
      // The edges join the line of the caret and the text after it, as typed lines do.
      const open = (node: ProseMirrorNode | undefined) => (node?.type.name === "paragraph" ? 1 : 0);
      tr.replaceSelection(new Slice(Fragment.from(blocks), open(blocks[0]), open(blocks.at(-1))));
      const { selection } = tr;
      if (selection instanceof NodeSelection && selection.node.isBlock) {
        // After a rule, on a line of its own: the next key would replace it.
        if (!tr.doc.resolve(selection.to).nodeAfter?.isTextblock) {
          tr.insert(selection.to, tr.doc.type.schema.nodes.paragraph!.create());
        }
        tr.setSelection(TextSelection.create(tr.doc, selection.to + 1));
      }
      tr.scrollIntoView();
      return true;
    })
    .run();
};

export const asPaste = (tr: Transaction) => markAsClipboardEdit(tr, "paste");
export const asCut = (tr: Transaction) => markAsClipboardEdit(tr, "cut");

/** Where the text at `at` is on the screen. */
export const placeAt = (view: EditorView, at: number): DOMRect => {
  const { bottom, left, top } = view.coordsAtPos(Math.min(at, view.state.doc.content.size), 1);
  return new DOMRect(left, top, 0, bottom - top);
};

/** Takes out the badge at `at`, or the code that shows as one, with the space it leaves in double. */
export const takeOutAt = (editor: Editor, at: number) =>
  editor
    .chain()
    // Code the caret is in shows its marks as text: it is code again first.
    .command(collapseShownMarkdownSource)
    .command(({ tr }) => {
      const from = tr.mapping.map(at);
      const node = tr.doc.nodeAt(from);
      if (node === null) return false;
      const $from = tr.doc.resolve(from);
      const $to = tr.doc.resolve(from + node.nodeSize);
      const isSpaced =
        ($from.parentOffset === 0 || /\s$/.test($from.nodeBefore?.text ?? "")) &&
        /^\s/.test($to.nodeAfter?.text ?? "");
      closeHistory(tr.delete(from, $to.pos + (isSpaced ? 1 : 0)));
      return true;
    })
    .focus()
    .run();

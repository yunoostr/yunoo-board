import { type Editor, Extension, InputRule, wrappingInputRule } from "@tiptap/core";
import { newlineInCode, splitBlockKeepMarks } from "@tiptap/pm/commands";
import type { NodeType, ResolvedPos } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";

import {
  convertCodeFenceOnEnter,
  exitCodeBlockOnClosingFence,
  exitCodeBlockOnTrailingBlankLines,
  indentedNewlineInCodeBlock,
  selectionInOneCodeBlock,
} from "~/composer-code-block";
import {
  collapseShownMarkdownSource,
  ComposerMarkdownSourceExtension,
} from "~/composer-markdown-source";
import { inlineMarkdownUnitMarks, MARKDOWN_SOURCE_MARK } from "~/composer-rich-text";
import {
  ComposerBlockExtensions,
  ComposerBoldExtension,
  ComposerCodeExtension,
  ComposerItalicExtension,
  ComposerListExtensions,
  ComposerStrikeExtension,
  ComposerTaskItemExtension,
  ComposerTaskListExtension,
  convertBulletItemToTask,
  splitOrLiftListItem,
} from "~/composer-rich-text-doc";
import {
  COMPOSER_UNDO_GROUP_DELAY,
  type ComposerChangeKind,
  groupUndoByChangeKind,
} from "~/composer-undo-grouping";

/** Wait for a character after '- ' so task markers reach their input rule before becoming bullets. */
function listMarkerInputRule(find: RegExp, listType: "bulletList" | "orderedList"): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range, match, chain }) => {
      const marker = match.groups?.marker ?? "-";
      const space = match.groups?.space ?? " ";
      const carried = match.groups?.carried ?? "";
      // Nested lists would serialize flat, so accept only top-level paragraphs.
      const $from = state.doc.resolve(range.from);
      if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null;
      const command = chain()
        .deleteRange(range)
        .wrapInList(
          listType,
          listType === "orderedList" ? { start: Number.parseInt(marker, 10) || 1 } : {},
        )
        .updateAttributes("listItem", { marker, space });
      (carried ? command.insertContent(carried) : command).run();
      return undefined;
    },
  });
}

const bulletToTaskInputRule = new InputRule({
  find: /^\[([ xX])\] $/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from);
    const item = $from.node(-1);
    if ($from.parent.type.name !== "paragraph" || item?.type.name !== "listItem") return null;
    if (!["-", "*", "+"].includes((item.attrs as { marker?: string }).marker ?? "")) return null;
    const checked = (match[1] ?? " ").toLowerCase() === "x";
    chain()
      .command(({ tr }) => {
        convertBulletItemToTask(tr, range.from, range.to, checked);
        return true;
      })
      .run();
    return undefined;
  },
});

function taskInputRule(type: NodeType): InputRule {
  const rule = wrappingInputRule({
    find: /^- \[([ xX])\] $/,
    type,
    getAttributes: (match) => ({ checked: match[1]?.toLowerCase() === "x" }),
  });
  return new InputRule({
    find: rule.find,
    handler: (props) =>
      props.state.doc.resolve(props.range.from).depth === 1 ? rule.handler(props) : null,
  });
}

export function hasAncestor($pos: ResolvedPos, name: string): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.name === name) return true;
  }
  return false;
}

const blockquoteInputRule = new InputRule({
  find: /^>(\s)$/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from);
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null;
    chain()
      .deleteRange(range)
      .wrapIn("blockquote", { prefix: `>${match[1] ?? " "}` })
      .run();
    return undefined;
  },
});

/** Require a space after *** or ___ to preserve bold typing. Lists and quotes cannot serialize rules. */
const horizontalRuleInputRule = new InputRule({
  find: /^(---|\*\*\*|___)\s?$/,
  handler: ({ state, range, match, chain }) => {
    const source = match[0] ?? "---";
    if (!source.startsWith("---") && !/\s$/.test(source)) return null;
    const $from = state.doc.resolve(range.from);
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null;
    chain()
      .deleteRange(range)
      .setHorizontalRule()
      .command(({ tr }) => {
        const $pos = tr.selection.$from;
        const index = $pos.index(0) - 1;
        if (index < 0) return true;
        const rulePos = $pos.posAtIndex(index, 0);
        const rule = tr.doc.nodeAt(rulePos);
        if (rule?.type.name === "horizontalRule") {
          tr.setNodeMarkup(rulePos, undefined, { ...rule.attrs, source });
        }
        return true;
      })
      .run();
    return undefined;
  },
});

/** Require a space to preserve PR references; lists and quotes cannot serialize headings. */
const headingInputRule = new InputRule({
  find: /^(#{1,6})(\s)$/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from);
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null;
    chain()
      .deleteRange(range)
      .setNode("heading", { level: match[1]?.length ?? 1, space: match[2] ?? " " })
      .run();
    return undefined;
  },
});

export function isInCodeBlock(view: EditorView): boolean {
  return view.state.selection.$from.parent.type.spec.code === true;
}

/** Pasted links and completion triggers stay literal in code, including inline code shown as its Markdown source. */
export function isInCode(view: EditorView): boolean {
  if (isInCodeBlock(view)) return true;
  const {
    selection: { $from },
    schema,
  } = view.state;
  if (schema.marks.code?.isInSet($from.marks())) return true;
  const sourceType = schema.marks[MARKDOWN_SOURCE_MARK];
  if (!sourceType) return false;
  const regions: { from: number; to: number }[] = [];
  $from.parent.forEach((child, offset) => {
    if (!sourceType.isInSet(child.marks)) return;
    const last = regions.at(-1);
    if (last?.to === offset) last.to += child.nodeSize;
    else regions.push({ from: offset, to: offset + child.nodeSize });
  });
  const caret = $from.parentOffset;
  const region = regions.find(({ from, to }) => from <= caret && caret <= to);
  if (!region) return false;
  // Shown source keeps its delimiters as text, so parse it to see whether the caret sits in a code span.
  const units = inlineMarkdownUnitMarks(
    $from.parent.textBetween(region.from, region.to, undefined, "￼"),
  );
  const at = caret - region.from;
  return Boolean(units[at - 1]?.includes("code") || units[at]?.includes("code"));
}

/** Decide grouping in dispatch middleware before the history plugin applies the transaction. */
export const ComposerUndoGroupingExtension = Extension.create<
  Record<string, never>,
  { previous: ComposerChangeKind | null }
>({
  name: "composer-undo-grouping",
  addStorage() {
    return { previous: null };
  },
  dispatchTransaction({ transaction, next }) {
    this.storage.previous = groupUndoByChangeKind(transaction, this.storage.previous);
    next(transaction);
  },
});

export const ComposerStarterKit = StarterKit.configure({
  blockquote: false,
  bulletList: false,
  codeBlock: false,
  heading: false,
  horizontalRule: false,
  listItem: false,
  link: false,
  orderedList: false,
  underline: false,
  dropcursor: false,
  gapcursor: false,
  trailingNode: false,
  code: false,
  listKeymap: false,
  undoRedo: { newGroupDelay: COMPOSER_UNDO_GROUP_DELAY },
  italic: false,
  bold: false,
  strike: false,
  paragraph: false,
});

/** Markdown written as it reads: its marks, lists, quotes, headings and rules. */
export const ComposerRichWritingExtensions = [
  ComposerMarkdownSourceExtension,
  ComposerItalicExtension,
  ComposerBoldExtension,
  ComposerStrikeExtension,
  ComposerCodeExtension,
  ...ComposerBlockExtensions.map((extension) =>
    extension.name === "blockquote"
      ? extension.extend({
          addInputRules() {
            return [blockquoteInputRule];
          },
        })
      : extension.name === "horizontalRule"
        ? extension.extend({
            addInputRules() {
              return [horizontalRuleInputRule];
            },
          })
        : extension.name === "heading"
          ? extension.extend({
              addInputRules() {
                return [headingInputRule];
              },
            })
          : extension,
  ),
  ...ComposerListExtensions.map((extension) =>
    extension.name === "listItem"
      ? extension
      : extension.extend({
          addInputRules() {
            return this.name === "bulletList"
              ? [
                  listMarkerInputRule(/^(?<marker>[*+])(?<space>\s)$/, "bulletList"),
                  listMarkerInputRule(
                    /^(?<marker>-)(?<space>[ \t]+)(?<carried>[^\s[])$/,
                    "bulletList",
                  ),
                ]
              : [listMarkerInputRule(/^(?<marker>\d{1,9}[.)])(?<space>\s)$/, "orderedList")];
          },
        }),
  ),
  ComposerTaskListExtension,
  ComposerTaskItemExtension.extend({
    addInputRules() {
      return [taskInputRule(this.type), bulletToTaskInputRule];
    },
  }),
];

/** Enter in a block of code, or on the line that opens one; null anywhere else. */
export function enterInCode(view: EditorView): boolean | null {
  if (selectionInOneCodeBlock(view.state)) {
    const dispatch = (tr: typeof view.state.tr) => view.dispatch(tr.scrollIntoView());
    return (
      exitCodeBlockOnClosingFence(view.state, dispatch) ||
      exitCodeBlockOnTrailingBlankLines(view) ||
      indentedNewlineInCodeBlock(view.state, dispatch) ||
      newlineInCode(view.state, dispatch)
    );
  }
  return convertCodeFenceOnEnter(view.state, (tr) => view.dispatch(tr)) ? true : null;
}

/** Enter outside code: goes on with the list or leaves it, leaves a quote, or parts the line. */
export function newLineInRichText(editor: Editor): boolean {
  if (splitOrLiftListItem(editor, collapseShownMarkdownSource)) return true;
  const { $from } = editor.state.selection;
  if (
    hasAncestor($from, "blockquote") &&
    $from.parent.content.size === 0 &&
    editor.commands.lift("blockquote")
  ) {
    return true;
  }
  // Parse shown Markdown first, or the split leaves each half with one delimiter.
  return editor
    .chain()
    .command(collapseShownMarkdownSource)
    .command(({ state, dispatch }) => splitBlockKeepMarks(state, dispatch))
    .scrollIntoView()
    .run();
}

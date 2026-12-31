import { type Editor, Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

export type ComposerDictationDecoration = {
  /** The selection the transcript will replace; `from === to` at a caret. */
  readonly from: number;
  readonly to: number;
  readonly committed: string;
  readonly tentative: string;
};

const DictationPreviewKey = new PluginKey<DecorationSet>("composer-dictation-preview");
const PREVIEW_SELECTOR = "[data-composer-dictation-preview]";

function textSpan(text: string, className: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  return span;
}

// Hidden from screen readers: the words keep changing, and the final text lands in the field.
function previewElement(preview: ComposerDictationDecoration): HTMLElement {
  const root = document.createElement("span");
  root.dataset.composerDictationPreview = "";
  root.setAttribute("aria-hidden", "true");
  root.contentEditable = "false";
  root.className = "pointer-events-none select-none";
  if (preview.from !== preview.to) root.classList.add("ms-1");
  root.append(
    textSpan(preview.committed, ""),
    textSpan("", "ms-px inline-block h-[1.2em] w-px bg-foreground align-text-bottom"),
    textSpan(preview.tentative, "text-muted-foreground italic"),
  );
  return root;
}

function decorate(
  doc: Parameters<typeof DecorationSet.create>[0],
  preview: ComposerDictationDecoration | null,
) {
  if (!preview) return DecorationSet.empty;
  const { from, to, committed, tentative } = preview;
  return DecorationSet.create(doc, [
    ...(from < to ? [Decoration.inline(from, to, { class: "bg-foreground/10" })] : []),
    Decoration.widget(to, () => previewElement(preview), {
      side: 1,
      ignoreSelection: true,
      key: JSON.stringify([from === to, committed, tentative]),
    }),
  ]);
}

/** Draws live dictation over the draft. A decoration: the document, undo and sends never see it. */
export const ComposerDictationPreviewExtension = Extension.create({
  name: "composer-dictation-preview",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: DictationPreviewKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, old) => {
            const next: ComposerDictationDecoration | null | undefined =
              tr.getMeta(DictationPreviewKey);
            return next === undefined ? old.map(tr.mapping, tr.doc) : decorate(tr.doc, next);
          },
        },
        props: { decorations: (state) => DictationPreviewKey.getState(state) },
      }),
    ];
  },
});

/** How far the live text's end is below the editor's own visible box; null without live text. */
function hiddenBelow(view: EditorView): number | null {
  const preview = view.dom.querySelector(PREVIEW_SELECTOR);
  if (!preview) return null;
  const end = Array.from(preview.getClientRects()).at(-1);
  if (!end) return null;
  const padding = parseFloat(getComputedStyle(view.dom).paddingBottom);
  return end.bottom - (view.dom.getBoundingClientRect().bottom - padding);
}

/** Only the editor's own box scrolls: the conversation behind it must not move. */
function revealDictationPreview(view: EditorView): void {
  const below = hiddenBelow(view);
  if (below !== null && below > 0) view.dom.scrollTop += below;
  else if (below !== null) {
    const top = view.dom.querySelector(PREVIEW_SELECTOR)?.getBoundingClientRect().top;
    const above = top === undefined ? 0 : view.dom.getBoundingClientRect().top - top;
    if (above > 0) view.dom.scrollTop -= Math.min(above, -below);
  }
}

/** Shows `preview`, keeping its end in view unless the person scrolled away from it. */
export function showDictationPreview(
  editor: Editor,
  preview: ComposerDictationDecoration | null,
): void {
  const { state, view } = editor;
  const shown = DictationPreviewKey.getState(state);
  if (!preview && (!shown || shown === DecorationSet.empty)) return;
  const tr = state.tr.setMeta(DictationPreviewKey, preview);
  if (!editor.isInitialized) {
    // A composer that opens on a running dictation has no DOM to measure yet.
    view.updateState(state.apply(tr));
    window.requestAnimationFrame(() => {
      if (!editor.isDestroyed) revealDictationPreview(editor.view);
    });
    return;
  }
  const before = hiddenBelow(view);
  view.dispatch(tr);
  if (preview && (before === null || before <= 1)) revealDictationPreview(view);
}

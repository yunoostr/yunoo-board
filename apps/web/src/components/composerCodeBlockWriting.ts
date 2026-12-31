import { ReactNodeViewRenderer } from "@tiptap/react";

import { ComposerCodeBlockExtension } from "~/composer-rich-text-doc";
import { resolveDiffThemeName } from "~/lib/diffRendering";
import { ComposerCodeBlockNodeView } from "./chat/ComposerCodeBlockNodeView";
import { composerCodeBlockHighlight } from "./composerCodeBlockHighlight";

/** A block of code as the composer draws it, colored, with its header. */
export const ComposerCodeBlockWriting = [
  ComposerCodeBlockExtension.extend({
    addNodeView() {
      return ReactNodeViewRenderer(ComposerCodeBlockNodeView, {
        // Tiptap shields only the button; header clicks would move ProseMirror's selection.
        stopEvent: ({ event }) =>
          event.target instanceof Element &&
          event.target.closest(".chat-markdown-codeblock-header") !== null,
      });
    },
    // Tiptap's fence rule allows unserializable lists/quotes; use top-level Enter instead.
    addInputRules() {
      return [];
    },
  }),
  composerCodeBlockHighlight({
    resolveTheme: () =>
      resolveDiffThemeName(document.documentElement.classList.contains("dark") ? "dark" : "light"),
  }),
];

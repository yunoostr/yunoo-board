import { defineRule } from "@oxlint/plugins";

const PULL_REQUEST_GLYPH_NAMES = new Set([
  "arrow.triangle.pull",
  "arrow.triangle.merge",
  "git.pull-request.closed",
  "git.pull-request.draft",
  "square.3.layers.3d",
]);

const MESSAGE =
  "Pick a glyph by meaning from PullRequestGlyph in apps/mobile/src/features/pull-requests/pullRequestGlyphs.ts so every surface draws the same pull request the same way.";

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow pull request symbol names as string literals in mobile code; the import restriction that guards web cannot see string names.",
    },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value !== "string" || !PULL_REQUEST_GLYPH_NAMES.has(node.value)) return;
        context.report({ node, message: MESSAGE });
      },
      TemplateElement(node) {
        if (!PULL_REQUEST_GLYPH_NAMES.has(node.value.cooked ?? "")) return;
        context.report({ node, message: MESSAGE });
      },
    };
  },
});

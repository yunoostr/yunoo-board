import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("yunoo/no-mobile-pull-request-glyph-literals", {
  filename: "apps/mobile/src/features/threads/PullRequestBadge.tsx",
});

describe("yunoo/no-mobile-pull-request-glyph-literals", () => {
  rule.valid(
    "allows unrelated symbols and copy that mentions pull requests",
    `
      const branch = <SymbolView name="arrow.triangle.branch" />;
      const label = "Merge pull request";
    `,
  );

  rule.invalid(
    "reports a pull request glyph in a JSX attribute",
    `const badge = <SymbolView name="arrow.triangle.pull" />;`,
    (output) => {
      assert.match(output, /PullRequestGlyph/);
    },
  );

  rule.invalid("reports glyphs in template literals", "const name = `square.3.layers.3d`;");
});

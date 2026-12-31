import { expect, it } from "vite-plus/test";

import { openRemarks, remarkLine } from "./remarks";

it("reads the first line that says something, without its marks", () => {
  expect(remarkLine("<!-- bot:1 -->\n\n### **Bug**: the `list` keeps an address twice\nmore")).toBe(
    "Bug: the list keeps an address twice",
  );
  expect(remarkLine("> 1. See [the rule](https://example.com)")).toBe("See the rule");
  expect(remarkLine("```ts\nconst a_b = 2 * 3;\n```")).toBe("const a_b = 2 * 3;");
  expect(remarkLine('<img src="x.png">\n')).toBe("");
});

it("keeps the remarks nobody settled, on a line or on the whole change", () => {
  const comment = { id: "c", author: null, body: "b", createdAt: "2026-12-30T10:00:00Z", url: "" };
  const thread = {
    path: "a.ts",
    line: 1,
    side: "right" as const,
    isOutdated: false,
    comments: [comment],
  };
  const overview = { ...thread, path: null, line: null, id: "whole", isResolved: false };
  expect(
    openRemarks({
      reviewThreads: [
        { ...thread, id: "open", isResolved: false },
        { ...thread, id: "settled", isResolved: true },
        { ...thread, id: "empty", isResolved: false, comments: [] },
      ],
      overviewThreads: [overview],
    }).map((remark) => remark.id),
  ).toEqual(["open", "whole"]);
  expect(openRemarks(null)).toEqual([]);
});

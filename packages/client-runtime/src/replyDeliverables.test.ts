import { describe, expect, it } from "vite-plus/test";

import { splitReplyDeliverables } from "./replyDeliverables.ts";

const cwd = "/work/class";
const pr = "https://github.com/acme/class/pull/42";

describe("splitReplyDeliverables", () => {
  it("takes the links that stand alone at the end, pull requests first", () => {
    const text = [
      "The page is ready, see [notes.md](/work/class/notes.md).",
      "",
      "## Files",
      "",
      "- [announcement.md](/work/class/out/announcement.md)",
      "- [poster](<out/my poster.svg>)",
      "",
      `PR: ${pr}`,
    ].join("\n");
    expect(splitReplyDeliverables(text, cwd)).toEqual({
      body: "The page is ready, see [notes.md](/work/class/notes.md).\n\n## Files",
      deliverables: [
        { kind: "change-request", url: pr, text: null },
        {
          kind: "file",
          path: "/work/class/out/announcement.md",
          relativePath: null,
          text: null,
          markdown: "[announcement.md](/work/class/out/announcement.md)",
        },
        {
          kind: "file",
          path: "/work/class/out/my poster.svg",
          relativePath: "out/my poster.svg",
          text: "poster",
          markdown: "[poster](<out/my poster.svg>)",
        },
      ],
    });
  });

  it("keeps what the agent wrote on a link, unless the row says it anyway", () => {
    const text = [
      "- [Minutes, to read before Monday](/work/class/out/cr.md)",
      "- [The same, to print](/work/class/out/cr.md)",
      "- [`out/cr.md`](/work/class/out/cr.md)",
      "- [cr.md](/work/class/out/cr.md)",
      `- [Sign-up page, to merge first](${pr})`,
      `- [PR #42](${pr})`,
      `- [PR #43](${pr})`,
    ].join("\n");
    expect(
      splitReplyDeliverables(text, cwd).deliverables.map((entry) => [entry.kind, entry.text]),
    ).toEqual([
      ["change-request", "Sign-up page, to merge first"],
      ["change-request", null],
      ["change-request", "PR #43"],
      ["file", "Minutes, to read before Monday"],
      ["file", "The same, to print"],
      ["file", null],
    ]);
  });

  it.each([
    ["a file inside a sentence", "I wrote [a.md](/work/class/a.md)."],
    ["a file with a comment", "- [a.md](/work/class/a.md): now shorter"],
    ["a list where one item is a sentence", "- [a.md](/work/class/a.md)\n- and the rest"],
    ["links before the last sentence", "[a.md](/work/class/a.md)\n\nTell me what you think."],
    ["a line of code", "[a.ts:12](/work/class/a.ts:12)"],
    ["a folder", "[out](/work/class/out/)"],
    ["a bare name, which a search resolves", "[a.md](a.md)"],
    ["a file outside the workspace", "[a.md](/work/class-private/a.md)"],
    ["a path that climbs out of the workspace", "[a.md](/work/class/../a.md)"],
    ["a file in the home folder", "[a.md](~/a.md)"],
    ["a list where one file is outside", "- [a.md](/work/class/a.md)\n- [b.md](/tmp/b.md)"],
    ["a website", "[docs](https://example.com/a.md)"],
    ["a comment on a pull request", `[remark](${pr}#issuecomment-1)`],
    ["a pull request behind another label", `Blocked by: ${pr}`],
    ["a link inside a code block", "```md\n[a.md](/work/class/a.md)\n```"],
    [
      "an inventory",
      Array.from({ length: 11 }, (_, i) => `- [${i}.md](/work/class/${i}.md)`).join("\n"),
    ],
  ])("leaves %s in the reply", (_name, text) => {
    expect(splitReplyDeliverables(text, cwd)).toEqual({ body: text, deliverables: [] });
  });
});

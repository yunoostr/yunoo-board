import { describe, expect, it } from "vite-plus/test";

import { citedPath, placesOfFile } from "./briefFiles.logic";

const ROOTS = ["/work/pottery", "/home/bots/felix"];

describe("the files a brief names", () => {
  it.each([
    ["docs/plan.md", ["/work/pottery/docs/plan.md", "/home/bots/felix/docs/plan.md"]],
    ["./plan.md:12", ["/work/pottery/plan.md", "/home/bots/felix/plan.md"]],
    ["/home/bots/felix/skills/a.md", ["/home/bots/felix/skills/a.md"]],
    // Nothing outside the project and the bot's folder is looked at.
    ["/etc/passwd", []],
    ["/work/pottery-old/a.md", []],
    ["/work/pottery/../secret.md", []],
    ["../secret.md", []],
    ["docs/../../secret.md", []],
    ["~/secret.md", []],
    ["~bob/secret.md", []],
    ["//host/share/a.md", []],
    ["\\\\host\\share\\a.md", []],
  ])("looks for %s only in its folders", (path, places) => {
    expect(placesOfFile(path, ROOTS)).toEqual(places);
  });

  it("tells a path from other code", () => {
    const codes = ["docs/plan.md", "menu.ts:4", "pnpm build", "review", "a.b()", "$HOME/x", "1.5"];
    expect(codes.filter((code) => citedPath(code) !== null)).toEqual(["docs/plan.md", "menu.ts:4"]);
  });
});

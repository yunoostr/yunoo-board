import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { readDesign } from "./design.ts";

const read = (file: string) => NodeFS.readFileSync(new URL(file, import.meta.url), "utf8");
const app = read("../web/src/new-design.css");

describe("the colors of the docs", () => {
  it("has every value of the app that theme.css uses, in light and in dark", () => {
    const { css } = readDesign(app);
    const [light = "", dark = ""] = css.split(':root[data-theme="dark"]');
    const defined = (block: string) => new Set(block.match(/--nd-[\w-]+(?=:)/g));
    const used = new Set(read("theme.css").match(/--nd-[\w-]+/g));
    expect(used.size).toBeGreaterThan(10);
    expect([...used].filter((name) => !defined(light).has(name))).toEqual([]);
    expect(defined(dark).size).toBeGreaterThan(10);
  });

  it("names what it no longer finds in the app", () => {
    expect(() => readDesign(app.replace("@variant dark {", "@media dark {"))).toThrow(
      'apps/docs/design.ts: no "@variant dark {" in apps/web/src/new-design.css.',
    );
  });
});

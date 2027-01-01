// @effect-diagnostics-next-line nodeBuiltinImport:off -- Reads the shipped page, not a module.
import * as NodeFS from "node:fs";

import { expect, it } from "vite-plus/test";

it("keeps the page's address from the sites its images come from", () => {
  const page = NodeFS.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const head = page.slice(0, page.indexOf("<script"));
  // Before the first request, and `same-origin` so the app's own server still sees it.
  expect(head).toContain('<meta name="referrer" content="same-origin" />');
});

import { expect } from "e2e";

import { test, WEB } from "./yunoo.ts";

test(
  "An automatic project monogram keeps a Tai Tham stacked initial intact",
  WEB,
  async ({ yunoo, app, browser }) => {
    await yunoo.project("ᨠ᩠ᨠ Alpha");
    await yunoo.open();
    await yunoo.draft("ᨠ᩠ᨠ Alpha");

    // The monogram tile is aria-hidden, so it has no accessible role or name.
    const monogram = browser.locator("[data-slot=project-monogram] text").first();
    await monogram.waitFor({ timeout: 120_000 });
    await app.screenshot("project-monogram");
    expect(await monogram.textContent()).toBe("ᨠ᩠ᨠA");
  },
);

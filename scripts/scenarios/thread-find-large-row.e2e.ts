import { expect } from "e2e";

import { test, WEB } from "./yunoo.ts";

test("Find highlights a row with 200,000 matches", WEB, async ({ yunoo, app, screen, browser }) => {
  const project = await yunoo.project("find-proof");
  await yunoo.thread({ project, title: "Large row proof", messages: ["go"] });
  await yunoo.open();
  const thread = screen.getByRole("button", /^Large row proof,/);
  await expect(thread).toBeVisible({ timeout: 120_000 });
  await thread.tap();
  await expect(screen.getByText("first fixture turn complete", { exact: false })).toBeVisible();
  await browser.keyboard.press("ControlOrMeta+f");
  const find = screen.getByRole("searchbox", "Find in thread");
  await expect(find).toBeVisible();
  // A DOM fixture reaches the real highlight effect without a giant replay recording.
  await browser.evaluate(`(() => {
    const scope = [...document.querySelectorAll("[data-thread-find-text]")].find((element) =>
      element.textContent.includes("first fixture turn complete"),
    );
    if (!scope) throw new Error("The replayed response is not mounted");
    scope.textContent = "e x".repeat(200_000);
    Object.assign(scope.style, { maxHeight: "180px", overflow: "hidden" });
    return true;
  })()`);
  await find.fill("e");
  try {
    // Find paints only the matches within a screen of the viewport (`matchesInZone`), so the row
    // registers some of its 200,000 matches, and the active one, without hanging the page.
    await expect
      .poll(() => browser.evaluate<number>(`CSS.highlights.get("yunoo-thread-find")?.size ?? 0`))
      .toBeGreaterThan(0);
    await expect
      .poll(() =>
        browser.evaluate<number>(`CSS.highlights.get("yunoo-thread-find-active")?.size ?? 0`),
      )
      .toBe(1);
  } finally {
    await app.screenshot("large-row-find");
  }
});

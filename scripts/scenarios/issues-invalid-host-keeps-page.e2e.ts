import { expect } from "e2e";

import { test, WEB } from "./yunoo.ts";

test("An invalid host filter keeps the Issues page open", WEB, async ({ yunoo, app, browser }) => {
  await yunoo.project("demo");
  await yunoo.open("/issues?host=true");

  await app.screenshot("issues-invalid-host");
  await expect(browser.locator("h1")).toHaveText("Issues");
});

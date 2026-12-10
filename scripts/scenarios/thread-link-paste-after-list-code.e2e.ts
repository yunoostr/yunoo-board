/// <reference lib="dom" />
import { LEGACY_HOSTED_THREAD_LINK_ORIGIN } from "@yunoo/shared/legacyBrand";
import { expect } from "e2e";

import { environmentId, runPromise, test, WEB } from "./yunoo.ts";

test(
  "A thread link pasted after a list code example becomes a chip",
  WEB,
  async ({ yunoo, app, browser, screen }) => {
    const project = await yunoo.project("demo");
    const source = await yunoo.thread({
      project,
      title: "Release checklist",
      messages: ["Checklist"],
    });
    const target = await yunoo.thread({ project, title: "Release notes", messages: ["Notes"] });
    const environment = await runPromise(environmentId(app.baseUrl ?? ""));
    const href = `${LEGACY_HOSTED_THREAD_LINK_ORIGIN}/threads/${environment}/${encodeURIComponent(source.threadId)}`;
    await yunoo.open(target);
    await screen.getByRole("textbox").tap();

    await browser.evaluate((text) => {
      const editor = document.activeElement;
      if (!(editor instanceof HTMLElement) || !editor.isContentEditable) {
        throw new Error("The composer is not focused");
      }
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      editor.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
      return null;
    }, `- \`\`\`text\n  example\n\nSee [Release checklist](${href})`);

    await app.screenshot("pasted-thread-link");
    await expect(browser.locator('[role="textbox"] [data-slot="context-chip-label"]')).toHaveText(
      "Release checklist",
    );
  },
);

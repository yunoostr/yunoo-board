import { expect } from "e2e";

import { test, WEB } from "./yunoo.ts";

test(
  "Quoted thread search finds an acronym before an accented title word",
  WEB,
  async ({ yunoo, app, screen }) => {
    const project = await yunoo.project("demo");
    const composed = "Open APIÉditeur";
    const decomposed = "Open APIE\u0301diteur";
    const shouted = "Open APIE\u0301DITEUR";
    await yunoo.thread({ project, title: shouted, messages: ["Start"] });
    await yunoo.thread({ project, title: decomposed, messages: ["Start"] });
    const thread = await yunoo.thread({ project, title: composed, messages: ["Start"] });
    await yunoo.open(thread);

    await screen.getByRole("combobox", "Search threads").fill('"open api"');
    const results = screen.getByRole("listbox", "Thread search results");
    await results.getByText(composed, { exact: true }).waitFor();
    await app.screenshot("quoted-acronym-title-results");
    await expect(results.getByText(decomposed, { exact: true })).toBeVisible();
    await expect(results.getByText(shouted, { exact: true })).toBeHidden();
  },
);

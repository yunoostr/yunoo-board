import { expect } from "e2e";

import { test, WEB } from "./yunoo.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ yunoo, app, screen }) => {
    const project = await yunoo.project("demo");
    const thread = await yunoo.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await yunoo.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);

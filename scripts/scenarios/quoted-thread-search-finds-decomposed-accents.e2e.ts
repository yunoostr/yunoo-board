import { expect } from "e2e";

import { test, WEB } from "./yunoo.ts";

test(
  "Quoted search finds messages with a decomposed accent before a space",
  WEB,
  async ({ yunoo, app, browser, screen }) => {
    const project = await yunoo.project("demo");
    await yunoo.open("/");
    await screen.getByRole("button", "New thread in demo", { exact: true }).first().waitFor();
    for (const [title, message] of [
      ["First notes", "Café install"],
      ["Second notes", "Cafe\u0301 install"],
    ] as const) {
      const thread = await yunoo.thread({ project, title, messages: ["Start"] });
      await yunoo.open(thread);
      await screen.getByText("first fixture turn complete").waitFor();
      const composer = screen.getByRole("textbox");
      await composer.fill(message);
      await composer.press("Enter");
      await screen.getByText("second fixture turn complete").waitFor();
    }

    await browser.keyboard.press("ControlOrMeta+k");
    const palette = screen.getByRole("dialog", "Command palette");
    await palette.getByRole("combobox").fill('"cafe install"');
    await palette.getByText("First notes", { exact: true }).waitFor();

    await app.screenshot("quoted-message-results");
    await expect(palette.getByText("Second notes", { exact: true })).toBeVisible();
  },
);

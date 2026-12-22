import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { YUNOO_HOME } from "../e2e.config.ts";
import { runPromise, test, WEB } from "./yunoo.ts";

test(
  "Editing one inherited shortcut keeps the other shortcut for the same command",
  WEB,
  async ({ yunoo, app, screen }) => {
    await yunoo.project("inherited-shortcuts");
    const keybindingsPath = `${YUNOO_HOME}/userdata/keybindings.json`;
    const original = await runPromise(
      Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(keybindingsPath)),
    );

    try {
      await runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.writeFileString(
            keybindingsPath,
            '[{ "key": "enter", "command": "commandPalette.toggle", "when": "!rightPanelOpen" }]\n',
          ),
        ),
      );
      await yunoo.open("/settings/keybindings");
      const search = screen.getByLabel("Search keybindings");
      await search.fill("Command Palette");
      await screen
        .getByRole("button", "Edit shortcut for Command Palette: Toggle: Enter")
        .waitFor();

      await search.fill("Chat: New");
      // macOS shows the shortcuts as ⌘N and ⇧⌘O.
      const unchanged = screen.getByRole("button", /^Edit shortcut for Chat: New: (Ctrl\+N|⌘N)$/);
      await unchanged.waitFor();
      await screen.getByRole("button", /^Edit shortcut for Chat: New: (Ctrl\+Shift\+O|⇧⌘O)$/).tap();
      await screen.getByRole("textbox", "Keybinding for Chat: New", { exact: true }).press("F8");
      await screen.getByRole("button", "Save", { exact: true }).tap();
      await screen
        .getByRole("button", "Edit shortcut for Chat: New: F8", { exact: true })
        .waitFor();

      try {
        await expect(unchanged).toBeVisible();
      } finally {
        await app.screenshot("chat-new-shortcuts-after-edit");
      }
    } finally {
      await runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.writeFileString(keybindingsPath, original),
        ),
      );
    }
  },
);

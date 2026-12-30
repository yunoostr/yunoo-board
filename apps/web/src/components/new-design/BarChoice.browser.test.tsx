import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  getClientSettings,
} from "../../hooks/useSettings";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { BarChoice } from "./BarChoice";

it("chooses what the bar lists, with the pointer or the arrows, and saves it at once", async () => {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, newDesignEnabled: true });
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using screen = await render(
    <SettingsScopeProvider search={{}} onChange={() => {}} deviceOnly>
      <BarChoice />
    </SettingsScopeProvider>,
  );
  const bots = screen.getByRole("radio", { name: "Bots" });
  const threads = screen.getByRole("radio", { name: "Threads" });
  await expect.element(bots).toBeChecked();
  await expect.element(bots).toHaveAccessibleDescription("One row per bot, its threads in tabs");

  await threads.click();
  await expect.element(threads).toBeChecked();
  await expect.element(bots).not.toBeChecked();
  expect(getClientSettings()).toMatchObject({
    sidebarMode: "threads",
    sidebarModeNoticePending: false,
  });

  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(bots).toBeChecked();
  expect(getClientSettings().sidebarMode).toBe("bots");
});

import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  getClientSettings,
} from "../../hooks/useSettings";
import { SidebarProvider } from "../ui/sidebar";
import { NewDesignNotice } from "./NewDesignNotice";

function open(newDesignNoticePending: boolean) {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, newDesignNoticePending });
  return render(
    <SidebarProvider>
      <NewDesignNotice />
    </SidebarProvider>,
  );
}

it("goes away for good once read", async () => {
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using screen = await open(true);
  const note = screen.getByRole("region", { name: "Yunoo has a new design" });
  await expect.element(note).toBeVisible();
  await note.getByRole("button", { name: "Got it" }).click();
  await expect.element(note).not.toBeInTheDocument();
  expect(getClientSettings().newDesignNoticePending).toBe(false);
});

it("says nothing to a new install", async () => {
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using screen = await open(false);
  await expect.element(screen.getByRole("region")).not.toBeInTheDocument();
});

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

function open(newDesignNoticePending: boolean, newDesignEnabled = true) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    newDesignEnabled,
    newDesignNoticePending,
  });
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
  expect(getClientSettings()).toMatchObject({
    newDesignEnabled: true,
    newDesignNoticePending: false,
  });
});

it("leads to the setting that brings the previous design back", async () => {
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using screen = await open(true);
  await screen.getByRole("button", { name: "Settings" }).click();
  await expect
    .poll(() => screen.router!.state.location)
    .toMatchObject({ pathname: "/settings/labs", hash: "new-design" });
});

it("says nothing to a new install", async () => {
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using screen = await open(false);
  await expect.element(screen.getByRole("region")).not.toBeInTheDocument();
});

it("says nothing to someone who turned the new design off", async () => {
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using screen = await open(true, false);
  await expect.element(screen.getByRole("region")).not.toBeInTheDocument();
});

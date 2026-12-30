import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../../test/render";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../../settings/settingsLayout";

// The thread list needs live environments; the frame only gives it a place.
vi.mock(import("../../Sidebar"), () => ({ default: (() => null) as never }));

import { AppFrame } from "../AppFrame";
import { SettingsFrame } from "./SettingsFrame";

function OpenSettings({ pathname }: { readonly pathname: string }) {
  return (
    <AppFrame>
      <SettingsFrame navPathname={pathname} pathname={pathname} tools={null}>
        <SettingsPageContainer>
          <SettingsSection id="appearance" title="Display">
            <SettingsRow id="chat-width" title="Chat width" />
          </SettingsSection>
        </SettingsPageContainer>
      </SettingsFrame>
    </AppFrame>
  );
}

it("lists every section and names the open page", async () => {
  await page.viewport(1440, 900);
  await using screen = await render(<OpenSettings pathname="/settings/appearance" />, {
    router: "/settings/appearance",
  });
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  await expect.element(sections).toBeVisible();
  await expect
    .element(sections.getByRole("button", { name: "Appearance" }))
    .toHaveAttribute("aria-current", "page");
  for (const group of ["Agents", "Code", "Connections", "Yunoo"]) {
    await expect.element(sections.getByRole("group", { name: group })).toBeVisible();
  }
  await expect.element(page.getByRole("heading", { level: 1, name: "Appearance" })).toBeVisible();

  await sections.getByRole("button", { name: "Chat", exact: true }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/settings/chat"));
});

it("finds a setting from the keyboard and leaves the focus on it", async () => {
  await page.viewport(1440, 900);
  await using screen = await render(<OpenSettings pathname="/settings/appearance" />, {
    router: "/settings/appearance",
  });
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();

  await userEvent.keyboard("/");
  const search = page.getByRole("combobox", { name: "Search settings" });
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("chat width");
  await expect.element(page.getByRole("option", { name: /Chat width/ })).toBeVisible();
  await userEvent.keyboard("{Enter}");

  await expect.element(search).not.toBeInTheDocument();
  await vi.waitFor(() => expect(document.activeElement?.id).toBe("chat-width"));
  expect(screen.router?.state.location.pathname).toBe("/settings/appearance");

  // Esc closes the search alone, and the magnifier takes the focus back.
  await userEvent.keyboard("/");
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Search settings" })).toHaveFocus();
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
});

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, render } from "../../../../test/render";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../../settings/settingsLayout";

// The thread list needs live environments; the frame only gives it a place.
vi.mock(import("../../Sidebar"), () => ({ default: (() => null) as never }));

import { AppFrame } from "../AppFrame";
import { SettingsFrame } from "./SettingsFrame";

function OpenSettings() {
  const pathname = useLocation({ select: (location) => location.pathname });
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

/** The settings on a route of their own, so a link that only changes the hash stays on the page. */
function settingsRouter() {
  const root = createRootRoute();
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/settings/$",
    component: OpenSettings,
  });
  return createRouter({
    routeTree: root.addChildren([settings]),
    history: createMemoryHistory({ initialEntries: ["/settings/appearance"] }),
  });
}

it("lists every section and names the open page", async () => {
  await page.viewport(1440, 900);
  const router = settingsRouter();
  await using _screen = await render(<RouterProvider router={router} />, { router: false });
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
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/settings/chat"));
});

it("finds a setting from the keyboard and leaves the focus on it", async () => {
  await page.viewport(1440, 900);
  const router = settingsRouter();
  await using _screen = await render(<RouterProvider router={router} />, { router: false });
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();

  await userEvent.keyboard("/");
  const search = page.getByRole("combobox", { name: "Search settings" });
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("chat width");
  await expect.element(page.getByRole("option", { name: /Chat width/ })).toBeVisible();
  await userEvent.keyboard("{Enter}");

  await expect.element(search).not.toBeInTheDocument();
  await vi.waitFor(() => expect(document.activeElement?.id).toBe("chat-width"));
  expect(router.state.location.pathname).toBe("/settings/appearance");

  // Esc closes the search alone, and the magnifier takes the focus back.
  await userEvent.keyboard("/");
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Search settings" })).toHaveFocus();
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
});

it("ignores composing keys in the search", async () => {
  await page.viewport(1440, 900);
  const router = settingsRouter();
  await using _screen = await render(<RouterProvider router={router} />, { router: false });
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await userEvent.keyboard("/");
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("keybindings");
  await expect.element(page.getByRole("option").first()).toBeVisible();

  for (const composition of [
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "ArrowDown", isComposing: true, keyCode: 40 },
    { key: "ArrowUp", isComposing: true, keyCode: 38 },
  ]) {
    const event = new KeyboardEvent("keydown", { ...composition, bubbles: true, cancelable: true });
    await act(() => search.element().dispatchEvent(event));
    expect(event.defaultPrevented, JSON.stringify(composition)).toBe(false);
    expect(router.state.location.pathname).toBe("/settings/appearance");
    await expect.element(search).toHaveValue("keybindings");
  }

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(router.state.location.pathname).not.toBe("/settings/appearance"));
});

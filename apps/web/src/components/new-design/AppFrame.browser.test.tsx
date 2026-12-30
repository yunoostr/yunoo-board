import { useLocation } from "@tanstack/react-router";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { AppRouteModal } from "../AppRouteModal";
import { HiddenThreadContext } from "../chat/backgroundThread";
import { RightPanelSheet } from "../RightPanelSheet";
import { startMainAppLocationTracking } from "../sidebar/mainAppLocation";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

// The thread list needs live environments; the frame only gives it a place.
vi.mock(import("../Sidebar"), () => ({ default: (() => null) as never }));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePullRequestsSupported: () => true,
}));

import { AppFrame } from "./AppFrame";

it("puts a page's header in the top row and keeps every page in reach", async () => {
  await page.viewport(1280, 800);
  localStorage.setItem("yunoo.hiddenNavigationEntries", JSON.stringify(["issues"]));
  try {
    await using screen = await render(
      <AppFrame>
        <SidebarInset>
          <WorkspacePageHeader>Inbox title</WorkspacePageHeader>
        </SidebarInset>
      </AppFrame>,
      { router: "/inbox" },
    );
    await expect
      .poll(() => screen.container.querySelector("[data-frame-top-row]")?.textContent)
      .toBe("Inbox title");

    const column = screen.getByRole("navigation", { name: "Pages" });
    expect(
      [...column.element().querySelectorAll("[aria-current=page]")].map((icon) =>
        icon.getAttribute("aria-label"),
      ),
    ).toEqual(["Inbox"]);

    // An icon hidden from the column moves under More.
    await expect.element(column.getByRole("button", { name: "Issues" })).not.toBeInTheDocument();
    await column.getByRole("button", { name: "More" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Issues" })).toBeVisible();
  } finally {
    localStorage.removeItem("yunoo.hiddenNavigationEntries");
  }
});

it.each(["/projects/project-1", "/bots/mac/felix/profile", "/inbox"])(
  "goes back to the conversation from %s with Chats",
  async (path) => {
    await page.viewport(1280, 800);
    await using screen = await render(<AppFrame>{null}</AppFrame>, { router: "/mac/thread-1" });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    await router.navigate({ href: path });
    await expect.poll(() => router.state.resolvedLocation?.pathname).toBe(path);
    await screen.getByRole("button", { name: "Chats", exact: true }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/mac/thread-1");
  },
);

it("opens Settings in front of a small window's right panel, which comes back after it", async () => {
  await page.viewport(900, 800);
  const onClose = vi.fn();
  function Thread() {
    const covered = useLocation({ select: ({ pathname }) => pathname === "/settings/general" });
    return (
      <>
        <HiddenThreadContext value={covered}>
          <RightPanelSheet open animationDurationMs={0} onClose={onClose}>
            <button type="button">In the panel</button>
          </RightPanelSheet>
        </HiddenThreadContext>
        {covered ? (
          <AppRouteModal label="Settings">
            <button type="button">A setting</button>
          </AppRouteModal>
        ) : null}
      </>
    );
  }
  await using screen = await render(
    <AppFrame>
      <Thread />
    </AppFrame>,
    { router: "/mac/thread-1" },
  );
  const router = screen.router!;
  using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
  const inPanel = page.getByRole("button", { name: "In the panel" });
  await inPanel.click();

  await router.navigate({ href: "/settings/general" });
  // A click only lands when nothing is drawn over the button.
  await page.getByRole("button", { name: "A setting" }).click();
  await expect.element(inPanel).not.toBeInTheDocument();
  expect(page.getByRole("dialog", { name: "Settings" }).element()).toContainElement(
    document.activeElement as HTMLElement,
  );

  await userEvent.keyboard("{Escape}");
  await inPanel.click();
  expect(router.state.location.pathname).toBe("/mac/thread-1");
  expect(onClose).not.toHaveBeenCalled();
});

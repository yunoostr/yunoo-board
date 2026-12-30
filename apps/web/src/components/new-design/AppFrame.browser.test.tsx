import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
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

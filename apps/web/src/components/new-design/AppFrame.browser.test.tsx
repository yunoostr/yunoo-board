import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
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

import { describe, expect, it, vi } from "vite-plus/test";

// The app's own font, as in main.tsx: the width check measures what users see, not a system fallback.
import "@fontsource-variable/inter";
import "~/index.css";

import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";

const state = vi.hoisted(() => ({ count: 0 }));
vi.mock(import("~/state/inbox"), async (original) => ({
  ...(await original()),
  useInboxBadgeCount: () => state.count,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePullRequestsSupported: () => true,
}));

import { SidebarChromeFooter } from "./SidebarChrome";

async function footer(path: string, count: number) {
  state.count = count;
  return render(
    <SidebarProvider>
      {/* The narrowest sidebar. */}
      <div style={{ width: 208 }}>
        <SidebarChromeFooter />
      </div>
    </SidebarProvider>,
    { router: path },
  );
}

const labels = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-sidebar="footer"] button')].map(
    (button) => button.getAttribute("aria-label") ?? button.textContent,
  );

describe("sidebar footer", () => {
  it("puts the inbox second with its count, and fits 99+ in the narrowest sidebar", async () => {
    await using screen = await footer("/", 120);
    expect(labels(screen.container)).toEqual([
      "Settings",
      "Inbox, 120 waiting for you",
      "Pull requests",
      "Issues",
      "Usage",
    ]);
    const inbox = screen.getByTestId("sidebar-inbox");
    await expect.element(inbox).toHaveTextContent("99+");
    await expect.element(inbox).not.toHaveAttribute("aria-current");
    await document.fonts.ready;
    const row = screen.container.querySelector('[data-sidebar="menu"]')!.getBoundingClientRect();
    const last = screen.getByRole("button", { name: "Usage" }).element().getBoundingClientRect();
    expect(last.right).toBeLessThanOrEqual(row.right);
  });

  it("shows no badge at zero", async () => {
    await using screen = await footer("/", 0);
    await expect.element(screen.getByRole("button", { name: "Inbox" })).toHaveTextContent("");
  });

  it("keeps the inbox beside Back, marked as the open page on the inbox", async () => {
    await using screen = await footer("/inbox", 3);
    expect(labels(screen.container)).toEqual(["Back", "Inbox, 3 waiting for you"]);
    await expect
      .element(screen.getByTestId("sidebar-inbox"))
      .toHaveAttribute("aria-current", "page");
  });

  it("keeps the count beside Back on the other pages that show Back", async () => {
    await using screen = await footer("/pull-requests", 3);
    expect(labels(screen.container)).toEqual(["Back", "Inbox, 3 waiting for you"]);
    await expect.element(screen.getByTestId("sidebar-inbox")).not.toHaveAttribute("aria-current");
  });
});

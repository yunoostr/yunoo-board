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

import { useThreadUndoNotice } from "../../hooks/showThreadUndoNotice";
import { SidebarChromeFooter } from "./SidebarChrome";

// 208 px is the narrowest sidebar. The room above leaves the undo notice on screen.
async function footer(path: string, count: number, width = 208) {
  state.count = count;
  return render(
    <SidebarProvider>
      <div style={{ width, marginTop: 64 }}>
        <SidebarChromeFooter />
      </div>
    </SidebarProvider>,
    { router: path },
  );
}

const box = (element: Element) => element.getBoundingClientRect();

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

  it.each([208, 256])(
    "shows undo whole on a line above the icons at %i px, beside 99+ and Back",
    async (width) => {
      for (const path of ["/", "/pull-requests"]) {
        await using screen = await footer(path, 120, width);
        await document.fonts.ready;
        const footerElement = screen.container.querySelector('[data-sidebar="footer"]')!;
        const height = box(footerElement).height;
        useThreadUndoNotice.setState({
          notice: { action: "Archived", count: 3, undo: () => Promise.resolve() },
        });
        const notice = screen.getByTestId("sidebar-thread-undo");
        await expect.element(notice).toBeVisible();
        const line = box(notice.element());
        const undo = box(notice.getByRole("button", { name: /undo/i }).element());
        const summary = box(notice.getByText("Archived 3,").element());
        // The button and the summary share the one line, whole.
        for (const part of [undo, summary]) {
          expect(part.top).toBeGreaterThanOrEqual(line.top);
          expect(part.bottom).toBeLessThanOrEqual(line.bottom);
          expect(part.left).toBeGreaterThanOrEqual(line.left);
          expect(part.right).toBeLessThanOrEqual(line.right);
        }
        // Above the footer, laid over the list: the footer neither grows nor moves.
        expect(line.bottom).toBeLessThanOrEqual(box(footerElement).top);
        expect(box(footerElement).height).toBe(height);
        await expect.element(screen.getByTestId("sidebar-inbox")).toHaveTextContent("99+");
        useThreadUndoNotice.setState({ notice: null });
      }
    },
  );
});

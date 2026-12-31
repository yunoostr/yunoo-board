import { describe, expect, it, vi } from "vite-plus/test";

// The app's own font, as in main.tsx: the width check measures what users see, not a system fallback.
import "@fontsource-variable/inter";
import "~/index.css";

import { render } from "../../../test/render";
import { useThreadUndoNotice } from "../../hooks/showThreadUndoNotice";
import { SidebarContent, SidebarProvider } from "../ui/sidebar";
import { SidebarChromeFooter } from "./SidebarChrome";

const box = (element: Element) => element.getBoundingClientRect();

describe("sidebar footer", () => {
  // 208 px is the narrowest sidebar.
  it.each([208, 256])("shows undo whole on a line above the footer at %i px", async (width) => {
    await using screen = await render(
      <SidebarProvider>
        {/* The room above leaves the undo notice on screen. */}
        <div style={{ width, marginTop: 64 }}>
          <SidebarChromeFooter />
        </div>
      </SidebarProvider>,
      { router: "/" },
    );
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
    useThreadUndoNotice.setState({ notice: null });
  });

  it("pads the list's scroll by the undo notice's height while it shows, and moves nothing", async () => {
    await using screen = await render(
      <SidebarProvider>
        <div
          data-sidebar="sidebar"
          style={{ display: "flex", flexDirection: "column", height: 320, width: 208 }}
        >
          <SidebarContent>
            {Array.from({ length: 30 }, (_, index) => (
              <button key={index} type="button" style={{ height: 32 }}>
                Row {index}
              </button>
            ))}
          </SidebarContent>
          <SidebarChromeFooter />
        </div>
      </SidebarProvider>,
      { router: "/" },
    );
    const viewport = screen.container.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]:has(> [data-sidebar="content"])',
    )!;
    const footerElement = screen.container.querySelector('[data-sidebar="footer"]')!;
    expect(getComputedStyle(viewport).scrollPaddingBottom).toBe("auto");
    const before = { list: box(viewport), footer: box(footerElement), top: viewport.scrollTop };

    useThreadUndoNotice.setState({
      notice: { action: "Archived", count: 1, undo: () => Promise.resolve() },
    });
    const notice = screen.getByTestId("sidebar-thread-undo");
    await expect.element(notice).toBeVisible();
    expect(getComputedStyle(viewport).scrollPaddingBottom).toBe(
      `${box(notice.element()).height}px`,
    );
    expect({ list: box(viewport), footer: box(footerElement), top: viewport.scrollTop }).toEqual(
      before,
    );
    // A row reached by keyboard stops above the notice, not under it.
    screen.getByText("Row 12").element().focus();
    const row = box(screen.getByText("Row 12").element());
    expect(row.bottom).toBeLessThanOrEqual(box(notice.element()).top);
    // The last row too, with the list at its end.
    screen.getByText("Row 29").element().focus();
    expect(box(screen.getByText("Row 29").element()).bottom).toBeLessThanOrEqual(
      box(notice.element()).top,
    );

    useThreadUndoNotice.setState({ notice: null });
    await vi.waitFor(() => expect(getComputedStyle(viewport).scrollPaddingBottom).toBe("auto"));
  });
});

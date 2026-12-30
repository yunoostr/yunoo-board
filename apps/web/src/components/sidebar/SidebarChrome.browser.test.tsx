import { EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

// The app's own font, as in main.tsx: the width check measures what users see, not a system fallback.
import "@fontsource-variable/inter";
import "~/index.css";

import { act, render } from "../../../test/render";
import { SidebarContent, SidebarProvider } from "../ui/sidebar";

const state = vi.hoisted(() => ({ count: 0, loaded: true, listeners: new Set<() => void>() }));
vi.mock(import("~/state/inbox"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.listeners.add(listener);
    return () => void state.listeners.delete(listener);
  };
  return {
    ...(await original()),
    useInboxBadgeCount: () => useSyncExternalStore(subscribe, () => state.count),
    useInboxLoaded: () => useSyncExternalStore(subscribe, () => state.loaded),
  };
});
// Like a new inbox item arriving: every mounted entry re-reads the count.
const setCount = (count: number, loaded = true) =>
  act(() => {
    state.count = count;
    state.loaded = loaded;
    for (const listener of state.listeners) listener();
  });
const spoken = vi.hoisted(() => ({ messages: [] as string[] }));
vi.mock(import("~/lib/announce"), async (original) => ({
  ...(await original()),
  announce: (message: string) => void spoken.messages.push(message),
}));
const automations = vi.hoisted(() => ({ on: false, needingOwner: 0 }));
vi.mock(import("~/state/automations"), async (original) => ({
  ...(await original()),
  useAutomations: () => ({
    entries: [],
    environments: automations.on ? [EnvironmentId.make("mac")] : [],
    services: new Map(),
    stopped: [],
    off: [],
    loading: [],
    loaded: true,
    unread: [],
    waiting: new Map(),
  }),
  useAutomationsOffered: () => automations.on,
  useAutomationsNeedingOwner: () => automations.needingOwner,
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
      "Issues",
      "Atelier",
      "More",
    ]);
    const inbox = screen.getByTestId("sidebar-inbox");
    await expect.element(inbox).toHaveTextContent("99+");
    await expect.element(inbox).not.toHaveAttribute("aria-current");
    await document.fonts.ready;
    const row = screen.container.querySelector('[data-sidebar="menu"]')!.getBoundingClientRect();
    const last = screen.getByRole("button", { name: "More" }).element().getBoundingClientRect();
    expect(last.right).toBeLessThanOrEqual(row.right);
  });

  it("puts the automations fifth while a server has them, with a dot when one needs you", async () => {
    automations.on = true;
    automations.needingOwner = 1;
    try {
      await using screen = await footer("/", 120);
      expect(labels(screen.container)).toEqual([
        "Settings",
        "Inbox, 120 waiting for you",
        "Issues",
        "Atelier",
        "Automations: one needs you",
        "More",
      ]);
      await document.fonts.ready;
      const row = screen.container.querySelector('[data-sidebar="menu"]')!.getBoundingClientRect();
      const last = screen.getByRole("button", { name: "More" }).element().getBoundingClientRect();
      expect(last.right).toBeLessThanOrEqual(row.right);
    } finally {
      automations.on = false;
      automations.needingOwner = 0;
    }
  });

  it("keeps Pull requests and Usage behind More", async () => {
    await using screen = await footer("/", 0);
    await screen.getByRole("button", { name: "More" }).click();
    await expect.element(screen.getByRole("menuitem", { name: "Pull requests" })).toBeVisible();
    await expect.element(screen.getByRole("menuitem", { name: "Usage" })).toBeVisible();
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

  it("says a changed count once, outside the button's name", async () => {
    state.count = 3;
    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeFooter />
        <SidebarChromeFooter />
      </SidebarProvider>,
      { router: "/" },
    );
    // Two entries are mounted. The first count is not news, whatever an earlier test left.
    spoken.messages = [];
    await setCount(3);
    expect(spoken.messages).toEqual([]);

    await setCount(4);
    expect(spoken.messages).toEqual(["4 waiting for you"]);
    // The button's name stays its own, with no live region inside it.
    const [inbox] = screen.container.querySelectorAll('[data-testid="sidebar-inbox"]');
    expect(inbox!.getAttribute("aria-label")).toBe("Inbox, 4 waiting for you");
    expect(inbox!.querySelector("[role=status], [aria-live]")).toBeNull();

    await setCount(0);
    expect(spoken.messages).toEqual(["4 waiting for you"]);
  });

  it("keeps quiet about the count the lists bring in as they load", async () => {
    state.count = 0;
    state.loaded = false;
    await using _screen = await render(
      <SidebarProvider>
        <SidebarChromeFooter />
      </SidebarProvider>,
      { router: "/" },
    );
    spoken.messages = [];
    await setCount(3, false);
    await setCount(5);
    expect(spoken.messages).toEqual([]);
    // A machine that connects later brings its own list in quietly too.
    await setCount(5, false);
    await setCount(7);
    expect(spoken.messages).toEqual([]);

    await setCount(8);
    expect(spoken.messages).toEqual(["8 waiting for you"]);
  });

  it("pads the list's scroll by the undo notice's height while it shows, and moves nothing", async () => {
    state.count = 0;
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

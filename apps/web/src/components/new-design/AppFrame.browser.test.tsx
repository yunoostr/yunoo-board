import { useLocation } from "@tanstack/react-router";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { DEFAULT_CLIENT_SETTINGS, type SidebarMode } from "@yunoo/contracts/settings";

import { render } from "../../../test/render";
import { AppRouteModal } from "../AppRouteModal";
import { HiddenThreadContext } from "../chat/backgroundThread";
import { RightPanelSheet } from "../RightPanelSheet";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { syncBrowserChromeTheme } from "../../hooks/useTheme";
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
import { FrameList } from "./appFrameSlots";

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

it("gives the page and the browser's bar the color behind its panels", async () => {
  await page.viewport(1280, 800);
  const root = document.documentElement;
  await using stack = new AsyncDisposableStack();
  const meta = document.createElement("meta");
  meta.name = "theme-color";
  const boot = document.createElement("div");
  boot.id = "boot-shell";
  document.head.append(meta);
  document.body.append(boot);
  root.setAttribute("data-new-design", "");
  stack.defer(() => {
    meta.remove();
    boot.remove();
    root.removeAttribute("data-new-design");
    root.removeAttribute("data-theme-id");
    root.removeAttribute("style");
    document.body.removeAttribute("style");
  });

  // The loading screen keeps the color index.html gave it.
  syncBrowserChromeTheme();
  expect(meta.content).toBe("");
  boot.remove();

  stack.use(
    await render(
      <AppFrame>
        <SidebarInset>Page</SidebarInset>
      </AppFrame>,
      { router: "/inbox" },
    ),
  );
  expect(meta.content).toBe("rgb(243, 243, 243)");
  expect(document.body.style.backgroundColor).toBe("rgb(243, 243, 243)");

  root.dataset.themeId = "imported";
  root.style.setProperty("--app-theme-chrome", "rgb(1, 2, 3)");
  root.style.setProperty("--app-theme-sidebar", "rgb(10, 20, 30)");
  syncBrowserChromeTheme();
  expect(meta.content).toBe("rgb(10, 20, 30)");
});

it("lights Chats while a bot is being made", async () => {
  await page.viewport(1280, 800);
  await using screen = await render(<AppFrame>{null}</AppFrame>, { router: "/bots/new" });
  await expect
    .element(screen.getByRole("button", { name: "Chats", exact: true }))
    .toHaveAttribute("aria-current", "page");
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

it("keeps the list of the page that opens while the one before it leaves", async () => {
  await page.viewport(1280, 800);
  const lists = (names: ReadonlyArray<string>) => (
    <AppFrame>
      {names.map((name) => (
        <FrameList key={name} title={name}>
          {`${name} list`}
        </FrameList>
      ))}
    </AppFrame>
  );
  await using screen = await render(lists(["Inbox"]), { router: "/inbox" });
  await expect.element(screen.getByText("Inbox list")).toBeVisible();
  // Automations name their list before the page that was open has left.
  await screen.rerender(lists(["Inbox", "Automations"]));
  await screen.rerender(lists(["Automations"]));
  await expect.element(screen.getByText("Automations list")).toBeVisible();

  await screen.rerender(lists([]));
  await expect
    .poll(() => screen.container.querySelector("[data-slot=sidebar]")?.getAttribute("aria-label"))
    .not.toBe("Automations");
});

/** The new design's sizes and a frame with no animation, in one sidebar mode. */
function foldableFrame(sidebarMode: SidebarMode) {
  const stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  stack.defer(() => localStorage.removeItem("chat_thread_sidebar_open"));
  stack.defer(() => localStorage.removeItem("chat_thread_sidebar_width"));
  // The frame's sizes only exist under this attribute.
  document.documentElement.toggleAttribute("data-new-design", true);
  stack.defer(() => document.documentElement.removeAttribute("data-new-design"));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    newDesignEnabled: true,
    panelAnimationDurationMs: 0,
    sidebarMode,
  });
  return stack;
}
const leftOf = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().left;

it.each<[string, SidebarMode, boolean, number]>([
  ["to its faces in the bots mode", "bots", false, 72],
  ["away in the threads mode", "threads", false, 0],
  ["away while a page shows its own list there", "bots", true, 0],
])("folds the bar %s", async (_, sidebarMode, ownList, width) => {
  await page.viewport(1280, 800);
  using _frame = foldableFrame(sidebarMode);
  localStorage.setItem("chat_thread_sidebar_open", "false");
  await using screen = await render(
    <AppFrame>
      <SidebarInset>
        <WorkspacePageHeader>Inbox title</WorkspacePageHeader>
      </SidebarInset>
      {ownList ? <FrameList title="Issues">Projects</FrameList> : null}
    </AppFrame>,
    { router: "/inbox" },
  );
  const column = screen.getByRole("navigation", { name: "Pages" }).element();
  await expect
    .poll(() => leftOf("[data-slot=sidebar-inset]") - column.getBoundingClientRect().right)
    .toBe(width);
  // Faces stay in reach of the keyboard and under the top row's start; a bar that is gone is inert.
  expect(screen.container.querySelector("[data-slot=sidebar]")!.hasAttribute("inert")).toBe(
    width === 0,
  );
  if (width > 0) {
    expect(leftOf("[data-frame-top-row]")).toBe(leftOf("[data-slot=sidebar-inset]"));
  }
});

// regression: a small window's closed drawer took the room of the folded faces in the top row
it("keeps the top row's room in a small window", async () => {
  await page.viewport(600, 800);
  using _frame = foldableFrame("bots");
  await using _screen = await render(<AppFrame>{null}</AppFrame>, { router: "/inbox" });
  // The start's own padding and its one button.
  expect(leftOf("[data-frame-top-row]")).toBeLessThan(70);
});

it("opens the folded bar by its edge, and keeps the focus when it folds", async () => {
  await page.viewport(1280, 800);
  using _frame = foldableFrame("bots");
  localStorage.setItem("chat_thread_sidebar_open", "false");
  await using screen = await render(<AppFrame>{null}</AppFrame>, { router: "/inbox" });
  const root = screen.container.querySelector<HTMLElement>("[data-slot=sidebar]")!;
  const rail = root.querySelector<HTMLElement>("[data-slot=sidebar-rail]")!;
  const { left, width } = rail.getBoundingClientRect();
  const edge = left + width / 2;
  const drag = (type: string, x: number) =>
    rail.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: 400,
        pointerId: 1,
        pointerType: "mouse",
      }),
    );
  drag("pointerdown", edge);
  drag("pointermove", edge + 20);
  drag("pointerup", edge + 20);
  await expect.poll(() => root.dataset.state).toBe("collapsed");

  drag("pointerdown", edge);
  drag("pointermove", edge + 228);
  drag("pointerup", edge + 228);
  await expect.poll(() => root.dataset.state).toBe("expanded");
  await expect
    .poll(() => root.querySelector("[data-slot=sidebar-gap]")!.getBoundingClientRect().width)
    .toBe(300);

  const control = screen.getByRole("button", { name: "Toggle main sidebar" });
  // The open bar draws another edge.
  root.querySelector<HTMLElement>("[data-slot=sidebar-rail]")!.focus();
  // A click dispatched by script leaves the focus where it is, as the shortcut does.
  control.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await expect.poll(() => root.dataset.state).toBe("collapsed");
  expect(document.activeElement).toBe(control.element());
});

it("holds the logo above the bots, and never moves the page's row for it", async () => {
  await page.viewport(1280, 800);
  using _frame = foldableFrame("bots");
  localStorage.setItem("chat_thread_sidebar_width", "208");
  await using screen = await render(<AppFrame>{null}</AppFrame>, { router: "/inbox" });
  const logo = screen.getByRole("link", { name: "Yunoo home" });
  const fold = screen.getByRole("button", { name: "Toggle main sidebar" });
  const box = (place: { element: () => Element }) => place.element().getBoundingClientRect();
  await expect.element(logo).toHaveAttribute("href", "/");
  // The bar at its narrowest: the logo is over it, clear of the buttons.
  expect(leftOf("[data-frame-top-row]")).toBe(52 + 208);
  expect(box(logo).left).toBeGreaterThan(52);
  expect(box(logo).right).toBeLessThan(box(fold).left);

  await fold.click();
  await expect.poll(() => leftOf("[data-frame-top-row]")).toBe(52 + 72);
  await expect.element(logo).not.toBeInTheDocument();
});

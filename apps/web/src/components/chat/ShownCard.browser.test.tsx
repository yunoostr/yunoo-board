import { scopedThreadKey, scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  DesignElementId,
  EnvironmentId,
  type OrchestrationV2TurnItem,
  PreviewTabId,
  ThreadId,
} from "@yunoo/contracts";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { applyPreviewServerSnapshot, clearThreadPreviewState } from "~/previewStateStore";
import { selectActiveRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";

import { render } from "../../../test/render";
import { ShownCard } from "./ShownCard";

const server = vi.hoisted(() => ({
  pages: undefined as ReadonlyArray<{ id: string; name: string | null }> | undefined,
  /** What is at the path of a file. */
  entry: { kind: "file" } as { kind: string } | null,
  terminals: [] as Array<string>,
  openPreview: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({ environment: { capabilities: { designPages: true } } }),
  }),
}));
vi.mock("~/state/query", async (original) => ({
  ...(await original<object>()),
  useEnvironmentQuery: (query: object | null) => ({
    data: query === null ? null : { pages: server.pages, entries: [server.entry] },
    isPending: false,
    refresh: server.refresh,
  }),
}));
vi.mock("~/state/session", async (original) => ({
  ...(await original<object>()),
  useEnvironmentScope: () => true,
}));
vi.mock("~/state/terminalSessions", async (original) => ({
  ...(await original<object>()),
  useKnownTerminalSessions: () =>
    server.terminals.map((terminalId) => ({ target: { threadId: "chat", terminalId } })),
}));
vi.mock("~/browser/useOpenLink", () => ({ useOpenLink: () => server.openPreview }));

type Item = ComponentProps<typeof ShownCard>["item"];
const chat = scopeThreadRef(EnvironmentId.make("cards"), ThreadId.make("chat"));
const item = (target: Item["target"]) =>
  ({
    type: "shown",
    threadId: chat.threadId,
    name: "Home",
    target,
  }) as OrchestrationV2TurnItem as Item;
const home = item({
  tool: "design",
  threadId: chat.threadId,
  pageId: DesignElementId.make("home"),
});
const surface = () =>
  selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, chat);
const beside = () => surface()?.kind;

/** The card, with the pages its design has now. */
const show = (
  target: Item,
  pages?: typeof server.pages,
  panelRef: ComponentProps<typeof ShownCard>["panelRef"] = chat,
) => {
  server.pages = pages;
  useRightPanelStore.setState({ byThreadKey: {} });
  return render(<ShownCard panelRef={panelRef} item={target} />);
};

it("leads to the page under the name it has now, in place of the floating view", async () => {
  usePreviewMiniPlayerStore.getState().open(chat, { kind: "design" });
  await using _ = await show(home, [{ id: "home", name: "Welcome" }]);
  await page.getByRole("button", { name: "Open Welcome in Design" }).click();
  expect(beside()).toBe("design");
  expect(
    usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(chat)]?.source,
  ).toBeUndefined();
});

it("says that the page was deleted, and leads nowhere", async () => {
  await using _ = await show(home, [{ id: "cart", name: "Cart" }]);
  await expect.element(page.getByText("This page was deleted")).toBeVisible();
  await expect.element(page.getByText("Home")).toBeVisible();
  expect(page.getByRole("button").query()).toBeNull();
});

it("keeps the name of what only a newer Yunoo opens", async () => {
  await using _ = await show(item(null));
  await expect.element(page.getByText("Update Yunoo to open this")).toBeVisible();
  await expect.element(page.getByText("Home")).toBeVisible();
  expect(page.getByRole("button").query()).toBeNull();
});

it("only names the page where a chat is read without its panel", async () => {
  await using _ = await show(home, undefined, null);
  await expect.element(page.getByText("Home")).toBeVisible();
  expect(page.getByRole("button").query()).toBeNull();
});

it("leads to the tab a bot has a page in, and opens the address again once it left or closed", async () => {
  server.openPreview.mockReset().mockResolvedValue(undefined);
  const url = "https://example.com/pricing";
  const tabId = PreviewTabId.make("tab-1");
  const card = item({ tool: "browser", url, tabId });
  const tabGoesTo = (address: string) =>
    applyPreviewServerSnapshot(chat, {
      threadId: chat.threadId,
      tabId,
      navStatus: { _tag: "Success", url: address, title: "Pricing" },
      canGoBack: false,
      canGoForward: false,
      updatedAt: "2026-12-31T10:00:00.000Z",
    });
  for (const samePage of [url, `${url}#plans`]) {
    tabGoesTo(samePage);
    await using _ = await show(card);
    await page.getByRole("button", { name: "Open Home in the browser" }).click();
    expect(surface()).toMatchObject({ kind: "preview", resourceId: tabId });
    expect(server.openPreview).not.toHaveBeenCalled();
  }
  {
    // A click in the page led the tab elsewhere.
    tabGoesTo("https://example.com/contact");
    await using _ = await show(card);
    await page.getByRole("button", { name: "Open Home in the browser" }).click();
    expect(surface()).toBeNull();
    expect(server.openPreview).toHaveBeenCalledExactlyOnceWith(url, { inApp: true });
  }
  server.openPreview.mockClear();
  clearThreadPreviewState(chat);
  await using _ = await show(card);
  await expect.element(page.getByText("example.com")).toBeVisible();
  await page.getByRole("button", { name: "Open Home in the browser" }).click();
  expect(server.openPreview).toHaveBeenCalledWith(url, { inApp: true });
});

it("opens one tab for a page, however often its card is clicked", async () => {
  const url = "https://example.com/pricing";
  const opened = PreviewTabId.make("tab-again");
  const opens = Promise.withResolvers<void>();
  server.openPreview.mockReset().mockReturnValue(opens.promise);
  clearThreadPreviewState(chat);
  await using _ = await show(
    item({ tool: "browser", url, tabId: PreviewTabId.make("tab-closed") }),
  );
  const card = page.getByRole("button", { name: "Open Home in the browser" });
  await card.click();
  await card.click();
  applyPreviewServerSnapshot(chat, {
    threadId: chat.threadId,
    tabId: opened,
    navStatus: { _tag: "Success", url, title: "Pricing" },
    canGoBack: false,
    canGoForward: false,
    updatedAt: "2026-12-31T10:00:00.000Z",
  });
  opens.resolve();
  await opens.promise;
  await card.click();
  expect(server.openPreview).toHaveBeenCalledOnce();
  expect(surface()).toMatchObject({ kind: "preview", resourceId: opened });
  clearThreadPreviewState(chat);
});

it("looks at a file again when the person comes back to the window", async () => {
  server.entry = { kind: "file" };
  server.refresh.mockReset();
  vi.setSystemTime("2026-12-31T10:00:00.000Z");
  try {
    await using _ = await show(item({ tool: "file", path: "/work/later.md" }));
    await expect.element(page.getByRole("button")).toBeVisible();
    vi.setSystemTime("2026-12-31T10:01:00.000Z");
    window.dispatchEvent(new Event("focus"));
    expect(server.refresh).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("opens a file, the changes and a terminal beside the chat", async () => {
  server.entry = { kind: "file" };
  server.terminals = ["term-1"];
  for (const [target, opened] of [
    [
      { tool: "file", path: "/work/plan.md" },
      { kind: "file", relativePath: "/work/plan.md" },
    ],
    [{ tool: "changes" }, { kind: "diff" }],
    [
      { tool: "terminal", terminalId: "term-1" },
      { kind: "terminal", activeTerminalId: "term-1" },
    ],
  ] as const) {
    await using _ = await show(item(target));
    await page.getByRole("button").click();
    expect(surface()).toMatchObject(opened);
  }
});

it("says that a file or a terminal is gone, and leads nowhere", async () => {
  server.entry = null;
  server.terminals = ["term-2"];
  for (const [target, words] of [
    [{ tool: "file", path: "/work/plan.md" }, "This file no longer exists"],
    [{ tool: "terminal", terminalId: "term-1" }, "This terminal was closed"],
  ] as const) {
    await using _ = await show(item(target));
    await expect.element(page.getByText(words)).toBeVisible();
    expect(page.getByRole("button").query()).toBeNull();
  }
});

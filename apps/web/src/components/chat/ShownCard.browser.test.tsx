import { scopedThreadKey, scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  DesignElementId,
  EnvironmentId,
  type OrchestrationV2TurnItem,
  ThreadId,
} from "@yunoo/contracts";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { selectActiveRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";

import { render } from "../../../test/render";
import { ShownCard } from "./ShownCard";

const server = vi.hoisted(() => ({
  pages: undefined as ReadonlyArray<{ id: string; name: string | null }> | undefined,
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
    data: query === null || server.pages === undefined ? null : { pages: server.pages },
  }),
}));

type Item = ComponentProps<typeof ShownCard>["item"];
const chat = scopeThreadRef(EnvironmentId.make("cards"), ThreadId.make("chat"));
const item = (target: Item["target"]) =>
  ({ type: "shown", name: "Home", target }) as OrchestrationV2TurnItem as Item;
const home = item({
  tool: "design",
  threadId: chat.threadId,
  pageId: DesignElementId.make("home"),
});
const beside = () =>
  selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, chat)?.kind;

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

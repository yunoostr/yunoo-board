import { scopedThreadKey, scopeThreadRef } from "@yunoo/client-runtime/environment";
import { EnvironmentId, type OrchestrationV2TurnItem, ThreadId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { type ShownItem, usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { selectActiveRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";

import { render } from "../../../test/render";
import { ChatCanvasContext } from "../chat/ChatCanvasContext";
import { resolveChatCanvasLayout } from "../chat/chatCanvasLayout";
import { ThreadPreviewMiniPlayer } from "./ThreadPreviewMiniPlayer";
import { useThreadPreviewCanvasSource } from "./threadPreviewMiniPlayerState";

const chat = scopeThreadRef(EnvironmentId.make("mini-player"), ThreadId.make("chat"));
const container = { width: 1100, height: 700 };
const changes = {
  id: "shown-1",
  type: "shown",
  threadId: chat.threadId,
  name: "Changes",
  target: { tool: "changes" },
} as OrchestrationV2TurnItem as ShownItem;
const floating = () => usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(chat)];

function Canvas() {
  const miniPlayer = usePreviewMiniPlayerStore(
    (state) => state.byThreadKey[scopedThreadKey(chat)] ?? null,
  );
  const preview = useThreadPreviewCanvasSource(chat, miniPlayer);
  return (
    <ChatCanvasContext
      value={{
        container,
        lane: { padding: 48, minChatWidth: 640 },
        layout: resolveChatCanvasLayout({ container, preview }),
        previewKey: preview?.key ?? null,
        measureDetailsCard: () => {},
        detailsCardTopInset: 0,
        preferredDetailsCard: null,
        detailsCardPlacement: null,
      }}
    >
      <div style={{ position: "relative", ...container }}>
        {miniPlayer && <ThreadPreviewMiniPlayer threadRef={chat} miniPlayer={miniPlayer} />}
      </div>
    </ChatCanvasContext>
  );
}

/** The view, after one of a page that someone made large. */
const show = () => {
  useRightPanelStore.setState({ byThreadKey: {} });
  usePreviewMiniPlayerStore.setState({
    byThreadKey: {
      [scopedThreadKey(chat)]: {
        source: { kind: "shown", item: changes, cwd: "/work" },
        position: null,
        width: 700,
      },
    },
  });
  return render(<Canvas />);
};

it("tells in one line what a bot showed, and can be closed", async () => {
  await using _ = await show();
  const view = page.getByRole("region", { name: "Floating view of Changes of this thread" });
  await expect.element(view).toBeVisible();
  expect(view.element().getBoundingClientRect()).toMatchObject({ width: 320, height: 48 });
  expect(view.element().querySelector("[data-preview-mini-player-resize]")).toBeNull();
  await userEvent.hover(view.element().querySelector(".cursor-grab")!);
  const close = page.getByRole("button", { name: "Close floating preview" });
  const box = close.element().getBoundingClientRect();
  const outer = view.element().getBoundingClientRect();
  expect(box.top >= outer.top && box.bottom <= outer.bottom).toBe(true);
  await close.click();
  expect(floating()).toBeUndefined();
});

it("opens beside the chat in one click", async () => {
  await using _ = await show();
  await page.getByRole("button", { name: "Open the changes" }).click();
  expect(selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, chat)?.kind).toBe(
    "diff",
  );
  expect(floating()).toBeUndefined();
});

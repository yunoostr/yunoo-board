import type { DesignElements } from "@yunoo/client-runtime/state/design";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  BotId,
  type DesignBotAtWork,
  DesignElementId,
  EnvironmentId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { selectActiveRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";

import { fileOf } from "../../../../test/designFile";
import { act, render } from "../../../../test/render";
import { applyDesignBots, resetDesignMiniViewsForTests } from "./designMiniViews";
import { DesignMiniView } from "./DesignMiniView";

const server = vi.hoisted(() => ({ elements: null as unknown }));
vi.mock("~/state/query", async (original) => ({
  ...(await original<object>()),
  useEnvironmentQuery: () => ({ data: { elements: server.elements }, error: null }),
}));
vi.mock("~/state/bots", async (original) => ({
  ...(await original<object>()),
  useBotsOf: () => ({ bots: [{ id: "colette", name: "Colette", picture: { kind: "image" } }] }),
}));
vi.mock("~/components/bots/BotAvatar", async (original) => ({
  ...(await original<object>()),
  StillBotAvatar: () => null,
}));

const chat = scopeThreadRef(EnvironmentId.make("mini-view"), ThreadId.make("chat"));
const size = { width: 384, height: 312 };
const file = (...left: ReadonlyArray<string>): DesignElements =>
  new Map(
    [
      ...fileOf(
        ["phone", "page", "frame", { x: 0, y: 0, width: 390, height: 800 }],
        ["title", "phone", "frame", { x: 20, y: 40, width: 200, height: 40 }],
        ["far", "page", "frame", { x: 20_000, y: 0, width: 390, height: 800 }],
      ),
    ]
      .map(([id, element]) =>
        id === "page"
          ? ([id, { ...element, props: { name: "Home" } }] as const)
          : ([id, element] as const),
      )
      .filter(([id]) => !left.includes(id)),
  );

let count = 0;
const draws = (elementId: string): DesignBotAtWork => {
  count += 1;
  const id = DesignElementId.make(elementId);
  return {
    botId: BotId.make("colette"),
    threadId: chat.threadId,
    elementId: id,
    gesture: "draw",
    count,
    view: {
      threadId: chat.threadId,
      runId: RunId.make("run-1"),
      pageId: DesignElementId.make("page"),
      opened: { count: 1, isShown: false, elementId: id },
    },
  };
};
const apply = (...bots: ReadonlyArray<DesignBotAtWork>) =>
  act(() => applyDesignBots(chat.environmentId, bots));
const view = (width = size.width) => (
  <div style={{ ...size, width }}>
    <DesignMiniView threadRef={chat} width={width} height={size.height} />
  </div>
);
const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
/** Whether an element is whole inside the drawing. */
const isInView = (id: string) => {
  const element = box(`[data-design-element="${id}"]`);
  const around = box("[data-design-mini]");
  return (
    element !== undefined &&
    around !== undefined &&
    element.left >= around.left &&
    element.right <= around.right &&
    element.top >= around.top &&
    element.bottom <= around.bottom
  );
};

/** The view of a bot that draws in the phone. */
const open = async () => {
  count = 0;
  server.elements = file();
  resetDesignMiniViewsForTests();
  useRightPanelStore.setState({ byThreadKey: {} });
  await apply(draws("title"));
  return render(view());
};

it("shows the screen the bot draws in, whole, then goes with it to another", async () => {
  await using screen = await open();
  await expect.element(page.getByText("Home")).toBeVisible();
  await expect.element(page.getByText("Colette").first()).toBeVisible();
  await expect.poll(() => isInView("phone")).toBe(true);
  expect(document.querySelector('[data-design-element="far"]')).toBeNull();
  await expect.poll(() => box("[data-design-cursor]")).toBeDefined();

  await apply(draws("far"));
  await screen.rerender(view());
  await expect.poll(() => isInView("far")).toBe(true);
});

it("opens the full Design with a click, and nothing in the drawing can be pressed", async () => {
  await using _ = await open();
  await page.getByRole("button", { name: "Open Home in Design" }).click();
  expect(selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, chat)?.kind).toBe(
    "design",
  );
  expect(document.querySelector("[data-design-mini]")!.closest("button")).not.toBeNull();
  expect(document.querySelector("[data-design-mini]")!.hasAttribute("inert")).toBe(true);
});

it("stays on the result without the hand, and says when its page is deleted", async () => {
  await using screen = await open();
  await expect.poll(() => box("[data-design-cursor]")).toBeDefined();
  await apply();
  await expect.poll(() => isInView("phone")).toBe(true);
  await expect.poll(() => document.querySelector("[data-design-cursor]")).toBeNull();

  server.elements = file("page", "phone", "title", "far");
  await screen.rerender(view(size.width + 1));
  await expect.element(page.getByText("This page was deleted")).toBeVisible();
});

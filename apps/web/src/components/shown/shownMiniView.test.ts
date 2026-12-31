import { scopedThreadKey, scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { ThreadStructureVisibleTurnItem } from "@yunoo/client-runtime/state/models";
import { EnvironmentId, RunId, ThreadId, TurnItemId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { beforeEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import {
  browserMiniPlayerSource,
  type ShownItem,
  usePreviewMiniPlayerStore,
} from "~/previewMiniPlayerStore";
import { useRightPanelStore } from "~/rightPanelStore";

import { shouldRenderPreviewMiniPlayer } from "../ChatView.logic";
import { dockFloatingPreviewInPanel } from "../preview/agentOpenedPreviews";
import {
  closeShownMiniView,
  floatShown,
  latestShown,
  resetShownMiniViewForTests,
} from "./shownMiniView";

const app = vi.hoisted(() => ({
  autoShow: true,
  isSheet: false,
  saved: new Map<string, string>(),
}));
vi.mock(import("~/hooks/useSettings"), async (original) => ({
  ...(await original()),
  getClientSettings: (() => ({ browserAutoShowFloatingPreview: app.autoShow })) as never,
}));
vi.mock(import("~/signedOut"), async (original) => ({
  ...(await original()),
  accountStorage: (() => ({
    getItem: (key: string) => app.saved.get(key) ?? null,
    setItem: (key: string, value: string) => app.saved.set(key, value),
    removeItem: (key: string) => app.saved.delete(key),
  })) as never,
}));

const chat = scopeThreadRef(EnvironmentId.make("shown"), ThreadId.make("chat"));
const plan = { tool: "file", path: "/work/docs/plan.md" } as const;

const item = (
  id: string,
  second: number,
  target: ShownItem["target"] = plan,
  runId = "run-1",
): ShownItem => {
  const time = DateTime.makeUnsafe(`2026-12-31T10:00:0${second}.000Z`);
  return {
    id: TurnItemId.make(id),
    type: "shown",
    name: id,
    target,
    threadId: chat.threadId,
    runId: RunId.make(runId),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: second,
    status: "completed",
    title: null,
    startedAt: time,
    completedAt: time,
    updatedAt: time,
  };
};
const float = (shown: ShownItem) => floatShown(chat, shown, "/work");
const player = () => usePreviewMiniPlayerStore.getState();
const inFront = () => {
  const source = player().byThreadKey[scopedThreadKey(chat)]?.source;
  return source?.kind === "shown" ? source.item.id : (source?.kind ?? null);
};

beforeEach(() => {
  Object.assign(app, { autoShow: true, isSheet: false });
  app.saved.clear();
  resetShownMiniViewForTests();
  usePreviewMiniPlayerStore.setState({ byThreadKey: {} });
  useRightPanelStore.setState({ byThreadKey: {} });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: app.isSheet }), localStorage: {} });
  onTestFinished(() => void vi.unstubAllGlobals());
});

it("takes the last thing of the turn that has no floating view of its own", () => {
  const rows = [
    item("old", 9, plan, "run-0"),
    item("terminal", 1, { tool: "terminal", terminalId: "term-1" }),
    // Shown again after the changes: its card keeps its place, and it is the last.
    item("plan", 4),
    item("changes", 3, { tool: "changes" }),
    item("page", 5, { tool: "browser", url: "https://example.com/" }),
    item("newer", 6, null),
  ].map((shown): ThreadStructureVisibleTurnItem => ({
    position: 0,
    visibility: "local",
    sourceThreadId: chat.threadId,
    sourceItemId: shown.id,
    item: shown,
  }));
  expect(latestShown(rows, RunId.make("run-1"))?.id).toBe("plan");
  expect(latestShown(rows, null)).toBeNull();
});

it("comes in front once for each time it is shown", () => {
  player().open(chat, browserMiniPlayerSource("tab"));
  float(item("plan", 1));
  expect(inFront()).toBe("plan");
  // The app is loaded again: the card is there to open it.
  usePreviewMiniPlayerStore.setState({ byThreadKey: {} });
  resetShownMiniViewForTests();
  float(item("plan", 1));
  expect(inFront()).toBeNull();
  float(item("plan", 2));
  expect(inFront()).toBe("plan");
});

it("stays closed for the same thing, and comes back for another one", () => {
  float(item("plan", 1));
  closeShownMiniView(chat, item("plan", 1));
  float(item("plan", 2));
  expect(inFront()).toBeNull();
  float(item("changes", 3, { tool: "changes" }));
  expect(inFront()).toBe("changes");
});

it("leaves the chat alone where floating views are off or have no room", () => {
  app.autoShow = false;
  float(item("plan", 1));
  Object.assign(app, { autoShow: true, isSheet: true });
  float(item("plan", 1));
  expect(inFront()).toBeNull();
});

it.each([
  ["a file", plan, () => useRightPanelStore.getState().openFile(chat, "docs/plan.md")],
  ["the changes", { tool: "changes" }, () => useRightPanelStore.getState().open(chat, "diff")],
  [
    "a terminal",
    { tool: "terminal", terminalId: "term-1" },
    () => useRightPanelStore.getState().openTerminal(chat, "term-1"),
  ],
  [
    "a pull request",
    { tool: "pull-request", url: "https://github.com/shop/app/pull/12" },
    () =>
      useRightPanelStore.getState().openPullRequest(chat, {
        projectId: "app",
        repository: "shop/app",
        number: 12,
        url: "https://github.com/shop/app/pull/12",
      }),
  ],
] as const)("gives its place to the panel that has %s", (_, target, open) => {
  float(item("shown", 1, target));
  const { source } = player().byThreadKey[scopedThreadKey(chat)]!;
  useRightPanelStore.getState().openFile(chat, "plan.md");
  dockFloatingPreviewInPanel(chat);
  expect(inFront()).toBe("shown");
  open();
  const panel = useRightPanelStore.getState().byThreadKey[scopedThreadKey(chat)]!;
  const surface = panel.surfaces.find(({ id }) => id === panel.activeSurfaceId)!;
  expect(shouldRenderPreviewMiniPlayer(source, surface)).toBe(false);
  dockFloatingPreviewInPanel(chat);
  expect(inFront()).toBeNull();
  // Shown again while it is open there, it does not float.
  float(item("shown", 2, target));
  expect(inFront()).toBeNull();
});

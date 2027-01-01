import { expect, it, vi } from "vite-plus/test";

import { loadFirstFrameChunks } from "./firstFrameChunks";
import type { AppRouter } from "./router";

vi.mock("./components/chat/rightPanelChunk", () => ({
  rightPanelChunk: { load: () => new Promise(() => {}) },
}));
vi.mock(import("./rightPanelStore"), async (original) => ({
  ...(await original()),
  isRightPanelOpen: () => true,
}));

it("stops holding the first render when the panel's code is slow", async () => {
  vi.useFakeTimers();
  const router = {
    state: { location: { pathname: "/" } },
    getMatchedRoutes: () => ({ routeParams: {} }),
  } as unknown as AppRouter;
  const onReady = vi.fn();
  try {
    void loadFirstFrameChunks(router).then(onReady);
    await vi.advanceTimersByTimeAsync(1_900);
    expect(onReady).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(onReady).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

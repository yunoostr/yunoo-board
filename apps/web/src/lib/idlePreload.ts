import { preloadChunk } from "./chunkReloadGuard";

/** Long enough for the first screen to have its data: until then, a preload would compete with it. */
const FIRST_SCREEN_MS = 3_000;

const waiting: Array<() => Promise<unknown>> = [];
let state: "before-first-screen" | "idle" | "loading" = "before-first-screen";

function whenIdle(run: () => void): void {
  // Safari has no requestIdleCallback.
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 5_000 });
  } else {
    window.setTimeout(run, 200);
  }
}

function loadNext(): void {
  const load = waiting.shift();
  if (!load) {
    state = "idle";
    return;
  }
  state = "loading";
  preloadChunk(() => load().finally(() => whenIdle(loadNext)));
}

/**
 * Loads a chunk the first screen leaves out, one at a time once the app is idle. Its first use then
 * opens at once, and still works if the server is gone by then.
 */
export function preloadWhenIdle(load: () => Promise<unknown>): void {
  waiting.push(load);
  if (state !== "idle") return;
  state = "loading";
  whenIdle(loadNext);
}

/** Called once, when the app first renders. */
export function startIdlePreloads(): void {
  window.setTimeout(() => whenIdle(loadNext), FIRST_SCREEN_MS);
}

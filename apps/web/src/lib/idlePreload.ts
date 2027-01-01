import { preloadChunk } from "./chunkReloadGuard";

/** Long enough for the first screen to have its data: until then, a preload would compete with it. */
const FIRST_SCREEN_MS = 3_000;

/** A chunk slower than this no longer holds back the next ones; it still loads. */
const SLOW_CHUNK_MS = 15_000;

const waiting: Array<() => Promise<unknown>> = [];
let state: "before-first-screen" | "idle" | "loading" = "before-first-screen";

function whenIdle(run: () => void): void {
  // Safari has no requestIdleCallback.
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, { timeout: 5_000 });
  } else {
    setTimeout(run, 200);
  }
}

function loadNext(): void {
  const load = waiting.shift();
  if (!load) {
    state = "idle";
    return;
  }
  state = "loading";
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    clearTimeout(slow);
    whenIdle(loadNext);
  };
  const slow = setTimeout(leave, SLOW_CHUNK_MS);
  // Async, so a load that throws at once fails like any other.
  preloadChunk(async () => {
    try {
      await load();
    } finally {
      leave();
    }
  });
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
  setTimeout(() => whenIdle(loadNext), FIRST_SCREEN_MS);
}

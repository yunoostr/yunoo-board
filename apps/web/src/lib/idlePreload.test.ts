import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
});

it("waits for the first screen, then loads one chunk at a time", async () => {
  const { preloadWhenIdle, startIdlePreloads } = await import("./idlePreload");
  const first = Promise.withResolvers<void>();
  const loads: string[] = [];
  preloadWhenIdle(() => {
    loads.push("first");
    return first.promise;
  });
  preloadWhenIdle(async () => {
    loads.push("second");
  });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(loads).toEqual([]);

  startIdlePreloads();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(loads).toEqual([]);
  await vi.advanceTimersByTimeAsync(9_000);
  expect(loads).toEqual(["first"]);

  first.resolve();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(loads).toEqual(["first", "second"]);
});

it("goes on after a chunk that fails, and takes the ones asked for later", async () => {
  const { preloadWhenIdle, startIdlePreloads } = await import("./idlePreload");
  const loads: string[] = [];
  preloadWhenIdle(() => Promise.reject(new Error("offline")));
  startIdlePreloads();
  await vi.advanceTimersByTimeAsync(10_000);
  preloadWhenIdle(async () => {
    loads.push("later");
  });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(loads).toEqual(["later"]);
});

it("goes on after a load that throws at once or never ends", async () => {
  const { preloadWhenIdle, startIdlePreloads } = await import("./idlePreload");
  const loads: string[] = [];
  preloadWhenIdle(() => {
    throw new Error("broken");
  });
  preloadWhenIdle(() => new Promise(() => {}));
  preloadWhenIdle(async () => {
    loads.push("last");
  });
  startIdlePreloads();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(loads).toEqual(["last"]);
});

import { describe, expect, it, vi } from "vite-plus/test";

import { defineChunk } from "./chunk";

describe("defineChunk", () => {
  it("is empty until its code arrives, then tells its readers once", async () => {
    const module = { name: "panel" };
    const chunk = defineChunk(() => Promise.resolve(module));
    const onLoad = vi.fn();
    chunk.subscribe(onLoad);
    expect(chunk.current()).toBeNull();

    await chunk.load();
    await chunk.load();

    expect(chunk.current()).toBe(module);
    expect(onLoad).toHaveBeenCalledTimes(1);
  });

  it("stops telling a reader that left", async () => {
    const chunk = defineChunk(() => Promise.resolve({}));
    const onLoad = vi.fn();
    chunk.subscribe(onLoad)();
    await chunk.load();
    expect(onLoad).not.toHaveBeenCalled();
  });

  it("does not fetch again what a preload already brought", async () => {
    const importChunk = vi.fn(() => Promise.resolve({}));
    const chunk = defineChunk(importChunk);
    await chunk.load();
    chunk.preload();
    expect(importChunk).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed preload silent and lets a real use try again", async () => {
    const module = {};
    const importChunk = vi
      .fn<() => Promise<object>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(module);
    const chunk = defineChunk(importChunk);
    chunk.preload();
    await Promise.resolve();
    expect(chunk.current()).toBeNull();
    await expect(chunk.load()).resolves.toBe(module);
  });
});

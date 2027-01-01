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

  it("stays empty when the page is about to reload instead", async () => {
    const chunk = defineChunk<object>(() => Promise.resolve(undefined));
    const onLoad = vi.fn();
    chunk.subscribe(onLoad);
    await expect(chunk.load()).rejects.toThrow("reloading");
    expect(chunk.current()).toBeNull();
    expect(onLoad).not.toHaveBeenCalled();
  });

  it("stays empty after a failure, and can still load", async () => {
    const module = {};
    const importChunk = vi
      .fn<() => Promise<object>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(module);
    const chunk = defineChunk(importChunk);
    await expect(chunk.load()).rejects.toThrow("offline");
    expect(chunk.current()).toBeNull();
    await expect(chunk.load()).resolves.toBe(module);
  });
});

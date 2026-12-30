import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { designCamera, showDesignPage } from "./designCameras";

const KEY = "yunoo:design-view:v1";
const saved = new Map<string, string>();
const refuse = () => {
  throw new DOMException("full", "QuotaExceededError");
};
const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  saved.clear();
  storage.getItem.mockImplementation((key: string) => saved.get(key) ?? null);
  storage.setItem.mockImplementation((key: string, value: string) => void saved.set(key, value));
  vi.stubGlobal("window", { localStorage: storage });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const view = { x: 12, y: -8, zoom: 2 };

describe("designCamera", () => {
  it("keeps a view once the gesture ends, beside those another window kept", () => {
    const other = ["here:other", { x: 1, y: 1, zoom: 1 }];
    const camera = designCamera("here:kept");
    camera.set(view);
    expect(camera.isMoving()).toBe(true);
    saved.set(KEY, JSON.stringify({ cameras: [other], pages: [["file", "page"]] }));
    vi.runAllTimers();
    expect(camera.isMoving()).toBe(false);
    expect(JSON.parse(saved.get(KEY)!)).toEqual({
      cameras: [other, ["here:kept", view]],
      pages: [["file", "page"]],
    });
  });

  it("does not keep a view nobody chose", () => {
    designCamera("here:first").set(view, { saved: false });
    vi.runAllTimers();
    expect(saved.size).toBe(0);
  });

  it("still moves when the storage is full or refused", () => {
    storage.getItem.mockImplementation(refuse);
    storage.setItem.mockImplementation(refuse);
    const camera = designCamera("here:refused");
    expect(camera.get()).toBeNull();
    camera.set(view);
    vi.runAllTimers();
    expect(camera.get()).toEqual(view);
    expect(() => showDesignPage("file", "page")).not.toThrow();
  });

  it.each(["not json", "null", '{"cameras":[["here:bad",{"x":1,"y":1,"zoom":0}]],"pages":[]}'])(
    "opens on everything after a storage it cannot read: %s",
    (text) => {
      saved.set(KEY, text);
      expect(designCamera(`here:unreadable:${text}`).get()).toBeNull();
      expect(designCamera("here:bad").get()).toBeNull();
    },
  );
});

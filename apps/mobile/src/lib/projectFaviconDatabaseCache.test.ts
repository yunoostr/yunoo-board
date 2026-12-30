import {
  BOT_PHOTO_FIT,
  PROJECT_FAVICON_MAX_DATA_URL_LENGTH,
} from "@yunoo/client-runtime/project-favicon-cache";
import { BotId, EnvironmentId, SpaceImage } from "@yunoo/contracts";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import { vi } from "vite-plus/test";

import { MobileDatabase } from "../persistence/mobile-database";
import { downscaleProjectFavicon } from "./projectFaviconDatabaseCache";

const native = vi.hoisted(() => ({
  load: vi.fn(async (_url: string, options: { maxWidth: number; maxHeight: number }) => ({
    width: options.maxWidth,
    height: options.maxHeight,
    release: vi.fn(),
  })),
  write: vi.fn(async () => {}),
  path: vi.fn(async () => "/cache/thumbnail"),
  read: vi.fn(),
  remove: vi.fn(),
}));

const phone = vi.hoisted(() => {
  // The cache takes `fetch` when it loads, so this stands in before any import.
  const answer = {
    body: new Uint8Array(),
    downloads: [] as Array<string>,
    wait: Promise.resolve(),
    /** How heavy the phone makes a photo of this many pixels a side. */
    weight: (_size: number) => 1_000,
    renders: [] as Array<{ width?: number; height?: number }>,
    released: 0,
    source: { width: 600, height: 900 },
  };
  globalThis.fetch = async (input) => {
    answer.downloads.push(String(input));
    await answer.wait;
    return new Response(answer.body, { headers: { "content-type": "image/png" } });
  };
  return answer;
});

vi.mock("expo-image-manipulator", () => {
  const image = (size: { width: number; height: number }) => ({
    ...size,
    release: () => (phone.released += 1),
    saveAsync: async (options: { format: string }) => ({
      uri: `file:///cache/${phone.renders.length}.${options.format}`,
      base64: "A".repeat(phone.weight(Math.min(size.width, size.height))),
    }),
  });
  return {
    SaveFormat: { WEBP: "webp" },
    ImageManipulator: {
      manipulate: () => ({
        renderAsync: async () => image(phone.source),
        resize: (size: { width?: number; height?: number }) => {
          phone.renders.push(size);
          const ratio = phone.source.width / phone.source.height;
          return {
            renderAsync: async () =>
              image({
                width: size.width ?? Math.round((size.height ?? 0) * ratio),
                height: size.height ?? Math.round((size.width ?? 0) / ratio),
              }),
          };
        },
      }),
    },
  };
});
vi.mock("expo-image", () => ({
  Image: {
    loadAsync: native.load,
    writeToCacheAsync: native.write,
    getCachePathAsync: native.path,
  },
}));
vi.mock("expo-file-system", () => ({
  File: class {
    size = 24_000;
    base64 = native.read;
    delete = native.remove;
  },
}));

const laptop = EnvironmentId.make("laptop");
const desk = EnvironmentId.make("desk");
const photoOf = (environmentId: EnvironmentId) => ({
  environmentId,
  botId: BotId.make("arthur"),
  updatedAt: "1",
});
const url = (revision: string) =>
  `https://laptop.test/api/assets/token/v${revision.repeat(64)}-arthur-avatar`;
const signal = () => new AbortController().signal;

/** The first bytes of a PNG, followed by `size` more. */
function png(size = 0) {
  const bytes = new Uint8Array(33 + size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes.set([0, 0, 0, 64, 0, 0, 0, 64], 16);
  return bytes;
}

const iconPng = "iVBORw0KGgoAAAAA";
const icon = { url: "https://remote/icon.png" };

let rows: Map<string, string>;
const unreadable = { now: false };
const rowKey = (...parts: ReadonlyArray<string>) => parts.join("|");

const closed = Effect.die("not used by the images");
const database = MobileDatabase.of({
  loadCache: () => Effect.succeedNone,
  listCache: (kind) =>
    unreadable.now
      ? Effect.die("the database is damaged")
      : Effect.sync(() =>
          [...rows].filter(([key]) => key.includes(`|${kind}|`)).map(([, value]) => value),
        ),
  saveCache: (environmentId, kind, key, _version, payload) =>
    Effect.sync(() => void rows.set(rowKey(environmentId, kind, key), payload)),
  removeCache: (environmentId, kind, key) =>
    Effect.sync(() => void rows.delete(rowKey(environmentId, kind, key))),
  clearCacheKind: () => closed,
  clearEnvironmentCache: (environmentId) =>
    Effect.sync(() => {
      for (const key of rows.keys()) if (key.startsWith(`${environmentId}|`)) rows.delete(key);
    }),
  clearAllCaches: closed,
  inspectCaches: closed,
  loadPreferencesJson: closed,
  savePreferencesJson: () => closed,
});

/** Opens the app again: nothing is in memory, the phone's database is as it was left. */
async function launch() {
  vi.resetModules();
  const module = await import("./projectFaviconDatabaseCache");
  module.attachProjectFaviconDatabase(database);
  return module.projectFaviconDatabaseCache;
}

/** What the app runs when a machine is removed, or ends this phone's access. */
const clearMachine = Effect.fn(function* (environmentId: EnvironmentId) {
  // Loaded after `launch`, so it holds the same image cache.
  const { make } = yield* Effect.promise(() => import("../connection/environment-cache-store"));
  const store = yield* make().pipe(Effect.provideService(MobileDatabase, database));
  yield* store.clear(environmentId);
});

beforeEach(() => {
  vi.clearAllMocks();
  native.read.mockReset().mockResolvedValue(iconPng);
  native.load.mockReset().mockImplementation(async (_url, { maxWidth }) => ({
    width: maxWidth,
    height: maxWidth,
    release: vi.fn(),
  }));
  rows = new Map();
  unreadable.now = false;
  Object.assign(phone, {
    body: png(),
    downloads: [],
    wait: Promise.resolve(),
    weight: () => 1_000,
    renders: [],
    released: 0,
    source: { width: 600, height: 900 },
  });
});
afterEach(() => vi.resetModules());

describe("mobile project icon thumbnails", () => {
  it("reduces an oversized encoding and deletes temporary thumbnail files", async () => {
    native.read.mockResolvedValueOnce(
      `iVBORw0KGgo${"a".repeat(PROJECT_FAVICON_MAX_DATA_URL_LENGTH)}`,
    );
    const thumbnail = await downscaleProjectFavicon(icon, new AbortController().signal);
    expect(thumbnail).toBe(`data:image/png;base64,${iconPng}`);
    expect(native.load.mock.calls.map(([, options]) => options.maxWidth)).toEqual([96, 48]);
    expect(native.remove).toHaveBeenCalledTimes(2);
    for (const call of native.load.mock.results)
      expect((await call.value).release).toHaveBeenCalledOnce();
  });
});

describe("bot photos on the phone", () => {
  it("has the photo when the app opens again, before any server answers", async () => {
    const first = await launch();
    const photo = await first.resolve(photoOf(laptop), url("a"), signal());
    await first.flush();
    expect(photo).toBe(`data:image/png;base64,${Base64.encode(png())}`);

    const next = await launch();
    await next.hydrate();
    expect(next.peek(photoOf(laptop))).toBe(photo);
    // The same picture is not downloaded again.
    expect(await next.resolve(photoOf(laptop), url("a"), signal())).toBe(photo);
    expect(phone.downloads).toHaveLength(1);
  });

  it("has a space's image offline once seen, and downloads a damaged one again", async () => {
    const image = {
      environmentId: laptop,
      spaceImage: SpaceImage.make(`${"a".repeat(64)}.webp`),
    };
    const first = await launch();
    const seen = await first.resolve(image, url("a"), signal());
    await first.flush();

    const offline = await launch();
    await offline.hydrate();
    expect(seen).toMatch(/^data:image/);
    expect(offline.peek(image)).toBe(seen);
    expect(await offline.resolve(image, null, signal())).toBe(seen);

    for (const [key, row] of rows) rows.set(key, row.replace(/base64,[^"]+/, "base64,AAAA"));
    const next = await launch();
    await next.hydrate();
    expect(next.peek(image)).toBeNull();
  });

  it("shrinks a heavy photo on its short side until it fits, and leaves no copy behind", async () => {
    phone.body = png(200_000);
    phone.weight = (size) => (size > 150 ? PROJECT_FAVICON_MAX_DATA_URL_LENGTH : 20_000);
    const cache = await launch();
    const photo = await cache.resolve(photoOf(laptop), url("a"), signal());
    expect(photo).toMatch(/^data:image\/webp;base64,A+$/);
    expect(photo!.length).toBeLessThanOrEqual(PROJECT_FAVICON_MAX_DATA_URL_LENGTH);
    expect(phone.renders).toEqual([{ width: BOT_PHOTO_FIT.size }, { width: 144 }]);
    expect(native.remove).toHaveBeenCalledTimes(2);
    // The photo and both small versions.
    expect(phone.released).toBe(3);
  });

  it.each([
    ["is no image", (row: string) => row.replace(/base64,[^"]+/, "base64,AAAA")],
    ["is cut short", (row: string) => row.slice(0, 40)],
  ])("downloads a kept photo again when it %s", async (_name, damage) => {
    const first = await launch();
    await first.resolve(photoOf(laptop), url("a"), signal());
    await first.flush();
    for (const [key, row] of rows) rows.set(key, damage(row));

    const next = await launch();
    await next.hydrate();
    expect(next.peek(photoOf(laptop))).toBeNull();
    expect(await next.resolve(photoOf(laptop), url("a"), signal())).toMatch(/^data:image\/png/);
    expect(phone.downloads).toHaveLength(2);
  });

  it("still shows photos when the phone's database cannot be read", async () => {
    unreadable.now = true;
    const cache = await launch();
    expect(await cache.resolve(photoOf(laptop), null, signal())).toBeNull();
    expect(await cache.resolve(photoOf(laptop), url("a"), signal())).toMatch(/^data:image\/png/);
  });

  it.effect("erases a machine's photos and no other's, even with one still downloading", () =>
    Effect.gen(function* () {
      const cache = yield* Effect.promise(launch);
      const photo = (environmentId: EnvironmentId, revision: string) =>
        cache.resolve(photoOf(environmentId), url(revision), signal());
      yield* Effect.promise(() => photo(laptop, "a"));
      yield* Effect.promise(() => photo(desk, "a"));
      let arrive = () => {};
      phone.wait = new Promise((resolve) => (arrive = resolve));
      const late = photo(laptop, "b");
      yield* Effect.promise(() => vi.waitFor(() => expect(phone.downloads).toHaveLength(3)));
      yield* clearMachine(laptop);
      arrive();
      yield* Effect.promise(() => late);
      yield* Effect.promise(() => cache.flush());
      expect(cache.peek(photoOf(laptop))).toBeNull();
      expect([...rows.keys()].every((key) => key.startsWith("desk|"))).toBe(true);
      expect(rows.size).toBe(1);
    }),
  );
});

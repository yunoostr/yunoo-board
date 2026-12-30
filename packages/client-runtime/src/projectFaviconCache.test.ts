import { describe, expect, it, vi } from "vite-plus/test";
import { BotId, EnvironmentId, SpaceImage } from "@yunoo/contracts";

import {
  BOT_PHOTO_FIT,
  createProjectFaviconCache,
  createProjectFaviconImageLoader,
  PROJECT_FAVICON_CACHE_MAX_BYTES,
  PROJECT_FAVICON_CACHE_MAX_ENTRIES,
  PROJECT_FAVICON_MAX_DATA_URL_LENGTH,
  type ProjectFaviconEntry,
  type ProjectFaviconStorage,
} from "./projectFaviconCache.ts";

const target = { environmentId: EnvironmentId.make("remote"), cwd: "/workspace" };
const url = "https://remote.test/api/assets/token-a/vabc-icon.svg";
const image = "data:image/png;base64,aWNvbg==";
const signal = () => new AbortController().signal;
const png = { headers: { "content-type": "image/png" } };

function fixture() {
  const records = new Map<string, ProjectFaviconEntry>();
  const load = vi.fn(async () => image);
  const storage: ProjectFaviconStorage = {
    list: async () => [...records.values()],
    put: async (key, entry) => {
      records.set(key, entry);
    },
    remove: async (key) => {
      records.delete(key);
    },
  };
  return {
    storage,
    load,
    records,
    cache: createProjectFaviconCache({ storage, load }),
  };
}

describe("space pictures in the icon cache", () => {
  it("keeps a picture by its name, for an offline launch, beside the one before it", async () => {
    const { cache, load, storage } = fixture();
    const of = (hash: string) => ({
      environmentId: target.environmentId,
      spaceImage: SpaceImage.make(`${hash.repeat(64)}.webp`),
    });
    const url = (token: string) => `https://remote.test/api/assets/${token}/v-space.webp`;
    expect(await cache.resolve(of("a"), url("one"), signal())).toBe(image);
    expect(load).toHaveBeenCalledWith(url("one"), expect.anything(), BOT_PHOTO_FIT);
    await cache.flush();

    const reopened = createProjectFaviconCache({ storage, load });
    await reopened.hydrate();
    expect(reopened.peek(of("a"))).toBe(image);
    // Another signature of the same picture asks for nothing.
    expect(await reopened.resolve(of("a"), url("two"), signal())).toBe(image);
    expect(load).toHaveBeenCalledTimes(1);
    // A new picture shows nothing of the old one while it loads.
    expect(reopened.peek(of("b"))).toBeNull();
  });
});

describe("bot photos in the icon cache", () => {
  const bot = { environmentId: target.environmentId, botId: BotId.make("arthur"), updatedAt: "1" };
  const photoUrl = (token: string, revision: string) =>
    `https://remote.test/api/assets/${token}/v${revision.repeat(64)}-arthur-avatar`;

  it("loads a photo once per revision, across launches, and keeps no signed URL", async () => {
    const { cache, load, records, storage } = fixture();
    expect(await cache.resolve(bot, photoUrl("token-a", "a"), signal())).toBe(image);
    expect(load).toHaveBeenCalledWith(photoUrl("token-a", "a"), expect.anything(), BOT_PHOTO_FIT);
    await cache.flush();
    expect(JSON.stringify([...records])).not.toContain("token-a");

    const reopened = createProjectFaviconCache({ storage, load });
    await reopened.hydrate();
    expect(reopened.peek(bot)).toBe(image);
    // Renamed since: another date, a new signature, the same picture.
    const renamed = { ...bot, updatedAt: "2" };
    expect(await reopened.resolve(renamed, photoUrl("token-b", "a"), signal())).toBe(image);
    expect(load).toHaveBeenCalledTimes(1);

    const next = "data:image/png;base64,bmV3";
    load.mockResolvedValueOnce(next);
    expect(await reopened.resolve(renamed, photoUrl("token-c", "b"), signal())).toBe(next);
    expect(records.size).toBe(1);
  });

  it("follows the bot's date when the server does not name the picture's revision", async () => {
    const { cache, load } = fixture();
    const url = "https://remote.test/api/assets/token/arthur-avatar";
    await cache.resolve(bot, url, signal());
    await cache.resolve(bot, url, signal());
    expect(load).toHaveBeenCalledTimes(1);
    await cache.resolve({ ...bot, updatedAt: "2" }, url, signal());
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("never brings a forgotten photo back, from memory, from storage or from a late load", async () => {
    const { cache, load, records, storage } = fixture();
    await cache.resolve(bot, photoUrl("token", "a"), signal());
    cache.forgetBotPhoto(bot);
    expect(cache.peek(bot)).toBeNull();
    await cache.flush();
    expect(records.size).toBe(0);

    let arrive = (_: string) => {};
    load.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    const late = cache.resolve(bot, photoUrl("token", "a"), signal());
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    cache.forgetBotPhoto(bot);
    arrive(image);
    expect(await late).toBeNull();

    // A new launch hears of the drawn character before it has read its storage.
    await cache.resolve(bot, photoUrl("token", "a"), signal());
    await cache.flush();
    expect(records.size).toBe(1);
    const reopened = createProjectFaviconCache({ storage, load });
    reopened.forgetBotPhoto(bot);
    await reopened.hydrate();
    expect(reopened.peek(bot)).toBeNull();
    await reopened.flush();
    expect(records.size).toBe(0);
    // The next photo is kept as usual.
    await reopened.resolve(bot, photoUrl("token", "b"), signal());
    expect(reopened.peek(bot)).toBe(image);
  });

  it("shows a new photo it cannot keep, and drops the old one", async () => {
    const { storage, records } = fixture();
    const heavy = async () => new Response("a".repeat(PROJECT_FAVICON_MAX_DATA_URL_LENGTH), png);
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("icon", png));
    const load = createProjectFaviconImageLoader({
      fetch,
      downscale: () => Promise.reject(new Error("Too heavy.")),
    });
    const cache = createProjectFaviconCache({ storage, load });
    expect(await cache.resolve(bot, photoUrl("token", "a"), signal())).toBe(image);

    fetch.mockImplementation(heavy);
    const next = photoUrl("token", "b");
    expect(await cache.resolve(bot, next, signal())).toBe(next);
    expect(cache.peek(bot)).toBeNull();
    await cache.flush();
    expect(records.size).toBe(0);
  });

  it("keeps the old photo when the network fails, before or during the download", async () => {
    const { storage, records } = fixture();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("icon", png));
    const load = createProjectFaviconImageLoader({ fetch, downscale: async () => image });
    const cache = createProjectFaviconCache({ storage, load });
    await cache.resolve(bot, photoUrl("token", "a"), signal());

    fetch.mockRejectedValueOnce(new TypeError("Offline."));
    expect(await cache.resolve(bot, photoUrl("token", "b"), signal())).toBe(image);
    const cut = new ReadableStream({ pull: (stream) => stream.error(new TypeError("Cut.")) });
    fetch.mockResolvedValueOnce(new Response(cut, png));
    expect(await cache.resolve(bot, photoUrl("token", "b"), signal())).toBe(image);
    await cache.flush();
    expect(records.size).toBe(1);
  });

  it("shows a bot of one environment nowhere else, and forgets it with that environment", async () => {
    const { cache, records } = fixture();
    const other = { ...bot, environmentId: EnvironmentId.make("other") };
    await cache.resolve(bot, photoUrl("token", "a"), signal());
    await cache.resolve(target, url, signal());
    expect(cache.peek(other)).toBeNull();
    await cache.resolve(other, photoUrl("token", "a"), signal());
    await cache.clearEnvironment(bot.environmentId);
    expect(cache.peek(bot)).toBeNull();
    expect(cache.peek(other)).toBe(image);
    expect(records.size).toBe(1);
  });
});

describe("persistent project favicon cache", () => {
  it("isolates environments, workspaces, and icon selections", async () => {
    const { cache } = fixture();
    await cache.resolve(target, url, signal());
    expect(cache.peek({ ...target, faviconPath: null })).toBe(image);
    expect(cache.peek({ ...target, faviconPath: "brand.svg" })).toBeNull();
    expect(cache.peek({ ...target, cwd: "/other" })).toBeNull();
    expect(cache.peek({ ...target, environmentId: EnvironmentId.make("other") })).toBeNull();
  });

  it("bounds individual images, total bytes, and entry count in storage", async () => {
    const { cache, load, records } = fixture();
    load.mockResolvedValueOnce(
      `data:image/png;base64,${"a".repeat(PROJECT_FAVICON_MAX_DATA_URL_LENGTH)}`,
    );
    expect(await cache.resolve(target, url, signal())).toBe(url);
    expect(cache.peek(target)).toBeNull();
    const large = `data:image/png;base64,${"a".repeat(PROJECT_FAVICON_MAX_DATA_URL_LENGTH - 32)}`;
    load.mockResolvedValue(large);
    for (let i = 0; i < 40; i++) {
      await cache.resolve({ ...target, cwd: `/large-${i}` }, url, signal());
    }
    await cache.flush();
    expect(
      [...records.values()].reduce((total, entry) => total + entry.dataUrl.length, 0),
    ).toBeLessThanOrEqual(PROJECT_FAVICON_CACHE_MAX_BYTES);
    expect(cache.peek({ ...target, cwd: "/large-0" })).toBeNull();
    expect(cache.peek({ ...target, cwd: "/large-39" })).toBe(large);
    load.mockResolvedValue(image);
    for (let i = 0; i <= PROJECT_FAVICON_CACHE_MAX_ENTRIES; i++) {
      await cache.resolve({ ...target, cwd: `/small-${i}` }, url, signal());
    }
    await cache.flush();
    expect(records.size).toBe(PROJECT_FAVICON_CACHE_MAX_ENTRIES);
    expect(cache.peek({ ...target, cwd: "/small-0" })).toBeNull();
  });

  it("loads saved icons once storage recovers from a failed read, keeping newer ones", async () => {
    const { storage, records } = fixture();
    const saved = (cwd: string) => ({
      ...target,
      cwd,
      faviconPath: null,
      revision: "old",
      dataUrl: image,
    });
    records.set("target", saved(target.cwd));
    for (let i = 0; i < PROJECT_FAVICON_CACHE_MAX_ENTRIES; i++) {
      records.set(`old-${i}`, saved(`/old-${i}`));
    }
    const blocked = new Error("Project icon cache is blocked.");
    const fresh = "data:image/png;base64,bmV3";
    const cache = createProjectFaviconCache({
      storage: {
        ...storage,
        list: vi.fn(storage.list).mockRejectedValueOnce(blocked),
        put: vi.fn(storage.put).mockRejectedValueOnce(blocked),
      },
      load: async () => fresh,
    });
    expect(await cache.resolve(target, url, signal())).toBe(fresh);
    await cache.hydrate();
    expect(cache.peek(target)).toBe(fresh);
    expect(cache.peek({ ...target, cwd: "/old-0" })).toBeNull();
    expect(cache.peek({ ...target, cwd: "/old-1" })).toBe(image);
  });

  it("evicts a stale cached icon when the replacement exceeds cache limits while keeping it on transient failures", async () => {
    const svgHeaders = { "content-type": "image/svg+xml" };
    const fetch = vi.fn(async () => new Response("<svg/>", { headers: svgHeaders }));
    const { storage, records } = fixture();
    const load = createProjectFaviconImageLoader({ fetch, downscale: async () => image });
    const cache = createProjectFaviconCache({ storage, load });
    const urlV2 = url.replace("vabc", "v2");
    const urlV3 = url.replace("vabc-icon.svg", "v3-icon.png");
    const v1DataUrl = await cache.resolve(target, url, signal());
    await cache.flush();
    expect(cache.peek(target)).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(records.size).toBe(1);
    fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await cache.resolve(target, urlV2, signal())).toBe(v1DataUrl);
    expect(cache.peek(target)).toBe(v1DataUrl);
    expect(records.size).toBe(1);
    fetch.mockResolvedValueOnce(
      new Response(new Uint8Array(PROJECT_FAVICON_MAX_DATA_URL_LENGTH), { headers: svgHeaders }),
    );
    expect(await cache.resolve(target, urlV2, signal())).toBe(urlV2);
    await cache.flush();
    expect(cache.peek(target)).toBeNull();
    expect(records.size).toBe(0);
    expect(await cache.resolve(target, url, signal())).toBe(v1DataUrl);
    const largePng = { "content-type": "image/png", "content-length": String(4 * 1024 * 1024 + 1) };
    fetch.mockResolvedValueOnce(new Response(null, { headers: largePng }));
    expect(await cache.resolve(target, urlV3, signal())).toBe(urlV3);
    await cache.flush();
    expect(cache.peek(target)).toBeNull();
    expect(records.size).toBe(0);
  });
});

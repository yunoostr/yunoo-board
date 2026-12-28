import { type Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const machine = vi.hoisted(() => {
  // The cache takes `fetch` when it loads, so this stands in before any import.
  const answer = { picture: null as Blob | null, downloads: 0 };
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    if (!String(input).startsWith("https://machine.test/")) return real(input, init);
    answer.downloads += 1;
    return Promise.resolve(new Response(answer.picture));
  };
  return answer;
});

import { openProjectFaviconCache, projectFaviconCache } from "../assets/projectFaviconCache";
import { startBotPhotoCleanup } from "./botPhotos";
import { botEnvironment } from "./bots";
import { environmentSummaries } from "./presentation";

const environmentId = EnvironmentId.make("photo-machine");
const target = { environmentId, botId: BotId.make("arthur"), updatedAt: "1" };
const signal = () => new AbortController().signal;

const emptyCache = () => ({ [Symbol.asyncDispose]: () => projectFaviconCache.clearAll() });

/** The app loads this picture as the bot's photo, and shrinks it to keep it. */
async function keepPhoto(picture: Blob) {
  machine.picture = picture;
  const kept = await projectFaviconCache.resolve(target, "https://machine.test/photo", signal());
  const image = new Image();
  image.src = kept!;
  await image.decode();
  return { kept: kept!, width: image.naturalWidth, height: image.naturalHeight };
}

/** Noise, so that it is too heavy to keep as it is. */
async function photo(width: number, height: number, type: string, alpha = 255) {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const context = canvas.getContext("2d")!;
  const noise = context.createImageData(width, height);
  let seed = 1;
  noise.data.forEach((_, index) => {
    seed = (seed * 48271) % 2147483647;
    noise.data[index] = index % 4 === 3 ? alpha : 100 + (seed % 41);
  });
  context.putImageData(noise, 0, 0);
  return new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!), type));
}

it("keeps a photo that is not square sharp on its short side", async () => {
  await using _cache = emptyCache();
  const kept = await keepPhoto(await photo(900, 600, "image/jpeg"));
  expect(kept.kept).toMatch(/^data:/);
  expect(Math.min(kept.width, kept.height)).toBe(192);
  expect(kept.width).toBe(288);
});

it.each([
  { name: "opaque", alpha: 255, type: "image/jpeg" },
  { name: "see-through", alpha: 128, type: "image/png" },
])("keeps a photo that is $name where the browser writes no WebP", async ({ alpha, type }) => {
  await using _cache = emptyCache();
  const toDataURL = HTMLCanvasElement.prototype.toDataURL;
  using _safari = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
    this: HTMLCanvasElement,
    asked,
    quality,
  ) {
    return toDataURL.call(this, asked === "image/webp" ? "image/png" : asked, quality);
  });
  const kept = await keepPhoto(await photo(900, 600, "image/png", alpha));
  expect(kept.kept.slice(5, kept.kept.indexOf(";"))).toBe(type);
  expect(kept.width / kept.height).toBeCloseTo(1.5, 1);
  // Noise is the heaviest picture there is: a real one stays larger.
  expect(kept.height).toBeGreaterThanOrEqual(alpha === 255 ? 192 : 48);
  await projectFaviconCache.flush();

  const downloads = machine.downloads;
  const nextLaunch = openProjectFaviconCache();
  expect(await nextLaunch.resolve(target, "https://machine.test/photo", signal())).toBe(kept.kept);
  expect(machine.downloads).toBe(downloads);
});

it("forgets the photo of a bot that shows a drawn character, and of no other", async () => {
  await using _cache = emptyCache();
  await keepPhoto(await photo(300, 300, "image/jpeg"));
  const bot = (kind: "image" | "yunoo") => ({ id: target.botId, picture: { kind } }) as Bot;
  const start = (kind: "image" | "yunoo") => {
    const registry = AtomRegistry.make({
      initialValues: [
        [environmentSummaries.connectedEnvironmentIdsAtom, [environmentId]],
        [botEnvironment.list({ environmentId, input: {} }), AsyncResult.success([bot(kind)])],
      ],
    });
    startBotPhotoCleanup(registry)();
    registry.dispose();
  };
  start("image");
  expect(projectFaviconCache.peek(target)).not.toBeNull();
  start("yunoo");
  expect(projectFaviconCache.peek(target)).toBeNull();
});

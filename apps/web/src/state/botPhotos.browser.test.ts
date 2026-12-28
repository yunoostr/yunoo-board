import { type Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const machine = vi.hoisted(() => {
  // The cache takes `fetch` when it loads, so this stands in before any import.
  const answer = { picture: null as Blob | null };
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) =>
    String(input).startsWith("https://machine.test/")
      ? Promise.resolve(new Response(answer.picture))
      : real(input, init);
  return answer;
});

import { projectFaviconCache } from "../assets/projectFaviconCache";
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
async function photo(width: number, height: number, type: string) {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const context = canvas.getContext("2d")!;
  const noise = context.createImageData(width, height);
  noise.data.forEach((_, index) => {
    noise.data[index] = index % 4 === 3 ? 255 : 100 + ((index * 7919) % 41);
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

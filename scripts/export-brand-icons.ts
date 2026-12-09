#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import sharp from "sharp";

import { BRAND_ASSET_PATHS, DEVELOPMENT_PUBLIC_ICON_OVERRIDES } from "./lib/brand-assets.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const MARK_PATH = "apps/web/src/assets/yunoo-mark.svg";
const MARK_VIEW_BOX = "4.5 3.5 55 55";
const CORNER_RADIUS = 0.2237;
const MARK_FRACTION = 0.6;
const MAC_BODY_INSET = 100 / 1024;

type Shape = "rounded" | "mac" | "square";

function iconSvg(markSvg: string, size: number, shape: Shape) {
  const inset = shape === "mac" ? size * MAC_BODY_INSET : 0;
  const body = size - inset * 2;
  const radius = shape === "square" ? 0 : body * CORNER_RADIUS;
  const mark = body * MARK_FRACTION;
  const markOffset = inset + (body - mark) / 2;
  const nestedMark = markSvg.replace(
    /<svg[^>]*>/,
    `<svg x="${markOffset}" y="${markOffset}" width="${mark}" height="${mark}" viewBox="${MARK_VIEW_BOX}">`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect x="${inset}" y="${inset}" width="${body}" height="${body}" rx="${radius}" fill="#000"/>${nestedMark}</svg>`;
}

const renderIcon = (markSvg: string, size: number, shape: Shape = "rounded") =>
  sharp(Buffer.from(iconSvg(markSvg, size, shape)), { density: 72 * Math.max(1, 1024 / size) })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();

async function renderAssets(markSvg: string) {
  const render = (size: number, shape: Shape = "rounded") => renderIcon(markSvg, size, shape);
  const [universal, mac, ios, appleTouch, icon192, icon512, favicon16, favicon32] =
    await Promise.all([
      render(1024),
      render(1024, "mac"),
      render(1024, "square"),
      render(180),
      render(192),
      render(512),
      render(16),
      render(32),
    ]);
  const ico = encodePngIco(
    await Promise.all(
      WINDOWS_ICON_SIZES.map(async (size) => ({ size, contents: await render(size) })),
    ),
  );

  const P = BRAND_ASSET_PATHS;
  const variants = [
    [P.developmentIosIconPng, P.developmentDesktopIconPng, P.developmentUniversalIconPng],
    [P.nightlyIosIconPng, P.nightlyMacIconPng, P.nightlyLinuxIconPng],
    [P.productionIosIconPng, P.productionMacIconPng, P.productionLinuxIconPng],
  ] as const;
  const webAndWindows = [
    [P.developmentWebAppleTouchIconPng, appleTouch],
    [P.developmentWebIcon192Png, icon192],
    [P.developmentWebIcon512Png, icon512],
    [P.developmentWebFavicon16Png, favicon16],
    [P.developmentWebFavicon32Png, favicon32],
    [P.developmentWebFaviconIco, ico],
    [P.developmentWindowsIconIco, ico],
    [P.nightlyWebAppleTouchIconPng, appleTouch],
    [P.nightlyWebIcon192Png, icon192],
    [P.nightlyWebIcon512Png, icon512],
    [P.nightlyWebFavicon16Png, favicon16],
    [P.nightlyWebFavicon32Png, favicon32],
    [P.nightlyWebFaviconIco, ico],
    [P.nightlyWindowsIconIco, ico],
    [P.productionWebAppleTouchIconPng, appleTouch],
    [P.productionWebIcon192Png, icon192],
    [P.productionWebIcon512Png, icon512],
    [P.productionWebFavicon16Png, favicon16],
    [P.productionWebFavicon32Png, favicon32],
    [P.productionWebFaviconIco, ico],
    [P.productionWindowsIconIco, ico],
  ] as const;

  const generated = new Map<string, Buffer>();
  for (const [iosPath, macPath, universalPath] of variants) {
    generated.set(iosPath, ios);
    generated.set(macPath, mac);
    generated.set(universalPath, universal);
  }
  for (const [path, contents] of webAndWindows) generated.set(path, contents);
  for (const override of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
    generated.set(override.targetRelativePath, generated.get(override.sourceRelativePath)!);
  }
  return generated;
}

const main = Effect.fn("exportBrandIcons")(function* (checkOnly: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositoryRoot = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const markSvg = yield* fs.readFileString(path.join(repositoryRoot, MARK_PATH));
  const generated = yield* Effect.promise(() => renderAssets(markSvg));

  if (checkOnly) {
    const stale: string[] = [];
    for (const [relativePath, contents] of generated) {
      const actual = yield* fs
        .readFile(path.join(repositoryRoot, relativePath))
        .pipe(Effect.orElseSucceed(() => null));
      if (!actual || !Buffer.from(actual).equals(contents)) stale.push(relativePath);
    }
    if (stale.length > 0) {
      return yield* Effect.die(
        new Error(`Generated icon assets are stale:\n${stale.map((p) => `- ${p}`).join("\n")}`),
      );
    }
    return yield* Console.log(`All ${generated.size} generated icon assets are current.`);
  }

  for (const [relativePath, contents] of generated) {
    const target = path.join(repositoryRoot, relativePath);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFile(target, contents);
  }
  yield* Console.log(`Updated ${generated.size} generated icon assets.`);
});

main(process.argv.includes("--check")).pipe(
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);

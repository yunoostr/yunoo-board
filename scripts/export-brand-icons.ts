#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import sharp from "sharp";

import { BRAND_ASSET_PATHS, DEVELOPMENT_PUBLIC_ICON_OVERRIDES } from "./lib/brand-assets.ts";
import {
  accessoryMarkup,
  CHANNEL_ICONS,
  FACE_MARKUP,
  iconComposerJson,
  layerSvg,
  markSvg as channelMarkSvg,
  MARK_BLUE,
  type ChannelIcon,
  type ChannelIconName,
} from "./lib/channel-icons.ts";
import { DMG_BACKGROUND_SIZE, dmgBackgroundSvg } from "./lib/dmg-background.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";
import { SOCIAL_CARD_SIZE, socialCardSvg } from "./lib/site-social-card.ts";

const MARK_PATHS = {
  large: "apps/web/src/assets/yunoo-mark.svg",
  small: "apps/web/src/assets/yunoo-mark-small.svg",
  tiny: "apps/web/src/assets/yunoo-mark-16.svg",
} as const;
const MARK_GRID = { large: 100, small: 32, tiny: 16 } as const;
const MARKETING_DIRECTORY = "apps/marketing";
const DMG_BACKGROUND_PATH = "apps/desktop/resources/dmg/dmg-background-latest";
const MAC_BODY_INSET = 100 / 1024;

type Shape = "rounded" | "mac" | "square";
type Marks = Record<keyof typeof MARK_PATHS, string>;

// Pixel-grid drawings serve 32 px and below (the 16 grid also serves 24, at 150%); the large
// drawing serves the rest.
const markFor = (marks: Marks, size: number) =>
  size <= 24
    ? ([marks.tiny, MARK_GRID.tiny] as const)
    : size <= 32
      ? ([marks.small, MARK_GRID.small] as const)
      : ([marks.large, MARK_GRID.large] as const);

function iconSvg(marks: Marks, size: number, shape: Shape) {
  const inset = shape === "mac" ? size * MAC_BODY_INSET : 0;
  const body = size - inset * 2;
  const [markSvg, grid] = markFor(marks, size);
  const nestedMark = markSvg.replace(
    /<svg[^>]*>/,
    `<svg x="${inset}" y="${inset}" width="${body}" height="${body}" viewBox="0 0 ${grid} ${grid}">`,
  );
  // iOS rounds the corners itself, so its icon must be an opaque square.
  const square =
    shape === "square" ? `<rect width="${size}" height="${size}" fill="${MARK_BLUE}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${square}${nestedMark}</svg>`;
}

// iOS rounds the corners itself, so the channel icons are opaque squares.
const renderChannelIosIcon = (icon: ChannelIcon) =>
  sharp(
    Buffer.from(channelMarkSvg(icon, true).replace("<svg ", '<svg width="1024" height="1024" ')),
  )
    .png({ compressionLevel: 9 })
    .toBuffer();

// The Icon Composer projects are generated too: a flat colour, the face and the accessory.
const NITRO_ICON_COMPOSER_PROJECT = "apps/mobile-nitro/ios/ReactNitro/AppIcon.icon";

function iconComposerFiles(projects: Record<ChannelIconName, string>) {
  const files = new Map<string, Buffer>();
  for (const [name, project] of Object.entries(projects) as Array<[ChannelIconName, string]>) {
    const icon: ChannelIcon = CHANNEL_ICONS[name];
    files.set(`${project}/Assets/face.svg`, Buffer.from(layerSvg(FACE_MARKUP)));
    if (icon.accessory) {
      files.set(`${project}/Assets/accessory.svg`, Buffer.from(layerSvg(accessoryMarkup(icon))));
    }
    files.set(`${project}/icon.json`, Buffer.from(iconComposerJson(icon)));
  }
  return files;
}

const renderIcon = (marks: Marks, size: number, shape: Shape = "rounded") =>
  sharp(Buffer.from(iconSvg(marks, size, shape)), { density: 72 * Math.max(1, 1024 / size) })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();

async function renderAssets(marks: Marks) {
  const render = (size: number, shape: Shape = "rounded") => renderIcon(marks, size, shape);
  const [universal, mac, appleTouch, icon192, icon512, favicon16, favicon32] = await Promise.all([
    render(1024),
    render(1024, "mac"),
    render(180, "square"),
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
    [
      "development",
      P.developmentIosIconPng,
      P.developmentDesktopIconPng,
      P.developmentUniversalIconPng,
    ],
    ["production", P.productionIosIconPng, P.productionMacIconPng, P.productionLinuxIconPng],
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
    [P.productionWebAppleTouchIconPng, appleTouch],
    [P.productionWebIcon192Png, icon192],
    [P.productionWebIcon512Png, icon512],
    [P.productionWebFavicon16Png, favicon16],
    [P.productionWebFavicon32Png, favicon32],
    [P.productionWebFaviconIco, ico],
    [P.productionWindowsIconIco, ico],
  ] as const;

  const generated = new Map<string, Buffer>();
  const siteIcon = await sharp(Buffer.from(iconSvg(marks, 1024, "rounded")), { density: 72 })
    .webp({ quality: 90 })
    .toBuffer();
  const siteCard = await sharp(Buffer.from(socialCardSvg(marks.large)), {
    density: 144,
  })
    .resize(SOCIAL_CARD_SIZE.width * 2, SOCIAL_CARD_SIZE.height * 2)
    .webp({ quality: 90 })
    .toBuffer();
  // Finder pairs the @2x file with the @1x one by name.
  for (const [suffix, scale] of [
    ["", 1],
    ["@2x", 2],
  ] as const) {
    generated.set(
      `${DMG_BACKGROUND_PATH}${suffix}.png`,
      await sharp(Buffer.from(dmgBackgroundSvg(marks.large)), { density: 72 * scale })
        .resize(DMG_BACKGROUND_SIZE.width * scale, DMG_BACKGROUND_SIZE.height * scale)
        .png({ compressionLevel: 9 })
        .toBuffer(),
    );
  }
  const site = [
    ["public/favicon.ico", ico],
    ["public/favicon-16x16.png", favicon16],
    ["public/favicon-32x32.png", favicon32],
    ["public/apple-touch-icon.png", appleTouch],
    ["src/assets/icon.webp", siteIcon],
    ["src/assets/social-card.webp", siteCard],
  ] as const;
  for (const [file, contents] of site) generated.set(`${MARKETING_DIRECTORY}/${file}`, contents);
  for (const [channel, iosPath, macPath, universalPath] of variants) {
    generated.set(iosPath, await renderChannelIosIcon(CHANNEL_ICONS[channel]));
    generated.set(macPath, mac);
    generated.set(universalPath, universal);
  }
  generated.set(P.nightlyIosIconPng, await renderChannelIosIcon(CHANNEL_ICONS.nightly));
  for (const [path, contents] of webAndWindows) generated.set(path, contents);
  for (const [path, contents] of iconComposerFiles({
    development: P.developmentIconComposerProject,
    nightly: P.nightlyIconComposerProject,
    production: P.productionIconComposerProject,
    nitro: NITRO_ICON_COMPOSER_PROJECT,
  })) {
    generated.set(path, contents);
  }
  // The docs and marketing sites keep their own copies of the favicon set.
  for (const dir of ["apps/docs/public", "apps/marketing/public"]) {
    generated.set(`${dir}/apple-touch-icon.png`, appleTouch);
    generated.set(`${dir}/favicon.ico`, ico);
  }
  generated.set("apps/marketing/public/favicon-16x16.png", favicon16);
  generated.set("apps/marketing/public/favicon-32x32.png", favicon32);
  for (const override of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
    generated.set(override.targetRelativePath, generated.get(override.sourceRelativePath)!);
  }
  return generated;
}

const main = Effect.fn("exportBrandIcons")(function* (checkOnly: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositoryRoot = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const marks: Marks = {
    large: yield* fs.readFileString(path.join(repositoryRoot, MARK_PATHS.large)),
    small: yield* fs.readFileString(path.join(repositoryRoot, MARK_PATHS.small)),
    tiny: yield* fs.readFileString(path.join(repositoryRoot, MARK_PATHS.tiny)),
  };
  const generated = yield* Effect.promise(() => renderAssets(marks));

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

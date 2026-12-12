#!/usr/bin/env node

// Android masks a 72dp safe area inside 108dp: the face and accessory sit in its 66dp circle over a
// plain colour. No themed (monochrome) icon on purpose: the system would tint it.
//   node scripts/export-android-icons.ts [--check]

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sharp from "sharp";

import {
  CHANNEL_ICONS,
  FACE_MARKUP,
  accessoryMarkup,
  type ChannelIconName,
} from "./lib/channel-icons.ts";

const ADAPTIVE_CANVAS = 432;
// The 100-unit face spans 66 dp so its cheeks and accessories, the farthest points, stay inside.
const FACE_SIZE = 256;
const MOBILE_ASSETS = "apps/mobile/assets";
const NITRO_LAUNCHER_FOREGROUND =
  "apps/mobile-nitro/android/app/src/main/res/drawable-nodpi/ic_launcher_foreground.png";

// React Nitro has its own launcher resources, with the background colour in values/colors.xml.
const OUTPUTS = [
  ["production", `${MOBILE_ASSETS}/android-icon-foreground-prod.png`],
  ["development", `${MOBILE_ASSETS}/android-icon-foreground-dev.png`],
  ["nightly", `${MOBILE_ASSETS}/android-icon-foreground-nightly.png`],
  ["nitro", NITRO_LAUNCHER_FOREGROUND],
] as const satisfies ReadonlyArray<readonly [ChannelIconName, string]>;

export class AndroidIconRenderError extends Schema.TaggedError<AndroidIconRenderError>()(
  "AndroidIconRenderError",
  { channel: Schema.String, cause: Schema.Defect() },
) {}

const renderForeground = (channel: ChannelIconName) => {
  const offset = (ADAPTIVE_CANVAS - FACE_SIZE) / 2;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ADAPTIVE_CANVAS}" height="${ADAPTIVE_CANVAS}" viewBox="0 0 ${ADAPTIVE_CANVAS} ${ADAPTIVE_CANVAS}" fill="none">` +
    `<g transform="translate(${offset} ${offset}) scale(${FACE_SIZE / 100})">${FACE_MARKUP}${accessoryMarkup(CHANNEL_ICONS[channel])}</g></svg>`;
  return Effect.tryPromise({
    try: () => sharp(Buffer.from(svg), { density: 300 }).resize(ADAPTIVE_CANVAS).png().toBuffer(),
    catch: (cause) => new AndroidIconRenderError({ channel, cause }),
  });
};

const exportAndroidIcons = Effect.fn("androidIcons.export")(function* (checkOnly: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const stale: Array<string> = [];
  for (const [channel, relativePath] of OUTPUTS) {
    const contents = yield* renderForeground(channel);
    const target = path.join(repositoryRoot, relativePath);
    if (checkOnly) {
      const actual = yield* fs.readFile(target).pipe(Effect.orElseSucceed(() => null));
      if (!actual || !Buffer.from(actual).equals(contents)) stale.push(relativePath);
      continue;
    }
    yield* fs.writeFile(target, contents);
    yield* Console.log(`wrote ${relativePath}`);
  }
  if (stale.length > 0) {
    return yield* Effect.die(
      new Error(`Android icons are stale:\n${stale.map((p) => `- ${p}`).join("\n")}`),
    );
  }
  if (checkOnly) yield* Console.log(`All ${OUTPUTS.length} Android icons are current.`);
});

if (import.meta.main) {
  exportAndroidIcons(process.argv.includes("--check")).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}

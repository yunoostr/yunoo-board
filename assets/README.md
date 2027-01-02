# Brand icons

All application icons are rendered by `scripts/export-brand-icons.ts` from the Pastille drawings in `apps/web/src/assets`: `yunoo-mark.svg` (100×100, used above 32 px) and the pixel-grid drawings `yunoo-mark-small.svg` (32 px grid, used up to 32 px) and `yunoo-mark-16.svg` (16 px grid, used at 16 px). The mark is already a blue rounded square, so nothing is drawn behind it, except iOS, whose icon is an opaque square. The dev and production paths receive identical files so packaging keeps its existing file names. The nightly path keeps only the iOS and touch icons that the mobile preview build reads.

Run `vp run icons:export` from the repository root to regenerate the tracked iOS, macOS, Linux, Windows and web assets. The development web exports are also copied to `apps/web/public` for the browser favicon, web app manifest icons, and splash screen, and the favicon set is also written to `apps/docs/public` and `apps/marketing/public`. Run `vp run icons:check` to verify that the generated assets and public copies match the SVG without changing files.

The macOS PNG follows the classic safe area: an 824×824 body inset 100 pixels on every side. The other PNGs and the ICO files are the full-bleed rounded Pastille.

The macOS icon has no native shadow: it is the flat 824×824 body only.

## Channel icons

The mobile apps tell their release channels apart by the Pastille's colour and an accessory, drawn like the ones of `Bouille` and kept in `scripts/lib/channel-icons.ts`: production is the blue `#5b7cf6` with nothing on it, development is teal `#3fb8a1` with a hard hat, nightly is violet `#8b5cf6` with a magnifier, and React Nitro is orange `#f08a3c` with headphones. The accessory is dropped below 28 px, so at 32 and 16 px only the colour differs, and the desktop and web icons stay the blue Pastille.

`vp run icons:export` writes, for each channel, the iOS `*-ios-1024.png` (an opaque square) and the Icon Composer project (`assets/{dev,nightly,prod}/app-icon.icon`, and `apps/mobile-nitro/ios/ReactNitro/AppIcon.icon`): a flat colour, a `face.svg` layer and an `accessory.svg` layer. Icon Composer cannot opt out of the system's tinted appearance, so on iOS 26 the icon is still tinted when the user picks that mode. `prod/logo.svg` is not part of the export.

Do not edit the generated PNG or ICO files directly.

## Android launcher artwork

Android masks the central 72dp of a 108dp adaptive canvas, so the Android artwork is rendered by `vp run icons:export:android` instead of reusing the iOS icons: the face and the accessory, sized to stay inside the 66dp circular safe zone, on a transparent layer.

- `apps/mobile/assets/android-icon-foreground-{prod,dev,nightly}.png`: the foreground. The background is the channel colour, set in `apps/mobile/app.config.ts`.
- `apps/mobile-nitro`'s `ic_launcher_foreground.png`: React Nitro's foreground, with its colour in `values/colors.xml`.

There is no themed (monochrome) icon: Android would tint it. `vp run icons:check` also runs this script with `--check`.

## README images

`assets/readme` holds the banner, the buttons and the cards of the README, each in a light and a dark version, except `server.webp`, which is the same in both. They are lossless WebP, drawn at twice the size they are shown at. The pages they are captured from are not in the repository.

`assets/brand/banner.svg` is the hand-written source of an earlier 1200×630 banner, and `assets/brand/mark-128.png` is rendered from `apps/web/src/assets/yunoo-mark.svg`. Nothing in the repository shows them.

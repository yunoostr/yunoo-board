# Brand icons

All application icons are rendered by `scripts/export-brand-icons.ts` from the Pastille drawings in `apps/web/src/assets`: `yunoo-mark.svg` (100×100, used above 32 px) and the pixel-grid drawings `yunoo-mark-small.svg` (32 px grid, used up to 32 px) and `yunoo-mark-16.svg` (16 px grid, used at 16 px). The mark is already a blue rounded square, so nothing is drawn behind it, except iOS, whose icon is an opaque square. The dev, nightly and production paths receive identical files so packaging keeps its existing file names.

Run `vp run icons:export` from the repository root to regenerate the tracked iOS, macOS, Linux, Windows and web assets. The development web exports are also copied to `apps/web/public` for the browser favicon, web app manifest icons, and splash screen. Run `vp run icons:check` to verify that the generated assets and public copies match the SVG without changing files.

The macOS PNG follows the classic safe area: an 824×824 body inset 100 pixels on every side. The other PNGs and the ICO files are the full-bleed rounded Pastille.

The macOS icon has no native shadow: it is the flat 824×824 body only.

The Icon Composer projects (`dev`, `nightly`, `prod` `app-icon.icon`) and `prod/logo.svg` are not used by the export anymore, but the mobile app still reads them (`iosIcon` in `apps/mobile/app.config.ts`, and the Android artwork script). They stay yunoo until a mobile ticket. The mobile `appIcon` does use the generated `*-ios-1024.png` files, so it is already yunoo.

Do not edit the generated PNG or ICO files directly.

## Android launcher artwork

Android masks the central 72dp of a 108dp adaptive canvas, so the Icon Composer exports cannot be
used directly: their rounded-square silhouette gets framed again and the wordmark is cropped. The
Android artwork is instead rendered from the same Icon Composer SVG sources by
`vp run icons:export:android`:

- `apps/mobile/assets/android-icon-foreground.png` and `android-icon-mark.png`: the shared
  transparent wordmark, sized to stay inside the safe zone for both the adaptive foreground and
  Android's monochrome themed icon
- `apps/mobile/assets/android-icon-background-dev.png` and `-nightly.png`: full-bleed variant
  artwork (blueprint grid and annotations; night sky and clouds). Production uses a solid color.

Rerun the export after changing a layer SVG.

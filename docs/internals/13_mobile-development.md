# Mobile development lifecycle

> The mobile apps are not available in Yunoo. This page documents the code inherited from Yunoo.

## Hot reload and native module traps

- **HMR boundary.** The [connection runtime HMR wrapper](../../apps/mobile/src/lib/hot-swappable-atom-runtime.ts)
  swaps the Effect layer through a writable atom rather than resetting the shared atom registry;
  resetting the registry drops listeners on mounted consumers that Metro will not rerender.
- **Registry-scoped supervisors.** Environment supervisor scopes are children of the registry scope
  so interrupted startup or runtime replacement closes late arrivals instead of leaking sockets.
- **Native module `file:` copies.** Modules under `apps/mobile/modules/` are `file:` dependencies
  that pnpm copies into its virtual store. Gradle and CocoaPods compile the worktree directly, but
  Metro bundles the pnpm copy—run `vp i` after editing a local module's TypeScript or changes will
  not appear on device.

## Metro over Tailscale

A dev build on a real phone loads its code from Metro on your Mac. To reach it outside your home
Wi-Fi:

1. Install Tailscale on the Mac and on the phone, and sign both in to the same tailnet.
2. In `apps/mobile`, run `vp run dev:client:tailscale`. It reads the Mac's MagicDNS name from
   `tailscale status --json` and starts Metro on `<mac>.<tailnet>.ts.net`. If Tailscale is not
   connected it exits without starting Metro.
3. The script needs the `tailscale` CLI: `brew install tailscale`, or the CLI bundled with the
   Tailscale app (the script also tries `/Applications/Tailscale.app/Contents/MacOS/Tailscale`).
   Without MagicDNS it falls back to the Mac's Tailscale IP.
4. Open Yunoo Dev on the phone and choose the server Metro announces.

Metro is reachable by every device on the tailnet, so only use it on a tailnet you trust.

## Dev build on a real phone

Yunoo Dev (`dev.yunoo.app.dev`) is a development client built on EAS: it holds the native code, and
loads the JavaScript from Metro on your Mac. Rebuild it only when native code or a native dependency
changes.

Before the first build you need the Expo project and the three variables of
[Expo and Apple accounts](../../apps/mobile/README.md#expo-and-apple-accounts) in the EAS
`development` environment (and in the root `.env.local`), and the iPhone registered with
`eas device:create`.

From `apps/mobile`:

```bash
vp exec eas build --profile development --platform ios
vp exec eas build --profile development --platform android
```

Each build ends with a page on expo.dev whose QR code installs the app: open it with the iPhone's
camera, or the Android phone's browser, which downloads the APK. iOS asks you to turn on Developer
Mode (Settings, Privacy & Security) the first time.

Then run Metro with `vp run dev:client:tailscale` ([Metro over Tailscale](#metro-over-tailscale)),
open Yunoo Dev, choose that server, and pair with the Yunoo server of the Mac by scanning its QR.

Measured on 2026-12-20, from upload to installable build: about 9 minutes for iOS and 35 for
Android, which compiles the native code of every ABI.

### Traps

- **The first iOS build cannot be `--non-interactive`.** EAS creates the ad hoc profiles of the
  three targets (app, `.sharing`, `.widgets`) only in an interactive run. With an App Store Connect
  API key in `EXPO_ASC_API_KEY_PATH`, `EXPO_ASC_KEY_ID`, `EXPO_ASC_ISSUER_ID`, `EXPO_APPLE_TEAM_ID`
  and `EXPO_APPLE_TEAM_TYPE`, that run needs no Apple login: it only asks to reuse the distribution
  certificate and to pick the devices, once per target. Keep the `.p8` key out of the repository
  (never in `apps/mobile` or `.env.local`), for example in a `chmod 700` folder such as
  `~/.config/yunoo-secrets/`, and point `EXPO_ASC_API_KEY_PATH` at it.
- **An API key does not link App Groups.** EAS registers the bundle IDs and turns on the App Groups
  capability, but only an Apple ID session creates `group.dev.yunoo.app.dev` and ticks it on each
  bundle ID. Without it the build fails in Xcode with "Provisioning profile ... doesn't support the
  group.dev.yunoo.app.dev App Group". Fix it once on developer.apple.com (Identifiers, App Groups,
  then Configure on each of the three App IDs), then rebuild with
  `--non-interactive --refresh-ad-hoc-provisioning-profile` and the same API key variables.
- **A new phone needs new profiles.** After `eas device:create`, rebuild with
  `--non-interactive --refresh-ad-hoc-provisioning-profile` and the same API key variables, so the
  profiles include its UDID. eas-cli 28.5 rejects the refresh flag in an interactive run.
- **Android needs nothing on your side.** EAS creates the keystore on the first build, also with
  `--non-interactive`.

## React Compiler

Expo enables the compiler through `experiments.reactCompiler` in `app.config.ts` (not
`babel.config.js`), and release builds ship unmemoized bailouts silently (`panicThreshold: "NONE"`).
[`reactCompilerCoverage.test.ts`](../../apps/mobile/src/reactCompilerCoverage.test.ts) enforces
compilation across source files and fails on new bailouts or stale entries in `KNOWN_BAILOUTS`. When
fixing a listed file, remove its entry and manual `useMemo`/`useCallback`/`memo` in the same change
(see [Web UI](./10_web-ui.md#react-compiler) for common rewrites).

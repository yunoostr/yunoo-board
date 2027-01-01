# Yunoo Mobile

> [!NOTE]
> To install the released app from the App Store or Google Play, see [Mobile app](../../docs/user/install.md#mobile-app). This guide covers building it from source.

## Quickstart

> [!NOTE]
> Uses native modules so using Expo Go is not supported. You need to use the Expo Dev Client.

This app has three variants:

- `development`: Expo dev client, installable side-by-side as `yunoo Dev`
- `preview`: persistent internal preview build, installable side-by-side as `yunoo Preview`
- `production`: store/release build as `yunoo`

Run commands from `apps/mobile`.

Build settings such as `APP_VARIANT` belong in the repository-root `.env` or `.env.local`, not
an `apps/mobile/.env` file.

## Development

For simulator, emulator, or Android phone development, boot or connect a device, then install the
native client that matches this checkout before starting Metro:

```bash
vp run mobile:install ios [simulator-udid]
# Or: vp run mobile:install android [emulator-or-phone-serial]
vp run dev:client
```

The device argument can be omitted when exactly one device is booted or connected. The helper
compares this checkout's Expo fingerprint and the installed binary with its last install record,
and reuses a matching client. Otherwise it installs the build for that fingerprint from
`~/.cache/yunoo/native-clients/artifacts`, and builds it on this machine only when it is missing.
One iOS simulator build serves every iPhone and iPad simulator, and one APK per ABI (x86_64 or
arm64-v8a) serves every emulator and phone of that ABI. Build output goes to the log file it prints
(`YUNOO_NATIVE_CLIENT_VERBOSE=1` streams it instead). Physical iPhones still use `vp run ios:dev`.

`--session <name>` installs into an agent-device session opened elsewhere, such as a device pool
or a cloud simulator, instead of a local device: `vp run mobile:install android --session pool-1
--metro http://<this-machine>:8081`. Android defaults to x86_64. Use `--abi arm64-v8a` for ARM.
The helper resolves the client as for a local install and sends it to the device.
Use `--prepare` to resolve the client before starting a device lease.

For a read-only decision, run `node ../../scripts/mobile-native-client.ts check <ios|android>
[device]`: exit 0 means compatible, 2 means an install is needed, and 1 means an operational error.
An externally installed client is unverified until the helper installs it once.

Start Metro for an already verified dev client:

```bash
vp run dev:client
```

Metro keeps its transform cache between ordinary starts. If the cache itself is causing stale or
invalid output, clear it for one development-client start:

```bash
vp run dev:client:reset
```

Run that reset once after installing or changing the Uniwind dependency patch. Cached transforms
can otherwise reference its previous pnpm package path. Ordinary Metro starts still keep the cache.

Component edits use Fast Refresh. See [mobile development lifecycle](../../docs/internals/13_mobile-development.md)
before changing runtime ownership or refresh behavior.

Build and run the local iOS dev client:

```bash
vp run ios:dev
```

After changing a native dependency patch, rerun CocoaPods before rebuilding an existing iOS
project. pnpm gives each patch hash a new package path; Pods can otherwise keep compiling the
previous directory.

If your Xcode account only has a Personal Team, use a bundle identifier you control and opt into the
reduced-capability local build. Personal Team builds omit the widget and share extensions; builds without this opt-in are
unchanged.

```bash
YUNOO_IOS_PERSONAL_TEAM=1 \
YUNOO_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.yunoo.dev \
vp run ios:dev
```

Build and install a self-contained Release app that does not need Metro:

```bash
vp run ios:release
```

The Personal Team equivalent also needs a unique bundle identifier:

```bash
YUNOO_IOS_PERSONAL_TEAM=1 \
YUNOO_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.yunoo \
vp run ios:release
```

Build and run the local iOS preview app:

```bash
vp run ios:preview
```

Inspect the resolved Expo config for a variant:

```bash
vp run config:dev
vp run config:preview
```

Run static checks for mobile native code:

```bash
node ../../scripts/mobile-native-static-check.ts
```

The native lint task runs SwiftLint for Swift plus ktlint and detekt for Kotlin. Missing native tools are reported as warnings and skipped locally. CI installs the default toolset from `apps/mobile/Brewfile` before running the native checks.

## Expo and Apple accounts

The repository carries no Expo or Apple account identifiers. Set them in the root `.env.local`
for local builds, and as EAS environment variables for cloud builds. Each one that is unset is left out of the Expo config.

| Variable               | Sets                  | Where to find it                            |
| ---------------------- | --------------------- | ------------------------------------------- |
| `YUNOO_EXPO_OWNER`     | `owner`               | Expo account or organization slug           |
| `YUNOO_EAS_PROJECT_ID` | `extra.eas.projectId` | `eas init`, or the project page on expo.dev |
| `YUNOO_APPLE_TEAM_ID`  | `ios.appleTeamId`     | Apple Developer account, Membership details |

```bash
# Root .env.local
YUNOO_EXPO_OWNER=
YUNOO_EAS_PROJECT_ID=
YUNOO_APPLE_TEAM_ID=
```

For EAS, create them in each EAS environment (`development`, `preview`, `production`) with plain text or sensitive visibility: `eas build` reads the config on your machine before it uploads, and secret variables are not readable there.

Without `YUNOO_APPLE_TEAM_ID`, Xcode falls back to your Personal Team, which cannot sign App Groups. The `development`, `preview`, `preview:dev` and `production` profiles (and `testflight`, which extends `production`) set `YUNOO_IOS_SIGNED_BUILD=1` for iOS, so `eas build` stops at once unless `YUNOO_APPLE_TEAM_ID` holds a 10-character Team ID. Simulator builds and `expo config` keep working without any of the three.

EAS provisions the share and widget extensions (`.sharing`, `.widgets`) from the `extra.eas.build.experimental.ios.appExtensions` entries that `expo-sharing` and `expo-widgets` add to the config.

Three more places hold ids that only you can fill in:

- `eas.json`: add `"ascAppId": "<App Store Connect app id>"` under `submit.production.ios`, or let `eas submit` ask for it.
- `apps/mobile-nitro/ios/ReactNitro.xcodeproj`: select your team in Xcode (Signing & Capabilities) for each target; `DEVELOPMENT_TEAM` is empty in the repository.
- `apps/web/src/components/settings/mobileStoreLinks.ts`: add the App Store and Google Play URLs once the app is listed. The Mobile app row in Settings stays hidden until then.

## EAS Builds

A store build asks Expo (`u.expo.dev`) for an over-the-air update at each start and runs it from the next one. Release mobile sends such an update when the native app is unchanged, and a new build otherwise ([rules](../../docs/operations/03_release.md#build-update-or-nothing)). Builds without `YUNOO_MOBILE_RUNTIME_VERSION` and `YUNOO_EAS_PROJECT_ID` take no updates. CI uses the `preview:dev` profile to reuse a compatible native build when possible.

Create a PR preview dev-client build manually:

```bash
vp run eas:ios:preview:dev
```

Create a cloud dev-client build:

```bash
vp run eas:ios:dev
```

Create a persistent preview build:

```bash
vp run eas:ios:preview
```

Android equivalents:

```bash
vp run eas:android:dev
vp run eas:android:preview:dev
vp run eas:android:preview
```

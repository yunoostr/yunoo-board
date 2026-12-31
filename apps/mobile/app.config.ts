import type { ExpoConfig } from "expo/config";

import { BRAND_ASSET_PATHS } from "../../scripts/lib/brand-assets.ts";
import { CHANNEL_ICONS } from "../../scripts/lib/channel-icons.ts";
import { loadRepoEnv } from "../../scripts/lib/public-config.ts";
import themeVariables from "./generated-uniwind-default-theme-variables.json";
import { version } from "./package.json";

type AppVariant = "development" | "preview" | "production";

const repoEnv = loadRepoEnv();
Object.assign(process.env, repoEnv);
// Expo's TypeScript setup otherwise installs `typescript` on every start; we typecheck with tsrs.
process.env.EXPO_NO_TYPESCRIPT_SETUP = "1";

const APP_VARIANT = resolveAppVariant(repoEnv.APP_VARIANT);
const isIosPersonalTeamBuild = repoEnv.YUNOO_IOS_PERSONAL_TEAM === "1";

const expoOwner = repoEnv.YUNOO_EXPO_OWNER?.trim() || undefined;
const easProjectId = repoEnv.YUNOO_EAS_PROJECT_ID?.trim() || undefined;
// EAS exposes a file variable as the path of a temp file; Firebase Cloud Messaging reads it on Android.
const googleServicesFile = repoEnv.GOOGLE_SERVICES_JSON?.trim() || undefined;

if (
  repoEnv.EAS_BUILD_PLATFORM === "android" &&
  repoEnv.EAS_BUILD_PROFILE === "production" &&
  !googleServicesFile
) {
  throw new Error(
    "GOOGLE_SERVICES_JSON must be set as a file variable in the EAS production environment for Android production builds: without it push notifications cannot work. See docs/operations/03_release.md (Android push setup).",
  );
}
const appleTeamId = repoEnv.YUNOO_APPLE_TEAM_ID?.trim().toUpperCase() || undefined;

// Same rule as scripts/build-desktop-artifact.ts.
const APPLE_TEAM_ID_PATTERN = /^[A-Z0-9]{10}$/u;

// eas.json sets YUNOO_IOS_SIGNED_BUILD on device profiles, so the check runs before EAS uploads anything.
if (repoEnv.YUNOO_IOS_SIGNED_BUILD === "1" && !APPLE_TEAM_ID_PATTERN.test(appleTeamId ?? "")) {
  throw new Error(
    `YUNOO_APPLE_TEAM_ID must be an Apple Developer Team ID of 10 characters, uppercase letters and digits only, for signed iOS builds (got ${appleTeamId?.length ?? 0} characters): without it Xcode falls back to a Personal Team, which cannot sign App Groups. Set it in the EAS environment of this profile, or in the root .env.local.`,
  );
}

// A phone only takes updates published for the runtime version its build carries. The release job
// computes it once (scripts/mobile-runtime-version.ts) and gives it to the build and to its updates.
const runtimeVersion = repoEnv.YUNOO_MOBILE_RUNTIME_VERSION?.trim() || undefined;

// eas.json sets YUNOO_MOBILE_STORE_BUILD on the testflight profile, so this runs before EAS builds anything.
if (repoEnv.YUNOO_MOBILE_STORE_BUILD === "1" && !(runtimeVersion && easProjectId)) {
  throw new Error(
    "A store build needs YUNOO_MOBILE_RUNTIME_VERSION and YUNOO_EAS_PROJECT_ID, or no update could ever reach it. Start it with the Release mobile workflow. See docs/operations/03_release.md (Mobile).",
  );
}

const personalTeamBundleIdentifier = repoEnv.YUNOO_IOS_PERSONAL_TEAM_BUNDLE_ID?.trim();
const IOS_BUNDLE_IDENTIFIER_PATTERN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

const fromRepoRoot = (relativePath: string) => `../../${relativePath}`;

if (
  isIosPersonalTeamBuild &&
  (!personalTeamBundleIdentifier ||
    !IOS_BUNDLE_IDENTIFIER_PATTERN.test(personalTeamBundleIdentifier))
) {
  throw new Error(
    "YUNOO_IOS_PERSONAL_TEAM_BUNDLE_ID must be a reverse-DNS identifier such as com.example.yunoo when YUNOO_IOS_PERSONAL_TEAM=1.",
  );
}

const DEVELOPMENT_ASSETS = {
  appIcon: fromRepoRoot(BRAND_ASSET_PATHS.developmentIosIconPng),
  iosIcon: fromRepoRoot(BRAND_ASSET_PATHS.developmentIconComposerProject),
  androidAdaptiveForeground: "./assets/android-icon-foreground-dev.png",
  androidAdaptiveBackgroundColor: CHANNEL_ICONS.development.color,
} as const;

const PREVIEW_ASSETS = {
  appIcon: fromRepoRoot(BRAND_ASSET_PATHS.nightlyIosIconPng),
  iosIcon: fromRepoRoot(BRAND_ASSET_PATHS.nightlyIconComposerProject),
  androidAdaptiveForeground: "./assets/android-icon-foreground-nightly.png",
  androidAdaptiveBackgroundColor: CHANNEL_ICONS.nightly.color,
} as const;

const RELEASE_ASSETS = {
  appIcon: fromRepoRoot(BRAND_ASSET_PATHS.productionIosIconPng),
  iosIcon: fromRepoRoot(BRAND_ASSET_PATHS.productionIconComposerProject),
  androidAdaptiveForeground: "./assets/android-icon-foreground-prod.png",
  androidAdaptiveBackgroundColor: CHANNEL_ICONS.production.color,
} as const;

const VARIANT_CONFIG = {
  development: {
    appName: "Yunoo Dev",
    scheme: "yunoo-dev",
    iosBundleIdentifier: "dev.yunoo.app.dev",
    androidPackage: "dev.yunoo.app.dev",
    assets: DEVELOPMENT_ASSETS,
  },
  preview: {
    appName: "Yunoo Preview",
    scheme: "yunoo-preview",
    iosBundleIdentifier: "dev.yunoo.app.preview",
    androidPackage: "dev.yunoo.app.preview",
    assets: PREVIEW_ASSETS,
  },
  production: {
    appName: "Yunoo",
    scheme: "yunoo",
    iosBundleIdentifier: "dev.yunoo.app",
    androidPackage: "dev.yunoo.app",
    assets: RELEASE_ASSETS,
  },
} as const;

function resolveAppVariant(value: string | undefined): AppVariant {
  switch (value) {
    case "development":
    case "preview":
    case "production":
      return value;
    case undefined:
      return "production";
    default:
      throw new Error("APP_VARIANT must be development, preview, or production.");
  }
}

const variant = VARIANT_CONFIG[APP_VARIANT];
const iosBundleIdentifier = isIosPersonalTeamBuild
  ? personalTeamBundleIdentifier!
  : variant.iosBundleIdentifier;

const dmSansFonts = {
  regular: "@expo-google-fonts/dm-sans/400Regular/DMSans_400Regular.ttf",
  medium: "@expo-google-fonts/dm-sans/500Medium/DMSans_500Medium.ttf",
  bold: "@expo-google-fonts/dm-sans/700Bold/DMSans_700Bold.ttf",
} as const;

const mesloFonts = {
  regular: "./assets/fonts/MesloLGS-NF-Regular.ttf",
  bold: "./assets/fonts/MesloLGS-NF-Bold.ttf",
} as const;

const widgetsPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-widgets",
  {
    bundleIdentifier: `${iosBundleIdentifier}.widgets`,
    groupIdentifier: `group.${iosBundleIdentifier}`,
    // Frequent updates need the iOS entitlement to avoid early throttling.
    frequentUpdates: true,
    enableAndroid: true,
    widgets: [
      {
        name: "SubscriptionUsage",
        displayName: "Subscription usage",
        description: "Subscription quotas from your connected Yunoo environments.",
        ios: {
          configuration: {
            title: "Subscription usage",
            description:
              "Both shows Session and Weekly when available. The Lock Screen shows the tightest selected limit.",
            parameters: {
              codexPeriod: {
                title: "Codex limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
              claudePeriod: {
                title: "Claude limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
            },
          },
          supportedFamilies: [
            "systemSmall",
            "systemMedium",
            "systemLarge",
            "systemExtraLarge",
            "accessoryRectangular",
          ],
        },
        android: {
          minWidth: 250,
          minHeight: 180,
          minResizeWidth: 180,
          minResizeHeight: 130,
          targetCellWidth: 4,
          targetCellHeight: 3,
          resizeMode: "both",
          // The embedded layout renders before first launch; publishing replaces it with stored props.
          initialLayout: "./src/widgets/SubscriptionUsage.android.tsx",
        },
      },
    ],
  },
];

const sharingPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-sharing",
  {
    ios: {
      // Personal Teams cannot sign App Groups or extension targets; keep local builds usable.
      enabled: !isIosPersonalTeamBuild,
      extensionBundleIdentifier: `${iosBundleIdentifier}.sharing`,
      appGroupId: `group.${iosBundleIdentifier}`,
      activationRule: {
        supportsText: true,
        supportsWebUrlWithMaxCount: 1,
        supportsImageWithMaxCount: 8,
        supportsMovieWithMaxCount: 8,
        supportsFileWithMaxCount: 8,
      },
    },
    android: {
      enabled: true,
      singleShareMimeTypes: ["*/*"],
      multipleShareMimeTypes: ["*/*"],
    },
  },
];

// Match iOS PostScript names on Android so RN and the native composer share fonts before runtime loading.

const config: ExpoConfig = {
  name: variant.appName,
  slug: "yunoo",
  platforms: ["ios", "android"],
  scheme: variant.scheme,
  // Release jobs write it into package.json through scripts/update-release-package-versions.ts.
  version,
  ...(runtimeVersion ? { runtimeVersion } : {}),
  updates:
    runtimeVersion && easProjectId
      ? {
          url: `https://u.expo.dev/${easProjectId}`,
          // The app opens with what it has; an update downloads behind it and runs from the next launch.
          checkAutomatically: "ON_LOAD",
          fallbackToCacheTimeout: 0,
        }
      : { enabled: false },
  orientation: "portrait",
  icon: variant.assets.appIcon,
  userInterfaceStyle: "automatic",
  ios: {
    icon: variant.assets.iosIcon,
    supportsTablet: true,
    requireFullScreen: process.env.YUNOO_SHOWCASE_CAPTURE_BUILD === "1",
    bundleIdentifier: iosBundleIdentifier,
    // Set YUNOO_APPLE_TEAM_ID for release builds: without it Xcode falls back to a Personal Team, which cannot sign App Groups.
    ...(appleTeamId ? { appleTeamId } : {}),
    entitlements: {
      "keychain-access-groups": [`$(AppIdentifierPrefix)${variant.iosBundleIdentifier}`],
    },
    infoPlist: {
      UISupportedInterfaceOrientations: [
        "UIInterfaceOrientationPortrait",
        "UIInterfaceOrientationLandscapeLeft",
        "UIInterfaceOrientationLandscapeRight",
      ],
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: true,
      },
      NSLocalNetworkUsageDescription:
        "Allow Yunoo to connect to Yunoo servers on your local network or tailnet.",
      // Built with the iOS 27 SDK, only view controllers can hide or style the status bar.
      UIViewControllerBasedStatusBarAppearance: true,
      NSPhotoLibraryAddUsageDescription:
        "Allow Yunoo to save images and videos to your photo library.",
      // System picture in picture needs background audio to start and survive outside the app.
      UIBackgroundModes: ["audio"],
      ITSAppUsesNonExemptEncryption: false,
      // Capture builds disable multitasking because iPadOS otherwise ignores orientation requests.
      ...(process.env.YUNOO_SHOWCASE_CAPTURE_BUILD === "1"
        ? {
            "UISupportedInterfaceOrientations~ipad": [
              "UIInterfaceOrientationPortrait",
              "UIInterfaceOrientationPortraitUpsideDown",
              "UIInterfaceOrientationLandscapeLeft",
              "UIInterfaceOrientationLandscapeRight",
            ],
          }
        : {}),
    },
  },
  android: {
    icon: variant.assets.appIcon,
    package: variant.androidPackage,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    adaptiveIcon: {
      backgroundColor: variant.assets.androidAdaptiveBackgroundColor,
      foregroundImage: variant.assets.androidAdaptiveForeground,
    },
    // JS back dispatch needs RN's Android 16 shim and withAndroidPredictiveBackCompat on Android 13-15.
    predictiveBackGestureEnabled: true,
    // expo-sensors declares this for its pedometer, which the app does not use.
    blockedPermissions: ["android.permission.ACTIVITY_RECOGNITION"],
  },
  web: {
    favicon: variant.assets.appIcon,
  },
  plugins: [
    "expo-asset",
    [
      "expo-font",
      {
        ios: {
          fonts: [
            dmSansFonts.regular,
            dmSansFonts.medium,
            dmSansFonts.bold,
            mesloFonts.regular,
            mesloFonts.bold,
          ],
        },
        android: {
          fonts: [
            {
              fontFamily: "DMSans-Regular",
              fontDefinitions: [{ path: dmSansFonts.regular, weight: 400 }],
            },
            {
              fontFamily: "DMSans-Medium",
              fontDefinitions: [{ path: dmSansFonts.medium, weight: 500 }],
            },
            {
              fontFamily: "DMSans-Bold",
              // Android picks fallback glyphs (such as Vietnamese) at the requested weight, so bold text
              // asks for 700; the 400 entry lets a relative bold step (Typeface.BOLD) land on 700 too.
              fontDefinitions: [
                { path: dmSansFonts.bold, weight: 400 },
                { path: dmSansFonts.bold, weight: 700 },
              ],
            },
            {
              // One family for both weights, as on iOS, so fontWeight picks the bold file.
              fontFamily: "MesloLGS-NF-Regular",
              fontDefinitions: [
                { path: mesloFonts.regular, weight: 400 },
                { path: mesloFonts.bold, weight: 700 },
              ],
            },
          ],
        },
      },
    ],
    "expo-secure-store",
    "expo-sqlite",
    [
      "expo-notifications",
      {
        icon: "./assets/notification-icon.png",
        color: variant.assets.androidAdaptiveBackgroundColor,
        defaultChannel: "decisions",
        // Development builds sign with the sandbox APNs environment, every other one with production.
        mode: APP_VARIANT === "development" ? "development" : "production",
        // A Personal Team cannot sign the push capability.
        enableRemoteNotifications: !isIosPersonalTeamBuild,
      },
    ],
    ...(isIosPersonalTeamBuild
      ? [sharingPlugin]
      : ["./plugins/withShareExtensionDisplayName.cjs", sharingPlugin]),
    "expo-web-browser",
    [
      "expo-quick-actions",
      {
        androidIcons: {
          shortcut_icon: {
            foregroundImage: variant.assets.androidAdaptiveForeground,
            backgroundColor: variant.assets.androidAdaptiveBackgroundColor,
          },
        },
      },
    ],
    [
      "expo-audio",
      {
        microphonePermission: "Allow Yunoo to use your microphone for voice input.",
        recordAudioAndroid: true,
        enableBackgroundPlayback: true,
        enableBackgroundRecording: false,
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission:
          "Allow Yunoo to use your camera to scan pairing QR codes and take photos to attach.",
        microphonePermission: false,
        barcodeScannerEnabled: true,
        recordAudioAndroid: false,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: false,
        // `false` makes this plugin add RECORD_AUDIO to blockedPermissions, breaking Android dictation.
        microphonePermission: "Allow Yunoo to use your microphone for voice input.",
      },
    ],
    "./plugins/withIosSplashBackground.cjs",
    [
      "expo-splash-screen",
      {
        // The background of the app's first page, so the launch shows no flash.
        backgroundColor: themeVariables.light["--color-nd-canvas"],
        dark: {
          backgroundColor: themeVariables.dark["--color-nd-canvas"],
        },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          minSdkVersion: 24,
          // SDK 58 lacks Kotlin 2.3's runtime-inert annotation. R8 needs explicit InputMerger constructors for widgets.
          extraProguardRules: [
            "-dontwarn kotlin.MustUseReturnValues",
            "-keep class * extends androidx.work.InputMerger { <init>(); }",
          ].join("\n"),
        },
        ios: {
          deploymentTarget: "18.0",
        },
      },
    ],
    "./plugins/withIosCocoaPodsUuidCache.cjs",
    // Compile out the unused pedometer to avoid an iOS motion purpose string.
    ["expo-sensors", { motionPermission: false }],
    // Mods run in reverse order; expo-widgets must create and wipe the target before assets are added.
    ...(!isIosPersonalTeamBuild ? ["./plugins/withWidgetLogoAsset.cjs", widgetsPlugin] : []),
    "./plugins/withAndroidNetworkSecurityConfig.cjs",
    "./plugins/withAndroidGradleHeap.cjs",
    "./plugins/withAndroidInputBackground.cjs",
    "./plugins/withAndroidModernPopupMenu.cjs",
    "./plugins/withAndroidModernAlertDialog.cjs",
    "./plugins/withAndroidPredictiveBackCompat.cjs",
    // MainActivity mods run in reverse order; extend the tablet-orientation override.
    "./plugins/withAndroidWindowDisplayMetrics.cjs",
    "./plugins/withAndroidTabletOrientation.cjs",
    "./plugins/withAndroidFreshLaunchIntent.cjs",
    ...(isIosPersonalTeamBuild ? ["./plugins/withoutIosPersonalTeamCapabilities.cjs"] : []),
  ],
  extra: {
    appVariant: APP_VARIANT,
    iosPersonalTeamBuild: isIosPersonalTeamBuild,
    eas: easProjectId ? { projectId: easProjectId } : {},
  },
  ...(expoOwner ? { owner: expoOwner } : {}),
  experiments: {
    // Metro only runs babel-plugin-react-compiler when this is set; see src/reactCompilerCoverage.test.ts.
    reactCompiler: true,
  },
};

export default config;

// @effect-diagnostics nodeBuiltinImport:off - reads release-mobile.yml from disk.
import * as NodeFS from "node:fs";

import { getConfig } from "expo/config";
import { afterEach, expect, it, vi } from "vite-plus/test";

import easJson from "./eas.json";
import withIosSplashBackground from "./plugins/withIosSplashBackground.cjs";
import { DEFAULT_MOBILE_THEME_ID, getMobileThemeVariables } from "./src/lib/mobileTheme";
import { getNewDesignColors } from "./src/new-design/colors";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () =>
    Object.fromEntries(
      [
        "APP_VARIANT",
        "YUNOO_EXPO_OWNER",
        "YUNOO_EAS_PROJECT_ID",
        "YUNOO_APPLE_TEAM_ID",
        "YUNOO_IOS_SIGNED_BUILD",
        "YUNOO_IOS_PERSONAL_TEAM",
        "YUNOO_IOS_PERSONAL_TEAM_BUNDLE_ID",
        "YUNOO_MOBILE_RUNTIME_VERSION",
        "YUNOO_MOBILE_STORE_BUILD",
        "GOOGLE_SERVICES_JSON",
        "EAS_BUILD_PLATFORM",
        "EAS_BUILD_PROFILE",
      ].flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])),
    ),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "dev.yunoo.app"],
  ["production", "dev.yunoo.app"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
});

it("leaves the Expo and Apple account ids out until they are set", async () => {
  const config = await loadConfig(undefined);
  expect(config.owner).toBeUndefined();
  expect(config.ios?.appleTeamId).toBeUndefined();
  expect(config.extra?.eas).not.toHaveProperty("projectId");
});

it("takes the Expo and Apple account ids from the environment", async () => {
  vi.stubEnv("YUNOO_EXPO_OWNER", "acme");
  vi.stubEnv("YUNOO_EAS_PROJECT_ID", "11111111-1111-4111-8111-111111111111");
  vi.stubEnv("YUNOO_APPLE_TEAM_ID", "ABCDE12345");
  const config = await loadConfig(undefined);
  expect(config.owner).toBe("acme");
  expect(config.ios?.appleTeamId).toBe("ABCDE12345");
  expect(config.extra?.eas.projectId).toBe("11111111-1111-4111-8111-111111111111");
});

it.each(["development", "preview", "production"])(
  "stops a signed iOS build of APP_VARIANT=%j without an Apple Team ID",
  async (variant) => {
    vi.stubEnv("YUNOO_IOS_SIGNED_BUILD", "1");
    await expect(loadConfig(variant)).rejects.toThrow("YUNOO_APPLE_TEAM_ID must be");
  },
);

it.each(["ABCDE1234", "ABCDE123456", "ABCDE-1234"])(
  "stops a signed iOS build with the malformed Apple Team ID %j",
  async (teamId) => {
    vi.stubEnv("YUNOO_IOS_SIGNED_BUILD", "1");
    vi.stubEnv("YUNOO_APPLE_TEAM_ID", teamId);
    await expect(loadConfig("development")).rejects.toThrow(`got ${teamId.length} characters`);
  },
);

it("builds a signed iOS config once the Apple Team ID is set", async () => {
  vi.stubEnv("YUNOO_IOS_SIGNED_BUILD", "1");
  vi.stubEnv("YUNOO_APPLE_TEAM_ID", " abcde12345 ");
  const config = await loadConfig("development");
  expect(config.ios?.appleTeamId).toBe("ABCDE12345");
});

it("keeps simulator builds working without an Apple Team ID", async () => {
  vi.stubEnv("YUNOO_IOS_SIGNED_BUILD", "0");
  const config = await loadConfig("development");
  expect(config.ios?.appleTeamId).toBeUndefined();
});

it("flags every device iOS profile in eas.json as a signed build", () => {
  expect(easJson.build).toMatchObject({
    development: { ios: { env: { YUNOO_IOS_SIGNED_BUILD: "1" } } },
    "development-simulator": { ios: { simulator: true, env: { YUNOO_IOS_SIGNED_BUILD: "0" } } },
    preview: { ios: { env: { YUNOO_IOS_SIGNED_BUILD: "1" } } },
    "preview:dev": { ios: { env: { YUNOO_IOS_SIGNED_BUILD: "1" } } },
    production: { ios: { env: { YUNOO_IOS_SIGNED_BUILD: "1" } } },
    testflight: { extends: "production" },
  });
});

it("builds the production app for the stores under the testflight profile", async () => {
  const { testflight } = easJson.build;
  expect(testflight).toMatchObject({ distribution: "store", environment: "production" });
  const config = await loadConfig(testflight.env.APP_VARIANT);
  expect(testflight.channel).toBe("production");
  expect(config.name).toBe("Yunoo");
  expect(config.ios?.bundleIdentifier).toBe("dev.yunoo.app");
  expect(config.android?.package).toBe("dev.yunoo.app");
});

// eas build loads the config on the release runner before it fetches the EAS variables, with
// only the "Build on EAS" step's env and the testflight profile's: a signed iOS build needs both.
it("loads the testflight iOS config with what the release runner gives eas build", async () => {
  const workflow = NodeFS.readFileSync(
    new URL("../../.github/workflows/release-mobile.yml", import.meta.url),
    "utf8",
  );
  const step = workflow.slice(workflow.indexOf("      - name: Build on EAS"));
  const stepEnv = step.slice(0, step.indexOf("        run: |")).matchAll(/^ {10}([A-Z_]+): /gmu);
  const values: Record<string, string> = { YUNOO_APPLE_TEAM_ID: "ABCDE12345" };
  for (const [, name = ""] of stepEnv) vi.stubEnv(name, values[name] ?? "set");
  const { production, testflight } = easJson.build;
  const profileEnv = { ...production.env, ...production.ios.env, ...testflight.env };
  for (const [name, value] of Object.entries(profileEnv)) vi.stubEnv(name, value);
  // "Align package versions to release version" adds it to the profile.
  vi.stubEnv("YUNOO_MOBILE_RUNTIME_VERSION", "native-1");
  const config = await loadConfig(testflight.env.APP_VARIANT);
  expect(config.ios?.appleTeamId).toBe("ABCDE12345");
  expect(config.runtimeVersion).toBe("native-1");
});

it("opens at once and takes updates for its runtime version only", async () => {
  vi.stubEnv("YUNOO_EAS_PROJECT_ID", "11111111-1111-4111-8111-111111111111");
  vi.stubEnv("YUNOO_MOBILE_RUNTIME_VERSION", "native-1");
  expect(await loadConfig("production")).toMatchObject({
    runtimeVersion: "native-1",
    updates: {
      url: "https://u.expo.dev/11111111-1111-4111-8111-111111111111",
      checkAutomatically: "ON_LOAD",
      fallbackToCacheTimeout: 0,
    },
  });
});

it("takes no updates in a development, preview or hand-made build", async () => {
  vi.stubEnv("YUNOO_EAS_PROJECT_ID", "11111111-1111-4111-8111-111111111111");
  const config = await loadConfig("development");
  expect(config.updates).toEqual({ enabled: false });
  expect(config).not.toHaveProperty("runtimeVersion");
});

it("stops a store build that no update could reach", async () => {
  vi.stubEnv("YUNOO_MOBILE_STORE_BUILD", "1");
  vi.stubEnv("YUNOO_EAS_PROJECT_ID", "11111111-1111-4111-8111-111111111111");
  await expect(loadConfig("production")).rejects.toThrow("YUNOO_MOBILE_RUNTIME_VERSION");
  vi.stubEnv("YUNOO_MOBILE_RUNTIME_VERSION", "native-1");
  await expect(loadConfig("production")).resolves.toBeDefined();
});

it("keeps store account ids and keys out of the submit profiles", () => {
  expect(easJson.submit.testflight).toEqual({
    android: { track: "internal", serviceAccountKeyPath: "$GOOGLE_SERVICE_ACCOUNT_KEY" },
  });
  expect(JSON.stringify(easJson.submit)).not.toMatch(/ascAppId|appleTeamId|ascApiKey/u);
});

it("declares the share and widget extensions to EAS once plugins have run", () => {
  vi.stubEnv("APP_VARIANT", "development");
  // getConfig reads the real root .env.local; a personal-team build there would drop the share extension.
  vi.stubEnv("YUNOO_IOS_PERSONAL_TEAM", "");
  const { exp } = getConfig(import.meta.dirname, { skipSDKVersionRequirement: true });
  const appGroup = { "com.apple.security.application-groups": ["group.dev.yunoo.app.dev"] };
  expect(exp.extra?.eas.build.experimental.ios.appExtensions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        bundleIdentifier: "dev.yunoo.app.dev.sharing",
        entitlements: appGroup,
      }),
      expect.objectContaining({
        bundleIdentifier: "dev.yunoo.app.dev.widgets",
        entitlements: appGroup,
      }),
    ]),
  );
});

it("leaves googleServicesFile out without GOOGLE_SERVICES_JSON", async () => {
  const config = await loadConfig(undefined);
  expect(config.android).not.toHaveProperty("googleServicesFile");
});

it("passes the GOOGLE_SERVICES_JSON file path to the Android config", async () => {
  vi.stubEnv("GOOGLE_SERVICES_JSON", "/tmp/eas/google-services.json");
  const config = await loadConfig(undefined);
  expect(config.android?.googleServicesFile).toBe("/tmp/eas/google-services.json");
});

it("stops an Android production EAS build without GOOGLE_SERVICES_JSON", async () => {
  vi.stubEnv("EAS_BUILD_PLATFORM", "android");
  vi.stubEnv("EAS_BUILD_PROFILE", "production");
  await expect(loadConfig(undefined)).rejects.toThrow("GOOGLE_SERVICES_JSON");
  vi.stubEnv("GOOGLE_SERVICES_JSON", "/tmp/eas/google-services.json");
  await expect(loadConfig(undefined)).resolves.toBeDefined();
});

it.each([
  ["android", "preview"],
  ["ios", "production"],
])("lets a %s %s EAS build go without GOOGLE_SERVICES_JSON", async (platform, profile) => {
  vi.stubEnv("EAS_BUILD_PLATFORM", platform);
  vi.stubEnv("EAS_BUILD_PROFILE", profile);
  await expect(loadConfig(undefined)).resolves.toBeDefined();
});

function notificationsPlugin(config: Awaited<ReturnType<typeof loadConfig>>) {
  return config.plugins?.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-notifications",
  );
}

it.each([
  ["development", "development"],
  ["preview", "production"],
  [undefined, "production"],
])("signs push for the %s app with the %s APNs environment", async (variant, mode) => {
  const config = await loadConfig(variant);
  expect(notificationsPlugin(config)).toEqual([
    "expo-notifications",
    expect.objectContaining({
      defaultChannel: "decisions",
      mode,
      enableRemoteNotifications: true,
    }),
  ]);
});

it("leaves the push capability out of a Personal Team build", async () => {
  vi.stubEnv("YUNOO_IOS_PERSONAL_TEAM", "1");
  vi.stubEnv("YUNOO_IOS_PERSONAL_TEAM_BUNDLE_ID", "com.example.yunoo");
  const config = await loadConfig("development");
  expect(notificationsPlugin(config)).toEqual([
    "expo-notifications",
    expect.objectContaining({ enableRemoteNotifications: false }),
  ]);
});

it("paints the splash screen in the color of the app's pages", () => {
  const canvas = (appearance: "light" | "dark") =>
    getNewDesignColors(
      DEFAULT_MOBILE_THEME_ID,
      appearance,
      getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, appearance),
    )["--color-nd-canvas"];
  vi.stubEnv("APP_VARIANT", "development");
  const { exp } = getConfig(import.meta.dirname, { skipSDKVersionRequirement: true });
  const splash = exp.plugins?.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen",
  );
  expect(splash).toEqual([
    "expo-splash-screen",
    {
      backgroundColor: canvas("light"),
      dark: { backgroundColor: canvas("dark") },
    },
  ]);
});

it("points the iOS launch storyboard at the splash color set", async () => {
  vi.stubEnv("APP_VARIANT", "development");
  const { exp } = getConfig(import.meta.dirname, { skipSDKVersionRequirement: true });
  const names = exp.plugins?.map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin)) ?? [];
  const position = names.indexOf("./plugins/withIosSplashBackground.cjs");
  // Mods run in reverse order: listed after expo-splash-screen, it would be left out of the file.
  expect(position).toBeGreaterThanOrEqual(0);
  expect(position).toBeLessThan(names.indexOf("expo-splash-screen"));

  const view = { color: [{ $: { key: "backgroundColor", systemColor: "systemBackgroundColor" } }] };
  const resources = [{}];
  const config = withIosSplashBackground({ name: "yunoo", slug: "yunoo" });
  await config.mods.ios.splashScreenStoryboard({
    ...config,
    modRequest: { nextMod: (next: object) => next },
    modResults: {
      document: {
        scenes: [{ scene: [{ objects: [{ viewController: [{ view: [view] }] }] }] }],
        resources,
      },
    },
  });
  expect(view.color).toEqual([{ $: { key: "backgroundColor", name: "SplashScreenBackground" } }]);
  expect(resources).toMatchObject([{ namedColor: [{ $: { name: "SplashScreenBackground" } }] }]);
});

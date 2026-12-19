import { afterEach, expect, it, vi } from "vite-plus/test";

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

it.each(["development", "preview"])(
  "stops a signed iOS build of APP_VARIANT=%j without an Apple Team ID",
  async (variant) => {
    vi.stubEnv("YUNOO_IOS_SIGNED_BUILD", "1");
    await expect(loadConfig(variant)).rejects.toThrow("YUNOO_APPLE_TEAM_ID is required");
  },
);

it("builds a signed iOS config once the Apple Team ID is set", async () => {
  vi.stubEnv("YUNOO_IOS_SIGNED_BUILD", "1");
  vi.stubEnv("YUNOO_APPLE_TEAM_ID", "ABCDE12345");
  const config = await loadConfig("development");
  expect(config.ios?.appleTeamId).toBe("ABCDE12345");
});

it("keeps simulator builds working without an Apple Team ID", async () => {
  vi.stubEnv("YUNOO_IOS_SIGNED_BUILD", "0");
  const config = await loadConfig("development");
  expect(config.ios?.appleTeamId).toBeUndefined();
});

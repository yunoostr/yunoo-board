import { describe, expect, it } from "vite-plus/test";

import { appEnvironment } from "./desktop-launch.ts";

describe("appEnvironment", () => {
  it("drops signing and CI credentials and keeps the rest", () => {
    expect(
      appEnvironment({
        CSC_LINK: "/tmp/cert.p12",
        CSC_KEY_PASSWORD: "secret",
        APPLE_API_KEY: "key",
        YUNOO_APPLE_TEAM_ID: "TEAM",
        YUNOO_MACOS_PROVISIONING_PROFILE: "/tmp/profile",
        AZURE_CLIENT_SECRET: "secret",
        ACTIONS_RUNTIME_TOKEN: "token",
        GITHUB_TOKEN: "token",
        GH_TOKEN: "token",
        PATH: "/usr/bin",
        GITHUB_ACTIONS: "true",
        YUNOO_HOME: "/tmp/home",
        YUNOO_DESKTOP_SIGNED: "true",
      }),
    ).toEqual({
      PATH: "/usr/bin",
      GITHUB_ACTIONS: "true",
      YUNOO_HOME: "/tmp/home",
      YUNOO_DESKTOP_SIGNED: "true",
    });
  });
});

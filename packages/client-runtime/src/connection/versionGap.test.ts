import { describe, expect, it } from "vite-plus/test";

import { resolveConnectionVersionGap, resolveVersionGap, versionGapText } from "./versionGap.ts";

describe("resolveVersionGap", () => {
  it("names the server as behind when it is older than the app", () => {
    const gap = resolveVersionGap("0.3.0", "0.3.1");
    expect(gap).toEqual({ side: "server", serverVersion: "0.3.0", appVersion: "0.3.1" });
    expect(gap && versionGapText(gap)).toBe("Server on yunoo 0.3.0, this app is 0.3.1.");
  });

  it("names the app as behind when the server is newer", () => {
    expect(resolveVersionGap("0.3.2", "0.3.1")?.side).toBe("app");
  });

  it("shows nothing for identical versions or build metadata only", () => {
    expect(resolveVersionGap("0.3.1", "0.3.1")).toBeNull();
    expect(resolveVersionGap("0.3.1+abc", "0.3.1+def")).toBeNull();
  });

  it("shows a prerelease suffix difference", () => {
    expect(resolveVersionGap("0.3.1-rc.1", "0.3.1")?.side).toBe("server");
    expect(resolveVersionGap("0.3.1", "0.3.1-rc.1")?.side).toBe("app");
    expect(resolveVersionGap("0.3.1-rc.2", "0.3.1-rc.1")?.side).toBe("app");
  });

  it("shows nothing when a version is missing or unparseable", () => {
    expect(resolveVersionGap(undefined, "0.3.1")).toBeNull();
    expect(resolveVersionGap("0.3.0", null)).toBeNull();
    expect(resolveVersionGap("dev", "0.3.1")).toBeNull();
  });
});

describe("resolveConnectionVersionGap", () => {
  it("ignores the 0.0.0 dev marker", () => {
    expect(
      resolveConnectionVersionGap({
        serverVersion: "0.3.0",
        appVersion: "0.0.0",
        serverUpdateRequired: false,
      }),
    ).toBeNull();
  });

  it("blames the server when the connection is blocked for a server update", () => {
    const input = { appVersion: "0.3.1", serverUpdateRequired: true };
    expect(resolveConnectionVersionGap({ ...input, serverVersion: "0.3.2" })?.side).toBe("server");
    expect(resolveConnectionVersionGap({ ...input, serverVersion: "0.3.0" })?.side).toBe("server");
    expect(
      resolveConnectionVersionGap({ ...input, serverVersion: "0.3.2", serverUpdateRequired: false })
        ?.side,
    ).toBe("app");
  });
});

import { describe, expect, it } from "vite-plus/test";

import { parseTailscaleHost } from "./dev-client-tailscale.mts";

describe("parseTailscaleHost", () => {
  it("drops the trailing dot of the MagicDNS name", () => {
    const json = JSON.stringify({ Self: { DNSName: "mac.tail1234.ts.net." } });
    expect(parseTailscaleHost(json)).toBe("mac.tail1234.ts.net");
  });

  it("returns null when Self is missing", () => {
    expect(parseTailscaleHost(JSON.stringify({ BackendState: "Stopped" }))).toBeNull();
  });

  it("returns null on non-JSON output", () => {
    expect(parseTailscaleHost("")).toBeNull();
  });
});

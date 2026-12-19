import { describe, expect, it } from "vite-plus/test";

import { parseTailscaleHost } from "./dev-client-tailscale.mts";

describe("parseTailscaleHost", () => {
  it("drops the trailing dot of the MagicDNS name", () => {
    const json = JSON.stringify({
      BackendState: "Running",
      Self: { DNSName: "mac.tail1234.ts.net." },
    });
    expect(parseTailscaleHost(json)).toBe("mac.tail1234.ts.net");
  });

  it("returns null when Self is missing", () => {
    expect(parseTailscaleHost(JSON.stringify({ BackendState: "Stopped" }))).toBeNull();
  });

  it("returns null on non-JSON output", () => {
    expect(parseTailscaleHost("")).toBeNull();
  });

  it("returns null when stopped even with a DNSName", () => {
    const json = JSON.stringify({
      BackendState: "Stopped",
      Self: { DNSName: "mac.tail1234.ts.net." },
    });
    expect(parseTailscaleHost(json)).toBeNull();
  });

  it("returns null when Self is offline", () => {
    const json = JSON.stringify({
      BackendState: "Running",
      Self: { DNSName: "mac.tail1234.ts.net.", Online: false },
    });
    expect(parseTailscaleHost(json)).toBeNull();
  });

  it("falls back to the first Tailscale IP without MagicDNS", () => {
    const json = JSON.stringify({
      BackendState: "Running",
      Self: { DNSName: "", TailscaleIPs: ["100.64.0.1", "fd7a::1"] },
    });
    expect(parseTailscaleHost(json)).toBe("100.64.0.1");
  });
});

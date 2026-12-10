import { LEGACY_SESSION_COOKIE_NAME } from "@yunoo/shared/legacyBrand";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveAuthClientMetadata,
  resolveLegacySessionCookieNames,
  resolveSessionCookieName,
} from "./utils.ts";

describe("deriveAuthClientMetadata", () => {
  it("records the forwarded client address of a request proxied by Tailscale Serve", () => {
    const metadata = deriveAuthClientMetadata({
      request: {
        headers: {
          "x-forwarded-for": "100.64.0.2",
          "x-forwarded-host": "host-a.tailnet-name.ts.net",
          "x-forwarded-proto": "https",
        },
        source: { remoteAddress: "127.0.0.1" },
      } as never,
    });

    expect(metadata.ipAddress).toBe("100.64.0.2");

    const direct = deriveAuthClientMetadata({
      request: {
        headers: { "x-forwarded-for": "100.64.0.2" },
        source: { remoteAddress: "192.168.1.20" },
      } as never,
    });
    expect(direct.ipAddress).toBe("192.168.1.20");
  });
});

describe("session cookie isolation", () => {
  it("isolates loopback web servers by port and server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "127.0.0.1",
      instanceKey: "/tmp/yunoo-agent-one",
      environmentId: "environment-one",
      development: true,
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "127.0.0.1",
      instanceKey: "/tmp/yunoo-agent-two",
      environmentId: "environment-two",
      development: true,
    });

    expect(first).toMatch(/^yunoo_session_5775_[a-f0-9]{12}$/);
    expect(second).toMatch(/^yunoo_session_5775_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });

  // regression: #8085 isolate remote web session cookies
  it("isolates remote web servers by server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 3773,
      host: "192.168.1.50",
      instanceKey: "/srv/yunoo-one",
      environmentId: "environment-one",
      development: false,
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "192.168.1.50",
      instanceKey: "/srv/yunoo-two",
      environmentId: "environment-two",
      development: false,
    });

    expect(first).toMatch(/^yunoo_session_[a-f0-9]{12}$/);
    expect(second).toMatch(/^yunoo_session_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });

  it("still reads each cookie form under its name from before the rename", () => {
    const server = {
      port: 3773,
      instanceKey: "/srv/yunoo",
      environmentId: "environment-one",
      development: false,
    };
    const renamed = (input: Parameters<typeof resolveSessionCookieName>[0]) =>
      resolveSessionCookieName(input).replace(/^yunoo_session/, LEGACY_SESSION_COOKIE_NAME);

    const desktop = { ...server, mode: "desktop" as const, host: "127.0.0.1" };
    expect(resolveLegacySessionCookieNames(desktop)).toEqual([
      `${LEGACY_SESSION_COOKIE_NAME}_3773`,
    ]);

    const loopback = { ...server, mode: "web" as const, host: "127.0.0.1" };
    expect(resolveLegacySessionCookieNames(loopback)).toEqual([renamed(loopback)]);
    expect(renamed(loopback)).toMatch(
      new RegExp(`^${LEGACY_SESSION_COOKIE_NAME}_3773_[a-f0-9]{12}$`),
    );

    const lan = { ...server, mode: "web" as const, host: "192.168.1.50" };
    expect(resolveLegacySessionCookieNames(lan)).toEqual([
      renamed(lan),
      LEGACY_SESSION_COOKIE_NAME,
    ]);
    expect(renamed(lan)).toMatch(new RegExp(`^${LEGACY_SESSION_COOKIE_NAME}_[a-f0-9]{12}$`));
  });
});

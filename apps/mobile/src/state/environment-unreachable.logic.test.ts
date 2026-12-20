import { describe, expect, it } from "vite-plus/test";

import { environmentDisconnected, RECONNECT_GRACE_MS } from "./environment-unreachable.logic";

const dropped = { connected: false, since: 1_000 } as const;

describe("environmentDisconnected", () => {
  it("waits out the silent reconnection before calling a machine disconnected", () => {
    expect(
      environmentDisconnected("reconnecting", dropped, 1_000 + RECONNECT_GRACE_MS - 1, 0),
    ).toBe(false);
    expect(environmentDisconnected("reconnecting", dropped, 1_000 + RECONNECT_GRACE_MS, 0)).toBe(
      true,
    );
  });

  it("clears as soon as the machine answers", () => {
    expect(environmentDisconnected("connected", { connected: true }, 99_000, 0)).toBe(false);
    expect(environmentDisconnected("connected", dropped, 99_000, 0)).toBe(false);
  });

  it("counts a machine that never answered from the start of tracking", () => {
    const silent = { connected: false, since: null } as const;
    expect(environmentDisconnected("error", silent, RECONNECT_GRACE_MS - 1, 0)).toBe(false);
    expect(environmentDisconnected("error", silent, RECONNECT_GRACE_MS, 0)).toBe(true);
  });

  it("leaves an unsupported or untracked machine alone", () => {
    expect(environmentDisconnected("unsupported", dropped, 99_000, 0)).toBe(false);
    expect(environmentDisconnected("error", undefined, 99_000, 0)).toBe(false);
  });
});

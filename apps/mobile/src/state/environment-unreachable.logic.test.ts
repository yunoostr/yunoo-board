import { describe, expect, it } from "vite-plus/test";

import { EnvironmentId } from "@yunoo/contracts";
import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";

import {
  environmentDisconnected,
  RECONNECT_GRACE_MS,
  trackConnections,
  type ConnectionTrack,
} from "./environment-unreachable.logic";

const dropped = { connected: false, since: 1_000, seenAt: 0 } as const;

describe("environmentDisconnected", () => {
  it("waits out the silent reconnection before calling a machine disconnected", () => {
    expect(environmentDisconnected("reconnecting", dropped, 1_000 + RECONNECT_GRACE_MS - 1)).toBe(
      false,
    );
    expect(environmentDisconnected("reconnecting", dropped, 1_000 + RECONNECT_GRACE_MS)).toBe(true);
  });

  it("clears as soon as the machine answers", () => {
    expect(environmentDisconnected("connected", { connected: true }, 99_000)).toBe(false);
    expect(environmentDisconnected("connected", dropped, 99_000)).toBe(false);
  });

  it("counts a machine that never answered from when it was first seen", () => {
    const silent = { connected: false, since: null, seenAt: 60_000 } as const;
    expect(environmentDisconnected("connecting", silent, 65_000)).toBe(false);
    expect(environmentDisconnected("connecting", silent, 60_000 + RECONNECT_GRACE_MS)).toBe(true);
  });

  it("leaves an unsupported or untracked machine alone", () => {
    expect(environmentDisconnected("unsupported", dropped, 99_000)).toBe(false);
    expect(environmentDisconnected("error", undefined, 99_000)).toBe(false);
  });
});

describe("a switched-off environment", () => {
  const laptop = EnvironmentId.make("laptop");
  const at = (
    phase: EnvironmentConnectionPhase,
    now: number,
    previous: ReadonlyMap<EnvironmentId, ConnectionTrack> = new Map(),
  ) => trackConnections(previous, new Map([[laptop, phase]]), now);

  it("starts its silence when it is switched on, not when the app opened", () => {
    const off = at("available", 0);
    expect(off.has(laptop)).toBe(false);
    const on = at("connecting", 60_000, off);
    const track = on.get(laptop);
    expect(environmentDisconnected("connecting", track, 65_000)).toBe(false);
    expect(environmentDisconnected("connecting", track, 60_000 + RECONNECT_GRACE_MS)).toBe(true);
  });
});

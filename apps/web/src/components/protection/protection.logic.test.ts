import type { BotProtectionState } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { protection, signedIn } from "./protection.testkit";
import {
  isTurnedOff,
  missingAgents,
  protectView,
  type ProtectSteps,
  turnOffView,
  viewKey,
} from "./protection.logic";

const steps: ProtectSteps = {
  openedOn: false,
  seenFailure: null,
  starting: false,
  later: [],
  chosen: null,
};
const at = (state: BotProtectionState, more: Partial<ProtectSteps> = {}) =>
  viewKey(protectView(state, { ...steps, ...more }));
const failure = { reason: "refused", detail: "", at: "2026-12-29T20:00:00.000Z" } as const;

describe("protectView, while protection is off", () => {
  it("follows the server's step, whoever started it", () => {
    expect(at(protection())).toBe("intro");
    expect(at(protection({ setup: { step: "password" } }))).toBe("waiting password");
    expect(at(protection({ setup: { step: "applying" } }), { starting: true })).toBe(
      "waiting applying",
    );
  });

  it("waits once asked, until the server says it can't open a window", () => {
    expect(at(protection(), { starting: true })).toBe("waiting preparing");
    expect(at(protection({ setup: { turnOn: "command" } }), { starting: true })).toBe("intro");
  });

  it("tells a failure once: not one from before the window opened", () => {
    const failed = protection({ setup: { failure } });
    expect(at(failed)).toBe("failure");
    expect(at(failed, { starting: true })).toBe("failure");
    expect(at(failed, { seenFailure: failure.at })).toBe("intro");
    expect(at(failed, { seenFailure: failure.at, starting: true })).toBe("waiting preparing");
  });
});

describe("protectView, once protection is on", () => {
  const on = (given: Parameters<typeof signedIn>[0]) => signedIn(given);

  it("goes through the connections left, one after the other", () => {
    const none = { claude: "notConnected", codex: "notConnected", gitHub: "notConnected" } as const;
    expect(at(on(none))).toBe("connect claude");
    expect(at(on({ ...none, claude: "connected" }))).toBe("connect codex");
    expect(at(on(none), { later: ["claude", "codex"] })).toBe("connect gitHub");
    expect(at(on(none), { later: ["claude", "codex", "gitHub"] })).toBe("protected");
    expect(at(on({}))).toBe("protected");
  });

  it("opens again on what is left, and goes where the person chose", () => {
    const state = on({ codex: "notConnected" });
    expect(protectView(state, { ...steps, openedOn: true })).toMatchObject({
      id: "protected",
      missing: [{ id: "codex" }],
    });
    expect(at(state, { openedOn: true, chosen: "codex" })).toBe("connect codex");
    expect(at(on({}), { openedOn: true, chosen: "codex" })).toBe("protected");
  });

  it("never calls missing what didn't answer", () => {
    const state = on({ claude: "unknown", codex: "checking", gitHub: "expired" });
    expect(protectView(state, { ...steps, openedOn: true })).toMatchObject({
      missing: [{ id: "gitHub" }],
    });
    // GitHub stops no bot.
    expect(missingAgents(state)).toEqual([]);
    expect(missingAgents(on({ codex: "expired" })).map(({ id }) => id)).toEqual(["codex"]);
    expect(missingAgents(protection())).toEqual([]);
  });
});

describe("turning protection off", () => {
  const seen = { seenFailure: null, starting: false };
  const idle = { step: null, failure: null, left: null, gitHubKeysLeft: [] };
  const withSetup = (state: BotProtectionState, setup: Partial<BotProtectionState["setup"]>) => ({
    ...state,
    setup: { ...state.setup, ...setup },
  });
  const on = signedIn({});

  it("confirms, then follows the server's step, whoever started it", () => {
    expect(turnOffView(withSetup(on, { turnOff: idle }), seen)).toBe("confirm");
    expect(turnOffView(withSetup(on, { turnOff: idle }), { ...seen, starting: true })).toBe(
      "password",
    );
    const applying = withSetup(on, { turnOff: { ...idle, step: "applying" } });
    expect(turnOffView(applying, { ...seen, starting: true })).toBe("applying");
  });

  it("gives the command where the server can't, or doesn't know how", () => {
    expect(turnOffView(on, seen)).toBe("command");
    const noWindow = withSetup(on, { turnOn: "command", turnOff: idle });
    expect(turnOffView(noWindow, { ...seen, starting: true })).toBe("command");
  });

  it("tells a failure once, and is over only with none left to tell", () => {
    const failed = withSetup(protection(), { turnOff: { ...idle, failure } });
    expect(turnOffView(failed, seen)).toBe("failure");
    expect(isTurnedOff(failed, null)).toBe(false);
    expect(isTurnedOff(failed, failure.at)).toBe(true);
    expect(isTurnedOff(withSetup(protection(), { turnOff: idle }), null)).toBe(true);
    expect(
      isTurnedOff(withSetup(protection(), { turnOff: { ...idle, step: "applying" } }), null),
    ).toBe(false);
    expect(isTurnedOff(protection(), null)).toBe(true);
    expect(isTurnedOff(on, null)).toBe(false);
  });

  it("stays to say that a GitHub key may still work, but where the command did it", () => {
    const turnOff = { ...idle, gitHubKeysLeft: ["token" as const] };
    const byWindow = withSetup(protection(), { turnOff });
    expect(turnOffView(byWindow, seen)).toBe("off");
    expect(isTurnedOff(byWindow, null)).toBe(false);
    expect(turnOffView(withSetup(on, { turnOff }), seen)).toBe("confirm");
    expect(isTurnedOff(withSetup(protection(), { turnOn: "command", turnOff }), null)).toBe(true);
  });
});

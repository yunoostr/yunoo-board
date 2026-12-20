import { EnvironmentId, type PushRegisterInput } from "@yunoo/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createPushRegistration,
  onlyTokenChanges,
  type PushRegistrationTarget,
} from "./pushRegistration";

const WORKSHOP = EnvironmentId.make("workshop");
const LAPTOP = EnvironmentId.make("laptop");
const TOKEN = "ExponentPushToken[fake-token-1]";
const NEXT_TOKEN = "ExponentPushToken[fake-token-2]";

function setup(options?: {
  readonly token?: string | null;
  readonly failures?: number;
  readonly holdUnregister?: Promise<void>;
  /** The first registration waits for this before it settles. */
  readonly holdFirstRegister?: Promise<void>;
  /** Follows `Date.now`, so fake timers move it. */
  readonly timers?: boolean;
}) {
  let clock = 1_000_000;
  let token = options?.token === undefined ? TOKEN : options.token;
  let failures = options?.failures ?? 0;
  let latest: PushRegistrationTarget = {
    granted: false,
    environmentIds: [],
    locale: "en",
    kinds: ["decision", "pull-request-ready"],
  };
  const tokenListeners = new Set<() => void>();
  const registered: Array<{ environmentId: EnvironmentId; input: PushRegisterInput }> = [];
  const unregistered: Array<{ environmentId: EnvironmentId; token: string }> = [];
  const getToken = vi.fn(async () => token);
  let firstRegister = options?.holdFirstRegister;
  const registration = createPushRegistration({
    platform: "ios",
    getToken,
    onTokenChange: (listener) => {
      tokenListeners.add(listener);
      return () => tokenListeners.delete(listener);
    },
    register: async (environmentId, input) => {
      const held = firstRegister;
      firstRegister = undefined;
      await held;
      if (failures > 0) {
        failures -= 1;
        return false;
      }
      registered.push({ environmentId, input });
      return true;
    },
    unregister: async (environmentId, unregisteredToken) => {
      await options?.holdUnregister;
      unregistered.push({ environmentId, token: unregisteredToken });
    },
    now: options?.timers ? undefined : () => clock,
  });
  return {
    registered,
    unregistered,
    getToken,
    unregister: registration.unregister,
    dispose: registration.dispose,
    getTokenCalls: () => getToken.mock.calls.length,
    isRegistered: registration.isRegistered,
    failNext: (count: number) => {
      failures = count;
    },
    /** Expo stops answering: the token already in hand stays, a new request gets nothing. */
    expoUnreachable: () => {
      token = null;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    /** Settles once the registrations the target calls for have been tried. */
    update: (next: Partial<PushRegistrationTarget>) => {
      latest = {
        granted: true,
        environmentIds: [WORKSHOP, LAPTOP],
        locale: "fr",
        kinds: ["decision", "pull-request-ready"],
        ...next,
      };
      return registration.update(latest);
    },
    rotateToken: (next: string) => {
      token = next;
      for (const listener of tokenListeners) listener();
      // Queues behind the run the listener started.
      return registration.update(latest);
    },
  };
}

const KINDS = ["decision", "pull-request-ready"];

describe("push registration", () => {
  it("asks for no token and registers nothing before permission is granted", async () => {
    const { update, registered, getToken } = setup();
    await update({ granted: false });
    expect(getToken).not.toHaveBeenCalled();
    expect(registered).toEqual([]);
  });

  it("registers the token with every connected environment once permission is granted", async () => {
    const { update, registered } = setup();
    await update({ granted: false });
    await update({});
    const input = { token: TOKEN, platform: "ios", locale: "fr", kinds: KINDS };
    expect(registered).toEqual([
      { environmentId: WORKSHOP, input },
      { environmentId: LAPTOP, input },
    ]);
  });

  it("registers with the kinds the phone's owner kept on", async () => {
    const { update, registered } = setup();
    await update({ environmentIds: [WORKSHOP], kinds: ["decision"] });
    await update({ environmentIds: [WORKSHOP, LAPTOP], kinds: ["decision"] });
    expect(registered.map((entry) => entry.input.kinds)).toEqual([["decision"], ["decision"]]);
  });

  it("registers again with the new kinds on every environment that held the old ones", async () => {
    const { update, registered, isRegistered } = setup();
    await update({});
    await update({ kinds: ["decision"] });
    expect(registered.slice(2).map((entry) => [entry.environmentId, entry.input.kinds])).toEqual([
      [WORKSHOP, ["decision"]],
      [LAPTOP, ["decision"]],
    ]);
    expect(isRegistered()).toBe(true);
  });

  it("registers the kinds switched while the first registration is in flight", async () => {
    let release = () => {};
    const { update, registered, isRegistered } = setup({
      holdFirstRegister: new Promise<void>((resolve) => {
        release = resolve;
      }),
    });
    const first = update({ environmentIds: [WORKSHOP] });
    // Waits for the token and the first registration, which carries the old kinds.
    await vi.waitFor(() => expect(registered).toHaveLength(0));
    const second = update({ environmentIds: [WORKSHOP], kinds: ["decision"] });
    release();
    await Promise.all([first, second]);
    expect(registered.map((entry) => entry.input.kinds)).toEqual([KINDS, ["decision"]]);
    expect(isRegistered()).toBe(true);
  });

  it("keeps registering new kinds with the token in hand when Expo stops answering", async () => {
    const { update, registered, expoUnreachable, isRegistered } = setup();
    await update({});
    expoUnreachable();
    await update({ kinds: ["pull-request-ready"] });
    expect(registered.slice(2).map((entry) => entry.input.kinds)).toEqual([
      ["pull-request-ready"],
      ["pull-request-ready"],
    ]);
    expect(isRegistered()).toBe(true);
  });

  it("is not registered when Expo gave no token, then registers the latest kinds", async () => {
    const { update, registered, isRegistered, getToken, advance } = setup({ token: null });
    await update({ kinds: ["decision"] });
    expect(registered).toEqual([]);
    expect(isRegistered()).toBe(false);
    getToken.mockResolvedValue(TOKEN);
    advance(60_000);
    await update({ kinds: ["decision"] });
    expect(registered.map((entry) => entry.input.kinds)).toEqual([["decision"], ["decision"]]);
    expect(isRegistered()).toBe(true);
  });

  it("is not registered where the new kinds were refused, and puts the old ones back where they were accepted", async () => {
    const { update, registered, isRegistered, failNext } = setup();
    await update({});
    failNext(1);
    await update({ kinds: ["decision"] });
    expect(registered.slice(2).map((entry) => entry.environmentId)).toEqual([LAPTOP]);
    expect(isRegistered()).toBe(false);
    await update({});
    expect(registered.slice(3).map((entry) => [entry.environmentId, entry.input.kinds])).toEqual([
      [LAPTOP, KINDS],
    ]);
    expect(isRegistered()).toBe(true);
  });

  it("registers a newly paired environment alone", async () => {
    const { update, registered } = setup();
    await update({ environmentIds: [WORKSHOP] });
    await update({ environmentIds: [WORKSHOP, LAPTOP] });
    expect(registered.map((entry) => entry.environmentId)).toEqual([WORKSHOP, LAPTOP]);
  });

  it("registers again when a machine comes back after a disconnection", async () => {
    const { update, registered } = setup();
    await update({});
    await update({ environmentIds: [WORKSHOP] });
    await update({});
    expect(registered.map((entry) => entry.environmentId)).toEqual([WORKSHOP, LAPTOP, LAPTOP]);
  });

  it("registers again everywhere with a new token", async () => {
    const { update, registered, rotateToken } = setup();
    await update({});
    await rotateToken(NEXT_TOKEN);
    expect(registered.map((entry) => [entry.environmentId, entry.input.token])).toEqual([
      [WORKSHOP, TOKEN],
      [LAPTOP, TOKEN],
      [WORKSHOP, NEXT_TOKEN],
      [LAPTOP, NEXT_TOKEN],
    ]);
  });

  it("registers again in the new language", async () => {
    const { update, registered } = setup();
    await update({ environmentIds: [WORKSHOP] });
    await update({ environmentIds: [WORKSHOP], locale: "en" });
    expect(registered.map((entry) => entry.input.locale)).toEqual(["fr", "en"]);
  });

  it("does nothing, without error, when the build has no token", async () => {
    const { update, registered } = setup({ token: null });
    await update({});
    expect(registered).toEqual([]);
  });

  it("leaves a failed registration alone for a while, then tries it again", async () => {
    const { update, registered, advance } = setup({ failures: 1 });
    await update({ environmentIds: [WORKSHOP] });
    expect(registered).toEqual([]);
    await update({ environmentIds: [WORKSHOP] });
    expect(registered).toEqual([]);
    advance(60_000);
    await update({ environmentIds: [WORKSHOP] });
    expect(registered.map((entry) => entry.environmentId)).toEqual([WORKSHOP]);
  });

  it("rests an environment that fails without holding back the others", async () => {
    const { update, registered, advance } = setup({ failures: 1 });
    await update({});
    expect(registered.map((entry) => entry.environmentId)).toEqual([LAPTOP]);
    await update({});
    expect(registered).toHaveLength(1);
    advance(60_000);
    await update({});
    expect(registered.map((entry) => entry.environmentId)).toEqual([LAPTOP, WORKSHOP]);
  });

  it("does not ask for a token again right after not getting one", async () => {
    const { update, getTokenCalls, advance } = setup({ token: null });
    await update({});
    await update({});
    expect(getTokenCalls()).toBe(1);
    advance(60_000);
    await update({});
    expect(getTokenCalls()).toBe(2);
  });

  it("registers nothing twice for the same token and language", async () => {
    const { update, registered } = setup();
    await update({});
    await update({});
    expect(registered).toHaveLength(2);
  });

  it("unregisters the token of a removed environment", async () => {
    const { update, unregister, unregistered } = setup();
    await update({});
    await unregister(LAPTOP);
    expect(unregistered).toEqual([{ environmentId: LAPTOP, token: TOKEN }]);
  });

  it("does not register an environment again while it is asked to forget the phone", async () => {
    let release = () => {};
    const { update, unregister, registered, unregistered } = setup({
      holdUnregister: new Promise<void>((resolve) => {
        release = resolve;
      }),
    });
    await update({});
    registered.length = 0;
    const retiring = unregister(LAPTOP);
    await update({});
    expect(registered).toEqual([]);
    release();
    await retiring;
    expect(unregistered).toEqual([{ environmentId: LAPTOP, token: TOKEN }]);
    await update({ environmentIds: [WORKSHOP] });
    expect(registered).toEqual([]);
    await update({});
    expect(registered.map((entry) => entry.environmentId)).toEqual([LAPTOP]);
  });

  it("unregisters nothing without permission", async () => {
    const { update, unregister, unregistered } = setup();
    await update({ granted: false });
    await unregister(LAPTOP);
    expect(unregistered).toEqual([]);
  });
});

describe("push registration after a failure", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const environments = (registered: ReadonlyArray<{ readonly environmentId: EnvironmentId }>) =>
    registered.map((entry) => entry.environmentId);

  it("registers again by itself once the rest is over, with no other change", async () => {
    vi.useFakeTimers();
    const { update, registered } = setup({ failures: 1, timers: true });
    await update({});
    expect(environments(registered)).toEqual([LAPTOP]);
    await vi.advanceTimersByTimeAsync(44_000);
    expect(environments(registered)).toEqual([LAPTOP]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(environments(registered)).toEqual([LAPTOP, WORKSHOP]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("asks for the token again once the rest is over", async () => {
    vi.useFakeTimers();
    const { update, getTokenCalls } = setup({ token: null, timers: true });
    await update({});
    expect(getTokenCalls()).toBe(1);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(getTokenCalls()).toBe(2);
  });

  it("keeps one timer for several rests and tries again until it works", async () => {
    vi.useFakeTimers();
    const { update, registered } = setup({ failures: 4, timers: true });
    await update({});
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(environments(registered)).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(environments(registered)).toEqual([WORKSHOP, LAPTOP]);
  });

  it("does not come back for an environment the target no longer asks for", async () => {
    vi.useFakeTimers();
    const { update, registered } = setup({ failures: 2, timers: true });
    await update({});
    await update({ environmentIds: [] });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(registered).toEqual([]);
  });

  it("cancels the timer when disposed", async () => {
    vi.useFakeTimers();
    const { update, registered, dispose } = setup({ failures: 2, timers: true });
    await update({});
    dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(registered).toEqual([]);
  });
});

describe("token announcements", () => {
  it("reports a token different from the one announced, never a repeat", () => {
    const onChange = vi.fn();
    const announce = onlyTokenChanges(onChange);
    announce("device-1");
    announce("device-1");
    expect(onChange).not.toHaveBeenCalled();
    announce("device-2");
    announce("device-2");
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

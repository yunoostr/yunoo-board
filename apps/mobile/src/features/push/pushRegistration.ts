import {
  PushKind,
  type EnvironmentId,
  type PushKinds,
  type PushLocale,
  type PushPlatform,
  type PushRegisterInput,
} from "@yunoo/contracts";

import { coalescedRun } from "../../lib/coalescedRun";

/** After a failed attempt, the phone leaves that token or environment alone this long; each failure in a row lengthens it, up to the last. */
const REST_AFTER_FAILURES_MS = [45_000, 120_000, 300_000] as const;

function restAfter(failuresInARow: number): number {
  return REST_AFTER_FAILURES_MS[Math.min(failuresInARow, REST_AFTER_FAILURES_MS.length) - 1] ?? 0;
}

/** Both kinds are on until the phone's owner turns one off. */
export const DEFAULT_PUSH_KINDS: PushKinds = PushKind.literals;

/**
 * The system announces a device token each time one is asked for, not only when it changes, so
 * reacting to every announcement would make each token fetch start the next one. Only a token
 * different from the one already announced is a change.
 */
export function onlyTokenChanges(onChange: () => void): (deviceToken: string) => void {
  let announced: string | null = null;
  return (deviceToken) => {
    const previous = announced;
    announced = deviceToken;
    if (previous !== null && previous !== deviceToken) onChange();
  };
}

function registrationKey(token: string, locale: PushLocale, kinds: PushKinds): string {
  return `${token}\n${locale}\n${kinds.join(",")}`;
}

export interface PushRegistrationTarget {
  /** The system lets the app notify. */
  readonly granted: boolean;
  /** The environments that answer now. */
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly locale: PushLocale;
  /** What each environment is told to send; a change registers the phone again with them. */
  readonly kinds: PushKinds;
}

/** "unsupported": the server predates push registration, so it sends this phone nothing. */
export type PushRegisterOutcome = "registered" | "failed" | "unsupported";

export interface PushRegistrationDeps {
  readonly platform: PushPlatform;
  /** Null when the build has no EAS project or the system gave no token. */
  readonly getToken: () => Promise<string | null>;
  /** Calls the listener when the system hands out a new token. */
  readonly onTokenChange: (listener: () => void) => () => void;
  readonly register: (
    environmentId: EnvironmentId,
    input: PushRegisterInput,
  ) => Promise<PushRegisterOutcome>;
  readonly unregister: (environmentId: EnvironmentId, token: string) => Promise<void>;
  readonly now?: () => number;
}

/**
 * Keeps this phone registered with every environment that answers: once permission is granted,
 * again after a reconnection, a new token, a language change or a change of kinds. A failed
 * attempt rests (longer after each failure in a row), then one timer runs it again for as long as the target still asks for that
 * environment, since a machine that stays connected announces no change.
 */
export function createPushRegistration(deps: PushRegistrationDeps) {
  let target: PushRegistrationTarget = {
    granted: false,
    environmentIds: [],
    locale: "en",
    kinds: DEFAULT_PUSH_KINDS,
  };
  let token: string | null = null;
  let tokenGeneration = 0;
  const registered = new Map<EnvironmentId, string>();
  // Environments being asked to forget the phone: a recomputed target must not register them again.
  const retiring = new Set<EnvironmentId>();
  const resting = new Map<EnvironmentId, number>();
  // Servers that do not know push registration, until they leave the target: a reconnection, which
  // is also how an updated server comes back, asks them again.
  const unsupported = new Set<EnvironmentId>();
  // Failures in a row, reset by the first success: a machine that keeps refusing is asked less often.
  const failures = new Map<EnvironmentId, number>();
  let tokenFailures = 0;
  let tokenRestsUntil = 0;
  let restTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const now = deps.now ?? Date.now;

  const currentToken = async (): Promise<string | null> => {
    if (token !== null) return token;
    const generation = tokenGeneration;
    const fetched = await deps.getToken();
    if (generation !== tokenGeneration) return null;
    if (fetched === null) {
      tokenFailures += 1;
      tokenRestsUntil = now() + restAfter(tokenFailures);
    } else tokenFailures = 0;
    token = fetched;
    return token;
  };

  /** The single timer: set for the first rest to end among what the target still asks for. */
  const armRestTimer = () => {
    if (restTimer !== null) clearTimeout(restTimer);
    restTimer = null;
    if (disposed || !target.granted || target.environmentIds.length === 0) return;
    const ends = [
      tokenRestsUntil,
      ...target.environmentIds.map((environmentId) => resting.get(environmentId) ?? 0),
    ].filter((end) => end > now());
    if (ends.length === 0) return;
    restTimer = setTimeout(
      () => {
        restTimer = null;
        void run();
      },
      Math.min(...ends) - now(),
    );
  };

  const attempt = async () => {
    const { granted, environmentIds, locale, kinds } = target;
    // Dropping the entry of a machine that went away redoes its registration when it returns.
    for (const environmentId of registered.keys()) {
      if (!environmentIds.includes(environmentId)) registered.delete(environmentId);
    }
    for (const environmentId of resting.keys()) {
      if (!environmentIds.includes(environmentId)) {
        resting.delete(environmentId);
        failures.delete(environmentId);
      }
    }
    for (const environmentId of unsupported) {
      if (!environmentIds.includes(environmentId)) unsupported.delete(environmentId);
    }
    if (!granted || environmentIds.length === 0 || now() < tokenRestsUntil) return;
    const current = await currentToken();
    if (current === null) return;
    const registration = registrationKey(current, locale, kinds);
    await Promise.all(
      environmentIds
        .filter(
          (environmentId) =>
            !retiring.has(environmentId) &&
            !unsupported.has(environmentId) &&
            registered.get(environmentId) !== registration &&
            now() >= (resting.get(environmentId) ?? 0),
        )
        .map(async (environmentId) => {
          const outcome = await deps.register(environmentId, {
            token: current,
            platform: deps.platform,
            locale,
            kinds,
          });
          if (outcome === "unsupported") {
            unsupported.add(environmentId);
            failures.delete(environmentId);
          } else if (outcome === "registered") failures.delete(environmentId);
          else {
            const inARow = (failures.get(environmentId) ?? 0) + 1;
            failures.set(environmentId, inARow);
            resting.set(environmentId, now() + restAfter(inARow));
          }
          if (outcome === "registered" && token === current)
            registered.set(environmentId, registration);
        }),
    );
  };

  const run = coalescedRun(() => attempt().finally(armRestTimer));

  const stopListening = deps.onTokenChange(() => {
    token = null;
    tokenGeneration += 1;
    tokenRestsUntil = 0;
    tokenFailures = 0;
    resting.clear();
    failures.clear();
    registered.clear();
    void run();
  });

  return {
    /** Settles once the registrations this target calls for have been tried. */
    update: (next: PushRegistrationTarget): Promise<void> => {
      target = next;
      return run();
    },
    /**
     * True when every environment that knows push registration holds it as it stands now, and at
     * least one does: an older server is a machine without notifications, not a failure.
     */
    isRegistered: (): boolean => {
      const { granted, environmentIds, locale, kinds } = target;
      if (!granted || environmentIds.length === 0) return true;
      const supported = environmentIds.filter((environmentId) => !unsupported.has(environmentId));
      if (supported.length === 0) return false;
      if (token === null) return false;
      const key = registrationKey(token, locale, kinds);
      return supported.every((environmentId) => registered.get(environmentId) === key);
    },
    /** Best effort, before the environment is removed or switched off. */
    unregister: async (environmentId: EnvironmentId) => {
      if (!target.granted) return;
      retiring.add(environmentId);
      try {
        const current = await currentToken();
        if (current === null) return;
        registered.delete(environmentId);
        await deps.unregister(environmentId, current);
      } finally {
        retiring.delete(environmentId);
      }
    },
    dispose: () => {
      disposed = true;
      if (restTimer !== null) clearTimeout(restTimer);
      restTimer = null;
      stopListening();
    },
  };
}

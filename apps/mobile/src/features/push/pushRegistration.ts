import {
  PushKind,
  type EnvironmentId,
  type PushKinds,
  type PushLocale,
  type PushPlatform,
  type PushRegisterInput,
} from "@yunoo/contracts";

import { coalescedRun } from "../../lib/coalescedRun";

/** After a failed attempt, the phone leaves that token or environment alone this long. */
const REST_AFTER_FAILURE_MS = 45_000;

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

export interface PushRegistrationDeps {
  readonly platform: PushPlatform;
  /** Null when the build has no EAS project or the system gave no token. */
  readonly getToken: () => Promise<string | null>;
  /** Calls the listener when the system hands out a new token. */
  readonly onTokenChange: (listener: () => void) => () => void;
  /** True once the environment holds the registration. */
  readonly register: (environmentId: EnvironmentId, input: PushRegisterInput) => Promise<boolean>;
  readonly unregister: (environmentId: EnvironmentId, token: string) => Promise<void>;
  readonly now?: () => number;
}

/**
 * Keeps this phone registered with every environment that answers: once permission is granted,
 * again after a reconnection, a new token, a language change or a change of kinds. A failed attempt is retried at
 * the next change once it has rested, not on a timer.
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
  let tokenRestsUntil = 0;
  const now = deps.now ?? Date.now;

  const currentToken = async (): Promise<string | null> => {
    if (token !== null) return token;
    const generation = tokenGeneration;
    const fetched = await deps.getToken();
    if (generation !== tokenGeneration) return null;
    if (fetched === null) tokenRestsUntil = now() + REST_AFTER_FAILURE_MS;
    token = fetched;
    return token;
  };

  const run = coalescedRun(async () => {
    const { granted, environmentIds, locale, kinds } = target;
    // Dropping the entry of a machine that went away redoes its registration when it returns.
    for (const environmentId of registered.keys()) {
      if (!environmentIds.includes(environmentId)) registered.delete(environmentId);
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
            registered.get(environmentId) !== registration &&
            now() >= (resting.get(environmentId) ?? 0),
        )
        .map(async (environmentId) => {
          const done = await deps.register(environmentId, {
            token: current,
            platform: deps.platform,
            locale,
            kinds,
          });
          if (!done) resting.set(environmentId, now() + REST_AFTER_FAILURE_MS);
          else if (token === current) registered.set(environmentId, registration);
        }),
    );
  });

  const stopListening = deps.onTokenChange(() => {
    token = null;
    tokenGeneration += 1;
    tokenRestsUntil = 0;
    resting.clear();
    registered.clear();
    void run();
  });

  return {
    /** Settles once the registrations this target calls for have been tried. */
    update: (next: PushRegistrationTarget): Promise<void> => {
      target = next;
      return run();
    },
    /** True when every environment of the target holds the registration as it stands now. */
    isRegistered: (): boolean => {
      const { granted, environmentIds, locale, kinds } = target;
      if (!granted || environmentIds.length === 0) return true;
      if (token === null) return false;
      const key = registrationKey(token, locale, kinds);
      return environmentIds.every((environmentId) => registered.get(environmentId) === key);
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
    dispose: stopListening,
  };
}

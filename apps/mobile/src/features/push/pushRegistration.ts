import {
  PushKind,
  type EnvironmentId,
  type PushLocale,
  type PushPlatform,
  type PushRegisterInput,
} from "@yunoo/contracts";

import { coalescedRun } from "../../lib/coalescedRun";

/** Both kinds are on until the app has a setting to turn one off. */
const DEFAULT_KINDS = PushKind.literals;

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

export interface PushRegistrationTarget {
  /** The system lets the app notify. */
  readonly granted: boolean;
  /** The environments that answer now. */
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly locale: PushLocale;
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
}

/**
 * Keeps this phone registered with every environment that answers: once permission is granted,
 * again after a reconnection, a new token or a language change. A failed attempt is retried on
 * the next change, not on a timer.
 */
export function createPushRegistration(deps: PushRegistrationDeps) {
  let target: PushRegistrationTarget = { granted: false, environmentIds: [], locale: "en" };
  let token: string | null = null;
  let tokenGeneration = 0;
  const registered = new Map<EnvironmentId, string>();

  const currentToken = async (): Promise<string | null> => {
    if (token !== null) return token;
    const generation = tokenGeneration;
    const fetched = await deps.getToken();
    if (generation !== tokenGeneration) return null;
    token = fetched;
    return token;
  };

  const run = coalescedRun(async () => {
    const { granted, environmentIds, locale } = target;
    // Dropping the entry of a machine that went away redoes its registration when it returns.
    for (const environmentId of registered.keys()) {
      if (!environmentIds.includes(environmentId)) registered.delete(environmentId);
    }
    if (!granted || environmentIds.length === 0) return;
    const current = await currentToken();
    if (current === null) return;
    const registration = `${current}\n${locale}`;
    await Promise.all(
      environmentIds
        .filter((environmentId) => registered.get(environmentId) !== registration)
        .map(async (environmentId) => {
          const done = await deps.register(environmentId, {
            token: current,
            platform: deps.platform,
            locale,
            kinds: DEFAULT_KINDS,
          });
          if (done && token === current) registered.set(environmentId, registration);
        }),
    );
  });

  const stopListening = deps.onTokenChange(() => {
    token = null;
    tokenGeneration += 1;
    registered.clear();
    void run();
  });

  return {
    /** Settles once the registrations this target calls for have been tried. */
    update: (next: PushRegistrationTarget): Promise<void> => {
      target = next;
      return run();
    },
    /** Best effort, before the environment is removed from this phone. */
    unregister: async (environmentId: EnvironmentId) => {
      if (!target.granted) return;
      const current = await currentToken();
      if (current === null) return;
      registered.delete(environmentId);
      await deps.unregister(environmentId, current);
    },
    dispose: stopListening,
  };
}

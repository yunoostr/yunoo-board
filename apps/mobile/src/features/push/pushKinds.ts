import type { EnvironmentId, PushKind, PushKinds } from "@yunoo/contracts";

import { DEFAULT_PUSH_KINDS } from "./pushRegistration";

/** What the Notifications page offers, in the order it lists them. */
export const PUSH_KIND_OPTIONS: ReadonlyArray<PushKind> = DEFAULT_PUSH_KINDS;

export function withKind(kinds: PushKinds, kind: PushKind, on: boolean): PushKinds {
  const others = kinds.filter((current) => current !== kind);
  return PUSH_KIND_OPTIONS.filter((current) => (current === kind ? on : others.includes(current)));
}

export interface PushKindsChange {
  readonly kinds: PushKinds;
  readonly previous: PushKinds;
  /** The environments that answer now. */
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  /** True once the environment holds the kinds. */
  readonly send: (environmentId: EnvironmentId, kinds: PushKinds) => Promise<boolean>;
}

/**
 * Sends a new choice to every environment that answers. When one refuses, the others get the
 * previous choice back (best effort), so the phone does not end up half switched.
 */
export async function sendPushKinds(change: PushKindsChange): Promise<boolean> {
  const accepted = await Promise.all(
    change.environmentIds.map(async (environmentId) => ({
      environmentId,
      done: await change.send(environmentId, change.kinds).catch(() => false),
    })),
  );
  if (accepted.every(({ done }) => done)) return true;
  await Promise.all(
    accepted
      .filter(({ done }) => done)
      .map(({ environmentId }) => change.send(environmentId, change.previous).catch(() => false)),
  );
  return false;
}

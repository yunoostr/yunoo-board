import type { PushKind, PushKinds } from "@yunoo/contracts";

import { DEFAULT_PUSH_KINDS } from "./pushRegistration";

/** What the Notifications page offers, in the order it lists them. */
export const PUSH_KIND_OPTIONS: ReadonlyArray<PushKind> = DEFAULT_PUSH_KINDS;

export function withKind(kinds: PushKinds, kind: PushKind, on: boolean): PushKinds {
  const others = kinds.filter((current) => current !== kind);
  return PUSH_KIND_OPTIONS.filter((current) => (current === kind ? on : others.includes(current)));
}

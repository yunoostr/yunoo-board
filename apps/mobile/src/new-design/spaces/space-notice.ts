import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";

export interface SpaceNotice {
  readonly message: string;
  readonly description?: string;
  readonly undo?: () => void;
}

/** As long as the notice of a settled thread. */
const SHOWN_MS = 5_000;

const spaceNoticeAtom = Atom.make<SpaceNotice | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-space-notice"),
);
let expiry: ReturnType<typeof setTimeout> | undefined;

export function dismissSpaceNotice(notice?: SpaceNotice) {
  // A newer one can replace it while its swipe ends.
  if (notice !== undefined && appAtomRegistry.get(spaceNoticeAtom) !== notice) return;
  clearTimeout(expiry);
  appAtomRegistry.set(spaceNoticeAtom, null);
}

export function showSpaceNotice(notice: SpaceNotice) {
  clearTimeout(expiry);
  appAtomRegistry.set(spaceNoticeAtom, notice);
  expiry = setTimeout(dismissSpaceNotice, SHOWN_MS);
}

export const useSpaceNotice = () => useAtomValue(spaceNoticeAtom);

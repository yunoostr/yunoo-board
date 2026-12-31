import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { ScopedThreadRef } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { accountStorage } from "~/signedOut";

import { resolveStorage } from "./storage";

const KEPT = 100;
const Entries = Schema.Array(Schema.Tuple([Schema.String, Schema.String]));
type Entries = typeof Entries.Type;
const decodeEntries = Schema.decodeSync(Schema.fromJsonString(Entries));

/** One text for each chat, that a reload keeps. Past a hundred chats, the oldest is forgotten. */
export function keptByThread(storageKey: string) {
  /** For a storage that is full or refused. */
  let here: Entries = [];
  const storage = () => accountStorage(resolveStorage(window.localStorage));
  const entries = (): Entries => {
    try {
      const saved = storage().getItem(storageKey);
      return typeof saved === "string" ? [...decodeEntries(saved), ...here] : here;
    } catch {
      return here;
    }
  };
  return {
    get: (threadRef: ScopedThreadRef): string | undefined => {
      const threadKey = scopedThreadKey(threadRef);
      return entries().findLast(([key]) => key === threadKey)?.[1];
    },
    set: (threadRef: ScopedThreadRef, value: string) => {
      const threadKey = scopedThreadKey(threadRef);
      here = [...entries().filter(([key]) => key !== threadKey), [threadKey, value] as const].slice(
        -KEPT,
      );
      try {
        void storage().setItem(storageKey, JSON.stringify(here));
      } catch {
        // It is kept until the app is loaded again.
      }
    },
    resetForTests: () => {
      here = [];
    },
  };
}

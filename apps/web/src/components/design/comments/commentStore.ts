/** The comments of a design that were not sent yet, in this browser. */
import { designCommentStore, type FileComments } from "@yunoo/client-runtime/state/design-comments";
import { useSyncExternalStore } from "react";

import { resolveStorage } from "~/lib/storage";

const STORAGE_KEY = "yunoo:design-comments:v1";
const storage = resolveStorage(typeof window === "undefined" ? undefined : window.localStorage);

const store = designCommentStore({
  read: () => {
    const text = storage.getItem(STORAGE_KEY);
    return text instanceof Promise ? undefined : text;
  },
  write: (text) => void storage.setItem(STORAGE_KEY, text),
});
export const {
  read: readComments,
  add: addComment,
  rewrite: rewriteComment,
  remove: removeComment,
  startSending,
  endSending,
  forget: forgetComments,
} = store;

const subscribe = (listener: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) listener();
  };
  const leave = store.subscribe(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    leave();
    window.removeEventListener("storage", onStorage);
  };
};

/** `fileKey` names the file and its server. */
export const useFileComments = (fileKey: string): FileComments =>
  useSyncExternalStore(subscribe, () => readComments(fileKey));

import type { DesktopUpdateState } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { toastManager } from "./components/ui/toast";
import {
  asDownloaded,
  isInstalledUpdate,
  shouldShowNotice,
  shouldShowReminder,
  toWhatsNewTarget,
  type DownloadedDesktopUpdate,
  type WhatsNewTarget,
} from "./desktopUpdate.logic";
import {
  readLocalStorageValue,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "./hooks/useLocalStorage";
import { m } from "./i18n/messages";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { localRunningTurnCountAtom } from "./state/threads";

const NOTICED_VERSION_KEY = "yunoo:desktop-update:noticed-version";
const DOWNLOADED_UPDATE_KEY = "yunoo:desktop-update:downloaded";

const NoticedVersion = Schema.NullOr(Schema.String);
const DownloadedRecord = Schema.NullOr(
  Schema.Struct({
    version: Schema.String,
    releaseNotes: Schema.NullOr(Schema.String),
    releaseUrl: Schema.String,
  }),
);

export type DesktopUpdateDialog =
  | { readonly kind: "whats-new"; readonly target: WhatsNewTarget }
  | { readonly kind: "restart"; readonly version: string; readonly turns: number };

interface DesktopUpdateSnapshot {
  readonly state: DesktopUpdateState | null;
  readonly noticeOpen: boolean;
  readonly dialog: DesktopUpdateDialog | null;
}

let snapshot: DesktopUpdateSnapshot = { state: null, noticeOpen: false, dialog: null };
const listeners = new Set<() => void>();

function publish(patch: Partial<DesktopUpdateSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let updatesBridge: NonNullable<NonNullable<Window["desktopBridge"]>["updates"]> | undefined;

const readSnapshot = () => snapshot;

export const useDesktopUpdateDialog = () => useSyncExternalStore(subscribe, readSnapshot).dialog;

/** The downloaded update the sidebar reminds about, once its notice is gone. */
export function useDesktopUpdateReminder(): DownloadedDesktopUpdate | null {
  const { state, noticeOpen } = useSyncExternalStore(subscribe, readSnapshot);
  return shouldShowReminder(state, readNoticedVersion(), noticeOpen) ? state : null;
}

const readNoticedVersion = () => readLocalStorageValue(NOTICED_VERSION_KEY, null, NoticedVersion);

function writeStorage<T, E>(key: string, value: T, schema: Schema.Codec<T, E>): void {
  try {
    setLocalStorageItem(key, value, schema);
  } catch {}
}

export function closeDesktopUpdateDialog(): void {
  publish({ dialog: null });
}

export function openWhatsNew(target: WhatsNewTarget): void {
  publish({ dialog: { kind: "whats-new", target } });
}

async function installUpdate(version: string): Promise<void> {
  try {
    if (await updatesBridge?.install(version)) return;
  } catch {}
  toastManager.add({ type: "error", title: m(msg("Unable to restart to update")) });
}

export async function requestDesktopUpdateRestart(): Promise<void> {
  const update = asDownloaded(snapshot.state);
  if (update === null) return;
  const turns = appAtomRegistry.get(localRunningTurnCountAtom);
  if (turns > 0) {
    publish({ dialog: { kind: "restart", version: update.version, turns } });
    return;
  }
  await installUpdate(update.version);
}

export async function confirmDesktopUpdateRestart(version: string): Promise<void> {
  closeDesktopUpdateDialog();
  await installUpdate(version);
}

function showNotice(update: DownloadedDesktopUpdate): void {
  writeStorage(NOTICED_VERSION_KEY, update.version, NoticedVersion);
  publish({ noticeOpen: true });
  const target = toWhatsNewTarget(update);
  const close = () => toastManager.close(id);
  const id = toastManager.add({
    title: m(msg`yunoo ${{ version: update.version }} is ready`),
    description: m(msg("Restart to finish updating. Your threads stay where they are.")),
    timeout: 0,
    onClose: () => publish({ noticeOpen: false }),
    actionProps: {
      children: m(msg("Restart to update")),
      onClick: () => {
        close();
        void requestDesktopUpdateRestart();
      },
    },
    data: {
      actionLayout: "stacked-end",
      additionalActions: [
        {
          id: "whats-new",
          props: { children: m(msg("What's new")), onClick: () => openWhatsNew(target) },
        },
      ],
      secondaryActionProps: {
        children: m(msg("Later")),
        onClick: () => {
          close();
          toastManager.add({
            type: "info",
            title: m(msg("The update installs the next time you quit yunoo.")),
          });
        },
      },
      secondaryActionVariant: "ghost",
    },
  });
}

function announceInstalledUpdate(state: DesktopUpdateState): void {
  const record = readLocalStorageValue(DOWNLOADED_UPDATE_KEY, null, DownloadedRecord);
  if (!isInstalledUpdate(state, record)) return;
  try {
    removeLocalStorageItem(DOWNLOADED_UPDATE_KEY);
  } catch {}
  toastManager.add({
    type: "success",
    title: m(msg`Updated to yunoo ${{ version: record.version }}`),
    actionProps: {
      children: m(msg("What's new")),
      onClick: () => openWhatsNew(record),
    },
  });
}

/** Wires the main process's update state to the notice, the reminder and the dialogs. */
export function startDesktopUpdates(): () => void {
  const updates = window.desktopBridge?.updates;
  if (updates === undefined) return () => {};
  updatesBridge = updates;
  const apply = (state: DesktopUpdateState) => {
    const first = snapshot.state === null;
    publish({ state });
    if (first) announceInstalledUpdate(state);
    const update = asDownloaded(state);
    if (update === null) return;
    writeStorage(DOWNLOADED_UPDATE_KEY, toWhatsNewTarget(update), DownloadedRecord);
    if (shouldShowNotice(state, readNoticedVersion())) showNotice(update);
  };
  const unsubscribe = updates.onState(apply);
  void updates
    .getState()
    .then((state) => {
      if (snapshot.state === null) apply(state);
    })
    .catch(() => undefined);
  return unsubscribe;
}

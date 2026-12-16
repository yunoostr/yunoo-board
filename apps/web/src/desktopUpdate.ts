import type { DesktopUpdateState } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { msg, type M } from "gt-react";
import { useSyncExternalStore } from "react";

import { toastManager } from "./components/ui/toast";
import {
  asDownloaded,
  asManual,
  isInstalledUpdate,
  shouldShowNotice,
  shouldShowReminder,
  toWhatsNewTarget,
  type DownloadedDesktopUpdate,
  type ManualDesktopUpdate,
  type WhatsNewTarget,
} from "./desktopUpdate.logic";
import { writeTextToClipboard } from "./hooks/useCopyToClipboard";
import {
  readLocalStorageValue,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "./hooks/useLocalStorage";
import { m } from "./i18n/messages";
import { readLocalApi } from "./localApi";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { getDesktopUpdatesBridge } from "./state/desktopUpdates";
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

function openWhatsNew(target: WhatsNewTarget): void {
  publish({ dialog: { kind: "whats-new", target } });
}

async function installUpdate(version: string): Promise<void> {
  try {
    if (await getDesktopUpdatesBridge()?.install(version)) return;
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
    title: m(msg`Yunoo ${{ version: update.version }} is ready`),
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
            title: m(msg("The update installs the next time you quit Yunoo.")),
          });
        },
      },
      secondaryActionVariant: "ghost",
    },
  });
}

/** The notice and Settings › Updates share this text for an update the user installs. */
export function manualUpdateText(update: ManualDesktopUpdate, resolve: M) {
  const { manualInstall, version } = update;
  return {
    title: resolve(msg`Yunoo ${{ version }} is available`),
    description:
      manualInstall.kind === "deb"
        ? resolve(
            msg`Download the new package, then install it with: ${{ command: manualInstall.command }}`,
          )
        : resolve(
            msg(
              "Yunoo cannot replace this AppImage where it is. Download the new AppImage and replace this one with it.",
            ),
          ),
    download:
      manualInstall.kind === "deb"
        ? resolve(msg("Download .deb"))
        : resolve(msg("Download AppImage")),
  };
}

export function openManualUpdateDownload(update: ManualDesktopUpdate): void {
  void readLocalApi()
    ?.shell.openExternal(update.manualInstall.url)
    .catch(() => toastManager.add({ type: "error", title: m(msg("Unable to open link.")) }));
}

export function copyManualUpdateCommand(command: string): void {
  void writeTextToClipboard(command).then(
    () => toastManager.add({ type: "success", title: m(msg("Command copied")) }),
    () => toastManager.add({ type: "error", title: m(msg("Could not copy the command")) }),
  );
}

function showManualNotice(update: ManualDesktopUpdate): void {
  writeStorage(NOTICED_VERSION_KEY, update.version, NoticedVersion);
  const { manualInstall } = update;
  const text = manualUpdateText(update, m);
  const id = toastManager.add({
    title: text.title,
    description: text.description,
    timeout: 0,
    actionProps: { children: text.download, onClick: () => openManualUpdateDownload(update) },
    data: {
      actionLayout: "stacked-end",
      ...(manualInstall.kind === "deb"
        ? {
            additionalActions: [
              {
                id: "copy-command",
                props: {
                  children: m(msg("Copy command")),
                  onClick: () => copyManualUpdateCommand(manualInstall.command),
                },
              },
            ],
          }
        : {}),
      secondaryActionProps: {
        children: m(msg("Later")),
        onClick: () => toastManager.close(id),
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
    title: m(msg`Updated to Yunoo ${{ version: record.version }}`),
    actionProps: {
      children: m(msg("What's new")),
      onClick: () => openWhatsNew(record),
    },
  });
}

/** Takes each state the updater reports; the coordinator feeds it from the shared state hook. */
export function applyDesktopUpdateState(state: DesktopUpdateState): void {
  const first = snapshot.state === null;
  publish({ state });
  if (first) announceInstalledUpdate(state);
  const manual = asManual(state);
  if (manual !== null && manual.version !== readNoticedVersion()) showManualNotice(manual);
  const update = asDownloaded(state);
  if (update === null) return;
  writeStorage(DOWNLOADED_UPDATE_KEY, toWhatsNewTarget(update), DownloadedRecord);
  if (shouldShowNotice(state, readNoticedVersion())) showNotice(update);
}

import type { DesktopUpdateState } from "@yunoo/contracts";

export type DownloadedDesktopUpdate = Extract<DesktopUpdateState, { status: "downloaded" }>;

export interface WhatsNewTarget {
  readonly version: string;
  readonly releaseNotes: string | null;
  readonly releaseUrl: string;
}

export function asDownloaded(state: DesktopUpdateState | null): DownloadedDesktopUpdate | null {
  return state?.status === "downloaded" ? state : null;
}

/** The notice shows once per version: a version already noticed never brings it back. */
export function shouldShowNotice(
  state: DesktopUpdateState | null,
  noticedVersion: string | null,
): state is DownloadedDesktopUpdate {
  return state?.status === "downloaded" && state.version !== noticedVersion;
}

/** The reminder stands in once the notice is gone, until the update is installed. */
export function shouldShowReminder(
  state: DesktopUpdateState | null,
  noticedVersion: string | null,
  noticeOpen: boolean,
): state is DownloadedDesktopUpdate {
  return state?.status === "downloaded" && state.version === noticedVersion && !noticeOpen;
}

/** Empty notes leave only the GitHub link, so they read as absent. */
export function readableReleaseNotes(notes: string | null): string | null {
  const trimmed = notes?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

export function toWhatsNewTarget(update: DownloadedDesktopUpdate): WhatsNewTarget {
  return {
    version: update.version,
    releaseNotes: readableReleaseNotes(update.releaseNotes),
    releaseUrl: update.releaseUrl,
  };
}

/** After a restart, the update that was downloaded is the running version. */
export function isInstalledUpdate(
  state: DesktopUpdateState | null,
  record: WhatsNewTarget | null,
): record is WhatsNewTarget {
  return state !== null && record !== null && record.version === state.currentVersion;
}

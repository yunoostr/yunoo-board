import type {
  DesktopUpdateDisabledReason,
  DesktopUpdateManualInstall,
  DesktopUpdateState,
} from "@yunoo/contracts";

type Common = Pick<DesktopUpdateState, "currentVersion" | "lastCheckedAt" | "autoCheck">;

const common = (state: DesktopUpdateState): Common => ({
  currentVersion: state.currentVersion,
  lastCheckedAt: state.lastCheckedAt,
  autoCheck: state.autoCheck,
});

export const initialState = (
  currentVersion: string,
  autoCheck: boolean,
  disabledReason: DesktopUpdateDisabledReason | null,
): DesktopUpdateState =>
  disabledReason === null
    ? { currentVersion, lastCheckedAt: null, autoCheck, status: "idle" }
    : {
        currentVersion,
        lastCheckedAt: null,
        autoCheck,
        status: "disabled",
        reason: disabledReason,
      };

// A downloaded update stays installable until a newer one has downloaded: Squirrel.Mac keeps the
// staged update until it is handed the next one (electron-updater MacUpdater.quitAndInstall).
export const onCheckStart = (state: DesktopUpdateState): DesktopUpdateState =>
  state.status === "downloaded" ? state : { ...common(state), status: "checking" };

export const onCheckFinish = (state: DesktopUpdateState, checkedAt: string): DesktopUpdateState =>
  state.status === "checking"
    ? { ...common(state), lastCheckedAt: checkedAt, status: "idle" }
    : { ...state, lastCheckedAt: checkedAt };

export const onUpdateAvailable = (
  state: DesktopUpdateState,
  version: string,
  manualInstall?: DesktopUpdateManualInstall,
): DesktopUpdateState =>
  state.status === "downloaded"
    ? state
    : {
        ...common(state),
        status: "available",
        version,
        ...(manualInstall === undefined ? {} : { manualInstall }),
      };

export const onUpdateNotAvailable = (state: DesktopUpdateState): DesktopUpdateState =>
  state.status === "downloaded" ? state : { ...common(state), status: "idle" };

export const onDownloadProgress = (
  state: DesktopUpdateState,
  percent: number,
): DesktopUpdateState => {
  const wholePercent = Math.min(100, Math.max(0, Math.floor(percent)));
  if (state.status === "downloading" && state.percent === wholePercent) return state;
  return state.status === "available" || state.status === "downloading"
    ? { ...common(state), status: "downloading", version: state.version, percent: wholePercent }
    : state;
};

export interface DownloadedUpdate {
  readonly version: string;
  readonly releaseNotes: string | null;
  readonly releaseUrl: string;
}

export const onDownloaded = (
  state: DesktopUpdateState,
  update: DownloadedUpdate,
): DesktopUpdateState => ({ ...common(state), status: "downloaded", ...update });

export const onError = (state: DesktopUpdateState, message: string): DesktopUpdateState =>
  state.status === "downloaded" ? state : { ...common(state), status: "error", message };

export const withAutoCheck = (
  state: DesktopUpdateState,
  autoCheck: boolean,
): DesktopUpdateState => ({
  ...state,
  autoCheck,
});

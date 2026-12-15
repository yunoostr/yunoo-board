import type { DesktopUpdateState } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  asManual,
  isInstalledUpdate,
  readableReleaseNotes,
  shouldShowNotice,
  shouldShowReminder,
  toWhatsNewTarget,
  type DownloadedDesktopUpdate,
} from "./desktopUpdate.logic";

const common = { currentVersion: "0.3.0", lastCheckedAt: null, autoCheck: true } as const;
const downloaded: DownloadedDesktopUpdate = {
  ...common,
  status: "downloaded",
  version: "0.3.1",
  releaseNotes: "## What's Changed",
  releaseUrl: "https://github.com/yunoostr/yunoo-board/releases/tag/v0.3.1",
};

describe("desktop update notice", () => {
  it("stays silent until the download has finished", () => {
    const quiet: ReadonlyArray<DesktopUpdateState> = [
      { ...common, status: "idle" },
      { ...common, status: "checking" },
      { ...common, status: "available", version: "0.3.1" },
      { ...common, status: "downloading", version: "0.3.1", percent: 80 },
    ];
    for (const state of quiet) expect(shouldShowNotice(state, null)).toBe(false);
    expect(shouldShowNotice(null, null)).toBe(false);
    expect(shouldShowNotice(downloaded, null)).toBe(true);
  });

  it("shows once per version, then again for the next one", () => {
    expect(shouldShowNotice(downloaded, "0.3.1")).toBe(false);
    expect(shouldShowNotice({ ...downloaded, version: "0.3.2" }, "0.3.1")).toBe(true);
  });

  it("leaves a reminder only after the notice for that version is gone", () => {
    expect(shouldShowReminder(downloaded, null, false)).toBe(false);
    expect(shouldShowReminder(downloaded, "0.3.1", true)).toBe(false);
    expect(shouldShowReminder(downloaded, "0.3.1", false)).toBe(true);
    expect(shouldShowReminder({ ...common, status: "idle" }, "0.3.1", false)).toBe(false);
  });
});

describe("release notes", () => {
  it("treats empty or blank notes as absent", () => {
    expect(readableReleaseNotes(null)).toBeNull();
    expect(readableReleaseNotes("  \n ")).toBeNull();
    expect(readableReleaseNotes("- fixes")).toBe("- fixes");
  });

  it("builds the dialog target from the downloaded update", () => {
    expect(toWhatsNewTarget({ ...downloaded, releaseNotes: "" })).toEqual({
      version: "0.3.1",
      releaseNotes: null,
      releaseUrl: "https://github.com/yunoostr/yunoo-board/releases/tag/v0.3.1",
    });
  });
});

describe("after a restart", () => {
  const record = toWhatsNewTarget(
    downloaded as Extract<DesktopUpdateState, { status: "downloaded" }>,
  );

  it("announces the update only when the app now runs its version", () => {
    expect(isInstalledUpdate({ ...common, status: "idle" }, record)).toBe(false);
    expect(isInstalledUpdate({ ...common, currentVersion: "0.3.1", status: "idle" }, record)).toBe(
      true,
    );
    expect(isInstalledUpdate({ ...common, currentVersion: "0.3.1", status: "idle" }, null)).toBe(
      false,
    );
  });
});

describe("manual desktop update", () => {
  it("is an available update that carries a package to install by hand", () => {
    const deb = {
      kind: "deb",
      url: "https://github.com/yunoostr/yunoo-board/releases/download/v0.3.1/yunoo-0.3.1-amd64.deb",
      command: "sudo apt install ./yunoo-0.3.1-amd64.deb",
    } as const;
    expect(asManual({ ...common, status: "available", version: "0.3.1" })).toBeNull();
    expect(asManual(downloaded)).toBeNull();
    expect(
      asManual({ ...common, status: "available", version: "0.3.1", manualInstall: deb }),
    ).toMatchObject({ version: "0.3.1", manualInstall: deb });
  });
});

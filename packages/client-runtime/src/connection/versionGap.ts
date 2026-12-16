import { compareSemverVersions, parseSemver } from "@yunoo/shared/semver";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export const SERVER_UPDATE_COMMAND = "yunoo update";

export interface VersionGap {
  readonly side: "server" | "app";
  readonly serverVersion: string;
  readonly appVersion: string;
}

const normalize = (version: string | null | undefined): string | null => {
  const trimmed = version?.trim().replace(/\+.*$/, "");
  return trimmed ? trimmed : null;
};

/**
 * Names the side that is behind. Build metadata is ignored; a prerelease suffix counts,
 * so a release candidate is never hidden behind the same major.minor.patch.
 */
export function resolveVersionGap(
  serverVersion: string | null | undefined,
  appVersion: string | null | undefined,
): VersionGap | null {
  const server = normalize(serverVersion);
  const app = normalize(appVersion);
  if (server === null || app === null || server === app) return null;
  if (parseSemver(server) === null || parseSemver(app) === null) return null;
  const order = compareSemverVersions(server, app);
  if (order === 0) return null;
  return { side: order < 0 ? "server" : "app", serverVersion: server, appVersion: app };
}

export function versionGapText(
  gap: Pick<VersionGap, "serverVersion" | "appVersion">,
  resolve: M = mFallback,
): string {
  const { serverVersion, appVersion } = gap;
  return resolve(msg`Server on Yunoo ${{ serverVersion }}, this app is ${{ appVersion }}.`);
}

export const serverUpdateInstruction = (resolve: M = mFallback): string =>
  resolve(msg("Update it on that machine:"));

export const appUpdateInstruction = (resolve: M = mFallback): string =>
  resolve(msg("Update this app to connect."));

const DEV_APP_VERSION = "0.0.0";

/** A dev build reports 0.0.0, which is no version; a block that asks for a server update always blames the server. */
export function resolveConnectionVersionGap(input: {
  readonly serverVersion: string | null | undefined;
  readonly appVersion: string | null | undefined;
  readonly serverUpdateRequired: boolean;
}): VersionGap | null {
  const gap = resolveVersionGap(
    input.serverVersion,
    input.appVersion === DEV_APP_VERSION ? null : input.appVersion,
  );
  return gap !== null && input.serverUpdateRequired ? { ...gap, side: "server" } : gap;
}

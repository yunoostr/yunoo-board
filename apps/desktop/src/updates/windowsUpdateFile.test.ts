import { afterEach, assert, describe, it } from "@effect/vitest";
import {
  findFile,
  parseUpdateInfo,
  Provider,
  resolveFiles,
} from "electron-updater/out/providers/Provider.js";

const X64 = `  - url: yunoo-0.3.1-x64.exe
    sha512: x64exe
    size: 151000000
`;
const ARM64 = `  - url: yunoo-0.3.1-arm64.exe
    sha512: arm64exe
    size: 149000000
`;
// latest.yml as scripts/merge-update-manifests.ts writes it, in both file orders.
const mergedLatestYml = (files: string) =>
  `version: '0.3.1'\nfiles:\n${files}releaseDate: '2026-12-14T10:36:07.540Z'\n`;
const MERGED = [mergedLatestYml(X64 + ARM64), mergedLatestYml(ARM64 + X64)];

const RELEASES = "https://github.com/yunoostr/yunoo-board/releases";
// oxlint-disable-next-line yunoo/no-global-process-runtime -- findFile reads process.arch itself.
const realArch = process.arch;

const setArch = (arch: string) => Object.defineProperty(process, "arch", { value: arch });

// What NsisUpdater downloads: GitHubProvider.resolveFiles, then findFile(files, "exe").
const chooseInstaller = async (arch: string, latestYml: string) => {
  setArch(arch);
  const info = parseUpdateInfo(latestYml, "latest.yml", new URL(`${RELEASES}/latest`));
  const file = findFile(
    resolveFiles(
      info,
      new URL(RELEASES),
      (name) => `/yunoostr/yunoo-board/releases/download/v0.3.1/${name}`,
    ),
    "exe",
  );
  assert.isDefined(file);
  assert.isNotNull(file);
  return {
    installer: file.url.href,
    sha512: file.info.sha512,
    blockmaps: (await Provider.prototype.getBlockMapFiles(file.url, "0.3.0", "0.3.1")).map(
      (url) => url.href,
    ),
  };
};

describe("Windows update file", () => {
  afterEach(() => setArch(realArch));

  it("downloads the x64 installer and block maps in an x64 app", async () => {
    for (const latestYml of MERGED) {
      assert.deepStrictEqual(await chooseInstaller("x64", latestYml), {
        installer: `${RELEASES}/download/v0.3.1/yunoo-0.3.1-x64.exe`,
        sha512: "x64exe",
        blockmaps: [
          `${RELEASES}/download/v0.3.0/yunoo-0.3.0-x64.exe.blockmap`,
          `${RELEASES}/download/v0.3.1/yunoo-0.3.1-x64.exe.blockmap`,
        ],
      });
    }
  });

  it("downloads the arm64 installer and block maps in an arm64 app", async () => {
    for (const latestYml of MERGED) {
      assert.deepStrictEqual(await chooseInstaller("arm64", latestYml), {
        installer: `${RELEASES}/download/v0.3.1/yunoo-0.3.1-arm64.exe`,
        sha512: "arm64exe",
        blockmaps: [
          `${RELEASES}/download/v0.3.0/yunoo-0.3.0-arm64.exe.blockmap`,
          `${RELEASES}/download/v0.3.1/yunoo-0.3.1-arm64.exe.blockmap`,
        ],
      });
    }
  });
});

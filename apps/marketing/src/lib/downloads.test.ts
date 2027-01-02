import * as NodeVM from "node:vm";
import { expect, it } from "vite-plus/test";

import { installerAssets, installerUrl, viewFor, viewScript } from "./downloads";
import { RELEASES_URL } from "./releases";

const names = [
  "SHA256SUMS",
  "yunoo-0.2.0-amd64.deb",
  "yunoo-0.2.0-arm64.dmg",
  "yunoo-0.2.0-arm64.exe",
  "yunoo-0.2.0-darwin-arm64.tar.gz",
  "yunoo-0.2.0-linux-arm64.tar.gz",
  "yunoo-0.2.0-linux-x64.tar.gz",
  "yunoo-0.2.0-win32-arm64.zip",
  "yunoo-0.2.0-win32-x64.zip",
  "yunoo-0.2.0-x64.dmg",
  "yunoo-0.2.0-x64.exe",
  "yunoo-0.2.0-x86_64.AppImage",
];

it("picks the six installers by suffix and ignores CLI archives", () => {
  const assets = names.map((name) => ({ name, browser_download_url: `https://dl/${name}` }));
  const found = installerAssets({ tag_name: "v0.2.0", html_url: "", assets });
  expect(
    Object.fromEntries(Object.entries(found).map(([key, asset]) => [key, asset.name])),
  ).toEqual({
    "arm64.dmg": "yunoo-0.2.0-arm64.dmg",
    "x64.dmg": "yunoo-0.2.0-x64.dmg",
    "x64.exe": "yunoo-0.2.0-x64.exe",
    "arm64.exe": "yunoo-0.2.0-arm64.exe",
    "x86_64.AppImage": "yunoo-0.2.0-x86_64.AppImage",
    "amd64.deb": "yunoo-0.2.0-amd64.deb",
  });
});

it("finds the AppImage without a version, as releases from 0.3.0 name it", () => {
  const assets = ["yunoo-0.3.0-amd64.deb", "yunoo-x86_64.AppImage"].map((name) => ({
    name,
    browser_download_url: `https://dl/${name}`,
  }));
  const found = installerAssets({ tag_name: "v0.3.0", html_url: "", assets });
  expect(found["x86_64.AppImage"]?.name).toBe("yunoo-x86_64.AppImage");
  expect(found["amd64.deb"]?.name).toBe("yunoo-0.3.0-amd64.deb");
});

it("finds nothing in a release without installers", () => {
  expect(installerAssets({ tag_name: "v1", html_url: "", assets: [] })).toEqual({});
});

it.each([
  [{ os: "mac" }, "mac"],
  [{ os: "win" }, "win"],
  [{ os: "linux" }, "linux"],
  [{ os: "linux", arch: "arm64" }, "none"],
  [{ os: "ios" }, "none"],
  [{ os: "android" }, "none"],
  [null, "none"],
] as const)("view for %j is %s", (platform, view) => {
  expect(viewFor(platform as Parameters<typeof viewFor>[0])).toBe(view);
});

it("links an installer to its file, and to the releases page when the release lacks it", () => {
  const assets = { "x64.exe": { name: "y-x64.exe", browser_download_url: "https://dl/y-x64.exe" } };
  expect(installerUrl("x64.exe", assets)).toBe("https://dl/y-x64.exe");
  expect(installerUrl("arm64.exe", assets)).toBe(RELEASES_URL);
  expect(installerUrl(undefined, assets)).toBe(RELEASES_URL);
});

it.each([
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0, "mac"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5, "none"],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, "win"],
  ["Mozilla/5.0 (X11; Linux x86_64)", 0, "linux"],
  ["Mozilla/5.0 (X11; Linux aarch64)", 0, "none"],
  ["Mozilla/5.0 (Linux; Android 15)", 5, "none"],
])(
  "the script in the page head works on its own: %s, %i is %s",
  (userAgent, maxTouchPoints, os) => {
    const document = { documentElement: { dataset: { os: "" } } };
    NodeVM.runInNewContext(viewScript(), { document, navigator: { userAgent, maxTouchPoints } });
    expect(document.documentElement.dataset.os).toBe(os);
  },
);

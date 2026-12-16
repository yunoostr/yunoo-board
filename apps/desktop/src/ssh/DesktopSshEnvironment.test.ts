import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";

import type * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { resolveDesktopSshCliRunner } from "./DesktopSshEnvironment.ts";

const environment = (isPackaged: boolean) =>
  ({
    isPackaged,
    isDevelopment: !isPackaged,
    appVersion: "44.10.1",
    devRemoteYunooServerEntryPath: Option.none(),
  }) as DesktopEnvironment.DesktopEnvironment["Service"];

describe("resolveDesktopSshCliRunner", () => {
  it("pins a packaged app to its own version", () => {
    assert.deepEqual(resolveDesktopSshCliRunner(environment(true), {}), {
      archiveVersion: "44.10.1",
    });
  });

  it("lets a dev app use the installed yunoo instead of Electron's version", () => {
    assert.deepEqual(resolveDesktopSshCliRunner(environment(false), {}), {
      preferInstalled: true,
    });
  });

  it("lets a dev app pick a published version", () => {
    assert.deepEqual(
      resolveDesktopSshCliRunner(environment(false), { YUNOO_DEV_REMOTE_YUNOO_VERSION: "0.3.1" }),
      { preferInstalled: false, archiveVersion: "0.3.1" },
    );
  });
});

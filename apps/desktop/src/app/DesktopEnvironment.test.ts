// @effect-diagnostics nodeBuiltinImport:off - The symlink fixture needs the real file system.
import * as NodePathLayer from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Option from "effect/Option";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";

const defaultInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "0.0.22",
  appPath: "/Applications/yunoo.app/Contents/Resources/app.asar",
  isPackaged: false,
  resourcesPath: "/Applications/yunoo.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) =>
  DesktopEnvironment.layer({
    ...defaultInput,
    ...overrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePathLayer.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const makeEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) => DesktopEnvironment.DesktopEnvironment.pipe(Effect.provide(layerEnvironment(overrides, env)));

describe("DesktopEnvironment", () => {
  const appImageEnv = {
    APPIMAGE: "/home/ada/Applications/yunoo.AppImage",
    APPDIR: "/tmp/.mount_yunooAbC123",
  };
  const linux = { platform: "linux", resourcesPath: "/tmp/.mount_yunooAbC123/resources" } as const;

  it.effect("keeps APPIMAGE when the app runs from that AppImage", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment(linux, appImageEnv);
      assert.deepEqual(environment.appImagePath, Option.some(appImageEnv.APPIMAGE));
    }),
  );

  it.effect("keeps APPIMAGE when APPDIR is a symlink to the mount holding the resources", () =>
    Effect.gen(function* () {
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-appdir-"));
      const mount = NodePath.join(root, "real", ".mount_yunooAbC123");
      NodeFS.mkdirSync(NodePath.join(mount, "resources"), { recursive: true });
      NodeFS.symlinkSync(NodePath.join(root, "real"), NodePath.join(root, "link"));
      const environment = yield* makeEnvironment(
        { platform: "linux", resourcesPath: NodePath.join(mount, "resources") },
        {
          APPIMAGE: appImageEnv.APPIMAGE,
          APPDIR: NodePath.join(root, "link", ".mount_yunooAbC123"),
        },
      ).pipe(Effect.ensuring(Effect.sync(() => NodeFS.rmSync(root, { recursive: true }))));
      assert.deepEqual(environment.appImagePath, Option.some(appImageEnv.APPIMAGE));
    }),
  );

  it.effect.each([
    { label: "another AppImage", resourcesPath: "/opt/Yunoo/resources", env: appImageEnv },
    { label: "a sibling mount", resourcesPath: "/tmp/.mount_yunooAbC123x/r", env: appImageEnv },
    {
      label: "no APPDIR",
      resourcesPath: linux.resourcesPath,
      env: { APPIMAGE: appImageEnv.APPIMAGE },
    },
  ])("hides APPIMAGE inherited from $label", ({ resourcesPath, env }) =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({ platform: "linux", resourcesPath }, env);
      assert.isTrue(Option.isNone(environment.appImagePath));
    }),
  );

  it.effect("uses the packaged Windows server sidecar as the backend root", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({
        platform: "win32",
        isPackaged: true,
        appPath: "/install/resources/app.asar",
        resourcesPath: "/install/resources",
      });

      assert.equal(environment.appRoot, "/install/resources/app.asar");
      assert.equal(environment.serverRoot, "/install/resources/server.asar");
      assert.equal(
        environment.backendEntryPath,
        "/install/resources/server.asar/apps/server/dist/bin.mjs",
      );
      assert.equal(
        environment.clientAssetsDir,
        "/install/resources/server.asar/apps/server/dist/client",
      );
    }),
  );

  it.effect("keeps implicit development state separate from production state", () =>
    Effect.gen(function* () {
      const development = yield* makeEnvironment(
        {},
        { VITE_DEV_SERVER_URL: "http://localhost:5173" },
      );
      const production = yield* makeEnvironment();

      assert.equal(development.stateDir, "/Users/alice/.yunoo/dev");
      assert.equal(production.stateDir, "/Users/alice/.yunoo/userdata");
    }),
  );
});

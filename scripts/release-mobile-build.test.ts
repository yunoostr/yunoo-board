// @effect-diagnostics nodeBuiltinImport:off - Runs the real build script against a fake eas.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const marker = "build-mobile-ios-abc";
const earlier = "11111111-1111-1111-1111-111111111111";
const fresh = "22222222-2222-2222-2222-222222222222";

// `vp exec eas`: build:list prints FAKE_LIST, each build:view prints the next line of
// FAKE_VIEWS, and build prints a new build. `vp exec expo config` fails with FAKE_CONFIG_ERROR
// when it is set. Every call is logged to FAKE_LOG.
const fakeVp = `#!/usr/bin/env bash
set -euo pipefail
[[ $1 == exec ]] || exit 2
if [[ $2 == expo ]]; then
  echo "$3 APP_VARIANT=\${APP_VARIANT:-} YUNOO_IOS_SIGNED_BUILD=\${YUNOO_IOS_SIGNED_BUILD:-}" >> "$FAKE_LOG"
  [[ -z \${FAKE_CONFIG_ERROR:-} ]] || { echo "$FAKE_CONFIG_ERROR" >&2; exit 1; }
  echo '{}'
  exit 0
fi
[[ $2 == eas ]] || exit 2
shift 2
echo "$*" >> "$FAKE_LOG"
case $1 in
  build:list) echo "$FAKE_LIST" ;;
  build:view)
    status="$(head -n 1 "$FAKE_VIEWS")"
    sed -i.bak 1d "$FAKE_VIEWS"
    echo "{\\"id\\":\\"$2\\",\\"status\\":\\"$status\\"}" ;;
  build) echo '[{"id":"${fresh}"}]' ;;
  *) exit 3 ;;
esac
`;

type Build = { readonly id: string; readonly message: string; readonly status: string };

const runBuild = (
  builds: ReadonlyArray<Build>,
  views: ReadonlyArray<string> = [],
  configError = "",
) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-mobile-build-"));
  try {
    NodeFS.writeFileSync(NodePath.join(root, "vp"), fakeVp, { mode: 0o755 });
    NodeFS.writeFileSync(NodePath.join(root, "views"), views.map((view) => `${view}\n`).join(""));
    const log = NodePath.join(root, "log");
    const result = NodeChildProcess.spawnSync(
      NodePath.join(repoRoot, ".github/scripts/release-mobile-build.sh"),
      {
        cwd: NodePath.join(repoRoot, "apps/mobile"),
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${root}${NodePath.delimiter}${process.env.PATH ?? ""}`,
          PLATFORM: "ios",
          BUILD_MARKER: marker,
          POLL_SECONDS: "0",
          FAKE_LIST: JSON.stringify(builds),
          FAKE_VIEWS: NodePath.join(root, "views"),
          FAKE_LOG: log,
          FAKE_CONFIG_ERROR: configError,
        },
      },
    );
    if (configError === "") expect(result.status, result.stderr).toBe(0);
    const lines = NodeFS.readFileSync(log, "utf8").trim().split("\n");
    return {
      id: result.stdout.trim(),
      calls: lines.map((line) => line.split(" ")[0]),
      lines,
      status: result.status,
      stderr: result.stderr,
    };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

it("reuses a finished build that carries the marker", () => {
  const { id, calls } = runBuild([
    {
      id: "33333333-3333-3333-3333-333333333333",
      message: "build-mobile-ios-other",
      status: "FINISHED",
    },
    { id: earlier, message: marker, status: "FINISHED" },
  ]);
  expect(id).toBe(earlier);
  expect(calls).toEqual(["build:list"]);
});

it("waits for a build still running instead of starting another", () => {
  const { id, calls } = runBuild(
    [{ id: earlier, message: marker, status: "IN_QUEUE" }],
    ["IN_PROGRESS", "FINISHED"],
  );
  expect(id).toBe(earlier);
  expect(calls).toEqual(["build:list", "build:view", "build:view"]);
});

it("builds again when the build it waited for failed", () => {
  const { id, calls } = runBuild(
    [{ id: earlier, message: marker, status: "IN_PROGRESS" }],
    ["ERRORED"],
  );
  expect(id).toBe(fresh);
  expect(calls).toEqual(["build:list", "build:view", "config", "build"]);
});

it("builds when no build carries the marker, or only failed ones", () => {
  const { id, calls } = runBuild([{ id: earlier, message: marker, status: "CANCELED" }]);
  expect(id).toBe(fresh);
  expect(calls).toEqual(["build:list", "config", "build"]);
});

it("loads the app config with the testflight profile's env before building", () => {
  const { lines } = runBuild([]);
  expect(lines).toContain("config APP_VARIANT=production YUNOO_IOS_SIGNED_BUILD=1");
});

// eas-cli hides expo's error behind "expo config --json exited with non-zero code: 1".
it("shows expo's own error and starts no build when the app config throws", () => {
  const error = "YUNOO_APPLE_TEAM_ID must be an Apple Developer Team ID";
  const { status, stderr, calls } = runBuild([], [], error);
  expect(status).not.toBe(0);
  expect(stderr).toContain(error);
  expect(calls).toEqual(["build:list", "config"]);
});

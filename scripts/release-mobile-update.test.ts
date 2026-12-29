// @effect-diagnostics nodeBuiltinImport:off - Runs the real update script against a fake eas.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const group = "11111111-1111-1111-1111-111111111111";
const update = "22222222-2222-2222-2222-222222222222";

// `vp exec eas build:list` prints FAKE_BUILDS and every update command FAKE_RESULT;
// `vp exec expo config` holds FAKE_RUNTIME. Every call is logged to FAKE_LOG.
const fakeVp = `#!/usr/bin/env bash
set -euo pipefail
[[ $1 == exec ]] || exit 2
shift
echo "$*" >> "$FAKE_LOG"
case "$1 $2" in
  "expo config") echo "{\\"runtimeVersion\\":\\"$FAKE_RUNTIME\\"}" ;;
  "eas build:list") echo "$FAKE_BUILDS" ;;
  "eas update"*) echo "$FAKE_RESULT" ;;
  *) exit 3 ;;
esac
`;

const run = (env: Readonly<Record<string, string>>) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-mobile-update-"));
  try {
    NodeFS.writeFileSync(NodePath.join(root, "vp"), fakeVp, { mode: 0o755 });
    const log = NodePath.join(root, "log");
    NodeFS.writeFileSync(log, "");
    const result = NodeChildProcess.spawnSync(
      NodePath.join(repoRoot, ".github/scripts/release-mobile-update.sh"),
      {
        encoding: "utf8",
        env: {
          PATH: `${root}${NodePath.delimiter}${process.env.PATH ?? ""}`,
          PLATFORM: "ios",
          ACTION: "update",
          RUNTIME_VERSION: "native-1",
          MESSAGE: "v0.9.1 abc",
          FAKE_LOG: log,
          FAKE_BUILDS: `[{"id":"${update}"}]`,
          FAKE_RUNTIME: "native-1",
          FAKE_RESULT: JSON.stringify([
            { id: update, group, platform: "ios", runtimeVersion: "native-1" },
          ]),
          ...env,
        },
      },
    );
    const calls = NodeFS.readFileSync(log, "utf8").trim().split("\n");
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, calls };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

it("publishes the bundle already made and prints its ids", () => {
  const { calls, status, stdout } = run({});
  expect({ status, stdout }).toEqual({ status: 0, stdout: `${group} ${update}\n` });
  expect(calls.at(-1)).toBe(
    "eas update --channel production --platform ios --environment production --message v0.9.1 abc --input-dir dist --skip-bundler --non-interactive --json",
  );
});

it("publishes nothing when no store build can run the update", () => {
  const { calls, status, stderr } = run({ FAKE_BUILDS: "[]" });
  expect(status).toBe(1);
  expect(stderr).toContain("would reach no phone");
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain("--runtime-version native-1 --status finished");
});

it("publishes nothing when the app config names another runtime version", () => {
  const { calls, status } = run({ FAKE_RUNTIME: "native-2" });
  expect(status).toBe(1);
  expect(calls.some((call) => call.startsWith("eas update"))).toBe(false);
});

it("fails when EAS published for another runtime version, or nothing", () => {
  const other = JSON.stringify([
    { id: update, group, platform: "ios", runtimeVersion: "native-2" },
  ]);
  expect(run({ FAKE_RESULT: other }).stderr).toContain("no phone will take it");
  expect(run({ FAKE_RESULT: "[]" }).status).toBe(1);
});

it("takes an update back to the previous one, or to what the build holds", () => {
  // eas update:republish prints the raw update, with runtime.version.
  const raw = { id: update, group, platform: "ios", runtime: { version: "native-1" } };
  const previous = run({
    ACTION: "rollback",
    MESSAGE: "Take back v0.9.1",
    ROLLBACK_GROUP: group,
    FAKE_RESULT: JSON.stringify([raw]),
  });
  expect(previous).toMatchObject({ status: 0, stdout: `${group} ${update}\n` });
  expect(previous.calls).toEqual([
    `eas update:republish --group ${group} --platform ios --message Take back v0.9.1 --non-interactive --json`,
  ]);
  const embedded = run({ ACTION: "rollback", MESSAGE: "Take back v0.9.1" });
  expect(embedded.status).toBe(0);
  expect(embedded.calls).toEqual([
    "eas update:roll-back-to-embedded --channel production --runtime-version native-1 --platform ios --message Take back v0.9.1 --non-interactive --json",
  ]);
});

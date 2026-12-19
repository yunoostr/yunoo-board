// @effect-diagnostics nodeBuiltinImport:off - Runs the real reuse script against a fake gh.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const workflow = NodeFS.readFileSync(
  NodePath.join(repoRoot, ".github/workflows/release.yml"),
  "utf8",
);

// Run 100 is an earlier Release run on main. It holds every artifact except those matching
// FAKE_MISSING, and of the tested-* markers only those matching FAKE_TESTED.
const fakeGh = `#!/usr/bin/env bash
set -euo pipefail
[[ $1 == api && $3 == --jq ]] || exit 2
echo "$2" >> "$FAKE_LOG"
holds() { [[ ! $1 =~ $FAKE_MISSING ]] && { [[ $1 != tested-* ]] || [[ $1 =~ $FAKE_TESTED ]]; }; }
case $2 in
  */actions/runs/100) json='{"path":"'"$FAKE_WORKFLOW"'","event":"'"$FAKE_EVENT"'","head_sha":"abc"}' ;;
  */compare/abc...main) json='{"status":"ahead"}' ;;
  *'artifacts?name='*)
    name=\${2#*name=}
    json='{"artifacts":[]}'
    if holds "\${name%%&*}"; then json='{"artifacts":[{"expired":false,"workflow_run":{"id":100}}]}'; fi ;;
  *) exit 1 ;;
esac
jq -r "$4" <<< "$json"
`;

type Outputs = {
  readonly markers: Record<string, string>;
  readonly reuse: Record<string, string>;
  readonly tested: Record<string, { readonly marker: string; readonly skip?: true }>;
};

// Runs the script from `cwd`, whose .github/workflows/release.yml it hashes, on this commit.
const findReuse = (
  root: string,
  cwd: string,
  tested: string,
  missing = "^verify-win-arm64$",
  version = "1.2.3",
  workflowPath = ".github/workflows/release.yml",
  event = "push",
): Outputs => {
  const bin = NodePath.join(root, "bin");
  NodeFS.mkdirSync(bin, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(bin, "gh"), fakeGh, { mode: 0o755 });
  const output = NodePath.join(root, "output");
  NodeFS.rmSync(output, { force: true });
  const result = NodeChildProcess.spawnSync(
    NodePath.join(repoRoot, ".github/scripts/release-build-reuse.sh"),
    {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_DIR: gitDir,
        PATH: `${bin}${NodePath.delimiter}${process.env.PATH ?? ""}`,
        VERSION: version,
        GITHUB_REPOSITORY: "yunoostr/yunoo-board",
        GITHUB_RUN_ID: "200",
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: NodePath.join(root, "summary"),
        FAKE_LOG: NodePath.join(root, "gh.log"),
        FAKE_MISSING: missing,
        FAKE_TESTED: tested,
        FAKE_WORKFLOW: workflowPath,
        FAKE_EVENT: event,
        WORKFLOW: workflowPath,
      },
    },
  );
  expect(result.status, result.stderr).toBe(0);
  const lines = NodeFS.readFileSync(output, "utf8").trim().split("\n");
  const value = (name: string) =>
    JSON.parse(lines.find((line) => line.startsWith(`${name}=`))?.slice(name.length + 1) ?? "");
  return { markers: value("markers"), reuse: value("reuse"), tested: value("tested") };
};

const gitDir = NodeChildProcess.spawnSync("git", ["rev-parse", "--absolute-git-dir"], {
  cwd: repoRoot,
  encoding: "utf8",
}).stdout.trim();

const bashMajor = Number(
  NodeChildProcess.spawnSync("bash", ["-c", "echo ${BASH_VERSINFO[0]}"], {
    encoding: "utf8",
  }).stdout,
);

// The script needs bash 4 (associative arrays), which macOS's /bin/bash is not.
it.skipIf(bashMajor < 4)(
  "reuses builds from an earlier run and skips the tests that run already passed",
  () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-release-reuse-"));
    try {
      const first = findReuse(
        root,
        repoRoot,
        "^tested-(cli-linux-x64|desktop-win-x64|desktop-win-arm64)-",
      );
      const targets = Object.keys(first.markers).sort();
      expect(targets).toEqual([
        "cli-darwin-arm64",
        "cli-linux-arm64",
        "cli-linux-x64",
        "cli-win32-arm64",
        "cli-win32-x64",
        "desktop-linux-x64",
        "desktop-mac-arm64",
        "desktop-mac-x64",
        "desktop-win-arm64",
        "desktop-win-x64",
      ]);
      // win-arm64 lost its verification inputs, so it is built again even though it was tested.
      expect(first.reuse).toEqual(
        Object.fromEntries(
          targets.filter((target) => target !== "desktop-win-arm64").map((t) => [t, "100"]),
        ),
      );
      // macOS arm64 is tested in its build job; mac-x64 is not tested.
      expect(Object.keys(first.tested).sort()).toEqual([
        "cli-linux-arm64",
        "cli-linux-x64",
        "cli-win32-arm64",
        "cli-win32-x64",
        "desktop-linux-x64",
        "desktop-win-arm64",
        "desktop-win-x64",
      ]);
      for (const [target, { marker }] of Object.entries(first.tested)) {
        expect(marker).toMatch(new RegExp(`^tested-${target}-[0-9a-f]{64}$`));
      }
      const skipped = Object.keys(first.tested).filter((target) => first.tested[target]?.skip);
      expect(skipped).toEqual(["cli-linux-x64", "desktop-win-x64"]);

      // The smoke job's text changes: the archives are still copied, but tested again.
      const changed = NodePath.join(root, "changed");
      NodeFS.mkdirSync(NodePath.join(changed, ".github/workflows"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(changed, ".github/workflows/release.yml"),
        workflow.replace(
          "    name: Smoke ${{ matrix.key }}\n",
          "    name: Smoke ${{ matrix.key }}\n    # changed\n",
        ),
      );
      const held = skipped.map((target) => first.tested[target]?.marker).join("|");
      const second = findReuse(root, changed, `^(${held})$`);
      expect(second.markers).toEqual(first.markers);
      expect(second.reuse).toEqual(first.reuse);
      expect(second.tested["cli-linux-x64"]?.marker).not.toBe(
        first.tested["cli-linux-x64"]?.marker,
      );
      expect(second.tested["desktop-win-x64"]).toEqual(first.tested["desktop-win-x64"]);
      expect(Object.keys(second.tested).filter((t) => second.tested[t]?.skip)).toEqual([
        "desktop-win-x64",
      ]);

      // The owner's Mac skips the launch check and records no build marker for mac-arm64:
      // that build is made again, while the other macOS apps are still copied.
      const untested = findReuse(root, repoRoot, "^$", "^build-desktop-mac-arm64-");
      expect(untested.reuse["desktop-mac-arm64"]).toBeUndefined();
      expect(untested.reuse["desktop-mac-x64"]).toBe("100");
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);

const mobileWorkflow = ".github/workflows/release-mobile.yml";

it.skipIf(bashMajor < 4)(
  "keys each mobile platform on the full release version and reuses only what was submitted",
  () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-release-reuse-"));
    try {
      // Run 100 is an earlier Release mobile run, started by a Release run, whose Android
      // build failed, so only iOS recorded its marker.
      const beta = findReuse(
        root,
        repoRoot,
        "^$",
        "^build-mobile-android-",
        "0.9.0-beta.1",
        mobileWorkflow,
        "workflow_run",
      );
      expect(Object.keys(beta.markers).sort()).toEqual(["mobile-android", "mobile-ios"]);
      expect(beta.markers["mobile-ios"]).toMatch(/^build-mobile-ios-[0-9a-f]{64}$/);
      expect(beta.markers["mobile-android"]).toMatch(/^build-mobile-android-[0-9a-f]{64}$/);
      expect(beta.reuse).toEqual({ "mobile-ios": "100" });
      expect(beta.tested).toEqual({});
      expect(NodeFS.readFileSync(NodePath.join(root, "summary"), "utf8")).toContain(
        "| mobile-ios | already submitted by [run 100]",
      );

      // Both ship as store version 0.9.0, but the final release is another build.
      const final = findReuse(root, repoRoot, "^$", "^$", "0.9.0", mobileWorkflow, "workflow_run");
      expect(final.markers["mobile-ios"]).not.toBe(beta.markers["mobile-ios"]);
      expect(final.markers["mobile-android"]).not.toBe(beta.markers["mobile-android"]);

      // A run a pull request started is never reused.
      const other = findReuse(root, repoRoot, "^$", "^$", "0.9.0", mobileWorkflow, "pull_request");
      expect(other.reuse).toEqual({});
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);

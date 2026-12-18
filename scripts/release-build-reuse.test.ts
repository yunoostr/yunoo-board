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
  */actions/runs/100) json='{"path":".github/workflows/release.yml","event":"push","head_sha":"abc"}' ;;
  */compare/abc...main) json='{"status":"ahead"}' ;;
  *'artifacts?name='*)
    name=\${2#*name=}
    json='{"artifacts":[]}'
    if holds "\${name%%&*}"; then json='{"artifacts":[{"expired":false,"workflow_run":{"id":100}}]}'; fi ;;
  *) exit 1 ;;
esac
jq -r "$4" <<< "$json"
`;

const bashMajor = Number(
  NodeChildProcess.spawnSync("bash", ["-c", "echo ${BASH_VERSINFO[0]}"], {
    encoding: "utf8",
  }).stdout,
);

// The script needs bash 4 (associative arrays), which macOS's /bin/bash is not.
it.skipIf(bashMajor < 4)(
  "reuses builds from an earlier run and reports which were already tested",
  () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-release-reuse-"));
    try {
      const bin = NodePath.join(root, "bin");
      NodeFS.mkdirSync(bin);
      NodeFS.writeFileSync(NodePath.join(bin, "gh"), fakeGh, { mode: 0o755 });
      const output = NodePath.join(root, "output");
      const log = NodePath.join(root, "gh.log");
      const result = NodeChildProcess.spawnSync(".github/scripts/release-build-reuse.sh", {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bin}${NodePath.delimiter}${process.env.PATH ?? ""}`,
          VERSION: "1.2.3",
          GITHUB_REPOSITORY: "yunoostr/yunoo-board",
          GITHUB_RUN_ID: "200",
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: NodePath.join(root, "summary"),
          FAKE_LOG: log,
          FAKE_MISSING: "^verify-win-arm64$",
          FAKE_TESTED: "^tested-(cli-linux-x64|desktop-win-x64|desktop-win-arm64)-",
        },
      });
      expect(result.status, result.stderr).toBe(0);
      const outputs = Object.fromEntries(
        NodeFS.readFileSync(output, "utf8")
          .trim()
          .split("\n")
          .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
      );
      const markers: Record<string, string> = JSON.parse(outputs.markers ?? "");
      const targets = Object.keys(markers).sort();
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
      expect(JSON.parse(outputs.reuse ?? "")).toEqual(
        Object.fromEntries(
          targets.filter((target) => target !== "desktop-win-arm64").map((t) => [t, "100"]),
        ),
      );
      expect(JSON.parse(outputs.tested ?? "")).toEqual({
        "cli-linux-x64": true,
        "desktop-win-x64": true,
      });

      // The name each test job records must be the one the script looks up.
      const writeTestMarker = [
        ...workflow.matchAll(/- name: Write test marker\n(?:.*\n)*?\s+run: \|\n((?:\s{10}.*\n)+)/g),
      ].map((match) => match[1] ?? "");
      expect(writeTestMarker).toHaveLength(3);
      const asked = NodeFS.readFileSync(log, "utf8");
      for (const script of writeTestMarker) {
        const stepOutput = NodePath.join(root, "step-output");
        NodeFS.rmSync(stepOutput, { force: true });
        const step = NodeChildProcess.spawnSync("bash", ["-euo", "pipefail", "-c", script], {
          cwd: root,
          encoding: "utf8",
          env: {
            ...process.env,
            BUILD_MARKER: markers["cli-linux-x64"],
            GITHUB_OUTPUT: stepOutput,
          },
        });
        expect(step.status, step.stderr).toBe(0);
        const name = NodeFS.readFileSync(stepOutput, "utf8")
          .trim()
          .replace(/^name=/, "");
        expect(name).toMatch(/^tested-cli-linux-x64-[0-9a-f]{64}$/);
        expect(asked).toContain(`/actions/runs/100/artifacts?name=${name}\n`);
      }
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);

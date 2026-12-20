// @effect-diagnostics nodeBuiltinImport:off - Runs release-mobile.yml's tag check against a fake gh.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const workflow = NodeFS.readFileSync(
  NodePath.join(repoRoot, ".github/workflows/release-mobile.yml"),
  "utf8",
);

// The `run: |` block of the step, as GitHub hands it to bash.
const stepScript = (name: string): string => {
  const lines = workflow.split("\n");
  const start = lines.indexOf(`      - name: ${name}`);
  const run = lines.findIndex((line, index) => index > start && line === "        run: |");
  const body: Array<string> = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() !== "" && !line.startsWith("          ")) break;
    body.push(line.slice(10));
  }
  return body.join("\n");
};

// compare/<sha>...main answers FAKE_STATUS, as GitHub's API does for that commit.
const fakeGh = `#!/usr/bin/env bash
[[ $1 == api && $2 == */compare/*...main && $3 == --jq ]] || exit 2
echo "$FAKE_STATUS"
`;

const checkTag = (ref: string, raw: string, status = "ahead") => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-release-mobile-"));
  try {
    NodeFS.writeFileSync(NodePath.join(root, "gh"), fakeGh, { mode: 0o755 });
    NodeFS.writeFileSync(NodePath.join(root, "output"), "");
    const result = NodeChildProcess.spawnSync(
      "bash",
      ["-e", "-c", stepScript("Check the release tag")],
      {
        encoding: "utf8",
        env: {
          PATH: `${root}${NodePath.delimiter}${process.env.PATH ?? ""}`,
          GITHUB_OUTPUT: NodePath.join(root, "output"),
          GITHUB_REPOSITORY: "yunoostr/yunoo-board",
          GITHUB_REF: ref,
          GITHUB_SHA: "abc",
          RAW: raw,
          FAKE_STATUS: status,
        },
      },
    );
    return {
      status: result.status,
      stdout: result.stdout,
      output: NodeFS.readFileSync(NodePath.join(root, "output"), "utf8"),
    };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

it("goes on for a published release or a dispatch on its tag, on a commit of main", () => {
  expect(checkTag("refs/tags/v0.9.0", "v0.9.0")).toMatchObject({
    status: 0,
    output: "version=0.9.0\n",
  });
  expect(checkTag("refs/tags/v0.9.0-beta.1", "0.9.0-beta.1", "identical").status).toBe(0);
});

it("stops a run from a branch, another tag or a commit main does not hold", () => {
  const branch = checkTag("refs/heads/feature", "0.9.0");
  expect(branch.status).toBe(1);
  expect(branch.stdout).toContain("runs only on the tag v0.9.0, not on refs/heads/feature");
  expect(branch.output).toBe("");
  expect(checkTag("refs/tags/v0.8.0", "0.9.0").status).toBe(1);
  expect(checkTag("refs/tags/v0.9.0", "0.9.0", "diverged").stdout).toContain(
    "is not a commit of main",
  );
  expect(checkTag("refs/tags/v0.9.0", "0.9.0", "").status).toBe(1);
  expect(checkTag("refs/tags/vlatest", "latest").stdout).toContain("Invalid version");
});

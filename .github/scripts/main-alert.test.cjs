// node --test .github/scripts/main-alert.test.cjs
// The decisions are checked with JSON runs, and main-alert.sh with a fake `gh` that logs its calls:
// no GitHub run is needed.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { decide } = require("./main-alert.cjs");

const run = (conclusion, overrides = {}) => ({
  conclusion,
  status: "completed",
  event: "push",
  headBranch: "main",
  url: "https://github.com/yunoostr/yunoo-board/actions/runs/1",
  ...overrides,
});
const green = { CI: [run("success")], Release: [], "VPS install": [run("success")] };
const openIssue = (workflows) => ({
  number: 7,
  title: "main is red",
  body: `@yunoostr first\n\n<!-- main-alert: ${workflows.join(",")} -->`,
});

test("a red workflow opens the issue and mentions the owner", () => {
  const decision = decide({ ...green, CI: [run("failure")] }, null);
  assert.equal(decision.action, "open");
  assert.match(decision.body, /^@yunoostr /);
  assert.match(decision.body, /<!-- main-alert: CI -->/);
});

test("timed_out and startup_failure are red, cancelled is not", () => {
  assert.equal(decide({ ...green, CI: [run("timed_out")] }, null).action, "open");
  assert.equal(decide({ ...green, CI: [run("startup_failure")] }, null).action, "open");
  assert.equal(decide({ ...green, CI: [run("cancelled")] }, null).action, "none");
});

test("a cancelled run is skipped: the run before it decides", () => {
  assert.equal(decide({ ...green, CI: [run("cancelled"), run("failure")] }, null).action, "open");
  assert.equal(
    decide({ ...green, CI: [run("cancelled"), run("success")] }, openIssue(["CI"])).action,
    "close",
  );
});

test("an older green run cannot close the issue", () => {
  const state = { ...green, CI: [run("failure"), run("success")] };
  assert.equal(decide(state, openIssue(["CI"])).action, "none");
});

test("a failure whose event was lost is caught on the next pass", () => {
  // The event that woke this pass belongs to VPS install (green); CI went red unnoticed.
  const state = { ...green, CI: [run("failure")] };
  assert.equal(decide(state, null).action, "open");
  assert.equal(decide(state, openIssue(["Release"])).action, "update");
});

test("it comments only when the set of red workflows changes", () => {
  const both = { ...green, CI: [run("failure")], "VPS install": [run("failure")] };
  assert.equal(decide(both, openIssue(["CI", "VPS install"])).action, "none");
  const added = decide(both, openIssue(["CI"]));
  assert.equal(added.action, "update");
  assert.match(added.body, /<!-- main-alert: CI,VPS install -->/);
  assert.doesNotMatch(added.comment, /@yunoostr/);
  const cleared = decide({ ...green, CI: [run("failure")] }, openIssue(["CI", "VPS install"]));
  assert.equal(cleared.action, "update");
  assert.match(cleared.comment, /Green again: VPS install/);
});

test("the issue closes when nothing is red, and nothing happens without one", () => {
  assert.equal(decide(green, openIssue(["CI"])).action, "close");
  assert.equal(decide(green, null).action, "none");
});

test("Release counts on a v tag only; other workflows count on main only", () => {
  const tag = { ...green, Release: [run("failure", { headBranch: "v1.2.3" })] };
  assert.equal(decide(tag, null).action, "open");
  const branch = {
    ...green,
    Release: [run("failure", { headBranch: "yunoostr/x", event: "workflow_dispatch" })],
  };
  assert.equal(decide(branch, null).action, "none");
  assert.equal(
    decide({ ...green, CI: [run("failure", { headBranch: "v1.2.3" })] }, null).action,
    "none",
  );
  assert.equal(
    decide(
      { ...green, CI: [run("failure", { headBranch: "yunoostr/x", event: "pull_request" })] },
      null,
    ).action,
    "none",
  );
});

test("main-alert.sh finds the issue by author and title, and closes it when main is green", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-alert-"));
  try {
    const log = path.join(dir, "gh.log");
    const issues = JSON.stringify([
      { number: 3, title: "main is red but not exactly", body: "" },
      openIssue(["CI"]),
    ]);
    fs.writeFileSync(
      path.join(dir, "gh"),
      `#!/usr/bin/env bash
echo "$*" >> "${log}"
if [[ "$1 $2" == "run list" ]]; then echo '[${JSON.stringify(run("success"))}]'; fi
if [[ "$1 $2" == "issue list" ]]; then echo '${issues}'; fi
exit 0
`,
      { mode: 0o755 },
    );
    const result = spawnSync(path.join(__dirname, "main-alert.sh"), {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r" },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const calls = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.equal(calls.filter((call) => call.startsWith("run list ")).length, 3);
    assert.ok(
      calls.some(
        (call) => call.startsWith("issue list ") && call.includes("--author app/github-actions"),
      ),
    );
    assert.ok(calls.some((call) => call.startsWith("issue close 7 --repo o/r --comment ")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

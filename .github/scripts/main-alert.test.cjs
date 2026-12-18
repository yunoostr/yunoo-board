// node --test .github/scripts/main-alert.test.cjs
// The decisions are checked with JSON events, and main-alert.sh with a fake `gh` that logs its calls:
// no GitHub run is needed.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { decide } = require("./main-alert.cjs");

const run = (overrides) => ({
  name: "CI",
  conclusion: "failure",
  head_branch: "main",
  head_sha: "0123456789abcdef",
  event: "push",
  html_url: "https://github.com/yunoostr/yunoo-board/actions/runs/1",
  ...overrides,
});
const openIssue = (workflows) => ({
  number: 7,
  title: "main is red",
  body: `@yunoostr first\n\n<!-- main-alert: ${workflows.join(",")} -->`,
});

test("a failure on main opens the issue and mentions the owner", () => {
  const decision = decide(run(), null);
  assert.equal(decision.action, "open");
  assert.match(decision.body, /^@yunoostr /);
  assert.match(decision.body, /<!-- main-alert: CI -->/);
});

test("a failure with the issue open comments, and records a second workflow", () => {
  assert.deepEqual(decide(run(), openIssue(["CI"])).body, null);
  const decision = decide(run({ name: "VPS install" }), openIssue(["CI"]));
  assert.equal(decision.action, "comment");
  assert.match(decision.body, /<!-- main-alert: CI,VPS install -->/);
  assert.doesNotMatch(decision.comment, /@yunoostr/);
});

test("Release counts on a v tag, not on another branch", () => {
  assert.equal(decide(run({ name: "Release", head_branch: "v1.2.3" }), null).action, "open");
  assert.equal(
    decide(run({ name: "Release", head_branch: "yunoostr/x", event: "workflow_dispatch" }), null)
      .action,
    "none",
  );
  assert.equal(decide(run({ name: "CI", head_branch: "v1.2.3" }), null).action, "none");
});

test("branches, pull requests, cancelled runs and other workflows are ignored", () => {
  assert.equal(decide(run({ head_branch: "yunoostr/yb-1" }), null).action, "none");
  assert.equal(decide(run({ event: "pull_request" }), null).action, "none");
  assert.equal(decide(run({ conclusion: "cancelled" }), openIssue(["CI"])).action, "none");
  assert.equal(decide(run({ name: "Update rehearsal" }), null).action, "none");
});

test("a green run closes the issue only when no other workflow is red", () => {
  const closed = decide(run({ conclusion: "success" }), openIssue(["CI"]));
  assert.equal(closed.action, "close");
  const kept = decide(run({ conclusion: "success" }), openIssue(["CI", "Release"]));
  assert.equal(kept.action, "update");
  assert.match(kept.body, /<!-- main-alert: Release -->/);
  assert.equal(decide(run({ conclusion: "success" }), null).action, "none");
});

test("main-alert.sh calls gh once to open the issue for a failed run on main", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-alert-"));
  try {
    const log = path.join(dir, "gh.log");
    const event = path.join(dir, "event.json");
    fs.writeFileSync(event, JSON.stringify({ workflow_run: run() }));
    fs.writeFileSync(
      path.join(dir, "gh"),
      `#!/usr/bin/env bash\necho "$*" >> "${log}"\n[[ "$2" == list ]] && echo '[]'\nexit 0\n`,
      { mode: 0o755 },
    );
    const result = spawnSync(path.join(__dirname, "main-alert.sh"), {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_EVENT_PATH: event,
        GITHUB_REPOSITORY: "o/r",
      },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const calls = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.equal(calls.length, 2);
    assert.match(calls[0], /^issue list /);
    assert.match(calls[1], /^issue create --repo o\/r --title main is red --body-file /);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

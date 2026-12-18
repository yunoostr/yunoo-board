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

// A fake gh that reads its arguments: `run list` filters a fixture by --workflow, --branch,
// --event and --limit as GitHub does, and `issue list` shows the issue only for the author
// "github-actions[bot]". It logs every call.
const alertWith = (allRuns, { issue = openIssue(["CI"]) } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-alert-"));
  try {
    const log = path.join(dir, "gh.log");
    fs.writeFileSync(path.join(dir, "fixture.json"), JSON.stringify({ runs: allRuns, issue }));
    fs.writeFileSync(
      path.join(dir, "gh"),
      `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const { runs, issue } = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(dir, "fixture.json"))}, "utf8"));
if (args[0] === "run" && args[1] === "list") {
  const picked = runs
    .filter((run) => run.workflow === flag("--workflow"))
    .filter((run) => !flag("--branch") || run.headBranch === flag("--branch"))
    .filter((run) => !flag("--event") || run.event === flag("--event"))
    .slice(0, Number(flag("--limit") ?? 20));
  console.log(JSON.stringify(picked));
} else if (args[0] === "issue" && args[1] === "list") {
  console.log(JSON.stringify(flag("--author") === "github-actions[bot]" && issue ? [issue] : []));
}
`,
      { mode: 0o755 },
    );
    const result = spawnSync(path.join(__dirname, "main-alert.sh"), {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r" },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    return fs.readFileSync(log, "utf8").trim().split("\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const prRuns = Array.from({ length: 25 }, () =>
  run("success", { workflow: "ci.yml", event: "pull_request", headBranch: "yunoostr/x" }),
);
const mainRun = (conclusion) => run(conclusion, { workflow: "ci.yml" });
const writes = (calls) => calls.filter((call) => /^issue (close|edit|comment|create) /.test(call));

test("a window made only of pull request runs changes nothing and the issue stays open", () => {
  const calls = alertWith(prRuns);
  assert.deepEqual(writes(calls), []);
  assert.ok(calls.some((call) => call.startsWith("run list ") && call.includes("--branch main")));
  assert.ok(calls.some((call) => call.includes("release.yml") && call.includes("--event push")));
});

test("a workflow with no readable run stays red", () => {
  assert.equal(
    decide({ CI: [], Release: [], "VPS install": [] }, openIssue(["CI"])).action,
    "none",
  );
});

test("a red latest run on main keeps the issue open", () => {
  assert.deepEqual(writes(alertWith([...prRuns, mainRun("failure")])), []);
});

test("a newer green run on main closes the issue", () => {
  const calls = alertWith([...prRuns, mainRun("success"), mainRun("failure")]);
  assert.ok(calls.some((call) => call.startsWith("issue close 7 --repo o/r --comment ")));
});

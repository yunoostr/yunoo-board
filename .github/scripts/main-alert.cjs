// Decides what main-alert.yml does with a finished run of CI, Release or VPS install: open the
// "main is red" issue, add to it, or close it. Pure, so it is tested with JSON events.
// The open issue's body ends with a marker naming the workflows that are red; the issue closes
// when the last of them has a green run.
const WATCHED = ["CI", "Release", "VPS install"];
const TITLE = "main is red";
const OWNER = "@yunoostr";
const MARKER = /<!-- main-alert: ([^>]*) -->/;

// main, or a v* tag for Release (a tag run reports the tag as head_branch). A pull request from a
// fork's branch named main reports head_branch "main" too, so only push-like events count.
function onMain(run) {
  if (run.event === "pull_request" || run.event === "pull_request_target") return false;
  if (run.head_branch === "main") return true;
  return run.name === "Release" && run.event === "push" && /^v\d/.test(run.head_branch ?? "");
}

function red(issue) {
  const found = MARKER.exec(issue?.body ?? "");
  return found ? found[1].split(",").filter(Boolean) : [];
}

const bodyFor = (workflows, first) => `${first}\n\n<!-- main-alert: ${workflows.join(",")} -->`;

// run: the workflow_run payload. issue: the open issue titled TITLE, or null.
function decide(run, issue) {
  if (!WATCHED.includes(run.name) || !onMain(run)) return { action: "none" };
  const label = `${run.name} on \`${run.head_branch}\` (${run.head_sha.slice(0, 7)}): ${run.html_url}`;
  const before = red(issue);
  if (run.conclusion === "failure") {
    const workflows = [...new Set([...before, run.name])];
    if (!issue) {
      return {
        action: "open",
        title: TITLE,
        body: bodyFor(workflows, `${OWNER} ${label} failed.`),
      };
    }
    // Same workflow still red: only the comment, the body already names it.
    return {
      action: "comment",
      number: issue.number,
      comment: `${label} failed.`,
      body:
        workflows.length === before.length
          ? null
          : bodyFor(workflows, issue.body.replace(MARKER, "").trimEnd()),
    };
  }
  // Cancelled, skipped and other outcomes say nothing about main.
  if (run.conclusion !== "success" || !issue) return { action: "none" };
  const workflows = before.filter((name) => name !== run.name);
  if (workflows.length === 0) {
    return {
      action: "close",
      number: issue.number,
      comment: `${label} passed: main is green again.`,
    };
  }
  return {
    action: "update",
    number: issue.number,
    comment: `${label} passed. Still red: ${workflows.join(", ")}.`,
    body: bodyFor(workflows, issue.body.replace(MARKER, "").trimEnd()),
  };
}

module.exports = { decide, TITLE };

// node main-alert.cjs <event.json> <issues.json>: prints the decision.
if (require.main === module) {
  const fs = require("node:fs");
  const [eventPath, issuesPath] = process.argv.slice(2);
  const { workflow_run: run } = JSON.parse(fs.readFileSync(eventPath, "utf8"));
  const issues = JSON.parse(fs.readFileSync(issuesPath, "utf8"));
  const issue = issues.find((candidate) => candidate.title === TITLE) ?? null;
  process.stdout.write(JSON.stringify(decide(run, issue)));
}

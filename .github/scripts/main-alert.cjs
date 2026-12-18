// Decides what main-alert.yml does with the "main is red" issue: open, update or close it.
// It reads state, not the event: the latest finished run of each watched workflow on main (Release:
// on a v* tag) says which are red, so an older green run cannot close the issue and a lost event is
// caught on the next pass. The issue body ends with a marker naming the workflows last seen red.
const WATCHED = ["CI", "Release", "VPS install"];
const TITLE = "main is red";
const OWNER = "@yunoostr";
const MARKER = /<!-- main-alert: ([^>]*) -->/;
// A cancelled run says nothing about main. Anything else that did not succeed is red.
const RED = new Set(["failure", "timed_out", "startup_failure"]);

// runs: the workflow's runs on main, newest first, as `gh run list --json` prints them.
function latest(name, runs) {
  return (
    runs.find(
      (run) =>
        run.status === "completed" &&
        run.conclusion !== "cancelled" &&
        run.conclusion !== "skipped" &&
        run.event !== "pull_request" &&
        (name === "Release"
          ? run.event === "push" && /^v\d/.test(run.headBranch ?? "")
          : run.headBranch === "main"),
    ) ?? null
  );
}

const marked = (issue) => {
  const found = MARKER.exec(issue?.body ?? "");
  return found ? found[1].split(",").filter(Boolean) : [];
};
const withMarker = (text, workflows) => `${text}\n\n<!-- main-alert: ${workflows.join(",")} -->`;
const describe = (name, run) => `${name} (${run.url})`;

// runsByWorkflow: { [name]: runs, newest first }. issue: the open issue titled TITLE, or null.
function decide(runsByWorkflow, issue) {
  const before = marked(issue);
  const red = [];
  const links = [];
  for (const name of WATCHED) {
    const run = latest(name, runsByWorkflow[name] ?? []);
    if (run && RED.has(run.conclusion)) {
      red.push(name);
      links.push(describe(name, run));
    } else if (!run && before.includes(name)) {
      // No finished run to read: stay as it was rather than call it green.
      red.push(name);
      links.push(name);
    }
  }
  if (red.length === 0) {
    return issue
      ? {
          action: "close",
          number: issue.number,
          comment: "Every watched workflow is green on main again.",
        }
      : { action: "none" };
  }
  if (!issue) {
    return {
      action: "open",
      title: TITLE,
      body: withMarker(`${OWNER} Red on main: ${links.join(", ")}.`, red),
    };
  }
  // Comment only when the set of red workflows changes.
  if (red.length === before.length && red.every((name) => before.includes(name))) {
    return { action: "none" };
  }
  const cleared = before.filter((name) => !red.includes(name));
  return {
    action: "update",
    number: issue.number,
    comment:
      `Red on main: ${links.join(", ")}.` +
      (cleared.length ? ` Green again: ${cleared.join(", ")}.` : ""),
    body: withMarker(issue.body.replace(MARKER, "").trimEnd(), red),
  };
}

module.exports = { decide, latest, TITLE, WATCHED };

// node main-alert.cjs <issues.json> <runs.json>: prints the decision.
// issues.json: the open issues by github-actions. runs.json: { [workflow name]: runs }.
if (require.main === module) {
  const fs = require("node:fs");
  const [issuesPath, runsPath] = process.argv.slice(2);
  const issues = JSON.parse(fs.readFileSync(issuesPath, "utf8"));
  const runs = JSON.parse(fs.readFileSync(runsPath, "utf8"));
  const issue = issues.find((candidate) => candidate.title === TITLE) ?? null;
  process.stdout.write(JSON.stringify(decide(runs, issue)));
}

// A made-up GitHub for a staged server: one repository, its pull request, no issue. The server asks
// for it through a fake `gh`, which sends every API call to this process over a Unix socket, and git
// reaches the repository with a fake ssh: nothing leaves the computer.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const OWNER = "our-team";
const REPO = "app";
const REPOSITORY = `${OWNER}/${REPO}`;
const URL_OF_REPOSITORY = `https://github.com/${REPOSITORY}`;
const BRANCH = "charge-once";

const person = (login) => ({
  __typename: "User",
  id: `U_${login}`,
  login,
  name: login,
  avatarUrl: "",
});
const viewer = person("owner");
const page = (nodes) => ({
  totalCount: nodes.length,
  pageInfo: { hasNextPage: false, endCursor: null },
  nodes,
});

/** The lines the pull request changes, and its files as GitHub counts them. */
const PATCH = NodeFS.readFileSync(new URL("./stage-pull.patch", import.meta.url), "utf8");
const FILES = PATCH.split(/^diff --git /m)
  .slice(1)
  .map((section) => {
    const count = (sign) =>
      section.split("\n").filter((line) => line[0] === sign && !line.startsWith(sign.repeat(3)))
        .length;
    return {
      path: /^a\/(\S+)/.exec(section)[1],
      additions: count("+"),
      deletions: count("-"),
      changeType: section.includes("\nnew file mode ") ? "ADDED" : "MODIFIED",
      patch: section.slice(section.indexOf("\n@@") + 1),
    };
  });
const total = (files, key) => files.reduce((sum, file) => sum + file[key], 0);

const git = (cwd, ...args) =>
  NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** Every field the server's reads of a pull request select: each takes those it asked for. */
function pullRequestNode(pull, head) {
  const url = `${URL_OF_REPOSITORY}/pull/${pull.number}`;
  const checks = pull.checks.map((name) => ({
    __typename: "CheckRun",
    name,
    status: "COMPLETED",
    conclusion: "SUCCESS",
    startedAt: pull.openedAt,
    completedAt: pull.reviewedAt,
    detailsUrl: `${URL_OF_REPOSITORY}/actions/runs/1`,
    isRequired: false,
    checkSuite: {
      workflowRun: { event: "pull_request", runNumber: 1, workflow: { id: "W_1", name: "CI" } },
    },
  }));
  const review = {
    __typename: "PullRequestReview",
    id: "PRR_1",
    body: "",
    state: "APPROVED",
    submittedAt: pull.reviewedAt,
    lastEditedAt: null,
    url: `${url}#pullrequestreview-1`,
    isMinimized: false,
    authorAssociation: "MEMBER",
    author: person(pull.reviewer),
    commit: { oid: head },
    reactionGroups: [],
  };
  const commits = pull.commits.map((messageHeadline, index) => ({
    commit: {
      id: `C_${index}`,
      oid: index === pull.commits.length - 1 ? head : String(index).repeat(40),
      messageHeadline,
      committedDate: pull.openedAt,
      parents: { totalCount: 1 },
      authors: {
        nodes: [{ name: pull.author, email: null, avatarUrl: "", user: { login: pull.author } }],
      },
      statusCheckRollup: {
        state: "SUCCESS",
        contexts: {
          ...page(checks),
          checkRunCountsByState: [{ state: "SUCCESS", count: checks.length }],
          statusContextCountsByState: [],
        },
      },
    },
  }));
  return {
    __typename: "PullRequest",
    id: "PR_1",
    number: pull.number,
    title: pull.title,
    url,
    body: pull.body,
    state: "OPEN",
    isDraft: false,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    isMergeQueueEnabled: false,
    reviewDecision: "APPROVED",
    additions: total(FILES, "additions"),
    deletions: total(FILES, "deletions"),
    changedFiles: FILES.length,
    createdAt: pull.openedAt,
    updatedAt: pull.reviewedAt,
    mergedAt: null,
    mergeCommit: null,
    mergedBy: null,
    closedAt: null,
    headRefName: BRANCH,
    headRefOid: head,
    baseRefName: "main",
    isCrossRepository: false,
    maintainerCanModify: false,
    headRepositoryOwner: { __typename: "Organization", login: OWNER },
    headRepository: { nameWithOwner: REPOSITORY, viewerPermission: "ADMIN" },
    headRef: { id: "REF_1" },
    baseRef: { compare: { behindBy: 0 } },
    repository: { nameWithOwner: REPOSITORY },
    author: person(pull.author),
    autoMergeRequest: null,
    viewerCanUpdate: true,
    viewerDidAuthor: false,
    viewerCanUpdateBranch: false,
    reviewRequests: page([]),
    latestReviews: page([review]),
    reviews: page([review]),
    reviewThreads: page([]),
    reviewDismissals: page([]),
    comments: page([]),
    labels: page([]),
    reactionGroups: [],
    stack: null,
    stackEntry: null,
    commits: page(commits),
    files: page(
      FILES.map(({ path, additions, deletions, changeType }) => ({
        path,
        additions,
        deletions,
        changeType,
        viewerViewedState: "UNVIEWED",
      })),
    ),
  };
}

/**
 * Starts it for the server of `home`, run by the user of `userHome`. The project that will be made
 * in `workspace` has it as its origin from the start: the server reads that only once in a while.
 * `publish` then puts the project on it, with a `pull` request open.
 */
export async function serveGitHub({ home, userHome, workspace }) {
  let node = null;
  const bin = NodePath.join(home, "github-bin");
  NodeFS.mkdirSync(bin);
  // The server takes its PATH from the login shell.
  for (const profile of [".profile", ".bash_profile", ".zprofile"]) {
    NodeFS.writeFileSync(NodePath.join(userHome, profile), `export PATH="${bin}:$PATH"\n`);
  }
  const script = (name, body) => {
    const file = NodePath.join(bin, name);
    NodeFS.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  };
  const bare = NodePath.join(home, `${REPO}.git`);
  const ssh = script("staged-ssh", `exec git upload-pack "${bare}"`);
  NodeFS.mkdirSync(workspace, { recursive: true });
  git(workspace, "init", "--quiet", "--initial-branch=main");
  git(workspace, "remote", "add", "origin", `git@github.com:${REPOSITORY}.git`);
  git(workspace, "config", "core.sshCommand", `"${ssh}"`);
  // A path of a Unix socket has to stay short.
  const socket = NodePath.join(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "gh-")),
    "api.sock",
  );
  const account = {
    state: "success",
    active: true,
    host: "github.com",
    login: viewer.login,
    tokenSource: "keyring",
  };
  script(
    "gh",
    `case "$*" in
  "config get http_unix_socket"*) echo "${socket}" ;;
  "config get user"*) echo "${viewer.login}" ;;
  "auth token"*) echo "staged-token" ;;
  "auth status"*) echo '${JSON.stringify({ hosts: { "github.com": [account] } })}' ;;
  "--version"*) echo "gh version 2.80.0 (2025-09-23)" ;;
  *) exit 1 ;;
esac`,
  );

  const repository = () => ({
    mergeCommitAllowed: true,
    squashMergeAllowed: true,
    rebaseMergeAllowed: true,
    autoMergeAllowed: false,
    viewerPermission: "ADMIN",
    pullRequests: page(node === null ? [] : [node]),
    planningStatuses: page([]),
  });

  const log = (line) => NodeFS.appendFileSync(NodePath.join(home, "github.log"), `${line}\n`);

  /** A query names its parts, some with a prefix when the server sends several at once. */
  const answer = (query, variables) => {
    const data = {};
    for (const [, key, field] of query.matchAll(
      /[{}\s](?:(\w+)\s*:\s*)?(repository(?=\()|search(?=\()|viewer(?=\{)|nodes(?=\(ids))/g,
    )) {
      const name = key ?? field;
      if (name in data) continue;
      const prefix = /^_\d+_/.exec(name)?.[0] ?? "";
      const number = variables[`${prefix}number`];
      if (field === "repository") {
        data[name] = { ...repository(), pullRequest: number === node?.number ? node : null };
      } else if (field === "viewer") data[name] = { ...viewer, databaseId: 1 };
      else if (field === "nodes") data[name] = [];
      else {
        const asked = String(variables[`${prefix}q`] ?? "");
        data[name] = page(
          node !== null && asked.includes("is:pr") && asked.includes("is:open") ? [node] : [],
        );
      }
    }
    return data;
  };

  const rest = (path) => {
    if (path === "/user")
      return { login: viewer.login, id: 1, name: "Studio", avatar_url: "", type: "User" };
    const base = `/repos/${REPOSITORY}`;
    if (path === base) {
      return {
        id: 1,
        node_id: "R_1",
        name: REPO,
        full_name: REPOSITORY,
        private: false,
        default_branch: "main",
        html_url: URL_OF_REPOSITORY,
        owner: { login: OWNER, id: 2, type: "Organization" },
        permissions: { admin: true, maintain: true, push: true, triage: true, pull: true },
      };
    }
    if (path === `${base}/pulls/${node?.number}/files`) {
      return FILES.map((file) => ({
        filename: file.path,
        status: file.changeType.toLowerCase(),
        additions: file.additions,
        deletions: file.deletions,
        changes: file.additions + file.deletions,
        patch: file.patch,
      }));
    }
    if (path === `${base}/actions/runs`) return { total_count: 0, workflow_runs: [] };
    return undefined;
  };

  const server = NodeHttp.createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const { pathname } = new URL(request.url, "http://github.test");
    if (node !== null && pathname === `/repos/${REPOSITORY}/pulls/${node.number}`) {
      // The server reads it there for its changed lines only.
      log(`${request.method} ${request.url} -> patch`);
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end(PATCH);
      return;
    }
    let body;
    if (pathname === "/graphql") {
      const { query = "", variables } = JSON.parse(raw);
      body = { data: answer(query, variables ?? {}) };
      log(`graphql ${/\w+ \w+/.exec(query)?.[0]} -> ${Object.keys(body.data)}`);
    } else {
      body = request.method === "GET" ? rest(pathname) : undefined;
      log(`${request.method} ${request.url} -> ${body === undefined ? 404 : 200}`);
    }
    response.writeHead(body === undefined ? 404 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify(body ?? { message: "Not Found" }));
  });
  await new Promise((resolve) => server.listen(socket, resolve));
  return {
    publish: (pull) => {
      git(home, "clone", "--quiet", "--bare", workspace, bare);
      git(bare, "branch", BRANCH, "main");
      git(workspace, "fetch", "--quiet", "origin");
      git(workspace, "branch", "--quiet", "--set-upstream-to", "origin/main");
      if (pull) node = pullRequestNode(pull, git(bare, "rev-parse", BRANCH));
    },
  };
}

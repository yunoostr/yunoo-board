import { assert, it } from "@effect/vitest";
import type { ThreadPullRequestSnapshot } from "@yunoo/contracts";

import { pullRequestBlocker } from "./pullRequestReadiness.ts";

const ready: ThreadPullRequestSnapshot = {
  state: "open",
  title: "Cache the board",
  headBranch: "cache",
  baseBranch: "main",
  isDraft: false,
  updatedAt: "2026-12-10T08:30:00.000Z",
  syncedAt: "2026-12-10T08:31:00.000Z",
  checksState: "passing",
  mergeability: "mergeable",
  headSha: "head",
  approvedHeadSha: "head",
  unresolvedReviewThreads: 0,
};

it("is ready only when every rule passes", () => {
  assert.strictEqual(pullRequestBlocker(ready, false), null);
});

it("names the first rule a pull request fails", () => {
  const cases: ReadonlyArray<
    readonly [string, ThreadPullRequestSnapshot, ReturnType<typeof pullRequestBlocker>]
  > = [
    ["merged", { ...ready, state: "merged" }, "closed"],
    ["closed", { ...ready, state: "closed" }, "closed"],
    ["draft", { ...ready, isDraft: true }, "draft"],
    ["checks failing", { ...ready, checksState: "failing" }, "checks"],
    ["checks unknown", { ...ready, checksState: undefined }, "checks"],
    ["conflicting", { ...ready, mergeability: "conflicting" }, "conflict"],
    ["an open remark", { ...ready, unresolvedReviewThreads: 1 }, "remarks"],
    ["review threads unknown", { ...ready, unresolvedReviewThreads: undefined }, "remarks"],
    ["approved on an older commit", { ...ready, approvedHeadSha: "older" }, "review"],
    ["not approved", { ...ready, approvedHeadSha: null }, "review"],
    ["head unknown", { ...ready, headSha: undefined }, "review"],
    ["draft with failing checks", { ...ready, isDraft: true, checksState: "failing" }, "draft"],
  ];
  for (const [name, snapshot, blocker] of cases) {
    assert.strictEqual(pullRequestBlocker(snapshot, false), blocker, name);
  }
});

it("waits for every bot working on the pull request", () => {
  assert.strictEqual(pullRequestBlocker(ready, true), "bot-working");
});

it("takes a bot's approval in Yunoo on the head commit as a review", () => {
  const unapproved = { ...ready, approvedHeadSha: null };
  assert.strictEqual(pullRequestBlocker(unapproved, false, "head"), null);
  assert.strictEqual(pullRequestBlocker(unapproved, false, "older"), "review");
  assert.strictEqual(
    pullRequestBlocker({ ...unapproved, headSha: undefined }, false, "head"),
    "review",
  );
});

it("keeps a person's request for changes over a bot's approval", () => {
  const changes = { ...ready, approvedHeadSha: null, reviewDecision: "changes-requested" as const };
  assert.strictEqual(pullRequestBlocker(changes, false, "head"), "review");
});

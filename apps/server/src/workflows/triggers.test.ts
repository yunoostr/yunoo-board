import { assert, it } from "@effect/vitest";

import { daily, issuesOpened, pullRequestsOpened, triggerProblem } from "./triggers.ts";

it.each([
  ["no weekdays", daily("09:00", { weekdays: null as never }), daily("09:00")],
  [
    "a Set of weekdays",
    daily("09:00", { weekdays: new Set([1, 2]) as never }),
    daily("09:00", { weekdays: [1, 2] }),
  ],
  [
    "an issue's labels and search",
    issuesOpened({ project: "shop", labels: null as never, query: null as never }),
    issuesOpened({ project: "shop" }),
  ],
  [
    "a pull request's search",
    pullRequestsOpened({ project: "shop", query: null as never }),
    pullRequestsOpened({ project: "shop" }),
  ],
])("reads %s as a file may write it", (_what, written, meant) => {
  assert.isUndefined(triggerProblem(written));
  assert.deepStrictEqual(written, meant);
});

it("says to check what a trigger was given when it cannot be read", () => {
  const problem = triggerProblem(issuesOpened({ project: "shop", query: 12 as never }));
  assert.include(problem, "yunoo.issues.opened(…), and check what it is given");
});

it.each([0, false, "", "12", 5, { a: 1 }])(
  "refuses %j for weekdays, which is no list",
  (weekdays) => {
    assert.throws(
      () => daily("09:00", { weekdays: weekdays as never }),
      "daily's weekdays are a list of days",
    );
  },
);

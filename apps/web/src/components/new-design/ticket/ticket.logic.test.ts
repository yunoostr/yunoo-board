import { expect, it } from "vite-plus/test";

import { pullRequestAddressName, splitActor } from "./ticket.logic";

it("names a pull request by its repository and number, on every host's address", () => {
  expect(pullRequestAddressName("https://github.com/poterie/poterie-web/pull/42")).toEqual({
    repository: "poterie/poterie-web",
    number: "42",
  });
  expect(
    pullRequestAddressName("https://gitlab.com/poterie/site/web/-/merge_requests/7/diffs"),
  ).toEqual({ repository: "poterie/site/web", number: "7" });
  expect(pullRequestAddressName("https://bitbucket.org/poterie/web/pull-requests/3")).toEqual({
    repository: "poterie/web",
    number: "3",
  });
  expect(pullRequestAddressName("https://example.org/review/9")).toEqual({
    repository: "example.org/review/9",
    number: null,
  });
});

it("sets the actor apart only where the sentence starts with it", () => {
  expect(splitActor("Felix linked a pull request", "Felix")).toEqual([
    "Felix",
    " linked a pull request",
  ]);
  expect(splitActor("Moved by Felix", "Felix")).toEqual(["", "Moved by Felix"]);
});

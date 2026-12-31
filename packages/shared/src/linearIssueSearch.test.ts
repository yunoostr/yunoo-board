import { expect, it } from "vite-plus/test";

import { rankLinearIssue } from "./linearIssueSearch.ts";

const issue = { identifier: "ATL-12", title: "Réparer le four à céramique" };

it.each([
  ["", 0],
  ["12", 0],
  ["atl-12", 0],
  ["ATL-1", 1],
  ["1", 1],
  ["atl", 1],
  ["rep", 2],
  ["Ceram", 2],
  ["parer", 3],
  ["2", null],
  ["bakery", null],
])("ranks an issue for %j as %j", (query, rank) => {
  expect(rankLinearIssue(issue, query)).toBe(rank);
});

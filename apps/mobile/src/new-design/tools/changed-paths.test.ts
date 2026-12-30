import { expect, it } from "vite-plus/test";

import { changedPathsUnder } from "./changed-paths";

const files = ["package.json", "site/pages/courses.tsx"].map((path) => ({
  path,
  insertions: 1,
  deletions: 0,
}));

it("names the changed files from the folder the list shows", () => {
  const tree = { rootPath: "/work/pottery", files };
  expect([...changedPathsUnder("/work/pottery", tree)]).toEqual([
    "package.json",
    "site/pages/courses.tsx",
  ]);
  expect([...changedPathsUnder("/work/pottery/site/", tree)]).toEqual(["pages/courses.tsx"]);
  expect(changedPathsUnder("/work/pottery", null).size).toBe(0);
  expect(changedPathsUnder(null, tree).size).toBe(0);
});

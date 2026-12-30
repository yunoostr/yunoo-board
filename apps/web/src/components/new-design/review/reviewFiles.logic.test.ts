import { expect, it } from "vite-plus/test";

import { reviewFolders } from "./reviewFiles.logic";

it("gathers a folder's files even when the diff scatters them", () => {
  const paths = ["src/pages/a.tsx", "README.md", "src/pages/deep/b.tsx", "src/pages/c.tsx"];
  const folders = reviewFolders(paths.map((path) => ({ path, status: "modified" })));
  expect(folders.map(({ path, files }) => [path, files.map((file) => file.name)])).toEqual([
    ["src/pages", ["a.tsx", "c.tsx"]],
    ["", ["README.md"]],
    ["src/pages/deep", ["b.tsx"]],
  ]);
});

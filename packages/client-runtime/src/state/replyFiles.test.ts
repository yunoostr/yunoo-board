import { expect, it } from "vite-plus/test";

import { locateReplyFile } from "./replyFiles.ts";

const cwd = "/work/shop";

/** A host with these files, where a search answers for the folder it was asked about. */
const makeHost = (files: ReadonlyArray<string>, folders: ReadonlyArray<string> = []) => ({
  otherProjectRoots: ["/work/site"],
  agentDirectories: () => ["/work/shop/apps/server", "/tmp/build"],
  readKinds: async (paths: ReadonlyArray<string>) =>
    paths.map((path) =>
      files.includes(path)
        ? ("file" as const)
        : folders.includes(path)
          ? ("directory" as const)
          : null,
    ),
  searchEntries: async ({ cwd: root }: { readonly cwd: string }) =>
    files
      .filter((path) => path.startsWith(`${root}/`))
      .map((path) => ({ path: path.slice(root.length + 1), kind: "file" as const })),
});

const written = (relativePath: string) => ({ cwd, path: `${cwd}/${relativePath}`, relativePath });

it.each([
  [
    "in the package the agent wrote the path from",
    makeHost(["/work/shop/apps/server/cloud/http.ts"]),
    { kind: "found", path: "/work/shop/apps/server/cloud/http.ts" },
  ],
  [
    "in the folder the agent worked in, when two files match",
    makeHost(["/work/shop/apps/server/cloud/http.ts", "/work/shop/apps/web/cloud/http.ts"]),
    { kind: "found", path: "/work/shop/apps/server/cloud/http.ts" },
  ],
  ["in another project", makeHost(["/work/site/cloud/http.ts"]), { kind: "link" }],
  ["outside every project", makeHost(["/tmp/build/cloud/http.ts"]), { kind: "link" }],
  ["a folder", makeHost([], ["/work/shop/cloud/http.ts"]), { kind: "link" }],
  ["nowhere", makeHost(["/work/shop/http.ts"]), { kind: "missing" }],
])("locates a file that is not at the path as written: %s", async (_name, host, expected) => {
  expect(await locateReplyFile(written("cloud/http.ts"), host)).toEqual(expected);
});

it("does not call a file missing when the search fails", async () => {
  const host = { ...makeHost([]), searchEntries: () => Promise.reject(new Error("disconnected")) };
  await expect(locateReplyFile(written("cloud/http.ts"), host)).rejects.toThrow("disconnected");
});

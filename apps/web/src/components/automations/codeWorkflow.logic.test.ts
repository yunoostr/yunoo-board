import { expect, it } from "vite-plus/test";

import { fileDefining, readCodeWorkflowSearch } from "./codeWorkflow.logic";

it("reads what the page shows from its address, and clears what it cannot read", () => {
  expect(
    readCodeWorkflowSearch({
      workflow: "release",
      run: "r1",
      history: "true",
      pane: [{ thread: "t1" }],
    }),
  ).toMatchObject({ workflow: "release", run: "r1", history: true, pane: [{ thread: "t1" }] });
  const cleared = readCodeWorkflowSearch({
    workflow: 3,
    run: " ",
    file: "x".repeat(600),
    files: 1,
  });
  expect(Object.values(cleared).every((value) => value === undefined)).toBe(true);
  // Set all the same: the router keeps what is left out.
  expect(Object.keys(cleared)).toEqual(
    expect.arrayContaining(["workflow", "run", "history", "file", "files", "pane"]),
  );
});

it("finds the file of a workflow by its whole name", () => {
  const files = [
    { name: "a.ts", workflows: ["release-notes@2"] },
    { name: "b.ts", workflows: ["digest@1", "release@12"] },
  ];
  expect(fileDefining(files, "release")).toBe("b.ts");
  expect(fileDefining(files, "notes")).toBeUndefined();
});

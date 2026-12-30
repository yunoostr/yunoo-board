import type { ThreadStructure } from "@yunoo/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { changedFiles, taskProgress } from "./thread-details";

const clean = {
  hasWorkingTreeChanges: false,
  workingTree: { files: [], insertions: 0, deletions: 0 },
};
const pullRequest = { changedFiles: 6, additions: 254, deletions: 29 };

describe("changedFiles", () => {
  it("shows what is not committed before what the pull request holds", () => {
    const git = {
      hasWorkingTreeChanges: true,
      // The status that comes without its files still counts them.
      workingTree: { files: [], fileCount: 2, insertions: 12, deletions: 3 },
    };
    expect(changedFiles(git, pullRequest)).toEqual({ files: 2, additions: 12, deletions: 3 });
    expect(changedFiles(clean, pullRequest)).toEqual({ files: 6, additions: 254, deletions: 29 });
  });

  it("falls back to the lines of the branch, and says nothing without any", () => {
    const branchChanges = { baseRef: "main", insertions: 40, deletions: 1 };
    expect(changedFiles({ ...clean, branchChanges }, null)).toEqual({
      files: null,
      additions: 40,
      deletions: 1,
    });
    expect(changedFiles(clean, null)).toBeNull();
    expect(changedFiles(null, null)).toBeNull();
  });
});

describe("taskProgress", () => {
  it("counts the steps done in the list of the latest run", () => {
    const list = (runId: string, statuses: ReadonlyArray<string>) => ({
      kind: "todo_list",
      runId,
      status: "active",
      steps: statuses.map((status, index) => ({ id: `${runId}-${index}`, text: "Step", status })),
    });
    const thread = {
      runs: [
        { id: "first", ordinal: 1 },
        { id: "second", ordinal: 2 },
      ],
      plans: [list("second", ["completed", "completed", "running"]), list("first", ["pending"])],
    } as object as ThreadStructure;
    expect(taskProgress(thread)).toEqual({ done: 2, total: 3 });
    expect(taskProgress(null)).toBeNull();
  });
});

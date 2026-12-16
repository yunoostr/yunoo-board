import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId } from "@yunoo/contracts";

import { YUNOO_SOURCE, issueListPreferences } from "./issueListPreferences";
import { issueListTargets } from "./issuesSearch.logic";

describe("issueListTargets", () => {
  it("leaves hidden projects out and skips an environment with every project hidden", () => {
    const laptop = EnvironmentId.make("laptop");
    const vps = EnvironmentId.make("vps");
    const projects = [
      { environmentId: laptop, id: ProjectId.make("web") },
      { environmentId: laptop, id: ProjectId.make("api") },
      { environmentId: vps, id: ProjectId.make("docs") },
    ];
    const input = { state: "open" } as const;
    const hidden = [
      [laptop, ProjectId.make("api")],
      [laptop, ProjectId.make("removed")],
      [vps, ProjectId.make("docs")],
    ] as const;
    expect(issueListTargets([laptop, vps], projects, hidden, input)).toEqual([
      { environmentId: laptop, input: { state: "open", excludeProjectIds: ["api"] } },
    ]);
    // Before the project list loads, the saved choice still leaves its projects out.
    expect(issueListTargets([laptop, vps], [], hidden, input)).toEqual([
      { environmentId: laptop, input: { state: "open", excludeProjectIds: ["api", "removed"] } },
      { environmentId: vps, input: { state: "open", excludeProjectIds: ["docs"] } },
    ]);
    expect(issueListTargets([laptop, vps], projects, undefined, input)).toEqual([
      { environmentId: laptop, input },
      { environmentId: vps, input },
    ]);
  });
});

describe("issueListPreferences", () => {
  it("does not remember the Yunoo source, which would turn every later tracker link into the Yunoo list", () => {
    const base = { who: "all", status: "open" } as const;
    expect(issueListPreferences({ ...base, host: YUNOO_SOURCE })).toEqual(base);
    expect(issueListPreferences({ ...base, host: "github.com" })).toEqual({
      ...base,
      host: "github.com",
    });
  });
});

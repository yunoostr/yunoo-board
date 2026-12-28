import { expect, it } from "vite-plus/test";

import { readWorkflowsSearch, workflowsRedirect } from "./workflowsRedirect.logic";

const to = (raw: Record<string, unknown>, environmentId: string | null = "mac") =>
  workflowsRedirect(readWorkflowsSearch(raw), environmentId);

it("leads each address of the old page to where what it showed is now", () => {
  expect(to({})).toEqual({ to: "/automations" });
  expect(to({ view: "queue" })).toEqual({ to: "/inbox" });
  expect(to({ definitions: true })).toEqual({
    to: "code",
    environmentId: "mac",
    search: { files: true },
  });
  expect(to({ definitions: "true", file: "release.ts", run: "r1" })).toMatchObject({
    search: { files: true, file: "release.ts" },
  });
  expect(to({ view: "queue", run: "r1", pane: "all" })).toMatchObject({
    to: "code",
    search: { run: "r1" },
  });
});

it("leads to the automations when no machine is known for a run or a file", () => {
  expect(to({ run: "r1" }, null)).toEqual({ to: "/automations" });
  expect(to({ file: 3, run: " " })).toEqual({ to: "/automations" });
});

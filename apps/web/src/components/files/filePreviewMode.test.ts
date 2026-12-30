import { ProjectReadFileError } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { filePreviewReadErrorMessage } from "./filePreviewMode";

it("says why a file of the protected bots' can't be read once protection is off", () => {
  const failed = {
    cwd: "/var/lib/yunoo-bots/work/p1-tasks/t1",
    relativePath: "src/a.ts",
    failure: "operation_failed",
    operation: "open",
  } as const;
  const closed = new ProjectReadFileError({ ...failed, botsFolder: true });
  // An older client shows the error's own message.
  expect(closed.message).toContain("protection is off or incomplete");
  expect(filePreviewReadErrorMessage(closed)).toBe(closed.message);
  expect(filePreviewReadErrorMessage(new ProjectReadFileError(failed))).toContain(
    "could not be accessed or read",
  );
});

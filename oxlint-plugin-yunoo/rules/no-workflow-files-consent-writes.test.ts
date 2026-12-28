import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("yunoo/no-workflow-files-consent-writes");

describe("yunoo/no-workflow-files-consent-writes", () => {
  rule.valid(
    "allows reading the consent",
    `import * as WorkflowFilesConsent from "../workflows/WorkflowFilesConsent.ts";
     export const consent = WorkflowFilesConsent.WorkflowFilesConsent;`,
  );

  rule.invalid(
    "reports an MCP toolkit importing the write side",
    `import * as WorkflowFilesConsentWrites from "../../../workflows/WorkflowFilesConsentWrites.ts";
     export const writes = WorkflowFilesConsentWrites.WorkflowFilesConsentWrites;`,
  );

  rule.invalid(
    "reports a dynamic import",
    `export const load = () => import("./workflows/WorkflowFilesConsentWrites.ts");`,
  );
});

import type { EnvironmentIssueEntry } from "@yunoo/client-runtime/issue-list";

export type IssueRowTarget = Pick<
  EnvironmentIssueEntry,
  "environmentId" | "projectId" | "tracker" | "host" | "scope" | "key" | "url"
>;

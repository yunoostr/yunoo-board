import {
  OrchestratorMcpFailure,
  ProjectId,
  YunooIssue,
  YunooIssueActivity,
  YunooIssueComment,
  YunooIssuePriority,
  YunooIssueStatus,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as YunooIssues from "../../../issues/YunooIssues.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const YunooIssuesTool = Tool.make("yunoo_issues", {
  description:
    'Work on the issues of your projects kept in yunoo (not the repository\'s GitHub or Linear issues). "list" lists them, "get" reads one with its comments and activity, "create" opens one in this thread\'s project unless projectId is given, "comment" adds a comment, "set_status" moves it. Name an issue by its identifier, as YUN-12.',
  parameters: Schema.Struct({
    action: Schema.Literals(["list", "get", "create", "comment", "set_status"]),
    issue: Schema.optionalKey(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)).annotate({
        description: "For get, comment and set_status: the identifier, as YUN-12.",
      }),
    ),
    projectId: Schema.optionalKey(ProjectId),
    status: Schema.optionalKey(
      YunooIssueStatus.annotate({
        description: "For set_status, create, or to filter list.",
      }),
    ),
    title: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300))),
    description: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(100_000)).annotate({ description: "Markdown." }),
    ),
    priority: Schema.optionalKey(YunooIssuePriority),
    labels: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isMaxLength(64)))),
    body: Schema.optionalKey(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)).annotate({
        description: "The comment, in Markdown.",
      }),
    ),
  }),
  success: Schema.Struct({
    issues: Schema.optionalKey(Schema.Array(YunooIssue)),
    issue: Schema.optionalKey(YunooIssue),
    comments: Schema.optionalKey(Schema.Array(YunooIssueComment)),
    activity: Schema.optionalKey(Schema.Array(YunooIssueActivity)),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    YunooIssues.YunooIssues,
  ],
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThread);

export const YunooIssuesToolkit = Toolkit.make(YunooIssuesTool);

import {
  AutomationGraph,
  AutomationHistoryResult,
  AutomationId,
  AutomationTryResult,
  OrchestratorMcpFailure,
  ProjectId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as AutomationProposals from "../../../automations/AutomationProposals.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const text = (description: string) => Schema.optionalKey(Schema.String.annotate({ description }));

/** What others wrote, with a note that says so. */
const outside = <Data extends Schema.Top>(data: Data) =>
  Schema.Struct({ note: Schema.String, data });
const Problems = Schema.Array(Schema.Struct({ step: Schema.String, message: Schema.String }));
const ReadAutomation = Schema.Struct({
  id: AutomationId,
  name: Schema.String,
  isNew: Schema.Boolean,
  enabled: Schema.Boolean,
  graph: AutomationGraph,
  problems: Problems,
  published: Schema.NullOr(AutomationGraph),
  proposal: Schema.NullOr(
    Schema.Struct({
      message: Schema.NullOr(Schema.String),
      isStale: Schema.Boolean,
      updatedAt: Schema.String,
      lastTry: Schema.NullOr(
        Schema.Struct({ at: Schema.String, result: outside(AutomationTryResult) }),
      ),
    }),
  ),
  takenBy: Schema.NullOr(Schema.String),
  decided: Schema.NullOr(Schema.Struct({ outcome: Schema.String, at: Schema.String })),
});

const AutomationsTool = Tool.make("yunoo_automations", {
  description: `Prepare the owner's automations: what starts one, then linked steps (bot, issue, pull request, condition, approval…). You only propose: what runs and the owner's draft stay as they are. Only the owner applies, publishes, turns on, resumes, runs or deletes, in the app. Work in this order: "formats" (first without \`type\`, then each \`type\` you use, and \`project\` for its states and labels), "create" with a \`name\` or "change" an existing one, "try" it, fix the problems left, then tell the owner. "list", "read" and "history" show what is there. "start_over" drops your proposal for one. "pause" stops its starts.`,
  parameters: Schema.Struct({
    // Any text, so that asking to publish or turn on is told who does it.
    action: Schema.String.annotate({
      description:
        "list, read, formats, create, change, start_over, try, history or pause. All but list, formats and create need `automation`.",
    }),
    automation: Schema.optionalKey(AutomationId.annotate({ description: "Its id." })),
    name: Schema.optionalKey(Schema.String),
    changes: Schema.optionalKey(
      Schema.Array(Schema.Record(Schema.String, Schema.Json)).annotate({
        description: `For change and create, ${AutomationProposals.CHANGES_AT_ONCE} at most, made in order, all or none. One key each: {"start": {"type", …}}, {"step": {"id", "type", "title", …}} (adds it, or sets only the fields given; null removes one), {"removeStep": id}, {"link": {"from", "to", "branch"?}} ("trigger" is the start), {"unlink": …}, {"whileRunning": …}, {"rename": …}, {"message": what the owner reads with it}.`,
      }),
    ),
    type: text("For formats: a type of start or step."),
    project: Schema.optionalKey(ProjectId),
    item: text(
      "For try: the address of the issue or pull request to try on; the newest without it.",
    ),
    before: text("For history: `next` of the page before."),
  }),
  success: Schema.Struct({
    automations: Schema.optionalKey(Schema.Array(Schema.Json)),
    automation: Schema.optionalKey(ReadAutomation),
    formats: Schema.optionalKey(Schema.Json),
    id: Schema.optionalKey(AutomationId),
    problems: Schema.optionalKey(Problems),
    wroteNothing: Schema.optionalKey(Schema.Boolean),
    tried: Schema.optionalKey(outside(AutomationTryResult)),
    history: Schema.optionalKey(outside(AutomationHistoryResult)),
    paused: Schema.optionalKey(Schema.Boolean),
    wasPausedAlready: Schema.optionalKey(Schema.Boolean),
    next: Schema.optionalKey(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    AutomationProposals.AutomationProposals,
    ProjectService.ProjectService,
    SqlClient.SqlClient,
  ],
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThreadWithAutomations);

export const AutomationsToolkit = Toolkit.make(AutomationsTool);

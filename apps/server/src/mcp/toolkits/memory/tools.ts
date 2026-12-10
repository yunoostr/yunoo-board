import { BOT_MEMORY_MAX_CHARS, OrchestratorMcpFailure } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as Bots from "../../../bots/Bots.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const RememberTool = Tool.make("remember", {
  description:
    "Save a preference, decision or lesson to your memory for later tasks. The same topic on the same day updates its note.",
  parameters: Schema.Struct({
    topic: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
    content: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(BOT_MEMORY_MAX_CHARS)),
    summary: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(160))),
  }),
  success: Schema.Struct({ file: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    Bots.Bots,
  ],
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThread);

export const MemoryToolkit = Toolkit.make(RememberTool);

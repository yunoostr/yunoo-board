import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ShownCards from "../../../orchestration-v2/ShownCards.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as PullRequestService from "../../../pullRequest/PullRequestService.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as WorkspaceFileSystem from "../../../workspace/WorkspaceFileSystem.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { designDependencies, designFailure } from "../design/tools.ts";

const Name = (description: string) =>
  Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)).annotate({ description }),
  );

/** Each tool of yunoo that can be shown is a setting of its own: a bot names one. */
const ShowTool = Tool.make("show", {
  description:
    "Open one thing beside the chat for the user to look at. It changes nothing. What you draw, and the browser and devices you use, show by themselves.",
  parameters: Schema.Struct({
    design: Name("A page or an element of the Design file."),
    file: Name("Path of a file."),
    changes: Schema.optional(
      Schema.Literal(true).annotate({ description: "What this thread's branch changes." }),
    ),
    terminal: Name("A terminal open in this thread, by id or name. A wrong one lists them."),
    pullRequest: Name("Its URL, or its number in this project."),
  }),
  success: Schema.Struct({ shown: Schema.String }),
  failure: designFailure,
  failureMode: "return",
  dependencies: [
    ...designDependencies,
    Path.Path,
    ProjectService.ProjectService,
    PullRequestService.PullRequestService,
    ShownCards.ShownCards,
    TerminalManager.TerminalManager,
    WorkspaceFileSystem.WorkspaceFileSystem,
  ],
})
  .annotate(Tool.Title, "Show something to the user")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThread);

export const ShowToolkit = Toolkit.make(ShowTool);

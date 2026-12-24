import { OrchestratorMcpFailure, YunooIssueId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import * as YunooIssues from "../../../issues/YunooIssues.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import { unavailable } from "../../threadAccess.ts";
import { YunooIssuesToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const handlers = {
  yunoo_issues: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const thread = yield* McpInvocationContext.requireThreadScope(scope, "yunoo_issues");
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const shell = yield* threads
        .getThreadShell(thread.thread.threadId)
        .pipe(Effect.mapError(unavailable));
      if (shell?.botId === undefined || !scope.capabilities.has("bot-memory")) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only a bot's task works on yunoo issues.",
        });
      }
      if (input.action !== "list" && input.action !== "get") {
        yield* assertNotLinked({ scope, caller: shell }, "change this environment's issues");
      }
      const actor = { type: "bot", botId: shell.botId } as const;
      const issues = yield* YunooIssues.YunooIssues;
      const issueRef = input.issue === undefined ? undefined : YunooIssueId.make(input.issue);
      const run = Effect.gen(function* () {
        switch (input.action) {
          case "list":
            return {
              issues: yield* issues.list(
                {
                  ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
                  ...(input.status === undefined ? {} : { status: [input.status] }),
                },
                actor,
              ),
            };
          case "create":
            if (input.title === undefined) return yield* invalid("create needs a title.");
            return {
              issue: yield* issues.create(
                {
                  projectId: input.projectId ?? shell.projectId,
                  title: input.title,
                  ...(input.description === undefined ? {} : { description: input.description }),
                  ...(input.status === undefined ? {} : { status: input.status }),
                  ...(input.priority === undefined ? {} : { priority: input.priority }),
                  ...(input.labels === undefined ? {} : { labels: input.labels }),
                },
                actor,
              ),
            };
        }
        if (issueRef === undefined) return yield* invalid(`${input.action} needs an issue.`);
        switch (input.action) {
          case "get":
            return yield* issues.get(issueRef, actor);
          case "comment": {
            if (input.body === undefined) return yield* invalid("comment needs a body.");
            yield* issues.comment({ id: issueRef, body: input.body }, actor);
            return yield* issues.get(issueRef, actor);
          }
          case "set_status":
            if (input.status === undefined) return yield* invalid("set_status needs a status.");
            return { issue: yield* issues.update({ id: issueRef, status: input.status }, actor) };
        }
      });
      return yield* run.pipe(
        Effect.catchTags({
          YunooIssueError: (error) =>
            Effect.fail(
              new OrchestratorMcpFailure({
                code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
                message: error.message,
              }),
            ),
        }),
      );
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof YunooIssuesToolkit.tools>;

export const layer = McpToolAccess.toLayer(YunooIssuesToolkit, handlers);

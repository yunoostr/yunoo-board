import { OrchestratorMcpFailure } from "@yunoo/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as BotMail from "../../../bots/BotMail.ts";
import * as Bots from "../../../bots/Bots.ts";
import * as AppCalls from "../../../composio/AppCalls.ts";
import * as BotAppAccess from "../../../composio/BotAppAccess.ts";
import * as ComposioClient from "../../../composio/ComposioClient.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as AppCallNotices from "./AppCallNotices.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ComposioClient.ComposioClient,
  AppCallNotices.AppCallNotices,
  BotAppAccess.BotAppAccess,
  AppCalls.AppCalls,
  BotMail.BotMail,
  Bots.Bots,
  Digest.Digest,
  ServerSettings.ServerSettingsService,
];

const Access = Schema.Literals(["read", "write"]);
const Name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

const AppsToolsTool = Tool.make("apps_tools", {
  description:
    "List the apps and accounts you may use, each with read or write access, and the tools you may call on them with the shape of their arguments. Pass app to see one app's tools.",
  parameters: Schema.Struct({
    app: Schema.optionalKey(Name.annotate({ description: "An app, as gmail." })),
  }),
  success: Schema.Struct({
    accounts: Schema.Array(
      Schema.Struct({
        account: Schema.String,
        app: Schema.String,
        label: Schema.NullOr(Schema.String),
        access: Access,
      }),
    ),
    tools: Schema.Array(
      Schema.Struct({
        app: Schema.String,
        name: Schema.String,
        title: Schema.String,
        description: Schema.String,
        kind: Access,
        parameters: Schema.Json,
      }),
    ),
    /** What does not work for now, and what to do about it. */
    note: Schema.optionalKey(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List my apps and their tools")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThreadWithApps);

const AppsCallTool = Tool.make("apps_call", {
  description:
    "Call one tool of an app on one of your accounts, as apps_tools lists them. A tool that writes needs write access, and a supervised bot asks the person first.",
  parameters: Schema.Struct({
    account: Name.annotate({ description: "The account, from apps_tools." }),
    tool: Name.annotate({ description: "The tool's name, from apps_tools." }),
    arguments: Schema.Record(Schema.String, Schema.Json).annotate({
      description: "The tool's arguments, as its parameters describe them.",
    }),
  }),
  success: Schema.Struct({ result: Schema.Json }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Call an app tool")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThreadWithApps);

export const AppsToolkit = Toolkit.make(AppsToolsTool, AppsCallTool);

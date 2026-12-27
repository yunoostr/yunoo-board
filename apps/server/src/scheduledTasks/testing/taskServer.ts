// The scheduled tasks as the server runs them: with the engine that runs their automations, and
// all that a prompt has no use for left out.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AutomationInbox from "../../automations/AutomationInbox.ts";
import * as AutomationRuns from "../../automations/AutomationRuns.ts";
import * as Automations from "../../automations/Automations.ts";
import * as AutomationTasks from "../../automations/AutomationTasks.ts";
import * as TaskRuns from "../../automations/TaskRuns.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as ThreadIssueService from "../../orchestration-v2/ThreadIssueService.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as SecretRequests from "../../secrets/SecretRequests.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as WorkflowForge from "../../workflows/WorkflowForge.ts";
import * as WorkflowRuntime from "../../workflows/WorkflowRuntime.ts";
import * as ScheduledTaskService from "../ScheduledTaskService.ts";

/** `automationsEnabled` is the Labs switch: tasks run whether it is on or not. */
export const taskServerLayer = (settings: { readonly automationsEnabled: boolean }) =>
  AutomationRuns.layer.pipe(
    Layer.provideMerge(ScheduledTaskService.layer),
    Layer.provideMerge(TaskRuns.layer),
    Layer.provideMerge(WorkflowRuntime.layer.pipe(Layer.provide(AutomationTasks.layer))),
    Layer.provideMerge(Layer.mergeAll(Automations.layer, AutomationInbox.layer)),
    Layer.provideMerge(ServerSettings.layerTest({ workflowsEnabled: false, ...settings })),
    Layer.provide(
      Layer.mergeAll(
        ManagedPolicy.layerTest(),
        Scheduler.layer,
        Layer.succeed(WorkflowForge.WorkflowForge, WorkflowForge.unavailable),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          isScratchProject: () => Effect.succeed(false),
        }),
        Layer.mock(ProjectService.ProjectService)({ getById: () => Effect.succeedNone }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([
            { instanceId: "codex", driver: "codex", models: [] } as never,
          ]),
        }),
        Layer.mock(PeerLinks.PeerLinks)({}),
        Layer.mock(PeerMcpClient.PeerMcpClient)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:tasks")),
        }),
        Layer.mock(ThreadIssueService.ThreadIssueService)({}),
        ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-tasks-" }),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeCrypto.layer, NodeServices.layer)),
  );

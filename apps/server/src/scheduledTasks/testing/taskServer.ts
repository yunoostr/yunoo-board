// The scheduled tasks as the server runs them: with the engine that runs their automations, and
// all that a prompt has no use for left out.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, type ManagedPolicyDocument } from "@yunoo/contracts";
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
import * as WorkflowFilesConsent from "../../workflows/WorkflowFilesConsent.ts";
import * as WorkflowForge from "../../workflows/WorkflowForge.ts";
import * as WorkflowRuntime from "../../workflows/WorkflowRuntime.ts";
import * as Workflows from "../../workflows/Workflows.ts";
import * as ScheduledTaskService from "../ScheduledTaskService.ts";

/** Nothing but the owner can help with it. */
const disconnected = Effect.fail(
  new WorkflowForge.WorkflowForgeError({
    reason: "GitHub is not connected.",
    trouble: "disconnected",
    service: "github",
  }),
);

/**
 * Whether the engine is away, and how: `true`, it turns each start down at once. `"lacking"`, it
 * does not have the version yet, and a start is tried again for as long as it is with the real one.
 */
export type EngineAway = () => boolean | "lacking";

/** The engine as the tasks find it: away, it says so for each start it is asked. */
const engine = (isAway: EngineAway) =>
  Layer.effect(
    Workflows.Workflows,
    Effect.map(Workflows.Workflows, (live) => ({
      ...live,
      start: (...input: Parameters<typeof live.start>) =>
        Effect.suspend(() => {
          const away = isAway();
          if (away === false) return live.start(...input);
          return Effect.fail(
            away === "lacking"
              ? new Workflows.WorkflowNotRegisteredError({ workflow: input[0] })
              : new Workflows.WorkflowInputError({
                  problem: "The workflow engine is still starting again. Try again in a moment.",
                }),
          );
        }),
    })),
  );

/**
 * `automationsEnabled` is the switch of automations: tasks run whether it is on or not. No workflow file
 * runs, unless `consent` is the real one and a test allows them.
 */
export const taskServerLayer = <E = never, R = never>(
  settings: { readonly automationsEnabled: boolean },
  isEngineAway: EngineAway = () => false,
  policy?: ManagedPolicyDocument,
  consent: Layer.Layer<
    WorkflowFilesConsent.WorkflowFilesConsent,
    E,
    R
  > = WorkflowFilesConsent.WorkflowFilesConsent.layerTest(false),
) =>
  AutomationRuns.layer.pipe(
    Layer.provideMerge(ScheduledTaskService.layer),
    Layer.provideMerge(TaskRuns.layer.pipe(Layer.provide(engine(isEngineAway)))),
    Layer.provideMerge(WorkflowRuntime.layer.pipe(Layer.provide(AutomationTasks.layer))),
    Layer.provideMerge(consent),
    Layer.provideMerge(Layer.mergeAll(Automations.layer, AutomationInbox.layer)),
    Layer.provideMerge(ServerSettings.layerTest(settings)),
    Layer.provide(
      Layer.mergeAll(
        ManagedPolicy.layerTest(policy),
        Scheduler.layer,
        Layer.succeed(WorkflowForge.WorkflowForge, {
          ...WorkflowForge.unavailable,
          issues: { ...WorkflowForge.unavailable.issues, read: () => disconnected },
        }),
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

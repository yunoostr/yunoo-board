// `yunoo_automations` as an agent calls it, on the real service: for its tests and its eval.
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  BotId,
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type OrchestratorMcpFailure,
  ProviderInstanceId,
  type RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Tool } from "effect/ai";

import { setUp } from "../../../automations/testing/proposalServer.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as AutomationsHandlers from "./handlers.ts";
import { AutomationsToolkit } from "./tools.ts";

export const MODES: ReadonlyArray<RuntimeMode> = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];
const RUN = {
  environmentId: EnvironmentId.make("here"),
  runId: "run-1",
  workflow: "automation:one",
  step: "work",
};
const LINK = { sessionId: "link-1", label: "Laptop", access: "read-only" } as const;

export const scopeOf = (threadId: string): McpInvocationContext.McpThreadInvocationScope => ({
  environmentId: EnvironmentId.make("environment-1"),
  requestNamespace: "session",
  thread: {
    threadId: ThreadId.make(threadId),
    providerSessionId: "session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set<McpInvocationContext.McpCapability>(["orchestration", "bot-memory"]),
  issuedAt: 1,
});

/** Asks the tool as the agent of a thread; gives its answer as it leaves for that agent. */
const asking = Effect.gen(function* () {
  const toolkit = yield* AutomationsToolkit.pipe(
    Effect.provide(McpToolAccess.HandlersLayer.layer(AutomationsHandlers.layer)),
  );
  return (params: Parameters<typeof toolkit.handle<"yunoo_automations">>[1], thread = "own") =>
    toolkit.handle("yunoo_automations", params).pipe(
      Stream.unwrap,
      Stream.runCollect,
      // The tool returns its failure as the result: turn it back into a failure here.
      Effect.flatMap((chunk) => {
        const last = chunk.at(-1)!;
        return last.isFailure
          ? Effect.fail(last.result as OrchestratorMcpFailure)
          : Effect.succeed({
              ...(last.result as Tool.Success<
                (typeof AutomationsToolkit.tools)["yunoo_automations"]
              >),
              encoded: last.encodedResult as { readonly automation?: Record<string, Schema.Json> },
            });
      }),
      Effect.catchTags({ AiError: Effect.die }),
      Effect.provideService(McpInvocationContext.McpInvocationContext, scopeOf(thread)),
    );
});

/** A server with Hugo's threads: its own, one in each mode, and those that are refused. */
export const server = Effect.gen(function* () {
  const hugo = { botId: BotId.make("hugo") };
  const threads = new Map<string, OrchestrationV2ThreadShell>();
  const add = (id: string, more: Partial<OrchestrationV2ThreadShell>, mode?: RuntimeMode) =>
    threads.set(id, {
      ...liveThreadShell(ThreadId.make(id), mode === undefined ? {} : { runtimeMode: mode }),
      ...more,
    });
  add("own", hugo);
  for (const mode of MODES) add(mode, hugo, mode);
  add("no-bot", {});
  add("started", { ...hugo, workflowRun: RUN });
  add("linked", { ...hugo, linkOrigin: LINK });
  const { tracker, layer } = yield* setUp(threads);
  const projects = Layer.mock(ProjectService.ProjectService)({
    snapshot: Effect.succeed({ projects: [{ id: "project-1", title: "atelier" }] } as never),
  });
  return { tracker, layer: Layer.merge(layer, projects) };
});

/** Runs with a new server, asking its tool as the thread "own" unless told another. */
export const withTool = <A, E>(
  use: (given: {
    readonly tracker: Effect.Success<typeof server>["tracker"];
    readonly ask: Effect.Success<typeof asking>;
  }) => Effect.Effect<A, E, Layer.Success<Effect.Success<typeof server>["layer"]>>,
) =>
  Effect.gen(function* () {
    const { tracker, layer } = yield* server;
    return yield* Effect.flatMap(asking, (ask) => use({ tracker, ask })).pipe(
      Effect.provide(layer),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

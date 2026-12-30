import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId } from "@yunoo/contracts";
import * as AcpRegistryRuntimeCoordinator from "@yunoo/provider-acp-registry/server/AcpRegistryRuntimeCoordinator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as AgentSessionImporter from "../project/AgentSessionImporter.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import * as AcpRegistrySessions from "./AcpRegistrySessions.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "./ProviderRegistry.ts";

const owners = ProjectId.make("project:owners");
const bots = ProjectId.make("project:bots");

const layer = AcpRegistrySessions.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(ProjectService.ProjectService)({
        getById: (id) =>
          Effect.succeedSome({
            id,
            title: "Project",
            workspaceRoot: id === bots ? "/var/lib/yunoo-bots/work/p1-abc" : process.cwd(),
            defaultModelSelection: null,
            scripts: [],
            createdAt: "2026-06-10T00:00:00.000Z",
            updatedAt: "2026-06-10T00:00:00.000Z",
            deletedAt: null,
          }),
      }),
      // Any agent these would start or ask is a defect: nothing here is mocked further.
      Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(ThreadManagementService.ThreadManagementService)({}),
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
      Layer.mock(ServerRuntimeStartup.ServerRuntimeStartup)({}),
      Layer.mock(AgentSessionImporter.AgentSessionImporter)({}),
      AcpRegistryRuntimeCoordinator.layer,
      SqlitePersistence.layerMemory,
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.effect("neither lists nor imports sessions from a folder of the protected bots", () =>
  Effect.gen(function* () {
    const sessions = yield* AcpRegistrySessions.AcpRegistrySessions;
    assert.strictEqual((yield* sessions.project(owners)).workspaceRoot, process.cwd());
    const listed = yield* Effect.flip(sessions.project(bots));
    const imported = yield* Effect.flip(
      sessions.importSession({
        projectId: bots,
        instanceId: ProviderInstanceId.make("agent"),
        sessionId: "session",
      }),
    );
    for (const refused of [listed, imported]) {
      assert.include(refused.message, "in a folder of the protected bots");
    }
  }).pipe(Effect.provide(layer)),
);

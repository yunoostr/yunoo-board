import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ModelSelection, ThreadId } from "@yunoo/contracts";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Ref from "effect/Ref";

import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ProjectionStore from "../ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecoveryService from "../ProviderRuntimeRecoveryService.ts";
import { type CapturedTurn, makeCapturingCodexAdapter } from "./CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "./ProviderReplayHarness.ts";

/**
 * Where the server dies: before the provider has the prompt, or before its turn is recorded. With
 * "after-resend", the provider had lost its native session and has the prompt in a new one.
 */
export type Cut = "before-send" | "after-send" | "after-resend";

type CapturingOptions = Parameters<typeof makeCapturingCodexAdapter>[1];

/** One run of the server on a database file. `stall` runs each time a send to a thread gets to `at`. */
export const layerServer = (input: {
  readonly databasePath: string;
  readonly modelSelection: ModelSelection;
  readonly turns: Ref.Ref<ReadonlyArray<CapturedTurn>>;
  readonly refuseSessions?: boolean;
  readonly holdTurn?: Effect.Effect<void>;
  readonly steerTurn?: CapturingOptions["steerTurn"];
  readonly wrapProjectionStore?: (
    store: ProjectionStore.ProjectionStoreV2Shape,
  ) => ProjectionStore.ProjectionStoreV2Shape;
  readonly cut?: {
    readonly at: Cut;
    readonly stall: (threadId: ThreadId) => Effect.Effect<void>;
  };
}) => {
  const layerDatabase = SqlitePersistence.layerFromPath(input.databasePath).pipe(
    Layer.provide(NodeServices.layer),
  );
  const { cut, modelSelection } = input;
  const adapters = ProviderAdapterRegistry.layerFromAdapters([
    makeCapturingCodexAdapter(input.turns, {
      response: "Done.",
      modelSelection,
      ...(cut === undefined || cut.at === "before-send" ? {} : { beforeTurnReported: cut.stall }),
      refuseSessions: input.refuseSessions === true,
      ...(input.holdTurn === undefined ? {} : { holdTurn: input.holdTurn }),
      ...(input.steerTurn === undefined ? {} : { steerTurn: input.steerTurn }),
      loseNativeSessions: cut?.at === "after-resend",
    }),
  ]);
  const settings = { continueThreadsAfterServerUpdate: true };
  return ProviderRuntimeRecoveryService.layer.pipe(
    Layer.provideMerge(IdAllocator.layer),
    Layer.provideMerge(ServerSettings.layerTest(settings)),
    Layer.provideMerge(
      ProjectionStore.layer.pipe(Layer.provide(Layer.merge(layerDatabase, NodeCrypto.layerDigest))),
    ),
    Layer.provideMerge(
      ProviderReplayHarness.layerWithRegistry({ name: "killed-server" }, adapters, {
        databaseLayer: layerDatabase,
        runEffectWorker: false,
        ...settings,
        ...(input.wrapProjectionStore === undefined
          ? {}
          : { wrapProjectionStore: input.wrapProjectionStore }),
        ...(cut?.at === "before-send"
          ? {
              // The first read of a running run is the check that comes before its prompt is sent.
              wrapProjectionStore: (store) => ({
                ...store,
                getRun: (...args) =>
                  Effect.tap(store.getRun(...args), (run) =>
                    run?.status === "running" ? cut.stall(run.threadId) : Effect.void,
                  ),
              }),
            }
          : {}),
      }),
    ),
    Layer.provideMerge(layerDatabase),
  );
};

/**
 * Copies the database as a kill would leave it. Closing the layers of a stalled server still ends
 * its sessions, so the next server must start from this copy.
 */
export const copyAsKilled = Effect.fn("copyAsKilled")(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.copyFile(from, to);
  yield* fs.copyFile(`${from}-wal`, `${to}-wal`);
});

import { resolveSelfInvocation } from "@yunoo/shared/nodeRuntime";
import { ProviderDriverKind } from "@yunoo/contracts";
import * as EffectAcpErrors from "@yunoo/effect-acp/errors";
import {
  ProviderAdapterDriverCreateError,
  type ProviderAdapterDriver,
  type ProviderAdapterDriverCreateInput,
} from "@yunoo/provider-core/server/adapterDriver";
import type * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import type * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@yunoo/provider-core/server/ProviderEventLoggers";
import type * as ProviderHost from "@yunoo/provider-core/server/ProviderHost";
import { makeAcpNativeLoggerFactory } from "@yunoo/provider-acp/server/nativeLogging";
import { AcpProviderCapabilitiesV2, makeAcpAdapterV2 } from "@yunoo/provider-acp/server/adapter";
import * as Effect from "effect/Effect";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { OmpSettings } from "../settings.ts";

const OMP_PROVIDER = ProviderDriverKind.make("omp");
const DEFAULT_OMP_SETTINGS = Schema.decodeSync(OmpSettings)({});

/**
 * The flavor that runs `omp acp` replaces `makeRuntime` once threads land. Until then an OhMyPi
 * thread fails with this message instead of starting an agent.
 */
const OMP_THREADS_UNAVAILABLE = "OhMyPi threads are not available yet.";

const makeOmpAdapterV2 = Effect.fn("makeOmpAdapterV2")(function* (
  options: Pick<Parameters<typeof makeAcpAdapterV2>[0], "instanceId" | "selfInvocation"> & {
    readonly nativeLogging?: Parameters<typeof makeAcpAdapterV2>[0]["nativeLogging"];
  },
) {
  return yield* makeAcpAdapterV2({
    instanceId: options.instanceId,
    flavor: {
      driver: OMP_PROVIDER,
      runtimeHarness: "OhMyPi",
      capabilities: AcpProviderCapabilitiesV2,
      makeRuntime: () =>
        Effect.fail(
          new EffectAcpErrors.AcpRequestError({
            code: -32603,
            errorMessage: OMP_THREADS_UNAVAILABLE,
          }),
        ),
    },
    selfInvocation: options.selfInvocation,
    ...(options.nativeLogging === undefined ? {} : { nativeLogging: options.nativeLogging }),
  });
});

export type OmpAdapterV2DriverEnv =
  | ChildProcessSpawner.ChildProcessSpawner
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | IdAllocator.IdAllocatorV2
  | Path.Path
  | McpProviderSessions.McpProviderSessions
  | ProviderEventLoggers.ProviderEventLoggers
  | ProviderHost.ProviderHost;

export const OmpAdapterV2Driver: ProviderAdapterDriver<OmpSettings, OmpAdapterV2DriverEnv> = {
  driverKind: OMP_PROVIDER,
  configSchema: OmpSettings,
  defaultConfig: (): OmpSettings => DEFAULT_OMP_SETTINGS,
  create: Effect.fn("OmpAdapterV2Driver.create")(
    function* (input: ProviderAdapterDriverCreateInput<OmpSettings>) {
      const selfInvocation = yield* resolveSelfInvocation();
      const providerEventLoggers = yield* ProviderEventLoggers.ProviderEventLoggers;
      const makeNativeLogger = yield* makeAcpNativeLoggerFactory();
      return yield* makeOmpAdapterV2({
        instanceId: input.instanceId,
        selfInvocation,
        nativeLogging: (threadId) =>
          makeNativeLogger({
            nativeEventLogger: providerEventLoggers.native,
            provider: OMP_PROVIDER,
            threadId,
          }),
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderAdapterDriverCreateError({
              driver: OMP_PROVIDER,
              instanceId: input.instanceId,
              detail: "Failed to create OhMyPi ACP adapter.",
              cause,
            }),
        ),
      ),
  ),
};

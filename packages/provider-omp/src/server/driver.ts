import { ProviderDriverKind } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProviderHost from "@yunoo/provider-core/server/ProviderHost";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@yunoo/provider-core/server/driver";
import { ProviderDriverError } from "@yunoo/provider-core/server/errors";
import { mergeProviderInstanceEnvironment } from "@yunoo/provider-core/server/instanceEnvironment";
import { withInstanceIdentity } from "@yunoo/provider-core/server/instanceIdentity";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@yunoo/provider-core/server/maintenanceResolver";
import { makeManagedServerProvider } from "@yunoo/provider-core/server/managedProvider";
import { expandHomePath } from "@yunoo/provider-core/server/pathExpansion";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@yunoo/provider-core/server/snapshotSettings";
import { AcpRegistrySettings } from "@yunoo/provider-acp-registry/settings";
import type * as AcpRegistrySupport from "@yunoo/provider-acp-registry/server/AcpRegistrySupport";
import { makeAcpRegistryTextGeneration } from "@yunoo/provider-acp-registry/server/textGeneration";

import { makeAcpRegistrySessionPages } from "@yunoo/provider-acp-registry/server/sessionPages";

import { OmpSettings } from "../settings.ts";
import { OmpAdapterV2Driver, type OmpAdapterV2DriverEnv, ompAcpArgs } from "./adapter.ts";
import { listOmpSessions, OMP_SESSION_MANAGEMENT_UNSUPPORTED } from "./sessions.ts";
import { buildInitialOmpProviderSnapshot, checkOmpProviderStatus } from "./status.ts";

const DRIVER_KIND = ProviderDriverKind.make("omp");
const decodeOmpSettings = Schema.decodeSync(OmpSettings);
const decodeAcpRegistrySettings = Schema.decodeSync(AcpRegistrySettings);
// `omp update` and `brew upgrade` update OhMyPi, so yunoo offers no one-click update.
const MAINTENANCE = makeManualOnlyProviderMaintenanceCapabilities({
  provider: DRIVER_KIND,
  packageName: null,
});

export type OmpDriverEnv =
  | OmpAdapterV2DriverEnv
  | AcpRegistrySupport.AcpRegistryCatalog
  | ChildProcessSpawner.ChildProcessSpawner
  | SecureRandom.SecureRandom
  | ProviderHost.ProviderHost;

export const OmpDriver: ProviderDriver<OmpSettings, OmpDriverEnv> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "OhMyPi",
    supportsMultipleInstances: true,
  },
  configSchema: OmpSettings,
  defaultConfig: (): OmpSettings => decodeOmpSettings({}),
  create: Effect.fn("OmpDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const random = yield* SecureRandom.SecureRandom;
    const host = yield* ProviderHost.ProviderHost;
    const processEnv = yield* mergeProviderInstanceEnvironment(
      environment,
      yield* HostProcess.Environment,
    );
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = {
      ...config,
      enabled,
      binaryPath: expandHomePath(config.binaryPath, yield* HostProcess.HomeDirectory),
    } satisfies OmpSettings;
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<OmpSettings>>({
      resolveMaintenance: () => Effect.succeed(MAINTENANCE),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        buildInitialOmpProviderSnapshot(settings.provider).pipe(Effect.map(stampIdentity)),
      checkProvider: checkOmpProviderStatus(
        effectiveConfig,
        processEnv,
        host.paths.baseDir,
        host.compatibility,
      ).pipe(
        Effect.map(stampIdentity),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            // The cause keeps the failure; the detail reaches the snapshot, so it stays fixed.
            detail: "Failed to build OhMyPi snapshot.",
            cause,
          }),
      ),
    );

    const sessionPages = yield* makeAcpRegistrySessionPages.pipe(
      Effect.provideService(SecureRandom.SecureRandom, random),
    );
    const orchestrationAdapter = yield* OmpAdapterV2Driver.create({
      instanceId,
      displayName,
      accentColor,
      environment,
      enabled,
      config: effectiveConfig,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: "Failed to build OhMyPi orchestration adapter.",
            cause,
          }),
      ),
    );

    return {
      instanceId,
      driverKind: DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter,
      // The shared ACP text generation runs `omp acp` as a local command: always-ask approvals,
      // no MCP server, and the same launch arguments as a thread.
      textGeneration: yield* makeAcpRegistryTextGeneration({
        instanceId,
        settings: decodeAcpRegistrySettings({
          source: "local",
          commandPath: effectiveConfig.binaryPath,
          commandArgs: ompAcpArgs(effectiveConfig.launchArgs, "always-ask"),
          customModels: effectiveConfig.customModels,
        }),
        environment: processEnv,
        // omp keeps a session file per run, with the whole prompt. Send it to the directory the
        // generation deletes, and keep reasoning low: a title or a commit message needs none.
        extraCommandArgs: (directory) => ["--session-dir", directory, "--thinking", "low"],
      }),
      acpSessionManagement: {
        ...OMP_SESSION_MANAGEMENT_UNSUPPORTED,
        listSessions: ({ cwd, cursor }) =>
          sessionPages
            .list({ cwd, ...(cursor === undefined ? {} : { cursor }) }, (agentCursor) =>
              listOmpSessions({
                settings: effectiveConfig,
                environment: processEnv,
                cwd,
                ...(agentCursor === undefined ? {} : { cursor: agentCursor }),
              }),
            )
            .pipe(
              Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
              Effect.provideService(SecureRandom.SecureRandom, random),
            ),
      },
    } satisfies ProviderInstance;
  }),
};

import { ProviderDriverKind, type ServerProviderModel } from "@yunoo/contracts";
import {
  noCompatibilityPolicy,
  type ProviderCompatibilityLookup,
} from "@yunoo/provider-core/server/compatibility";
import {
  buildServerProvider,
  DEFAULT_TIMEOUT_MS,
  isCommandMissingCause,
  parseCliVersionResult,
  type ProviderProbeResult,
  providerModelsFromSettings,
  providerProbeEnvironment,
  resolveProviderProbeTimeoutMs,
  type ServerProviderDraft,
  spawnAndCollect,
} from "@yunoo/provider-core/server/snapshotProbe";
import { createModelCapabilities } from "@yunoo/shared/model";
import { resolveSpawnCommand } from "@yunoo/shared/shell";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";

import type { OmpSettings } from "../settings.ts";

const OMP_DRIVER_KIND = ProviderDriverKind.make("omp");
const OMP_PRESENTATION = {
  displayName: "OhMyPi",
  showInteractionModeToggle: false,
  // OhMyPi's own `write` mode approves writes outside the thread's folders, so yunoo offers no
  // Auto-accept edits.
  supportedRuntimeModes: ["approval-required", "full-access"],
} as const;
const EMPTY_CAPABILITIES = createModelCapabilities({ optionDescriptors: [] });
// Keeps whatever model OhMyPi runs by default; yunoo never sends this slug to omp.
const OMP_DEFAULT_MODEL: ServerProviderModel = {
  slug: "default",
  name: "OhMyPi default",
  isCustom: false,
  capabilities: EMPTY_CAPABILITIES,
};
const MAX_OUTPUT_CHARS = 200;

const NOT_INSTALLED_MESSAGE =
  "OhMyPi isn't installed. Install it with `curl -fsSL https://omp.sh/install | sh` or `brew install can1357/tap/omp`.";

const ompModels = (settings: OmpSettings) =>
  providerModelsFromSettings([OMP_DEFAULT_MODEL], settings.customModels, EMPTY_CAPABILITIES);

const snapshot = (settings: OmpSettings, checkedAt: string, probe: ProviderProbeResult) =>
  buildServerProvider({
    presentation: OMP_PRESENTATION,
    enabled: settings.enabled,
    checkedAt,
    models: ompModels(settings),
    probe,
  });

export const buildInitialOmpProviderSnapshot = Effect.fn(
  "OmpProvider.buildInitialOmpProviderSnapshot",
)(function* (settings: OmpSettings): Effect.fn.Return<ServerProviderDraft> {
  return snapshot(settings, DateTime.formatIso(yield* DateTime.now), {
    installed: settings.enabled,
    version: null,
    status: "warning",
    auth: { status: "unknown" },
    message: settings.enabled
      ? "Checking OhMyPi availability..."
      : "OhMyPi is disabled in yunoo settings.",
  });
});

const truncated = (text: string) => {
  const flat = text.trim().replace(/\s+/g, " ");
  return flat.length > MAX_OUTPUT_CHARS ? `${flat.slice(0, MAX_OUTPUT_CHARS)}…` : flat;
};

/** `omp --version` only: no session, so nothing starts and nothing is stored. */
const runOmpVersion = Effect.fn("OmpProvider.runOmpVersion")(function* (
  settings: OmpSettings,
  environment: NodeJS.ProcessEnv,
) {
  const spawnCommand = yield* resolveSpawnCommand(settings.binaryPath, ["--version"], {
    env: environment,
  });
  return yield* spawnAndCollect(
    settings.binaryPath,
    ChildProcess.make(spawnCommand.command, spawnCommand.args, {
      env: environment,
      shell: spawnCommand.shell,
    }),
  );
});

export const checkOmpProviderStatus = Effect.fn("checkOmpProviderStatus")(function* (
  settings: OmpSettings,
  environment: NodeJS.ProcessEnv,
  compatibility: ProviderCompatibilityLookup = noCompatibilityPolicy,
): Effect.fn.Return<ServerProviderDraft, never, ChildProcessSpawner.ChildProcessSpawner> {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const unavailable = (probe: Pick<ProviderProbeResult, "installed" | "version" | "message">) =>
    snapshot(settings, checkedAt, {
      status: "error",
      auth: { status: "unknown" },
      ...probe,
    });
  if (!settings.enabled) {
    return snapshot(settings, checkedAt, {
      installed: false,
      version: null,
      status: "warning",
      auth: { status: "unknown" },
      message: "OhMyPi is disabled in yunoo settings.",
    });
  }

  const probeEnvironment = providerProbeEnvironment(environment);
  const versionResult = yield* runOmpVersion(settings, probeEnvironment).pipe(
    Effect.timeoutOption(resolveProviderProbeTimeoutMs("omp", DEFAULT_TIMEOUT_MS, environment)),
    Effect.result,
  );
  if (Result.isFailure(versionResult)) {
    const missing = isCommandMissingCause(versionResult.failure);
    return unavailable({
      installed: !missing,
      version: null,
      message: missing ? NOT_INSTALLED_MESSAGE : "Couldn't run `omp --version`.",
    });
  }
  if (Option.isNone(versionResult.success)) {
    return unavailable({
      installed: true,
      version: null,
      message: "`omp --version` timed out.",
    });
  }

  const output = versionResult.success.value;
  const version = parseCliVersionResult(output);
  if (version === null) {
    const printed = truncated(`${output.stdout}\n${output.stderr}`);
    return unavailable({
      installed: true,
      version: null,
      message:
        output.code === 0
          ? `Couldn't read the OhMyPi version from \`omp --version\`: ${printed}`
          : `\`omp --version\` failed with exit code ${output.code}: ${printed}`,
    });
  }
  if ((yield* compatibility(OMP_DRIVER_KIND, version))?.status === "broken") {
    return unavailable({
      installed: true,
      version,
      message: `OhMyPi ${version} is too old. Update it with \`omp update\`.`,
    });
  }
  return snapshot(settings, checkedAt, {
    installed: true,
    version,
    status: "ready",
    auth: { status: "unknown" },
  });
});

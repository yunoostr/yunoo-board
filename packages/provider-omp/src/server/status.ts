import {
  ProviderDriverKind,
  TrimmedNonEmptyString,
  type ServerProviderModel,
  type ServerProviderSubProvider,
} from "@yunoo/contracts";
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
import * as Schema from "effect/Schema";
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
// `omp models` reads omp's cached catalog, so it needs more than the 4 s of `--version`.
const MODELS_PROBE_TIMEOUT_MS = 10_000;

// `--no-extensions`: a background probe must not run code from an extension file. It can hide
// models that an extension registers. A thread's `omp acp` loads extensions (see adapter.ts).
const MODELS_ARGS = ["models", "--json", "--no-extensions"] as const;

const NOT_INSTALLED_MESSAGE =
  "OhMyPi isn't installed. Install it with `curl -fsSL https://omp.sh/install | sh` or `brew install can1357/tap/omp`.";

/** The part of `omp models --json` yunoo reads: every model omp can run now, in omp's order. */
const OmpModelList = Schema.fromJsonString(
  Schema.Struct({
    models: Schema.Array(
      Schema.Struct({
        provider: TrimmedNonEmptyString,
        id: TrimmedNonEmptyString,
        name: Schema.optional(Schema.String),
        /**
         * The model's thinking levels, without `off` and `auto`, which `omp acp` adds. `null` for a
         * model that does not reason.
         */
        thinking: Schema.optional(Schema.NullOr(Schema.Array(TrimmedNonEmptyString))),
      }),
    ),
  }),
);
const decodeOmpModelList = Schema.decodeUnknownOption(OmpModelList);

type OmpModelListing = ReadonlyArray<(typeof OmpModelList.Type.models)[number]>;

/**
 * omp's `Thinking` session option (id `thinking`, ACP category `thought_level`), shown as the
 * model's effort. `omp acp` offers Off and Auto on top of the model's levels. No choice is the
 * default: until the user picks one, yunoo writes nothing and omp keeps its own level.
 */
const ompModelCapabilities = (levels: ReadonlyArray<string> | null | undefined) =>
  levels == null || levels.length === 0
    ? EMPTY_CAPABILITIES
    : createModelCapabilities({
        optionDescriptors: [
          {
            id: "thinking",
            label: "Thinking",
            type: "select",
            role: "reasoning",
            options: [
              { id: "off", label: "Off" },
              { id: "auto", label: "Auto" },
              ...levels
                .filter((level) => level !== "off" && level !== "auto")
                .map((level) => ({
                  id: level,
                  label: `${level.charAt(0).toUpperCase()}${level.slice(1)}`,
                })),
            ],
          },
        ],
      });

const ompModels = (settings: OmpSettings, listed: OmpModelListing = []) => {
  const seen = new Set<string>();
  const discovered = listed.flatMap((model): ReadonlyArray<ServerProviderModel> => {
    // `<provider>/<id>` is the value `omp acp` takes in its `model` option.
    const slug = `${model.provider}/${model.id}`;
    if (seen.has(slug)) return [];
    seen.add(slug);
    return [
      {
        slug,
        name: model.name?.trim() || model.id,
        subProvider: model.provider,
        isCustom: false,
        capabilities: ompModelCapabilities(model.thinking),
      },
    ];
  });
  return providerModelsFromSettings(
    [OMP_DEFAULT_MODEL, ...discovered],
    settings.customModels,
    EMPTY_CAPABILITIES,
  );
};

const snapshot = (
  settings: OmpSettings,
  checkedAt: string,
  probe: ProviderProbeResult,
  listed: OmpModelListing = [],
): ServerProviderDraft => {
  const subProviders: ReadonlyArray<ServerProviderSubProvider> = [
    ...new Set(listed.map((model) => model.provider)),
  ].map((name) => ({ name }));
  return {
    ...buildServerProvider({
      presentation: OMP_PRESENTATION,
      enabled: settings.enabled,
      checkedAt,
      models: ompModels(settings, listed),
      probe,
    }),
    ...(subProviders.length > 0 ? { subProviders } : {}),
    // `omp acp` announces `session/list`, `session/load` and `session/resume`, and the probes never
    // start it, so an omp that runs has them. One that does not fails the call with its own error.
    ...(settings.enabled && probe.version !== null && probe.status !== "error"
      ? { nativeSessions: { canList: true, canLoad: true, canResume: true } }
      : {}),
  };
};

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
      : "OhMyPi is disabled in Yunoo settings.",
  });
});

const truncated = (text: string) => {
  const flat = text.trim().replace(/\s+/g, " ");
  return flat.length > MAX_OUTPUT_CHARS ? `${flat.slice(0, MAX_OUTPUT_CHARS)}…` : flat;
};

/**
 * Runs one passive omp command: `--version` or `models --json --no-extensions`. Neither starts a
 * session or writes anything, and no probe runs `omp acp` or `omp models refresh`. It runs in
 * `cwd`, a folder that belongs to no project, so omp finds no project-local configuration.
 */
const runOmp = Effect.fn("OmpProvider.runOmp")(function* (
  settings: OmpSettings,
  environment: NodeJS.ProcessEnv,
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const spawnCommand = yield* resolveSpawnCommand(settings.binaryPath, args, {
    env: environment,
  });
  return yield* spawnAndCollect(
    settings.binaryPath,
    ChildProcess.make(spawnCommand.command, spawnCommand.args, {
      env: environment,
      shell: spawnCommand.shell,
      cwd,
    }),
  );
});

export const checkOmpProviderStatus = Effect.fn("checkOmpProviderStatus")(function* (
  settings: OmpSettings,
  environment: NodeJS.ProcessEnv,
  /** Where omp runs: a folder of yunoo's own, never a project folder. */
  cwd: string,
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
      message: "OhMyPi is disabled in Yunoo settings.",
    });
  }

  const probeEnvironment = providerProbeEnvironment(environment);
  const versionResult = yield* runOmp(settings, probeEnvironment, cwd, ["--version"]).pipe(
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

  const installed = { installed: true, version } as const;
  const modelsResult = yield* runOmp(settings, probeEnvironment, cwd, MODELS_ARGS).pipe(
    Effect.timeoutOption(
      resolveProviderProbeTimeoutMs("omp", MODELS_PROBE_TIMEOUT_MS, environment),
    ),
    Effect.result,
  );
  // The provider stays usable without a list, so a failed probe keeps "OhMyPi default" alone.
  const listFailed = (reason: string) =>
    snapshot(settings, checkedAt, {
      ...installed,
      status: "ready",
      auth: { status: "unknown" },
      message: `Couldn't list OhMyPi models: ${reason}`,
    });
  if (Result.isFailure(modelsResult)) {
    return listFailed("couldn't run `omp models --json`");
  }
  if (Option.isNone(modelsResult.success)) {
    return listFailed("`omp models --json` timed out");
  }
  const modelsOutput = modelsResult.success.value;
  if (modelsOutput.code !== 0) {
    const printed = truncated(`${modelsOutput.stdout}\n${modelsOutput.stderr}`);
    return listFailed(
      `\`omp models --json\` failed with exit code ${modelsOutput.code}${printed === "" ? "" : `: ${printed}`}`,
    );
  }
  const list = decodeOmpModelList(modelsOutput.stdout.trim());
  if (Option.isNone(list)) {
    return listFailed("`omp models --json` printed output Yunoo can't read");
  }
  if (list.value.models.length === 0) {
    return snapshot(settings, checkedAt, {
      ...installed,
      status: "warning",
      auth: { status: "unauthenticated", type: "omp" },
      message:
        "No OhMyPi model is ready. Run `omp login` on the server, or add a provider API key in this instance's environment.",
    });
  }
  return snapshot(
    settings,
    checkedAt,
    { ...installed, status: "ready", auth: { status: "authenticated", type: "omp" } },
    list.value.models,
  );
});

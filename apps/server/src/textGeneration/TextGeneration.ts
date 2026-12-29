import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type {
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ServerSettingsError,
} from "@yunoo/contracts";
import {
  DEFAULT_SERVER_SETTINGS,
  isProviderAvailable,
  isProviderTextGenerationCapable,
  resolveProjectProviderInstanceEnabled,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { exhaustedUsageWindow } from "@yunoo/shared/usageLimits";
import { resolveProjectSettings } from "@yunoo/shared/projectSettings";
import { fallbackTextGenerationModelSelection } from "@yunoo/shared/serverSettings";
import * as ServerSettings from "../serverSettings.ts";
import type { ProviderTextGeneration } from "@yunoo/provider-core/server/textGeneration";
import { TextGenerationError } from "@yunoo/contracts";
import { isCommandMissingCause } from "@yunoo/provider-core/server/snapshotProbe";

import * as ServerConfig from "../config.ts";
import { ownersFolder } from "../protect/botsCommand.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@yunoo/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import * as TextGenerators from "./TextGenerators.ts";
import * as TextGenerationOperations from "@yunoo/provider-core/server/textGenerationOperations";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@yunoo/provider-core/server/textGeneration";

export class TextGeneration extends Context.Service<TextGeneration, ProviderTextGeneration>()(
  "yunoo/textGeneration/TextGeneration",
) {}

type TextGenerationOp =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

// Review guides investigate the checkout read-only; the other drivers reject that request.
const INVESTIGATING_DRIVERS = new Set(["codex", "claudeAgent"]);

// A branch name waits for this before the agent of a new thread starts.
const FIRST_CHECK_TIMEOUT = "10 seconds";

const TEXT_SETTING = {
  key: "textGenerationModelSelection",
  place: "Settings → Threads → Text generation model",
} as const;
const WRITER_SETTING = {
  key: "sourceControlWriterModelSelection",
  place: "Settings → Source control & issues",
} as const;

/** The settings where the model of an operation can come from. */
const settingsNaming = (operation: TextGenerationOp) => {
  switch (operation) {
    case "generateThreadTitle":
      return [TEXT_SETTING];
    case "generateTranscriptionPostProcessing":
      return [
        { key: "speechPostProcessingModelSelection", place: "Settings → Voice" } as const,
        TEXT_SETTING,
      ];
    case "generateReviewGuide":
      return [
        { ...WRITER_SETTING, key: "reviewGuideModelSelection" } as const,
        WRITER_SETTING,
        TEXT_SETTING,
      ];
    default:
      return [WRITER_SETTING, TEXT_SETTING];
  }
};

/** The provider cannot run this model at all, so another one can take over. */
const cannotRun = (error: TextGenerationError) =>
  isCommandMissingCause(error.cause) || error.modelNotOffered === true;

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { providerStatusCacheDir } = yield* ServerConfig.ServerConfig;
  /**
   * Where the owner's agent that writes a text starts: `cwd`, but never a folder of the bots',
   * whose instructions and settings it would obey. The prompt holds what the text is about, so an
   * empty folder does; a review guide reads the checkout itself.
   */
  const startIn = Effect.fn("TextGeneration.startIn")(
    function* (operation: TextGenerationOp, cwd: string) {
      const owners = yield* ownersFolder(cwd);
      if (Option.isSome(owners)) return owners.value;
      if (operation === "generateReviewGuide") {
        return yield* new TextGenerationError({
          operation,
          detail:
            "This checkout belongs to the protected bots, and the agent that writes the guide runs under your account: it doesn't open their folders.",
        });
      }
      const empty = path.join(providerStatusCacheDir, "bots-text");
      yield* fs.makeDirectory(empty, { recursive: true }).pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Could not make a folder to write this text in.",
              cause,
            }),
        ),
      );
      return empty;
    },
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );
  const generate = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    selection: ModelSelection,
    {
      projectId,
      threadInstanceId,
    }: {
      readonly projectId?: ProjectId | null | undefined;
      readonly threadInstanceId?: ProviderInstanceId | undefined;
    },
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) {
    const textGenerator = yield* textGenerators.runner(selection.instanceId);
    // A review guide reaches a text generator only through a fallback; it needs an agent instead.
    const textGeneratorId = selection.instanceId;
    const textGeneratorCannotRun =
      textGenerator !== undefined && operation === "generateReviewGuide";
    if (textGenerator !== undefined && !textGeneratorCannotRun) {
      return yield* invoke(
        TextGenerationOperations.fromRunner("TextGenerator", textGenerator),
        selection,
      );
    }
    const instances = yield* registry.listInstances;
    const readSnapshots = Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot);
    let snapshots = yield* readSnapshots;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
    const selectedDisabled = selected?.enabled === false;
    // Only a failed probe counts: a pending one is also not installed yet.
    const unusable =
      textGeneratorCannotRun ||
      selectedDisabled ||
      (selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selected.models.find((model) => model.slug === selection.model)
            ?.supportsTextGeneration === false ||
          (selected.status === "error" &&
            (!selected.installed || selected.auth.status === "unauthenticated")))) ||
      exhaustedUsageWindow(selected, now, selection.model) !== undefined;
    const settingsError = (cause: ServerSettingsError) =>
      new TextGenerationError({
        operation,
        detail: "Could not read fallback model settings.",
        cause,
      });
    const { settings, sources } = resolveProjectSettings(
      yield* serverSettings.getSettings.pipe(Effect.mapError(settingsError)),
      projectId ?? null,
    );
    const pickedForEnvironment = yield* serverSettings.pickedTextGenerationModel.pipe(
      Effect.mapError(settingsError),
    );
    const pickedIn = settingsNaming(operation).find(({ key }) =>
      Equal.equals(
        key === "textGenerationModelSelection" && sources[key] !== "project"
          ? pickedForEnvironment
          : settings[key],
        selection,
      ),
    )?.place;
    const fallbackFrom = Effect.fn("TextGeneration.fallbackFrom")(function* (
      rejected: ReadonlyArray<ModelSelection>,
      allowSameInstance: boolean,
    ) {
      const fallbackWhere = (sameInstance: boolean) =>
        fallbackTextGenerationModelSelection(
          settings.providerInstances,
          (instanceId, driver, model) => {
            const provider = snapshots.find((candidate) => candidate.instanceId === instanceId);
            return (
              rejected.every((entry) =>
                sameInstance ? model !== entry.model : instanceId !== entry.instanceId,
              ) &&
              provider?.enabled === true &&
              resolveProjectProviderInstanceEnabled(settings, projectId ?? null, instanceId) &&
              provider.installed &&
              provider.auth.status !== "unauthenticated" &&
              provider.status !== "error" &&
              isProviderAvailable(provider) &&
              isProviderTextGenerationCapable(provider) &&
              provider.models.find((candidate) => candidate.slug === model)
                ?.supportsTextGeneration !== false &&
              (operation !== "generateReviewGuide" || INVESTIGATING_DRIVERS.has(driver)) &&
              !exhaustedUsageWindow(provider, now, model)
            );
          },
          {
            defaultModelSelection: settings.defaultModelSelection,
            preferredInstanceIds: [threadInstanceId, settings.defaultModelSelection?.instanceId],
            modelsOf: (instanceId) =>
              snapshots
                .find((candidate) => candidate.instanceId === instanceId)
                ?.models.map((model) => model.slug) ?? [],
          },
        );
      // Another instance first; the rejected instance's other models only when none qualifies.
      const find = () => fallbackWhere(false) ?? (allowSameInstance ? fallbackWhere(true) : null);
      const found = find();
      if (found !== null) return found;
      // Right after a server start, a provider that is installed may not have been checked yet.
      const checks = yield* Effect.forEach(
        instances,
        ({ snapshot }) =>
          (snapshot.isAwaitingFirstCheck ?? Effect.succeed(false)).pipe(
            Effect.flatMap((waiting) =>
              waiting ? snapshot.refresh.pipe(Effect.as(true)) : Effect.succeed(false),
            ),
          ),
        { concurrency: "unbounded" },
      ).pipe(Effect.timeoutOption(FIRST_CHECK_TIMEOUT));
      if (Option.isSome(checks) && !checks.value.includes(true)) return null;
      snapshots = yield* readSnapshots;
      return find();
    });
    // With the default provider turned off, the settings already name another one, in a fixed order.
    const namedBySettings =
      pickedIn === undefined &&
      Equal.equals(selection, settings.textGenerationModelSelection) &&
      !Equal.equals(selection, DEFAULT_SERVER_SETTINGS.textGenerationModelSelection);
    let isLastResort = false;
    if (textGeneratorCannotRun || (pickedIn === undefined && (unusable || namedBySettings))) {
      const fallback = yield* fallbackFrom(unusable ? [selection] : [], unusable);
      isLastResort = unusable && fallback === null;
      selection = fallback ?? selection;
    }
    if (textGeneratorCannotRun && selection.instanceId === textGeneratorId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Source control & issues.",
      });
    }
    if (selectedDisabled && selection.instanceId === selected.instanceId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No text generation provider is available. Enable a provider that can generate text in Settings → Providers.",
        ...(pickedIn === undefined ? { noProviderReady: true } : {}),
      });
    }
    const run = (target: ModelSelection) =>
      installationGate.execute(
        target.instanceId,
        resolveInstance(registry, operation, target.instanceId).pipe(
          Effect.flatMap((service) => invoke(service, target)),
        ),
      );
    if (pickedIn !== undefined && !textGeneratorCannotRun) {
      // A model somebody picked is never replaced; the error says where to change it.
      return yield* run(selection).pipe(
        Effect.mapError((error) =>
          unusable || cannotRun(error)
            ? new TextGenerationError({
                operation: error.operation,
                detail: `${error.detail} You can pick another model in ${pickedIn}.`,
                cause: error.cause,
              })
            : error,
        ),
      );
    }
    const noProviderReady = (error: TextGenerationError) =>
      new TextGenerationError({
        operation,
        detail: cannotRun(error)
          ? "No installed provider can write this text on its own. Set one up in Settings → Providers, or pick a model in Settings → Threads → Text generation model."
          : error.detail,
        noProviderReady: true,
        cause: error.cause,
      });
    const attempt = (
      target: ModelSelection,
      rejected: ReadonlyArray<ModelSelection>,
    ): ReturnType<typeof run> =>
      run(target).pipe(
        // A first probe still pending, a binary removed since the last one, or a listed model that
        // the agent's sessions do not offer only shows up here.
        Effect.catchIf(cannotRun, (error) =>
          fallbackFrom([...rejected, target], false).pipe(
            Effect.flatMap((fallback) =>
              fallback === null
                ? Effect.fail(noProviderReady(error))
                : Effect.logWarning("text generation provider cannot run the model; retrying", {
                    operation,
                    from: target.instanceId,
                    to: fallback.instanceId,
                  }).pipe(Effect.andThen(attempt(fallback, [...rejected, target]))),
            ),
          ),
        ),
      );
    return yield* isLastResort
      ? run(selection).pipe(Effect.mapError(noProviderReady))
      : attempt(selection, []);
  });
  return TextGeneration.of({
    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function* (input) {
      const operation = "generateCommitMessage";
      const cwd = yield* startIn(operation, input.cwd);
      return yield* generate(operation, input.modelSelection, input, (service, modelSelection) =>
        service.generateCommitMessage({ ...input, cwd, modelSelection }),
      );
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function* (input) {
      const operation = "generatePrContent";
      const cwd = yield* startIn(operation, input.cwd);
      return yield* generate(operation, input.modelSelection, input, (service, modelSelection) =>
        service.generatePrContent({ ...input, cwd, modelSelection }),
      );
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function* (input) {
      const operation = "generateBranchName";
      const cwd = yield* startIn(operation, input.cwd);
      return yield* generate(operation, input.modelSelection, input, (service, modelSelection) =>
        service.generateBranchName({ ...input, cwd, modelSelection }),
      );
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function* (input) {
      const operation = "generateReviewGuide";
      const cwd = yield* startIn(operation, input.cwd);
      return yield* generate(operation, input.modelSelection, input, (service, modelSelection) =>
        service.generateReviewGuide({ ...input, cwd, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function* (input) {
      const operation = "generateTranscriptionPostProcessing";
      const cwd = yield* startIn(operation, input.cwd);
      return yield* generate(operation, input.modelSelection, {}, (service, modelSelection) =>
        service.generateTranscriptionPostProcessing({ ...input, cwd, modelSelection }),
      );
    }),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function* (input) {
      const operation = "generateThreadTitle";
      const cwd = yield* startIn(operation, input.cwd);
      return yield* generate(
        operation,
        input.modelSelection,
        input,
        (textGeneration, modelSelection) =>
          Effect.gen(function* () {
            const linkedContext =
              input.linkedContext ??
              (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
                Effect.provideService(
                  SourceControlProviderRegistry.SourceControlProviderRegistry,
                  sourceControl,
                ),
              ));
            return yield* textGeneration.generateThreadTitle({
              ...input,
              cwd,
              linkedContext,
              modelSelection,
            });
          }),
      );
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make).pipe(
  Layer.provideMerge(TextGenerators.layer),
);

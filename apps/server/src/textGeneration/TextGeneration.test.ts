import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings as ServerSettingsValue,
  TextGenerationError,
} from "@yunoo/contracts";
import type { ProviderInstance } from "@yunoo/provider-core/server/driver";
import type { DeepPartial } from "@yunoo/shared/Struct";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";

import * as ServerConfig from "../config.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as TextGeneration from "./TextGeneration.ts";
import * as TextGenerators from "./TextGenerators.ts";

const codex = ProviderInstanceId.make("codex");
const claude = ProviderInstanceId.make("claudeAgent");
const omp = ProviderInstanceId.make("omp");
const projectId = ProjectId.make("project-a");
const ompEnabled = { [omp]: { driver: ProviderDriverKind.make("omp"), enabled: true } };
const claudeHaiku = { instanceId: claude, model: "claude-haiku-5-5" };
const ompHaiku = { instanceId: omp, model: "anthropic/claude-haiku-5-5" };

/** Where a text is written: any folder, and the server's own when it is one of the bots'. */
const layerFolders = ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-text-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

type State = "ready" | "missing" | "signed out" | "first check" | "model not offered";

const snapshotFor = (
  instanceId: ProviderInstanceId,
  state: State,
  models: ReadonlyArray<string>,
): ServerProvider => ({
  instanceId,
  driver: ProviderDriverKind.make(instanceId),
  enabled: true,
  installed: state !== "missing" && state !== "first check",
  status:
    state === "ready" || state === "model not offered"
      ? "ready"
      : state === "first check"
        ? "warning"
        : "error",
  auth: { status: state === "signed out" ? "unauthenticated" : "unknown" },
  version: null,
  checkedAt: "1970-01-01T00:00:00Z",
  models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
  slashCommands: [],
  skills: [],
});

/** Codex is never on the machine; the others are as given, and a "first check" ends ready. */
const setup = Effect.fn("setup")(function* (input: {
  readonly claude?: State;
  readonly omp?: State;
  readonly ompModels?: ReadonlyArray<string>;
  readonly settings?: DeepPartial<ServerSettingsValue>;
}) {
  const calls: ModelSelection[] = [];
  const folders: string[] = [];
  const instance = (
    instanceId: ProviderInstanceId,
    state: State,
    models: ReadonlyArray<string>,
  ) => {
    let current = snapshotFor(instanceId, state, state === "first check" ? [] : models);
    const answer = (selection: ModelSelection) =>
      Effect.sync(() => calls.push(selection)).pipe(
        Effect.andThen(
          state === "missing"
            ? Effect.fail(
                new TextGenerationError({
                  operation: "test",
                  detail: `${instanceId} is required but not available on PATH.`,
                  cause: PlatformError.systemError({
                    _tag: "NotFound",
                    module: "ChildProcess",
                    method: "spawn",
                  }),
                }),
              )
            : state === "model not offered"
              ? Effect.fail(
                  new TextGenerationError({
                    operation: "test",
                    detail: `The agent does not offer the model "${selection.model}".`,
                    modelNotOffered: true,
                  }),
                )
              : state === "signed out"
                ? Effect.fail(
                    new TextGenerationError({ operation: "test", detail: "Please sign in." }),
                  )
                : Effect.void,
        ),
      );
    return {
      instanceId,
      driverKind: current.driver,
      continuationIdentity: { driverKind: current.driver, continuationKey: instanceId },
      displayName: undefined,
      enabled: true,
      snapshot: {
        getSnapshot: Effect.sync(() => current),
        isAwaitingFirstCheck: Effect.sync(() => current.status === "warning"),
        refresh: Effect.sync(() => (current = snapshotFor(instanceId, "ready", models))),
      } as ProviderInstance["snapshot"],
      orchestrationAdapter: {} as ProviderInstance["orchestrationAdapter"],
      textGeneration: TextGeneration.TextGeneration.of({
        generatePrContent: (request) =>
          answer(request.modelSelection).pipe(Effect.as({ title: "Title", body: "" })),
        generateReviewGuide: () => Effect.die("unused"),
        generateTranscriptionPostProcessing: () => Effect.die("unused"),
        generateCommitMessage: (request) =>
          answer(request.modelSelection).pipe(Effect.as({ subject: "Subject", body: "" })),
        generateBranchName: (request) => {
          folders.push(request.cwd);
          return answer(request.modelSelection).pipe(Effect.as({ branch: "generated" }));
        },
        generateThreadTitle: (request) =>
          answer(request.modelSelection).pipe(Effect.as({ title: "Generated" })),
      }),
    } satisfies ProviderInstance;
  };
  const instances = [
    instance(codex, "missing", []),
    ...(input.claude === undefined ? [] : [instance(claude, input.claude, [claudeHaiku.model])]),
    ...(input.omp === undefined
      ? []
      : [
          instance(
            omp,
            input.omp,
            input.ompModels ?? ["default", "anthropic/claude-opus-5-6", ompHaiku.model],
          ),
        ]),
  ];
  const service = yield* TextGeneration.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
          listInstances: Effect.succeed(instances),
          getInstance: (id) =>
            Effect.succeed(instances.find((candidate) => candidate.instanceId === id)),
        }),
        ServerSettings.layerTest(input.settings ?? {}),
        Layer.mock(TextGenerators.TextGenerators)({ runner: () => Effect.undefined }),
        Layer.mock(SourceControlProviderRegistry.SourceControlProviderRegistry)({
          resolveLink: () => Effect.die("unused"),
        }),
        ProviderInstallationGate.layer,
        layerFolders,
      ),
    ),
  );
  /** The provider that wrote the text; Codex may be tried first while its check is pending. */
  const writers = () => calls.filter((selection) => selection.instanceId !== codex);
  return { service, calls, folders, writers };
});

const branchName = {
  cwd: "/tmp",
  message: "Fix the login redirect",
  modelSelection: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
  projectId,
};

it.effect("writes with Claude's light model when only Claude is installed", () =>
  Effect.gen(function* () {
    const { service, writers } = yield* setup({ claude: "ready" });
    yield* service.generateBranchName(branchName);
    expect(writers()).toEqual([claudeHaiku]);
  }),
);

it.effect("starts the owner's agent at the project's own path, a link included", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-text-link-" });
    yield* fs.makeDirectory(`${root}/project`);
    yield* fs.symlink(`${root}/project`, `${root}/link`);
    const { service, folders } = yield* setup({ claude: "ready" });
    yield* service.generateBranchName({ ...branchName, cwd: `${root}/link` });
    expect(new Set(folders)).toEqual(new Set([`${root}/link`]));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("never starts the owner's agent in a folder of the protected bots", () =>
  Effect.gen(function* () {
    const { service, calls, folders } = yield* setup({ claude: "ready" });
    const cwd = "/var/lib/yunoo-bots/work/p1-abc-tasks/t1";
    yield* service.generateBranchName({ ...branchName, cwd });
    expect(folders.length).toBeGreaterThan(0);
    // The prompt holds what the text is about: an empty folder of the server's does.
    for (const folder of folders) expect(folder).toMatch(/bots-text$/);
    // A guide reads the checkout itself, so it says why there is none.
    calls.length = 0;
    const error = yield* Effect.flip(
      service.generateReviewGuide({
        cwd,
        projectCwd: "/tmp",
        number: 1,
        title: "Title",
        description: "",
        baseBranch: "main",
        baseCommit: "abc",
        settledReview: "",
        modelSelection: claudeHaiku,
      }),
    );
    expect(error.detail).toContain("belongs to the protected bots");
    expect(calls).toEqual([]);
  }),
);

it.effect("writes with a light OhMyPi model when only OhMyPi is installed", () =>
  Effect.gen(function* () {
    const { service, writers } = yield* setup({
      claude: "missing",
      omp: "ready",
      settings: { providerInstances: ompEnabled },
    });
    yield* service.generateBranchName(branchName);
    yield* service.generateThreadTitle({ ...branchName, linkedContext: "" });
    yield* service.generateCommitMessage({
      ...branchName,
      branch: null,
      stagedSummary: "",
      stagedPatch: "",
    });
    expect(writers()).toEqual([ompHaiku, ompHaiku, ompHaiku]);
  }),
);

it.effect.each([
  { name: "the thread's OhMyPi", thread: omp, serverDefault: claude, writer: ompHaiku },
  { name: "the thread's Claude", thread: claude, serverDefault: omp, writer: claudeHaiku },
  { name: "the server's default", thread: undefined, serverDefault: omp, writer: ompHaiku },
  {
    name: "the server's default for a Codex thread",
    thread: codex,
    serverDefault: omp,
    writer: ompHaiku,
  },
])("with Claude and OhMyPi installed, writes with $name", ({ thread, serverDefault, writer }) =>
  Effect.gen(function* () {
    for (const codexEnabled of [true, false]) {
      const settings = {
        providerInstances: {
          ...ompEnabled,
          [codex]: { driver: ProviderDriverKind.make("codex"), enabled: codexEnabled },
        },
        defaultModelSelection: { instanceId: serverDefault, model: "large-model" },
      };
      const { service, writers } = yield* setup({ claude: "ready", omp: "ready", settings });
      yield* service.generateBranchName({
        ...branchName,
        // With Codex turned off, the settings already name Claude.
        modelSelection: codexEnabled ? branchName.modelSelection : claudeHaiku,
        threadInstanceId: thread,
      });
      expect(writers()).toEqual([writer]);
    }
  }),
);

it.effect.each(["claude", "omp"] as const)(
  "waits for the first check of %s after a server start",
  (provider) =>
    Effect.gen(function* () {
      const { service, writers } = yield* setup({
        [provider]: "first check",
        settings: { providerInstances: ompEnabled },
      });
      yield* service.generateBranchName(branchName);
      expect(writers()).toEqual([provider === "claude" ? claudeHaiku : ompHaiku]);
    }),
);

it.effect.each([
  { name: "nothing else is installed", input: {} },
  { name: "Claude is signed out", input: { claude: "signed out" } },
  // OhMyPi's own default can be a large model, so it is never used unasked.
  {
    name: "OhMyPi lists no light model",
    input: { omp: "ready", ompModels: ["default", "anthropic/claude-opus-5-6"] },
  },
] as const)("says that no provider is ready when $name", ({ input }) =>
  Effect.gen(function* () {
    const { service, writers } = yield* setup({
      ...input,
      settings: { providerInstances: ompEnabled },
    });
    const error = yield* Effect.flip(service.generateBranchName(branchName));
    expect(error.noProviderReady).toBe(true);
    expect(error.detail).not.toContain("codex");
    expect(writers()).toEqual([]);
  }),
);

it.effect("moves on when OhMyPi lists a light model its sessions do not offer", () =>
  Effect.gen(function* () {
    const settings = {
      providerInstances: ompEnabled,
      defaultModelSelection: { instanceId: omp, model: "default" },
    };
    const both = yield* setup({ claude: "ready", omp: "model not offered", settings });
    yield* both.service.generateBranchName(branchName);
    expect(both.writers()).toEqual([ompHaiku, claudeHaiku]);

    const alone = yield* setup({ omp: "model not offered", settings });
    const error = yield* Effect.flip(alone.service.generateBranchName(branchName));
    expect(alone.writers()).toEqual([ompHaiku]);
    expect(error.noProviderReady).toBe(true);
  }),
);

it.effect("names the setting when the picked OhMyPi model is not offered", () =>
  Effect.gen(function* () {
    const picked = { ...branchName.modelSelection, ...ompHaiku };
    const { service, calls } = yield* setup({
      claude: "ready",
      omp: "model not offered",
      settings: { providerInstances: ompEnabled, textGenerationModelSelection: picked },
    });
    const error = yield* Effect.flip(
      service.generateBranchName({ ...branchName, modelSelection: picked }),
    );
    expect(calls).toEqual([picked]);
    expect(error.noProviderReady).toBeUndefined();
    expect(error.detail).toContain("does not offer the model");
    expect(error.detail).toContain("Settings → Threads");
  }),
);

it.effect.each([
  { setting: "textGenerationModelSelection", where: "Settings → Threads" },
  { setting: "sourceControlWriterModelSelection", where: "Settings → Source control & issues" },
] as const)("never replaces a model picked in $setting", ({ setting, where }) =>
  Effect.gen(function* () {
    const picked = { ...branchName.modelSelection, model: "gpt-6-astra" };
    const { service, calls } = yield* setup({ claude: "ready", settings: { [setting]: picked } });
    const error = yield* Effect.flip(
      service.generateBranchName({ ...branchName, modelSelection: picked }),
    );
    expect(calls).toEqual([picked]);
    expect(error.noProviderReady).toBeUndefined();
    expect(error.detail).toContain("not available on PATH");
    expect(error.detail).toContain(where);
  }),
);

it.effect("never replaces a model picked for the project", () =>
  Effect.gen(function* () {
    const picked = { instanceId: codex, model: "gpt-6-astra" };
    const { service, calls } = yield* setup({
      claude: "ready",
      settings: {
        projectSettingsOverrides: { [projectId]: { textGenerationModelSelection: picked } },
      },
    });
    yield* Effect.flip(service.generateBranchName({ ...branchName, modelSelection: picked }));
    expect(calls).toEqual([picked]);
  }),
);

import {
  isRuntimeModeAbove,
  linkOriginIsFenced,
  managedRuntimeModeCeilingMessage,
  ModelSelection,
  OrchestrationV2AppThread,
  ProjectId,
  ProviderInstanceId,
  RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import { AUTOMATION_DRAFT_THREAD_PREFIX, botInstructions } from "../bots/botTask.ts";
import * as BotSecrets from "../bots/BotSecrets.ts";
import { spaceMates } from "../bots/spaceMates.ts";
import { secretsRevision, threadSecrets } from "../bots/threadSecrets.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as ServerSettings from "../serverSettings.ts";
import * as BotAccount from "../protect/BotAccount.ts";
import { chatFolder, givenTask } from "../protect/botFolders.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectStore from "./ProjectStore.ts";

export class RuntimePolicyResolveError extends Schema.TaggedError<RuntimePolicyResolveError>()(
  "RuntimePolicyResolveError",
  {
    projectId: ProjectId,
    providerInstanceId: ProviderInstanceId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to resolve runtime policy for provider instance ${this.providerInstanceId} in project ${this.projectId}.`;
  }
}

/**
 * A turn would start in a mode above the policy's ceiling. The orchestrator refuses those when
 * they are dispatched; this catches the ones it never saw, such as a run resumed after a restart
 * on a thread whose mode predates the policy.
 */
export class RuntimePolicyAboveCeilingError extends Schema.TaggedError<RuntimePolicyAboveCeilingError>()(
  "RuntimePolicyAboveCeilingError",
  {
    threadId: ThreadId,
    runtimeMode: RuntimeMode,
    maxRuntimeMode: RuntimeMode,
    organization: Schema.String,
  },
) {
  override get message(): string {
    return `${managedRuntimeModeCeilingMessage(this.organization, this.maxRuntimeMode)} Switch this thread's mode to continue.`;
  }
}

export const isRuntimePolicyAboveCeilingError = Schema.is(RuntimePolicyAboveCeilingError);

export const RuntimePolicyV2Error = Schema.Union([
  RuntimePolicyResolveError,
  RuntimePolicyAboveCeilingError,
]);
export type RuntimePolicyV2Error = typeof RuntimePolicyV2Error.Type;

export const RuntimePolicyV2Override = Schema.Struct({
  cwd: Schema.optional(Schema.String),
  approvalPolicy: Schema.optional(Schema.Unknown),
  sandboxPolicy: Schema.optional(Schema.Unknown),
  reasoningEffort: Schema.optional(Schema.String),
});
export type RuntimePolicyV2Override = typeof RuntimePolicyV2Override.Type;

type SkillsOff = {
  readonly names: ReadonlyArray<string>;
  readonly paths: ReadonlyArray<string>;
};

export interface RuntimePolicyV2Shape {
  readonly resolve: (input: {
    readonly thread: OrchestrationV2AppThread;
    readonly modelSelection: ModelSelection;
  }) => Effect.Effect<ProviderAdapter.ProviderAdapterV2RuntimePolicy, RuntimePolicyV2Error>;
}

export class RuntimePolicyV2 extends Context.Service<RuntimePolicyV2, RuntimePolicyV2Shape>()(
  "yunoo/orchestration-v2/RuntimePolicy/RuntimePolicyV2",
) {}

export function providerRuntimeMode(
  runtimeMode: RuntimeMode,
  supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined,
): RuntimeMode {
  return supportedRuntimeModes === undefined ||
    supportedRuntimeModes.length === 0 ||
    supportedRuntimeModes.includes(runtimeMode)
    ? runtimeMode
    : "approval-required";
}

const refuseAboveCeiling = (
  managedPolicy: ServerSettings.ServerSettingsService["Service"]["managedPolicy"],
  thread: OrchestrationV2AppThread,
) => {
  const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
  return managedPolicy !== undefined &&
    maxRuntimeMode !== undefined &&
    isRuntimeModeAbove(thread.runtimeMode, maxRuntimeMode)
    ? Effect.fail(
        new RuntimePolicyAboveCeilingError({
          threadId: thread.id,
          runtimeMode: thread.runtimeMode,
          maxRuntimeMode,
          organization: managedPolicy.organization,
        }),
      )
    : Effect.void;
};

/** Lays the policy's ceiling over another runtime policy, as `layerFromProjectStore` does. */
export const layerEnforcingCeiling: Layer.Layer<
  RuntimePolicyV2,
  never,
  RuntimePolicyV2 | ServerSettings.ServerSettingsService
> = Layer.effect(
  RuntimePolicyV2,
  Effect.gen(function* () {
    const base = yield* RuntimePolicyV2;
    const { managedPolicy } = yield* ServerSettings.ServerSettingsService;
    return RuntimePolicyV2.of({
      resolve: Effect.fn("RuntimePolicyV2.resolveWithinCeiling")(function* (input) {
        yield* refuseAboveCeiling(managedPolicy, input.thread);
        return yield* base.resolve(input);
      }),
    });
  }),
);

export const layerFromProjectStore: Layer.Layer<
  RuntimePolicyV2,
  never,
  | FileSystem.FileSystem
  | Path.Path
  | ProjectStore.ProjectStoreV2
  | ProviderInstanceRegistry.ProviderInstanceRegistry
  | ServerConfig.ServerConfig
  | ServerSettings.ServerSettingsService
  | SqlClient.SqlClient
  | WorkspaceFolders.WorkspaceFolders
> = Layer.effect(
  RuntimePolicyV2,
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    const workspaceFolders = yield* WorkspaceFolders.WorkspaceFolders;
    const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    // The same ceiling the orchestrator enforces, fixed for the server's life.
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const { managedPolicy } = serverSettings;
    const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
    const bots = yield* Effect.serviceOption(Bots.Bots);
    const botSecrets = yield* Effect.serviceOption(BotSecrets.BotSecrets);
    const sql = yield* SqlClient.SqlClient;
    const botAccount = yield* Effect.serviceOption(BotAccount.BotAccount);
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const real = (target: string) =>
      fileSystem.realPath(target).pipe(Effect.orElseSucceed(() => path.resolve(target)));
    const scratchRoot = yield* real(ManagedProjectFolders.scratchFolderRoot(config.baseDir, path));
    // ponytail: grows by one id per broken bot thread for the server's life.
    const loggedBotFailures = new Set<ThreadId>();
    return RuntimePolicyV2.of({
      resolve: Effect.fn("RuntimePolicyV2.resolve")(function* (input) {
        yield* refuseAboveCeiling(managedPolicy, input.thread);
        const instance = yield* providerInstances.getInstance(input.modelSelection.instanceId);
        const supportedRuntimeModes =
          instance === undefined
            ? undefined
            : (yield* instance.snapshot.getSnapshot).supportedRuntimeModes;
        const threadCwd =
          input.thread.worktreePath ??
          (yield* projects.get(input.thread.projectId).pipe(
            Effect.mapError(
              (cause) =>
                new RuntimePolicyResolveError({
                  projectId: input.thread.projectId,
                  providerInstanceId: input.modelSelection.instanceId,
                  cause,
                }),
            ),
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.fail(
                    new RuntimePolicyResolveError({
                      projectId: input.thread.projectId,
                      providerInstanceId: input.modelSelection.instanceId,
                      cause: "Project not found.",
                    }),
                  ),
                onSome: (project) => Effect.succeed(project.workspaceRoot),
              }),
            ),
          ));
        const botId = input.thread.botId;
        const botThread = botId !== undefined || input.thread.originBot !== undefined;
        const isProtected =
          botThread && Option.isSome(botAccount) && (yield* botAccount.value.isOn);
        // Under protection a bot's main chat works in a folder of the bots', filled from its own.
        const chat = isProtected ? chatFolder(path, config, threadCwd) : undefined;
        const cwd = chat?.to ?? threadCwd;
        // The turn can still run in its own cwd, as a single-folder thread does.
        const workspace = yield* workspaceFolders
          .forThread({
            projectId: input.thread.projectId,
            worktreePath: input.thread.worktreePath,
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Could not resolve the thread's tracked folders.", cause).pipe(
                Effect.as(undefined),
              ),
            ),
          );
        // A skill being written or tried, known from the drafts, never from the thread's id.
        const draftThread = Option.isNone(bots)
          ? null
          : yield* bots.value.skillDraftThread({
              id: input.thread.id,
              rootThreadId: input.thread.lineage.rootThreadId,
              botId: input.thread.botId,
            });
        // Unknown, a thread is held as both a trial and a draft: the strictest of the two.
        const asTrial = draftThread?.role === "trial" || draftThread?.role === "unknown";
        const asDraft = draftThread?.role === "draft" || draftThread?.role === "unknown";
        // A draft's folder is the bot's working folder: settings it left there are not loaded.
        if (draftThread?.role === "draft" && Option.isSome(bots)) {
          yield* bots.value.clearDraftAgentSettings(draftThread.draft);
        }
        // Unread, its keys are not none: the bot is told, and the change reaches its agent as one.
        const secrets =
          botId === undefined || Option.isNone(botSecrets)
            ? []
            : yield* threadSecrets({
                botId,
                instanceId: input.modelSelection.instanceId,
                asBots: isProtected,
              }).pipe(
                Effect.provideService(BotSecrets.BotSecrets, botSecrets.value),
                Effect.provideService(ServerSettings.ServerSettingsService, serverSettings),
                Effect.orElseSucceed(() => "unreadable" as const),
              );
        const revision =
          secrets === "unreadable"
            ? ProviderAdapter.UNREADABLE_BOT_SECRETS
            : secretsRevision(secrets);
        // A deleted or unreadable bot leaves its threads readable; they go on as plain threads.
        const bot =
          botId === undefined || Option.isNone(bots)
            ? undefined
            : yield* Effect.all([
                bots.value.get(botId),
                bots.value.list,
                // Unread, it is told of no other bot, rather than of one it can't write to.
                spaceMates(botId).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                  Effect.catch((cause) =>
                    Effect.logWarning("A bot's space could not be read.", { botId, cause }).pipe(
                      Effect.as(() => false),
                    ),
                  ),
                ),
              ]).pipe(
                Effect.flatMap(([details, { bots: all }, isMate]) =>
                  Effect.forEach(details.projects, (projectId) =>
                    projects.get(projectId).pipe(
                      Effect.flatMap((found) =>
                        Option.isNone(found) || found.value.archivedAt !== null
                          ? Effect.succeedNone
                          : real(found.value.workspaceRoot).pipe(
                              Effect.map((root) =>
                                root === scratchRoot
                                  ? Option.none()
                                  : Option.some({ id: projectId, title: found.value.title, root }),
                              ),
                            ),
                      ),
                      Effect.orElseSucceed(() => Option.none()),
                    ),
                  ).pipe(
                    Effect.flatMap((found) => {
                      const resolved = found.flatMap((project) =>
                        Option.isSome(project) ? [project.value] : [],
                      );
                      // Checked skills of the bot's projects reach a Claude bot through its prompt.
                      return bots.value
                        .task(
                          botId,
                          resolved.map((project) => project.root),
                        )
                        .pipe(
                          // On Claude Code and Codex, each skill comes in the version its rule picks
                          // for this thread's folder; other agents keep the bot's lists as they are.
                          Effect.flatMap(
                            Effect.fnUntraced(function* (task) {
                              const agent =
                                instance?.driverKind === "claudeAgent"
                                  ? "claude"
                                  : instance?.driverKind === "codex"
                                    ? "codex"
                                    : undefined;
                              if (agent === undefined) {
                                yield* bots.value.noteUnplanned(input.thread.id);
                                return {
                                  task,
                                  replacedOwn: [] as ReadonlyArray<string>,
                                  planned: null as SkillsOff | null,
                                };
                              }
                              const found = yield* bots.value
                                .skillPlan({
                                  id: botId,
                                  agent,
                                  projectRoot: cwd,
                                  projectRoots: resolved.map((project) => project.root),
                                  homeClosed: isProtected,
                                  // A draft's trial, and what it opens, get the draft it tries.
                                  threadId:
                                    draftThread?.role === "trial" &&
                                    draftThread.draft.trial !== undefined
                                      ? draftThread.draft.trial.threadId
                                      : input.thread.id,
                                  givenTo: input.thread.id,
                                })
                                .pipe(
                                  // Unplanned, the bot keeps its instructions and its own lists,
                                  // as on another agent; the log says why.
                                  Effect.tapError((cause) =>
                                    loggedBotFailures.has(input.thread.id)
                                      ? Effect.void
                                      : Effect.sync(() =>
                                          loggedBotFailures.add(input.thread.id),
                                        ).pipe(
                                          Effect.andThen(
                                            Effect.logWarning(
                                              "A bot thread runs without its skill plan: it could not be read.",
                                              { threadId: input.thread.id, botId, cause },
                                            ),
                                          ),
                                        ),
                                  ),
                                  Effect.option,
                                );
                              if (Option.isNone(found)) {
                                return {
                                  task,
                                  replacedOwn: [] as ReadonlyArray<string>,
                                  planned: null as SkillsOff | null,
                                };
                              }
                              const plan = found.value;
                              return {
                                task: {
                                  ...task,
                                  skills: task.skills.filter(
                                    (skill) => !plan.ownBeaten.includes(skill.name),
                                  ),
                                  sharedSkills: plan.prompt,
                                },
                                replacedOwn: plan.ownBeaten,
                                // The agent's own copies the same plan turns off.
                                planned: {
                                  names: plan.offNames,
                                  paths: plan.offPaths,
                                } as SkillsOff | null,
                              };
                            }),
                          ),
                          Effect.map(({ task, planned, replacedOwn }) => ({
                            // The bots' account reads copies, never the owner's files.
                            ...(isProtected
                              ? givenTask(path, config.stateDir, task)
                              : { task, files: undefined }),
                            planned,
                            replacedOwn,
                            teammates: all.filter(({ id }) => id !== botId && isMate(id)),
                            projects: resolved.map(({ id, title }) => ({ id, title })),
                          })),
                        );
                    }),
                  ),
                ),
                Effect.map(
                  ({ task, files, planned, replacedOwn, teammates, projects: botProjects }) => ({
                    given: files,
                    policy: {
                      instructions: botInstructions(task, teammates, botProjects, {
                        sharedSkills: planned !== null || instance?.driverKind === "claudeAgent",
                        mainChat: task.bot.mainThreadId === input.thread.id,
                        skillDraft: draftThread?.role === "draft",
                        // Words alone, no right: the thread's id is enough to tell.
                        automationDraft: input.thread.id.startsWith(AUTOMATION_DRAFT_THREAD_PREFIX),
                        memoryReadOnly:
                          input.thread.linkOrigin !== undefined &&
                          linkOriginIsFenced(input.thread.linkOrigin),
                        replacedOwn,
                        isProtected,
                        secrets,
                      }),
                      soulPath: task.soulPath,
                      memoryDir: task.memoryDir,
                      memoryIndexPath: task.memoryIndexPath,
                      skillsDir: task.skillsDir,
                      skills: task.bot.skills,
                      ownSkillDirs: task.skills.map((skill) => path.dirname(skill.path)),
                      sharedSkillDirs: task.sharedSkills.map((skill) => path.dirname(skill.path)),
                      ...(planned === null ? {} : { skillsOff: planned }),
                      ...(asDraft ? { skillDraft: true } : {}),
                      ...(revision === undefined ? {} : { secretsRevision: revision }),
                    },
                  }),
                ),
                Effect.catch((cause) =>
                  Effect.gen(function* () {
                    yield* bots.value.noteUnplanned(input.thread.id);
                    if (!loggedBotFailures.has(input.thread.id)) {
                      loggedBotFailures.add(input.thread.id);
                      const log =
                        cause._tag === "BotNotFoundError" ? Effect.logWarning : Effect.logError;
                      yield* log("A bot thread runs as a plain thread: its bot can't be read.", {
                        threadId: input.thread.id,
                        botId,
                        cause,
                      });
                    }
                    return undefined;
                  }),
                ),
              );
        const folderBot = botId ?? chat?.botId;
        return ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
          // A trial stays supervised, whatever its thread was set to since.
          runtimeMode: providerRuntimeMode(
            asTrial ? "approval-required" : input.thread.runtimeMode,
            supportedRuntimeModes,
          ),
          interactionMode: input.thread.interactionMode,
          cwd,
          ...(maxRuntimeMode === undefined ? {} : { maxRuntimeMode }),
          ...(workspace === undefined || workspace.folders.length === 0 ? {} : { workspace }),
          ...(bot === undefined ? {} : { bot: bot.policy }),
          // A thread opened from a bot's work is the bots' too: it never runs as the owner.
          ...(botThread ? { botThread: true as const } : {}),
          ...(folderBot === undefined || (bot?.given === undefined && chat === undefined)
            ? {}
            : {
                botFolders: {
                  botId: folderBot,
                  given: bot?.given ?? [],
                  ...(chat === undefined ? {} : { chat: { from: chat.from, to: chat.to } }),
                },
              }),
        });
      }),
    });
  }),
);

export function layerWithOverride(
  override: RuntimePolicyV2Override,
): Layer.Layer<RuntimePolicyV2, never, RuntimePolicyV2> {
  return Layer.effect(
    RuntimePolicyV2,
    Effect.gen(function* () {
      const base = yield* RuntimePolicyV2;
      return {
        resolve: (input) =>
          base.resolve(input).pipe(
            Effect.map((policy) =>
              ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
                ...policy,
                ...(override.cwd === undefined ? {} : { cwd: override.cwd }),
                ...(override.approvalPolicy === undefined
                  ? {}
                  : { approvalPolicy: override.approvalPolicy }),
                ...(override.sandboxPolicy === undefined
                  ? {}
                  : { sandboxPolicy: override.sandboxPolicy }),
                ...(override.reasoningEffort === undefined
                  ? {}
                  : { reasoningEffort: override.reasoningEffort }),
              }),
            ),
          ),
      } satisfies RuntimePolicyV2Shape;
    }),
  );
}

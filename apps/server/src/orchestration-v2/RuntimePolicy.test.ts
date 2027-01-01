import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  BotNotFoundError,
  BotSecretId,
  BotSecretStorageError,
  BotStorageError,
  ProviderDriverKind,
  type ManagedPolicySummary,
  type ModelSelection,
  type OrchestrationV2AppThread,
  ProjectId,
  ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import type { ProviderInstance } from "@yunoo/provider-core/server/driver";
import * as Bots from "../bots/Bots.ts";
import * as BotSecrets from "../bots/BotSecrets.ts";
import * as BotAccount from "../protect/BotAccount.ts";
import { givenRoot, serverKey } from "../protect/botFolders.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerConfig from "../config.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import { moveBots } from "../bots/spaceMates.testkit.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as TaskFolderStore from "../workspace/TaskFolderStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

const projectId = ProjectId.make("project:runtime-policy");
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = {
  instanceId: providerInstanceId,
  model: "gpt-5.5",
} satisfies ModelSelection;

function makeThread(input: {
  readonly now: DateTime.Utc;
  readonly worktreePath: string | null;
  readonly runtimeMode?: RuntimeMode;
}): OrchestrationV2AppThread {
  const threadId = ThreadId.make("thread:runtime-policy");
  return {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId,
    title: "Runtime policy",
    providerInstanceId,
    modelSelection,
    runtimeMode: input.runtimeMode ?? "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: input.worktreePath,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: threadId,
    },
    forkedFrom: null,
    createdAt: input.now,
    updatedAt: input.now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

const grokInstanceId = ProviderInstanceId.make("grok");
const antigravityInstanceId = ProviderInstanceId.make("antigravity");
const supportedRuntimeModesByInstance = new Map<ProviderInstanceId, ReadonlyArray<RuntimeMode>>([
  [grokInstanceId, ["approval-required", "auto", "full-access"]],
  [antigravityInstanceId, ["approval-required", "auto-accept-edits", "full-access"]],
]);
const providerInstanceFor = (instanceId: ProviderInstanceId) =>
  ({
    // On Codex a bot's thread gets a skill plan.
    ...(instanceId === providerInstanceId ? { driverKind: ProviderDriverKind.make("codex") } : {}),
    snapshot: {
      getSnapshot: Effect.succeed({
        supportedRuntimeModes: supportedRuntimeModesByInstance.get(instanceId),
      } as ServerProvider),
    },
  }) as ProviderInstance;

const noWorkspace = { folders: [], extraRoots: [] };
const trackedWorkspace = {
  folders: [
    { name: "api", path: "/project-root/api", isGitRepository: true },
    { name: "docs", path: "/elsewhere/docs", isGitRepository: false },
  ],
  extraRoots: ["/elsewhere/docs"],
};

const layerWorkspaceFoldersTest = Layer.mock(WorkspaceFolders.WorkspaceFolders)({
  forThread: (input) =>
    Effect.succeed(input.worktreePath === null ? trackedWorkspace : noWorkspace),
});

const projectRecord = (
  overrides: { readonly title?: string; readonly archivedAt?: string | null } = {},
) => ({
  projectId,
  title: overrides.title ?? "Project",
  workspaceRoot: "/project-root",
  defaultModelSelection: null,
  defaultThreadEnvMode: null,
  hasCustomTitle: false,
  autoPull: false,
  faviconPath: null,
  projectIcon: null,
  scripts: [],
  trackedFolders: [],
  pinnedAt: null,
  archivedAt: overrides.archivedAt ?? null,
  createdAt: "2026-06-21T00:00:00.000Z",
  updatedAt: "2026-06-21T00:00:00.000Z",
  deletedAt: null,
});

const layerDefaultProjectStore = Layer.mock(ProjectStore.ProjectStoreV2)({
  get: () => Effect.succeedSome(projectRecord()),
});

const layerWithPolicy = (
  policy?: ManagedPolicySummary,
  layerWorkspaceFolders: Layer.Layer<WorkspaceFolders.WorkspaceFolders> = layerWorkspaceFoldersTest,
  layerProjectStore: Layer.Layer<ProjectStore.ProjectStoreV2> = layerDefaultProjectStore,
) =>
  RuntimePolicy.layerFromProjectStore.pipe(
    Layer.provide(ServerSettings.layerTest({}, policy)),
    Layer.provide(ServerConfig.layerTest(process.cwd(), "/tmp/yunoo-runtime-policy")),
    Layer.provide(NodeServices.layer),
    Layer.provide(layerWorkspaceFolders),
    Layer.provide(
      Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        getInstance: (instanceId) => Effect.succeed(providerInstanceFor(instanceId)),
        listInstances: Effect.succeed([]),
        listUnavailable: Effect.succeed([]),
        streamChanges: Stream.empty,
        subscribeChanges: Effect.never,
      }),
    ),
    Layer.provide(layerProjectStore),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );

const layerTest = layerWithPolicy();

// The real folder resolution over a recorded task folder, for a project that tracks `/tracked/api`.
const layerTaskFolderStore = TaskFolderStore.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(NodeServices.layer),
);
const layerTaskFolderPolicy = layerWithPolicy(
  undefined,
  WorkspaceFolders.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerTaskFolderStore,
        Layer.mock(GitVcsDriver.GitVcsDriver)({}),
        Layer.mock(ProjectStore.ProjectStoreV2)({
          get: () =>
            Effect.succeedSome({
              projectId,
              workspaceRoot: "/project-root",
              trackedFolders: [{ name: "api", path: "/tracked/api" }],
            } as never),
        }),
      ),
    ),
    Layer.provide(NodeServices.layer),
    Layer.orDie,
  ),
).pipe(Layer.provideMerge(layerTaskFolderStore));

it.layer(layerTest)("RuntimePolicyV2", (it) => {
  it.effect("runs a mode the provider does not offer in Supervised", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const modeFor = (instanceId: ProviderInstanceId, runtimeMode: RuntimeMode) =>
        policy
          .resolve({
            thread: makeThread({ now, worktreePath: null, runtimeMode }),
            modelSelection: { instanceId, model: "test-model" },
          })
          .pipe(Effect.map((resolved) => resolved.runtimeMode));

      assert.equal(yield* modeFor(grokInstanceId, "auto-accept-edits"), "approval-required");
      assert.equal(yield* modeFor(grokInstanceId, "auto"), "auto");
      assert.equal(yield* modeFor(grokInstanceId, "full-access"), "full-access");
      assert.equal(yield* modeFor(providerInstanceId, "auto-accept-edits"), "auto-accept-edits");
    }),
  );
});

const arthur: Bots.BotTask = {
  bot: {
    id: BotId.make("arthur"),
    name: "Arthur",
    role: "Web developer",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [],
    model: null,
    effort: null,
    permissions: "auto-accept-edits",
    skills: ["tdd"],
    mergesAlone: false,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
    instructions: "Ship small pull requests.",
    folder: "/bots/arthur",
  },
  soulPath: "/bots/arthur/SOUL.md",
  skillsDir: "/bots/arthur/skills",
  memoryDir: "/bots/arthur/memory",
  memoryIndexPath: "/bots/arthur/MEMORY.md",
  memoryIndex: "",
  skills: [{ name: "review", path: "/bots/arthur/skills/review/SKILL.md" }],
  sharedSkills: [],
};

/** What each turn noted of its skills: the thread its plan was for, or that it had none. */
const noted: Array<string> = [];
const layerWithBots = layerTest.pipe(
  Layer.provide(
    Layer.mock(Bots.Bots)({
      skillDraftThread: () => Effect.succeed(null),
      // The plan can't be read: the thread keeps its bot.
      skillPlan: ({ givenTo }) =>
        Effect.sync(() => void noted.push(`planned ${givenTo}`)).pipe(
          Effect.andThen(new BotStorageError({ operation: "read", cause: "disk" })),
        ),
      noteUnplanned: (threadId) => Effect.sync(() => void noted.push(`unplanned ${threadId}`)),
      get: (id) =>
        id === arthur.bot.id
          ? Effect.succeed(arthur.bot)
          : Effect.fail(new BotNotFoundError({ id })),
      task: (id) =>
        id === arthur.bot.id ? Effect.succeed(arthur) : Effect.fail(new BotNotFoundError({ id })),
      list: Effect.succeed({
        bots: [arthur.bot, { ...arthur.bot, id: BotId.make("camille"), name: "Camille" }],
        broken: [],
      }),
    }),
  ),
);

// Made-up keys, Arthur's alone.
const KEY_VALUE = "made-up-value-0001";
const layerWithSecrets = layerWithBots.pipe(
  Layer.provide(
    Layer.mock(BotSecrets.BotSecrets)({
      of: (id) =>
        id === arthur.bot.id
          ? Effect.succeed(
              ["Reads the shop's\norders", ""].map((description, at) => ({
                id: BotSecretId.make(`key-${at}`),
                name: at === 0 ? "SHOP_KEY" : "MAIL_KEY",
                description,
                revision: `value-${at}`,
                value: Redacted.make(KEY_VALUE),
                insteadOf: [],
              })),
            )
          : Effect.succeed([]),
    }),
  ),
);

it.layer(layerWithSecrets)("RuntimePolicyV2 for a bot with keys", (it) => {
  it.effect("names its keys and what they are for, and holds no value", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolve = (instanceId: string, botId?: string) =>
        policy.resolve({
          thread: {
            ...makeThread({ now, worktreePath: "/wt" }),
            ...(botId === undefined ? {} : { botId: BotId.make(botId) }),
          },
          modelSelection: { instanceId: ProviderInstanceId.make(instanceId), model: "any" },
        });
      for (const agent of ["claudeAgent", "omp"]) {
        const resolved = yield* resolve(agent, "arthur");
        assert.include(
          resolved.bot?.instructions,
          "- SHOP_KEY: Reads the shop's orders\n- MAIL_KEY\n</keys>",
        );
        assert.match(resolved.bot?.secretsRevision ?? "", /^[0-9a-f]{16}$/);
        assert.notInclude(JSON.stringify(resolved), KEY_VALUE);
      }
      // An agent Yunoo hands no key to is told of none.
      for (const resolved of [yield* resolve("cursor", "arthur"), yield* resolve("claudeAgent")]) {
        assert.notInclude(JSON.stringify(resolved), "SHOP_KEY");
        assert.notProperty(resolved.bot ?? {}, "secretsRevision");
      }
    }),
  );
});

it.layer(
  layerWithBots.pipe(
    Layer.provide(
      Layer.mock(BotSecrets.BotSecrets)({
        of: () => Effect.fail(new BotSecretStorageError({ reason: "busy" })),
      }),
    ),
  ),
)("RuntimePolicyV2 for a bot whose keys cannot be read", (it) => {
  it.effect("says so, and the bot still works", () =>
    Effect.gen(function* () {
      const { bot } = yield* (yield* RuntimePolicy.RuntimePolicyV2).resolve({
        thread: {
          ...makeThread({ now: yield* DateTime.now, worktreePath: "/wt" }),
          botId: arthur.bot.id,
        },
        modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "any" },
      });
      assert.include(bot?.instructions, "could not be read");
      assert.strictEqual(bot?.secretsRevision, "unreadable");
    }),
  );
});

it.layer(layerWithBots)("RuntimePolicyV2 for a bot", (it) => {
  it.effect(
    "gives a bot thread the bot's prompt and memory, even unplanned, and a deleted bot's none",
    () =>
      Effect.gen(function* () {
        const policy = yield* RuntimePolicy.RuntimePolicyV2;
        const now = yield* DateTime.now;
        const botFor = (botId: string) =>
          policy
            .resolve({
              thread: { ...makeThread({ now, worktreePath: "/wt" }), botId: BotId.make(botId) },
              modelSelection,
            })
            .pipe(Effect.map((resolved) => resolved.bot));

        const bot = yield* botFor("arthur");
        assert.isTrue(bot?.instructions.includes("You are Arthur, Web developer"));
        assert.isTrue(bot?.instructions.includes("Ship small pull requests."));
        assert.isTrue(bot?.instructions.includes("- Camille (camille)"));
        assert.isFalse(bot?.instructions.includes("- Arthur (arthur)"));
        assert.equal(bot?.soulPath, "/bots/arthur/SOUL.md");
        assert.equal(bot?.memoryDir, "/bots/arthur/memory");
        assert.equal(bot?.memoryIndexPath, "/bots/arthur/MEMORY.md");
        assert.deepEqual(bot?.skills, ["tdd"]);
        assert.deepEqual(bot?.ownSkillDirs, ["/bots/arthur/skills/review"]);
        assert.isUndefined(yield* botFor("deleted"));

        // It is told of the bots it can write to, from the turn after a move.
        const camille = BotId.make("camille");
        yield* moveBots("shop", camille);
        const apart = (yield* botFor("arthur"))?.instructions ?? "";
        yield* moveBots(null, camille);
        assert.include(apart, "You are Arthur");
        assert.notInclude(apart, "Camille");
      }),
  );

  it.effect("tells a bot whether its task may add to its memory, by the link it came through", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const link = { sessionId: "laptop", label: "Laptop" };
      for (const [linkOrigin, mayAdd] of [
        [undefined, true],
        [{ ...link, access: "full-access" as const }, true],
        [{ ...link, access: "auto" as const, adopted: true as const }, true],
        [{ ...link, access: "auto" as const }, false],
        [link, false],
      ] as const) {
        const { bot } = yield* policy.resolve({
          thread: {
            ...makeThread({ now, worktreePath: "/wt" }),
            botId: BotId.make("arthur"),
            ...(linkOrigin === undefined ? {} : { linkOrigin }),
          },
          modelSelection,
        });
        assert.include(bot?.instructions, "Your memory is /bots/arthur/MEMORY.md");
        assert.equal(bot?.instructions.includes("call the `remember` tool"), mayAdd);
        assert.equal(bot?.instructions.includes("the `remember` tool refuses"), !mayAdd);
      }
    }),
  );

  it.effect("notes for its thread the skills each turn is given, or that none were chosen", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const notesOf = (botId: string, instanceId: ProviderInstanceId) => {
        noted.length = 0;
        return policy
          .resolve({
            thread: { ...makeThread({ now, worktreePath: "/wt" }), botId: BotId.make(botId) },
            modelSelection: { ...modelSelection, instanceId },
          })
          .pipe(Effect.map(() => [...noted]));
      };
      const thread = "thread:runtime-policy";
      assert.deepEqual(yield* notesOf("arthur", providerInstanceId), [`planned ${thread}`]);
      assert.deepEqual(yield* notesOf("arthur", grokInstanceId), [`unplanned ${thread}`]);
      assert.deepEqual(yield* notesOf("deleted", providerInstanceId), [`unplanned ${thread}`]);
    }),
  );
});

// Protection on: a bot's agent runs under an account that can't read any of the owner's folders.
let protectionOn = true;
const layerProtected = layerWithBots.pipe(
  Layer.provide(
    Layer.mock(BotAccount.BotAccount)({
      isOn: Effect.sync(() => protectionOn),
      bound: () => false,
      runsAsOwner: () => false,
      release: () => {},
      launch: () => undefined,
    }),
  ),
  // The one the policy itself is given.
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), "/tmp/yunoo-runtime-policy")),
  Layer.provideMerge(NodeServices.layer),
);

it.layer(layerProtected)("RuntimePolicyV2 for a protected bot", (it) => {
  it.effect("sends its main chat to a folder of the bots', and it to copies of its files", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const { botsDir, stateDir } = yield* ServerConfig.ServerConfig;
      const now = yield* DateTime.now;
      const resolve = (worktreePath: string) =>
        policy.resolve({
          thread: { ...makeThread({ now, worktreePath }), botId: BotId.make("arthur") },
          modelSelection,
        });
      const chat = `${botsDir}/arthur/chat`;
      const given = givenRoot(stateDir, "arthur");
      protectionOn = true;
      const inChat = yield* resolve(chat);
      const to = `/var/lib/yunoo-bots/chats/${serverKey(stateDir)}/arthur`;
      assert.equal(inChat.cwd, to);
      assert.deepEqual(inChat.botFolders?.chat, { from: chat, to });
      assert.equal(inChat.bot?.soulPath, `${given}/SOUL.md`);
      assert.equal(inChat.bot?.memoryDir, `${given}/memory`);
      assert.include(inChat.bot?.instructions, `Your memory is ${given}/MEMORY.md`);
      assert.include(inChat.bot?.instructions, `- review: ${given}/skills/review/SKILL.md`);
      assert.notInclude(inChat.bot?.instructions, "/bots/arthur/");
      assert.include(inChat.bot?.instructions, "<github>");
      // Its settings are never among what it is given.
      assert.deepEqual(
        inChat.botFolders?.given.map(({ from }) => from),
        ["SOUL.md", "MEMORY.md", "memory", "skills/review"].map((name) => `/bots/arthur/${name}`),
      );
      // Only that folder: another of the owner's stays theirs, and is refused at the start.
      for (const folder of [
        `${chat}/sub`,
        `${botsDir}/arthur`,
        `${botsDir}/arthur/skill-drafts/chat`,
        "/wt",
      ]) {
        const other = yield* resolve(folder);
        assert.equal(other.cwd, folder);
        assert.isUndefined(other.botFolders?.chat);
      }
      // Off again: its own folder and its own files, as before.
      protectionOn = false;
      const off = yield* resolve(chat);
      assert.equal(off.cwd, chat);
      assert.equal(off.bot?.soulPath, "/bots/arthur/SOUL.md");
      assert.notInclude(off.bot?.instructions, "<github>");
      assert.isUndefined(off.botFolders);
    }),
  );
});

// Drafts that don't read: a bot's thread is held as a trial and as a draft at once.
const layerUnknownDraft = layerTest.pipe(
  Layer.provide(
    Layer.mock(Bots.Bots)({
      skillDraftThread: () => Effect.succeed({ role: "unknown" as const }),
      skillPlan: () => Effect.fail(new BotStorageError({ operation: "read", cause: "disk" })),
      get: () => Effect.succeed(arthur.bot),
      task: () => Effect.succeed(arthur),
      list: Effect.succeed({ bots: [arthur.bot], broken: [] }),
    }),
  ),
);

it.layer(layerUnknownDraft)("RuntimePolicyV2 for an unknown draft thread", (it) => {
  it.effect("keeps it supervised, without a shell", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolved = yield* policy.resolve({
        thread: {
          ...makeThread({ now, worktreePath: "/wt", runtimeMode: "full-access" }),
          botId: arthur.bot.id,
        },
        modelSelection,
      });
      assert.equal(resolved.runtimeMode, "approval-required");
      assert.isTrue(resolved.bot?.skillDraft);
    }),
  );
});

const projectsOfArthur = ["live", "archived", "scratch", "missing"].map((name) =>
  ProjectId.make(`project:${name}`),
);
const layerBotProjects = layerWithPolicy(
  undefined,
  layerWorkspaceFoldersTest,
  Layer.mock(ProjectStore.ProjectStoreV2)({
    get: (id) =>
      Effect.succeedSome(
        id === "project:archived"
          ? projectRecord({ title: "Old", archivedAt: "2026-06-22T00:00:00.000Z" })
          : id === "project:scratch"
            ? {
                ...projectRecord({ title: "Scratch" }),
                workspaceRoot: "/tmp/yunoo-runtime-policy/scratch",
              }
            : projectRecord({ title: "Live" }),
      ).pipe(Effect.map((found) => (id === "project:missing" ? Option.none() : found))),
  }),
).pipe(
  Layer.provide(
    Layer.mock(Bots.Bots)({
      skillDraftThread: () => Effect.succeed(null),
      skillPlan: () => Effect.fail(new BotStorageError({ operation: "read", cause: "disk" })),
      get: () => Effect.succeed({ ...arthur.bot, projects: projectsOfArthur }),
      task: () => Effect.succeed({ ...arthur, bot: { ...arthur.bot, projects: projectsOfArthur } }),
      list: Effect.succeed({ bots: [arthur.bot], broken: [] }),
    }),
  ),
);

it.layer(layerBotProjects)("RuntimePolicyV2 lists a bot's projects", (it) => {
  it.effect("leaves out archived, scratch and missing ones", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolved = yield* policy.resolve({
        thread: { ...makeThread({ now, worktreePath: "/wt" }), botId: BotId.make("arthur") },
        modelSelection,
      });
      const instructions = resolved.bot?.instructions ?? "";
      assert.include(instructions, "- Live (project:live)");
      assert.notInclude(instructions, "project:archived");
      assert.notInclude(instructions, "project:scratch");
      assert.notInclude(instructions, "project:missing");
    }),
  );
});

it.layer(layerTaskFolderPolicy)("RuntimePolicyV2 in a task folder", (it) => {
  it.effect("reaches the task folder's worktrees, never the checkouts they were made from", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const taskFolders = yield* TaskFolderStore.TaskFolderStore;
      const worktreePath = "/worktrees/task/project-root";
      yield* taskFolders.put({
        root: "/worktrees/task",
        projectId,
        projectRoot: "/project-root",
        anchor: "/",
        projectPath: worktreePath,
        projectIsWorktree: true,
        repositories: [
          {
            repositoryPath: "/tracked/api",
            worktreePath: "/worktrees/task/tracked/api",
            name: "api",
          },
        ],
      });

      const { workspace } = yield* policy.resolve({
        thread: makeThread({ now: yield* DateTime.now, worktreePath }),
        modelSelection,
      });

      assert.deepEqual(
        { folders: workspace?.folders.map((folder) => folder.path), roots: workspace?.extraRoots },
        { folders: ["/worktrees/task/tracked/api"], roots: ["/worktrees/task/tracked/api"] },
      );
    }),
  );
});

it.layer(
  layerWithPolicy({
    organization: "Example Corp",
    lockedSettings: [],
    limits: { maxRuntimeMode: "auto-accept-edits" },
  }),
)("RuntimePolicyV2 under a runtime mode ceiling", (it) => {
  it.effect("refuses to start a turn above the ceiling, such as one resumed after a restart", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolve = (runtimeMode: RuntimeMode) =>
        policy.resolve({
          thread: makeThread({ now, worktreePath: "/work", runtimeMode }),
          modelSelection,
        });

      const refused = yield* resolve("full-access").pipe(Effect.flip);
      assert.equal(refused._tag, "RuntimePolicyAboveCeilingError");
      assert.equal(
        refused.message,
        "Example Corp limits threads to Auto-accept edits. Switch this thread's mode to continue.",
      );
      const allowed = yield* resolve("auto-accept-edits");
      assert.equal(allowed.runtimeMode, "auto-accept-edits");
      assert.equal(allowed.maxRuntimeMode, "auto-accept-edits");
    }),
  );
});

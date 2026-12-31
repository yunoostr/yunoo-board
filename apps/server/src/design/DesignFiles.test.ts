import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  CommandId,
  DESIGN_FORMAT,
  type DesignElement,
  DesignElementId,
  type DesignError,
  type DesignEvent,
  type DesignOperation,
  type DesignTarget,
  type DesignVersion,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type Project,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { scratchFolderRoot } from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { mendJoinedAssets } from "./assets/designAssetRows.ts";
import * as DesignFiles from "./DesignFiles.ts";
import { DESIGN_HISTORY_LIMITS } from "./designVersions.ts";

const app = ProjectId.make("project:app");
const site = ProjectId.make("project:site");
const scratch = ProjectId.make("project:scratch");
const threadId = (name: string) => ThreadId.make(`thread:${name}`);
const inThread = (name: string): DesignTarget => ({ type: "thread", threadId: threadId(name) });
const id = (value: string) => DesignElementId.make(value);
const owner: DesignFiles.DesignCaller = { type: "owner" };
const painter = BotId.make("painter");
const asPainter = (name: string): DesignFiles.DesignCaller => ({
  type: "bot",
  botId: painter,
  threadId: threadId(name),
});

/** Threads `one` and `two` are in the app's project; `loose` and `other` have none. */
const makeWorld = () => {
  const threads = new Map<ThreadId, OrchestrationV2ThreadShell>();
  /** What each run was asked. */
  const requests = new Map<RunId, string>();
  const put = (name: string, change: Partial<OrchestrationV2ThreadShell>) => {
    const key = threadId(name);
    threads.set(key, { ...(threads.get(key) ?? liveThreadShell(key)), ...change });
  };
  put("one", { projectId: app });
  put("two", { projectId: app });
  put("elsewhere", { projectId: site });
  put("loose", { projectId: scratch });
  put("other", { projectId: scratch });
  /** The bot's thread gets a new request. */
  const ask = (name: string, run: string, text: string) => {
    requests.set(RunId.make(run), text);
    put(name, { botId: painter, activeRunId: RunId.make(run), latestRunId: RunId.make(run) });
  };
  return { threads, requests, put, ask };
};

/** Everything but the threads. */
const layerAround = (designEnabled = true) =>
  Layer.mergeAll(
    Layer.mock(Bots.Bots)({
      get: (botId) =>
        botId === painter
          ? Effect.succeed({
              id: painter,
              name: "Painter",
              projects: [app],
            } as unknown as BotDetails)
          : Effect.fail(new BotNotFoundError({ id: botId })),
    }),
    Layer.effect(
      ProjectService.ProjectService,
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const path = yield* Path.Path;
        const folders = new Map<ProjectId, string>([
          [app, "/work/app"],
          [site, "/work/site"],
          [scratch, scratchFolderRoot(config.baseDir, path)],
        ]);
        return yield* Effect.map(
          Layer.build(
            Layer.mock(ProjectService.ProjectService)({
              getById: (projectId) => {
                const workspaceRoot = folders.get(projectId);
                return Effect.succeed(
                  workspaceRoot === undefined
                    ? Option.none()
                    : Option.some({ id: projectId, workspaceRoot } as Project),
                );
              },
            }),
          ),
          Context.get(ProjectService.ProjectService),
        );
      }),
    ),
    ServerSettings.layerTest({ designEnabled }),
  ).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "design-files-" })),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(NodeServices.layer),
  );
const layerWorld = (
  world: ReturnType<typeof makeWorld>,
  designEnabled = true,
  events: ThreadManagementService.ThreadManagementService["Service"]["streamDomainEvents"] = Stream.never,
) =>
  Layer.mock(ThreadManagementService.ThreadManagementService)({
    getThreadShell: (key) => Effect.succeed(world.threads.get(key) ?? null),
    getThreadRecords: (key) =>
      Effect.succeed({
        thread: world.threads.get(key),
        runs: [...world.requests.keys()].map((run) => ({ id: run, userMessageId: run })),
        messages: [...world.requests].map(([run, text]) => ({ id: run, text })),
      } as never),
    streamDomainEvents: events,
  }).pipe(Layer.provideMerge(layerAround(designEnabled)));

/** Real threads in a real database: what is read of a deleted one is theirs to say. */
const layerRealThreads = ThreadManagementService.layer.pipe(
  Layer.provide(CommandReceiptStore.layer),
  Layer.provideMerge(
    ProviderReplayHarness.layerWithRegistry(
      { name: "design-files" },
      ProviderAdapterRegistry.layerFromAdapters([]),
      { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
    ),
  ),
  Layer.provideMerge(SecureRandom.layerWebCrypto),
  Layer.provideMerge(layerAround()),
);

/** Moving a thread asks for a project whose folder is there. */
const saveProjects = SqlClient.SqlClient.use((sql) =>
  Effect.forEach(
    [app, scratch],
    (projectId) =>
      sql`INSERT INTO projection_projects ${sql.insert({
        project_id: projectId,
        title: projectId,
        workspace_root: process.cwd(),
        scripts_json: "[]",
        created_at: "2026-12-29T00:00:00.000Z",
        updated_at: "2026-12-29T00:00:00.000Z",
      })}`,
  ),
);

let commands = 0;
const dispatch = (command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0]) =>
  Orchestrator.OrchestratorV2.use((orchestrator) => orchestrator.dispatch(command));
const commandFor = (name: string) => ({
  commandId: CommandId.make(`command:${++commands}`),
  threadId: threadId(name),
});
const createThread = (name: string, projectId: ProjectId) =>
  dispatch({
    ...commandFor(name),
    type: "thread.create",
    projectId,
    title: name,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
const moveThread = (name: string, from: ProjectId, to: ProjectId) =>
  dispatch({
    ...commandFor(name),
    type: "thread.workspace.move",
    projectId: to,
    worktreePath: null,
    expectedProjectId: from,
    expectedWorktreePath: null,
  });
const deleteThread = (name: string) => dispatch({ ...commandFor(name), type: "thread.delete" });

/** A new service on the same store, as after a restart. */
const boot = Layer.build(DesignFiles.layer).pipe(
  Effect.map((context) => Context.get(context, DesignFiles.DesignFiles)),
);

type Files = DesignFiles.DesignFiles["Service"];

let batches = 0;
const change = (
  files: Files,
  target: DesignTarget,
  operations: ReadonlyArray<DesignOperation>,
  caller: DesignFiles.DesignCaller = owner,
  batchId = `batch-${++batches}`,
) => files.apply({ target, batchId, operations }, caller);

const add = (
  element: string,
  parentId: string | null,
  elementType = "rectangle",
  props: Extract<DesignOperation, { type: "create" }>["props"] = {},
): DesignOperation => ({
  type: "create",
  id: id(element),
  parentId: parentId === null ? null : id(parentId),
  order: "a0",
  elementType,
  props,
});

const idsIn = (files: Files, target: DesignTarget) =>
  files
    .read(target, owner)
    .pipe(Effect.map(({ elements }) => elements.map((element) => String(element.id)).toSorted()));
const pageIn = (files: Files, target: DesignTarget) =>
  files
    .read(target, owner)
    .pipe(Effect.map(({ elements }) => elements.find((element) => element.type === "page")!.id));
const reasonOf = <A, R>(effect: Effect.Effect<A, DesignError, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.reason),
  );

it.effect("shares a project's file between its threads, and keeps it after a restart", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const page = yield* pageIn(files, inThread("one"));
    assert.deepStrictEqual(yield* sql`SELECT * FROM design_files`, []);

    yield* change(files, inThread("one"), [
      add("frame", page, "frame", { x: 10, width: 300, height: 200 }),
    ]);
    const restarted = yield* boot;
    const shared = yield* restarted.read({ type: "project", projectId: app }, owner);
    assert.deepStrictEqual(shared, yield* restarted.read(inThread("two"), owner));
    assert.deepStrictEqual(shared.elements.find((element) => element.id === "frame")?.props, {
      x: 10,
      width: 300,
      height: 200,
    });
    assert.deepStrictEqual(yield* idsIn(restarted, { type: "project", projectId: site }), [
      yield* pageIn(restarted, inThread("elsewhere")),
    ]);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("keeps threads without a project apart", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const page = yield* pageIn(files, inThread("loose"));
    yield* change(files, inThread("loose"), [add("secret", page)]);
    assert.notInclude(yield* idsIn(files, inThread("other")), "secret");
    assert.equal(
      yield* reasonOf(files.read({ type: "project", projectId: scratch }, owner)),
      "not-found",
    );
    // Nor can one reach into the other's elements by naming them.
    assert.equal(
      yield* reasonOf(
        change(files, inThread("other"), [
          { type: "update", id: id("secret"), expectedVersion: 1, props: { x: 1 } },
        ]),
      ),
      "invalid",
    );
    assert.equal(
      yield* reasonOf(change(files, inThread("other"), [add("inside", "secret")])),
      "invalid",
    );
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("refuses a batch made on an old version, whole, and shows what is there now", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [add("box", page), add("gone", page)]);
    yield* change(files, target, [
      { type: "update", id: id("box"), expectedVersion: 1, props: { x: 5 } },
      { type: "delete", id: id("gone"), expectedVersion: 1, seenRevision: 1 },
    ]);
    const before = yield* files.read(target, owner);
    const refused = yield* change(files, target, [
      add("extra", page),
      { type: "update", id: id("box"), expectedVersion: 1, props: { x: 9 } },
      { type: "update", id: id("gone"), expectedVersion: 1, props: { x: 9 } },
    ]).pipe(Effect.flip);
    assert.equal(refused.reason, "conflict");
    assert.deepStrictEqual(
      refused.elements?.map(({ id, version, props }) => ({ id, version, props })),
      [{ id: id("box"), version: 2, props: { x: 5 } }],
    );
    assert.deepStrictEqual(refused.gone, [id("gone")]);
    assert.deepStrictEqual(yield* files.read(target, owner), before);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("applies a batch sent twice once, and refuses its id for another change", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    const send = (x: number) =>
      change(files, target, [add("box", page, "rectangle", { x })], owner, "same");
    const first = yield* send(1);
    yield* change(files, target, [
      { type: "update", id: id("box"), expectedVersion: 1, props: { x: 2 } },
    ]);
    const restarted = yield* boot;
    assert.deepStrictEqual(
      yield* restarted.apply(
        { target, batchId: "same", operations: [add("box", page, "rectangle", { x: 1 })] },
        owner,
      ),
      first,
    );
    assert.equal(yield* reasonOf(send(3)), "batch-reused");
    const { revision, elements } = yield* restarted.read(target, owner);
    assert.equal(revision, 2);
    assert.deepStrictEqual(elements.find((element) => element.id === "box")?.props, { x: 2 });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("deletes a frame with what it holds, and restores exactly that", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("frame", page, "frame"),
      add("kept", "frame"),
      add("earlier", "frame"),
    ]);
    yield* change(files, target, [
      { type: "delete", id: id("earlier"), expectedVersion: 1, seenRevision: 1 },
    ]);
    const removeFrame = (seenRevision: number): DesignOperation => ({
      type: "delete",
      id: id("frame"),
      expectedVersion: 1,
      seenRevision,
    });
    // Something in the frame changed after the caller looked.
    assert.equal(
      yield* reasonOf(
        Effect.andThen(
          change(files, target, [
            { type: "update", id: id("kept"), expectedVersion: 1, props: { x: 1 } },
          ]),
          change(files, target, [removeFrame(2)]),
        ),
      ),
      "conflict",
    );
    yield* change(files, target, [removeFrame(3)]);
    assert.deepStrictEqual(yield* idsIn(files, target), [page]);
    yield* change(files, target, [{ type: "restore", id: id("frame"), expectedVersion: 2 }]);
    const { elements } = yield* files.read(target, owner);
    assert.sameDeepMembers(
      elements.map((element) => [String(element.id), element.version]),
      [
        [page, 1],
        ["frame", 3],
        ["kept", 4],
      ],
    );
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("refuses what would break the tree", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("outer", page, "frame"),
      add("inner", "outer", "group"),
      add("box", "inner"),
    ]);
    const before = yield* files.read(target, owner);
    const move = (element: string, parentId: string): DesignOperation => ({
      type: "move",
      id: id(element),
      expectedVersion: 1,
      parentId: id(parentId),
      order: "a0",
    });
    const broken: ReadonlyArray<ReadonlyArray<DesignOperation>> = [
      [move("outer", "inner")],
      [move("outer", "outer")],
      [move("inner", "box")],
      [move("box", "absent")],
      [add("loose", null)],
      [add("page-2", "outer", "page")],
      [add("what", page, "hologram")],
      [{ type: "delete", id: page, expectedVersion: 1, seenRevision: 1 }],
    ];
    for (const operations of broken) {
      assert.equal(yield* reasonOf(change(files, target, operations)), "invalid");
    }
    assert.deepStrictEqual(yield* files.read(target, owner), before);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("opens a file of a newer format, and never writes to it", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const page = yield* pageIn(files, inThread("one"));
    yield* change(files, inThread("one"), [add("box", page)]);
    yield* sql`UPDATE design_files SET format = ${DESIGN_FORMAT + 1}`;
    yield* sql`UPDATE design_elements SET type = 'hologram' WHERE element_id = 'box'`;
    const loose = yield* pageIn(files, inThread("loose"));
    yield* change(files, inThread("loose"), [add("mine", loose)]);
    const tables = Effect.all([
      sql`SELECT * FROM design_files ORDER BY file_id`,
      sql`SELECT * FROM design_elements ORDER BY element_id`,
      sql`SELECT * FROM design_changes ORDER BY seq`,
    ]);
    const before = yield* tables;

    const read = yield* files.read(inThread("one"), owner);
    assert.equal(read.format, DESIGN_FORMAT + 1);
    assert.include(
      read.elements.map((element) => element.type),
      "hologram",
    );
    assert.equal(
      yield* reasonOf(change(files, inThread("one"), [add("more", page)])),
      "newer-format",
    );
    // Nor do the pages of a thread that joins the project.
    world.put("loose", { projectId: app });
    yield* files.settleThread(threadId("loose"));
    assert.deepStrictEqual(yield* tables, before);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("moves a thread's pages into the project it gets, with their ids", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const files = yield* boot;
    const project = { type: "project", projectId: app } as const;
    const first = yield* pageIn(files, project);
    yield* change(files, project, [add("theirs", first)]);
    const page = yield* pageIn(files, inThread("loose"));
    yield* change(files, inThread("loose"), [add("mine", page)], owner, "drawn");

    world.put("loose", { projectId: app });
    // No event was heard: opening the thread is enough.
    const joined = yield* files.read(inThread("loose"), owner);
    assert.deepStrictEqual(joined, yield* files.read(project, owner));
    assert.sameMembers(
      joined.elements.map((element) => String(element.id)),
      [first, "theirs", page, "mine"],
    );
    const pages = joined.elements.filter((element) => element.type === "page");
    assert.equal(new Set(pages.map((each) => each.order)).size, 2);
    // Sent again after the move, the thread's batch is still known.
    yield* change(files, inThread("loose"), [add("mine", page)], owner, "drawn");
    assert.deepStrictEqual(yield* files.read(project, owner), joined);

    // Back without a project, the thread starts a new file.
    world.put("loose", { projectId: scratch });
    const fresh = yield* pageIn(files, inThread("loose"));
    assert.notInclude([first, page], fresh);
    yield* change(files, inThread("loose"), [add("again", fresh)]);
    assert.sameMembers(yield* idsIn(files, inThread("loose")), [fresh, "again"]);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("deletes the file of a deleted thread, heard or not, never what is its project's", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const drawn = sql<{ readonly id: string }>`
      SELECT element_id AS "id" FROM design_elements WHERE type <> 'page' ORDER BY element_id
    `.pipe(Effect.map((rows) => rows.map((row) => row.id)));
    yield* saveProjects;
    for (const [name, projectId] of [
      ["one", app],
      ["loose", scratch],
      ["other", scratch],
      ["forgotten", scratch],
      ["joining", scratch],
    ] as const) {
      yield* createThread(name, projectId);
      yield* change(files, inThread(name), [add(name, yield* pageIn(files, inThread(name)))]);
    }
    // While the server was stopping: nobody heard of these.
    yield* deleteThread("forgotten");
    yield* moveThread("joining", scratch, app);
    yield* deleteThread("joining");
    const restarted = yield* boot;
    const project = yield* Queue.unbounded<DesignEvent>();
    yield* restarted.events({ target: { type: "project", projectId: app } }).pipe(
      Stream.runForEach((event) => Queue.offer(project, event)),
      Effect.forkScoped,
    );
    yield* Queue.take(project);
    yield* restarted.start();
    // Its pages were due to the project before it was deleted. The one before it is done by then.
    const joined = yield* Queue.take(project);
    assert(joined.type === "snapshot");
    assert.include(
      joined.elements.map((element) => String(element.id)),
      "joining",
    );
    assert.deepStrictEqual(yield* drawn, ["joining", "loose", "one", "other"]);

    const watching = yield* restarted
      .events({ target: inThread("loose") })
      .pipe(Stream.runDrain, reasonOf, Effect.forkScoped);
    yield* deleteThread("one");
    yield* deleteThread("loose");
    assert.equal(yield* Fiber.join(watching), "not-found");
    assert.deepStrictEqual(yield* drawn, ["joining", "one", "other"]);
  }).pipe(Effect.scoped, Effect.provide(layerRealThreads)),
);

it.effect("follows an open thread to the project it gets, whatever it drew before", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    yield* saveProjects;
    yield* files.start();
    yield* createThread("loose", scratch);
    const target = inThread("loose");
    const heard = yield* Queue.unbounded<DesignEvent>();
    yield* files.events({ target }).pipe(
      Stream.runForEach((event) => Queue.offer(heard, event)),
      Effect.forkScoped,
    );
    /** The file it shows next, whose page then takes a drawing. */
    const shown = Effect.gen(function* () {
      const event = yield* Queue.take(heard);
      assert(event.type === "snapshot" && event.first && event.last);
      return event;
    });
    const drawsIn = (page: DesignElementId, element: string) =>
      Effect.gen(function* () {
        yield* change(files, target, [add(element, page)]);
        const event = yield* Queue.take(heard);
        assert(event.type === "changed");
        assert.include(
          event.elements.map((each) => String(each.id)),
          element,
        );
      });
    const empty = yield* shown;
    assert.deepEqual(empty.batches, []);
    const project = yield* pageIn(files, { type: "project", projectId: app });
    assert.notEqual(empty.elements[0]!.id, project);

    // Nothing was ever saved for it.
    yield* moveThread("loose", scratch, app);
    assert.equal((yield* shown).elements[0]!.id, project);
    yield* drawsIn(project, "first");

    // Out of its project, then in again with a page, then with a file left without any.
    yield* moveThread("loose", app, scratch);
    yield* drawsIn((yield* shown).elements[0]!.id, "own");
    // Whoever opens it now is told which batches are in it, the newest at the end.
    const later = yield* files.events({ target }).pipe(Stream.take(1), Stream.runCollect);
    const [opened] = [...later];
    assert(opened?.type === "snapshot");
    assert.deepEqual(opened.batches?.slice(-1), [`batch-${batches}`]);
    yield* moveThread("loose", scratch, app);
    assert.include(
      (yield* shown).elements.map((element) => String(element.id)),
      "own",
    );
    yield* moveThread("loose", app, scratch);
    const again = (yield* shown).elements[0]!.id;
    yield* moveThread("loose", scratch, app);
    assert.notInclude(
      (yield* shown).elements.map((element) => element.id),
      again,
    );
    yield* drawsIn(project, "second");

    // Its page has to wait, and the project's file is the one shown all the same.
    yield* moveThread("loose", app, scratch);
    yield* drawsIn((yield* shown).elements[0]!.id, "waiting");
    yield* sql`UPDATE design_files SET format = ${DESIGN_FORMAT + 1} WHERE project_id = ${app}`;
    yield* moveThread("loose", scratch, app);
    const newer = yield* shown;
    assert.equal(newer.format, DESIGN_FORMAT + 1);
    assert.notInclude(
      newer.elements.map((element) => String(element.id)),
      "waiting",
    );
  }).pipe(Effect.scoped, Effect.provide(layerRealThreads)),
);

/** A task that `parent` delegated: it keeps the bot, and the lack of a project. */
const delegate = (
  world: ReturnType<typeof makeWorld>,
  name: string,
  parent: string,
  change: Partial<OrchestrationV2ThreadShell> = {},
) =>
  world.put(name, {
    projectId: scratch,
    botId: painter,
    lineage: {
      parentThreadId: threadId(parent),
      relationshipToParent: "subagent",
      rootThreadId: threadId(parent),
    },
    ...change,
  });

it.effect("draws what a bot delegates in the file of the thread that asked", () => {
  const world = makeWorld();
  world.put("loose", { botId: painter });
  delegate(world, "helper", "loose");
  delegate(world, "deeper", "helper");
  return Effect.gen(function* () {
    const files = yield* boot;
    const page = yield* pageIn(files, inThread("helper"));
    yield* change(files, inThread("helper"), [add("photo", page)], asPainter("helper"));
    yield* change(files, inThread("deeper"), [add("sketch", page)], asPainter("deeper"));
    for (const name of ["loose", "helper", "deeper"]) {
      assert.sameMembers(yield* idsIn(files, inThread(name)), [page, "photo", "sketch"]);
    }
    assert.notInclude(yield* idsIn(files, inThread("other")), "photo");
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("leaves its own file to a thread that was not delegated by the same bot", () => {
  const world = makeWorld();
  world.put("loose", { botId: painter });
  const asked = {
    parentThreadId: threadId("loose"),
    rootThreadId: threadId("loose"),
  };
  delegate(world, "copied", "loose", { lineage: { ...asked, relationshipToParent: "fork" } });
  delegate(world, "launched", "loose", { lineage: liveThreadShell(threadId("launched")).lineage });
  delegate(world, "another", "loose", { botId: BotId.make("writer") });
  delegate(world, "nobody", "loose", { botId: undefined });
  delegate(world, "orphan", "gone");
  return Effect.gen(function* () {
    const files = yield* boot;
    yield* change(files, inThread("loose"), [
      add("theirs", yield* pageIn(files, inThread("loose"))),
    ]);
    for (const name of ["copied", "launched", "another", "nobody", "orphan"]) {
      assert.notInclude(yield* idsIn(files, inThread(name)), "theirs", name);
      yield* change(files, inThread(name), [add(name, yield* pageIn(files, inThread(name)))]);
      assert.notInclude(yield* idsIn(files, inThread("loose")), name);
    }
    // Nor does the bot reach the drawing of a copy from the first thread.
    assert.equal(
      yield* reasonOf(files.read(inThread("copied"), asPainter("loose"))),
      "not-allowed",
    );
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("brings what helpers drew apart to the thread that asked, beside its own", () => {
  const world = makeWorld();
  world.put("loose", { botId: painter });
  for (const name of ["helper", "deleted", "late"]) {
    world.put(name, { projectId: scratch, botId: painter });
  }
  return Effect.gen(function* () {
    const files = yield* boot;
    const pages: Array<string> = [];
    for (const name of ["loose", "helper", "deleted", "late"]) {
      const page = yield* pageIn(files, inThread(name));
      pages.push(page);
      yield* change(files, inThread(name), [add(`by-${name}`, page)]);
    }
    // As an earlier version left them: each in a file of its own.
    delegate(world, "helper", "loose");
    delegate(world, "deleted", "helper", { deletedAt: DateTime.makeUnsafe(0) });
    const heard = yield* Queue.unbounded<DesignEvent>();
    yield* files.events({ target: inThread("loose") }).pipe(
      Stream.runForEach((event) => Queue.offer(heard, event)),
      Effect.forkScoped,
    );
    yield* Queue.take(heard);
    yield* files.settleThread(threadId("helper"));
    const joined = yield* Queue.take(heard);
    assert(joined.type === "snapshot");
    assert.sameMembers(
      joined.elements.map((element) => String(element.id)),
      [pages[0], "by-loose", pages[1], "by-helper"],
    );
    // A deleted helper's drawing is not lost with it.
    yield* files.settleThread(threadId("deleted"));
    assert.include(yield* idsIn(files, inThread("loose")), "by-deleted");
    // Opening the helper is enough, even when nothing was heard.
    delegate(world, "late", "loose");
    const all = [...pages, "by-loose", "by-helper", "by-deleted", "by-late"];
    assert.sameMembers(yield* idsIn(files, inThread("late")), all);
    assert.sameMembers(yield* idsIn(files, inThread("loose")), all);

    // Once in the bot's file, a drawing stays there when the helper goes.
    world.put("late", { deletedAt: DateTime.makeUnsafe(0) });
    yield* files.settleThread(threadId("late"));
    assert.sameMembers(yield* idsIn(files, inThread("loose")), all);
  }).pipe(Effect.scoped, Effect.provide(layerWorld(world)));
});

it.effect("takes a helper along to the project its asker gets, and shows it there", () => {
  const world = makeWorld();
  world.put("loose", { botId: painter });
  delegate(world, "helper", "loose");
  return Effect.gen(function* () {
    const files = yield* boot;
    const page = yield* pageIn(files, inThread("helper"));
    yield* change(files, inThread("helper"), [add("photo", page)], asPainter("helper"));
    const heard = yield* Queue.unbounded<DesignEvent>();
    yield* files.events({ target: inThread("helper") }).pipe(
      Stream.runForEach((event) => Queue.offer(heard, event)),
      Effect.forkScoped,
    );
    yield* Queue.take(heard);
    const project = { type: "project", projectId: app } as const;
    const theirs = yield* pageIn(files, project);
    yield* change(files, project, [add("theirs", theirs)]);

    world.put("loose", { projectId: app });
    yield* files.settleThread(threadId("loose"));
    const moved = yield* Queue.take(heard);
    assert(moved.type === "snapshot");
    assert.sameMembers(
      moved.elements.map((element) => String(element.id)),
      [theirs, "theirs", page, "photo"],
    );
    yield* change(files, inThread("helper"), [add("sketch", page)], asPainter("helper"));
    assert.include(yield* idsIn(files, project), "sketch");
  }).pipe(Effect.scoped, Effect.provide(layerWorld(world)));
});

it.effect("brings a helper's drawing back with the bot of the thread that asked", () => {
  const world = makeWorld();
  world.put("loose", { botId: painter });
  delegate(world, "helper", "loose");
  return Effect.gen(function* () {
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    yield* Effect.gen(function* () {
      const files = yield* boot;
      yield* files.start();
      const page = yield* pageIn(files, inThread("loose"));
      yield* change(files, inThread("helper"), [add("early", page)], asPainter("helper"));
      const give = (botId: BotId) => {
        world.put("loose", { botId });
        return Queue.offer(events, {
          type: "thread.bot-changed",
          threadId: threadId("loose"),
        } as OrchestrationV2DomainEvent);
      };
      yield* give(BotId.make("writer"));
      const apart = yield* pageIn(files, inThread("helper"));
      assert.notEqual(apart, page);
      yield* change(files, inThread("helper"), [add("apart", apart)], asPainter("helper"));
      assert.notInclude(yield* idsIn(files, inThread("loose")), "apart");

      const heard = yield* Queue.unbounded<DesignEvent>();
      yield* files.events({ target: inThread("loose") }).pipe(
        Stream.runForEach((event) => Queue.offer(heard, event)),
        Effect.forkScoped,
      );
      yield* Queue.take(heard);
      yield* give(painter);
      const whole = yield* Queue.take(heard);
      assert(whole.type === "snapshot");
      assert.sameMembers(
        whole.elements.map((element) => String(element.id)),
        [page, "early", apart, "apart"],
      );
    }).pipe(Effect.provide(layerWorld(world, true, Stream.fromQueue(events))));
  }).pipe(Effect.scoped);
});

it.effect("keeps a helper's drawing out of the file of a thread deleted meanwhile", () => {
  const world = makeWorld();
  world.put("loose", { botId: painter });
  world.put("helper", { projectId: scratch, botId: painter });
  return Effect.gen(function* () {
    const files = yield* boot;
    const page = yield* pageIn(files, inThread("helper"));
    yield* change(files, inThread("helper"), [add("photo", page)]);
    delegate(world, "helper", "loose");
    // Something else has its turn while the helper's file is about to join.
    const isIn = yield* Deferred.make<void>();
    const mayGo = yield* Deferred.make<void>();
    const first = yield* files
      .besideFile(inThread("other"), owner, false, () =>
        Deferred.succeed(isIn, undefined).pipe(Effect.andThen(Deferred.await(mayGo))),
      )
      .pipe(Effect.forkScoped);
    yield* Deferred.await(isIn);
    const drawing = yield* change(files, inThread("helper"), [add("late", page)]).pipe(
      reasonOf,
      Effect.forkScoped,
    );
    const reading = yield* files.read(inThread("helper"), owner).pipe(Effect.forkScoped);
    for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
    world.put("loose", { deletedAt: DateTime.makeUnsafe(0) });
    yield* Deferred.succeed(mayGo, undefined);
    yield* Fiber.join(first);
    assert.equal(yield* Fiber.join(drawing), "conflict");
    yield* Fiber.join(reading);
    assert.sameMembers(yield* idsIn(files, inThread("helper")), [page, "photo"]);
    const sql = yield* SqlClient.SqlClient;
    assert.deepStrictEqual(yield* sql`SELECT thread_id AS "threadId" FROM design_files`, [
      { threadId: threadId("helper") },
    ]);
  }).pipe(Effect.scoped, Effect.provide(layerWorld(world)));
});

const workedIn = (files: Files, name: string, target: DesignTarget = inThread(name)) =>
  files.workedPage({ target, threadId: threadId(name) }).pipe(
    Stream.take(1),
    Stream.runCollect,
    Effect.map(([told]) => told?.pageId ?? null),
  );

it.effect("tells the page that a thread's own bot worked on last, helpers included", () => {
  const world = makeWorld();
  world.put("one", { botId: painter });
  world.put("two", { botId: painter });
  delegate(world, "helper", "one", { projectId: app });
  const project = { type: "project", projectId: app } as const;
  return Effect.gen(function* () {
    const files = yield* boot;
    assert.isNull(yield* workedIn(files, "one"));
    const first = yield* pageIn(files, project);
    yield* change(files, project, [add("mine", first)]);
    // A person's work is not a bot's.
    assert.isNull(yield* workedIn(files, "one"));

    yield* change(files, inThread("one"), [add("home", null, "page")], asPainter("one"));
    yield* change(files, inThread("two"), [add("shop", null, "page")], asPainter("two"));
    yield* change(files, inThread("one"), [add("title", "home", "frame")], asPainter("one"));
    for (const target of [project, inThread("one")]) {
      assert.equal(yield* workedIn(files, "one", target), "home");
    }
    assert.equal(yield* workedIn(files, "two"), "shop");
    // The same bot elsewhere, and a thread without one, have no page here.
    assert.isNull(yield* workedIn(files, "loose", project));

    const heard = yield* Queue.unbounded<string | null>();
    yield* files.workedPage({ target: project, threadId: threadId("one") }).pipe(
      Stream.runForEach(({ pageId }) => Queue.offer(heard, pageId)),
      Effect.forkScoped,
    );
    assert.equal(yield* Queue.take(heard), "home");
    yield* change(files, inThread("two"), [add("cart", "shop")], asPainter("two"));
    yield* change(files, inThread("helper"), [add("photo", first)], asPainter("helper"));
    assert.equal(yield* Queue.take(heard), first);
    // Deleted by a person, a page gives way to the one before it.
    const { elements } = yield* files.read(project, owner);
    const { version } = elements.find(({ id }) => id === first)!;
    yield* change(files, project, [
      { type: "delete", id: id(first), expectedVersion: version, seenRevision: 100 },
    ]);
    assert.equal(yield* Queue.take(heard), "home");
  }).pipe(Effect.scoped, Effect.provide(layerWorld(world)));
});

it.effect("finds the page of a drawing made before the journal knew threads", () => {
  const world = makeWorld();
  world.put("one", { botId: painter });
  world.put("loose", { botId: painter });
  return Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    for (const name of ["loose", "one"]) {
      yield* change(files, inThread(name), [add(`by-${name}`, null, "page")], asPainter(name));
    }
    yield* sql`UPDATE design_changes SET actor_json = json_remove(actor_json, '$.threadId')`;
    assert.equal(yield* workedIn(files, "one"), "by-one");
    assert.equal(yield* workedIn(files, "loose"), "by-loose");
    // In a project, only a thread of that bot can tell that it may be its work.
    assert.isNull(yield* workedIn(files, "two"));
    // The file is the thread's own, whoever is its bot now.
    world.put("loose", { botId: undefined });
    assert.equal(yield* workedIn(files, "loose"), "by-loose");
    // In the project it gets, that work is still told from the later one of the same bot.
    world.put("loose", { botId: painter, projectId: app });
    yield* files.settleThread(threadId("loose"));
    assert.equal(yield* workedIn(files, "loose"), "by-loose");
    assert.equal(yield* workedIn(files, "one"), "by-one");
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("holds a bot to its own projects and thread, and to what its thread may do", () => {
  const world = makeWorld();
  world.put("one", { botId: painter });
  world.put("loose", { botId: painter });
  world.put("elsewhere", { botId: painter });
  world.put("planning", { projectId: app, botId: painter, interactionMode: "plan" });
  world.put("supervised", { projectId: app, botId: painter, runtimeMode: "approval-required" });
  world.put("linked", {
    projectId: app,
    botId: painter,
    linkOrigin: { sessionId: "session", label: "Laptop" },
  });
  return Effect.gen(function* () {
    const files = yield* boot;
    const page = yield* pageIn(files, inThread("one"));
    yield* change(files, inThread("two"), [add("box", page)], asPainter("one"));
    yield* files.read(inThread("loose"), asPainter("loose"));

    const readers: ReadonlyArray<readonly [DesignTarget, DesignFiles.DesignCaller]> = [
      [{ type: "project", projectId: site }, asPainter("one")],
      [inThread("elsewhere"), asPainter("elsewhere")],
      [inThread("other"), asPainter("loose")],
      [inThread("one"), asPainter("linked")],
      // A thread that is not the bot's.
      [inThread("one"), asPainter("two")],
      [inThread("one"), { type: "bot", botId: BotId.make("ghost"), threadId: threadId("one") }],
    ];
    for (const [target, caller] of readers) {
      assert.equal(yield* reasonOf(files.read(target, caller)), "not-allowed");
      assert.equal(
        yield* reasonOf(change(files, target, [add("never", page)], caller)),
        "not-allowed",
      );
    }
    for (const name of ["planning", "supervised"]) {
      yield* files.read(inThread(name), asPainter(name));
      assert.equal(
        yield* reasonOf(change(files, inThread(name), [add("never", page)], asPainter(name))),
        "not-allowed",
      );
    }
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("keeps a bot from what is locked, even within one batch, and from any lock", () => {
  const world = makeWorld();
  world.put("one", { botId: painter });
  return Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("card", page, "frame"),
      add("locked", "card", "rectangle", { locked: true }),
      add("bin", page, "frame"),
    ]);
    const { revision } = yield* files.read(target, owner);
    const refused = (...operations: ReadonlyArray<DesignOperation>) =>
      reasonOf(change(files, target, operations, asPainter("one")));
    const move = { type: "move", id: id("card"), expectedVersion: 1, order: "a1" } as const;
    // What holds the locked one goes into another frame, which is then deleted.
    assert.equal(
      yield* refused(
        { ...move, parentId: id("bin") },
        { type: "delete", id: id("bin"), expectedVersion: 1, seenRevision: revision },
      ),
      "not-allowed",
    );
    for (const locked of [true, false, null]) {
      assert.equal(
        yield* refused({ type: "update", id: id("bin"), expectedVersion: 1, props: { locked } }),
        "not-allowed",
      );
    }
    assert.equal(yield* refused(add("new", page, "star", { locked: true })), "not-allowed");

    // Another order key is no way around it: past a neighbour left alone, or past a locked one.
    yield* change(files, target, [
      { ...add("low", "bin", "rectangle", { locked: true }), order: "a1" } as DesignOperation,
      { ...add("mid", "bin"), order: "a2" } as DesignOperation,
      { ...add("top", "bin", "rectangle", { locked: true }), order: "a3" } as DesignOperation,
    ]);
    const key = (element: string, order: string): DesignOperation => ({
      type: "move",
      id: id(element),
      expectedVersion: 1,
      parentId: id("bin"),
      order,
    });
    assert.equal(yield* refused(key("low", "a25")), "not-allowed");
    assert.equal(
      yield* refused(key("low", "a5"), key("mid", "a6"), key("top", "a4")),
      "not-allowed",
    );
    assert.equal(
      yield* refused(key("low", "a15"), {
        type: "delete",
        id: id("bin"),
        expectedVersion: 1,
        seenRevision: revision + 1,
      }),
      "not-allowed",
    );
    assert.equal((yield* files.read(target, owner)).revision, revision + 1);
    yield* change(files, target, [key("low", "a15")], asPainter("one"));
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("answers nothing while Design is off", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    assert.equal(yield* reasonOf(files.read(target, owner)), "off");
    assert.equal(yield* reasonOf(change(files, target, [add("box", null, "page")])), "off");
    assert.equal(yield* reasonOf(Stream.runDrain(files.events({ target }))), "off");
  }).pipe(Effect.provide(layerWorld(makeWorld(), false))),
);

it.effect("tells who watches a file of its changes, and of no other file's", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const files = yield* boot;
    const heard = yield* Queue.unbounded<DesignEvent>();
    yield* files.events({ target: inThread("loose") }).pipe(
      Stream.runForEach((event) => Queue.offer(heard, event)),
      Effect.forkScoped,
    );
    const empty = yield* Queue.take(heard);
    assert(empty.type === "snapshot" && empty.first && empty.last);
    const page = empty.elements[0]!.id;

    yield* change(files, inThread("other"), [
      add("unheard", yield* pageIn(files, inThread("other"))),
    ]);
    yield* change(files, inThread("loose"), [add("box", page)]);
    const drawn = yield* Queue.take(heard);
    assert(drawn.type === "changed");
    assert.equal(drawn.revision, 1);
    // The page is saved with the first change, which tells of it too.
    assert.sameMembers(
      drawn.elements.map((element) => element.id),
      [page, id("box")],
    );
    yield* change(files, inThread("loose"), [
      { type: "delete", id: id("box"), expectedVersion: 1, seenRevision: 1 },
    ]);
    const deleted = yield* Queue.take(heard);
    assert(deleted.type === "changed");
    assert.deepStrictEqual(deleted.deleted, [id("box")]);

    // Its thread gets a project: the project's whole file follows.
    world.put("loose", { projectId: app });
    yield* files.settleThread(threadId("loose"));
    const joined = yield* Queue.take(heard);
    assert(joined.type === "snapshot");
    yield* change(files, { type: "project", projectId: app }, [add("later", page)]);
    const later = yield* Queue.take(heard);
    assert(later.type === "changed" && later.revision === joined.revision + 1);
  }).pipe(Effect.scoped, Effect.provide(layerWorld(world)));
});

it.effect("saves nothing of a batch that fails while it is written", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [add("box", page)]);
    const before = yield* files.read(target, owner);
    const batch = change(files, target, [add("lost", page)], owner, "retried");
    for (const event of ["INSERT ON design_changes", "UPDATE ON design_versions"]) {
      yield* sql.unsafe(
        `CREATE TRIGGER disk_full BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
      );
      assert.equal(yield* reasonOf(batch), "storage");
      assert.deepStrictEqual(yield* files.read(target, owner), before);
      yield* sql`DROP TRIGGER disk_full`;
    }
    yield* batch;
    assert.include(yield* idsIn(files, target), "lost");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("forgets deleted elements only once old and far behind, and batches never", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    const create = [add("box", page)];
    yield* change(files, target, create, owner, "first");
    yield* change(files, target, [
      { type: "delete", id: id("box"), expectedVersion: 1, seenRevision: 1 },
    ]);
    const stored = sql`SELECT element_id FROM design_elements WHERE element_id = 'box'`;
    yield* TestClock.adjust("31 days");
    yield* change(files, target, [add("near", page)]);
    assert.lengthOf(yield* stored, 1);
    yield* sql`UPDATE design_files SET revision = revision + 1000`;
    yield* change(files, target, [add("far", page)]);
    assert.lengthOf(yield* stored, 0);
    // Known still, so it does not draw the box again.
    yield* change(files, target, create, owner, "first");
    assert.notInclude(yield* idsIn(files, target), "box");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

const patch = (
  element: string,
  expectedVersion: number,
  props: Extract<DesignOperation, { type: "update" }>["props"],
): DesignOperation => ({ type: "update", id: id(element), expectedVersion, props });

/** The drawing: everything but how often each element was touched. */
const drawingOf = (elements: ReadonlyArray<DesignElement>) =>
  elements
    .map(({ version: _version, ...element }) => element)
    .toSorted((a, b) => (a.id < b.id ? -1 : 1));
const drawing = (files: Files, target: DesignTarget) =>
  files.read(target, owner).pipe(Effect.map(({ elements }) => drawingOf(elements)));
const versionsOf = (files: Files, target: DesignTarget) =>
  files.versions(target).pipe(Effect.map(({ versions }) => versions));
const readAt = (files: Files, target: DesignTarget, version: DesignVersion) =>
  files.readVersion({ target, versionId: version.id, revision: version.revision }).pipe(
    Stream.runCollect,
    Effect.map((parts) =>
      drawingOf([...parts].flatMap((part) => (part.type === "snapshot" ? part.elements : []))),
    ),
  );
const restore = (
  files: Files,
  target: DesignTarget,
  version: DesignVersion,
  seenRevision: number,
  batchId = `batch-${++batches}`,
) =>
  files.restoreVersion({
    target,
    versionId: version.id,
    revision: version.revision,
    seenRevision,
    batchId,
  });

it.effect("keeps one version per request to a bot and per series of changes by hand", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    const seen = versionsOf(files, target).pipe(
      Effect.map((versions) =>
        versions.map(({ by, title, changes }) => [by.type, title, changes] as const),
      ),
    );
    assert.deepStrictEqual(yield* seen, []);

    yield* change(files, target, [add("a", page)]);
    yield* TestClock.adjust("4 minutes");
    yield* change(files, target, [add("b", page)]);
    // A pause ends the series.
    yield* TestClock.adjust("6 minutes");
    yield* change(files, target, [add("c", page)]);

    world.ask("one", "run-1", "\n  Draw the way back  \nin orange, please");
    yield* change(files, target, [add("d", page)], asPainter("one"));
    // So does a bot that begins, however soon: what was there before it stays in the list.
    yield* change(files, target, [add("e", page)]);
    // The bot goes on, then the person: neither began again.
    yield* change(files, target, [add("f", page)], asPainter("one"));
    yield* change(files, target, [add("g", page)]);

    world.ask("one", "run-2", "Handoff from Gojo, message 1.\nSubject: An icon\n\nThis comes from");
    yield* change(files, target, [add("h", page)], asPainter("one"));
    // Its turn is over, its background subagent is not.
    world.put("one", { activeRunId: null });
    yield* TestClock.adjust("1 hour");
    yield* change(files, target, [add("i", page)], asPainter("one"));
    assert.deepStrictEqual(yield* seen, [
      ["bot", "An icon", 2],
      ["owner", null, 2],
      ["bot", "Draw the way back", 2],
      ["owner", null, 1],
      ["owner", null, 2],
    ]);
    const { revision, versions } = yield* files.versions(target);
    assert.equal(versions[0]!.revision, revision);

    // Never one series without an end.
    for (let minute = 0; minute < 40; minute += 4) {
      yield* change(files, target, [add(`long-${minute}`, page)]);
      yield* TestClock.adjust("4 minutes");
    }
    assert.deepStrictEqual(
      (yield* seen).slice(0, 3).map(([, , changes]) => changes),
      [2, 8, 2],
    );
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("restores an old version, then the last one, to exactly the same drawing", () => {
  const world = makeWorld();
  world.ask("one", "run", "Draw");
  return Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    const pause = TestClock.adjust("10 minutes");
    const fill = (color: string) => ({
      fills: { one: { order: "a0", kind: "solid", color } },
    });
    const seen: Array<Effect.Success<ReturnType<typeof drawing>>> = [];
    const step = (...operations: ReadonlyArray<DesignOperation>) =>
      change(files, target, operations).pipe(
        Effect.andThen(drawing(files, target)),
        Effect.map((now) => seen.push(now)),
        Effect.andThen(pause),
      );
    const move = (element: string, expectedVersion: number, parentId: string, order = "a1") =>
      ({ type: "move", id: id(element), expectedVersion, parentId: id(parentId), order }) as const;

    yield* step(
      add("outer", page, "frame", { name: "Home", corners: { topLeft: 4 }, ...fill("#ff0000") }),
      add("inner", "outer", "frame"),
      add("box", "inner", "rectangle", { x: 1, ...fill("#00ff00") }),
      add("label", "inner", "text", { runs: { r1: { order: "a0", text: 'Déjà "vu" 🌊' } } }),
    );
    // Another kind of fill, an entry and a setting gone, and what was outside goes inside.
    yield* step(
      patch("outer", 1, {
        corners: null,
        fills: {
          one: {
            color: null,
            kind: "linear",
            from: { x: 0, y: 0 },
            to: { x: 1, y: 1 },
            stops: { s: { at: 0.5, color: "#0000ff" } },
          },
        },
      }),
      patch("label", 1, { runs: { r1: null, r2: { order: "a1", text: "" } } }),
      move("inner", 1, page),
      move("outer", 1, "inner"),
    );
    const { revision } = yield* files.read(target, owner);
    const remove = (element: string, expectedVersion: number): DesignOperation => ({
      type: "delete",
      id: id(element),
      expectedVersion,
      seenRevision: revision + 10,
    });
    yield* step(add("bin", page, "frame"), move("box", 1, "bin"), add("extra", "bin"));
    yield* step(remove("bin", 1));
    // The only page goes too, with all that was left of the first version.
    yield* step(add("page-2", null, "page", { name: "Two" }), add("lone", "page-2", "star"));
    yield* step(remove(page, 1));

    const versions = (yield* versionsOf(files, target)).toReversed();
    assert.lengthOf(versions, seen.length);
    for (const [at, version] of versions.entries()) {
      assert.deepStrictEqual(yield* readAt(files, target, version), seen[at]);
    }
    const last = versions.at(-1)!;
    for (const [at, version] of versions.entries()) {
      const before = (yield* files.read(target, owner)).revision;
      yield* restore(files, target, version, before);
      assert.deepStrictEqual(yield* drawing(files, target), seen[at]);
      yield* restore(files, target, last, (yield* files.read(target, owner)).revision);
      assert.deepStrictEqual(yield* drawing(files, target), seen.at(-1));
    }
    // From any one to any other, and after a restart.
    const restarted = yield* boot;
    for (const at of [0, 3, 1, 4, 2, 5, 0]) {
      const now = (yield* restarted.read(target, owner)).revision;
      yield* restore(restarted, target, versions[at]!, now);
      assert.deepStrictEqual(yield* drawing(restarted, target), seen[at]);
    }
    // Nothing was erased: every step is still there, unchanged.
    for (const [at, version] of versions.entries()) {
      assert.deepStrictEqual(yield* readAt(restarted, target, version), seen[at]);
    }
    const [newest] = yield* versionsOf(restarted, target);
    assert.deepInclude(newest, { kind: "restored", sourceAt: versions[0]!.endedAt });

    // The bot that goes on after a restored version starts another one.
    yield* change(files, target, [add("more", "outer")], asPainter("one"));
    assert.equal((yield* versionsOf(files, target))[1]!.id, newest!.id);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("says what changed since the person looked, and undoes none of it", () => {
  const world = makeWorld();
  world.ask("one", "run", "Draw");
  return Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [add("box", page, "rectangle", { x: 1 })]);
    yield* TestClock.adjust("10 minutes");
    yield* change(files, target, [patch("box", 1, { x: 2 })]);
    const old = (yield* versionsOf(files, target))[1]!;

    // Looking keeps the bot from nothing, and the bot does not change what is looked at.
    const looked = yield* readAt(files, target, old);
    yield* change(files, target, [add("new", page)], asPainter("one"));
    assert.deepStrictEqual(yield* readAt(files, target, old), looked);

    const before = yield* files.read(target, owner);
    const refused = yield* restore(files, target, old, 2).pipe(Effect.flip);
    assert.equal(refused.reason, "conflict");
    assert.deepStrictEqual(
      refused.elements?.map((element) => String(element.id)),
      ["new"],
    );
    assert.deepStrictEqual(yield* files.read(target, owner), before);

    // Having seen it, the person decides. Sent twice, it is done once.
    const once = yield* restore(files, target, old, before.revision, "again");
    assert.deepStrictEqual(yield* restore(files, target, old, before.revision, "again"), once);
    assert.deepStrictEqual(yield* drawing(files, target), looked);
    assert.equal((yield* files.read(target, owner)).revision, before.revision + 1);
    // What the bot read is out of date: it is told, and overwrites nothing.
    assert.equal(
      yield* reasonOf(change(files, target, [patch("new", 1, { x: 9 })], asPainter("one"))),
      "conflict",
    );
    // The same drawing again is no change.
    const same = yield* restore(files, target, old, before.revision + 1);
    assert.equal(same.revision, before.revision + 1);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("keeps the other tracks in the version before, as a hand last changed them", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("bowl", page, "frame", { track: "One picture" }),
      add("stripes", page, "frame", { track: "Bands of glaze" }),
    ]);
    yield* change(files, target, [patch("stripes", 1, { x: 5 })]);
    const before = yield* drawing(files, target);
    assert.lengthOf(yield* versionsOf(files, target), 1);

    // A moment later, by the same hand.
    const { revision } = yield* files.read(target, owner);
    yield* change(files, target, [
      { type: "delete", id: id("stripes"), expectedVersion: 2, seenRevision: revision },
      patch("bowl", 1, { track: null }),
    ]);
    yield* change(files, target, [patch("bowl", 2, { x: 9 })]);
    const versions = yield* versionsOf(files, target);
    assert.lengthOf(versions, 3);
    assert.deepStrictEqual(yield* readAt(files, target, versions[2]!), before);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("keeps the other tracks in a version when the bot goes on after one was kept", () => {
  const world = makeWorld();
  world.ask("one", "run", "Draw three directions");
  return Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(
      files,
      target,
      [
        add("bowl", page, "frame", { track: "One picture" }),
        add("stripes", page, "frame", { track: "Bands of glaze" }),
      ],
      asPainter("one"),
    );
    const before = yield* drawing(files, target);
    const { revision } = yield* files.read(target, owner);
    yield* change(files, target, [
      { type: "delete", id: id("stripes"), expectedVersion: 1, seenRevision: revision },
      patch("bowl", 1, { track: null }),
    ]);

    // The same request, which draws more than once.
    yield* change(files, target, [add("clay", "bowl")], asPainter("one"));
    yield* change(files, target, [add("glaze", "bowl")], asPainter("one"));
    const versions = yield* versionsOf(files, target);
    assert.lengthOf(versions, 3);
    assert.deepStrictEqual(yield* readAt(files, target, versions[2]!), before);
    assert.deepStrictEqual(
      yield* readAt(files, target, versions[0]!),
      yield* drawing(files, target),
    );
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("copies a page of a version next to the others, and touches nothing else", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("frame", page, "frame", { x: 5 }),
      add("box", "frame", "rectangle", { x: 1, link: { to: "frame" } }),
      patch(page, 1, { start: "frame" }),
    ]);
    yield* TestClock.adjust("10 minutes");
    yield* change(files, target, [patch("box", 1, { x: 2 }), add("page-2", null, "page")]);
    const old = (yield* versionsOf(files, target))[1]!;
    const before = (yield* files.read(target, owner)).elements;
    const copy = (pageId: string, batchId: string) =>
      files.copyVersion({
        target,
        versionId: old.id,
        revision: old.revision,
        pageId: id(pageId),
        name: "Copy",
        batchId,
      });
    const made = yield* copy(page, "copy");
    assert.deepStrictEqual(yield* copy(page, "copy"), made);
    const after = (yield* files.read(target, owner)).elements;
    const added = after.filter(({ id }) => !before.some((element) => element.id === id));
    assert.deepStrictEqual(
      after.filter((element) => !added.includes(element)),
      before,
    );
    const [copied, frame, box] = ["page", "frame", "rectangle"].map((type) =>
      added.find((element) => element.type === type)!,
    );
    assert.lengthOf(added, 3);
    assert.deepStrictEqual(made.versions, { [copied!.id]: 1 });
    // Its screens open each other.
    assert.deepStrictEqual(copied!.props, { name: "Copy", start: frame!.id });
    assert.isTrue(before.every(({ type, order }) => type !== "page" || order < copied!.order));
    assert.deepInclude(frame, { parentId: copied!.id, props: { x: 5 } });
    assert.deepInclude(box, { parentId: frame!.id, props: { x: 1, link: { to: frame!.id } } });
    assert.deepInclude((yield* versionsOf(files, target))[0], {
      kind: "copied",
      sourceAt: old.endedAt,
    });
    // The second page was not there yet.
    assert.equal(yield* reasonOf(copy("page-2", "absent")), "invalid");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("restores and copies a path that cannot be read, which no change may write", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("old", page, "path", { data: "M0,0L5,5" }),
      add("box", page, "rectangle", { x: 1 }),
    ]);
    // As a server saved it before paths were read.
    const data = "M0,0C1,1 2,2";
    yield* sql`
      UPDATE design_elements SET props_json = ${`{"data":"${data}"}`} WHERE element_id = 'old'
    `;
    const before = yield* drawing(files, target);
    yield* TestClock.adjust("10 minutes");
    const { revision } = yield* change(files, target, [
      patch("old", 1, { data: "M0,0L9,9" }),
      patch("box", 1, { x: 2 }),
    ]);
    assert.equal(yield* reasonOf(change(files, target, [patch("old", 2, { data })])), "invalid");

    const [, version] = yield* versionsOf(files, target);
    yield* files.copyVersion({
      target,
      versionId: version!.id,
      revision: version!.revision,
      batchId: "copy",
      pageId: page,
      name: "Copy",
    });
    const copies = (yield* drawing(files, target)).filter(({ props }) => props.data === data);
    assert.lengthOf(copies, 1);
    yield* restore(files, target, version!, revision + 1);
    assert.deepStrictEqual(yield* drawing(files, target), before);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("forgets the oldest versions first past the limit, never the file as it is", () => {
  const world = makeWorld();
  const { bytes } = DESIGN_HISTORY_LIMITS;
  DESIGN_HISTORY_LIMITS.bytes = 10_000;
  return Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    const text = (letter: string, length = 3000) => ({
      name: letter.repeat(200),
      data: "M0 0".padEnd(length),
    });
    yield* change(files, target, [add("path", page, "path", text("a"))]);
    const seen = [yield* drawing(files, target)];
    for (let version = 1; version <= 8; version++) {
      yield* TestClock.adjust("10 minutes");
      yield* change(files, target, [patch("path", version, text(String(version)))]);
      seen.push(yield* drawing(files, target));
    }
    const [held] = yield* sql<{ readonly bytes: number }>`
      SELECT SUM(octet_length(before_json)) AS "bytes" FROM design_changes
    `;
    assert.isAtMost(held!.bytes, 10_000);
    const versions = yield* versionsOf(files, target);
    assert.lengthOf(versions, 4);
    for (const [at, version] of versions.entries()) {
      assert.deepStrictEqual(yield* readAt(files, target, version), seen.at(-1 - at));
    }
    // One change larger than the limit: the present file is whole, and still the first version.
    yield* change(files, target, [patch("path", 9, text("b", 50_000))]);
    yield* change(files, target, [patch("path", 10, text("c"))]);
    const now = yield* drawing(files, target);
    const [only, ...others] = yield* versionsOf(files, target);
    assert.deepStrictEqual(others, []);
    assert.deepStrictEqual(yield* readAt(files, target, only!), now);
    assert.equal(
      yield* reasonOf(restore(files, target, versions[1]!, only!.revision)),
      "not-found",
    );
  }).pipe(
    Effect.ensuring(Effect.sync(() => void (DESIGN_HISTORY_LIMITS.bytes = bytes))),
    Effect.provide(layerWorld(world)),
  );
});

const clay = { name: "Clay", light: "#c2410c", dark: "#fdba74" };
const inClay = {
  fills: { base: { order: "a0", kind: "solid", color: "#c2410c", colorId: "clay" } },
};
const placeOf = (elements: ReadonlyArray<DesignElement>, name: string) =>
  elements.find((element) => String(element.id) === name)?.parentId;

it.effect("saves colors for the whole file, and keeps a deleted one for what follows it", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [add("night", page, "frame", { colorMode: "dark", ...inClay })]);
    // An older app goes on with a file that has nothing it does not know.
    assert.equal((yield* files.read(target, owner)).format, 1);
    yield* change(files, target, [add("clay", "library", "color", clay)]);
    assert.equal((yield* files.read(target, owner)).format, 2);

    for (const wrong of [
      add("lost", page, "color", clay),
      add("lost", null, "color", clay),
      add("shape", "library"),
      add("library", page),
      add("see-through", "library", "color", { light: "#c2410c80" }),
    ]) {
      assert.equal(yield* reasonOf(change(files, target, [wrong])), "invalid");
    }

    yield* change(files, target, [
      { type: "delete", id: id("clay"), expectedVersion: 1, seenRevision: 2 },
    ]);
    const { elements } = yield* files.read(target, owner);
    assert.equal(placeOf(elements, "clay"), id("library-kept"));
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("shows an older app the drawing alone, as it is seen", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    const follow = (format?: number) =>
      Effect.gen(function* () {
        const heard = yield* Queue.unbounded<DesignEvent>();
        yield* files.events({ target, ...(format !== undefined && { format }) }).pipe(
          Stream.runForEach((event) => Queue.offer(heard, event)),
          Effect.forkScoped,
        );
        yield* Queue.take(heard);
        return heard;
      });
    const older = yield* follow();
    const newer = yield* follow(2);
    yield* change(files, target, [
      add("clay", "library", "color", clay),
      add("night", page, "frame", { colorMode: "dark", ...inClay }),
    ]);
    // The format comes with a whole file.
    const whole = yield* Queue.take(newer);
    assert(whole.type === "snapshot");
    assert.deepEqual([whole.format, whole.elements.length], [2, 3]);
    const seen = Effect.gen(function* () {
      const event = yield* Queue.take(older);
      assert(event.type === "snapshot");
      assert.equal(event.format, 2);
      assert.equal(placeOf(event.elements, "clay"), undefined);
      const night = event.elements.find((element) => element.id === "night")!;
      // An app keeps what it has of an element whose version it already knows.
      assert.equal(night.version, event.revision);
      return (night.props.fills as typeof inClay.fills).base.color;
    });
    assert.equal(yield* seen, "#fdba74");

    yield* change(files, target, [
      { type: "update", id: id("clay"), expectedVersion: 1, props: { dark: "#ffedd5" } },
    ]);
    assert.equal(yield* seen, "#ffedd5");
    assert.equal((yield* Queue.take(newer)).type, "changed");

    const [version] = yield* versionsOf(files, target);
    const [old] = yield* files
      .readVersion({ target, versionId: version!.id, revision: version!.revision })
      .pipe(Stream.runCollect);
    assert(old?.type === "snapshot");
    assert.deepEqual(old.elements.map((element) => String(element.id)).toSorted(), [
      "night",
      String(page),
    ]);
  }).pipe(Effect.scoped, Effect.provide(layerWorld(makeWorld()))),
);

it.effect(
  "holds shapes that are combined, up to a limit, and gives an older app a group of them",
  () =>
    Effect.gen(function* () {
      const files = yield* boot;
      const target = inThread("one");
      const page = yield* pageIn(files, target);
      const square = (x: number) => ({ x, y: 0, width: 10, height: 10 });
      yield* change(files, target, [
        add("both", page, "combination", { operation: "unite", ...inClay }),
        add("left", "both", "rectangle", square(0)),
        add("right", "both", "rectangle", square(5)),
        add("words", page, "text"),
        add("empty", page, "combination"),
      ]);
      assert.equal((yield* files.read(target, owner)).format, 4);

      const move = (what: string, into: string): DesignOperation => ({
        type: "move",
        id: id(what),
        expectedVersion: 1,
        parentId: id(into),
        order: "a0",
      });
      for (const wrong of [
        [add("lost", "both", "text")],
        [add("lost", "both", "frame")],
        [move("words", "both")],
        Array.from({ length: 99 }, (_, index) => add(`more-${index}`, "both")),
      ]) {
        assert.equal(yield* reasonOf(change(files, target, wrong)), "invalid");
      }

      const [seen] = yield* files
        .events({ target, format: 2 })
        .pipe(Stream.take(1), Stream.runCollect);
      assert(seen?.type === "snapshot");
      assert.equal(seen.format, 4);
      assert.isFalse(seen.elements.some(({ type }) => type === "combination"));
      assert.isDefined(placeOf(seen.elements, "left"));
      const both = seen.elements.find((element) => element.id === "both")!;
      assert.equal(both.type, "group");
      assert.notProperty(both.props, "fills");
    }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("goes from components to combinations, and shows each app what it can draw", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    const square = (x: number) => ({ x, y: 0, width: 10, height: 10 });
    yield* change(files, target, [
      add("states", page, "frame", { role: "variants" }),
      add("card", "states", "frame", { role: "component", width: 40, height: 20 }),
      add("sold", "states", "frame", { role: "component", width: 40, height: 20 }),
      add("mug", page, "instance", { component: "card", x: 100 }),
    ]);
    assert.equal((yield* files.read(target, owner)).format, 3);
    yield* change(files, target, [
      add("both", "card", "combination", { operation: "unite", ...inClay }),
      add("left", "both", "rectangle", square(0)),
      add("right", "both", "rectangle", square(5)),
    ]);
    const file = yield* files.read(target, owner);
    assert.equal(file.format, 4);
    assert.lengthOf(file.elements, 8);

    // Neither a component nor a copy is a shape.
    const into = (what: string): DesignOperation => ({
      type: "move",
      id: id(what),
      expectedVersion: 1,
      parentId: id("both"),
      order: "a0",
    });
    for (const wrong of [
      add("lost", "both", "frame", { role: "component" }),
      add("lost", "both", "instance", { component: "card" }),
      into("mug"),
      into("card"),
      into("states"),
    ]) {
      const refused = yield* Effect.flip(change(files, target, [wrong]));
      assert.equal(refused.reason, "invalid");
      assert.include(refused.message, "A combination only holds shapes");
    }

    // One that has components, and one that has neither.
    for (const format of [3, 1]) {
      const [seen] = yield* files
        .events({ target, format })
        .pipe(Stream.take(1), Stream.runCollect);
      assert(seen?.type === "snapshot");
      assert.equal(seen.format, 4);
      const types = seen.elements.map(({ type }) => type).toSorted();
      const frames = ["frame", "frame", "frame", "frame"];
      const shapes = ["rectangle", "rectangle", "rectangle", "rectangle"];
      assert.deepEqual(types, [...frames, "group", "group", "page", ...shapes]);
      const [ofCopy] = seen.elements.filter(({ parentId }) => parentId === "mug");
      assert.equal(ofCopy!.type, "group");
    }
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("takes saved colors back with a version, and copies a page as it looked then", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("clay", "library", "color", clay),
      add("sand", "library", "color", { name: "Sand", light: "#fde68a" }),
      add("pot", page, "rectangle", inClay),
      add("wheel", page, "rectangle", {
        fills: { base: { ...inClay.fills.base, colorId: "sand" } },
      }),
    ]);
    const first = yield* drawing(files, target);
    yield* TestClock.adjust("10 minutes");
    yield* change(files, target, [
      { type: "update", id: id("clay"), expectedVersion: 1, props: { light: "#7c2d12" } },
      { type: "delete", id: id("sand"), expectedVersion: 1, seenRevision: 1 },
      add("late", "library", "color", { name: "Late", light: "#000000" }),
    ]);
    const old = (yield* versionsOf(files, target))[1]!;
    yield* files.copyVersion({
      target,
      versionId: old.id,
      revision: old.revision,
      pageId: page,
      name: "Before",
      batchId: "copy",
    });
    const { elements } = yield* files.read(target, owner);
    const copy = elements.find((element) => element.props.name === "Before")!;
    const fills = elements
      .filter(({ parentId }) => parentId === copy.id)
      .map(({ props }) => (props.fills as typeof inClay.fills).base);
    assert.sameDeepMembers(fills, [
      // It would be another color now.
      { order: "a0", kind: "solid", color: "#c2410c" } as never,
      { order: "a0", kind: "solid", color: "#fde68a", colorId: "sand" },
    ]);

    const { revision } = yield* files.read(target, owner);
    yield* restore(files, target, old, revision);
    const back = (yield* files.read(target, owner)).elements;
    assert.equal(placeOf(back, "sand"), id("library"));
    // Made since: out of the list, for whoever takes this back.
    assert.equal(placeOf(back, "late"), id("library-kept"));
    assert.deepStrictEqual(
      (yield* drawing(files, target)).filter(
        (element) => JSON.stringify(element).includes("late") === false,
      ),
      first,
    );
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

const card = { name: "Card", role: "component", width: 300, height: 80 };
const text = (words: string) => ({ runs: { base: { order: "a0", text: words } } });
const remove = (name: string, seenRevision: number): DesignOperation => ({
  type: "delete",
  id: id(name),
  expectedVersion: 1,
  seenRevision,
});
/** A component `card` with a text, its copy `one`, and an empty frame. */
const withCopy = (files: Files, target: DesignTarget) =>
  Effect.gen(function* () {
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("card", page, "frame", card),
      add("title", "card", "text", text("Vase")),
      add("one", page, "instance", { component: "card", x: 400, y: 0 }),
      add("frame", page, "frame", { width: 300, height: 300 }),
    ]);
    return page;
  });

it.effect("keeps what a copy says of its own, whatever becomes of its component", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    // A component alone is a frame that an app from before can show and keep.
    yield* change(files, target, [add("card", page, "frame", card)]);
    assert.equal((yield* files.read(target, owner)).format, 1);
    yield* change(files, target, [
      add("title", "card", "text", text("Vase")),
      add("one", page, "instance", { component: "card" }),
    ]);
    assert.equal((yield* files.read(target, owner)).format, 3);
    const own = { overrides: { title: { text: "Bowl" } } };
    yield* change(files, target, [patch("one", 1, own)]);
    yield* change(files, target, [patch("title", 1, { ...text("Plate"), x: 40 })]);
    const { elements, revision } = yield* files.read(target, owner);
    assert.deepEqual(elements.find((element) => element.id === "one")!.props, {
      component: "card",
      ...own,
    });

    yield* change(files, target, [
      { type: "delete", id: id("card"), expectedVersion: 1, seenRevision: revision },
    ]);
    const after = (yield* files.read(target, owner)).elements;
    assert.equal(placeOf(after, "card"), id("library-kept"));
    assert.equal(placeOf(after, "title"), id("card"));
    // It can be put back on the page.
    yield* change(files, target, [
      { type: "move", id: id("card"), expectedVersion: 2, parentId: page, order: "a5" },
    ]);
    assert.equal(placeOf((yield* files.read(target, owner)).elements, "card"), page);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("keeps all the states of a component while a copy shows one, and puts them back", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("states", page, "frame", { name: "Card", role: "variants" }),
      add("card", "states", "frame", card),
      add("sold", "states", "frame", { ...card, name: "Sold" }),
      add("title", "sold", "text", { ...text("Vase"), part: "card" }),
      add("one", page, "instance", { component: "card" }),
    ]);
    yield* change(files, target, [remove("states", 1)]);
    const { elements } = yield* files.read(target, owner);
    assert.equal(placeOf(elements, "states"), id("library-kept"));
    assert.equal(placeOf(elements, "sold"), id("states"));
    assert.equal(placeOf(elements, "title"), id("sold"));
    yield* change(files, target, [
      { type: "move", id: id("states"), expectedVersion: 2, parentId: page, order: "a5" },
    ]);
    assert.equal(placeOf((yield* files.read(target, owner)).elements, "states"), page);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("deletes a component with the last of its copies, in one change", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* withCopy(files, target);
    yield* change(files, target, [remove("one", 1), remove("card", 1)]);
    assert.deepEqual(yield* idsIn(files, target), ["frame", String(page)].toSorted());
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("refuses a component that shows itself by any way, and a copy of nothing", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* withCopy(files, target);
    const before = yield* drawing(files, target);
    const copyIn = (parent: string, component: string) =>
      add("two", parent, "instance", { component });
    for (const wrong of [
      [copyIn("card", "card")],
      // The frame becomes a component that shows the card, which then would show the frame.
      [
        patch("frame", 1, { role: "component" }),
        copyIn("frame", "card"),
        add("three", "card", "instance", { component: "frame" }),
      ],
      [{ type: "move", id: id("one"), expectedVersion: 1, parentId: id("card"), order: "a1" }],
      // Around the copy, the component would hold it too.
      [add("group", "card", "group"), copyIn("group", "card")],
      [copyIn(page, "nothing")],
      [copyIn(page, "frame")],
      [patch("card", 1, { role: null })],
      [add("shape", "one")],
    ] satisfies ReadonlyArray<ReadonlyArray<DesignOperation>>) {
      assert.equal(yield* reasonOf(change(files, target, wrong)), "invalid");
    }
    assert.deepStrictEqual(yield* drawing(files, target), before);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("refuses copies of copies that would show more than a file may hold", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* withCopy(files, target);
    let shown = "card";
    let refused: string | null = null;
    for (let level = 0; level < 8 && refused === null; level++) {
      const next = `level-${level}`;
      const exit = yield* Effect.exit(
        change(files, target, [
          add(next, page, "frame", { role: "component" }),
          ...Array.from({ length: 20 }, (_, index) =>
            add(`${next}-${index}`, next, "instance", { component: shown }),
          ),
        ]),
      );
      if (Exit.isFailure(exit)) refused = next;
      shown = next;
    }
    assert.isNotNull(refused);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("shows an older app each copy as the frame it is seen as", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    yield* withCopy(files, target);
    const heard = yield* Queue.unbounded<DesignEvent>();
    yield* files.events({ target, format: 2 }).pipe(
      Stream.runForEach((event) => Queue.offer(heard, event)),
      Effect.forkScoped,
    );
    const first = yield* Queue.take(heard);
    assert(first.type === "snapshot");
    assert.equal(first.format, 3);
    const one = first.elements.find((element) => element.id === "one")!;
    assert.equal(one.type, "frame");
    const [inside] = first.elements.filter((element) => element.parentId === "one");
    assert.deepEqual(inside!.props, text("Vase"));
    // Its name is one that every app takes.
    assert.match(inside!.id, /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
  }).pipe(Effect.scoped, Effect.provide(layerWorld(makeWorld()))),
);

it.effect("takes components back with a version, and copies a page as it looked then", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* withCopy(files, target);
    const first = yield* drawing(files, target);
    const copyPage = (name: string) =>
      Effect.gen(function* () {
        const old = (yield* versionsOf(files, target)).at(-1)!;
        yield* files.copyVersion({
          target,
          versionId: old.id,
          revision: old.revision,
          pageId: page,
          name,
          batchId: name,
        });
        const { elements } = yield* files.read(target, owner);
        const made = elements.find((element) => element.props.name === name)!;
        return elements.filter(({ parentId }) => parentId === made.id);
      });
    yield* TestClock.adjust("10 minutes");
    yield* change(files, target, [patch("frame", 1, { width: 200 })]);
    // Its component is still the same: a copy of it is one more copy.
    const same = yield* copyPage("Same");
    assert.deepEqual(same.map(({ type }) => type).toSorted(), ["frame", "frame", "instance"]);
    assert.isTrue(same.every(({ props }) => props.role === undefined));

    yield* change(files, target, [patch("title", 1, text("Plate"))]);
    const changed = yield* copyPage("Changed");
    assert.deepEqual([...new Set(changed.map(({ type }) => type))], ["frame"]);

    const old = (yield* versionsOf(files, target)).at(-1)!;
    const { revision } = yield* files.read(target, owner);
    yield* restore(files, target, old, revision);
    assert.deepStrictEqual(yield* drawing(files, target), first);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("takes back a component that was kept for its copy, and is a plain frame since", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* withCopy(files, target);
    yield* change(files, target, [remove("card", 1)]);
    assert.equal(placeOf((yield* files.read(target, owner)).elements, "card"), id("library-kept"));
    const first = yield* drawing(files, target);
    yield* TestClock.adjust("10 minutes");
    yield* change(files, target, [
      { type: "move", id: id("card"), expectedVersion: 2, parentId: page, order: "a5" },
    ]);
    yield* change(files, target, [remove("one", 3)]);
    yield* change(files, target, [patch("card", 3, { role: null })]);
    const old = (yield* versionsOf(files, target)).at(-1)!;
    const { revision } = yield* files.read(target, owner);
    yield* restore(files, target, old, revision);
    assert.deepStrictEqual(yield* drawing(files, target), first);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("lets a newer format be looked at, and neither restored nor copied", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [add("box", page)]);
    const first = yield* drawing(files, target);
    yield* TestClock.adjust("10 minutes");
    yield* change(files, target, [patch("box", 1, { x: 2 })]);
    yield* sql`UPDATE design_files SET format = ${DESIGN_FORMAT + 1}`;
    const { format, versions } = yield* files.versions(target);
    assert.equal(format, DESIGN_FORMAT + 1);
    const old = versions[1]!;
    assert.deepStrictEqual(yield* readAt(files, target, old), first);
    assert.equal(yield* reasonOf(restore(files, target, old, 2)), "newer-format");
    assert.equal(
      yield* reasonOf(
        files.copyVersion({
          target,
          versionId: old.id,
          revision: old.revision,
          pageId: page,
          name: "Copy",
          batchId: "copy",
        }),
      ),
      "newer-format",
    );
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("names what was drawn before versions were kept", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    yield* change(files, target, [add("box", page)]);
    const first = yield* drawing(files, target);
    yield* sql`DELETE FROM design_versions`;
    yield* change(files, target, [patch("box", 1, { x: 2 })]);
    const versions = yield* versionsOf(files, target);
    assert.deepStrictEqual(
      versions.map(({ kind }) => kind),
      ["drawn", "earlier"],
    );
    assert.deepStrictEqual(yield* readAt(files, target, versions[1]!), first);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("lets a person restore over what is locked, and gives a version its locks back", () => {
  const world = makeWorld();
  world.put("one", { botId: painter });
  return Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* pageIn(files, target);
    const byBot = (expectedVersion: number) =>
      change(
        files,
        target,
        [{ type: "update", id: id("inside"), expectedVersion, props: { name: "by a bot" } }],
        asPainter("one"),
      );
    yield* change(files, target, [
      add("card", page, "frame", { locked: true }),
      add("inside", "card"),
    ]);
    const locked = yield* drawing(files, target);
    assert.equal(yield* reasonOf(byBot(1)), "not-allowed");
    yield* TestClock.adjust("10 minutes");
    yield* change(files, target, [
      { type: "update", id: id("card"), expectedVersion: 1, props: { locked: null } },
    ]);
    yield* byBot(1);
    const open = yield* drawing(files, target);
    const [drawnByBot, , first] = yield* versionsOf(files, target);

    const { revision } = yield* files.read(target, owner);
    yield* restore(files, target, first!, revision);
    assert.deepStrictEqual(yield* drawing(files, target), locked);
    // The lock is back, for the bot that drew in there a moment ago too.
    assert.equal(yield* reasonOf(byBot(3)), "not-allowed");
    yield* restore(files, target, drawnByBot!, revision + 1);
    assert.deepStrictEqual(yield* drawing(files, target), open);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("keeps a project's versions when a thread's pages join it", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const files = yield* boot;
    const project = { type: "project", projectId: app } as const;
    yield* change(files, project, [add("theirs", yield* pageIn(files, project))]);
    const alone = yield* drawing(files, project);
    const page = yield* pageIn(files, inThread("loose"));
    yield* change(files, inThread("loose"), [add("mine", page), add("gone", page)]);
    yield* change(files, inThread("loose"), [
      { type: "delete", id: id("gone"), expectedVersion: 1, seenRevision: 1 },
    ]);
    world.put("loose", { projectId: app });
    const together = yield* drawing(files, inThread("loose"));
    const versions = yield* versionsOf(files, project);
    assert.deepStrictEqual(
      versions.map(({ kind }) => kind),
      ["joined", "drawn"],
    );
    assert.deepStrictEqual(yield* readAt(files, project, versions[0]!), together);
    assert.deepStrictEqual(yield* readAt(files, project, versions[1]!), alone);
    const { revision } = yield* files.read(project, owner);
    yield* restore(files, project, versions[1]!, revision);
    assert.deepStrictEqual(yield* drawing(files, project), alone);
    yield* restore(files, project, versions[0]!, revision + 1);
    assert.deepStrictEqual(yield* drawing(files, project), together);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("keeps a project's versions when a thread that forgot some of its past joins it", () => {
  const world = makeWorld();
  const { versions: kept } = DESIGN_HISTORY_LIMITS;
  const project = { type: "project", projectId: app } as const;
  return Effect.gen(function* () {
    const files = yield* boot;
    yield* change(files, project, [add("theirs", yield* pageIn(files, project))]);
    const drawings = [yield* drawing(files, project)];
    // The thread joins, leaves with a file of its own again, and joins once more.
    for (const time of ["first", "second"]) {
      world.put("loose", { projectId: scratch });
      yield* change(files, inThread("loose"), [
        add(`${time}-0`, yield* pageIn(files, inThread("loose"))),
      ]);
      DESIGN_HISTORY_LIMITS.versions = 1;
      for (const at of [1, 2, 3]) {
        yield* TestClock.adjust("6 minutes");
        const page = yield* pageIn(files, inThread("loose"));
        yield* change(files, inThread("loose"), [add(`${time}-${at}`, page)]);
      }
      assert.lengthOf(yield* versionsOf(files, inThread("loose")), 1);
      DESIGN_HISTORY_LIMITS.versions = kept;
      world.put("loose", { projectId: app });
      drawings.unshift(yield* drawing(files, inThread("loose")));
    }
    const versions = yield* versionsOf(files, project);
    assert.deepStrictEqual(
      versions.map(({ kind }) => kind),
      ["joined", "joined", "drawn"],
    );
    for (const [at, version] of versions.entries()) {
      assert.deepStrictEqual(yield* readAt(files, project, version), drawings[at]);
    }
    const { revision } = yield* files.read(project, owner);
    yield* restore(files, project, versions[2]!, revision);
    assert.deepStrictEqual(yield* drawing(files, project), drawings[2]);

    // The project still forgets, from its own oldest version on.
    DESIGN_HISTORY_LIMITS.versions = 2;
    yield* TestClock.adjust("6 minutes");
    yield* change(files, project, [add("later", yield* pageIn(files, project))]);
    const left = yield* versionsOf(files, project);
    assert.deepStrictEqual(
      left.map(({ kind }) => kind),
      ["drawn", "restored"],
    );
    assert.deepStrictEqual(yield* readAt(files, project, left[1]!), drawings[2]);
    const gone = yield* Effect.flip(readAt(files, project, versions[0]!));
    assert.strictEqual(gone.reason, "not-found");
  }).pipe(
    Effect.ensuring(Effect.sync(() => void (DESIGN_HISTORY_LIMITS.versions = kept))),
    Effect.provide(layerWorld(world)),
  );
});

it.effect(
  "gives a thread's kept files to the project it joins, and forgets a deleted thread's",
  () =>
    Effect.gen(function* () {
      yield* saveProjects;
      const sql = yield* SqlClient.SqlClient;
      const files = yield* boot;
      const hold = (name: string, asset: string) =>
        files.besideFile(inThread(name), owner, true, (fileId) =>
          sql`
          INSERT INTO design_assets (
            file_id, asset, use, file_name, mime_type, bytes, added_at, unused_since
          ) VALUES (${fileId}, ${asset}, 'image', ${asset}, 'image/png', 1, '', '')
        `.pipe(Effect.as(fileId)),
        );
      const [photo, shared] = ["a".repeat(64), "b".repeat(64)];
      const draw = (name: string, id: string) =>
        Effect.flatMap(pageIn(files, inThread(name)), (page) =>
          change(files, inThread(name), [add(id, page, "image", { asset: photo })]),
        );
      yield* createThread("one", app);
      yield* createThread("loose", scratch);
      yield* createThread("other", scratch);
      const project = yield* hold("one", shared);
      for (const name of ["loose", "other"]) {
        yield* hold(name, photo);
        yield* hold(name, shared);
        yield* draw(name, `photo-${name}`);
      }
      yield* moveThread("loose", scratch, app);
      yield* files.settleThread(threadId("loose"));
      yield* deleteThread("other");
      yield* files.settleThread(threadId("other"));
      assert.deepStrictEqual(
        yield* sql`SELECT file_id AS "file", asset, unused_since AS "since" FROM design_assets
        ORDER BY asset`,
        [
          { file: project, asset: photo, since: null },
          { file: project, asset: shared, since: null },
        ],
      );
      yield* draw("one", "again");
    }).pipe(Effect.provide(layerRealThreads)),
);

it.effect(
  "forgets the answers under comments of a thread that joins a project, or is deleted",
  () =>
    Effect.gen(function* () {
      yield* saveProjects;
      const sql = yield* SqlClient.SqlClient;
      const files = yield* boot;
      for (const name of ["loose", "deleted"]) {
        yield* createThread(name, scratch);
        const page = yield* pageIn(files, inThread(name));
        yield* change(files, inThread(name), [add(`box-${name}`, page)]);
        yield* files.besideFile(inThread(name), owner, true, (fileId) =>
          Effect.all([
            sql`INSERT INTO design_commented ${sql.insert({
              file_id: fileId,
              message_id: name,
              element_id: `box-${name}`,
              thread_id: name,
              bot_id: "sora",
              comments_json: "[]",
              position: 0,
              created_at: "",
            })}`,
            sql`INSERT INTO design_comment_changes ${sql.insert({
              file_id: fileId,
              batch_id: name,
              message_id: name,
              element_id: `box-${name}`,
            })}`,
          ]),
        );
      }
      yield* moveThread("loose", scratch, app);
      yield* files.settleThread(threadId("loose"));
      yield* deleteThread("deleted");
      yield* files.settleThread(threadId("deleted"));
      assert.deepStrictEqual(yield* sql`SELECT message_id FROM design_commented`, []);
      assert.deepStrictEqual(yield* sql`SELECT message_id FROM design_comment_changes`, []);
    }).pipe(Effect.provide(layerRealThreads)),
);

it.effect("mends a project whose thread joined it on a server that knew no kept files", () =>
  Effect.gen(function* () {
    yield* saveProjects;
    const sql = yield* SqlClient.SqlClient;
    const files = yield* boot;
    const [photo, other, unnamed] = ["a", "b", "c"].map((letter) => letter.repeat(64)) as [
      string,
      string,
      string,
    ];
    const hold = (name: string, asset: string) =>
      files.besideFile(inThread(name), owner, true, (fileId) =>
        sql`
          INSERT INTO design_assets (
            file_id, asset, use, file_name, mime_type, bytes, added_at, unused_since
          ) VALUES (${fileId}, ${asset}, 'image', ${asset}, 'image/png', 1, '', '')
        `.pipe(Effect.as(fileId)),
      );
    const draw = (name: string, id: string, asset: string) =>
      Effect.flatMap(pageIn(files, inThread(name)), (page) =>
        change(files, inThread(name), [add(id, page, "image", { asset })]),
      );
    const held = sql<{ readonly file: string; readonly asset: string }>`
      SELECT file_id AS "file", asset FROM design_assets ORDER BY file_id, asset
    `;
    yield* createThread("one", app);
    yield* createThread("loose", scratch);
    yield* createThread("stranger", scratch);
    const loose = yield* hold("loose", photo);
    yield* hold("loose", unnamed);
    const stranger = yield* hold("stranger", other);
    yield* draw("loose", "photo", photo);

    // As 0.9.0 does it: the pages and the journal move, the rows of the files stay.
    const rows = yield* sql`SELECT * FROM design_assets`;
    yield* moveThread("loose", scratch, app);
    yield* files.settleThread(threadId("loose"));
    yield* sql`DELETE FROM design_assets`;
    yield* sql`INSERT INTO design_assets ${sql.insert(rows as never)}`;
    const project = (yield* sql<{ readonly file: string }>`
      SELECT file_id AS "file" FROM design_elements WHERE element_id = 'photo'
    `)[0]!.file;
    assert.notEqual(project, loose);
    // It could name anything there too, such as a file that only another thread holds.
    yield* sql`
      UPDATE design_changes SET before_json = ${`{"x":{"props":{"asset":"${other}"}}}`}
      WHERE file_id = ${project} AND batch_id LIKE 'joined-%'
    `;
    const mended = [
      { file: loose, asset: photo },
      { file: loose, asset: unnamed },
      { file: stranger, asset: other },
      { file: project, asset: photo },
    ].toSorted((a, b) => (a.file + a.asset < b.file + b.asset ? -1 : 1));
    yield* mendJoinedAssets(sql);
    assert.deepStrictEqual(yield* held, mended);
    yield* mendJoinedAssets(sql);
    assert.deepStrictEqual(yield* held, mended);
    // The project may name it again.
    yield* draw("one", "again", photo);

    // The thread leaves with its files, then is deleted before anything was mended.
    yield* sql`DELETE FROM design_assets WHERE file_id = ${project}`;
    yield* moveThread("loose", app, scratch);
    yield* deleteThread("loose");
    yield* files.settleThread(threadId("loose"));
    assert.deepStrictEqual(
      yield* held,
      mended.filter(({ file }) => file !== loose),
    );
  }).pipe(Effect.provide(layerRealThreads)),
);

it.effect("joins and deletes a thread beside a project whose journal cannot be read", () =>
  Effect.gen(function* () {
    yield* saveProjects;
    const sql = yield* SqlClient.SqlClient;
    const files = yield* boot;
    const asset = "a".repeat(64);
    const draw = (id: string) =>
      Effect.flatMap(pageIn(files, inThread("loose")), (page) =>
        change(files, inThread("loose"), [add(id, page, "image", { asset })]),
      );
    const hold = files.besideFile(
      inThread("loose"),
      owner,
      true,
      (fileId) => sql`
        INSERT INTO design_assets (
          file_id, asset, use, file_name, mime_type, bytes, added_at, unused_since
        ) VALUES (${fileId}, ${asset}, 'image', ${asset}, 'image/png', 1, '', '')
      `,
    );
    const elements = sql<{ readonly id: string }>`
      SELECT element_id AS "id" FROM design_elements WHERE type = 'image' ORDER BY element_id
    `.pipe(Effect.map((rows) => rows.map(({ id }) => id)));
    yield* createThread("loose", scratch);
    yield* hold;
    yield* draw("one");
    const rows = yield* sql`SELECT * FROM design_assets`;
    yield* moveThread("loose", scratch, app);
    yield* files.settleThread(threadId("loose"));
    // As 0.9.0 leaves them, so the journal of the project is read each time.
    yield* sql`DELETE FROM design_assets`;
    yield* sql`INSERT INTO design_assets ${sql.insert(rows as never)}`;
    yield* sql`UPDATE design_changes SET before_json = 'cut sho'`;
    assert.isTrue(Exit.isFailure(yield* Effect.exit(mendJoinedAssets(sql))));

    yield* moveThread("loose", app, scratch);
    yield* draw("two");
    yield* moveThread("loose", scratch, app);
    yield* files.settleThread(threadId("loose"));
    assert.deepStrictEqual(yield* elements, ["one", "two"]);

    yield* moveThread("loose", app, scratch);
    yield* hold;
    yield* draw("three");
    yield* deleteThread("loose");
    yield* files.settleThread(threadId("loose"));
    assert.deepStrictEqual(yield* elements, ["one", "two"]);
  }).pipe(Effect.provide(layerRealThreads)),
);

/** Two boxes with a curved arrow from one to the other, then moved apart, and a note. */
const withNotes = (files: Files, target: DesignTarget) =>
  Effect.gen(function* () {
    const page = yield* pageIn(files, target);
    yield* change(files, target, [
      add("a", page, "rectangle", { x: 0, y: 0, width: 100, height: 60 }),
      add("b", page, "rectangle", { x: 200, y: 0, width: 100, height: 60 }),
      add("arrow", page, "line", { x: 100, y: 30, width: 100, end: "arrow" }),
      add("note", page, "text", { x: 0, y: 300, width: 200, height: 120, ...text("Low tide") }),
    ]);
    return page;
  });

it.effect.each([
  { name: "note", props: { note: "#f6d978" } },
  { name: "arrow", props: { from: id("a"), to: id("b") } },
])("needs a newer app for a file with a new kind of $name", ({ name, props }) =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    yield* withNotes(files, target);
    assert.equal((yield* files.read(target, owner)).format, 1);
    yield* change(files, target, [patch(name, 1, props)]);
    assert.equal((yield* files.read(target, owner)).format, 5);
    // Once written, it is what any version of the file may hold.
    yield* change(files, target, [patch(name, 2, { x: 1 })]);
    assert.equal((yield* files.read(target, owner)).format, 5);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("goes from combinations to notes, and shows each app what it can draw", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* withNotes(files, target);
    const formatNow = Effect.map(files.read(target, owner), ({ format }) => format);
    yield* change(files, target, [
      add("both", page, "combination", { operation: "unite", ...inClay }),
      add("left", "both", "rectangle", { x: 0, y: 500, width: 100, height: 60 }),
    ]);
    assert.equal(yield* formatNow, 4);
    yield* change(files, target, [
      patch("note", 1, { note: "#f6d978" }),
      patch("arrow", 1, { from: id("a"), to: id("both"), curved: true }),
    ]);
    assert.equal(yield* formatNow, 5);
    // A combination that comes later does not take the file back.
    yield* change(files, target, [add("more", page, "combination")]);
    assert.equal(yield* formatNow, 5);

    const seenBy = (format: number) =>
      Effect.gen(function* () {
        const [seen] = yield* files
          .events({ target, format })
          .pipe(Stream.take(1), Stream.runCollect);
        assert(seen?.type === "snapshot");
        assert.equal(seen.format, 5);
        const find = (name: string) => seen.elements.find((element) => element.id === name)!;
        return { both: find("both").type, note: find("note").type, arrow: find("arrow").props };
      });
    // Upright, from under one to over the other, short of its head.
    const straight = { x: -168, y: 278, width: 436, rotation: 90, end: "arrow" };
    assert.deepEqual(yield* seenBy(3), { both: "group", note: "frame", arrow: straight });
    assert.deepEqual(yield* seenBy(4), { both: "combination", note: "frame", arrow: straight });
    const whole = yield* seenBy(5);
    assert.deepInclude(whole, { both: "combination", note: "text" });
    assert.deepInclude(whole.arrow, { to: "both", curved: true });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("shows an older app notes as sheets with a text, and arrows where they go", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    yield* withNotes(files, target);
    yield* change(files, target, [
      patch("arrow", 1, { from: id("a"), to: id("b"), curved: true }),
      patch("note", 1, { note: "#f6d978", grow: "height" }),
      patch("b", 1, { x: 400 }),
    ]);
    const heard = yield* Queue.unbounded<DesignEvent>();
    yield* files.events({ target, format: 3 }).pipe(
      Stream.runForEach((event) => Queue.offer(heard, event)),
      Effect.forkScoped,
    );
    const first = yield* Queue.take(heard);
    assert(first.type === "snapshot");
    assert.equal(first.format, 5);
    const find = (name: string) => first.elements.find((element) => element.id === name)!;
    assert.deepEqual(find("arrow").props, {
      x: 100,
      y: 30,
      width: 296,
      rotation: 0,
      end: "arrow",
    });
    const sheet = find("note");
    assert.equal(sheet.type, "frame");
    assert.deepInclude(sheet.props, {
      x: 0,
      y: 300,
      width: 200,
      height: 120,
      fills: { note: { order: "a0", kind: "solid", color: "#f6d978" } },
    });
    const words = first.elements.find(({ parentId }) => parentId === "note")!;
    assert.equal(words.type, "text");
    assert.deepInclude(words.props, { x: 16, y: 16, width: 168, ...text("Low tide") });
    // The file itself is as it was drawn.
    const { elements } = yield* files.read(target, owner);
    assert.equal(elements.find((element) => element.id === "arrow")!.props.to, "b");
  }).pipe(Effect.scoped, Effect.provide(layerWorld(makeWorld()))),
);

it.effect("copies a page of a version with its arrows on the copies of its boxes", () =>
  Effect.gen(function* () {
    const files = yield* boot;
    const target = inThread("one");
    const page = yield* withNotes(files, target);
    yield* change(files, target, [
      patch("arrow", 1, { from: id("a"), to: id("nobody") }),
      add("other", page, "line", { from: id("a"), to: id("b") }),
    ]);
    const [version] = yield* versionsOf(files, target);
    yield* files.copyVersion({
      target,
      versionId: version!.id,
      revision: version!.revision,
      pageId: page,
      name: "Copy",
      batchId: "copy",
    });
    const { elements } = yield* files.read(target, owner);
    const made = elements.find(({ props }) => props.name === "Copy")!;
    const copied = elements.filter(({ parentId }) => parentId === made.id);
    const boxes = copied.filter(({ type }) => type === "rectangle").map((each) => String(each.id));
    const lines = copied.filter(({ type }) => type === "line").map(({ props }) => props);
    const whole = lines.find(({ to }) => to !== undefined)!;
    assert.sameMembers([whole.from, whole.to].map(String), boxes);
    const half = lines.find(({ to }) => to === undefined)!;
    assert.include(boxes, String(half.from));
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

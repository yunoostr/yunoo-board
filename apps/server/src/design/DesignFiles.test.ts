import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  CommandId,
  DESIGN_FORMAT,
  DesignElementId,
  type DesignError,
  type DesignEvent,
  type DesignOperation,
  type DesignTarget,
  type OrchestrationV2ThreadShell,
  type Project,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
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
import * as DesignFiles from "./DesignFiles.ts";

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
  const put = (name: string, change: Partial<OrchestrationV2ThreadShell>) => {
    const key = threadId(name);
    threads.set(key, { ...(threads.get(key) ?? liveThreadShell(key)), ...change });
  };
  put("one", { projectId: app });
  put("two", { projectId: app });
  put("elsewhere", { projectId: site });
  put("loose", { projectId: scratch });
  put("other", { projectId: scratch });
  return { threads, put };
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
const layerWorld = (world: ReturnType<typeof makeWorld>, designEnabled = true) =>
  Layer.mock(ThreadManagementService.ThreadManagementService)({
    getThreadShell: (key) => Effect.succeed(world.threads.get(key) ?? null),
    getThreadRecords: (key) => Effect.succeed({ thread: world.threads.get(key) } as never),
    streamDomainEvents: Stream.never,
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
    yield* restarted.events({ type: "project", projectId: app }).pipe(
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
      .events(inThread("loose"))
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
    yield* files.events(target).pipe(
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
    const project = yield* pageIn(files, { type: "project", projectId: app });
    assert.notEqual(empty.elements[0]!.id, project);

    // Nothing was ever saved for it.
    yield* moveThread("loose", scratch, app);
    assert.equal((yield* shown).elements[0]!.id, project);
    yield* drawsIn(project, "first");

    // Out of its project, then in again with a page, then with a file left without any.
    yield* moveThread("loose", app, scratch);
    yield* drawsIn((yield* shown).elements[0]!.id, "own");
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
    assert.equal(yield* reasonOf(Stream.runDrain(files.events(target))), "off");
  }).pipe(Effect.provide(layerWorld(makeWorld(), false))),
);

it.effect("tells who watches a file of its changes, and of no other file's", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const files = yield* boot;
    const heard = yield* Queue.unbounded<DesignEvent>();
    yield* files.events(inThread("loose")).pipe(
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
    yield* sql`
      CREATE TRIGGER disk_full BEFORE INSERT ON design_changes
      BEGIN SELECT RAISE(ABORT, 'disk full'); END
    `;
    const batch = change(files, target, [add("lost", page)], owner, "retried");
    assert.equal(yield* reasonOf(batch), "storage");
    assert.deepStrictEqual(yield* files.read(target, owner), before);
    yield* sql`DROP TRIGGER disk_full`;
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

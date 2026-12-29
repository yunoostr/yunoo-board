import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  DESIGN_FORMAT,
  DesignElementId,
  type DesignError,
  type DesignEvent,
  type DesignOperation,
  type DesignTarget,
  type OrchestrationV2ThreadShell,
  type Project,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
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

const layerWorld = (world: ReturnType<typeof makeWorld>, designEnabled = true) =>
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
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadShell: (key) => Effect.succeed(world.threads.get(key) ?? null),
      streamDomainEvents: Stream.never,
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

it.effect("deletes the file of a deleted thread, never its project's", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const files = yield* boot;
    const sql = yield* SqlClient.SqlClient;
    for (const name of ["one", "loose", "other"]) {
      yield* change(files, inThread(name), [add(name, yield* pageIn(files, inThread(name)))]);
    }
    for (const name of ["one", "loose"]) {
      world.put(name, { deletedAt: DateTime.makeUnsafe("2026-12-29T00:00:00.000Z") });
      yield* files.settleThread(threadId(name));
    }
    assert.equal(yield* reasonOf(files.read(inThread("loose"), owner)), "not-found");
    const left = yield* sql<{ readonly id: string }>`
      SELECT element_id AS "id" FROM design_elements WHERE type <> 'page' ORDER BY element_id
    `;
    assert.deepStrictEqual(
      left.map((row) => row.id),
      ["one", "other"],
    );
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

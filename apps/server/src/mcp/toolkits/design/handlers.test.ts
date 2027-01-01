import { NodeHttpServer } from "@effect/platform-node";
import { assert, it } from "@effect/vitest";
import {
  DesignElementId,
  type DesignEvent,
  type OrchestrationV2ThreadShell,
  type DesignProps,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpBody, HttpClient, HttpRouter } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";

import * as DesignFiles from "../../../design/DesignFiles.ts";
import * as DesignGestures from "../../../design/DesignGestures.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpSessionRegistry from "../../McpSessionRegistry.ts";
import {
  answerOf,
  ask,
  byHand,
  drawPhoneScreen,
  dragged,
  inApp,
  inFile,
  layerWorld,
  makeWorld,
  painter,
  phoneScreen,
  registration,
  scopeOf,
  theFile,
  threadId,
} from "./designTools.testkit.ts";

const TOOLS = [
  ...["list", "read", "look", "create", "update", "move", "delete"].map((name) => `design_${name}`),
  "show",
];
const asPainter = (name: string) => ({
  type: "bot" as const,
  botId: painter,
  threadId: threadId(name),
});
const elementId = (id: string) => DesignElementId.make(id);

/** Draws one element, and gives its id. */
const drawn = (type: string, settings: Record<string, unknown> = {}, more = {}) =>
  Effect.map(ask("design_create", { elements: [{ type, settings, ...more }] }), (answer) => {
    assert.isFalse(answer.isError, answer.text);
    return answer.data.created[0]!.id;
  });

it.effect("draws a phone screen as the user watches, each element saved on its own", () =>
  Effect.gen(function* () {
    const files = yield* DesignFiles.DesignFiles;
    const events = yield* Queue.unbounded<DesignEvent>();
    yield* files.events({ target: inApp }).pipe(
      Stream.runForEach((event) => Queue.offer(events, event)),
      Effect.forkScoped,
    );
    assert.equal((yield* Queue.take(events)).type, "snapshot");

    const { ids } = yield* drawPhoneScreen;
    const count = phoneScreen.flat().length;
    assert.equal(count, 40);
    const seen = yield* Effect.forEach(Array.from({ length: count }), () => Queue.take(events));
    for (const event of seen) {
      assert.equal(event.type, "changed");
      if (event.type !== "changed") continue;
      assert.deepStrictEqual(event.by, { type: "bot", botId: painter });
      assert.lengthOf(
        event.elements.filter(({ type }) => type !== "page"),
        1,
      );
    }
    const title = (yield* theFile).elements.find(({ props }) => props.name === "Title")!;
    assert.equal(title.parentId, ids.get("phone"));
    // Stored as the screen reads it, whatever the short forms.
    assert.deepInclude(title.props, {
      fills: { main: { order: "a0", kind: "solid", color: "#1d1b16" } },
      runs: { main: { order: "a0", text: "Good morning" } },
    });
  }).pipe(Effect.scoped, Effect.provide(layerWorld(makeWorld()))),
);

it.effect("reads one button again to change it, not the screen", () =>
  Effect.gen(function* () {
    const { answers, ids } = yield* drawPhoneScreen;
    const button = ids.get("button")!;
    const list = yield* ask("design_list", {});
    const read = yield* ask("design_read", { id: button });
    const updated = yield* ask("design_update", {
      id: button,
      version: read.data.version,
      settings: { fill: "#b4502d" },
    });
    const look = yield* ask("design_look", { id: button });
    const whole = yield* Effect.map(theFile, ({ elements }) => JSON.stringify(elements).length);
    const sizes = {
      "the file as stored": whole,
      "all the design_create answers": answers.reduce((sum, { text }) => sum + text.length, 0),
      design_list: list.text.length,
      design_read: read.text.length,
      design_update: updated.text.length,
      design_look: look.text.length,
    };
    assert.equal(list.data.total, 41);
    assert.isBelow(sizes.design_list, whole / 2);
    assert.isBelow(sizes.design_read + sizes.design_update, 400);
    assert.isBelow(sizes.design_look, 500);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect(
  "the hand wins: a change made on an old version is refused, with what is there now",
  () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      const box = yield* drawn("rectangle", { name: "Box", x: 10, width: 50, height: 50 });
      const other = yield* drawn("rectangle", { width: 5, height: 5 });
      yield* dragged(box, 300);
      for (const [tool, args] of [
        ["design_update", { settings: { x: 20, fill: "#ff0000" } }],
        ["design_move", { x: 20 }],
        ["design_delete", {}],
      ] as const) {
        const refused = yield* ask(tool, { id: box, version: 1, ...args });
        assert.isTrue(refused.isError);
        assert.equal(refused.data.code, "changed");
        assert.include(refused.data.message, "Nothing was changed");
        assert.equal(refused.data.element.version, 2);
        assert.equal(refused.data.element.settings.x, 300);
      }
      // Moved right before the bot's own change is saved, after the bot's version was checked.
      world.beforeChange.run = Effect.orDie(dragged(box, 400));
      const late = yield* ask("design_update", { id: box, version: 2, settings: { x: 20 } });
      world.beforeChange.run = Effect.void;
      assert.equal(late.data.code, "changed");
      assert.equal(late.data.element.settings.x, 400);
      assert.deepInclude((yield* inFile(box))?.props, { x: 400 });
      // Another element is none of its business.
      const free = yield* ask("design_update", { id: other, version: 1, settings: { x: 7 } });
      assert.isFalse(free.isError);

      yield* byHand({ type: "delete", id: elementId(box), expectedVersion: 3, seenRevision: 99 });
      const gone = yield* ask("design_update", { id: box, version: 3, settings: { x: 20 } });
      assert.equal(gone.data.code, "not_found");
    }).pipe(Effect.provide(layerWorld(world)));
  },
);

it.effect("a Stop ends the drawing between two elements, and what is drawn stays", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    let changes = 0;
    // Asked for while the third is on its way: too late for the check at the start of the call.
    world.beforeChange.run = Effect.sync(() => {
      if (++changes === 3) world.stop("own");
    });
    const elements = Array.from({ length: 6 }, () => ({ type: "rectangle" }));
    const answer = yield* ask("design_create", { elements });
    assert.isTrue(answer.isError);
    assert.lengthOf(answer.data.created, 2);
    assert.include(answer.data.message, "The first 2 of 6 are drawn and stay");
    assert.include(answer.data.message, "this work was stopped");
    const shapes = (yield* theFile).elements.filter(({ type }) => type === "rectangle");
    assert.sameMembers(
      shapes.map(({ id }) => String(id)),
      answer.data.created.map(({ id }) => id),
    );
    // A new run may go on, but not the call of the one before.
    world.beforeChange.run = Effect.sync(() => world.put("own", { activeRunId: "run:2" as never }));
    assert.include(
      (yield* ask("design_create", { elements: [{ type: "star" }] })).data.message,
      "stopped",
    );
    world.beforeChange.run = Effect.void;
    assert.isFalse((yield* ask("design_create", { elements: [{ type: "star" }] })).isError);
    // Once the run is over, the call is refused as it comes.
    world.put("own", { activeRunId: null });
    const over = yield* ask("design_create", { elements: [{ type: "star" }] });
    assert.equal(over.data.code, "parent_not_active");
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect.each<{ readonly why: string; readonly element: object; readonly says: string }>([
  {
    why: "a page of its own",
    element: { type: "html", settings: { html: "<p>Hi</p>" } },
    says: '"html" is not a type of element. The types are page, frame,',
  },
  {
    why: "a script",
    element: { type: "rectangle", settings: { onClick: "alert(1)" } },
    says: '"onClick" is not a setting of a rectangle. A rectangle takes: name, x, y,',
  },
  {
    why: "free style",
    element: { type: "rectangle", settings: { style: "background: url(https://a.test/x)" } },
    says: '"style" is not a setting of a rectangle.',
  },
  {
    why: "style in a font name",
    element: { type: "text", settings: { fontFamily: "a; background: url(https://a.test/x)" } },
    says: "fontFamily: expected one of Inter, Gabarito",
  },
  {
    why: "style in the font of a run",
    element: {
      type: "text",
      settings: { runs: { a: { order: "a0", text: "Hi", fontFamily: "a, url(//a.test)" } } },
    },
    says: "fontFamily: expected one of Inter, Gabarito",
  },
  {
    why: "a font that is not there",
    element: { type: "text", settings: { fontFamily: "Helvetica" } },
    says: "fontFamily: expected one of Inter, Gabarito",
  },
  {
    why: "a remote image",
    element: { type: "image", settings: { asset: "https://a.test/cat.png" } },
    says: "only an image already in this file can be used",
  },
  {
    why: "the image of another file",
    element: {
      type: "rectangle",
      settings: {
        fills: { a: { order: "a0", kind: "image", asset: "a".repeat(64), fit: "cover" } },
      },
    },
    says: "only an image already in this file can be used",
  },
  {
    why: "a color by name",
    element: { type: "rectangle", settings: { fill: "red" } },
    says: 'Element 2 of 2: fill: expected a color, as "#1a2b3c"',
  },
  {
    why: "a setting of another type",
    element: { type: "rectangle", settings: { text: "Hi" } },
    says: '"text" is not a setting of a rectangle.',
  },
  {
    why: "too large a number",
    element: { type: "rectangle", settings: { width: 5_000_000 } },
    says: "width: expected a value between 0 and 1000000",
  },
  {
    why: "a text too long",
    element: { type: "text", settings: { text: "a".repeat(100_001) } },
    says: "runs.main.text: expected a value with a length of at most 100000",
  },
  {
    why: "a parent that is not there",
    element: { type: "rectangle", parent: "nowhere" },
    says: 'parent "nowhere" is neither an element of this file nor the key of an earlier one',
  },
  {
    why: "a parent that holds nothing",
    element: { type: "rectangle", parent: "good" },
    says: "a rectangle cannot hold other elements",
  },
])("refuses $why, in words a bot can act on, and draws nothing", ({ element, says }) =>
  Effect.gen(function* () {
    const refused = yield* ask("design_create", {
      elements: [{ key: "good", type: "rectangle" }, element],
    });
    assert.isTrue(refused.isError);
    assert.equal(refused.data.code, "invalid_request");
    assert.include(refused.data.message, "Nothing was drawn. Element 2 of 2: ");
    assert.include(refused.data.message, says);
    assert.isBelow(refused.text.length, 800);
    assert.equal((yield* theFile).revision, 0);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("an element past a limit of the file is refused with the limit", () =>
  Effect.gen(function* () {
    const id = yield* drawn("text", { text: "Hi" });
    const run = (order: string) => ({ order, text: "a".repeat(99_000) });
    const refused = yield* ask("design_update", {
      id,
      version: 1,
      settings: { runs: { a: run("a1"), b: run("a2"), c: run("a3") } },
    });
    assert.equal(refused.data.code, "invalid_request");
    assert.include(refused.data.message, "an element holds 262144 bytes at most");
    // One that is long but fits is named, not poured into the bot's context.
    yield* ask("design_update", { id, version: 1, settings: { runs: { a: run("a1") } } });
    const read = yield* ask("design_read", { id });
    assert.isBelow(read.text.length, 400);
    assert.include(read.data.leftOut[0], "runs: ");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect.each<{
  readonly why: string;
  readonly thread?: string;
  readonly change?: Partial<OrchestrationV2ThreadShell>;
  readonly reads: boolean;
}>([
  { why: "a supervised thread", change: { runtimeMode: "approval-required" }, reads: true },
  { why: "a thread that plans", change: { interactionMode: "plan" }, reads: true },
  { why: "a project that is not the bot's", thread: "other", reads: false },
  { why: "a thread without a bot", change: { botId: undefined as never }, reads: false },
  {
    why: "work from a linked environment",
    change: { linkOrigin: { sessionId: "l", label: "Laptop", access: "full-access" } },
    reads: false,
  },
])("changes nothing from $why", ({ thread = "own", change = {}, reads }) => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const id = yield* drawn("rectangle");
    world.put(thread, change);
    const list = yield* ask("design_list", {}, thread);
    assert.equal(list.isError, !reads, list.text);
    for (const [tool, args] of [
      ["design_create", { elements: [{ type: "star" }] }],
      ["design_update", { id, version: 1, settings: { x: 1 } }],
      ["design_move", { id, version: 1, x: 1 }],
      ["design_delete", { id, version: 1 }],
    ] as const) {
      const refused = yield* ask(tool, args, thread);
      assert.isTrue(refused.isError, tool);
      assert.equal(refused.data.code, "capability_denied", refused.text);
    }
    assert.equal((yield* theFile).revision, 1);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("a Stop ends what a background subagent draws once the bot's turn is over", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    world.leaveInBackground("own");
    let changes = 0;
    world.beforeChange.run = Effect.sync(() => {
      if (++changes === 3) world.stop("own");
    });
    const elements = Array.from({ length: 6 }, () => ({ type: "rectangle" }));
    const answer = yield* ask("design_create", { elements });
    assert.include(answer.data.message, "The first 2 of 6 are drawn and stay");
    assert.include(answer.data.message, "this work was stopped");
    // The subagent has not heard of the Stop yet, and calls again.
    for (const [tool, args] of [
      ["design_create", { elements }],
      ["design_update", { id: answer.data.created[0]!.id, version: 1, settings: { x: 1 } }],
      ["design_move", { id: answer.data.created[0]!.id, version: 1, x: 1 }],
      ["design_delete", { id: answer.data.created[0]!.id, version: 1 }],
    ] as const) {
      const again = yield* ask(tool, args);
      assert.equal(again.data.code, "capability_denied", again.text);
      assert.include(again.data.message, "this work was stopped");
    }
    assert.equal((yield* theFile).revision, 2);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect.each([
  { why: "its turn", stopFirst: true },
  { why: "the turn after it", stopFirst: false },
])("a call goes on past its turn, until a Stop on $why", ({ stopFirst }) => {
  const world = makeWorld();
  return Effect.gen(function* () {
    let changes = 0;
    world.beforeChange.run = Effect.sync(() => {
      changes++;
      if (changes === 2) world.leaveInBackground("own");
      if (changes === 4 && stopFirst) world.stop("own");
      if (changes === 4) world.put("own", { activeRunId: "run:next" as never });
      if (changes === 5 && !stopFirst) world.stop("own");
    });
    const elements = Array.from({ length: 6 }, () => ({ type: "rectangle" }));
    const answer = yield* ask("design_create", { elements });
    assert.include(answer.data.message, "this work was stopped");
    assert.lengthOf(answer.data.created, stopFirst ? 3 : 4);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("a turn that ends without a Stop stops nothing its background subagent draws", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    let changes = 0;
    world.beforeChange.run = Effect.sync(() => {
      changes++;
      if (changes === 2) world.leaveInBackground("own");
      if (changes === 4) world.put("own", { activeRunId: "run:next" as never });
    });
    const elements = Array.from({ length: 6 }, () => ({ type: "rectangle" }));
    const answer = yield* ask("design_create", { elements });
    assert.isFalse(answer.isError, answer.text);
    assert.lengthOf(answer.data.created, 6);
  }).pipe(Effect.provide(layerWorld(world)));
});

/** A page with `card`, which holds `box` and the frame `inner`, and beside it `free` and `loose`. */
const lockable = Effect.gen(function* () {
  const answer = yield* ask("design_create", {
    elements: [
      { key: "card", type: "frame" },
      { key: "box", type: "rectangle", parent: "card" },
      { key: "inner", type: "frame", parent: "card" },
      { key: "free", type: "frame" },
      { key: "loose", type: "rectangle" },
    ],
  });
  return new Map(answer.data.created.map(({ key, id }) => [key!, id]));
});

type Lockable = "card" | "box" | "inner" | "free" | "loose";
const lockCases: ReadonlyArray<{
  readonly why: string;
  readonly lock: Lockable;
  readonly tool: string;
  /** Ids by name in `id` and `parent`. */
  readonly args: { readonly id?: Lockable; readonly parent?: Lockable } & Record<string, unknown>;
}> = [
  {
    why: "changing it",
    lock: "box",
    tool: "design_update",
    args: { id: "box", settings: { x: 9 } },
  },
  { why: "moving it", lock: "box", tool: "design_move", args: { id: "box", x: 9 } },
  {
    why: "moving it elsewhere",
    lock: "box",
    tool: "design_move",
    args: { id: "box", parent: "free" },
  },
  { why: "deleting it", lock: "box", tool: "design_delete", args: { id: "box" } },
  {
    why: "unlocking it",
    lock: "box",
    tool: "design_update",
    args: { id: "box", settings: { locked: false } },
  },
  {
    why: "changing what it holds",
    lock: "card",
    tool: "design_update",
    args: { id: "box", settings: { x: 9 } },
  },
  {
    why: "moving out what it holds",
    lock: "card",
    tool: "design_move",
    args: { id: "box", parent: "free" },
  },
  { why: "deleting what it holds", lock: "card", tool: "design_delete", args: { id: "box" } },
  { why: "deleting what holds it", lock: "box", tool: "design_delete", args: { id: "card" } },
  { why: "drawing in it", lock: "card", tool: "design_create", args: { parent: "card" } },
  {
    why: "drawing in a frame it holds",
    lock: "card",
    tool: "design_create",
    args: { parent: "inner" },
  },
  {
    why: "moving something into it",
    lock: "card",
    tool: "design_move",
    args: { id: "loose", parent: "card" },
  },
];

it.effect.each(
  lockCases.flatMap((each) => [
    { ...each, when: "before the call" },
    { ...each, when: "right before the change is saved" },
  ]),
)("what the user locked refuses a bot $why, locked $when", ({ lock, tool, args, when }) => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const ids = yield* lockable;
    const locked = ids.get(lock)!;
    const parent = args.parent && ids.get(args.parent);
    const lockIt = byHand({
      type: "update",
      id: elementId(locked),
      expectedVersion: 1,
      props: { locked: true },
    }).pipe(Effect.orDie, Effect.asVoid);
    const isLate = when !== "before the call";
    if (isLate) world.beforeChange.run = lockIt;
    else yield* lockIt;

    const id = args.id === undefined ? undefined : ids.get(args.id)!;
    const read = id === undefined ? undefined : (yield* ask("design_read", { id })).data;
    const refused = yield* ask(
      tool,
      read === undefined
        ? { elements: [{ type: "star", parent }] }
        : {
            ...args,
            id,
            version: read.version,
            ...(parent !== undefined && { parent }),
            ...(tool === "design_delete" && read.holds && { code: read.holds.code }),
          },
    );
    const sentLock = "settings" in args && "locked" in (args.settings as object);
    assert.isTrue(refused.isError);
    if (isLate && sentLock) {
      assert.include(refused.data.message, "only the user locks and unlocks");
      return;
    }
    assert.equal(refused.data.code, "capability_denied", refused.text);
    assert.include(refused.data.message, `The user locked "${locked}"`);
    assert.include(refused.data.message, "Ask the user");
    const { elements } = yield* theFile;
    assert.lengthOf(elements, 6);
    // Only the hand changed anything: the lock.
    assert.deepStrictEqual(
      elements.filter(({ version }) => version > 1).map((element) => [element.id, element.version]),
      [[elementId(locked), 2]],
    );
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("a locked neighbour may get another order key, and keeps its place and its look", () =>
  Effect.gen(function* () {
    const page = (yield* theFile).elements[0]!.id;
    for (const id of ["one", "three", "two"]) {
      yield* byHand({
        type: "create",
        id: elementId(id),
        parentId: page,
        order: "a5",
        elementType: "rectangle",
        props: { name: id, x: 3, locked: true },
      });
    }
    const between = yield* drawn("star", {}, { before: "three" });
    const { data } = yield* ask("design_list", {});
    assert.deepStrictEqual(
      data.elements.split("\n").map((line) => line.trim().split(" ")[0]),
      [page, "one", between, "three", "two"],
    );
    for (const id of ["one", "three", "two"]) {
      const element = (yield* inFile(id))!;
      assert.equal(element.parentId, page);
      assert.deepStrictEqual(element.props, { name: id, x: 3, locked: true });
    }
    // The way there is real: the two above it needed another key.
    assert.equal((yield* inFile("one"))!.order, "a5");
    assert.notEqual((yield* inFile("three"))!.order, "a5");
    const moved = yield* ask("design_move", { id: "one", version: 1, before: "two" });
    assert.include(moved.data.message, 'The user locked "one"');
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a lock holds back the bot alone, and nothing around it", () =>
  Effect.gen(function* () {
    const ids = yield* lockable;
    const [card, box] = [ids.get("card")!, ids.get("box")!];
    yield* byHand({
      type: "update",
      id: elementId(box),
      expectedVersion: 1,
      props: { locked: true },
    });
    yield* dragged(box, 40);
    const moved = yield* ask("design_move", { id: card, version: 1, x: 5 });
    assert.isFalse(moved.isError, moved.text);
    yield* drawn("star", {}, { parent: card, before: box });
    assert.equal((yield* inFile(box))!.version, 3);

    // A bot sets no lock, so each one is the user's.
    const locking = yield* ask("design_create", {
      elements: [{ type: "star" }, { type: "star", settings: { locked: true } }],
    });
    assert.include(
      locking.data.message,
      "Nothing was drawn. Element 2 of 2: locked: only the user",
    );

    yield* byHand({
      type: "update",
      id: elementId(box),
      expectedVersion: 3,
      props: { locked: null },
    });
    const free = yield* ask("design_update", { id: box, version: 4, settings: { x: 1 } });
    assert.isFalse(free.isError, free.text);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a right lost while a change waits for its turn stops it", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    world.beforeChange.run = Effect.sync(() => world.put("own", { interactionMode: "plan" }));
    const refused = yield* ask("design_create", { elements: [{ type: "star" }] });
    assert.equal(refused.data.code, "capability_denied");
    assert.equal((yield* theFile).revision, 0);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("refuses every tool while Design is off, even called by name", () =>
  Effect.gen(function* () {
    const refused = yield* ask("design_list", {});
    assert.equal(refused.data.code, "capability_denied");
    assert.include(refused.data.message, "turned off");
  }).pipe(Effect.provide(layerWorld(makeWorld(), false))),
);

it.effect.each([{ designEnabled: true }, { designEnabled: false }])(
  "is offered to a bot's agent when Design is on, and not otherwise: $designEnabled",
  ({ designEnabled }) =>
    Effect.gen(function* () {
      const world = makeWorld();
      const { design: _, ...bot } = scopeOf("own");
      const person = { ...bot, capabilities: new Set(["orchestration"] as const) };
      const server = McpHttpServer.layerMcpTransport(registration).pipe(
        Layer.provide(
          Layer.mock(McpSessionRegistry.McpSessionRegistry)({
            resolve: (token) => Effect.succeed(token === "bot" ? bot : person),
          }),
        ),
        Layer.provide(ServerSettings.layerTest({ designEnabled })),
        Layer.provide(layerWorld(world, designEnabled)),
      );
      yield* HttpRouter.serve(server, { disableListenLog: true, disableLogger: true }).pipe(
        Layer.build,
      );
      const http = yield* HttpClient.HttpClient;
      const listed = Effect.fnUntraced(function* (token: string) {
        const post = (body: string, headers = {}) =>
          http.post("/mcp", {
            headers: {
              accept: "application/json, text/event-stream",
              authorization: `Bearer ${token}`,
              ...headers,
            },
            body: HttpBody.text(body, "application/json"),
          });
        const initialized = yield* post(
          `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"bot","version":"1"}}}`,
        );
        const text = yield* (yield* post(
          `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`,
          {
            "mcp-session-id": initialized.headers["mcp-session-id"]!,
            "mcp-protocol-version": "2025-06-18",
          },
        )).text;
        return TOOLS.filter((name) => text.includes(`"${name}"`));
      });
      assert.deepStrictEqual(yield* listed("bot"), designEnabled ? TOOLS : ["show"]);
      assert.deepStrictEqual(yield* listed("person"), []);
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("deletes what a frame holds only when the bot has seen all of it", () =>
  Effect.gen(function* () {
    const frame = yield* drawn("frame", { name: "Menu" });
    yield* drawn("text", { text: "One" }, { parent: frame });
    const unseen = yield* ask("design_delete", { id: frame, version: 1 });
    assert.include(unseen.data.message, "it holds 1 other, which would go with it");
    const { code } = unseen.data.element.holds;
    // The user draws in it meanwhile, which leaves the frame at its version.
    yield* byHand({
      type: "create",
      id: elementId("by-hand"),
      parentId: elementId(frame),
      order: "a5",
      elementType: "star",
      props: {},
    });
    const refused = yield* ask("design_delete", { id: frame, version: 1, code });
    assert.equal(refused.data.code, "changed");
    assert.isDefined(yield* inFile("by-hand"));
    const now = refused.data.element.holds.code;
    const deleted = yield* ask("design_delete", { id: frame, version: 1, code: now });
    assert.equal(deleted.data.deleted, 3);
    assert.lengthOf((yield* theFile).elements, 1);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("moves an element into another and under a sibling, even where two share a key", () =>
  Effect.gen(function* () {
    const frame = yield* drawn("frame");
    const page = (yield* inFile(frame))!.parentId!;
    for (const id of ["one", "two"]) {
      yield* byHand({
        type: "create",
        id: elementId(id),
        parentId: elementId(frame),
        order: "a5",
        elementType: "rectangle",
        props: {},
      });
    }
    const star = yield* drawn("star", { x: 500 });
    const moved = yield* ask("design_move", { id: star, version: 1, before: "two", x: 5 });
    assert.equal(moved.data.version, 2, moved.text);
    const idsIn = (inside: string) =>
      Effect.map(ask("design_list", { inside }), ({ data }) =>
        data.elements.split("\n").map((line) => line.trim().split(" ")[0]),
      );
    assert.deepStrictEqual(yield* idsIn(frame), ["one", star, "two"]);
    assert.deepInclude((yield* inFile(star))?.props, { x: 5 });
    yield* ask("design_move", { id: star, version: 2, parent: page });
    assert.deepStrictEqual(yield* idsIn(page), [frame, "one", "two", star]);
    const loop = yield* ask("design_move", { id: frame, version: 1, parent: frame });
    assert.include(loop.data.message, "cannot go inside itself");
    const nowhere = yield* ask("design_move", { id: star, version: 3 });
    assert.include(nowhere.data.message, "Say where to");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("lists a file in parts, and no text in it passes for a line of the list", () =>
  Effect.gen(function* () {
    yield* drawPhoneScreen;
    yield* drawn("text", { name: 'a"\nfake rectangle v9', text: "x\u2028y\nz" });
    const lines: Array<string> = [];
    let after: string | undefined;
    let parts = 0;
    do {
      const { data } = yield* ask("design_list", { limit: 10, ...(after && { after }) });
      assert.equal(data.total, 42);
      lines.push(...data.elements.split("\n"));
      after = data.next;
      parts++;
    } while (after !== undefined);
    assert.equal(parts, 5);
    assert.lengthOf(lines, 42);
    assert.lengthOf(new Set(lines), 42);
    const lost = yield* ask("design_list", { after: "gone" });
    assert.include(lost.data.message, "List again without after");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("says what a look at the drawing would show, and why it has no picture", () =>
  Effect.gen(function* () {
    const { ids } = yield* drawPhoneScreen;
    const phone = ids.get("phone")!;
    const look = (id: string) =>
      Effect.map(ask("design_look", { id }), ({ data }) => data.description);
    const fine = yield* look(phone);
    assert.include(fine, "No picture, only this description");
    assert.include(fine, "No browser.");
    assert.include(fine, "No problem found");
    const text = yield* drawn(
      "text",
      {
        name: "Note",
        x: 200,
        y: 790,
        width: 300,
        height: 20,
        fill: "#f0f0f0",
        text: "word ".repeat(60),
      },
      { parent: phone },
    );
    yield* drawn("rectangle", { name: "Ghost", width: 10, height: 10 }, { parent: phone });
    // On the phone's own color, with nothing else behind.
    const pale = yield* drawn(
      "text",
      { name: "Pale", x: 24, y: 720, width: 200, height: 24, fill: "#ffffff", text: "Hello" },
      { parent: phone },
    );
    yield* drawn("star", { name: "Flat", fill: "#000000" }, { parent: phone });
    const wrong = yield* look(phone);
    assert.include(wrong, `"Note" (${text}) goes 110 past the right edge of "Walks"`);
    assert.include(wrong, "lines, and has 20.");
    assert.include(wrong, '"Ghost"');
    assert.include(wrong, "neither fill nor stroke");
    assert.match(wrong, /"Flat" \(\w+\) has no size/);
    assert.include(yield* look(pale), "is hard to read: #ffffff on #f7f5f0, a contrast of 1.1");
    // Also once it was written again, before any screen has measured it.
    const settings = { text: "Hello again", grow: "height" };
    yield* ask("design_update", { id: pale, version: 1, settings });
    assert.notProperty((yield* inFile(pale))!.props, "height");
    assert.include(yield* look(pale), "is hard to read");
    yield* ask("design_update", { id: pale, version: 2, settings: { text: "word ".repeat(60) } });
    assert.match(
      yield* look(pale),
      /"Pale" \(\w+\) goes about \d+ past the bottom edge of "Walks"/,
    );
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("gets the picture of an element, with what the browser measured", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const title = yield* drawn("text", { name: "Title", width: 200, height: 20, text: "Hi" });
    const asked: Array<Parameters<typeof world.picture>[0]> = [];
    world.picture = (input) =>
      Effect.sync(() => {
        asked.push(input);
        const box = { id: title, x: 0, y: 0, width: 200, height: 20, lines: 48 };
        const boxes = new Map([[title, box]]);
        return { data: "AAAA", width: 100, height: 10, scale: 0.5, boxes };
      });
    const before = yield* theFile;
    const result = yield* answerOf("design_look", { id: title });
    assert.isFalse(result.isError);
    assert.deepEqual(result.content[1], {
      type: "image",
      mimeType: "image/png",
      data: new Uint8Array(3),
    });
    const { data } = yield* ask("design_look", { id: title });
    assert.include(data.description, "The picture is what the user sees, at 50% of its size");
    assert.include(data.description, `"Title" (${title}) needs 48 of height, and has 20.`);
    assert.include(JSON.stringify(result.structuredContent), '"scale":0.5');
    // The bytes of the picture are in the image alone.
    assert.notInclude(JSON.stringify(result.structuredContent), "AAAA");
    assert.deepInclude(asked[0], { elementId: title, caller: asPainter("own") });
    assert.deepEqual(yield* theFile, before);
    // Nothing is drawn of what the bot cannot name.
    const gone = yield* ask("design_look", { id: "nobody" });
    assert.isTrue(gone.isError);
    assert.equal(gone.data.code, "not_found");
    assert.lengthOf(asked, 2);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("writes with the fonts there are, and is told of one that is not", () =>
  Effect.gen(function* () {
    const text = yield* drawn("text", { text: "Hi", fontFamily: "literata", list: "bullet" });
    assert.include((yield* inFile(text))!.props, { fontFamily: "literata", list: "bullet" });
    // Written by hand, or by an older version.
    yield* byHand({
      type: "update",
      id: elementId(text),
      expectedVersion: 1,
      props: { fontFamily: "Helvetica" },
    });
    const { data } = yield* ask("design_look", { id: text });
    assert.include(data.description, 'names a font that is not there, "Helvetica"');
    // What the element has already may be sent again with the rest.
    const again = { fontFamily: "Helvetica", fontSize: 20 };
    const kept = yield* ask("design_update", { id: text, version: 2, settings: again });
    assert.isFalse(kept.isError, kept.text);
    const other = yield* ask("design_update", {
      id: text,
      version: 3,
      settings: { fontFamily: "Arial" },
    });
    assert.include(other.data.message, "fontFamily: expected one of Inter, Gabarito");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("writes with a font the user imported, by its name alone", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const asset = "a".repeat(64);
    const fontFile = { asset, lightest: 100, heaviest: 850 };
    const title = yield* drawn("text", { text: "Tide" });
    yield* sql`
      INSERT INTO design_assets (file_id, asset, use, file_name, mime_type, bytes, added_at)
      SELECT file_id, ${asset}, 'font', 'tide.woff2', 'font/woff2', 9, '2026-01-01' FROM design_files
    `;
    yield* byHand({
      type: "update",
      id: elementId(title),
      expectedVersion: 1,
      props: { fontFamily: "Tide Sans", fontFile },
    });
    const { settings } = (yield* ask("design_read", { id: title })).data;
    assert.strictEqual(settings.fontFamily, "Tide Sans");
    assert.notProperty(settings, "fontFile");
    assert.notInclude((yield* ask("design_look", { id: title })).text, "not there");

    // For a whole text, and for one of its parts.
    const note = yield* drawn("text", {
      runs: {
        one: { order: "a0", text: "High ", fontFamily: "tide sans" },
        two: { order: "a1", text: "water", fontFamily: "Caveat" },
      },
    });
    assert.deepInclude((yield* inFile(note))!.props.runs, {
      one: { order: "a0", text: "High ", fontFamily: "Tide Sans", fontFile },
      two: { order: "a1", text: "water", fontFamily: "Caveat" },
    });
    const change = (id: string, version: number, next: DesignProps) =>
      ask("design_update", { id, version, settings: next });
    // Another font takes the file away with it, and what is sent again changes nothing.
    yield* change(title, 2, { fontFamily: "Tide Sans", fontSize: 30 });
    assert.deepInclude((yield* inFile(title))!.props, { fontFile, fontSize: 30 });
    yield* change(title, 3, { fontFamily: "Literata" });
    assert.notProperty((yield* inFile(title))!.props, "fontFile");
    yield* change(note, 1, { runs: { one: { fontFamily: null } } });
    assert.deepEqual((yield* inFile(note))!.props.runs, {
      one: { order: "a0", text: "High " },
      two: { order: "a1", text: "water", fontFamily: "Caveat" },
    });

    for (const wrong of [{ fontFile }, { fontFile: null }, { runs: { x: { fontFile } } }]) {
      const refused = yield* change(title, 4, wrong);
      assert.include(refused.data.message, "fontFile: name the font as fontFamily");
    }
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("draws a path from any path of SVG, in a box of its own", () =>
  Effect.gen(function* () {
    const read = (id: string) => Effect.map(ask("design_read", { id }), ({ data }) => data);
    // A ring as icons have it: arcs, relative moves and a hole.
    const ring = "M12 2a10 10 0 1 0 0 20a10 10 0 100-20zM8 12a4 4 0 118 0a4 4 0 01-8 0z";
    const id = yield* drawn("path", { x: 100, y: 50, data: ring, fillRule: "evenodd" });
    const { settings } = yield* read(id);
    assert.deepInclude(settings, { x: 102, y: 52, width: 20, height: 20, fillRule: "evenodd" });
    assert.match(String(settings.data), /^M10,0C[^Z]*ZM6,10C[^Z]*Z$/);

    // Larger, its curves follow, as under a hand.
    const { data: sized } = yield* ask("design_update", {
      id,
      version: 1,
      settings: { width: 40, height: 60 },
    });
    assert.match(String((yield* read(id)).settings.data), /^M20,0C[^Z]*ZM12,30C[^Z]*Z$/);
    // Other curves count from the corner it has, and give it another size.
    yield* ask("design_update", {
      id,
      version: sized.version,
      settings: { data: "M-10 0h20v30z" },
    });
    assert.deepInclude((yield* read(id)).settings, {
      x: 92,
      y: 52,
      width: 20,
      height: 30,
      data: "M0,0L20,0L20,30Z",
    });

    // With a size, it is the box the bot says.
    const icon = yield* drawn("path", { width: 24, height: 24, data: "M4 4L20 20" });
    assert.deepInclude((yield* read(icon)).settings, { width: 24, height: 24, data: "M4,4L20,20" });
    // As flat as a line, it is not without a size.
    const flat = yield* drawn("path", { data: "M0 0H50", stroke: { color: "#000000", width: 2 } });
    assert.notInclude((yield* ask("design_look", { id: flat })).text, "no size");

    for (const data of ["L1 1", "M0 0L1 1<script>", "", "M0 0" + "L1 1".repeat(10_001)]) {
      const refused = yield* ask("design_create", {
        elements: [{ type: "path", settings: { data } }],
      });
      assert.isTrue(refused.isError);
      assert.include(refused.data.message, "data: expected the d of an SVG path");
    }
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("tells which bot makes which gesture on which element", () =>
  Effect.gen(function* () {
    const gestures = yield* DesignGestures.DesignGestures;
    const now = gestures.atWork.pipe(
      Stream.runHead,
      Effect.map((bots) => {
        const [bot, ...others] = Option.getOrThrow(bots);
        assert.deepStrictEqual(others, []);
        assert.equal(bot?.botId, painter);
        assert.equal(bot?.threadId, threadId("own"));
        return [String(bot?.elementId), bot?.gesture];
      }),
    );
    const box = yield* drawn("rectangle");
    assert.deepStrictEqual(yield* now, [box, "draw"]);
    const text = yield* drawn("text", { text: "Hi" });
    assert.deepStrictEqual(yield* now, [text, "write"]);
    yield* ask("design_read", { id: box });
    assert.deepStrictEqual(yield* now, [box, "point"]);
    yield* ask("design_update", { id: text, version: 1, settings: { text: "Hello" } });
    assert.deepStrictEqual(yield* now, [text, "write"]);
    yield* ask("design_update", { id: box, version: 1, settings: { x: 4 } });
    assert.deepStrictEqual(yield* now, [box, "move"]);
    // Refused, it is no gesture.
    yield* ask("design_update", { id: text, version: 1, settings: { x: 9 } });
    assert.deepStrictEqual(yield* now, [box, "move"]);
    yield* ask("design_update", { id: box, version: 2, settings: { fill: "#000000" } });
    assert.deepStrictEqual(yield* now, [box, "grab"]);
    yield* ask("design_delete", { id: box, version: 3 });
    assert.deepStrictEqual(yield* now, [box, "grab"]);
  }).pipe(Effect.scoped, Effect.provide(layerWorld(makeWorld()))),
);

it.effect("sets every fill, stroke, corner and effect that a person sets by hand", () =>
  Effect.gen(function* () {
    const white = { order: "a0", kind: "solid", color: "#ffffff" };
    const sky = {
      order: "a1",
      kind: "linear",
      from: { x: 0.5, y: 0 },
      to: { x: 0.5, y: 1 },
      stops: { top: { at: 0, color: "#5bb5e8" }, bottom: { at: 1, color: "#d8eff3" } },
    };
    const sun = { ...sky, order: "a2", kind: "radial", opacity: 0.4 };
    const edge = { order: "a0", color: "#0f5c5c", width: 5, style: "dashed", align: "inside" };
    const shadow = { order: "a0", kind: "shadow", x: 0, y: 22, blur: 34, spread: -10 };
    const looks = {
      fills: { white, sky, sun },
      strokes: { edge },
      corners: { topLeft: 46, topRight: 10, bottomRight: 46, bottomLeft: 10 },
      effects: {
        far: { ...shadow, color: "#10213d73" },
        inside: { ...shadow, order: "a1", kind: "inner-shadow", spread: 0, color: "#00000040" },
        blur: { order: "a2", kind: "blur", radius: 2 },
        behind: { order: "a3", kind: "background-blur", radius: 18 },
      },
      opacity: 0.9,
      blend: "multiply",
    };
    const box = yield* drawn("rectangle", { width: 200, height: 100 });
    const drawnSo = yield* ask("design_update", { id: box, version: 1, settings: looks });
    assert.isFalse(drawnSo.isError, drawnSo.text);
    assert.deepInclude((yield* inFile(box))?.props, looks);

    // One of each again, and nothing next to it.
    const settings = {
      fills: { sky: { hidden: true, stops: { top: { color: "#ff0000" } } }, sun: { order: "Zz" } },
      strokes: { edge: { style: "dotted" } },
      corners: { topLeft: 0 },
      effects: { far: null, behind: { radius: 6 } },
      blend: null,
    };
    const again = yield* ask("design_update", { id: box, version: 2, settings });
    assert.isFalse(again.isError, again.text);
    const { far: _, ...effects } = looks.effects;
    const stops = { ...sky.stops, top: { at: 0, color: "#ff0000" } };
    const props = (yield* inFile(box))?.props;
    assert.deepInclude(props, {
      fills: { white, sky: { ...sky, hidden: true, stops }, sun: { ...sun, order: "Zz" } },
      strokes: { edge: { ...edge, style: "dotted" } },
      corners: { ...looks.corners, topLeft: 0 },
      effects: { ...effects, behind: { ...effects.behind, radius: 6 } },
      opacity: 0.9,
    });
    assert.notProperty(props, "blend");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("puts what names no parent on the page the bot drew on last", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const pageOf = (id: string) => Effect.map(inFile(id), (element) => element?.parentId);
    const first = (yield* theFile).elements.find(({ type }) => type === "page")!.id;
    assert.equal(yield* pageOf(yield* drawn("frame")), first);

    // In the call that adds the page, and in the bot's next turn.
    const { data } = yield* ask("design_create", {
      elements: [{ type: "frame" }, { type: "page" }, { type: "frame" }],
    });
    const [before, menu, after] = data.created.map(({ id }) => id) as [string, string, string];
    assert.deepEqual([yield* pageOf(before), yield* pageOf(after)], [first, menu]);
    world.turn("own", {});
    const box = yield* drawn("frame");
    assert.equal(yield* pageOf(box), menu);

    // A page that goes under another one is still the page drawn on.
    const under = yield* ask("design_create", {
      elements: [{ type: "page", before: menu }, { type: "frame" }],
    });
    const [added, inAdded] = under.data.created.map(({ id }) => id) as [string, string];
    assert.equal(yield* pageOf(inAdded), added);

    yield* drawn("text", { text: "Tea" }, { parent: first });
    assert.equal(yield* pageOf(yield* drawn("frame")), first);
    yield* ask("design_update", { id: box, version: 1, settings: { name: "Box" } });
    assert.equal(yield* pageOf(yield* drawn("frame")), menu);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect(
  "leaves a card in the chat for each page a bot changes, and none for what it reads",
  () => {
    const world = makeWorld();
    const cards = () =>
      world.cards
        .splice(0)
        .map(({ key, name, target }) => [
          key,
          name,
          target.tool === "design" ? target.elementId : target,
        ]);
    return Effect.gen(function* () {
      const first = (yield* theFile).elements.find(({ type }) => type === "page")!.id;
      yield* ask("design_list", {});
      yield* ask("design_look", { id: first });
      yield* drawn("color", { name: "Sky", light: "#88bbee" });
      assert.deepEqual(cards(), []);

      const { data } = yield* ask("design_create", {
        elements: [
          { key: "menu", type: "page", settings: { name: "Menu" } },
          { key: "phone", type: "frame", parent: "menu" },
          { type: "text", parent: "phone", settings: { text: "Tea" } },
          { type: "rectangle", parent: first },
        ],
      });
      const [menu, phone, tea, box] = data.created.map(({ id }) => id) as [
        string,
        string,
        string,
        string,
      ];
      assert.deepEqual(cards(), [
        [`design:${menu}`, "Menu", undefined],
        [`design:${first}`, "", undefined],
      ]);

      // A name given to a page is on its card, and an element that changes page is on the new one.
      yield* ask("design_update", {
        id: first,
        version: (yield* inFile(first))!.version,
        settings: { name: "Home" },
      });
      assert.deepEqual(cards(), [[`design:${first}`, "Home", undefined]]);
      world.turn("own", {});
      yield* ask("design_move", { id: box, version: 1, parent: phone });
      assert.deepEqual(cards(), [[`design:${menu}`, "Menu", undefined]]);

      const before = (yield* theFile).revision;
      assert.isFalse((yield* ask("show", { design: tea })).isError);
      assert.deepEqual(cards(), [[`design:${menu}`, "Menu", tea]]);
      yield* ask("show", { design: first });
      assert.deepEqual(cards(), [[`design:${first}`, "Home", undefined]]);
      assert.equal((yield* theFile).revision, before);
      assert.equal((yield* ask("show", { design: "nothing" })).data.code, "not_found");
      const color = (yield* theFile).elements.find(({ type }) => type === "color")!.id;
      assert.equal((yield* ask("show", { design: color })).data.code, "invalid_request");
      assert.deepEqual(cards(), []);

      // The card of a page the bot deletes is only what it left before.
      world.turn("own", {});
      const listed = yield* ask("design_list", {});
      const code = /#(\w+)/.exec(
        listed.data.elements.split("\n").find((line) => line.includes(menu))!,
      );
      const gone = yield* ask("design_delete", {
        id: menu,
        version: (yield* inFile(menu))!.version,
        code: code![1],
      });
      assert.isFalse(gone.isError, gone.text);
      assert.deepEqual(cards(), []);

      world.stop("own");
      assert.isTrue((yield* ask("show", { design: first })).isError);
      assert.deepEqual(cards(), []);
    }).pipe(Effect.provide(layerWorld(world)));
  },
);

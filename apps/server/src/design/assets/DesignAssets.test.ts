import { assert, it } from "@effect/vitest";
import {
  DESIGN_FONT_LIMITS,
  type DesignAddAssetInput,
  DESIGN_IMAGE_LIMITS,
  DesignElementId,
  type DesignOperation,
  type DesignTarget,
  ProjectId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import {
  ask,
  byHand,
  inApp,
  inFile,
  layerWorld,
  makeWorld,
  painter,
  theFile,
  threadId,
} from "../../mcp/toolkits/design/designTools.testkit.ts";
import { type DesignCaller, DesignFiles } from "../DesignFiles.ts";
import { ttf, woff2 } from "../fonts/designFont.testkit.ts";
import * as DesignAssets from "./DesignAssets.ts";

const inSite: DesignTarget = { type: "project", projectId: ProjectId.make("project:site") };
const asPainter = (name: string): Extract<DesignCaller, { type: "bot" }> => ({
  type: "bot",
  botId: painter,
  threadId: threadId(name),
});

/** A PNG as far as its parts go. `text` stands for what a file says beside its picture. */
const png = (width: number, height: number, text = "") => {
  const part = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4);
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const size = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    part("IHDR", size),
    ...(text === "" ? [] : [part("tEXt", Buffer.from(text))]),
    part("IDAT", Buffer.from("pixels")),
    part("IEND", Buffer.alloc(0)),
  ]);
};

let uploads = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++uploads).padStart(12, "0")}`;
/** Puts a file among the attachments, as an upload or a message does. */
const attach = Effect.fnUntraced(function* (id: string, extension: string, bytes: Uint8Array) {
  const fileSystem = yield* FileSystem.FileSystem;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const path = `${attachmentsDir}/${id}.${extension}`;
  yield* fileSystem
    .makeDirectory(attachmentsDir, { recursive: true })
    .pipe(Effect.andThen(fileSystem.writeFile(path, bytes)), Effect.orDie);
  return path;
});
const upload = Effect.fnUntraced(function* (bytes: Uint8Array, target = inApp, name = "png") {
  const attachmentId = `pending-${uuid()}-${name}`;
  const path = yield* attach(attachmentId, name, bytes);
  const input: DesignAddAssetInput = {
    target,
    use: "image",
    from: { type: "upload", attachmentId },
  };
  return { input, path };
});
const add = (input: DesignAddAssetInput) =>
  DesignAssets.DesignAssets.pipe(Effect.flatMap((assets) => assets.add(input)));
const added = (bytes: Uint8Array, target = inApp) =>
  upload(bytes, target).pipe(Effect.flatMap(({ input }) => add(input)));

const stored = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const folder = `${stateDir}/design-assets`;
  const names = (yield* fileSystem.exists(folder)) ? yield* fileSystem.readDirectory(folder) : [];
  return { folder, names };
});
/** A new service on the same store, as after a restart. */
const restarted = Layer.build(DesignAssets.layer).pipe(
  Effect.map((context) => Context.get(context, DesignAssets.DesignAssets)),
);

let elements = 0;
const placed = Effect.fnUntraced(function* (asset: string) {
  const id = DesignElementId.make(`photo${++elements}`);
  const page = (yield* theFile).elements.find(({ type }) => type === "page")!;
  const create: DesignOperation = {
    type: "create",
    id,
    parentId: page.id,
    order: "a0",
    elementType: "image",
    props: { asset },
  };
  yield* byHand(create);
  return id;
});
const days = (count: number) => TestClock.adjust(`${count} days`);
const sweep = DesignAssets.DesignAssets.pipe(Effect.flatMap((assets) => assets.sweep));

it.effect("keeps an image after a restart, once the file it came from is gone", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const { input, path } = yield* upload(png(300, 200, "taken in Paris"));
    const image = yield* add(input);
    assert.deepInclude(image, { mimeType: "image/png", width: 300, height: 200 });
    assert.isFalse(yield* fileSystem.exists(path));
    yield* placed(image.asset);

    const assets = yield* restarted;
    yield* assets.sweep;
    const fileName = yield* assets.fileNameOf(inApp, image.asset);
    const kept = yield* fileSystem.readFile(`${(yield* stored).folder}/${fileName}`);
    // Without what it says beside the picture.
    assert.deepEqual(Buffer.from(kept), png(300, 200));
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("reads the files of a design for a bot of its project, and for no other", () =>
  Effect.gen(function* () {
    const assets = yield* DesignAssets.DesignAssets;
    const [one, other] = [yield* added(png(3, 2)), yield* added(png(4, 2), inSite)];
    const named = new Set([one.asset, other.asset, "a".repeat(64)]);
    const own = { type: "thread", threadId: threadId("own") } as const;
    const read = yield* assets.read(own, asPainter("own"), named, 1000);
    assert.deepEqual([...read!.keys()], [one.asset]);
    assert.deepEqual(Buffer.from(read!.get(one.asset)!), png(3, 2));
    assert.isNull(yield* assets.read(own, asPainter("own"), named, 10));
    const refused = yield* assets.read(inSite, asPainter("own"), named, 1000).pipe(Effect.flip);
    assert.equal(refused.reason, "not-allowed");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("gives a file only through a design that holds it", () =>
  Effect.gen(function* () {
    const assets = yield* DesignAssets.DesignAssets;
    const { asset } = yield* added(png(3, 2));
    const refused = yield* assets.fileNameOf(inSite, asset).pipe(Effect.flip);
    assert.equal(refused.problem, "gone");
    const from = { type: "design", target: inApp, asset } as const;
    yield* add({ target: inSite, use: "image", from });
    assert.equal(yield* assets.fileNameOf(inSite, asset), yield* assets.fileNameOf(inApp, asset));
    assert.lengthOf((yield* stored).names, 1);
    const unknown = { ...from, asset: "a".repeat(64) };
    assert.equal(
      (yield* add({ target: inSite, use: "image", from: unknown }).pipe(Effect.flip)).problem,
      "gone",
    );
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("says why a file cannot be kept, and keeps nothing of it", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    for (const [problem, bytes] of [
      ["unknown-type", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")],
      ["damaged", png(3, 2).subarray(0, 40)],
      ["too-many-pixels", png(16_000, 16_000)],
      ["too-large", new Uint8Array(DESIGN_IMAGE_LIMITS.bytes + 1)],
    ] as const) {
      const { input, path } = yield* upload(bytes);
      const refused = yield* add(input).pipe(Effect.flip);
      assert.equal(refused.problem, problem);
      assert.isFalse(yield* fileSystem.exists(path), problem);
    }
    assert.deepEqual((yield* stored).names, []);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("takes an upload, never a file of a conversation or of the server", () =>
  Effect.gen(function* () {
    const own = `thread-own-${uuid()}`;
    yield* attach(own, "png", png(3, 2));
    for (const attachmentId of [own, `pending-${uuid()}`, "../../settings", ""]) {
      const from = { type: "upload", attachmentId } as const;
      const refused = yield* add({ target: inApp, use: "image", from }).pipe(Effect.flip);
      assert.equal(refused.problem, "gone");
    }
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("stops at what one design may hold", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const first = yield* added(png(3, 2));
    yield* sql`UPDATE design_assets SET bytes = ${DESIGN_IMAGE_LIMITS.designBytes}`;
    const refused = yield* added(png(4, 2)).pipe(Effect.flip);
    assert.equal(refused.problem, "design-full");
    // The same again takes no more room.
    assert.equal((yield* added(png(3, 2))).asset, first.asset);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("places only a file that the design holds", () =>
  Effect.gen(function* () {
    const { asset } = yield* added(png(3, 2), inSite);
    const refused = yield* placed(asset).pipe(Effect.flip);
    assert.equal(refused.reason, "invalid");
    const fill = { order: "a0", kind: "image", asset, fit: "cover" };
    const files = yield* DesignFiles;
    const page = (yield* theFile).elements[0]!;
    const nested = yield* files
      .apply(
        {
          target: inApp,
          batchId: "fill",
          operations: [
            {
              type: "create",
              id: DesignElementId.make("box"),
              parentId: page.id,
              order: "a0",
              elementType: "rectangle",
              props: { fills: { photo: fill } },
            },
          ],
        },
        { type: "owner" },
      )
      .pipe(Effect.flip);
    assert.equal(nested.reason, "invalid");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect(
  "deletes a file only once nothing has named it for a month, undo and versions included",
  () =>
    Effect.gen(function* () {
      const { asset } = yield* added(png(3, 2));
      const never = yield* added(png(4, 2));
      const id = yield* placed(asset);
      yield* sweep;
      const { version } = (yield* inFile(id))!;
      const { revision } = yield* theFile;
      yield* byHand({ type: "delete", id, expectedVersion: version, seenRevision: revision });

      yield* days(31);
      yield* sweep;
      assert.deepEqual((yield* stored).names, [`${asset}.png`]);
      assert.notEqual(never.asset, asset);
      // Undone after all this time.
      yield* byHand({ type: "restore", id, expectedVersion: version + 1 });
      yield* byHand({
        type: "update",
        id,
        expectedVersion: version + 2,
        props: { asset: null },
      });
      yield* days(31);
      yield* sweep;
      assert.lengthOf((yield* stored).names, 1);

      // Its history is forgotten: a month without a use starts now.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE design_changes SET before_json = NULL`;
      yield* sweep;
      yield* days(29);
      yield* sweep;
      assert.lengthOf((yield* stored).names, 1);
      yield* days(2);
      yield* sweep;
      assert.deepEqual((yield* stored).names, []);
      assert.equal((yield* placed(asset).pipe(Effect.flip)).reason, "invalid");
    }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("keeps on disk what another design still holds", () =>
  Effect.gen(function* () {
    const { asset } = yield* added(png(3, 2));
    yield* placed(asset);
    yield* added(png(3, 2), inSite);
    yield* sweep;
    yield* days(31);
    yield* sweep;
    const assets = yield* DesignAssets.DesignAssets;
    assert.equal(yield* assets.fileNameOf(inApp, asset), `${asset}.png`);
    assert.equal((yield* assets.fileNameOf(inSite, asset).pipe(Effect.flip)).problem, "gone");
    assert.lengthOf((yield* stored).names, 1);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("never deletes from the disk what an element of any design still names", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { asset } = yield* added(png(3, 2));
    const unnamed = yield* added(png(4, 2));
    yield* placed(asset);
    yield* sql`DELETE FROM design_assets`;
    yield* sweep;
    assert.deepEqual((yield* stored).names, [`${asset}.png`]);
    assert.notEqual(unnamed.asset, asset);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

const withPhoto = Effect.fnUntraced(function* (world: ReturnType<typeof makeWorld>, name: string) {
  const id = `thread-${name}-${uuid()}`;
  world.attached.set(threadId(name), [
    { type: "image", id: id as never, name: "cat.png", mimeType: "image/png", sizeBytes: 9 },
  ]);
  return yield* attach(id, "png", png(640, 480));
});

const addedFont = Effect.fnUntraced(function* (bytes: Uint8Array, name = "woff2") {
  const { input } = yield* upload(bytes, inApp, name);
  return yield* add({ ...input, use: "font" });
});

it.effect("keeps a font as it came, and deletes it once nothing names it for a month", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const bytes = woff2({ name: "Tide", range: [100, 850] });
    // Whatever its name says.
    const { asset, mimeType, font } = yield* addedFont(bytes, "txt");
    assert.deepEqual(
      [mimeType, font],
      ["font/woff2", { name: "Tide", lightest: 100, heaviest: 850 }],
    );
    const page = (yield* theFile).elements.find(({ type }) => type === "page")!;
    const id = DesignElementId.make("title");
    const fontFile = { asset, lightest: 100, heaviest: 850 };
    yield* byHand({
      type: "create",
      id,
      parentId: page.id,
      order: "a0",
      elementType: "text",
      props: { runs: { one: { order: "a0", text: "Tide", fontFamily: "Tide", fontFile } } },
    });
    yield* sweep;
    yield* days(31);
    const assets = yield* restarted;
    yield* assets.sweep;
    const fileName = yield* assets.fileNameOf(inApp, asset);
    assert.equal(fileName, `${asset}.woff2`);
    const kept = yield* fileSystem.readFile(`${(yield* stored).folder}/${fileName}`);
    assert.deepEqual(Buffer.from(kept), bytes);

    yield* byHand({ type: "update", id, expectedVersion: 1, props: { runs: { one: null } } });
    // An undo or an older version still names it.
    yield* days(31);
    yield* sweep;
    assert.lengthOf((yield* stored).names, 1);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE design_changes SET before_json = NULL`;
    yield* sweep;
    yield* days(31);
    yield* sweep;
    assert.deepEqual((yield* stored).names, []);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("says why a font cannot be kept, and never takes one for an image", () =>
  Effect.gen(function* () {
    for (const [problem, bytes, message] of [
      ["unknown-type", png(3, 2), "not a TTF, OTF, WOFF or WOFF2 font"],
      ["damaged", ttf({ without: "glyf" }), "This font is damaged"],
      ["too-large", new Uint8Array(DESIGN_FONT_LIMITS.bytes + 1), "a font can be up to 10 MB"],
    ] as const) {
      const refused = yield* addedFont(bytes).pipe(Effect.flip);
      assert.equal(refused.problem, problem);
      assert.include(refused.message, message);
    }
    assert.equal((yield* added(ttf()).pipe(Effect.flip)).problem, "unknown-type");
    assert.deepEqual((yield* stored).names, []);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("lets a bot place an image of its own conversation, and no other", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const path = yield* withPhoto(world, "own");
    const others = yield* withPhoto(world, "other");
    const answer = yield* ask("design_create", {
      elements: [
        { type: "image", settings: { attachment: path, fit: "cover" } },
        {
          type: "rectangle",
          settings: {
            fills: { photo: { order: "a0", kind: "image", attachment: "cat.png", fit: "cover" } },
          },
        },
      ],
    });
    assert.isFalse(answer.isError, answer.text);
    const image = (yield* inFile(answer.data.created[0]!.id))!;
    assert.deepInclude(image.props, { fit: "cover", width: 640, height: 480 });
    assert.match(String(image.props.asset), /^[0-9a-f]{64}$/);
    // It stays in the conversation too.
    assert.isTrue(yield* (yield* FileSystem.FileSystem).exists(path));

    for (const attachment of [
      others,
      "https://example.com/cat.png",
      "/etc/hostname",
      "../cat.png",
    ]) {
      const refused = yield* ask("design_update", {
        id: image.id,
        version: image.version,
        settings: { attachment },
      });
      assert.isTrue(refused.isError);
      assert.include(refused.text, "is attached to this conversation");
    }
    world.put("own", { runtimeMode: "approval-required" });
    const assets = yield* DesignAssets.DesignAssets;
    assert.equal(
      (yield* assets.addAttached(inApp, asPainter("own"), "image", path).pipe(Effect.flip)).reason,
      "not-allowed",
    );
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("reads an attached image once under its name and its path", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const attachment = yield* withPhoto(world, "own");
    const assets = yield* DesignAssets.DesignAssets;
    const kept = new Map();
    const add = (name: string) => assets.addAttached(inApp, asPainter("own"), "image", name, kept);
    const first = yield* add(attachment);
    yield* (yield* FileSystem.FileSystem).remove(attachment);
    assert.deepStrictEqual(yield* add("cat.png"), first);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("reads an attached image once in a call, however many elements show it", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const attachment = yield* withPhoto(world, "own");
    let reads = 0;
    const read = world.attached.get.bind(world.attached);
    world.attached.get = (id) => {
      reads++;
      return read(id);
    };
    const image = { type: "image", settings: { attachment } } as const;
    const answer = yield* ask("design_create", { elements: [image, image, image] });
    assert.isFalse(answer.isError, answer.text);
    assert.equal(reads, 1);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("knows how large a bot's image is in a frame that lays it out", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const attachment = yield* withPhoto(world, "own");
    const { data } = yield* ask("design_create", {
      elements: [
        { key: "frame", type: "frame", settings: { layout: { mode: "column", gap: 10 } } },
        { type: "image", settings: { attachment }, parent: "frame" },
        { type: "rectangle", settings: { width: 10, height: 10 }, parent: "frame" },
      ],
    });
    const [frame, , under] = data.created;
    const freed = yield* ask("design_update", {
      id: frame!.id,
      version: 1,
      settings: { layout: null },
    });
    assert.isFalse(freed.isError, freed.text);
    assert.notProperty(freed.data, "note");
    assert.deepInclude((yield* inFile(under!.id))!.props, { y: 490 });
    assert.deepInclude((yield* inFile(frame!.id))!.props, { width: 640, height: 500 });
  }).pipe(Effect.provide(layerWorld(world)));
});

// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import {
  DESIGN_FONT_LIMITS,
  DESIGN_IMAGE_LIMITS,
  type DesignAddAssetInput,
  type DesignAsset,
  type DesignAssetProblem,
  type DesignAssetUse,
  DesignError,
  type DesignTarget,
} from "@yunoo/contracts";
import { readDesignImage } from "@yunoo/shared/designImage";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { deletePendingAttachment } from "../../assets/AttachmentUpload.ts";
import {
  attachmentRelativePath,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPath,
  resolveAttachmentPathById,
} from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../serverActivation.ts";
import { type DesignCaller, DesignFiles } from "../DesignFiles.ts";
import { readDesignFont } from "../fonts/readDesignFont.ts";
import {
  amongAssets,
  assetsInUse,
  designAssetsFolder,
  mendJoinedAssets,
} from "./designAssetRows.ts";

/** A file that no element, undo or version has named for this long is deleted. */
const KEPT_UNUSED_DAYS = 30;

/** The images and fonts of designs, kept on disk once each. Only `DesignFiles.apply` places them. */
export class DesignAssets extends Context.Service<
  DesignAssets,
  {
    /** Keeps a file that the user uploaded, or that another of their designs holds. */
    readonly add: (input: DesignAddAssetInput) => Effect.Effect<DesignAsset, DesignError>;
    /**
     * Keeps a file attached to the bot's own conversation. `attachment` is its path as the agent
     * was told it, or its name.
     */
    readonly addAttached: (
      target: DesignTarget,
      caller: Extract<DesignCaller, { type: "bot" }>,
      use: DesignAssetUse,
      attachment: string,
      /** What the same call kept already, by attachment id: none is read twice. */
      kept?: Map<string, DesignAsset>,
    ) => Effect.Effect<DesignAsset, DesignError>;
    /** The name on disk of a file that the design holds, for the user, who may read them all. */
    readonly fileNameOf: (
      target: DesignTarget,
      asset: string,
    ) => Effect.Effect<string, DesignError>;
    /**
     * What is in those of `assets` that the design holds, for whoever may read the design. Null when
     * they weigh more than `most` bytes together: then none is read.
     */
    readonly read: (
      target: DesignTarget,
      caller: DesignCaller,
      assets: ReadonlySet<string>,
      most: number,
    ) => Effect.Effect<ReadonlyMap<string, Uint8Array> | null, DesignError>;
    /** Deletes what has been of no use for long. */
    readonly sweep: Effect.Effect<void>;
    /** Sweeps now, then every day. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("yunoo/design/assets/DesignAssets") {}

interface Checked extends Omit<DesignAsset, "asset"> {
  /** What is kept, which may be less than what came in. */
  readonly bytes: Uint8Array;
}
/** How a file is checked, by what it is for. Its name and announced type count for nothing. */
const CHECKS: Record<
  DesignAssetUse,
  {
    readonly maxBytes: number;
    readonly check: (bytes: Uint8Array) => Result.Result<Checked, DesignAssetProblem>;
  }
> = {
  image: { maxBytes: DESIGN_IMAGE_LIMITS.bytes, check: readDesignImage },
  font: { maxBytes: DESIGN_FONT_LIMITS.bytes, check: readDesignFont },
};
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "font/ttf": "ttf",
  "font/otf": "otf",
  "font/woff": "woff",
  "font/woff2": "woff2",
};

const megabytes = (bytes: number) => bytes / 1024 / 1024;
const PROBLEMS: Record<DesignAssetProblem, string> = {
  "too-large": `This file is too large: an image can be up to ${megabytes(DESIGN_IMAGE_LIMITS.bytes)} MB.`,
  "too-many-pixels": `This image is too large: it can have up to ${DESIGN_IMAGE_LIMITS.pixels / 1e6} million pixels, and ${DESIGN_IMAGE_LIMITS.side} on a side.`,
  "unknown-type": "This file is not a PNG, JPEG, WebP or GIF image.",
  damaged: "This image is damaged and cannot be read.",
  "design-full": `This design already holds ${megabytes(DESIGN_IMAGE_LIMITS.designBytes)} MB of files, the most it can.`,
  gone: "This file is no longer there.",
};
const FONT_PROBLEMS: Partial<Record<DesignAssetProblem, string>> = {
  "too-large": `This file is too large: a font can be up to ${megabytes(DESIGN_FONT_LIMITS.bytes)} MB.`,
  "unknown-type": "This file is not a TTF, OTF, WOFF or WOFF2 font.",
  damaged: "This font is damaged and cannot be read.",
};
const refuse = (problem: DesignAssetProblem, use: DesignAssetUse = "image") =>
  new DesignError({
    reason: "invalid",
    message: (use === "font" ? FONT_PROBLEMS[problem] : undefined) ?? PROBLEMS[problem],
    problem,
  });
const isDesignError = Schema.is(DesignError);

interface AssetRow {
  readonly asset: string;
  readonly use: DesignAssetUse;
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: number;
  readonly width: number | null;
  readonly height: number | null;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const files = yield* DesignFiles;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = designAssetsFolder(config.stateDir, path);
  // A file is written before the row that names it, and must not be swept in between.
  const disk = yield* Semaphore.make(1);

  const storage = <A, E, R>(effect: Effect.Effect<A, E | DesignError, R>) =>
    effect.pipe(
      Effect.catchIf(
        (error): error is Exclude<E | DesignError, DesignError> => !isDesignError(error),
        (cause) =>
          Effect.logWarning("the files of a design could not be read or saved", { cause }).pipe(
            Effect.andThen(
              new DesignError({
                reason: "storage",
                message: "The file could not be read or saved.",
              }),
            ),
          ),
      ),
    );

  const selectAsset = Effect.fn("DesignAssets.select")(function* (fileId: string, asset: string) {
    const [row] = yield* sql<AssetRow>`
      SELECT asset, use, file_name AS "fileName", mime_type AS "mimeType", bytes, width, height
      FROM design_assets WHERE file_id = ${fileId} AND asset = ${asset}
    `;
    return row ?? (yield* refuse("gone"));
  });

  const insertAsset = Effect.fn("DesignAssets.insert")(function* (fileId: string, row: AssetRow) {
    const [held] = yield* sql<{ readonly bytes: number }>`
      SELECT COALESCE(SUM(bytes), 0) AS "bytes" FROM design_assets
      WHERE file_id = ${fileId} AND asset <> ${row.asset}
    `;
    if (held!.bytes + row.bytes > DESIGN_IMAGE_LIMITS.designBytes) {
      return yield* refuse("design-full");
    }
    const now = DateTime.formatIso(yield* DateTime.now);
    // Nothing names it yet. One that was there already starts its wait again.
    yield* sql`
      INSERT INTO design_assets (
        file_id, asset, use, file_name, mime_type, bytes, width, height, added_at, unused_since
      ) VALUES (
        ${fileId}, ${row.asset}, ${row.use}, ${row.fileName}, ${row.mimeType}, ${row.bytes},
        ${row.width}, ${row.height}, ${now}, ${now}
      )
      ON CONFLICT (file_id, asset) DO UPDATE SET unused_since = excluded.unused_since
      WHERE unused_since IS NOT NULL
    `;
  });

  const answer = ({ asset, mimeType, width, height }: AssetRow): DesignAsset => ({
    asset,
    mimeType,
    ...(width !== null && { width }),
    ...(height !== null && { height }),
  });

  const writeOnce = Effect.fn("DesignAssets.write")(function* (
    fileName: string,
    bytes: Uint8Array,
  ) {
    const kept = path.join(folder, fileName);
    const size = yield* fileSystem.stat(kept).pipe(
      Effect.map((info) => Number(info.size)),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
    );
    if (size === bytes.length) return;
    yield* fileSystem.makeDirectory(folder, { recursive: true });
    const part = `${kept}.part`;
    yield* fileSystem.writeFile(part, bytes);
    yield* fileSystem.rename(part, kept);
  });

  /** Checks the file at `source`, and keeps it beside the design. */
  const keep = Effect.fn("DesignAssets.keep")(function* (
    target: DesignTarget,
    caller: DesignCaller,
    use: DesignAssetUse,
    source: string,
  ) {
    const { maxBytes, check } = CHECKS[use];
    const { size } = yield* fileSystem.stat(source).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => refuse("gone"),
      ),
    );
    if (Number(size) > maxBytes) return yield* refuse("too-large", use);
    const checked = check(yield* fileSystem.readFile(source));
    if (Result.isFailure(checked)) return yield* refuse(checked.failure, use);
    const { bytes, mimeType, width = null, height = null, font } = checked.success;
    const asset = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
    const fileName = `${asset}.${EXTENSIONS[mimeType]!}`;
    const row = { asset, use, fileName, mimeType, bytes: bytes.length, width, height };
    yield* files
      .besideFile(target, caller, true, (fileId) =>
        writeOnce(fileName, bytes).pipe(
          Effect.andThen(sql.withTransaction(insertAsset(fileId, row))),
        ),
      )
      .pipe(disk.withPermits(1));
    return { ...answer(row), ...(font !== undefined && { font }) };
  }, storage);

  const add: DesignAssets["Service"]["add"] = Effect.fn("DesignAssets.add")(function* ({
    target,
    use,
    from,
  }) {
    const caller: DesignCaller = { type: "owner" };
    if (from.type === "design") {
      const row = yield* files.besideFile(from.target, caller, false, (fileId) =>
        selectAsset(fileId, from.asset),
      );
      yield* files
        .besideFile(target, caller, true, (fileId) =>
          sql.withTransaction(
            // Again: it may have been swept since.
            sql`SELECT 1 FROM design_assets WHERE file_name = ${row.fileName} LIMIT 1`.pipe(
              Effect.filterOrFail(
                (found) => found.length > 0,
                () => refuse("gone"),
              ),
              Effect.andThen(insertAsset(fileId, row)),
            ),
          ),
        )
        .pipe(disk.withPermits(1));
      return answer(row);
    }
    // Only what waits to be used: a file of a conversation is read by its own rules.
    const { attachmentId } = from;
    const source =
      parseThreadSegmentFromAttachmentId(attachmentId) === PENDING_ATTACHMENT_THREAD_SEGMENT
        ? resolveAttachmentPathById({ attachmentsDir: config.attachmentsDir, attachmentId })
        : null;
    if (source === null) return yield* refuse("gone");
    return yield* keep(target, caller, use, source).pipe(
      Effect.ensuring(
        deletePendingAttachment(attachmentId).pipe(
          Effect.provideService(ServerConfig.ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
        ),
      ),
    );
  }, storage);

  const addAttached: DesignAssets["Service"]["addAttached"] = Effect.fn("DesignAssets.addAttached")(
    function* (target, caller, use, attachment, kept) {
      // Whether the bot may change the design comes before what it says of the file.
      yield* files.besideFile(target, caller, true, () => Effect.void);
      const { messages } = yield* threads.getThreadRecords(caller.threadId, ["messages"]);
      const attached = messages.flatMap((message) => message.attachments);
      const found =
        attached.findLast(
          (one) =>
            attachmentRelativePath(one) === path.basename(attachment) || one.id === attachment,
        ) ?? attached.findLast((one) => one.name === attachment);
      const source =
        found &&
        resolveAttachmentPath({ attachmentsDir: config.attachmentsDir, attachment: found });
      if (!source) {
        return yield* new DesignError({
          reason: "invalid",
          message: `No file "${attachment}" is attached to this conversation. An image comes from here, or from the design itself: ask the user to attach it.`,
          problem: "gone",
        });
      }
      const known = kept?.get(found.id);
      if (known !== undefined) return known;
      const asset = yield* keep(target, caller, use, source);
      kept?.set(found.id, asset);
      return asset;
    },
    storage,
  );

  const fileNameOf: DesignAssets["Service"]["fileNameOf"] = (target, asset) =>
    files
      .besideFile(target, { type: "owner" }, false, (fileId) => selectAsset(fileId, asset))
      .pipe(
        Effect.map(({ fileName }) => fileName),
        storage,
      );

  const read: DesignAssets["Service"]["read"] = Effect.fn("DesignAssets.read")(function* (
    target,
    caller,
    assets,
    most,
  ) {
    const rows = yield* files.besideFile(
      target,
      caller,
      false,
      (fileId) =>
        sql<Pick<AssetRow, "asset" | "fileName" | "bytes">>`
          SELECT asset, file_name AS "fileName", bytes FROM design_assets
          WHERE file_id = ${fileId} AND asset IN (${amongAssets(sql, assets)})
        `,
    );
    if (rows.reduce((sum, { bytes }) => sum + bytes, 0) > most) return null;
    const found = yield* Effect.forEach(rows, ({ asset, fileName }) =>
      fileSystem.readFile(path.join(folder, fileName)).pipe(
        Effect.map((bytes) => [[asset, bytes] as const]),
        // The drawing shows its place, as the canvas does.
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed([]),
        ),
      ),
    );
    return new Map(found.flat());
  }, storage);

  const sweepDesign = Effect.fn("DesignAssets.sweepDesign")(function* (fileId: string) {
    const used = yield* assetsInUse(sql, fileId).pipe(NodeSqliteClient.readOnly);
    const now = yield* DateTime.now;
    const longAgo = DateTime.formatIso(DateTime.subtract(now, { days: KEPT_UNUSED_DAYS }));
    const among = amongAssets(sql, used);
    // A change made since `used` was read clears `unused_since` itself, so what it names stays.
    yield* sql.withTransaction(
      sql`
        DELETE FROM design_assets
        WHERE file_id = ${fileId} AND unused_since <= ${longAgo}
          AND asset NOT IN (${among})
      `.pipe(
        Effect.andThen(sql`
          UPDATE design_assets
          SET unused_since = CASE WHEN asset IN (${among}) THEN NULL
            ELSE COALESCE(unused_since, ${DateTime.formatIso(now)}) END
          WHERE file_id = ${fileId}
        `),
      ),
    );
  });
  /** Those that no design holds any more. */
  const sweepDisk = Effect.gen(function* () {
    if (!(yield* fileSystem.exists(folder))) return;
    const there = yield* fileSystem.readDirectory(folder);
    const rows = yield* sql<{ readonly fileName: string }>`
      SELECT DISTINCT file_name AS "fileName" FROM design_assets
    `;
    const held = new Set(rows.map(({ fileName }) => fileName));
    const alone = there.filter((fileName) => !held.has(fileName));
    if (alone.length === 0) return;
    // A design that names one may have lost its row, which can be put back. The file cannot.
    const named = yield* assetsInUse(sql).pipe(NodeSqliteClient.readOnly);
    const isNamed = (fileName: string) =>
      !fileName.endsWith(".part") && named.has(path.parse(fileName).name);
    yield* Effect.forEach(
      alone.filter((fileName) => !isNamed(fileName)),
      (fileName) => fileSystem.remove(path.join(folder, fileName), { force: true }),
      { discard: true },
    );
  }).pipe(disk.withPermits(1));

  const quietly = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Effect.logWarning("the unused files of designs could not be deleted", { cause }),
      ),
    );
  const sweep = Effect.gen(function* () {
    yield* mendJoinedAssets(sql);
    const rows = yield* sql<{ readonly fileId: string }>`
      SELECT DISTINCT file_id AS "fileId" FROM design_assets
    `;
    yield* Effect.forEach(rows, ({ fileId }) => quietly(sweepDesign(fileId)), { discard: true });
    yield* sweepDisk;
  }).pipe(quietly);

  const start = Effect.fn("DesignAssets.start")(() =>
    forkParked(sweep.pipe(Effect.repeat(Schedule.spaced("1 day")))),
  );

  return DesignAssets.of({
    add,
    addAttached,
    fileNameOf,
    read,
    sweep,
    start,
  });
});

export const layer = Layer.effect(DesignAssets, make);

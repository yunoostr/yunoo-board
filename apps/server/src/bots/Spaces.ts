// The owner's spaces, and which bot is in which. Kept in the database, not in the bots' folders,
// which their agents write: no bot moves itself. Nothing an agent can call changes them.
import {
  type Bot,
  type BotCreateInput,
  BotId,
  BotStorageError,
  IsoDateTime,
  Space,
  type SpaceCreateInput,
  type SpaceDeleteInput,
  type SpaceDeleteResult,
  type SpaceError,
  SpaceId,
  SpaceImage,
  type SpaceList,
  SpaceNotFoundError,
  SpaceRejectedError,
  type SpaceReorderInput,
  SpaceStorageError,
  type SpaceUpdateInput,
  SPACES_MAX,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Bots from "./Bots.ts";
import { type CheckedSpaceImage, checkSpaceImage, makeSpaceImageFiles } from "./spaceImages.ts";

const decodeSpaces = Schema.decodeUnknownEffect(
  Schema.Array(
    Space.mapFields((fields) => ({
      ...fields,
      image: Schema.NullOr(SpaceImage),
      imageUpdatedAt: Schema.NullOr(IsoDateTime),
      isDefault: Schema.BooleanFromBit,
    })),
  ),
);
const decodeSpaceBots = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ botId: BotId, spaceId: SpaceId })),
);

const readFailed = (cause: SpaceStorageError["cause"]) =>
  new SpaceStorageError({ operation: "read", cause });
const writeFailed = (cause: SpaceStorageError["cause"]) =>
  new SpaceStorageError({ operation: "write", cause });

const decodeDeletedSpaces = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: SpaceId, deletedAt: IsoDateTime })),
);

/** Two names a person would read as one. */
const nameKey = (name: string) => name.normalize("NFC").toLowerCase();

export class Spaces extends Context.Service<
  Spaces,
  {
    readonly list: Effect.Effect<SpaceList, SpaceStorageError>;
    /** The whole list first, then again on each change. */
    readonly events: Stream.Stream<SpaceList, SpaceStorageError>;
    readonly create: (input: SpaceCreateInput) => Effect.Effect<Space, SpaceError>;
    readonly update: (input: SpaceUpdateInput) => Effect.Effect<Space, SpaceError>;
    readonly reorder: (input: SpaceReorderInput) => Effect.Effect<SpaceList, SpaceError>;
    /** What it held is in the default space from then on; says which bots that is. */
    readonly remove: (input: SpaceDeleteInput) => Effect.Effect<SpaceDeleteResult, SpaceError>;
    /**
     * The one way to make a bot: before anyone sees it, it is in its space, and holds nothing of
     * an earlier bot of the same id.
     */
    readonly createBot: (input: BotCreateInput) => Effect.Effect<Bot, BotStorageError>;
    /**
     * The same, for one another bot makes: `claim` has the last word, while no bot can change, and
     * the id is one that `isUsed` and the trash do not know.
     */
    readonly createAskedBot: <E>(
      input: BotCreateInput,
      asked: {
        readonly claim: (bot: Bot) => Effect.Effect<void, BotStorageError | E>;
        readonly isUsed: (id: string) => Effect.Effect<boolean, BotStorageError>;
      },
    ) => Effect.Effect<Bot, BotStorageError | E>;
    /** Where a bot is, or was when it was deleted. */
    readonly ofBot: (id: BotId) => Effect.Effect<SpaceId, SpaceStorageError>;
  }
>()("yunoo/bots/Spaces") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Bots.Bots;
  const random = yield* SecureRandom.SecureRandom;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const changes = yield* PubSub.unbounded<SpaceList>();
  // One change at a time, told before the next one: what is read last is what was sent last.
  const lock = yield* Semaphore.make(1);
  const images = yield* makeSpaceImageFiles((yield* ServerConfig.ServerConfig).stateDir);
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  /**
   * A version later than every one known, here or on another server. A clock that is behind, or
   * was ahead when an earlier change was made, does not decide which change is the last.
   */
  const versionAfter = (...known: ReadonlyArray<string | undefined>) =>
    nowIso.pipe(
      Effect.map((now) =>
        known.reduce<string>((latest, version) => {
          if (version === undefined || version < latest) return latest;
          return DateTime.formatIso(
            DateTime.add(DateTime.makeUnsafe(version), { milliseconds: 1 }),
          );
        }, now),
      ),
    );

  const spaces = sql`
    SELECT space_id AS "id", name, color, icon, image, image_updated_at AS "imageUpdatedAt",
      is_default AS "isDefault", created_at AS "createdAt", updated_at AS "updatedAt"
    FROM spaces ORDER BY position, created_at, space_id
  `.pipe(
    Effect.flatMap(decodeSpaces),
    Effect.map((rows) =>
      rows.map(({ image, imageUpdatedAt, ...space }): Space => ({
        ...space,
        ...(image === null ? {} : { image }),
        ...(imageUpdatedAt === null ? {} : { imageUpdatedAt }),
      })),
    ),
    Effect.mapError(readFailed),
  );

  const list: Spaces["Service"]["list"] = Effect.gen(function* () {
    const rows = yield* sql`
      SELECT bot_id AS "botId", space_id AS "spaceId" FROM space_bots ORDER BY bot_id
    `.pipe(Effect.flatMap(decodeSpaceBots), Effect.mapError(readFailed));
    const deleted = yield* sql`
      SELECT space_id AS "id", deleted_at AS "deletedAt" FROM deleted_spaces ORDER BY space_id
    `.pipe(Effect.flatMap(decodeDeletedSpaces), Effect.mapError(readFailed));
    return { spaces: yield* spaces, bots: rows, ...(deleted.length === 0 ? {} : { deleted }) };
  }).pipe(Effect.withSpan("Spaces.list"));

  /** In one transaction, then told to every device; neither stops halfway when a caller hangs up. */
  const changing = <A>(change: Effect.Effect<A, SpaceError | SqlError.SqlError>) =>
    lock.withPermits(1)(
      sql.withTransaction(change).pipe(
        Effect.catchTags({ SqlError: (cause) => Effect.fail(writeFailed(cause)) }),
        Effect.tap(() =>
          list.pipe(
            Effect.tap((next) => PubSub.publish(changes, next)),
            // Under the lock, so never between a picture's file and the space that shows it.
            Effect.flatMap(({ spaces }) =>
              images.sweep(new Set(spaces.flatMap(({ image }) => image ?? []))),
            ),
            // It is saved: devices that miss it read it when they connect again.
            Effect.ignoreCause({ log: true }),
          ),
        ),
        Effect.uninterruptible,
      ),
    );

  const found = Effect.fnUntraced(function* (id: SpaceId) {
    const all = yield* spaces;
    const space = all.find((each) => each.id === id);
    if (space === undefined) return yield* new SpaceNotFoundError({ id });
    return { all, space };
  });

  const requireFree = (name: string, others: ReadonlyArray<Space>, serverName: string) =>
    others.some((space) => nameKey(space.name ?? serverName) === nameKey(name))
      ? Effect.fail(new SpaceRejectedError({ reason: "name-taken" }))
      : Effect.void;

  const serverName = environment.getDescriptor.pipe(Effect.map(({ label }) => label));

  /** The bots there are, damaged ones too: a bot whose file does not read is still in a space. */
  const existing = bots.list.pipe(
    Effect.map(({ bots, broken }) => new Set<string>([...bots, ...broken].map(({ id }) => id))),
    Effect.mapError(readFailed),
  );

  const put = Effect.fnUntraced(function* (ids: ReadonlyArray<BotId>, space: Space) {
    if (ids.length === 0) return;
    // One deleted meanwhile is left out: its threads stay where they are.
    const known = yield* existing;
    for (const id of ids) {
      if (!known.has(id)) continue;
      yield* space.isDefault
        ? sql`DELETE FROM space_bots WHERE bot_id = ${id}`
        : sql`
            INSERT INTO space_bots (bot_id, space_id) VALUES (${id}, ${space.id})
            ON CONFLICT (bot_id) DO UPDATE SET space_id = excluded.space_id
          `;
    }
  });

  /** Written before the space that shows it: one that names no file would show a hole. */
  const keepImage = (image: CheckedSpaceImage) =>
    images.write(image).pipe(Effect.mapError(writeFailed));

  const create: Spaces["Service"]["create"] = Effect.fn("Spaces.create")(function* (input) {
    const server = yield* serverName;
    const image = input.image === undefined ? undefined : yield* checkSpaceImage(input.image);
    return yield* changing(
      Effect.gen(function* () {
        const all = yield* spaces;
        const { shared } = input;
        const part = shared && all.find((each) => each.id === shared.id);
        if (part !== undefined) {
          yield* put(input.addBots ?? [], part);
          return part;
        }
        if (all.length >= SPACES_MAX) return yield* new SpaceRejectedError({ reason: "too-many" });
        // Another server took the name first: two of a name here are better than half a space.
        if (shared === undefined) yield* requireFree(input.name, all, server);
        const now = yield* nowIso;
        const updatedAt = shared?.updatedAt ?? now;
        const space: Space = {
          id: shared?.id ?? SpaceId.make(yield* Effect.orDie(random.uuidV4())),
          name: input.name,
          color: input.color,
          icon: input.icon,
          ...(image === undefined ? {} : { image: image.name, imageUpdatedAt: updatedAt }),
          isDefault: false,
          createdAt: now,
          updatedAt,
        };
        if (image !== undefined) yield* keepImage(image);
        yield* sql`
          INSERT INTO spaces
            (space_id, name, color, icon, image, image_updated_at, position, created_at, updated_at)
          SELECT ${space.id}, ${space.name}, ${space.color}, ${space.icon}, ${space.image ?? null},
            ${space.imageUpdatedAt ?? null}, COALESCE(MAX(position), 0) + 1, ${now}, ${space.updatedAt}
          FROM spaces
        `;
        yield* sql`DELETE FROM deleted_spaces WHERE space_id = ${space.id}`;
        yield* put(input.addBots ?? [], space);
        return space;
      }),
    );
  });

  const update: Spaces["Service"]["update"] = Effect.fn("Spaces.update")(function* (input) {
    const server = yield* serverName;
    const image = input.image == null ? undefined : yield* checkSpaceImage(input.image);
    return yield* changing(
      Effect.gen(function* () {
        const { all, space } = yield* found(input.id);
        const { copyOf, imageCopyOf } = input;
        if (copyOf !== undefined && copyOf < space.updatedAt) return space;
        const { image: before, imageUpdatedAt: imageBefore, ...bare } = space;
        if (imageCopyOf !== undefined && imageBefore !== undefined && imageCopyOf < imageBefore) {
          return space;
        }
        if (input.name === null && !space.isDefault) {
          return yield* new SpaceRejectedError({ reason: "name-missing" });
        }
        // The other server's copy says the name this one shows for a space without one.
        const isOwnName = copyOf !== undefined && space.name === null && input.name === server;
        const name = input.name === undefined || isOwnName ? space.name : input.name;
        if (name !== space.name && copyOf === undefined) {
          yield* requireFree(
            name ?? server,
            all.filter((each) => each.id !== space.id),
            server,
          );
        }
        const color = input.color ?? space.color;
        const icon = input.icon === undefined ? space.icon : input.icon;
        const shown = input.image === undefined ? before : image?.name;
        // What is no change here can be one to the servers that hold the space too: with `after`, the
        // picture chosen, or none, is the last word whatever this server had.
        const keepsImage =
          input.image === undefined || (input.after === undefined && shown === before);
        const missedChange = input.after !== undefined && input.after > space.updatedAt;
        const isSame =
          name === space.name &&
          color === space.color &&
          icon === space.icon &&
          keepsImage &&
          !missedChange;
        const updatedAt =
          copyOf ??
          (isSame || imageCopyOf !== undefined
            ? space.updatedAt
            : yield* versionAfter(space.updatedAt, imageBefore, input.after));
        const imageUpdatedAt = imageCopyOf ?? (keepsImage ? imageBefore : updatedAt);
        if (image !== undefined) yield* keepImage(image);
        const next: Space = {
          ...bare,
          name,
          color,
          icon,
          ...(shown === undefined ? {} : { image: shown }),
          ...(imageUpdatedAt === undefined ? {} : { imageUpdatedAt }),
          updatedAt,
        };
        yield* sql`
          UPDATE spaces SET name = ${name}, color = ${color}, icon = ${icon},
            image = ${shown ?? null}, image_updated_at = ${imageUpdatedAt ?? null},
            updated_at = ${updatedAt}
          WHERE space_id = ${space.id}
        `;
        // Only from here: a bot another device moved elsewhere meanwhile stays there.
        for (const id of input.removeBots ?? []) {
          yield* sql`DELETE FROM space_bots WHERE bot_id = ${id} AND space_id = ${space.id}`;
        }
        yield* put(input.addBots ?? [], space);
        return next;
      }),
    );
  });

  const reorder: Spaces["Service"]["reorder"] = Effect.fn("Spaces.reorder")(({ ids }) =>
    changing(
      Effect.gen(function* () {
        const all = yield* spaces;
        const first = [...new Set(ids)].filter((id) => all.some((space) => space.id === id));
        const rest = all.map((space) => space.id).filter((id) => !first.includes(id));
        for (const [position, id] of [...first, ...rest].entries()) {
          yield* sql`UPDATE spaces SET position = ${position} WHERE space_id = ${id}`;
        }
        return yield* list;
      }),
    ),
  );

  const remove: Spaces["Service"]["remove"] = Effect.fn("Spaces.remove")((input) =>
    changing(
      Effect.gen(function* () {
        const { id } = input;
        const { space } = yield* found(id);
        if (space.isDefault) return yield* new SpaceRejectedError({ reason: "default" });
        if (input.deletedAt !== undefined && input.deletedAt < space.updatedAt) {
          return { movedBots: [] };
        }
        const known = yield* existing;
        const held = yield* sql`
          DELETE FROM space_bots WHERE space_id = ${id}
          RETURNING bot_id AS "botId", space_id AS "spaceId"
        `.pipe(
          Effect.flatMap(decodeSpaceBots),
          Effect.catchTags({ SchemaError: (cause) => Effect.fail(readFailed(cause)) }),
        );
        // Groups, threads and automations that name it read as in the default space.
        yield* sql`DELETE FROM spaces WHERE space_id = ${id}`;
        const deletedAt = input.deletedAt ?? (yield* versionAfter(space.updatedAt, input.after));
        yield* sql`
          INSERT INTO deleted_spaces (space_id, deleted_at) VALUES (${id}, ${deletedAt})
          ON CONFLICT (space_id) DO UPDATE SET deleted_at = excluded.deleted_at
        `;
        return { movedBots: held.map(({ botId }) => botId).filter((botId) => known.has(botId)) };
      }),
    ),
  );

  const intoSpace = (bot: Bot, spaceId: BotCreateInput["spaceId"]) =>
    changing(
      Effect.gen(function* () {
        yield* sql`DELETE FROM space_bots WHERE bot_id = ${bot.id}`;
        if (spaceId === undefined) return;
        // A space deleted meanwhile holds nothing: the bot is in the default one.
        yield* sql`
          INSERT INTO space_bots (bot_id, space_id)
          SELECT ${bot.id}, space_id FROM spaces WHERE space_id = ${spaceId} AND is_default = 0
        `;
      }),
    ).pipe(
      Effect.mapError((cause) => new BotStorageError({ operation: "write", id: bot.id, cause })),
    );
  const createBot: Spaces["Service"]["createBot"] = Effect.fn("Spaces.createBot")((input) =>
    bots.create(input, (bot) => intoSpace(bot, input.spaceId)),
  );
  const createAskedBot: Spaces["Service"]["createAskedBot"] = Effect.fn("Spaces.createAskedBot")(
    (input, { claim, isUsed }) =>
      bots.create(
        input,
        (bot) => Effect.andThen(claim(bot), intoSpace(bot, input.spaceId)),
        isUsed,
      ),
  );

  const ofBot: Spaces["Service"]["ofBot"] = Effect.fn("Spaces.ofBot")(function* (id) {
    const { spaces, bots } = yield* list;
    const named = bots.find(({ botId }) => botId === id)?.spaceId;
    const space = spaces.find((each) => each.id === named) ?? spaces.find((each) => each.isDefault);
    return space === undefined ? yield* readFailed("No default space.") : space.id;
  });

  return Spaces.of({
    list,
    events: Stream.unwrap(
      lock.withPermits(1)(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(changes);
          return Stream.make(yield* list).pipe(
            Stream.concat(Stream.fromSubscription(subscription)),
          );
        }),
      ),
    ),
    create,
    update,
    reorder,
    remove,
    createBot,
    createAskedBot,
    ofBot,
  });
});

export const layer = Layer.effect(Spaces, make);

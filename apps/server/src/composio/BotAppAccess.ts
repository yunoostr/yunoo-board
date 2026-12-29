import { type AppAccess, type Bot, BotId, type ThreadId } from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";

export type AppCallResult = "ok" | "refused" | "failed";

/**
 * Whether a right lets a bot run an action of this kind. The one rule: every call is checked with
 * it, and the Atelier lists with it what each level lets bots do.
 */
export const allows = (access: AppAccess | undefined, kind: AppAccess) =>
  access === "write" || (access === "read" && kind === "read");

/** A right as it is kept. */
export interface AppRight {
  readonly botId: BotId;
  readonly accountId: string;
  readonly access: AppAccess;
  /** The bot's file or settings cannot be read: it has no access until they can. */
  readonly waiting: boolean;
}

export interface AppCall {
  readonly botId: BotId;
  readonly threadId: ThreadId;
  readonly app: string;
  readonly accountId: string;
  readonly tool: string;
  readonly kind: AppAccess;
  /** A search or a title, 120 characters at most; never a message body, an address or a file. */
  readonly label: string | null;
}

export class BotAppAccessError extends Schema.TaggedError<BotAppAccessError>()(
  "BotAppAccessError",
  {
    cause: Schema.optional(Schema.Defect()),
    /** The bot chosen no longer exists, or was made again since: nothing was given. */
    botGone: Schema.optional(Schema.Boolean),
  },
) {
  override get message(): string {
    return "The bots' app access could not be read or saved.";
  }
}

// The history keeps a month: its longest, and a day for a change of clock, so the calls of the month
// in progress are all there on its last day.
const HISTORY = Duration.days(32);
const FOLLOW_RETRY = "5 seconds";

/**
 * What each bot may do on each Composio account, and the trace of every call. The server is the
 * only writer: no tool given to bots changes a right.
 */
export class BotAppAccess extends Context.Service<
  BotAppAccess,
  {
    /** The accounts the bot may use, for its current generation only. */
    readonly of: (botId: BotId) => Effect.Effect<ReadonlyMap<string, AppAccess>, BotAppAccessError>;
    /** Every right of every bot, those that wait for an unreadable bot included. */
    readonly all: Effect.Effect<ReadonlyArray<AppRight>, BotAppAccessError>;
    /**
     * With `createdAt`, the creation date of the bot the person chose: one made again under its
     * name since then gets nothing.
     */
    readonly set: (
      botId: BotId,
      accountId: string,
      access: AppAccess | "none",
      createdAt?: string,
    ) => Effect.Effect<void, BotAppAccessError>;
    /**
     * One at a time: a change that first looks at which account took the place of which, and what
     * makes an account take another's place.
     */
    readonly exclusive: <A, E, R>(change: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Hands every right on an account to the one that takes its place. */
    readonly move: (fromId: string, toId: string) => Effect.Effect<void, BotAppAccessError>;
    /** Takes away every right on an account that is gone. */
    readonly forgetAccount: (accountId: string) => Effect.Effect<void, BotAppAccessError>;
    /** Writes the trace before the call, so a stop in the middle still leaves one. */
    readonly begin: (call: AppCall) => Effect.Effect<string, BotAppAccessError>;
    readonly finish: (callId: string, result: AppCallResult) => Effect.Effect<void>;
    /** How many calls a thread made to each app, as the trace has them. */
    readonly callsIn: (
      threadId: ThreadId,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly app: string; readonly count: number }>,
      BotAppAccessError
    >;
    /** How many calls bots made since `millis`, the refused ones left out. */
    readonly callsSince: (millis: number) => Effect.Effect<number, BotAppAccessError>;
  }
>()("yunoo/composio/BotAppAccess") {}

const Row = Schema.Struct({
  account_id: Schema.String,
  access: Schema.Literals(["read", "write"]),
  bot_created_at: Schema.String,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const decodeAll = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...Row.fields, bot_id: BotId })),
);
const decodeCalls = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ app: Schema.String, count: Schema.Number })),
);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Bots.Bots;
  const random = yield* SecureRandom.SecureRandom;
  const failed = <E>(cause: E) => new BotAppAccessError({ cause });
  const now = Clock.currentTimeMillis.pipe(
    Effect.map((millis) => DateTime.formatIso(DateTime.makeUnsafe(millis))),
  );

  const pruneExcept = (kept: ReadonlyArray<string>) =>
    kept.length === 0
      ? sql`DELETE FROM bot_generations`
      : sql`DELETE FROM bot_generations WHERE bot_id NOT IN ${sql.in(kept)}`;

  // A deleted bot loses its generation, and with it its rights; a bot made again under its name,
  // seen by its creation date, starts with none. The list each subscription starts with does the
  // same for what happened while the server was stopped. The date comes from the settings the
  // server keeps outside the bot's folder; a bot set up again by a person gets a new one.
  const forget = (botId: BotId) => sql`DELETE FROM bot_generations WHERE bot_id = ${botId}`;
  // A bot without settings yet (not taken from its bot.json, or unreadable) has its date from its
  // folder: its rights wait, untouched, until it has settings again.
  const forgetOlderThan = (bot: Bot) =>
    bot.settingsNotice === undefined
      ? Effect.asVoid(
          sql`DELETE FROM bot_generations WHERE bot_id = ${bot.id} AND bot_created_at <> ${bot.createdAt}`,
        )
      : Effect.void;
  yield* bots.events.pipe(
    Stream.runForEach((event) =>
      event.type === "removed"
        ? forget(event.id)
        : event.type === "upserted"
          ? forgetOlderThan(event.bot)
          : Effect.andThen(
              pruneExcept([
                ...event.list.bots.map((entry) => entry.id),
                // A bot whose file does not load still exists: its rights wait for it.
                ...event.list.broken.map((entry) => entry.id),
              ]),
              Effect.forEach(event.list.bots, (bot) => forgetOlderThan(bot), { discard: true }),
            ),
    ),
    Effect.tapCause((cause) =>
      Effect.logWarning(`bot app rights stopped following bots; restarting in ${FOLLOW_RETRY}`, {
        cause,
      }),
    ),
    Effect.retry(Schedule.spaced(FOLLOW_RETRY)),
    Effect.ignore,
    Effect.forkScoped,
  );

  const of = Effect.fn("BotAppAccess.of")(function* (botId: BotId) {
    const rows = yield* sql`
        SELECT a.account_id, a.access, g.bot_created_at FROM bot_app_access a
        JOIN bot_generations g ON g.bot_id = a.bot_id AND g.generation = a.generation
        WHERE a.bot_id = ${botId}
      `.pipe(Effect.flatMap(decodeRows));
    if (rows.length === 0) return new Map<string, AppAccess>();
    // A bot deleted or made again before it was seen keeps nothing either.
    const bot = yield* bots
      .get(botId)
      .pipe(Effect.asSome, Effect.catchTags({ BotNotFoundError: () => Effect.succeedNone }));
    if (Option.isSome(bot) && bot.value.settingsNotice !== undefined) {
      return new Map<string, AppAccess>();
    }
    if (Option.isNone(bot) || bot.value.createdAt !== rows[0]!.bot_created_at) {
      yield* forget(botId);
      return new Map<string, AppAccess>();
    }
    return new Map(rows.map((row) => [row.account_id, row.access] as const));
  }, Effect.mapError(failed));

  const all = Effect.gen(function* () {
    const list = yield* bots.list;
    const byId = new Map<string, Bot>(list.bots.map((bot) => [bot.id, bot]));
    const broken = new Set(list.broken.map((bot) => bot.id));
    const rows = yield* sql`
      SELECT a.bot_id, a.account_id, a.access, g.bot_created_at FROM bot_app_access a
      JOIN bot_generations g ON g.bot_id = a.bot_id AND g.generation = a.generation
      ORDER BY a.bot_id, a.account_id
    `.pipe(Effect.flatMap(decodeAll));
    return rows.flatMap((row): ReadonlyArray<AppRight> => {
      const bot = byId.get(row.bot_id);
      const waiting = bot === undefined ? broken.has(row.bot_id) : bot.settingsNotice !== undefined;
      // A bot deleted or made again keeps nothing, even before that was seen.
      if (!waiting && bot?.createdAt !== row.bot_created_at) return [];
      return [{ botId: row.bot_id, accountId: row.account_id, access: row.access, waiting }];
    });
  }).pipe(Effect.mapError(failed));

  const set = Effect.fn("BotAppAccess.set")(function* (
    botId: BotId,
    accountId: string,
    access: AppAccess | "none",
    createdAt?: string,
  ) {
    if (access === "none") {
      yield* sql`
        DELETE FROM bot_app_access WHERE bot_id = ${botId} AND account_id = ${accountId}
      `.pipe(Effect.mapError(failed));
      return;
    }
    // Only a bot that exists gets a right; its first one starts its generation.
    const bot = yield* bots
      .get(botId)
      .pipe(
        Effect.mapError(
          (cause) => new BotAppAccessError({ cause, botGone: cause._tag === "BotNotFoundError" }),
        ),
      );
    if (createdAt !== undefined && bot.createdAt !== createdAt) {
      return yield* new BotAppAccessError({ botGone: true });
    }
    const at = yield* now;
    const generation = yield* random.uuidV4().pipe(Effect.mapError(failed));
    yield* forgetOlderThan(bot).pipe(Effect.mapError(failed));
    yield* sql`
      INSERT INTO bot_generations (bot_id, generation, bot_created_at, created_at)
      VALUES (${botId}, ${generation}, ${bot.createdAt}, ${at})
      ON CONFLICT (bot_id) DO NOTHING
    `.pipe(Effect.mapError(failed));
    yield* sql`
      INSERT INTO bot_app_access (bot_id, generation, account_id, access, granted_at)
      SELECT ${botId}, generation, ${accountId}, ${access}, ${at}
      FROM bot_generations WHERE bot_id = ${botId}
      ON CONFLICT (bot_id, account_id) DO UPDATE SET
        generation = excluded.generation,
        access = excluded.access,
        granted_at = excluded.granted_at
    `.pipe(Effect.mapError(failed));
  });

  const forgetAccount = (accountId: string) =>
    sql`DELETE FROM bot_app_access WHERE account_id = ${accountId}`.pipe(
      Effect.mapError(failed),
      Effect.asVoid,
    );
  const move = (fromId: string, toId: string) =>
    sql`
      INSERT INTO bot_app_access (bot_id, generation, account_id, access, granted_at)
      SELECT bot_id, generation, ${toId}, access, granted_at FROM bot_app_access
      WHERE account_id = ${fromId}
      ON CONFLICT (bot_id, account_id) DO NOTHING
    `.pipe(Effect.andThen(forgetAccount(fromId)), sql.withTransaction, Effect.mapError(failed));

  const begin = Effect.fn("BotAppAccess.begin")(function* (call: AppCall) {
    const callId = yield* random.uuidV4().pipe(Effect.mapError(failed));
    const millis = yield* Clock.currentTimeMillis;
    const at = DateTime.formatIso(DateTime.makeUnsafe(millis));
    const oldest = DateTime.formatIso(DateTime.makeUnsafe(millis - Duration.toMillis(HISTORY)));
    const label = call.label === null ? null : call.label.slice(0, 120);
    yield* sql`DELETE FROM app_calls WHERE started_at < ${oldest}`.pipe(Effect.mapError(failed));
    yield* sql`
      INSERT INTO app_calls
        (call_id, started_at, bot_id, thread_id, app, account_id, tool, kind, label, result)
      VALUES (${callId}, ${at}, ${call.botId}, ${call.threadId}, ${call.app}, ${call.accountId},
        ${call.tool}, ${call.kind}, ${label}, 'pending')
    `.pipe(Effect.mapError(failed));
    return callId;
  });

  const finish = (callId: string, result: AppCallResult) =>
    now.pipe(
      Effect.flatMap(
        (at) => sql`
          UPDATE app_calls SET result = ${result}, finished_at = ${at} WHERE call_id = ${callId}
        `,
      ),
      // The call already happened: a trace that cannot be finished stays "pending".
      Effect.ignore,
    );

  const callsIn = (threadId: ThreadId) =>
    sql`
      SELECT app, COUNT(*) AS count FROM app_calls WHERE thread_id = ${threadId} GROUP BY app
    `.pipe(Effect.flatMap(decodeCalls), Effect.mapError(failed));

  const callsSince = (millis: number) =>
    sql`
      SELECT 'all' AS app, COUNT(*) AS count FROM app_calls
      WHERE started_at >= ${DateTime.formatIso(DateTime.makeUnsafe(millis))} AND result <> 'refused'
    `.pipe(
      Effect.flatMap(decodeCalls),
      Effect.map((rows) => rows[0]?.count ?? 0),
      Effect.mapError(failed),
    );

  return BotAppAccess.of({
    of,
    all,
    set,
    exclusive: (yield* Semaphore.make(1)).withPermits(1),
    move,
    forgetAccount,
    begin,
    finish,
    callsIn,
    callsSince,
  });
});

export const layer = Layer.effect(BotAppAccess, make);

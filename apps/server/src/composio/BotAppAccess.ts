import type { BotId, ThreadId } from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";

/** What a bot may do on one account: read only, or read and write. */
export type AppAccess = "read" | "write";
export type AppCallResult = "ok" | "refused" | "failed";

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
  { cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return "The bots' app access could not be read or saved.";
  }
}

// The history keeps a month.
const HISTORY = Duration.days(30);

/**
 * What each bot may do on each Composio account, and the trace of every call. The server is the
 * only writer: no tool given to bots changes a right.
 */
export class BotAppAccess extends Context.Service<
  BotAppAccess,
  {
    /** The accounts the bot may use, for its current generation only. */
    readonly of: (botId: BotId) => Effect.Effect<ReadonlyMap<string, AppAccess>, BotAppAccessError>;
    readonly set: (
      botId: BotId,
      accountId: string,
      access: AppAccess | "none",
    ) => Effect.Effect<void, BotAppAccessError>;
    /** Writes the trace before the call, so a stop in the middle still leaves one. */
    readonly begin: (call: AppCall) => Effect.Effect<string, BotAppAccessError>;
    readonly finish: (callId: string, result: AppCallResult) => Effect.Effect<void>;
  }
>()("yunoo/composio/BotAppAccess") {}

const Row = Schema.Struct({
  account_id: Schema.String,
  access: Schema.Literals(["read", "write"]),
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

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

  // A deleted bot loses its generation, and with it its rights. The list each subscription starts
  // with also clears bots deleted while the server was stopped. Nothing is read from a bot's folder.
  yield* bots.events.pipe(
    Stream.runForEach((event) =>
      event.type === "removed"
        ? sql`DELETE FROM bot_generations WHERE bot_id = ${event.id}`
        : event.type === "snapshot"
          ? pruneExcept([
              ...event.list.bots.map((entry) => entry.id),
              // A bot whose file does not load still exists: its rights wait for it.
              ...event.list.broken.map((entry) => entry.id),
            ])
          : Effect.void,
    ),
    Effect.ignore,
    Effect.forkScoped,
  );

  const of = Effect.fn("BotAppAccess.of")(function* (botId: BotId) {
    const rows = yield* sql`
        SELECT a.account_id, a.access FROM bot_app_access a
        JOIN bot_generations g ON g.bot_id = a.bot_id AND g.generation = a.generation
        WHERE a.bot_id = ${botId}
      `.pipe(Effect.flatMap(decodeRows));
    if (rows.length === 0) return new Map<string, AppAccess>();
    // A bot deleted before its removal was seen keeps nothing either.
    const exists = yield* bots
      .get(botId)
      .pipe(Effect.as(true), Effect.catchTags({ BotNotFoundError: () => Effect.succeed(false) }));
    if (!exists) {
      yield* sql`DELETE FROM bot_generations WHERE bot_id = ${botId}`;
      return new Map<string, AppAccess>();
    }
    return new Map(rows.map((row) => [row.account_id, row.access] as const));
  }, Effect.mapError(failed));

  const set = Effect.fn("BotAppAccess.set")(function* (
    botId: BotId,
    accountId: string,
    access: AppAccess | "none",
  ) {
    if (access === "none") {
      yield* sql`
        DELETE FROM bot_app_access WHERE bot_id = ${botId} AND account_id = ${accountId}
      `.pipe(Effect.mapError(failed));
      return;
    }
    // Only a bot that exists gets a right; its first one starts its generation.
    yield* bots.get(botId).pipe(Effect.mapError(failed));
    const at = yield* now;
    const generation = yield* random.uuidV4().pipe(Effect.mapError(failed));
    yield* sql`
      INSERT INTO bot_generations (bot_id, generation, created_at)
      VALUES (${botId}, ${generation}, ${at})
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

  return BotAppAccess.of({ of, set, begin, finish });
});

export const layer = Layer.effect(BotAppAccess, make);

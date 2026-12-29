import {
  AppAccessError,
  type AppAccess,
  type AppCallReason,
  type AppHistory,
  AppHistoryCall,
  type AppHistoryInput,
  AppsError,
  type AppsStatus,
  BOT_MAIL_THREAD_MESSAGE_PREFIX,
  BotId,
  type ThreadId,
} from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import * as ServerSettings from "../serverSettings.ts";

export type AppCallResult = "ok" | "refused" | "failed" | "unsure";

/** What a call was about, for its line in the history. */
export interface AppCallLabel {
  readonly kind: "search" | "title" | "channel";
  /** 120 characters at most; never a message body, an address or a file. */
  readonly text: string;
}

/**
 * A call as its line tells it. Only what the server itself knows goes in: an account or a tool the
 * bot named and that does not exist stays null, since a name it makes up can hold anything.
 */
export interface AppCall {
  readonly botId: BotId;
  readonly threadId: ThreadId;
  readonly app: string | null;
  readonly accountId: string | null;
  readonly tool: { readonly name: string; readonly title: string; readonly kind: AppAccess } | null;
  readonly label: AppCallLabel | null;
}

export class AppCallsError extends Schema.TaggedError<AppCallsError>()("AppCallsError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The history of app calls could not be read or saved.";
  }
}

/** What a person can read of a call, words included. */
const HISTORY = Duration.days(30);
// Longer than the history: the calls of the longest month are counted on its last day, and
// `RunAppData` asks which account a thread used up to 31 days ago. Nothing readable is left by then.
const KEPT = Duration.days(32);
const TIDY_INTERVAL = Duration.hours(1);
/** The same refused call made again within this time adds to its line instead of making another. */
const SAME_REFUSAL = Duration.hours(1);
const PAGE = 50;
const LABEL_LENGTH = 120;

/**
 * What bots do in the apps: the line each call leaves, and the switch that cuts every app. One
 * instance serves the calls and the clients, so a cut holds for all calls at once.
 */
export class AppCalls extends Context.Service<
  AppCalls,
  {
    /** Writes the line before the call, so a stop in the middle still leaves one. */
    readonly begin: (call: AppCall) => Effect.Effect<string, AppCallsError>;
    readonly finish: (
      callId: string,
      result: AppCallResult,
      reason?: AppCallReason,
    ) => Effect.Effect<void>;
    /** The line of a call that was not sent. */
    readonly refuse: (call: AppCall, reason: AppCallReason) => Effect.Effect<void>;
    /** A person answered the call last refused as `asked`: its line gives way to what follows. */
    readonly answered: (call: AppCall) => Effect.Effect<void>;
    /** How many calls a thread made to each app, the refused ones left out. */
    readonly callsIn: (
      threadId: ThreadId,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly app: string; readonly count: number }>,
      AppCallsError
    >;
    /** How many calls bots made since `millis`, the refused ones left out. */
    readonly callsSince: (millis: number) => Effect.Effect<number, AppCallsError>;
    readonly history: (input: AppHistoryInput) => Effect.Effect<AppHistory, AppsError>;
    /** Erases every line so far. Which thread used which account stays, with nothing to read. */
    readonly clear: Effect.Effect<void, AppAccessError>;
    /** Whether every app is cut. Synchronous, for the last check right before a call is sent. */
    readonly isCut: () => boolean;
    readonly status: Stream.Stream<AppsStatus>;
    /** Holds from the moment it starts, before it is saved. */
    readonly cut: Effect.Effect<AppsStatus, AppAccessError>;
    readonly restore: Effect.Effect<AppsStatus, AppAccessError>;
  }
>()("yunoo/composio/AppCalls") {}

const decodeCounts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ app: Schema.String, count: Schema.Number })),
);
const decodeLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      call_id: Schema.String,
      started_at: Schema.String,
      bot_id: BotId,
      bot_name: Schema.NullOr(Schema.String),
      asked_by: Schema.NullOr(BotId),
      asked_by_name: Schema.NullOr(Schema.String),
      app: Schema.NullOr(Schema.String),
      account_id: Schema.NullOr(Schema.String),
      tool: Schema.NullOr(Schema.String),
      tool_title: Schema.NullOr(Schema.String),
      kind: Schema.NullOr(Schema.Literals(["read", "write"])),
      label_kind: Schema.NullOr(Schema.String),
      label: Schema.NullOr(Schema.String),
      result: AppHistoryCall.fields.result,
      reason: Schema.NullOr(Schema.String),
      times: Schema.Int,
    }),
  ),
);
const decodeBots = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: BotId, name: Schema.NullOr(Schema.String) })),
);

const iso = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Bots.Bots;
  const settings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const failed = <E>(cause: E) => new AppCallsError({ cause });
  const storage = () => new AppAccessError({ reason: "storage" });
  const ago = (duration: Duration.Duration) =>
    Clock.currentTimeMillis.pipe(Effect.map((now) => iso(now - Duration.toMillis(duration))));
  const now = ago(Duration.zero);

  /** Takes every line that started before `until` out of the history. */
  const eraseBefore = (until: string) =>
    sql`DELETE FROM app_calls WHERE started_at < ${until} AND result = 'refused'`.pipe(
      Effect.andThen(sql`
        UPDATE app_calls SET erased = 1, bot_name = NULL, asked_by = NULL, asked_by_name = NULL,
          tool = NULL, tool_title = NULL, kind = NULL, label_kind = NULL, label = NULL
        WHERE started_at < ${until} AND erased = 0
      `),
      sql.withTransaction,
    );
  const tidy = Effect.gen(function* () {
    yield* eraseBefore(yield* ago(HISTORY));
    yield* sql`DELETE FROM app_calls WHERE started_at < ${yield* ago(KEPT)}`;
  });

  // A call the last stop cut short: whether the app received it is not known.
  yield* sql`UPDATE app_calls SET result = 'unsure' WHERE result = 'pending'`.pipe(Effect.orDie);
  yield* tidy.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not clean the history of app calls.", { cause }),
    ),
    Effect.andThen(Effect.sleep(TIDY_INTERVAL)),
    Effect.forever,
    Effect.forkScoped,
  );

  const nameOf = (id: BotId) =>
    bots.get(id).pipe(
      Effect.map((bot) => bot.name),
      Effect.orElseSucceed(() => id),
    );

  /**
   * The bot that asked for what a thread is doing now, when nothing leaves a doubt: every message
   * its turn works on is a request another bot wrote. A person's message, a reply, a report, an
   * automation, or several authors, and nobody is named.
   */
  const askerOf = Effect.fn("AppCalls.askerOf")(function* (threadId: ThreadId, botId: BotId) {
    const rows = yield* sql<{ readonly asker: string | null }>`
      SELECT DISTINCT CASE
        WHEN NOT json_valid(message.payload_json)
          OR COALESCE(json_extract(message.payload_json, '$.createdBy'), 'user') <> 'agent'
          OR json_type(message.payload_json, '$.scheduledTaskId') IS NOT NULL
          OR json_type(message.payload_json, '$.fromWorkflow') IS NOT NULL
          OR json_type(message.payload_json, '$.notification') IS NOT NULL
          OR json_type(message.payload_json, '$.delegatedCompletion') IS NOT NULL
          OR json_type(message.payload_json, '$.linkedSender') IS NOT NULL
          OR json_type(message.payload_json, '$.editedFrom') IS NOT NULL THEN NULL
        WHEN mail.message_id IS NOT NULL THEN
          CASE WHEN mail.type IN ('question', 'handoff') THEN mail.from_bot_id END
        -- What a thread opened by this one writes to it is a report, not a request.
        WHEN json_extract(sender.payload_json, '$.lineage.parentThreadId') = ${threadId}
          OR json_extract(sender.payload_json, '$.spawnedBy.threadId') = ${threadId}
          -- So is what a thread it wrote to sends back, by mail or not.
          OR EXISTS (SELECT 1 FROM bot_messages AS asked WHERE asked.from_thread_id = ${threadId}
            AND asked.to_thread_id = sender.thread_id) THEN NULL
        ELSE json_extract(sender.payload_json, '$.botId')
      END AS asker
      FROM orchestration_v2_projection_runs AS run
      JOIN orchestration_v2_projection_messages AS message
        ON message.run_id = run.run_id AND message.role = 'user'
      LEFT JOIN bot_messages AS mail
        ON message.message_id = ${BOT_MAIL_THREAD_MESSAGE_PREFIX} || mail.message_id
      LEFT JOIN orchestration_v2_projection_threads AS sender
        ON sender.thread_id = CASE WHEN json_valid(message.payload_json)
          THEN json_extract(message.payload_json, '$.senderThreadId') END
      WHERE run.thread_id = ${threadId} AND run.status IN ('starting', 'running', 'waiting')
    `;
    const asker = rows.length === 1 ? rows[0]!.asker : null;
    if (asker === null || asker === botId) return null;
    const id = BotId.make(asker);
    return { id, name: yield* nameOf(id) };
  });

  const write = Effect.fn("AppCalls.write")(function* (
    call: AppCall,
    result: "pending" | "refused",
    reason: AppCallReason | null,
  ) {
    const callId = yield* random.uuidV4();
    const at = yield* now;
    // A name too many is a lie, a name too few is not: without an answer, none is written.
    const asker = yield* askerOf(call.threadId, call.botId).pipe(Effect.orElseSucceed(() => null));
    const label = call.label?.text.slice(0, LABEL_LENGTH) ?? null;
    if (result === "refused") {
      const again = yield* sql`
        UPDATE app_calls SET times = times + 1, finished_at = ${at} WHERE call_id = (
          SELECT call_id FROM app_calls
          WHERE bot_id = ${call.botId} AND started_at >= ${yield* ago(SAME_REFUSAL)}
            AND result = 'refused' AND erased = 0 AND reason = ${reason} AND app IS ${call.app}
            AND account_id IS ${call.accountId} AND tool IS ${call.tool?.name ?? null}
            AND label IS ${label} AND asked_by IS ${asker?.id ?? null}
            -- The answer to a request comes to its own thread.
            AND (reason <> 'asked' OR thread_id = ${call.threadId})
          ORDER BY started_at DESC LIMIT 1
        ) RETURNING call_id
      `;
      if (again.length > 0) return callId;
    }
    yield* sql`
      INSERT INTO app_calls (call_id, started_at, finished_at, bot_id, bot_name, asked_by,
        asked_by_name, thread_id, app, account_id, tool, tool_title, kind, label_kind, label,
        result, reason)
      VALUES (${callId}, ${at}, ${result === "refused" ? at : null}, ${call.botId},
        ${yield* nameOf(call.botId)}, ${asker?.id ?? null}, ${asker?.name ?? null},
        ${call.threadId}, ${call.app}, ${call.accountId}, ${call.tool?.name ?? null},
        ${call.tool?.title ?? null}, ${call.tool?.kind ?? null}, ${call.label?.kind ?? null},
        ${label}, ${result}, ${reason})
    `;
    return callId;
  }, Effect.mapError(failed));

  const finish: AppCalls["Service"]["finish"] = (callId, result, reason) =>
    now.pipe(
      Effect.flatMap(
        (at) => sql`
          UPDATE app_calls SET result = ${result}, reason = ${reason ?? null}, finished_at = ${at}
          WHERE call_id = ${callId}
        `,
      ),
      // The call already happened: a line that cannot be finished stays "pending".
      Effect.ignore,
    );

  const answered: AppCalls["Service"]["answered"] = (call) =>
    sql`
      UPDATE app_calls SET times = times - 1 WHERE call_id = (
        SELECT call_id FROM app_calls
        WHERE bot_id = ${call.botId} AND thread_id = ${call.threadId} AND result = 'refused'
          AND reason = 'asked' AND account_id IS ${call.accountId}
          AND tool IS ${call.tool?.name ?? null}
          AND label IS ${call.label?.text.slice(0, LABEL_LENGTH) ?? null}
        ORDER BY started_at DESC LIMIT 1
      )
    `.pipe(
      Effect.andThen(sql`DELETE FROM app_calls WHERE times < 1`),
      sql.withTransaction,
      Effect.ignore,
    );

  const callsIn = (threadId: ThreadId) =>
    sql`
      SELECT app, COUNT(*) AS count FROM app_calls
      WHERE thread_id = ${threadId} AND result <> 'refused' AND app IS NOT NULL GROUP BY app
    `.pipe(Effect.flatMap(decodeCounts), Effect.mapError(failed));

  const callsSince = (millis: number) =>
    sql`
      SELECT 'all' AS app, COUNT(*) AS count FROM app_calls
      WHERE started_at >= ${iso(millis)} AND result <> 'refused'
    `.pipe(
      Effect.flatMap(decodeCounts),
      Effect.map((rows) => rows[0]?.count ?? 0),
      Effect.mapError(failed),
    );

  const history: AppCalls["Service"]["history"] = Effect.fn("AppCalls.history")(
    function* ({ botId, app, before, limit = PAGE }) {
      const readable = sql`erased = 0 AND started_at >= ${yield* ago(HISTORY)}`;
      const lines = yield* sql`
        SELECT * FROM app_calls WHERE ${sql.and([
          readable,
          ...(botId === undefined ? [] : [sql`bot_id = ${botId}`]),
          ...(app === undefined ? [] : [sql`app = ${app}`]),
          ...(before === undefined
            ? []
            : [sql`(started_at, call_id) < (${before.at}, ${before.id})`]),
        ])}
        ORDER BY started_at DESC, call_id DESC LIMIT ${limit + 1}
      `.pipe(Effect.flatMap(decodeLines));
      const calls = lines.slice(0, limit).map((line): AppHistoryCall => ({
        id: line.call_id,
        at: line.started_at,
        bot: { id: line.bot_id, name: line.bot_name ?? line.bot_id },
        ...(line.asked_by === null
          ? {}
          : { askedBy: { id: line.asked_by, name: line.asked_by_name ?? line.asked_by } }),
        app: line.app,
        accountId: line.account_id,
        tool:
          line.tool === null || line.kind === null
            ? null
            : { name: line.tool, title: line.tool_title ?? line.tool, kind: line.kind },
        label:
          line.label === null || line.label_kind === null
            ? null
            : { kind: line.label_kind, text: line.label },
        result: line.result,
        ...(line.reason === null ? {} : { reason: line.reason }),
        times: line.times,
      }));
      const last = calls.at(-1);
      // SQLite takes the name from the row that holds the latest date.
      const named = yield* sql`
        SELECT bot_id AS id, bot_name AS name, MAX(started_at) FROM app_calls WHERE ${readable}
        GROUP BY bot_id ORDER BY bot_id
      `.pipe(Effect.flatMap(decodeBots));
      const apps = yield* sql<{ readonly app: string }>`
        SELECT DISTINCT app FROM app_calls WHERE ${readable} AND app IS NOT NULL ORDER BY app
      `;
      return {
        calls,
        ...(lines.length > limit && last !== undefined
          ? { next: { at: last.at, id: last.id } }
          : {}),
        bots: named.map(({ id, name }) => ({ id, name: name ?? id })),
        apps: apps.map((row) => row.app),
      };
    },
    Effect.tapCause((cause) =>
      Effect.logWarning("Could not read the history of app calls.", { cause }),
    ),
    Effect.mapError(() => new AppsError({ message: "Could not read what bots did in your apps." })),
  );

  // Past any date: a call that starts in this very millisecond is in what the person erases.
  const clear = eraseBefore("9999").pipe(
    Effect.mapError(storage),
    Effect.asVoid,
    Effect.uninterruptible,
  );

  const saved = yield* sql<{ readonly cutAt: string }>`
    SELECT cut_at AS "cutAt" FROM apps_cut
  `.pipe(Effect.orDie);
  let cutAt = saved[0]?.cutAt ?? null;
  const shown = yield* SubscriptionRef.make<AppsStatus>({ cutAt });
  const set = (next: string | null) =>
    Effect.suspend(() => {
      cutAt = next;
      return SubscriptionRef.set(shown, { cutAt });
    });
  // A cut and a restore never cross.
  const changing = yield* Semaphore.make(1);
  const cut = Effect.gen(function* () {
    // First here, where every call looks: none leaves while it is being saved, and a cut that
    // cannot be saved holds until the server stops.
    if (cutAt === null) yield* set(yield* now);
    yield* sql`
      INSERT INTO apps_cut (id, cut_at) VALUES (1, ${cutAt}) ON CONFLICT (id) DO NOTHING
    `.pipe(Effect.mapError(storage));
    return { cutAt };
  }).pipe(changing.withPermits(1), Effect.uninterruptible);
  const restore = Effect.gen(function* () {
    const { appsEnabled } = yield* settings.getSettings.pipe(Effect.mapError(storage));
    if (!appsEnabled) return yield* new AppAccessError({ reason: "off" });
    // First on the disk: a restart must not cut again what a person was told is back.
    yield* sql`DELETE FROM apps_cut`.pipe(Effect.mapError(storage));
    yield* set(null);
    return { cutAt };
  }).pipe(changing.withPermits(1), Effect.uninterruptible);

  return AppCalls.of({
    begin: Effect.fn("AppCalls.begin")((call: AppCall) => write(call, "pending", null)),
    finish,
    refuse: Effect.fn("AppCalls.refuse")((call: AppCall, reason: AppCallReason) =>
      write(call, "refused", reason).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not note a refused app call.", { cause }),
        ),
        Effect.asVoid,
      ),
    ),
    answered,
    callsIn,
    callsSince,
    history,
    clear,
    isCut: () => cutAt !== null,
    status: SubscriptionRef.changes(shown),
    cut,
    restore,
  });
});

export const layer = Layer.effect(AppCalls, make);

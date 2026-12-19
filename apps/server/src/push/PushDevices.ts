import {
  AuthSessionId,
  ExpoPushToken,
  type PushKind,
  PushKinds,
  PushLocale,
  PushPlatform,
  type PushRegisterInput,
  type PushSetKindsInput,
  PushStorageError,
  PushTokenInvalidError,
  type PushUnregisterInput,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

const PushDevice = Schema.Struct({
  token: ExpoPushToken,
  sessionId: AuthSessionId,
  platform: PushPlatform,
  locale: PushLocale,
  kinds: Schema.fromJsonString(PushKinds),
});
export type PushDevice = typeof PushDevice.Type;

/** One paired session is one phone; reinstalls give it new tokens, so the oldest go. */
export const MAX_TOKENS_PER_SESSION = 10;

/**
 * The phones this server notifies. Each token belongs to the paired session that registered it,
 * and only that session can change or forget it; revoking the session drops its tokens.
 */
export class PushDevices extends Context.Service<
  PushDevices,
  {
    /**
     * Inserts or replaces the token's row; the calling session takes it over. A session keeps its
     * `MAX_TOKENS_PER_SESSION` latest tokens.
     */
    readonly register: (
      sessionId: AuthSessionId,
      input: PushRegisterInput,
    ) => Effect.Effect<void, PushTokenInvalidError | PushStorageError>;
    readonly unregister: (
      sessionId: AuthSessionId,
      input: PushUnregisterInput,
    ) => Effect.Effect<void, PushTokenInvalidError | PushStorageError>;
    readonly setKinds: (
      sessionId: AuthSessionId,
      input: PushSetKindsInput,
    ) => Effect.Effect<void, PushTokenInvalidError | PushStorageError>;
    /** Phones that want this kind, on sessions still live. */
    readonly listFor: (
      kind: PushKind,
    ) => Effect.Effect<ReadonlyArray<PushDevice>, PushStorageError>;
    /** Drops a token the push service says is gone, whichever session owns it. */
    readonly remove: (token: ExpoPushToken) => Effect.Effect<void, PushStorageError>;
  }
>()("yunoo/push/PushDevices") {}

const decodeExpoPushToken = Schema.decodeEffect(ExpoPushToken);

const decodeToken = (token: string) =>
  decodeExpoPushToken(token).pipe(
    Effect.mapError(() => new PushTokenInvalidError({ length: token.length })),
  );

const encodeKinds = Schema.encodeSync(Schema.fromJsonString(PushKinds));

const writeFailed = (cause: SqlError.SqlError) =>
  new PushStorageError({ operation: "write", cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const findFor = SqlSchema.findAll({
    Request: Schema.Struct({ kind: Schema.String, now: Schema.String }),
    Result: PushDevice,
    execute: ({ kind, now }) => sql`
      SELECT d.token, d.session_id AS "sessionId", d.platform, d.locale, d.kinds_json AS "kinds"
      FROM push_devices d
      JOIN auth_sessions s ON s.session_id = d.session_id
      WHERE s.revoked_at IS NULL
        AND s.expires_at > ${now}
        AND EXISTS (SELECT 1 FROM json_each(d.kinds_json) WHERE value = ${kind})
      ORDER BY d.created_at
    `,
  });

  return PushDevices.of({
    register: Effect.fn("PushDevices.register")(function* (sessionId, input) {
      const token = yield* decodeToken(input.token);
      const now = yield* nowIso;
      const insert = sql`
        INSERT INTO push_devices (
          token, session_id, platform, locale, kinds_json, created_at, updated_at
        ) VALUES (
          ${token}, ${sessionId}, ${input.platform}, ${input.locale}, ${encodeKinds(input.kinds)},
          ${now}, ${now}
        )
        ON CONFLICT (token) DO UPDATE SET
          session_id = excluded.session_id,
          platform = excluded.platform,
          locale = excluded.locale,
          kinds_json = excluded.kinds_json,
          updated_at = excluded.updated_at
      `;
      const dropOldest = sql`
        DELETE FROM push_devices WHERE token IN (
          SELECT token FROM push_devices
          WHERE session_id = ${sessionId} AND token != ${token}
          ORDER BY updated_at DESC
          LIMIT -1 OFFSET ${MAX_TOKENS_PER_SESSION - 1}
        )
      `;
      yield* sql
        .withTransaction(insert.pipe(Effect.andThen(dropOldest)))
        .pipe(Effect.mapError(writeFailed));
    }),
    unregister: Effect.fn("PushDevices.unregister")(function* (sessionId, input) {
      const token = yield* decodeToken(input.token);
      yield* sql`
        DELETE FROM push_devices WHERE token = ${token} AND session_id = ${sessionId}
      `.pipe(Effect.mapError(writeFailed));
    }),
    setKinds: Effect.fn("PushDevices.setKinds")(function* (sessionId, input) {
      const token = yield* decodeToken(input.token);
      const now = yield* nowIso;
      yield* sql`
        UPDATE push_devices SET kinds_json = ${encodeKinds(input.kinds)}, updated_at = ${now}
        WHERE token = ${token} AND session_id = ${sessionId}
      `.pipe(Effect.mapError(writeFailed));
    }),
    listFor: Effect.fn("PushDevices.listFor")(function* (kind) {
      return yield* findFor({ kind, now: yield* nowIso }).pipe(
        Effect.mapError((cause) => new PushStorageError({ operation: "read", cause })),
      );
    }),
    remove: Effect.fn("PushDevices.remove")(function* (token) {
      yield* sql`DELETE FROM push_devices WHERE token = ${token}`.pipe(
        Effect.mapError(writeFailed),
      );
    }),
  });
});

export const layer = Layer.effect(PushDevices, make);

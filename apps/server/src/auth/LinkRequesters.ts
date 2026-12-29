import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

/** Who a link session's calls are made for. */
export interface LinkRequester {
  /** The namespace of the first session that proved the key, or the session's own. */
  readonly requesterId: string;
  /** The sessions that proved the same key, this one included. Empty until it proves one. */
  readonly provenSessions: ReadonlyArray<string>;
}

/**
 * The linked environments behind link sessions. Making a link again gives a new session, and only
 * a key proved over both says they are the same environment: a name or an id is only claimed.
 */
export class LinkRequesters extends Context.Service<
  LinkRequesters,
  {
    /** Ties a live session to a key, once. Null when it has ended or is tied to another key. */
    readonly bind: (
      sessionId: string,
      keyThumbprint: string,
    ) => Effect.Effect<string | null, SqlError.SqlError>;
    /** Settles, for a session with no key yet, that what it starts is under its own name. */
    readonly of: (sessionId: string) => Effect.Effect<LinkRequester, SqlError.SqlError>;
    /**
     * `of`, settling nothing: a session with no key yet can still take the name its key has. For
     * calls that are not the workflow engine's, or the engine would lose its steps to them. Only a
     * `requestId` taken before the key keeps the session's own name, so that the same request sent
     * again after it is not a new one.
     */
    readonly known: (
      sessionId: string,
      requestId?: string,
    ) => Effect.Effect<LinkRequester, SqlError.SqlError>;
  }
>()("yunoo/auth/LinkRequesters") {}

/** How long a request taken before its link's key can be sent again under the same name. */
const REQUEST_KEPT = Duration.days(30);

interface SessionRow {
  readonly requester_id: string;
  readonly key_thumbprint: string | null;
}

/** What `McpOAuth` names a client's requests by, so threads from before keys keep their ids. */
export const ownRequesterId = (sessionId: string) => `client:${sessionId}`;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const readSession = (sessionId: string) =>
    sql<SessionRow>`
      SELECT requester_id, key_thumbprint FROM link_requester_sessions
      WHERE session_id = ${sessionId}
    `.pipe(Effect.map((rows) => rows[0]));

  const bind: LinkRequesters["Service"]["bind"] = Effect.fn("LinkRequesters.bind")(function* (
    sessionId,
    keyThumbprint,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    // Read here too: a revoke can land after the request was let in.
    const live = yield* sql`
        SELECT 1 FROM auth_sessions
        WHERE session_id = ${sessionId} AND revoked_at IS NULL AND expires_at > ${now}
      `;
    if (live.length === 0) return null;
    const session = yield* readSession(sessionId);
    if (session !== undefined && session.key_thumbprint !== null) {
      return session.key_thumbprint === keyThumbprint ? session.requester_id : null;
    }
    const own = session?.requester_id ?? ownRequesterId(sessionId);
    yield* sql`
        INSERT INTO link_requester_keys (key_thumbprint, requester_id)
        VALUES (${keyThumbprint}, ${own})
        ON CONFLICT (key_thumbprint) DO NOTHING
      `;
    const [key] = yield* sql<{ readonly requester_id: string }>`
        SELECT requester_id FROM link_requester_keys WHERE key_thumbprint = ${keyThumbprint}
      `;
    // One that already started work under its own name keeps it, or that work would be lost.
    const requesterId = session?.requester_id ?? key!.requester_id;
    yield* sql`
        INSERT INTO link_requester_sessions (session_id, requester_id, key_thumbprint)
        VALUES (${sessionId}, ${requesterId}, ${keyThumbprint})
        ON CONFLICT (session_id) DO UPDATE SET key_thumbprint = excluded.key_thumbprint
      `;
    return requesterId;
  }, sql.withTransaction);

  const requesterIn = Effect.fnUntraced(function* (
    session: SessionRow,
  ): Effect.fn.Return<LinkRequester, SqlError.SqlError> {
    if (session.key_thumbprint === null) {
      return { requesterId: session.requester_id, provenSessions: [] };
    }
    const sessions = yield* sql<{ readonly session_id: string }>`
      SELECT session_id FROM link_requester_sessions
      WHERE key_thumbprint = ${session.key_thumbprint}
    `;
    return {
      requesterId: session.requester_id,
      provenSessions: sessions.map((each) => each.session_id),
    };
  });

  const of: LinkRequesters["Service"]["of"] = Effect.fn("LinkRequesters.of")(function* (sessionId) {
    let session = yield* readSession(sessionId);
    if (session === undefined) {
      yield* sql`
        INSERT INTO link_requester_sessions (session_id, requester_id, key_thumbprint)
        VALUES (${sessionId}, ${ownRequesterId(sessionId)}, NULL)
        ON CONFLICT (session_id) DO NOTHING
      `;
      // A proof can have come in between.
      session = (yield* readSession(sessionId))!;
    }
    return yield* requesterIn(session);
  });

  const known: LinkRequesters["Service"]["known"] = Effect.fn("LinkRequesters.known")(
    function* (sessionId, requestId) {
      const session = yield* readSession(sessionId);
      const requester: LinkRequester =
        session === undefined
          ? { requesterId: ownRequesterId(sessionId), provenSessions: [] }
          : yield* requesterIn(session);
      if (requestId === undefined) return requester;
      if (requester.provenSessions.length === 0) {
        const now = yield* DateTime.now;
        const kept = DateTime.formatIso(DateTime.subtractDuration(now, REQUEST_KEPT));
        yield* sql`DELETE FROM link_requests_before_key WHERE asked_at < ${kept}`;
        yield* sql`
          INSERT INTO link_requests_before_key (session_id, request_id, asked_at)
          VALUES (${sessionId}, ${requestId}, ${DateTime.formatIso(now)})
          ON CONFLICT (session_id, request_id) DO NOTHING
        `;
        return requester;
      }
      const [before] = yield* sql<{ readonly session_id: string }>`
        SELECT session_id FROM link_requests_before_key
        WHERE request_id = ${requestId} AND ${sql.in("session_id", requester.provenSessions)}
        ORDER BY asked_at LIMIT 1
      `;
      return before === undefined
        ? requester
        : { ...requester, requesterId: ownRequesterId(before.session_id) };
    },
    // A proof between the read and the note would give the request sent again another name.
    sql.withTransaction,
  );

  return LinkRequesters.of({ bind, of, known });
});

export const layer = Layer.effect(LinkRequesters, make);

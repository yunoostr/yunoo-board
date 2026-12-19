import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // One row per phone to notify, owned by the paired session that registered it.
  yield* sql`
    CREATE TABLE push_devices (
      token TEXT PRIMARY KEY NOT NULL,
      session_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      locale TEXT NOT NULL,
      kinds_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX push_devices_session ON push_devices(session_id)`;
  // Every revocation path sets revoked_at, so the database drops the session's tokens itself.
  yield* sql`
    CREATE TRIGGER push_devices_session_revoked
    AFTER UPDATE OF revoked_at ON auth_sessions
    WHEN NEW.revoked_at IS NOT NULL
    BEGIN
      DELETE FROM push_devices WHERE session_id = NEW.session_id;
    END
  `;
  yield* sql`
    CREATE TRIGGER push_devices_session_deleted
    AFTER DELETE ON auth_sessions
    BEGIN
      DELETE FROM push_devices WHERE session_id = OLD.session_id;
    END
  `;
});

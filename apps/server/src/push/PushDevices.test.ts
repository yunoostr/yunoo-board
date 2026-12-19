import { AuthSessionId, ExpoPushToken } from "@yunoo/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import * as AuthSessions from "../persistence/AuthSessions.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PushDevices from "./PushDevices.ts";

const phoneA = AuthSessionId.make("session-phone-a");
const phoneB = AuthSessionId.make("session-phone-b");
const tokenA = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const tokenB = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]";

const testLayer = Layer.mergeAll(PushDevices.layer, AuthSessions.layer).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

const createSession = (sessionId: AuthSessionId, expiresInDays = 30) =>
  Effect.gen(function* () {
    const sessions = yield* AuthSessions.AuthSessionRepository;
    const now = yield* DateTime.now;
    yield* sessions.create({
      sessionId,
      subject: "owner",
      scopes: ["orchestration:read"],
      method: "dpop-access-token",
      client: {
        label: null,
        ipAddress: null,
        userAgent: null,
        deviceType: "mobile",
        os: "iOS",
        browser: null,
      },
      issuedAt: now,
      expiresAt: DateTime.add(now, { days: expiresInDays }),
    });
  });

const tokensOf = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly token: string; readonly sessionId: string; readonly kinds: string }>`
    SELECT token, session_id AS "sessionId", kinds_json AS "kinds" FROM push_devices ORDER BY token
  `;
});

const withSessions = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    yield* createSession(phoneA);
    yield* createSession(phoneB);
    return yield* effect;
  });

describe("PushDevices", () => {
  it.effect("keeps one row per token, owned by the session that registered it last", () =>
    withSessions(
      Effect.gen(function* () {
        const push = yield* PushDevices.PushDevices;
        yield* push.register(phoneA, {
          token: tokenA,
          platform: "ios",
          locale: "fr",
          kinds: ["decision", "pull-request-ready"],
        });
        yield* push.register(phoneA, {
          token: tokenA,
          platform: "ios",
          locale: "fr",
          kinds: ["decision", "pull-request-ready"],
        });
        assert.strictEqual((yield* tokensOf).length, 1);

        // A phone that pairs again under a new session keeps its token.
        yield* push.register(phoneB, {
          token: tokenA,
          platform: "ios",
          locale: "en",
          kinds: ["decision"],
        });
        assert.deepStrictEqual(yield* tokensOf, [
          { token: tokenA, sessionId: phoneB, kinds: '["decision"]' },
        ]);
      }),
    ).pipe(Effect.provide(testLayer)),
  );

  it.effect("lets a session change and forget only its own tokens", () =>
    withSessions(
      Effect.gen(function* () {
        const push = yield* PushDevices.PushDevices;
        yield* push.register(phoneA, {
          token: tokenA,
          platform: "ios",
          locale: "fr",
          kinds: ["decision", "pull-request-ready"],
        });

        yield* push.setKinds(phoneB, { token: tokenA, kinds: [] });
        yield* push.unregister(phoneB, { token: tokenA });
        assert.deepStrictEqual(yield* tokensOf, [
          { token: tokenA, sessionId: phoneA, kinds: '["decision","pull-request-ready"]' },
        ]);

        yield* push.setKinds(phoneA, { token: tokenA, kinds: ["pull-request-ready"] });
        assert.deepStrictEqual(
          (yield* push.listFor("decision")).map((device) => device.token),
          [],
        );
        yield* push.unregister(phoneA, { token: tokenA });
        assert.deepStrictEqual(yield* tokensOf, []);
      }),
    ).pipe(Effect.provide(testLayer)),
  );

  it.effect("drops a session's tokens when the session is revoked, by any path", () =>
    withSessions(
      Effect.gen(function* () {
        const push = yield* PushDevices.PushDevices;
        const sessions = yield* AuthSessions.AuthSessionRepository;
        const phoneC = AuthSessionId.make("session-phone-c");
        yield* createSession(phoneC);
        const tokenC = "ExpoPushToken[cccccccccccccccccccccc]";
        for (const [sessionId, token] of [
          [phoneA, tokenA],
          [phoneB, tokenB],
          [phoneC, tokenC],
        ] as const) {
          yield* push.register(sessionId, { token, platform: "android", locale: "en", kinds: [] });
        }
        const now = yield* DateTime.now;

        yield* sessions.revoke({ sessionId: phoneA, revokedAt: now });
        assert.deepStrictEqual(
          (yield* tokensOf).map((row) => row.token),
          [tokenC, tokenB].toSorted(),
        );

        yield* sessions.revokeAllExcept({ currentSessionId: phoneC, revokedAt: now });
        assert.deepStrictEqual(
          (yield* tokensOf).map((row) => row.token),
          [tokenC],
        );

        const sql = yield* SqlClient.SqlClient;
        yield* sql`DELETE FROM auth_sessions WHERE session_id = ${phoneC}`;
        assert.deepStrictEqual(yield* tokensOf, []);
      }),
    ).pipe(Effect.provide(testLayer)),
  );

  it.effect("rejects a token that is not an Expo push token", () =>
    withSessions(
      Effect.gen(function* () {
        const push = yield* PushDevices.PushDevices;
        for (const token of [
          "",
          "not-a-token",
          "ExponentPushToken[]",
          `ExponentPushToken[${"x".repeat(300)}]`,
        ]) {
          const failures = [
            yield* push
              .register(phoneA, { token, platform: "ios", locale: "en", kinds: [] })
              .pipe(Effect.flip),
            yield* push.unregister(phoneA, { token }).pipe(Effect.flip),
            yield* push.setKinds(phoneA, { token, kinds: [] }).pipe(Effect.flip),
          ];
          for (const failure of failures) assert.strictEqual(failure._tag, "PushTokenInvalidError");
        }
        assert.deepStrictEqual(yield* tokensOf, []);
      }),
    ).pipe(Effect.provide(testLayer)),
  );

  it.effect("lists the live phones that want a kind, and removes a token the service drops", () =>
    Effect.gen(function* () {
      const push = yield* PushDevices.PushDevices;
      yield* createSession(phoneA);
      yield* createSession(phoneB, -1);
      yield* push.register(phoneA, {
        token: tokenA,
        platform: "ios",
        locale: "fr",
        kinds: ["decision"],
      });
      yield* push.register(phoneB, {
        token: tokenB,
        platform: "android",
        locale: "en",
        kinds: ["decision", "pull-request-ready"],
      });

      assert.deepStrictEqual(yield* push.listFor("decision"), [
        {
          token: ExpoPushToken.make(tokenA),
          sessionId: phoneA,
          platform: "ios",
          locale: "fr",
          kinds: ["decision"],
        },
      ]);
      assert.deepStrictEqual(yield* push.listFor("pull-request-ready"), []);

      yield* push.remove(ExpoPushToken.make(tokenA));
      assert.deepStrictEqual(yield* push.listFor("decision"), []);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("keeps a session's latest tokens up to the limit, dropping the oldest", () =>
    withSessions(
      Effect.gen(function* () {
        const push = yield* PushDevices.PushDevices;
        const tokenOf = (index: number) =>
          `ExponentPushToken[phone-${String(index).padStart(2, "0")}]`;
        yield* push.register(phoneB, {
          token: tokenB,
          platform: "android",
          locale: "en",
          kinds: ["decision"],
        });
        for (let index = 0; index <= PushDevices.MAX_TOKENS_PER_SESSION; index++) {
          yield* TestClock.adjust("1 second");
          yield* push.register(phoneA, {
            token: tokenOf(index),
            platform: "ios",
            locale: "fr",
            kinds: ["decision"],
          });
        }

        const tokens = (yield* tokensOf).map((row) => row.token);
        assert.deepStrictEqual(tokens, [
          tokenB,
          ...Array.from({ length: PushDevices.MAX_TOKENS_PER_SESSION }, (_, index) =>
            tokenOf(index + 1),
          ),
        ]);
      }),
    ).pipe(Effect.provide(testLayer)),
  );
});

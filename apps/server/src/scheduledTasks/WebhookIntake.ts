import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as SqlClient from "effect/sql/SqlClient";

import { constantTimeEquals } from "./webhookVerification.ts";

export const WEBHOOK_MAX_BODY_BYTES = 1024 * 1024;
/** What an address may be sent in a minute: the sixty calls it takes, as large as can be. */
export const WEBHOOK_BYTES_PER_MINUTE = 64 * WEBHOOK_MAX_BODY_BYTES;
/** What a call counts for at least: an empty one has its address and its signature checked too. */
export const WEBHOOK_BYTES_PER_CALL = 4 * 1024;
/** A body comes at once. One sent a byte at a time would hold its connection for minutes. */
const READ_WITHIN = "30 seconds";

export interface HookAddress {
  readonly hookId: string;
  readonly token: string;
}

/** Why a call is turned away before anything takes it. */
export type IntakeRefusal = "not_found" | "rate_limited" | "body_too_large" | "timed_out" | "error";

/**
 * Reads the calls to webhook addresses. Whoever has no address gets nothing read, and what is
 * read is counted for each address apart, so a flood of one leaves the others alone.
 */
export class WebhookIntake extends Context.Service<
  WebhookIntake,
  {
    /** Fails for an address nobody has, or one this intake is not for. */
    readonly knows: (address: HookAddress) => Effect.Effect<void, "not_found" | "error">;
    readonly read: (
      address: HookAddress,
      request: Pick<HttpServerRequest.HttpServerRequest, "stream">,
    ) => Effect.Effect<Uint8Array, IntakeRefusal>;
  }
>()("yunoo/scheduledTasks/WebhookIntake") {}

interface Budget {
  readonly left: number;
  readonly at: number;
  /** When a refusal was last logged. */
  readonly toldAt: number;
}

/** `internet` knows the addresses open to it only, and counts what they are sent apart. */
export const make = Effect.fn("WebhookIntake.make")(function* (from: "devices" | "internet") {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;

  // ponytail: one small entry per address called since the server started, never dropped.
  const budgets = new Map<string, Budget>();
  const spend = Effect.fnUntraced(function* (hookId: string, bytes: number) {
    const now = yield* Clock.currentTimeMillis;
    const last = budgets.get(hookId) ?? {
      left: WEBHOOK_BYTES_PER_MINUTE,
      at: now,
      toldAt: -Infinity,
    };
    const left = Math.min(
      WEBHOOK_BYTES_PER_MINUTE,
      last.left + ((now - last.at) * WEBHOOK_BYTES_PER_MINUTE) / 60_000,
    );
    if (left > 0) {
      budgets.set(hookId, { ...last, left: left - bytes, at: now });
      return;
    }
    const isTold = now - last.toldAt < 60_000;
    budgets.set(hookId, { left, at: now, toldAt: isTold ? last.toldAt : now });
    if (!isTold) yield* Effect.logWarning("A webhook address is sent too much", { hookId });
    return yield* Effect.fail("rate_limited" as const);
  });

  const isKnown = Effect.fnUntraced(
    function* (hookId: string, token: string) {
      const rows = yield* from === "internet"
        ? sql<{ readonly token: string | null }>`
            SELECT token FROM automation_hooks WHERE hook_id = ${hookId} AND is_public = 1
          `
        : sql<{ readonly token: string | null }>`
            SELECT token FROM automation_hooks WHERE hook_id = ${hookId}
            UNION ALL SELECT token FROM workflow_hooks WHERE hook_id = ${hookId}
            UNION ALL SELECT webhook_token FROM automation_tasks WHERE task_id = ${hookId}
          `;
      // Compared all the same when there is none, so the time taken says nothing either.
      const tokens = rows.length === 0 ? [""] : rows.map((row) => row.token ?? "");
      const same = yield* Effect.forEach(tokens, (each) => constantTimeEquals(token, each));
      return same.includes(true);
    },
    Effect.provideService(Digest.Digest, digest),
  );

  const knows = Effect.fn("WebhookIntake.knows")(function* ({ hookId, token }: HookAddress) {
    const known = yield* isKnown(hookId, token).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("A webhook address could not be looked up", { cause }).pipe(
          Effect.andThen(Effect.fail("error" as const)),
        ),
      ),
    );
    if (!known) return yield* Effect.fail("not_found" as const);
  });

  return WebhookIntake.of({
    knows,
    read: Effect.fn("WebhookIntake.read")(function* (address, request) {
      yield* knows(address);
      const { hookId } = address;
      yield* spend(hookId, WEBHOOK_BYTES_PER_CALL);
      const chunks: Array<Uint8Array> = [];
      let size = 0;
      yield* request.stream.pipe(
        // Cut short, or no body at all: nobody can say what it was.
        Stream.mapError(() => "body_too_large" as const),
        Stream.runForEach((chunk) => {
          size += chunk.byteLength;
          if (size > WEBHOOK_MAX_BODY_BYTES) return Effect.fail("body_too_large" as const);
          chunks.push(chunk);
          // Counted as it comes, so a call that only says it is large costs its address nothing.
          return spend(hookId, chunk.byteLength);
        }),
        Effect.timeoutOrElse({
          duration: READ_WITHIN,
          orElse: () => Effect.fail("timed_out" as const),
        }),
      );
      const body = new Uint8Array(size);
      let at = 0;
      for (const chunk of chunks) {
        body.set(chunk, at);
        at += chunk.byteLength;
      }
      return body;
    }),
  });
});

export const layer = Layer.effect(WebhookIntake, make("devices"));

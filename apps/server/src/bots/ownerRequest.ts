import {
  OrchestrationV2ConversationMessageJson,
  OrchestrationV2MessageOriginFields,
  OrchestrationV2RuntimeRequestJson,
  type OrchestrationV2ThreadShell,
  RunId,
  RuntimeRequestId,
  type ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import { OWN_NOTIFICATIONS, SERVER_WRITTEN_IDS, type Threads, unattended } from "./threadChain.ts";

type Message = OrchestrationV2ConversationMessageJson;
const decodeRuns = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: RunId, continues: Schema.NullOr(RunId), at: Schema.String })),
);
const decodeMessages = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ payload: Schema.fromJsonString(OrchestrationV2ConversationMessageJson) }),
  ),
);

const decodeRequests = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: RuntimeRequestId, payload: Schema.String })),
);
const decodeRequest = Schema.decodeOption(Schema.fromJsonString(OrchestrationV2RuntimeRequestJson));

/** What only another sender than a person puts on a message. */
const SENDER_FIELDS = Object.keys(OrchestrationV2MessageOriginFields.message).filter(
  (field) => field !== "createdBy" && field !== "creationSource",
);
const namesSender = (message: Message) =>
  message.editedFrom !== undefined ||
  Object.entries(message).some(
    ([field, value]) => value !== undefined && SENDER_FIELDS.includes(field),
  );

/**
 * `owner`: typed in the app, or answered to one of the questions `theirs`. `none`: what Yunoo or the provider
 * writes of the thread's own work, which asks for nothing. Anything else is someone else's.
 */
const senderOf = (message: Message, theirs: ReadonlySet<string>): "owner" | "none" | "other" => {
  const { createdBy, creationSource, id, notification } = message;
  if (createdBy === "user" && !namesSender(message)) {
    if (creationSource === "web" || creationSource === "mobile") return "owner";
    if (creationSource === "server" && theirs.has(id)) return "owner";
  }
  if (id.startsWith(OWN_MESSAGE.answer)) return "other";
  const isWatch =
    notification?.source.kind === "monitor" ||
    (notification !== undefined && "monitored" in notification.source);
  // Another thread's words. The report of a task this one handed out is its own work.
  const isFromThread =
    message.delegatedCompletion === undefined &&
    notification !== undefined &&
    "childThreadId" in notification.source &&
    notification.source.childThreadId !== undefined;
  if (
    isWatch ||
    isFromThread ||
    message.scheduledTaskId !== undefined ||
    message.fromWorkflow !== undefined ||
    message.senderThreadId !== undefined ||
    message.linkedSender !== undefined ||
    message.editedFrom !== undefined
  ) {
    return "other";
  }
  return creationSource === "provider" ||
    // The app resumes a stopped turn: the turn it goes on with is judged too.
    (createdBy === "user" && notification?.source.kind === "system") ||
    (creationSource === "server" &&
      (message.delegatedCompletion !== undefined ||
        SERVER_WRITTEN_IDS.some((start) => id.startsWith(start)) ||
        (notification !== undefined && OWN_NOTIFICATIONS.includes(notification.source.kind))))
    ? "none"
    : "other";
};

/**
 * - `not-asked`: the owner wrote nothing in this turn.
 * - `mixed`: the owner did, and so did a bot, an automation or anything else.
 * - `opened-by-other`: an automation opened the thread, or what did cannot be traced, whoever
 *   writes in it since.
 */
export type NotTheOwner = "not-asked" | "mixed" | "opened-by-other" | "subagent";

/**
 * The turn the owner opened that `thread` is at now, or why it is not theirs. A turn that goes on
 * with one that was cut short, by a restart or a usage limit, is judged with it and has its id.
 * `mainThreadId` is the main chat of the thread's bot. `hasOthers`: someone else already wrote or
 * answered in the turn, so nothing the owner adds to it makes it theirs.
 */
export const ownerRequest = Effect.fn("bots.ownerRequest")(function* (
  threads: Threads,
  thread: OrchestrationV2ThreadShell,
  mainThreadId: ThreadId | undefined,
) {
  const refused = (why: NotTheOwner, hasOthers = false) =>
    ({ type: "refused", why, hasOthers }) as const;
  if (thread.lineage.relationshipToParent === "subagent") return refused("subagent");
  if (thread.activeRunId === null) return refused("not-asked");
  const sql = yield* SqlClient.SqlClient;
  const runs = yield* sql`
    WITH RECURSIVE turn(id, continues, at, depth) AS (
      SELECT run_id, COALESCE(
          json_extract(payload_json, '$.restartContinuationOfRunId'),
          json_extract(payload_json, '$.usageLimitContinuationOfRunId'),
          json_extract(payload_json, '$.manualContinuationOfRunId')
        ), json_extract(payload_json, '$.requestedAt'), 0
      FROM orchestration_v2_projection_runs
      WHERE run_id = ${thread.activeRunId} AND thread_id = ${thread.id}
      UNION ALL
      SELECT run.run_id, COALESCE(
          json_extract(run.payload_json, '$.restartContinuationOfRunId'),
          json_extract(run.payload_json, '$.usageLimitContinuationOfRunId'),
          json_extract(run.payload_json, '$.manualContinuationOfRunId')
        ), json_extract(run.payload_json, '$.requestedAt'), turn.depth + 1
      FROM turn JOIN orchestration_v2_projection_runs AS run ON run.run_id = turn.continues
      WHERE run.thread_id = ${thread.id} AND turn.depth < 64
    )
    SELECT id, continues, at FROM turn ORDER BY depth
  `.pipe(Effect.flatMap(decodeRuns));
  const first = runs.at(-1);
  // One it goes on with that cannot be found: its origin is not known.
  if (first === undefined || first.continues !== null) return refused("not-asked");
  const messages = yield* sql`
    SELECT payload_json AS payload FROM orchestration_v2_projection_messages
    WHERE thread_id = ${thread.id} AND role = 'user' AND ${sql.in(
      "run_id",
      runs.map(({ id }) => id),
    )}
  `.pipe(Effect.flatMap(decodeMessages));
  // The message of an answer does not say who gave it: its question does. One that is gone or does
  // not read leaves it unknown.
  const answers = messages.flatMap(({ payload: { id } }) =>
    id.startsWith(OWN_MESSAGE.answer) ? [id.slice(OWN_MESSAGE.answer.length)] : [],
  );
  const questions =
    answers.length === 0
      ? []
      : yield* sql`
          SELECT runtime_request_id AS id, payload_json AS payload
          FROM orchestration_v2_projection_runtime_requests
          WHERE thread_id = ${thread.id} AND ${sql.in("runtime_request_id", answers)}
        `.pipe(Effect.flatMap(decodeRequests));
  const theirs = new Set(
    questions.flatMap(({ id, payload }) =>
      Option.exists(decodeRequest(payload), ({ answeredFrom }) => answeredFrom === undefined)
        ? [`${OWN_MESSAGE.answer}${id}`]
        : [],
    ),
  );
  // An answer the turn waited for comes with no message.
  const answeredByAgents = yield* sql`
    SELECT 1 FROM orchestration_v2_projection_runtime_requests
    WHERE thread_id = ${thread.id}
      AND json_extract(payload_json, '$.answeredFrom.at') >= ${first.at}
    LIMIT 1
  `;
  const senders = new Set(messages.map(({ payload }) => senderOf(payload, theirs)));
  const isMixed = senders.has("other") || answeredByAgents.length > 0;
  const alone = yield* unattended(threads, thread);
  if (alone?.forGood === true) return refused("opened-by-other");
  // A conversation that began as an automation's stays one. Not the main chat: it is where the
  // owner is told to ask.
  if (thread.id !== mainThreadId) {
    const [began] = yield* sql`
      SELECT payload_json AS payload FROM orchestration_v2_projection_messages
      WHERE thread_id = ${thread.id} AND role = 'user'
      ORDER BY created_at, message_id LIMIT 1
    `.pipe(Effect.flatMap(decodeMessages));
    if (began?.payload.scheduledTaskId !== undefined || began?.payload.fromWorkflow === true) {
      return refused("opened-by-other");
    }
  }
  if (!senders.has("owner")) return refused("not-asked", isMixed);
  if (isMixed || alone !== null) return refused("mixed", isMixed);
  return { type: "owner", runId: first.id } as const;
});

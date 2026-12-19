import type {
  EnvironmentId,
  ExpoPushToken,
  InboxItem,
  InboxItemId,
  PushKind,
  PushLocale,
  ThreadId,
} from "@yunoo/contracts";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Inbox from "../inbox/Inbox.ts";
import { forkParked } from "../serverActivation.ts";
import * as PushDevices from "./PushDevices.ts";

export const EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const BATCH_SIZE = 100;
/** Expo writes receipts once APNs and FCM answer; it advises reading them after 15 minutes. */
export const RECEIPT_DELAY = "15 minutes";
const ANDROID_CHANNEL = "decisions";

// Only the kind travels: the text of a decision or pull request never goes to Expo, Apple or Google.
const TITLES: Record<PushKind, Record<PushLocale, string>> = {
  decision: { en: "A decision is waiting for you", fr: "Une décision t'attend" },
  "pull-request-ready": { en: "A pull request is ready", fr: "Une PR est prête" },
};

const pushKindOf = (item: InboxItem): PushKind | null => {
  switch (item.kind) {
    case "question":
    case "approval":
    case "between-bots":
    case "issue-plan":
      return "decision";
    case "pr-ready":
      return "pull-request-ready";
    case "task-done":
    case "preview-ready":
      return null;
  }
};

type ExpoMessage = {
  readonly to: ExpoPushToken;
  readonly badge: number;
  readonly title?: string;
  readonly sound?: "default";
  readonly channelId?: string;
  readonly data?: {
    readonly environmentId: EnvironmentId;
    readonly itemId: InboxItemId;
    readonly threadId: ThreadId;
  };
};

const ExpoFailure = Schema.Struct({
  status: Schema.Literal("error"),
  details: Schema.optional(Schema.Struct({ error: Schema.optional(Schema.String) })),
});
type ExpoFailure = typeof ExpoFailure.Type;
const SendResponse = Schema.Struct({
  data: Schema.Array(
    Schema.Union([Schema.Struct({ status: Schema.Literal("ok"), id: Schema.String }), ExpoFailure]),
  ),
});
const ReceiptsResponse = Schema.Struct({
  data: Schema.Record(
    Schema.String,
    Schema.Union([Schema.Struct({ status: Schema.Literal("ok") }), ExpoFailure]),
  ),
});

class ExpoPushBusyError extends Schema.TaggedError<ExpoPushBusyError>()("ExpoPushBusyError", {
  status: Schema.Number,
}) {}
const isBusy = Schema.is(ExpoPushBusyError);

/**
 * Tells the registered phones about each decision and ready pull request that reaches the inbox
 * after the server started, once per item, through Expo's push service. Every failure ends in a
 * log line: the inbox never waits on it nor sees its errors.
 */
export const start = Effect.gen(function* () {
  const inbox = yield* Inbox.Inbox;
  const devices = yield* PushDevices.PushDevices;
  const client = yield* HttpClient.HttpClient;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const receiptChecks = yield* FiberSet.make<void>();
  const startedAt = yield* Clock.currentTimeMillis;
  // In memory, so it grows with every item seen until the server restarts.
  const seen = new Set<InboxItemId>();
  let badge: number | null = null;

  const post = (url: string, body: ReadonlyArray<ExpoMessage> | { readonly ids: string[] }) =>
    client
      .execute(
        HttpClientRequest.post(url).pipe(
          HttpClientRequest.acceptJson,
          HttpClientRequest.bodyJsonUnsafe(body),
        ),
      )
      .pipe(
        Effect.flatMap(
          (
            response,
          ): Effect.Effect<
            HttpClientResponse.HttpClientResponse,
            ExpoPushBusyError | HttpClientError.HttpClientError
          > =>
            response.status === 429 || response.status >= 500
              ? Effect.fail(new ExpoPushBusyError({ status: response.status }))
              : HttpClientResponse.filterStatusOk(response),
        ),
        Effect.timeout("30 seconds"),
        Effect.retry({
          times: 3,
          schedule: Schedule.exponential("1 second"),
          while: isBusy,
        }),
      );

  const dropIfGone = (token: ExpoPushToken, failure: ExpoFailure) =>
    failure.details?.error === "DeviceNotRegistered"
      ? devices.remove(token)
      : Effect.logWarning("push: Expo could not deliver a notification", {
          error: failure.details?.error ?? "unknown",
        });

  const checkReceipts = (tokens: ReadonlyMap<string, ExpoPushToken>) =>
    post(EXPO_RECEIPTS_URL, { ids: [...tokens.keys()] }).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(ReceiptsResponse)),
      Effect.flatMap((receipts) =>
        Effect.forEach(
          Object.entries(receipts.data),
          ([id, receipt]) => {
            const token = tokens.get(id);
            return receipt.status === "ok" || token === undefined
              ? Effect.void
              : dropIfGone(token, receipt);
          },
          { discard: true },
        ),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("push: reading Expo receipts failed", { cause }),
      ),
    );

  const sendBatch = Effect.fn("PushNotifier.sendBatch")(
    function* (batch: ReadonlyArray<ExpoMessage>) {
      const tickets = yield* post(EXPO_SEND_URL, batch).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(SendResponse)),
      );
      const pending = new Map<string, ExpoPushToken>();
      for (const [index, ticket] of tickets.data.entries()) {
        const token = batch[index]?.to;
        if (token === undefined) continue;
        if (ticket.status === "ok") pending.set(ticket.id, token);
        else yield* dropIfGone(token, ticket);
      }
      if (pending.size > 0) {
        yield* FiberSet.run(
          receiptChecks,
          checkReceipts(pending).pipe(Effect.delay(RECEIPT_DELAY)),
        );
      }
    },
    (effect, batch) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("push: sending to Expo failed; the notifications are dropped", {
            count: batch.length,
            cause,
          }),
        ),
      ),
  );

  const deliver = (messages: ReadonlyArray<ExpoMessage>) =>
    Effect.forEach(Arr.chunksOf(messages, BATCH_SIZE), sendBatch, { discard: true });

  const notify = (item: InboxItem, kind: PushKind, count: number) =>
    devices.listFor(kind).pipe(
      Effect.map((phones) =>
        phones.map((phone): ExpoMessage => ({
          to: phone.token,
          title: TITLES[kind][phone.locale],
          badge: count,
          sound: "default",
          channelId: ANDROID_CHANNEL,
          data: { environmentId, itemId: item.id, threadId: item.threadId },
        })),
      ),
    );

  const setBadge = (count: number) =>
    Effect.all([devices.listFor("decision"), devices.listFor("pull-request-ready")]).pipe(
      Effect.map(([decisions, pullRequests]) =>
        [...new Set([...decisions, ...pullRequests].map((phone) => phone.token))].map(
          (to): ExpoMessage => ({ to, badge: count }),
        ),
      ),
    );

  const onChange = Effect.gen(function* () {
    const list = yield* inbox.list;
    const fresh = list.items.flatMap((item) => {
      if (seen.has(item.id)) return [];
      seen.add(item.id);
      const kind = pushKindOf(item);
      return kind !== null && item.doneAt === null && Date.parse(item.createdAt) >= startedAt
        ? [{ item, kind }]
        : [];
    });
    const dropped = badge !== null && list.badgeCount < badge;
    badge = list.badgeCount;
    const messages =
      fresh.length > 0
        ? (yield* Effect.forEach(fresh, ({ item, kind }) =>
            notify(item, kind, list.badgeCount),
          )).flat()
        : dropped
          ? yield* setBadge(list.badgeCount)
          : [];
    yield* deliver(messages);
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("push: notifying the phones failed", { cause })),
  );

  yield* forkParked(Stream.runForEach(inbox.events, () => onChange));
});

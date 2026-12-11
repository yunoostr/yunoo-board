import {
  type Bot,
  BotMessage,
  BotMessageId,
  BotMessageLinks,
  type BotMessageType,
  botMailThreadMessageId,
  type BotMailEvent,
  CommandId,
  MessageId,
  type OrchestrationV2DomainEvent,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as Bots from "./Bots.ts";
import { botLaunch } from "./botTask.ts";

export class BotMailRefusedError extends Schema.TaggedError<BotMailRefusedError>()(
  "BotMailRefusedError",
  { message: Schema.String },
) {}

export class BotMailError extends Schema.TaggedError<BotMailError>()("BotMailError", {
  message: Schema.String,
  cause: Schema.Defect(),
}) {}

export interface BotMailSendInput {
  /** The caller's thread: its bot is the sender. */
  readonly fromThreadId: ThreadId;
  /** A bot's id or name. */
  readonly to: string;
  readonly type: BotMessageType;
  readonly subject: string;
  readonly body: string;
  readonly links?: BotMessageLinks | undefined;
  readonly inReplyTo?: BotMessageId | undefined;
}

export interface BotMailSendResult {
  readonly message: BotMessage;
  /** Messages in the exchange so far, this one included. */
  readonly exchangeMessageCount: number;
}

const StoredBotMessage = Schema.Struct({
  ...BotMessage.fields,
  links: Schema.fromJsonString(BotMessageLinks),
});
const decodeStored = Schema.decodeEffect(StoredBotMessage);
const encodeLinks = Schema.encodeEffect(Schema.fromJsonString(BotMessageLinks));

const sameName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;

const linkLines = (links: BotMessageLinks) => [
  ...(links.pullRequestUrl === undefined ? [] : [`- Pull request: ${links.pullRequestUrl}`]),
  ...(links.projectId === undefined ? [] : [`- Project: ${links.projectId}`]),
  ...(links.threadId === undefined ? [] : [`- Thread: ${links.threadId}`]),
];

/** What the recipient reads: who wrote, the message, and how to answer it. */
function botMessageText(message: BotMessage, from: Bot): string {
  const sender = `${from.name}${from.role === "" ? "" : ` (${from.role})`}`;
  const heading =
    message.type === "reply"
      ? `Reply from ${sender}, message ${message.id}.`
      : `${message.type === "handoff" ? "Handoff" : "Question"} from ${sender}, message ${message.id}.`;
  const links = linkLines(message.links);
  return [
    heading,
    `Subject: ${message.subject}`,
    "",
    message.body,
    ...(links.length === 0 ? [] : ["", "Links:", ...links]),
    ...(message.type === "reply"
      ? []
      : [
          "",
          `Answer with \`send_to_bot\`, type "reply" and inReplyTo "${message.id}". If you finish without it, your last message goes back to ${from.name} as your reply.`,
        ]),
  ].join("\n");
}

export class BotMail extends Context.Service<
  BotMail,
  {
    /**
     * Stores the message, then opens a task at the recipient for a question or handoff, or
     * posts a reply in the thread that sent what it answers.
     */
    readonly send: (
      input: BotMailSendInput,
    ) => Effect.Effect<BotMailSendResult, BotMailRefusedError | BotMailError>;
    readonly get: (id: BotMessageId) => Effect.Effect<BotMessage | null, BotMailError>;
    /** Every message first, then each one that is added or changes. */
    readonly events: Stream.Stream<BotMailEvent, BotMailError>;
    /** Messages in one exchange: a chain of replies between two bots. */
    readonly exchangeMessageCount: (
      exchangeId: BotMessageId,
    ) => Effect.Effect<number, BotMailError>;
    /** A task that ends without replying sends its last message as the reply. */
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    /** Delivers what a restart cut short, and the replies of tasks that ended meanwhile. */
    readonly catchUp: Effect.Effect<void>;
  }
>()("yunoo/bots/BotMail") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Bots.Bots;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const random = yield* SecureRandom.SecureRandom;
  const replies = yield* Semaphore.make(1);
  const changes = yield* PubSub.unbounded<BotMailEvent>();

  const storageError = <E>(cause: E) =>
    new BotMailError({ message: "The bot mail store failed.", cause });
  const refuse = (message: string) => Effect.fail(new BotMailRefusedError({ message }));

  const rows = <E>(
    query: Effect.Effect<ReadonlyArray<typeof StoredBotMessage.Encoded>, E>,
  ): Effect.Effect<ReadonlyArray<BotMessage>, BotMailError> =>
    query.pipe(
      Effect.flatMap((found) => Effect.forEach(found, (row) => decodeStored(row))),
      Effect.mapError(storageError),
    );

  const columns = sql`
    message_id AS "id", type, from_bot_id AS "fromBotId", from_thread_id AS "fromThreadId",
    to_bot_id AS "toBotId", to_thread_id AS "toThreadId", subject, body, links_json AS "links",
    in_reply_to AS "inReplyTo", exchange_id AS "exchangeId", created_at AS "createdAt", status
  `;

  const get: BotMail["Service"]["get"] = (id) =>
    rows(
      sql<
        typeof StoredBotMessage.Encoded
      >`SELECT ${columns} FROM bot_messages WHERE message_id = ${id}`,
    ).pipe(Effect.map((found) => found[0] ?? null));

  const events: BotMail["Service"]["events"] = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changes);
      const messages = yield* rows(
        sql<
          typeof StoredBotMessage.Encoded
        >`SELECT ${columns} FROM bot_messages ORDER BY created_at, message_id`,
      );
      const first: BotMailEvent = { type: "snapshot", messages };
      return Stream.make(first).pipe(Stream.concat(Stream.fromSubscription(subscription)));
    }),
  );

  const exchangeMessageCount: BotMail["Service"]["exchangeMessageCount"] = (exchangeId) =>
    sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM bot_messages WHERE exchange_id = ${exchangeId}
    `.pipe(
      Effect.map((found) => found[0]?.count ?? 0),
      Effect.mapError(storageError),
    );

  const publish = (message: BotMessage) => PubSub.publish(changes, { type: "upserted", message });

  const insert = (message: BotMessage) =>
    encodeLinks(message.links).pipe(
      Effect.flatMap(
        (links) => sql`
          INSERT INTO bot_messages (
            message_id, exchange_id, type, from_bot_id, from_thread_id, to_bot_id, to_thread_id,
            subject, body, links_json, in_reply_to, status, created_at
          ) VALUES (
            ${message.id}, ${message.exchangeId}, ${message.type}, ${message.fromBotId},
            ${message.fromThreadId}, ${message.toBotId}, ${message.toThreadId}, ${message.subject},
            ${message.body}, ${links}, ${message.inReplyTo}, ${message.status}, ${message.createdAt}
          ) ON CONFLICT (message_id) DO NOTHING
        `,
      ),
      Effect.mapError(storageError),
    );

  const readBot = (id: Bot["id"]) =>
    bots
      .get(id)
      .pipe(
        Effect.mapError(
          (cause) => new BotMailError({ message: `The bot ${id} can't be read.`, cause }),
        ),
      );

  /** Opens the recipient's task, or posts the reply; the same message id replays the same work. */
  const deliver = Effect.fn("BotMail.deliver")(function* (message: BotMessage) {
    const from = yield* readBot(message.fromBotId);
    const text = botMessageText(message, from);
    const commandId = CommandId.make(botMailThreadMessageId(message.id));
    const messageId = MessageId.make(botMailThreadMessageId(message.id));
    const failed = <E>(cause: E) =>
      new BotMailError({
        message: `The message couldn't reach ${message.toBotId}: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      });
    if (message.type === "reply") {
      const target = message.toThreadId;
      const shell =
        target === null
          ? null
          : yield* threads.getThreadShell(target).pipe(Effect.mapError(failed));
      if (target === null || shell === null) {
        return yield* failed("the thread to reply to no longer exists");
      }
      yield* threads
        .sendToThread({
          projectId: shell.projectId,
          commandId,
          threadId: target,
          messageId,
          senderThreadId: message.fromThreadId,
          text,
          attachments: [],
          mode: "auto",
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(Effect.mapError(failed));
      yield* sql`
        UPDATE bot_messages SET status = 'delivered' WHERE message_id = ${message.id}
      `.pipe(Effect.mapError(storageError));
      if (message.inReplyTo !== null) {
        yield* sql`
          UPDATE bot_messages SET status = 'answered' WHERE message_id = ${message.inReplyTo}
        `.pipe(Effect.mapError(storageError));
        const answered = yield* get(message.inReplyTo);
        if (answered !== null) yield* publish(answered);
      }
      const delivered = { ...message, status: "delivered" as const };
      yield* publish(delivered);
      return delivered;
    }
    const sender = yield* threads
      .getThreadShell(message.fromThreadId)
      .pipe(Effect.mapError(failed));
    if (sender === null) return yield* failed("the sending thread no longer exists");
    const recipient = yield* readBot(message.toBotId);
    const projectId = message.links.projectId ?? sender.projectId;
    const resolved = yield* botLaunch(
      recipient,
      {
        modelSelection: sender.modelSelection,
        runtimeMode: recipient.permissions,
        workspaceStrategy:
          projectId === sender.projectId && sender.branch !== null
            ? { type: "root", branch: sender.branch }
            : { type: "root" },
      },
      yield* providers.getProviders,
    ).pipe(Effect.mapError(failed));
    const workspaceStrategy = yield* launches.resolveClientWorkspaceStrategy({
      projectId,
      workspaceStrategy: resolved.workspaceStrategy,
    });
    yield* launches
      .checkWorktreeBase({ commandId, projectId, workspaceStrategy })
      .pipe(Effect.mapError(failed));
    const launched = yield* launches
      .launch({
        commandId,
        projectId,
        title: `${message.subject}, from ${from.name}`,
        titleRenamed: true,
        modelSelection: resolved.modelSelection,
        runtimeMode: resolved.runtimeMode,
        interactionMode: "default",
        workspaceStrategy,
        botId: recipient.id,
        initialMessage: {
          messageId,
          senderThreadId: message.fromThreadId,
          text,
          attachments: [],
        },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(Effect.mapError(failed));
    yield* sql`
      UPDATE bot_messages SET status = 'delivered', to_thread_id = ${launched.threadId}
      WHERE message_id = ${message.id}
    `.pipe(Effect.mapError(storageError));
    if (!recipient.projects.includes(projectId)) {
      yield* bots
        .update({ id: recipient.id, addProjects: [projectId] })
        .pipe(Effect.ignoreCause({ log: true }));
    }
    const delivered = { ...message, toThreadId: launched.threadId, status: "delivered" as const };
    yield* publish(delivered);
    return delivered;
  });

  /** Stores then delivers; a message that could not be delivered is taken back out. */
  const post = (message: BotMessage) =>
    insert(message).pipe(
      Effect.andThen(
        deliver(message).pipe(
          Effect.tapError(() =>
            sql`DELETE FROM bot_messages WHERE message_id = ${message.id}`.pipe(Effect.ignore),
          ),
        ),
      ),
      Effect.flatMap((delivered) =>
        exchangeMessageCount(delivered.exchangeId).pipe(
          Effect.map((exchangeMessageCount) => ({ message: delivered, exchangeMessageCount })),
        ),
      ),
      // A caller that goes away must not leave a task opened for a message still marked sent.
      Effect.uninterruptible,
    );

  const send: BotMail["Service"]["send"] = Effect.fn("BotMail.send")(function* (input) {
    const shell = yield* threads
      .getThreadShell(input.fromThreadId)
      .pipe(Effect.mapError(storageError));
    if (shell?.botId === undefined) {
      return yield* refuse("Only a bot's task can write to other bots.");
    }
    const team = yield* bots.list.pipe(Effect.mapError(storageError));
    const from = team.bots.find((bot) => bot.id === shell.botId);
    if (from === undefined) return yield* refuse("This task's bot no longer exists.");
    const others = team.bots.filter((bot) => bot.id !== from.id);
    const known = others.map((bot) => `${bot.name} (${bot.id})`).join(", ") || "none";
    const named = team.bots.filter((bot) => bot.id === input.to.trim());
    const matches =
      named.length > 0 ? named : team.bots.filter((bot) => sameName(bot.name, input.to.trim()));
    if (matches.length > 1) {
      return yield* refuse(
        `Several bots are named ${input.to}. Use an id: ${matches.map((bot) => bot.id).join(", ")}.`,
      );
    }
    const to = matches[0];
    if (to === undefined) {
      return yield* refuse(`No bot is named ${input.to}. The other bots: ${known}.`);
    }
    if (to.id === from.id) return yield* refuse("A bot can't write to itself.");

    const replied = input.inReplyTo === undefined ? null : yield* get(input.inReplyTo);
    if (input.inReplyTo !== undefined && replied === null) {
      return yield* refuse(`No message has the id ${input.inReplyTo}.`);
    }
    if (
      replied !== null &&
      !(replied.fromBotId === to.id && replied.toBotId === from.id) &&
      !(replied.fromBotId === from.id && replied.toBotId === to.id)
    ) {
      return yield* refuse(`Message ${replied.id} is not between you and ${to.name}.`);
    }
    if (input.type === "reply" && replied?.toBotId !== from.id) {
      return yield* refuse(
        "A reply needs inReplyTo: the id of a message you received from that bot.",
      );
    }
    const id = BotMessageId.make(yield* random.uuidV4());
    return yield* post({
      id,
      type: input.type,
      fromBotId: from.id,
      fromThreadId: input.fromThreadId,
      toBotId: to.id,
      toThreadId: input.type === "reply" && replied !== null ? replied.fromThreadId : null,
      subject: input.subject.trim(),
      body: input.body,
      links: input.links ?? {},
      inReplyTo: replied?.id ?? null,
      exchangeId: replied?.exchangeId ?? id,
      createdAt: DateTime.formatIso(yield* DateTime.now),
      status: "sent",
    });
  });

  const lastAnswer = (threadId: ThreadId) =>
    threads
      .getThreadRecords(threadId, ["messages"], {
        messageRoles: ["assistant"],
        recentMessageLimit: 1,
      })
      .pipe(Effect.map(({ messages }) => messages.at(-1)?.text.trim() ?? ""));

  /** Sends the task's last message as the reply to each message it was opened for. */
  const replyFromFinishedTask = (threadId: ThreadId) =>
    replies
      .withPermits(1)(
        Effect.gen(function* () {
          const waiting = yield* rows(
            sql<typeof StoredBotMessage.Encoded>`
            SELECT ${columns} FROM bot_messages
            WHERE to_thread_id = ${threadId} AND status = 'delivered' AND type != 'reply'
          `,
          );
          if (waiting.length === 0) return;
          const answer = yield* lastAnswer(threadId);
          for (const original of waiting) {
            const reply: BotMessage = {
              id: BotMessageId.make(`${original.id}-reply`),
              type: "reply",
              fromBotId: original.toBotId,
              fromThreadId: threadId,
              toBotId: original.fromBotId,
              toThreadId: original.fromThreadId,
              subject: original.subject,
              body: answer === "" ? "(The task ended without a message.)" : answer,
              links: {},
              inReplyTo: original.id,
              exchangeId: original.exchangeId,
              createdAt: DateTime.formatIso(yield* DateTime.now),
              status: "sent",
            };
            yield* insert(reply).pipe(Effect.andThen(deliver(reply)));
          }
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("sending a bot task's reply failed", { threadId, cause }),
        ),
      );

  const handle: BotMail["Service"]["handle"] = (event) =>
    event.type === "run.updated" && event.payload.status === "completed"
      ? replyFromFinishedTask(event.threadId)
      : Effect.void;

  const catchUp: BotMail["Service"]["catchUp"] = Effect.gen(function* () {
    const unsent = yield* rows(
      sql<typeof StoredBotMessage.Encoded>`
        SELECT ${columns} FROM bot_messages WHERE status = 'sent' ORDER BY created_at
      `,
    );
    for (const message of unsent) {
      yield* deliver(message).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("delivering a bot message after a restart failed", {
            messageId: message.id,
            cause,
          }),
        ),
      );
    }
    const open = yield* sql<{ readonly threadId: string }>`
      SELECT DISTINCT to_thread_id AS "threadId" FROM bot_messages
      WHERE status = 'delivered' AND type != 'reply' AND to_thread_id IS NOT NULL
    `.pipe(Effect.mapError(storageError));
    for (const { threadId } of open) {
      const { runs } = yield* threads
        .getThreadRecords(ThreadId.make(threadId), ["runs"], { latestRunLimit: 1 })
        .pipe(Effect.orElseSucceed(() => ({ runs: [] })));
      if (runs.at(-1)?.status === "completed") {
        yield* replyFromFinishedTask(ThreadId.make(threadId));
      }
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("catching up bot mail failed", { cause })),
  );

  return BotMail.of({ send, get, events, exchangeMessageCount, handle, catchUp });
});

export const layer = Layer.effect(BotMail, make);

const FOLLOW_RETRY_DELAY = "5 seconds";

/** Catches up, then follows every domain event from where the catch-up started, like the inbox. */
export const start = Effect.gen(function* () {
  const mail = yield* BotMail;
  const eventSink = yield* EventSink.EventSinkV2;
  const follow = Effect.gen(function* () {
    const fromSequence = yield* eventSink.latestSequence();
    yield* mail.catchUp;
    yield* Stream.runForEach(eventSink.stream({ afterSequence: fromSequence }), (stored) =>
      mail.handle(stored.event),
    );
  });
  yield* forkParked(
    follow.pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning(
          `bot mail stopped following thread events; restarting in ${FOLLOW_RETRY_DELAY}`,
          {
            cause,
          },
        ),
      ),
      Effect.retry(Schedule.spaced(FOLLOW_RETRY_DELAY)),
      Effect.ignore,
    ),
  );
});

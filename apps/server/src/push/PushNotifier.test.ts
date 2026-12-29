import {
  AuthSessionId,
  BotId,
  BotNotFoundError,
  EnvironmentId,
  type InboxEvent,
  type InboxItem,
  InboxItemId,
  type InboxQuestionItem,
  inboxBadgeCount,
  ProjectId,
  type PushKind,
  type PushLocale,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import * as NodeUtil from "node:util";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- reads the committed mobile catalog.
import * as NodeFS from "node:fs";

import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import * as Bots from "../bots/Bots.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Inbox from "../inbox/Inbox.ts";
import * as AuthSessions from "../persistence/AuthSessions.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PushDevices from "./PushDevices.ts";
import * as PushNotifier from "./PushNotifier.ts";
import { FR } from "./pushCopy.ts";

const environmentId = EnvironmentId.make("environment-push");

const SentMessages = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      to: Schema.String,
      badge: Schema.Number,
      title: Schema.optional(Schema.String),
      body: Schema.optional(Schema.String),
      sound: Schema.optional(Schema.String),
      channelId: Schema.optional(Schema.String),
      data: Schema.optional(
        Schema.Struct({
          environmentId: Schema.String,
          itemId: Schema.String,
          threadId: Schema.String,
        }),
      ),
    }),
  ),
);
const ReceiptRequest = Schema.fromJsonString(Schema.Struct({ ids: Schema.Array(Schema.String) }));
const decodeSent = Schema.decodeUnknownSync(SentMessages);
const decodeReceiptRequest = Schema.decodeUnknownSync(ReceiptRequest);

type ExpoReply = { readonly status: number; readonly json?: object } | "offline";

/** Expo's push service, faked: it records each request and answers with `reply`. */
const makeExpo = () => {
  const requests: Array<{
    readonly url: string;
    readonly body: string;
    readonly authorization: string | undefined;
  }> = [];
  const replies: Array<ExpoReply> = [];
  let ticket = 0;
  let receiptErrors: Record<string, string> = {};
  const defaultReply = (url: string, body: string): ExpoReply => {
    if (url === PushNotifier.EXPO_SEND_URL) {
      return {
        status: 200,
        json: { data: decodeSent(body).map(() => ({ status: "ok", id: `ticket-${++ticket}` })) },
      };
    }
    const { ids } = decodeReceiptRequest(body);
    return {
      status: 200,
      json: {
        data: Object.fromEntries(
          ids.map((id) => [
            id,
            receiptErrors[id] === undefined
              ? { status: "ok" }
              : { status: "error", message: "gone", details: { error: receiptErrors[id] } },
          ]),
        ),
      },
    };
  };
  const client = HttpClient.make((request) =>
    Effect.suspend(() => {
      const body =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      requests.push({ url: request.url, body, authorization: request.headers.authorization });
      const reply = replies.shift() ?? defaultReply(request.url, body);
      return reply === "offline"
        ? Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ request, description: "offline" }),
            }),
          )
        : Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(reply.json === undefined ? null : JSON.stringify(reply.json), {
                status: reply.status,
                headers: { "content-type": "application/json" },
              }),
            ),
          );
    }),
  );
  return {
    client,
    replies,
    authorizations: () => requests.map((request) => request.authorization),
    sends: () =>
      requests
        .filter((request) => request.url === PushNotifier.EXPO_SEND_URL)
        .map((request) => decodeSent(request.body)),
    receiptRequests: () =>
      requests
        .filter((request) => request.url === PushNotifier.EXPO_RECEIPTS_URL)
        .map((request) => decodeReceiptRequest(request.body).ids),
    failReceipt: (id: string, error: string) => {
      receiptErrors = { ...receiptErrors, [id]: error };
    },
  };
};

/** The inbox, faked: its list is what the test sets, and every change publishes a snapshot. */
const makeInbox = (options: { readonly building?: boolean } = {}) =>
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<InboxEvent>();
    const built = yield* Deferred.make<void>();
    if (options.building !== true) yield* Deferred.succeed(built, undefined);
    let items: ReadonlyArray<InboxItem> = [];
    const view = () => ({ items, badgeCount: inboxBadgeCount(items), othersCount: 0, hidden: [] });
    const service = Inbox.Inbox.of({
      list: Effect.sync(view),
      events: Stream.unwrap(
        PubSub.subscribe(changes).pipe(
          Effect.map((subscription) => {
            const first: InboxEvent = { type: "snapshot", list: view() };
            return Stream.make(first).pipe(Stream.concat(Stream.fromSubscription(subscription)));
          }),
        ),
      ),
      markRead: () => Effect.void,
      markDone: () => Effect.void,
      refreshThread: () => Effect.void,
      handle: () => Effect.void,
      handlePreview: () => Effect.void,
      putHeld: () => Effect.void,
      decideHeld: () => Effect.void,
      rebuild: Effect.void,
      built: Deferred.await(built),
    });
    const set = (next: ReadonlyArray<InboxItem>) =>
      Effect.suspend(() => {
        items = next;
        return PubSub.publish(changes, { type: "snapshot", list: view() });
      }).pipe(Effect.andThen(settle));
    return { service, set, built };
  });

/** Lets the notifier's fibers and the database catch up. */
const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

const NOW = "2026-12-19T12:00:00.000Z";

const base = (name: string, createdAt: string) => ({
  id: InboxItemId.make(`item:${name}`),
  threadId: ThreadId.make(`thread:${name}`),
  botId: null,
  projectId: ProjectId.make("project:push"),
  title: "Secret task title",
  summary: "Secret question",
  createdAt,
  readAt: null,
  doneAt: null,
});
const question = (name: string, createdAt = NOW): InboxQuestionItem => ({
  ...base(name, createdAt),
  kind: "question",
  requestId: RuntimeRequestId.make(`request:${name}`),
  responseCapability: "live",
  questions: [],
});
const pullRequestReady = (name: string, createdAt = NOW): InboxItem => ({
  ...base(name, createdAt),
  kind: "pr-ready",
  pullRequest: {
    url: "https://github.com/acme/app/pull/362",
    host: "github.com",
    repository: "acme/app",
    number: 362,
    title: "Secret pull request title",
    headBranch: "feature",
    baseBranch: "main",
    reviewDecision: null,
    additions: null,
    deletions: null,
    changedFiles: null,
  },
});
const taskDone = (name: string): InboxItem => ({
  ...base(name, NOW),
  kind: "task-done",
  result: "Secret result",
});

const token = (name: string) => `ExponentPushToken[${name}]`;

const registerPhone = (
  name: string,
  options: { readonly locale?: PushLocale; readonly kinds: ReadonlyArray<PushKind> },
) =>
  Effect.gen(function* () {
    const sessionId = AuthSessionId.make(`session-${name}`);
    const now = yield* DateTime.now;
    yield* (yield* AuthSessions.AuthSessionRepository).create({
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
      expiresAt: DateTime.add(now, { days: 30 }),
    });
    yield* (yield* PushDevices.PushDevices).register(sessionId, {
      token: token(name),
      platform: "ios",
      locale: options.locale ?? "en",
      kinds: [...options.kinds],
    });
  });

const storeLayer = Layer.mergeAll(PushDevices.layer, AuthSessions.layer).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

const fakeBots: Pick<Bots.Bots["Service"], "get"> = {
  get: (id) =>
    id === BotId.make("ada")
      ? Effect.succeed({ name: "Ada" } as Effect.Success<ReturnType<Bots.Bots["Service"]["get"]>>)
      : Effect.fail(new BotNotFoundError({ id })),
};

/** Starts the notifier at the test clock's time, on the faked inbox and Expo. */
const startNotifier = (expo: ReturnType<typeof makeExpo>, inbox: Inbox.Inbox["Service"]) =>
  PushNotifier.start.pipe(
    Effect.provideService(HttpClient.HttpClient, expo.client),
    Effect.provideService(Inbox.Inbox, inbox),
    Effect.provideService(Bots.Bots, fakeBots as Bots.Bots["Service"]),
    Effect.provideService(ServerEnvironment.ServerEnvironment, {
      getEnvironmentId: Effect.succeed(environmentId),
      getDescriptor: Effect.die("unused"),
    }),
    Effect.andThen(settle),
  );

const tokensLeft = Effect.gen(function* () {
  const devices = yield* PushDevices.PushDevices;
  const all = [
    ...(yield* devices.listFor("decision")),
    ...(yield* devices.listFor("pull-request-ready")),
  ];
  return [...new Set(all.map((phone) => phone.token))].toSorted();
});

describe("headline", () => {
  const long = (unit: string, count: number) => unit.repeat(count);

  it("keeps whole emoji and cuts a run of them at the limit", () => {
    const out = PushNotifier.headline(long("😀", 200));
    assert.strictEqual(out, `${long("😀", 149)}…`);
  });

  it("does not split a ZWJ family at the boundary", () => {
    const family = "👨‍👩‍👧‍👦";
    const out = PushNotifier.headline(`${long("a", 148)}${family}${long("b", 10)}`);
    assert.strictEqual(out, `${long("a", 148)}${family}…`);
    assert.isFalse(out.includes("\u200d…"));
    const edge = PushNotifier.headline(`${long("a", 150)}${family}`);
    assert.strictEqual(edge, `${long("a", 149)}…`);
  });

  it("cuts a 200-letter word at the limit and a sentence at its last space", () => {
    assert.strictEqual(PushNotifier.headline(long("x", 200)), `${long("x", 149)}…`);
    assert.strictEqual(
      PushNotifier.headline(`${long("word ", 29)}${long("y", 40)}`),
      `${long("word ", 29).trimEnd()}…`,
    );
    assert.strictEqual(PushNotifier.headline("  one\n line  "), "one line");
  });
});

describe("pushCopy", () => {
  it("only holds French texts the mobile catalog already has", () => {
    const catalog = NodeFS.readFileSync(
      new URL("../../../mobile/src/i18n/translations/fr.json", import.meta.url),
      "utf8",
    );
    const known = Object.values(JSON.parse(catalog) as Record<string, string | object>).flatMap(
      (value) =>
        typeof value === "string"
          ? [value]
          : Array.isArray(value)
            ? [value.map((part) => (typeof part === "string" ? part : `{${part[0]}}`)).join("")]
            : [],
    );
    for (const text of Object.values(FR)) assert.include(known, text);
  });
});

describe("PushNotifier", () => {
  it.effect("tells only the phones that want the kind, once per item, with its headline only", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("decisions-fr", { locale: "fr", kinds: ["decision"] });
      yield* registerPhone("pull-requests", { kinds: ["pull-request-ready"] });
      yield* startNotifier(expo, inbox.service);

      const asked = question("asked");
      yield* inbox.set([asked, taskDone("finished")]);
      yield* inbox.set([{ ...asked, readAt: NOW }, taskDone("finished")]);
      const ready = pullRequestReady("ready");
      yield* inbox.set([asked, ready]);

      assert.deepStrictEqual(expo.sends(), [
        [
          {
            to: token("decisions-fr"),
            title: "Une décision vous attend",
            body: "Secret question",
            badge: 1,
            sound: "default",
            channelId: "decisions",
            data: { environmentId, itemId: asked.id, threadId: asked.threadId },
          },
        ],
        [
          {
            to: token("pull-requests"),
            title: "A pull request is ready",
            body: "Secret pull request title",
            badge: 2,
            sound: "default",
            channelId: "decisions",
            data: { environmentId, itemId: ready.id, threadId: ready.threadId },
          },
        ],
      ]);
      assert.notInclude(JSON.stringify(expo.sends()), "Secret task title");
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("names the bot in a decision's title, in the phone's language", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("en", { kinds: ["decision"] });
      yield* registerPhone("fr", { locale: "fr", kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service);

      const asked = { ...question("asked"), botId: BotId.make("ada") };
      const noBot = question("no-bot");
      const missing = { ...question("missing"), botId: BotId.make("gone") };
      yield* inbox.set([asked]);
      yield* inbox.set([asked, noBot]);
      yield* inbox.set([asked, noBot, missing]);

      const titles = expo.sends().map((batch) => batch.map((message) => message.title));
      assert.deepStrictEqual(titles, [
        ["Ada is waiting for your decision", "Ada attend votre décision"],
        ["A decision is waiting for you", "Une décision vous attend"],
        ["A decision is waiting for you", "Une décision vous attend"],
      ]);
      assert.notInclude(JSON.stringify(expo.sends()), "Secret task title");
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("puts the inbox headline in the body, on one line, cut near 150 characters", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("en", { kinds: ["decision", "pull-request-ready"] });
      yield* registerPhone("fr", { locale: "fr", kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service);

      const long = `Which database should\nthe ${"very ".repeat(50)}new service use?`;
      const asked = { ...question("asked"), botId: BotId.make("ada"), summary: long };
      const noBot = { ...question("no-bot"), summary: "Ship it?" };
      yield* inbox.set([asked]);
      yield* inbox.set([asked, noBot]);
      yield* inbox.set([asked, noBot, pullRequestReady("ready")]);

      const [first, second, third] = expo.sends();
      const body = first?.[0]?.body ?? "";
      assert.isAtMost(body.length, 150);
      assert.isTrue(body.startsWith("Which database should the very very"));
      assert.isTrue(body.endsWith("…"));
      assert.notInclude(body, "\n");
      assert.strictEqual(first?.[1]?.body, body);
      assert.deepStrictEqual(
        [second, third].map((batch) => batch?.map((message) => message.body)),
        [["Ship it?", "Ship it?"], ["Secret pull request title"]],
      );
      assert.notInclude(JSON.stringify(expo.sends()), "Secret task title");
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("sends no body when an item has no question, never the thread's title", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("en", { kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service);

      const bare = { ...question("bare"), summary: "" };
      yield* inbox.set([bare]);
      assert.deepStrictEqual(expo.sends(), []);
      yield* TestClock.adjust(PushNotifier.HEADLINE_WAIT);
      yield* settle;

      assert.deepStrictEqual(
        expo.sends().map((batch) => batch.map((m) => m.body)),
        [[undefined]],
      );
      assert.notInclude(JSON.stringify(expo.sends()), "Secret task title");
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("waits for a question's card, which the inbox reads just after the request", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("fr", { locale: "fr", kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service);

      // runtime-request.updated, then turn-item.updated with the card, a few milliseconds apart.
      const asked = { ...question("asked"), botId: BotId.make("ada"), summary: "" };
      yield* inbox.set([asked]);
      assert.deepStrictEqual(expo.sends(), []);
      const text = "Which database should the cache use?";
      const carded: InboxQuestionItem = {
        ...asked,
        summary: text,
        questions: [
          {
            id: "db",
            header: "Database",
            question: text,
            options: [{ label: "SQLite", description: "Local file" }],
          },
        ],
      };
      yield* inbox.set([carded]);
      yield* TestClock.adjust(PushNotifier.HEADLINE_WAIT);
      yield* settle;
      yield* inbox.set([{ ...carded, readAt: NOW }]);

      assert.deepStrictEqual(
        expo
          .sends()
          .map((batch) => batch.map(({ title, body, badge }) => ({ title, body, badge }))),
        [[{ title: "Ada attend votre décision", body: text, badge: 1 }]],
      );
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("sends nothing for a question answered while it waited for its card", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("en", { kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service);

      yield* inbox.set([{ ...question("asked"), summary: "" }]);
      yield* inbox.set([]);
      yield* TestClock.adjust(PushNotifier.HEADLINE_WAIT);
      yield* settle;

      assert.deepStrictEqual(
        expo.sends().flatMap((batch) => batch.filter((message) => message.title !== undefined)),
        [],
      );
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("asks the bots service only for the names a decision uses", () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("en", { kinds: ["decision", "pull-request-ready"] });
      yield* PushNotifier.start.pipe(
        Effect.provideService(HttpClient.HttpClient, expo.client),
        Effect.provideService(Inbox.Inbox, inbox.service),
        Effect.provideService(Bots.Bots, {
          get: (id: BotId) => {
            asked.push(id);
            return fakeBots.get(id);
          },
        } as Bots.Bots["Service"]),
        Effect.provideService(ServerEnvironment.ServerEnvironment, {
          getEnvironmentId: Effect.succeed(environmentId),
          getDescriptor: Effect.die("unused"),
        }),
        Effect.andThen(settle),
      );

      yield* inbox.set([{ ...pullRequestReady("ready"), botId: BotId.make("ada") }]);
      assert.deepStrictEqual(asked, []);
      yield* inbox.set([{ ...question("asked"), botId: BotId.make("ada") }]);
      assert.deepStrictEqual(asked, ["ada"]);
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("writes the sentences the app makes in the phone's language", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("en", { kinds: ["decision"] });
      yield* registerPhone("fr", { locale: "fr", kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service);

      const command = {
        ...question("command"),
        botId: BotId.make("ada"),
        ask: { type: "approve" },
      } as const;
      const plan = {
        ...question("plan"),
        ask: { type: "approve-plan", identifier: "YB-1" },
      } as const;
      const merge = { ...question("merge"), ask: { type: "merge", number: 7 } } as const;
      const missing = {
        ...question("missing"),
        botId: BotId.make("gone"),
        ask: { type: "approve" },
      } as const;
      const app = {
        ...question("app"),
        kind: "approval",
        botId: BotId.make("ada"),
        requestKind: "mcp-elicitation",
        command: "The whole call",
        reason: null,
        worktreePath: null,
        runtimeMode: "approval-required",
        options: [],
        projectRules: null,
        appCall: {
          bot: { id: BotId.make("plume"), name: "Plume" },
          askers: [],
          app: { slug: "gmail", name: "Gmail" },
          account: { label: "dana@example.com" },
          tool: { name: "GMAIL_SEND_EMAIL", title: "Send email", kind: "write" as const },
          arguments: { to: "sophie@example.com" },
        },
        ask: { type: "approve" },
      } as const;
      const kept = [command, plan, merge, missing, app] as const;
      for (const [index] of kept.entries()) yield* inbox.set(kept.slice(0, index + 1));

      assert.deepStrictEqual(
        expo.sends().map((batch) => batch.map((message) => message.body)),
        [
          ["Let Ada run this command?", "Laisser Ada lancer cette commande ?"],
          ["Approve the plan for YB-1?", "Approuver le plan de YB-1 ?"],
          ["Merge PR #7?", "Merger la PR #7 ?"],
          ["Let a bot run this command?", "Laisser un bot lancer cette commande ?"],
          ["Let Plume use Gmail?", "Laisser Plume utiliser Gmail ?"],
        ],
      );
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("sends nothing for what the inbox held before the server started", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(NOW));
      const expo = makeExpo();
      const inbox = yield* makeInbox({ building: true });
      yield* registerPhone("phone", { kinds: ["decision", "pull-request-ready"] });
      const before = "2026-12-19T11:00:00.000Z";
      yield* startNotifier(expo, inbox.service);

      // The first build after a restart lists them again, in several steps.
      yield* inbox.set([question("old", before)]);
      yield* inbox.set([question("old", before), pullRequestReady("old-ready", before)]);
      yield* Deferred.succeed(inbox.built, undefined);
      yield* settle;
      // Another service puts back a decision it held before the restart.
      yield* inbox.set([
        question("old", before),
        pullRequestReady("old-ready", before),
        question("held", before),
      ]);

      assert.deepStrictEqual(expo.sends(), []);
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("sends a pull request that becomes ready after the start, whatever its date", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(NOW));
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("phone", { kinds: ["pull-request-ready"] });
      yield* startNotifier(expo, inbox.service);

      // Its last activity predates the start; its checks passed after.
      yield* inbox.set([pullRequestReady("checks-passed", "2026-12-18T09:00:00.000Z")]);

      assert.deepStrictEqual(
        expo.sends().map((batch) => batch.map((message) => message.data?.itemId)),
        [["item:checks-passed"]],
      );
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("sends the Expo access token when one is set", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("phone", { kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service).pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { YUNOO_EXPO_ACCESS_TOKEN: "expo-secret" } }),
          ),
        ),
      );

      yield* inbox.set([question("asked")]);

      assert.deepStrictEqual(expo.authorizations(), ["Bearer expo-secret"]);
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("logs a failed send without the phone's token or the access token", () =>
    Effect.gen(function* () {
      const logs: Array<string> = [];
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("phone-secret-token", { kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service).pipe(
        Effect.provide(
          Layer.mergeAll(
            Logger.layer([
              Logger.make((entry) => logs.push(NodeUtil.inspect(entry, { depth: null }))),
            ]),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({ env: { YUNOO_EXPO_ACCESS_TOKEN: "expo-secret" } }),
            ),
          ),
        ),
      );

      expo.replies.push("offline");
      yield* inbox.set([question("offline")]);
      expo.replies.push({ status: 502 }, { status: 502 }, { status: 502 }, { status: 502 });
      yield* inbox.set([question("offline"), question("busy")]);
      for (const delay of ["1 second", "2 seconds", "4 seconds"] as const) {
        yield* TestClock.adjust(delay);
        yield* settle;
      }

      const output = logs.join("\n");
      assert.include(output, "TransportError");
      assert.include(output, "502");
      assert.notInclude(output, "phone-secret-token");
      assert.notInclude(output, "expo-secret");
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("sends the badge alone when a decision is taken", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("decisions", { kinds: ["decision"] });
      yield* registerPhone("pull-requests", { kinds: ["pull-request-ready"] });
      yield* startNotifier(expo, inbox.service);
      yield* inbox.set([question("one"), question("two")]);

      yield* inbox.set([{ ...question("one"), doneAt: NOW }, question("two")]);

      assert.deepStrictEqual(expo.sends().slice(1), [
        [
          { to: token("decisions"), badge: 1 },
          { to: token("pull-requests"), badge: 1 },
        ],
      ]);
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("sends to Expo in batches of 100", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      for (let index = 0; index < 150; index++) {
        yield* registerPhone(`phone-${index}`, { kinds: ["decision"] });
      }
      yield* startNotifier(expo, inbox.service);

      yield* inbox.set([question("asked")]);

      assert.deepStrictEqual(
        expo.sends().map((batch) => batch.length),
        [100, 50],
      );
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("tries again on 429 and 5xx three times at most, then drops and logs", () =>
    Effect.gen(function* () {
      const logs: Array<string> = [];
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("phone", { kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service).pipe(
        Effect.provide(Logger.layer([Logger.make(({ message }) => logs.push(String(message)))])),
      );

      expo.replies.push({ status: 429 }, { status: 503 }, { status: 500 });
      yield* inbox.set([question("first")]);
      for (const delay of ["1 second", "2 seconds", "4 seconds"] as const) {
        yield* TestClock.adjust(delay);
        yield* settle;
      }
      assert.strictEqual(expo.sends().length, 4);
      assert.deepStrictEqual(logs, []);

      expo.replies.push({ status: 502 }, { status: 502 }, { status: 502 }, { status: 502 });
      yield* inbox.set([question("first"), question("second")]);
      for (const delay of ["1 second", "2 seconds", "4 seconds"] as const) {
        yield* TestClock.adjust(delay);
        yield* settle;
      }
      assert.strictEqual(expo.sends().length, 8);
      assert.include(logs.join("\n"), "sending to Expo failed");
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("logs and carries on when Expo cannot be reached", () =>
    Effect.gen(function* () {
      const logs: Array<string> = [];
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("phone", { kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service).pipe(
        Effect.provide(Logger.layer([Logger.make(({ message }) => logs.push(String(message)))])),
      );

      expo.replies.push("offline");
      yield* inbox.set([question("offline")]);
      assert.include(logs.join("\n"), "sending to Expo failed");
      assert.strictEqual(expo.sends().length, 1);

      yield* inbox.set([question("offline"), question("online")]);
      assert.strictEqual(expo.sends().length, 2);
    }).pipe(Effect.provide(storeLayer)),
  );

  it.effect("drops a token Expo no longer knows, from the ticket or the later receipt", () =>
    Effect.gen(function* () {
      const expo = makeExpo();
      const inbox = yield* makeInbox();
      yield* registerPhone("gone-at-once", { kinds: ["decision"] });
      yield* registerPhone("gone-later", { kinds: ["decision"] });
      yield* registerPhone("kept", { kinds: ["decision"] });
      yield* startNotifier(expo, inbox.service);

      expo.replies.push({
        status: 200,
        json: {
          data: [
            { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
            { status: "ok", id: "ticket-later" },
            { status: "ok", id: "ticket-kept" },
          ],
        },
      });
      expo.failReceipt("ticket-later", "DeviceNotRegistered");
      yield* inbox.set([question("asked")]);
      assert.deepStrictEqual(yield* tokensLeft, [token("gone-later"), token("kept")]);
      assert.deepStrictEqual(expo.receiptRequests(), []);

      yield* TestClock.adjust(PushNotifier.RECEIPT_DELAY);
      yield* settle;
      assert.deepStrictEqual(expo.receiptRequests(), [["ticket-later", "ticket-kept"]]);
      assert.deepStrictEqual(yield* tokensLeft, [token("kept")]);
    }).pipe(Effect.provide(storeLayer)),
  );
});

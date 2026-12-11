import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  BotMessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { McpSchema } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import { BotMailToolkit } from "../mcp/toolkits/botMail/tools.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as BotMail from "./BotMail.ts";
import * as Bots from "./Bots.ts";

const claude = ProviderInstanceId.make("claude");
const project = ProjectId.make("project:app");
const arthurThread = ThreadId.make("thread:arthur");
const plainThread = ThreadId.make("thread:plain");

const bot = (id: string, name: string, role: string): BotDetails => ({
  id: BotId.make(id),
  name,
  role,
  picture: { kind: "yunoo", color: "#5b7cf6", accessory: "glasses" },
  projects: [project],
  model: { instanceId: claude, model: "claude-haiku-4-5" },
  effort: null,
  permissions: "auto-accept-edits",
  skills: [],
  createdAt: "2026-12-11T00:00:00.000Z",
  updatedAt: "2026-12-11T00:00:00.000Z",
  instructions: "",
  folder: `/bots/${id}`,
});
const arthur = bot("arthur", "Arthur", "Web developer");
const camille = bot("camille", "Camille", "Reviewer");

const provider: ServerProvider = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-11T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [],
};

/** A fake server around a real message store: threads, launches and replies are recorded. */
const harness = () => {
  const botOf = new Map<ThreadId, BotId>([[arthurThread, arthur.id]]);
  const lastAnswer = new Map<ThreadId, string>();
  const latestRun = new Map<ThreadId, string>();
  const launches: Array<ThreadLaunchService.ThreadLaunchInput> = [];
  const sends: Array<ThreadManagementService.ThreadManagementSendInput> = [];
  const services = Layer.mergeAll(
    Layer.mock(Bots.Bots)({
      list: Effect.succeed({ bots: [arthur, camille], broken: [] }),
      get: (id) => Effect.succeed(id === arthur.id ? arthur : camille),
      update: () => Effect.succeed(camille),
    }),
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadShell: (id) =>
        Effect.succeed({
          ...liveThreadShell(id),
          projectId: project,
          branch: "feature",
          ...(botOf.has(id) ? { botId: botOf.get(id) } : {}),
        }),
      sendToThread: (input) =>
        Effect.sync(() => void sends.push(input)).pipe(Effect.as({} as never)),
      getThreadRecords: (threadId) =>
        Effect.succeed({
          messages: [{ text: lastAnswer.get(threadId) ?? "" }],
          runs: [{ status: latestRun.get(threadId) ?? "running" }],
        } as never),
    }),
    Layer.mock(ThreadLaunchService.ThreadLaunchService)({
      resolveClientWorkspaceStrategy: (input) => Effect.succeed(input.workspaceStrategy),
      checkWorktreeBase: () => Effect.void,
      launch: (input) =>
        Effect.sync(() => {
          launches.push(input);
          const threadId = ThreadId.make(`task:${launches.length}`);
          if (input.botId !== undefined) botOf.set(threadId, input.botId);
          return { threadId, projection: {} as never, resumed: false };
        }),
    }),
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([provider]) }),
    SecureRandom.layerWebCrypto,
  );
  /** A new BotMail on the same store, as after a restart. */
  const boot = Layer.build(BotMail.layer).pipe(
    Effect.map((context) => Context.get(context, BotMail.BotMail)),
  );
  const layer = Layer.merge(services, SqlitePersistence.layerMemory);
  return { launches, sends, lastAnswer, latestRun, boot, layer };
};

const handoff = {
  fromThreadId: arthurThread,
  to: "camille",
  type: "handoff",
  subject: "Review PR #12",
  body: "Please review https://github.com/acme/app/pull/12.",
  links: { pullRequestUrl: "https://github.com/acme/app/pull/12" },
} as const;

const runCompleted = (threadId: ThreadId) =>
  ({ type: "run.updated", threadId, payload: { status: "completed" } }) as never;

it.effect("opens a task at the recipient for a handoff and a question", () => {
  const test = harness();
  return Effect.gen(function* () {
    const mail = yield* test.boot;
    const sent = yield* mail.send({ ...handoff, to: "Camille" });
    assert.equal(sent.message.status, "delivered");
    assert.equal(sent.message.toBotId, camille.id);
    assert.equal(sent.message.toThreadId, "task:1");
    assert.equal(sent.exchangeMessageCount, 1);
    const launch = test.launches[0];
    assert.equal(launch?.botId, camille.id);
    assert.equal(launch?.title, "Review PR #12, from Arthur");
    assert.equal(launch?.runtimeMode, "auto-accept-edits");
    assert.equal(launch?.modelSelection.model, "claude-haiku-4-5");
    assert.deepStrictEqual(launch?.workspaceStrategy, { type: "worktree", baseRef: "feature" });
    assert.equal(launch?.initialMessage?.senderThreadId, arthurThread);
    assert.include(launch?.initialMessage?.text, "Handoff from Arthur (Web developer)");
    assert.include(launch?.initialMessage?.text, handoff.body);
    assert.include(launch?.initialMessage?.text, `inReplyTo "${sent.message.id}"`);

    const asked = yield* mail.send({ ...handoff, type: "question", subject: "Which port?" });
    assert.equal(asked.message.toThreadId, "task:2");
    assert.include(test.launches[1]?.initialMessage?.text, "Question from Arthur");
    assert.isEmpty(test.sends);
  }).pipe(Effect.provide(test.layer));
});

it.effect("streams every message first, then each message that is added or changes", () => {
  const test = harness();
  return Effect.gen(function* () {
    const mail = yield* test.boot;
    const { message } = yield* mail.send(handoff);
    const events = yield* Effect.forkChild(Stream.runCollect(Stream.take(mail.events, 3)));
    yield* Effect.yieldNow;
    yield* mail.send({
      fromThreadId: message.toThreadId ?? ThreadId.make("missing"),
      to: "Arthur",
      type: "reply",
      subject: "Re: Review PR #12",
      body: "Approved.",
      inReplyTo: message.id,
    });
    const [first, ...changes] = Array.from(yield* Fiber.join(events));
    assert.deepStrictEqual(
      first?.type === "snapshot" ? first.messages.map((entry) => entry.id) : [],
      [message.id],
    );
    assert.deepStrictEqual(
      changes.map((event) =>
        event.type === "upserted" ? `${event.message.type}:${event.message.status}` : event.type,
      ),
      ["handoff:answered", "reply:delivered"],
    );
  }).pipe(Effect.provide(test.layer));
});

it.effect("refuses an unknown recipient, itself and a thread without a bot", () => {
  const test = harness();
  return Effect.gen(function* () {
    const mail = yield* test.boot;
    const refused = (input: BotMail.BotMailSendInput) =>
      mail.send(input).pipe(
        Effect.flip,
        Effect.map((error) => error.message),
      );
    assert.include(yield* refused({ ...handoff, to: "Bob" }), "No bot is named Bob");
    assert.include(yield* refused({ ...handoff, to: "Bob" }), "Camille (camille)");
    assert.equal(yield* refused({ ...handoff, to: "arthur" }), "A bot can't write to itself.");
    assert.equal(
      yield* refused({ ...handoff, fromThreadId: plainThread }),
      "Only a bot's task can write to other bots.",
    );
    assert.include(yield* refused({ ...handoff, type: "reply" }), "A reply needs inReplyTo");
    assert.isEmpty(test.launches);
  }).pipe(Effect.provide(test.layer));
});

it.effect(
  "posts a reply in the sender's thread, which resumes it, and marks the message answered",
  () => {
    const test = harness();
    return Effect.gen(function* () {
      const mail = yield* test.boot;
      const { message } = yield* mail.send(handoff);
      const task = message.toThreadId ?? ThreadId.make("missing");
      const reply = yield* mail.send({
        fromThreadId: task,
        to: "Arthur",
        type: "reply",
        subject: "Re: Review PR #12",
        body: "Approved, one nit on naming.",
        inReplyTo: message.id,
      });
      assert.equal(reply.message.toThreadId, arthurThread);
      assert.equal(reply.message.exchangeId, message.id);
      assert.equal(reply.exchangeMessageCount, 2);
      assert.equal(test.sends[0]?.threadId, arthurThread);
      assert.equal(test.sends[0]?.senderThreadId, task);
      assert.equal(test.sends[0]?.mode, "auto");
      assert.include(test.sends[0]?.text, "Reply from Camille (Reviewer)");
      assert.include(test.sends[0]?.text, "Approved, one nit on naming.");
      assert.equal((yield* mail.get(message.id))?.status, "answered");

      yield* mail.handle(runCompleted(task));
      assert.lengthOf(test.sends, 1);
    }).pipe(Effect.provide(test.layer));
  },
);

it.effect("sends the last message of a task that ends without replying", () => {
  const test = harness();
  return Effect.gen(function* () {
    const mail = yield* test.boot;
    const { message } = yield* mail.send(handoff);
    const task = message.toThreadId ?? ThreadId.make("missing");
    test.lastAnswer.set(task, "Reviewed: looks good.");
    yield* mail.handle(runCompleted(task));
    yield* mail.handle(runCompleted(task));
    assert.lengthOf(test.sends, 1);
    assert.equal(test.sends[0]?.threadId, arthurThread);
    assert.include(test.sends[0]?.text, "Reviewed: looks good.");
    assert.equal((yield* mail.get(message.id))?.status, "answered");
    assert.equal((yield* mail.get(BotMessageId.make(`${message.id}-reply`)))?.status, "delivered");
  }).pipe(Effect.provide(test.layer));
});

it.effect("keeps messages across a restart and replies for a task that ended meanwhile", () => {
  const test = harness();
  return Effect.gen(function* () {
    const { message } = yield* (yield* test.boot).send(handoff);
    const task = message.toThreadId ?? ThreadId.make("missing");
    test.lastAnswer.set(task, "Done while you were away.");
    test.latestRun.set(task, "completed");

    const restarted = yield* test.boot;
    assert.deepStrictEqual(yield* restarted.get(message.id), message);
    yield* restarted.catchUp;
    assert.include(test.sends[0]?.text, "Done while you were away.");
    assert.equal((yield* restarted.get(message.id))?.status, "answered");
    assert.equal(yield* restarted.exchangeMessageCount(message.exchangeId), 2);
  }).pipe(Effect.provide(test.layer));
});

it.effect("shows send_to_bot only in a bot's thread", () =>
  Effect.gen(function* () {
    const annotations: Context.Context<never> = BotMailToolkit.tools.send_to_bot.annotations;
    assert.strictEqual(
      Context.getOrUndefined(annotations, McpSchema.EnabledWhen),
      McpInvocationContext.hiddenUnlessBotThread,
    );
    const scope = (capabilities: ReadonlyArray<McpInvocationContext.McpCapability>) => ({
      environmentId: "local" as never,
      requestNamespace: "test",
      thread: {
        threadId: arthurThread,
        providerSessionId: "session",
        providerInstanceId: claude,
      },
      client: undefined,
      capabilities: new Set(capabilities),
      issuedAt: 1,
    });
    const visible = (capabilities: ReadonlyArray<McpInvocationContext.McpCapability>) =>
      Effect.sync(McpInvocationContext.hiddenUnlessBotThread).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope(capabilities)),
      );
    assert.isFalse(yield* visible(["orchestration"]));
    assert.isTrue(yield* visible(["orchestration", "bot-memory"]));
  }),
);

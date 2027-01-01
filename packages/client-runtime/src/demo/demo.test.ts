import {
  BotId,
  CommandId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  RuntimeRequestId,
  ThreadId,
  WS_METHODS,
} from "@yunoo/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { DEMO_ENVIRONMENT_ID } from "./environment.ts";
import {
  DEMO_REPLY_DELAY_MS,
  type DemoState,
  demoInboxList,
  demoShellSnapshot,
  demoThreadProjection,
  initialDemoState,
  launchDemoTask,
  mergeDemoPullRequest,
  plainPreview,
  respondToDemoRequest,
} from "./scenario.ts";
import * as DemoService from "./service.ts";
import * as DemoSession from "./session.ts";

const NOW = Date.UTC(2026, 11, 21, 10, 0, 0);
const QUESTION_THREAD = "demo-thread-flaky-login";
const APPROVAL_THREAD = "demo-thread-orders-pagination";

const assistantTexts = (state: DemoState, threadId: string) =>
  demoThreadProjection(state, threadId)!.messages.flatMap((message) =>
    message.role === "assistant" ? [message.text] : [],
  );

const shellThread = (state: DemoState, threadId: string) =>
  demoShellSnapshot(state).threads.find((thread) => thread.id === threadId)!;

describe("demo scenario", () => {
  it("opens with six bots, a question, an approval and a ready pull request", () => {
    const state = initialDemoState("en", NOW);
    const inbox = demoInboxList(state);
    expect(state.content.bots).toHaveLength(6);
    expect(inbox.items.map((item) => item.kind).toSorted()).toEqual([
      "approval",
      "pr-ready",
      "question",
    ]);
    expect(inbox.badgeCount).toBe(3);
    expect(shellThread(state, QUESTION_THREAD).status).toBe("waiting");
    expect(shellThread(state, QUESTION_THREAD).pendingRuntimeRequest?.kind).toBe("user_input");
  });

  it("speaks French with French content", () => {
    const state = initialDemoState("fr", NOW);
    expect(state.content.environmentLabel).toBe("Démo");
    expect(shellThread(state, QUESTION_THREAD).title).toBe("Test de connexion instable");
  });

  it("answers a question with the reply of the chosen option", () => {
    const state = initialDemoState("en", NOW);
    const answered = respondToDemoRequest(
      state,
      {
        threadId: QUESTION_THREAD,
        requestId: `${QUESTION_THREAD}:request`,
        answer: "Fix the test",
      },
      NOW,
    );
    expect(demoInboxList(answered.state).badgeCount).toBe(2);
    expect(shellThread(answered.state, QUESTION_THREAD).status).toBe("running");
    const replied = answered.followUp!(answered.state, NOW + DEMO_REPLY_DELAY_MS);
    expect(shellThread(replied, QUESTION_THREAD).status).toBe("completed");
    expect(assistantTexts(replied, QUESTION_THREAD).at(-1)).toMatch(/^The test now waits/);
    expect(
      demoThreadProjection(replied, QUESTION_THREAD)!.runtimeRequests.map(
        (request) => request.status,
      ),
    ).toEqual(["resolved"]);
  });

  it("runs the command once approved, and only says so once declined", () => {
    const state = initialDemoState("en", NOW);
    const request = { threadId: APPROVAL_THREAD, requestId: `${APPROVAL_THREAD}:request` };
    const approved = respondToDemoRequest(state, { ...request, decision: "accept" }, NOW);
    const afterApproval = approved.followUp!(approved.state, NOW + DEMO_REPLY_DELAY_MS);
    const items = demoThreadProjection(afterApproval, APPROVAL_THREAD)!.turnItems;
    expect(items.at(-2)?.type).toBe("command_execution");
    expect(assistantTexts(afterApproval, APPROVAL_THREAD).at(-1)).toMatch(/^Migration applied/);
    expect(
      demoInboxList(afterApproval).items.find((item) => item.kind === "approval")?.outcome,
    ).toBe("approved");

    const declined = respondToDemoRequest(state, { ...request, decision: "decline" }, NOW);
    const afterDecline = declined.followUp!(declined.state, NOW + DEMO_REPLY_DELAY_MS);
    expect(demoThreadProjection(afterDecline, APPROVAL_THREAD)!.turnItems.at(-1)?.type).toBe(
      "assistant_message",
    );
    expect(assistantTexts(afterDecline, APPROVAL_THREAD).at(-1)).toMatch(
      /won't touch the database/,
    );
  });

  it("ignores a second answer to the same request", () => {
    const state = initialDemoState("en", NOW);
    const request = { threadId: APPROVAL_THREAD, requestId: `${APPROVAL_THREAD}:request` };
    const once = respondToDemoRequest(state, { ...request, decision: "accept" }, NOW).state;
    const twice = respondToDemoRequest(once, { ...request, decision: "decline" }, NOW);
    expect(twice.state).toBe(once);
    expect(twice.followUp).toBeUndefined();
  });

  it("starts a new task for a bot and answers it in the bot's name", () => {
    const state = initialDemoState("en", NOW);
    const launched = launchDemoTask(
      state,
      {
        threadId: "demo-thread-new",
        botId: "plume",
        projectId: "demo-storefront",
        title: "Document coupons",
        text: "Document the coupon codes for the help center.",
      },
      NOW,
    );
    expect(shellThread(launched.state, "demo-thread-new").botId).toBe("plume");
    const replied = launched.followUp!(launched.state, NOW + DEMO_REPLY_DELAY_MS);
    expect(assistantTexts(replied, "demo-thread-new")[0]).toContain("Plume stops here");
  });

  it("previews a message as one line of plain text", () => {
    expect(plainPreview("## Notes\n\n- **Fixed**: the `login` loop\n```ts\nx()\n```\nDone.")).toBe(
      "Notes Fixed: the login loop Done.",
    );
  });

  it("closes the ready pull request once merged", () => {
    const state = initialDemoState("en", NOW);
    const merged = mergeDemoPullRequest(state, "demo-thread-dark-mode", NOW);
    expect(demoInboxList(merged).badgeCount).toBe(2);
  });

  it("links its pull requests to an address that never resolves", () => {
    const urls = demoInboxList(initialDemoState("en", NOW)).items.flatMap((item) =>
      item.kind === "pr-ready" ? [item.pullRequest.url, item.ticket?.url ?? ""] : [],
    );
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(new URL(url).hostname).toMatch(/\.invalid$/);
  });
});

const layerDemo = DemoService.layer.pipe(
  Layer.provide(Layer.succeed(DemoService.DemoContentLocale, () => "en" as const)),
);

describe("demo session", () => {
  it.effect("serves the screens' RPCs and answers a message after a pause", () =>
    Effect.gen(function* () {
      const demo = yield* DemoService.DemoEnvironment;
      const store = yield* demo.store;
      const session = yield* DemoSession.makeDemoSession(store, {
        environmentId: DEMO_ENVIRONMENT_ID,
        label: "Demo",
      });
      expect((yield* session.initialConfig).environment.environmentId).toBe(DEMO_ENVIRONMENT_ID);

      const shell = yield* session.client[ORCHESTRATION_V2_WS_METHODS.subscribeShell]({}).pipe(
        Stream.take(1),
        Stream.runCollect,
      );
      expect(shell[0]?.kind === "snapshot" ? shell[0].snapshot.threads : []).toHaveLength(12);
      expect((yield* session.client[WS_METHODS.inboxList]({})).badgeCount).toBe(3);

      // A tap on a bot opens its main chat, which the bot's list names and the shell lists.
      const { threadId: mainThreadId } = yield* session.client[WS_METHODS.botsOpenMainThread]({
        id: BotId.make("pixel"),
      });
      const { bots } = yield* session.client[WS_METHODS.botsList]({});
      expect(bots.find((bot) => bot.id === "pixel")?.mainThreadId).toBe(mainThreadId);
      expect(
        (yield* session.client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
          threadId: mainThreadId,
        })).messages[0]?.text,
      ).toContain("Pixel");

      const threadId = ThreadId.make("demo-thread-release-notes");
      yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
        type: "message.dispatch",
        commandId: CommandId.make("command-1"),
        createdBy: "user",
        creationSource: "mobile",
        threadId,
        messageId: MessageId.make("message-1"),
        text: "Add it to the changelog.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
        type: "runtime-request.respond",
        commandId: CommandId.make("command-2"),
        threadId: ThreadId.make(QUESTION_THREAD),
        requestId: RuntimeRequestId.make(`${QUESTION_THREAD}:request`),
        answers: { choice: "Fix the app" },
      });
      expect((yield* session.client[WS_METHODS.inboxList]({})).badgeCount).toBe(2);

      yield* TestClock.adjust(DEMO_REPLY_DELAY_MS);
      const projection = yield* session.client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
        threadId,
      });
      expect(projection.messages.at(-1)?.text).toContain("Noted");
    }).pipe(Effect.provide(layerDemo)),
  );

  it.effect("fails the RPCs it does not serve", () =>
    Effect.gen(function* () {
      const demo = yield* DemoService.DemoEnvironment;
      const session = yield* DemoSession.makeDemoSession(yield* demo.store, {
        environmentId: DEMO_ENVIRONMENT_ID,
        label: "Demo",
      });
      const exit = yield* session.client[WS_METHODS.peerLinksList]({}).pipe(Effect.exit);
      expect(Exit.isFailure(exit)).toBe(true);
    }).pipe(Effect.provide(layerDemo)),
  );

  it.effect("starts the scenario over once reset, as after a removal", () =>
    Effect.gen(function* () {
      const demo = yield* DemoService.DemoEnvironment;
      const first = yield* demo.store;
      yield* first.apply((state, now) => ({
        state: mergeDemoPullRequest(state, "demo-thread-dark-mode", now),
      }));
      expect(demoInboxList(yield* SubscriptionRef.get(first.state)).badgeCount).toBe(2);
      expect(yield* demo.store).toBe(first);

      yield* demo.reset;
      const second = yield* demo.store;
      expect(second).not.toBe(first);
      expect(demoInboxList(yield* SubscriptionRef.get(second.state)).badgeCount).toBe(3);
    }).pipe(Effect.provide(layerDemo)),
  );
});

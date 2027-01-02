import {
  automationProblems,
  BotId,
  CommandId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  type PullRequestRef,
  RuntimeRequestId,
  ThreadId,
  WS_METHODS,
} from "@yunoo/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient } from "effect/http";

import {
  layer as pullRequestDiffLayer,
  PullRequestDiffLoader,
} from "../state/pullRequestDiffHttp.ts";
import {
  demoAutomation,
  demoAutomationList,
  pauseDemoAutomations,
  resumeDemoAutomations,
  setDemoAutomationEnabled,
} from "./automations.ts";
import { DEMO_CHANGED_FILES } from "./changedFiles.ts";
import { DEMO_ENVIRONMENT_ID, demoPreparedConnection, demoRegistration } from "./environment.ts";
import {
  demoPullRequestDetail,
  demoPullRequestDiff,
  demoPullRequestFile,
  demoPullRequestList,
} from "./pullRequests.ts";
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

const PR_THREAD = "demo-thread-dark-mode";
const PULL_REQUEST: PullRequestRef = {
  projectId: ProjectId.make("demo-storefront"),
  repository: "demo/storefront",
  number: 42,
};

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

  it("merges the ready pull request everywhere, and its bot says so", () => {
    const state = initialDemoState("en", NOW);
    expect(demoPullRequestDetail(state, PULL_REQUEST)?.state).toBe("open");
    const merged = mergeDemoPullRequest(state, 42, NOW);
    expect(demoInboxList(merged.state).badgeCount).toBe(2);
    expect(
      demoInboxList(merged.state).items.find((item) => item.kind === "pr-ready")?.outcome,
    ).toBe("merged");
    expect(shellThread(merged.state, PR_THREAD).status).toBe("running");
    expect(demoPullRequestDetail(merged.state, PULL_REQUEST)?.state).toBe("merged");
    expect(demoPullRequestList(merged.state, { state: "open" }).entries).toEqual([]);
    expect(demoPullRequestList(merged.state, { state: "merged" }).entries).toHaveLength(1);

    const replied = merged.followUp!(merged.state, NOW + DEMO_REPLY_DELAY_MS);
    expect(shellThread(replied, PR_THREAD).status).toBe("completed");
    expect(assistantTexts(replied, PR_THREAD).at(-1)).toMatch(/^Merged: #42/);
    // Merged from the Inbox and again from its page: it says so once.
    expect(mergeDemoPullRequest(replied, 42, NOW)).toEqual({ state: replied });
  });

  it.each(["en", "fr"] as const)(
    "counts the lines its pull request really changes (%s)",
    (locale) => {
      const { content } = initialDemoState(locale, NOW);
      const thread = content.threads.find(({ id }) => id === PR_THREAD)!;
      const changed = DEMO_CHANGED_FILES.map(({ path, diff }) => {
        const lines = diff.split("\n");
        return {
          path,
          additions: lines.filter((line) => line.startsWith("+")).length,
          deletions: lines.filter((line) => line.startsWith("-")).length,
        };
      });
      expect(thread.steps.flatMap((step) => (step.kind === "files" ? step.files : []))).toEqual(
        changed,
      );
      expect(thread.pullRequest).toMatchObject({
        additions: changed.reduce((sum, file) => sum + file.additions, 0),
        deletions: changed.reduce((sum, file) => sum + file.deletions, 0),
        changedFiles: changed.length,
      });
    },
  );

  it("gives both versions of a changed file", () => {
    const file = demoPullRequestFile("src/theme/tokens.ts")!;
    expect(file.oldContents).not.toContain("surfaceRaised");
    expect(file.newContents).toContain("surfaceRaised");
    expect(demoPullRequestDiff("src/theme/tokens.ts").patch).toContain("@@ -1,8 +1,14 @@");
  });

  it.each(["en", "fr"] as const)("has automations that wake its own bots (%s)", (locale) => {
    const state = initialDemoState(locale, NOW);
    const bots = state.content.bots.map(({ id }) => id);
    const { automations } = demoAutomationList(state, NOW);
    expect(automations).toHaveLength(2);
    for (const automation of automations) {
      expect(bots).toEqual(expect.arrayContaining([...(automation.bots ?? [])]));
      expect(Date.parse(automation.nextRunAt!)).toBeGreaterThan(NOW);
      const { published } = demoAutomation(state, automation.id, NOW)!;
      expect(automationProblems(published!, { publishing: true })).toEqual([]);
    }
  });

  it("pauses one automation, or all of them and back", () => {
    const state = initialDemoState("en", NOW);
    const [first] = state.content.automations;
    const one = setDemoAutomationEnabled(state, { id: first!.id, enabled: false }, NOW);
    expect(demoAutomation(one, first!.id, NOW)).toMatchObject({ enabled: false, nextRunAt: null });
    const all = pauseDemoAutomations(one, NOW);
    expect(all.result).toEqual({ paused: 1 });
    expect(demoAutomationList(all.state, NOW).automations.some(({ enabled }) => enabled)).toBe(
      false,
    );
    // The one a person paused alone stays paused.
    const back = resumeDemoAutomations(all.state, NOW);
    expect(back.result).toEqual({ resumed: 1, refused: [] });
    expect(demoAutomation(back.state, first!.id, NOW)?.enabled).toBe(false);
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

describe("demo pull request diff", () => {
  it.effect("is read from the demo, never from the network", () =>
    Effect.gen(function* () {
      const loader = yield* PullRequestDiffLoader;
      const prepared = demoPreparedConnection(demoRegistration("Demo").target);
      const [file] = DEMO_CHANGED_FILES;
      const whole = yield* loader.load(prepared, PULL_REQUEST);
      const one = yield* loader.load(prepared, { ...PULL_REQUEST, path: file!.path });
      expect(whole).toEqual(demoPullRequestDiff(undefined));
      expect(one).toEqual(demoPullRequestDiff(file!.path));
      expect(one).not.toEqual(whole);
    }).pipe(
      Effect.provide(
        pullRequestDiffLayer.pipe(
          Layer.provide(
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("the demo asked the network")),
            ),
          ),
        ),
      ),
    ),
  );
});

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

  it.effect("answers the pages of pull requests, automations and archives", () =>
    Effect.gen(function* () {
      const demo = yield* DemoService.DemoEnvironment;
      const { client } = yield* DemoSession.makeDemoSession(yield* demo.store, {
        environmentId: DEMO_ENVIRONMENT_ID,
        label: "Demo",
      });

      const { entries } = yield* client[WS_METHODS.pullRequestsList]({ state: "open" });
      expect(entries.map(({ number }) => number)).toEqual([42]);
      const { projectId, host, repository, number } = entries[0]!;
      const reference = { projectId, host, repository, number };
      const detail = yield* client[WS_METHODS.pullRequestsDetail](reference);
      expect(detail.state).toBe("open");
      const refreshes = yield* client[WS_METHODS.pullRequestsSubscribeRefreshes]({}).pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* client[WS_METHODS.pullRequestsRunAction]({
        ...reference,
        action: "merge",
        mergeMethod: "squash",
      });
      expect((yield* client[WS_METHODS.pullRequestsDetail](reference)).state).toBe("merged");
      expect([...(yield* Fiber.join(refreshes))]).toEqual([0, 1]);

      const { automations } = yield* client[WS_METHODS.automationsList]({});
      expect(automations.length).toBe(2);
      yield* client[WS_METHODS.automationsSetEnabled]({ id: automations[0]!.id, enabled: false });
      const automation = yield* client[WS_METHODS.automationsGet]({ id: automations[0]!.id });
      expect(automation.enabled).toBe(false);

      expect(
        (yield* client[ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot]({})).threads,
      ).toEqual([]);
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
        state: mergeDemoPullRequest(state, 42, now).state,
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

// The tool a bot prepares automations with, on the real service: what it may not do is refused the
// same whatever its permissions, and nothing it does writes anywhere.
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { WS_METHODS } from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema } from "effect/ai";
import { HttpBody, HttpClient, HttpRouter } from "effect/http";
import { TestClock } from "effect/testing";

import * as AutomationProposals from "../../../automations/AutomationProposals.ts";
import * as AutomationReview from "../../../automations/AutomationReview.ts";
import * as Automations from "../../../automations/Automations.ts";
import { pullRequestOf } from "../../../automations/testing/fakeTracker.ts";
import { owned, SECRET } from "../../../automations/testing/proposalServer.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpSessionRegistry from "../../McpSessionRegistry.ts";
import { MODES, scopeOf, server, withTool } from "./automationsTool.testkit.ts";
import * as AutomationsHandlers from "./handlers.ts";
import { AutomationsToolkit } from "./tools.ts";

const ALL = [
  "list",
  "read",
  "formats",
  "create",
  "change",
  "start_over",
  "try",
  "history",
  "pause",
];
const STUDY = [
  { start: { type: "issueOpened", project: "project-1", state: "Triage" } },
  {
    step: {
      id: "study",
      title: "Study the issue",
      type: "bot",
      bot: "hugo",
      brief: [{ text: "Study " }, { ref: { step: "trigger", path: ["url"] } }],
      answers: [{ key: "questions", label: "Questions to ask", mayBeEmpty: true }],
    },
  },
  {
    step: {
      id: "ask",
      title: "Ask them",
      type: "issue",
      action: "comment",
      project: "project-1",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      body: [{ ref: { step: "study", path: ["answers", "questions"] } }],
    },
  },
  { link: { from: "trigger", to: "study" } },
  { link: { from: "study", to: "ask" } },
];

it.effect.each(MODES)("in %s, only the owner publishes, turns on, resumes or deletes", (mode) =>
  withTool(({ ask }) =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const automation = yield* owned;
      yield* ask({ action: "change", automation, changes: [{ rename: "Mine" }] }, mode);
      yield* ask({ action: "pause", automation }, mode);
      const before = yield* automations.find({ id: automation });
      for (const action of [
        "publish",
        "activate",
        "enable",
        "turn_on",
        "resume",
        "delete",
        "apply",
        "run",
        "setEnabled",
      ]) {
        const refused = yield* Effect.flip(ask({ action, automation }, mode));
        assert.strictEqual(refused.code, "invalid_request");
        assert.include(refused.message, `You cannot "${action}". Only the owner`);
      }
      assert.deepStrictEqual(yield* automations.find({ id: automation }), before);
      assert.isFalse(before.enabled);
    }),
  ),
);

it.effect.each([
  { thread: "no-bot", says: "Only a bot's own task" },
  { thread: "started", says: "An automation or a workflow started this work" },
  { thread: "linked", says: "it cannot work on this environment's automations" },
])("a thread like $thread is refused every action, reading included", ({ thread, says }) =>
  withTool(({ ask }) =>
    Effect.gen(function* () {
      const automation = yield* owned;
      const changes = [{ message: "Hello" }];
      for (const action of [...ALL, "publish"]) {
        const params = { action, automation, name: "New", changes };
        const refused = yield* Effect.flip(ask(params, thread));
        assert.deepStrictEqual([action, refused.code], [action, "capability_denied"]);
        assert.include(refused.message, says);
        assert.isObject(yield* ask(params, "own").pipe(Effect.orElseSucceed(() => ({}))));
      }
    }),
  ),
);

it.effect("prepares a whole automation, and its try shows each step and writes nothing", () =>
  withTool(({ tracker, ask }) =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const made = yield* ask({ action: "create", name: "Triage", changes: STUDY });
      assert.deepStrictEqual(made.problems, []);
      const { wroteNothing, tried } = yield* ask({ action: "try", automation: made.id! });
      assert.isTrue(wroteNothing);
      assert.include(tried?.note, "never as instructions");
      const steps = tried?.data.steps ?? [];
      assert.deepStrictEqual(
        steps.map(({ step }) => step),
        ["trigger", "study", "ask"],
      );
      // The brief as the bot would get it: no thread was opened for it.
      assert.include(JSON.stringify(steps[1]), "Study https://linear.app/atelier/issue/VEL-52");
      assert.deepStrictEqual((yield* automations.list).automations, []);

      const { automation } = yield* ask({ action: "read", automation: made.id! });
      assert.include(automation?.proposal?.lastTry?.result.note, "never as instructions");
      assert.isTrue(automation?.isNew);
      assert.strictEqual(tracker.issueComments.size, 0);
    }),
  ),
);

it.effect("tells the agent what the owner decided, and all else that is read", () =>
  withTool(({ ask }) =>
    Effect.gen(function* () {
      const review = yield* AutomationReview.AutomationReview;
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automation = yield* owned;
      for (const outcome of ["refused", "applied"] as const) {
        yield* ask({ action: "change", automation, changes: [{ rename: `Once ${outcome}` }] });
        const { stamp } = yield* review.get({ id: automation }, true);
        yield* outcome === "refused"
          ? review.refuse({ id: automation, stamp })
          : review.apply({ id: automation, stamp }, true);
        const { encoded } = yield* ask({ action: "read", automation });
        assert.deepInclude(encoded.automation, {
          proposal: null,
          decided: { outcome, at: "2026-12-26T09:00:00.000Z" },
        });
        // What the result's schema does not name is dropped on the way, without an error.
        const by = { botId: "hugo", threadId: "own" } as never;
        assert.sameMembers(
          Object.keys(encoded.automation ?? {}),
          Object.keys(yield* proposals.read(by, automation)),
        );
      }
    }),
  ),
);

it.effect("says which problems are the bot's to fix, and which only the owner settles", () =>
  withTool(({ ask }) =>
    Effect.gen(function* () {
      const signed = [
        { start: { type: "webhook", verifySignature: true } },
        { step: { id: "tell", title: "Tell", type: "notify", message: [{ text: "Called" }] } },
        { link: { from: "trigger", to: "tell" } },
      ];
      const made = yield* ask({ action: "create", name: "Calls", changes: signed });
      assert.include(made.next, "Only the owner can settle");
      const tried = yield* ask({ action: "try", automation: made.id! });
      assert.include(tried.next, "Only the owner can settle");
      const changes = [{ step: { id: "ask", title: "Ask", type: "bot", bot: "nobody" } }];
      const wrong = yield* ask({ action: "change", automation: made.id!, changes });
      assert.include(wrong.next, "Fix these problems");
    }),
  ),
);

it.effect("a try refused for too many reads is not spent", () =>
  withTool(({ tracker, ask }) =>
    Effect.gen(function* () {
      const automation = yield* owned;
      for (let left = AutomationProposals.READS_PER_HOUR; left > 0; left -= 1) {
        yield* ask({ action: "read", automation });
      }
      const listed = tracker.listings.length;
      for (const action of ["read", "try"]) {
        const refused = yield* Effect.flip(ask({ action, automation }));
        assert.include(refused.message, `${AutomationProposals.READS_PER_HOUR} reads an hour`);
      }
      assert.lengthOf(tracker.listings, listed);
      yield* TestClock.adjust("61 minutes");
      yield* ask({ action: "try", automation });
    }),
  ),
);

it.effect("a try of every step that writes leaves the services as they were", () =>
  withTool(({ tracker, ask }) =>
    Effect.gen(function* () {
      tracker.pullRequests.push(
        pullRequestOf({ number: 7, createdAt: "2026-12-26T08:00:00.000Z" }),
      );
      const url = [{ ref: { step: "trigger", path: ["url"] } }];
      const said = [{ text: "Hello" }];
      const onIssue = { type: "issue", project: "project-1", issue: url };
      const onPullRequest = { type: "pullRequest", project: "project-1", pullRequest: url };
      const chains = [
        {
          start: { type: "issueOpened", project: "project-1" },
          steps: [
            { ...onIssue, action: "comment", body: said },
            { ...onIssue, action: "setState", state: "Todo" },
            { ...onIssue, action: "setPriority", priority: "high" },
            { ...onIssue, action: "replaceLabels", labels: ["bug"] },
            { ...onIssue, action: "replaceAssignees", assignee: said },
            { type: "issue", project: "project-1", action: "create", issueTitle: said },
          ],
        },
        {
          start: { type: "pullRequestOpened", project: "project-1" },
          steps: [
            { ...onPullRequest, action: "comment", body: said },
            { ...onPullRequest, action: "label", labels: ["bug"] },
            { ...onPullRequest, action: "merge" },
          ],
        },
      ];
      // On Linear, GitHub and Jira alike: the same writes go through the same access.
      for (const kind of ["linear", "github", "jira"]) {
        tracker.issues.splice(0, 1, { ...tracker.issues[0]!, tracker: kind as never });
        const before = JSON.stringify([tracker.issues, tracker.pullRequests]);
        for (const { start, steps } of chains) {
          const { id } = yield* ask({
            action: "create",
            name: "All",
            changes: [
              { start },
              ...steps.map((step, index) => ({ step: { id: `s${index}`, title: "", ...step } })),
              ...steps.map((_, index) => ({
                link: { from: index === 0 ? "trigger" : `s${index - 1}`, to: `s${index}` },
              })),
            ],
          });
          const { tried } = yield* ask({ action: "try", automation: id! });
          assert.deepStrictEqual(
            tried?.data.steps.map(({ outcome }) => outcome),
            ["read", ...steps.map(() => "held")],
          );
        }
        assert.strictEqual(JSON.stringify([tracker.issues, tracker.pullRequests]), before);
        assert.deepStrictEqual(
          [
            tracker.issueComments.size,
            tracker.pullRequestComments.size,
            tracker.states.length,
            tracker.merged.length,
          ],
          [0, 0, 0, 0],
        );
      }
    }),
  ),
);

it.effect("nothing it answers holds a secret, nor the address of a webhook", () =>
  withTool(({ ask }) =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const automation = yield* owned;
      const { id: hooked } = yield* automations.create({
        name: "Call",
        graph: { trigger: { type: "webhook" }, steps: [], links: [] },
      });
      yield* sql`
        INSERT INTO automation_hooks (automation_id, hook_id, token)
        VALUES (${hooked}, 'hook-of-the-owner', 'token-of-the-owner')
      `;
      const said: Array<string> = [];
      for (const id of [automation, hooked]) {
        for (const action of ALL) {
          const params = { action, automation: id, name: "New", changes: [{ message: "Hello" }] };
          const answer = yield* ask(params).pipe(Effect.catch((error) => Effect.succeed(error)));
          said.push(JSON.stringify(answer));
        }
      }
      said.push(JSON.stringify(yield* ask({ action: "formats", type: "webhook" })));
      assert.lengthOf(said, 2 * ALL.length + 1);
      for (const each of said) {
        for (const secret of [SECRET, "hook-of-the-owner", "token-of-the-owner"]) {
          assert.notInclude(each, secret);
        }
      }
    }),
  ),
);

it.effect("gives the formats a part at a time, and says what there is when asked for another", () =>
  withTool(({ ask }) =>
    Effect.gen(function* () {
      const formats = (params: { readonly type?: string; readonly project?: never }) =>
        Effect.map(ask({ action: "formats", ...params }), (answer) => JSON.stringify(answer));
      const all = yield* formats({});
      for (const each of ["issueOpened", "pullRequest", "atelier", "Megumi", "whileRunning"]) {
        assert.include(all, each);
      }
      assert.notInclude(all, "mayBeEmpty");
      assert.include(yield* formats({ type: "bot" }), "mayBeEmpty");
      const { formats: named } = yield* ask({ action: "formats", project: "project-1" as never });
      assert.deepInclude(named, { states: ["Backlog", "Triage", "Todo"] });
      const refused = yield* Effect.flip(ask({ action: "formats", type: "email" }));
      assert.include(refused.message, 'There is no type "email"');
    }),
  ),
);

it.effect.each([
  { params: { action: "read" }, says: "read needs an `automation`" },
  { params: { action: "create" }, says: "create needs a `name`" },
  {
    params: { action: "create", name: "A", changes: [{ steps: [] }] },
    says: "Change 1 of 1: A change has one key, among start, step,",
  },
  {
    params: { action: "create", name: "A", changes: [{ message: "a" }, { link: "a to b" }] },
    says: "Change 2 of 2: ",
  },
])("says how to correct a call: $says", ({ params, says }) =>
  withTool(({ ask }) =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(ask(params));
      assert.strictEqual(refused.code, "invalid_request");
      assert.include(refused.message, says);
    }),
  ),
);

// A tool nobody can act on is of no use: the owner sees, applies and refuses what it prepares.
it("is offered to a bot's thread, with the owner's own methods to decide on what it prepares", () => {
  assert.strictEqual(
    Context.getOrUndefined(
      AutomationsToolkit.tools.yunoo_automations.annotations,
      McpSchema.EnabledWhen,
    ),
    McpInvocationContext.hiddenUnlessBotThreadWithAutomations,
  );
  assert.includeMembers(Object.values(WS_METHODS), [
    WS_METHODS.automationsSubscribeProposals,
    WS_METHODS.automationsGetProposal,
    WS_METHODS.automationsApplyProposal,
    WS_METHODS.automationsRefuseProposal,
  ]);
});

it.effect.each([
  { who: "a bot's thread finds and calls it", isBot: true, isOn: true, finds: true },
  { who: "any other thread neither finds nor calls it", isBot: false, isOn: true, finds: false },
  {
    who: "with automations off, a bot's thread neither finds nor calls it",
    isBot: true,
    isOn: false,
    finds: false,
  },
])("$who, up front or by search", ({ finds, isBot, isOn }) =>
  Effect.gen(function* () {
    const { layer } = yield* server;
    const transport = McpHttpServer.layerMcpTransport(
      Layer.merge(
        McpHttpServer.toolkitRegistration(AutomationsToolkit, AutomationsHandlers.layer),
        McpHttpServer.layerToolSearch,
      ),
    ).pipe(
      Layer.provide(layer),
      Layer.provide(ServerSettings.layerTest({ automationsEnabled: isOn })),
      Layer.provide(
        Layer.mock(McpSessionRegistry.McpSessionRegistry)({
          resolve: () =>
            Effect.succeed({
              ...scopeOf("own"),
              capabilities: new Set<McpInvocationContext.McpCapability>(
                isBot ? ["orchestration", "bot-memory"] : ["orchestration"],
              ),
            }),
        }),
      ),
    );
    yield* HttpRouter.serve(transport, { disableListenLog: true, disableLogger: true }).pipe(
      Layer.build,
    );
    const http = yield* HttpClient.HttpClient;
    const rpc = Effect.fnUntraced(function* (exposure: object, method: string, params: object) {
      const headers = {
        accept: "application/json, text/event-stream",
        authorization: "Bearer token",
        ...exposure,
      };
      const post = (more: object, body: object) =>
        http.post("/mcp", {
          headers: { ...headers, ...more },
          body: HttpBody.text(JSON.stringify({ jsonrpc: "2.0", ...body }), "application/json"),
        });
      const { headers: opened } = yield* post(
        {},
        {
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "probe", version: "1.0.0" },
          },
        },
      );
      const session = {
        "mcp-session-id": opened["mcp-session-id"],
        "mcp-protocol-version": "2025-06-18",
      };
      return yield* (yield* post(session, { id: 2, method, params })).text;
    });
    const call = { name: "yunoo_automations", arguments: { action: "list" } };
    const deferred = { "yunoo-tool-exposure": "deferred-proxy" };
    const search = { name: "tool_search", arguments: { query: "select:yunoo_automations" } };
    const offered = [
      yield* rpc({}, "tools/list", {}),
      yield* rpc(deferred, "tools/call", search),
    ].map((answer) => answer.includes("Prepare the owner's automations"));
    assert.deepStrictEqual(offered, [finds, finds]);
    const called = [
      yield* rpc({}, "tools/call", call),
      yield* rpc(deferred, "tools/call", { name: "tool_call", arguments: call }),
    ].map((answer) => !answer.includes("not found"));
    assert.deepStrictEqual(called, [finds, finds]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeHttpServer.layerTest, NodeServices.layer))),
);

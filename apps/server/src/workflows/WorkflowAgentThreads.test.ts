import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  NodeId,
  type OrchestrationV2RuntimeRequest,
  RuntimeRequestId,
  type BotDetails,
  BotNotFoundError,
  BotId,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Bots from "../bots/Bots.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadIssueService from "../orchestration-v2/ThreadIssueService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkflowAgentThreads from "./WorkflowAgentThreads.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import { WorkflowForge, unavailable as unavailableForge } from "./WorkflowForge.ts";

const shop = ProjectId.make("project:shop");
const claude: ServerProvider = {
  instanceId: ProviderInstanceId.make("claude"),
  driver: ProviderDriverKind.make("claudeAgent"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-24T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [],
};

/** One bot with `permissions`, and the threads launched for it. */
const setup = (permissions: RuntimeMode, deletedOnLaunch = false) => {
  const bot: BotDetails = {
    id: BotId.make("hugo"),
    name: "Hugo",
    role: "Team lead",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [shop],
    model: { instanceId: ProviderInstanceId.make("claude"), model: "m" },
    effort: null,
    permissions,
    skills: [],
    mergesAlone: false,
    createdAt: "2026-12-24T00:00:00.000Z",
    updatedAt: "2026-12-24T00:00:00.000Z",
    instructions: "",
    folder: "/bots/hugo",
  };
  const launches: Array<ThreadLaunchService.ThreadLaunchInput> = [];
  const stopped: Array<string | undefined> = [];
  const layer = WorkflowAgentThreads.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({
          launch: (input) =>
            Effect.sync(() => {
              launches.push(input);
              return {
                threadId: input.threadId!,
                resumed: false,
                projection: {
                  runs: [{ id: "run-1", userMessageId: input.initialMessage?.messageId }],
                } as never,
              };
            }),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          interruptThread: (input) =>
            Effect.sync(() => {
              stopped.push(input.threadId);
              return { type: "no_active_run" } as const;
            }),
        }),
        Layer.mock(ThreadIssueService.ThreadIssueService)({}),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(PeerLinks.PeerLinks)({}),
        Layer.mock(PeerMcpClient.PeerMcpClient)({}),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([claude]) }),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("here")),
        }),
        Layer.mock(Bots.Bots)({
          get: (id) =>
            deletedOnLaunch && launches.length > 0
              ? Effect.fail(new BotNotFoundError({ id }))
              : Effect.succeed(bot),
        }),
        Layer.succeed(WorkflowForge, unavailableForge),
        ServerSettings.layerTest(),
        NodeCrypto.layer,
      ),
    ),
  );
  return { layer, launches, stopped, bot };
};

const start = (key: string, runtimeMode?: RuntimeMode, project?: string) =>
  Effect.flatMap(WorkflowAgents, (agents) =>
    agents.start({
      key,
      origin: { runId: "run", workflow: "automation", step: "study" },
      title: "Hugo studies the issue",
      prompt: "Study it.",
      outputSchema: undefined,
      model: undefined,
      project,
      environment: undefined,
      thread: undefined,
      bot: "hugo",
      ...(runtimeMode === undefined ? {} : { launch: { runtimeMode } }),
    }),
  );

it.effect("starts a bot's job as its own task, never with more than its permissions", () =>
  Effect.gen(function* () {
    const full = setup("full-access");
    yield* start("a").pipe(Effect.provide(full.layer));
    yield* start("b", "approval-required").pipe(Effect.provide(full.layer));
    assert.deepStrictEqual(
      full.launches.map((launch) => [launch.botId, launch.runtimeMode, launch.projectId]),
      [
        [BotId.make("hugo"), "full-access", shop],
        [BotId.make("hugo"), "approval-required", shop],
      ],
    );
    // A step may only take rights away: a supervised bot stays supervised.
    const supervised = setup("approval-required");
    yield* start("c", "full-access").pipe(Effect.provide(supervised.layer));
    assert.strictEqual(supervised.launches[0]?.runtimeMode, "approval-required");
    assert.strictEqual(supervised.launches[0]?.workspaceStrategy?.type, "worktree");
  }),
);

it.effect("sends a bot only to its own projects", () =>
  Effect.gen(function* () {
    const { layer, launches } = setup("full-access");
    const refused = yield* start("a", undefined, "project:bank").pipe(
      Effect.provide(layer),
      Effect.flip,
    );
    assert.include(refused.message, "Hugo does not work in this project");
    assert.lengthOf(launches, 0);
  }),
);

const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, 24, 9, minute));
const request = (
  id: string,
  kind: OrchestrationV2RuntimeRequest["kind"],
  opened: number,
  closed: number | null,
  status: OrchestrationV2RuntimeRequest["status"] = closed === null ? "pending" : "resolved",
): OrchestrationV2RuntimeRequest => ({
  id: RuntimeRequestId.make(id),
  nodeId: NodeId.make("node"),
  providerTurnId: null,
  nativeRequestRef: null,
  kind,
  status,
  responseCapability: { type: "message" },
  createdAt: at(opened),
  resolvedAt: closed === null ? null : at(closed),
});

it("counts two questions open together once, and says since when it waits", () => {
  const requests = [
    // 9:00 to 9:10 and 9:05 to 9:15 overlap: fifteen minutes, not twenty.
    request("a", "user_input", 0, 10),
    request("b", "user_input", 5, 15),
    // A tool call the app answers waits for nobody.
    request("c", "dynamic_tool_call", 20, 50),
    request("d", "user_input", 30, null),
  ];
  const asked = WorkflowAgentThreads.waitedFor(
    requests,
    DateTime.toEpochMillis(at(0)),
    DateTime.toEpochMillis(at(40)),
  );
  // At 9:40 the open one has waited ten minutes.
  assert.deepStrictEqual(asked, {
    waitedMs: 25 * 60_000,
    waitingSince: DateTime.toEpochMillis(at(30)),
  });
});

it("waits anew from the last answer or the latest question, when several overlap", () => {
  const waitingSince = (...requests: ReadonlyArray<OrchestrationV2RuntimeRequest>) => {
    const asked = WorkflowAgentThreads.waitedFor(
      requests,
      DateTime.toEpochMillis(at(0)),
      DateTime.toEpochMillis(at(50)),
    );
    assert.strictEqual(asked.waitedMs, 50 * 60_000, "the time it waited stays the whole of it");
    return asked.waitingSince;
  };
  const open = request("open", "user_input", 0, null);
  assert.strictEqual(
    waitingSince(open, request("answered", "user_input", 5, 20)),
    DateTime.toEpochMillis(at(20)),
  );
  assert.strictEqual(
    waitingSince(open, request("later", "user_input", 30, null)),
    DateTime.toEpochMillis(at(30)),
  );
  // One that ran out was answered by nobody.
  assert.strictEqual(
    waitingSince(open, request("expired", "user_input", 5, 20, "expired")),
    DateTime.toEpochMillis(at(0)),
  );
});

/** A thread of the bot in the project `/shop`, with the bot's own skills in its folder. */
const inShop = {
  cwd: "/shop",
  project: ["/shop"],
  own: new Map(
    ["research", "release"].map((name) => [name, [`/bots/hugo/skills/${name}/SKILL.md`]]),
  ),
};

it("counts a skill of the bot only when its file is opened, never when it is named", () => {
  const used = WorkflowAgentThreads.skillsUsed(
    [
      { tool: "Skill", input: { skill: "research" } },
      { tool: "Read", input: { file_path: "/bots/hugo/skills/research/SKILL.md" } },
      { command: "cat /bots/hugo/skills/release/SKILL.md" },
      // Named, not opened.
      { command: "grep -r todo /bots/hugo/skills/release/SKILL.md /src" },
      { tool: "Write", input: { file_path: "/bots/hugo/skills/release/SKILL.md" } },
      // Opened, but not one of the bot's skills.
      { tool: "Skill", input: { skill: "someone-else" } },
    ],
    ["research", "release"],
    inShop,
  );
  assert.deepStrictEqual(Object.fromEntries(used), { research: 2, release: 1 });
});

it.effect("stops a bot's thread when the bot is deleted while it starts", () =>
  Effect.gen(function* () {
    const { layer, launches, stopped } = setup("full-access", true);
    const refused = yield* start("a").pipe(Effect.provide(layer), Effect.flip);
    assert.include(refused.message, "Hugo was deleted, so its job stopped.");
    assert.lengthOf(launches, 1);
    assert.deepStrictEqual(
      stopped,
      launches.map((launch) => launch.threadId),
    );
  }),
);

it("counts a skill Codex reads through its shell wrapper", () => {
  const used = WorkflowAgentThreads.skillsUsed(
    [
      { command: `/bin/zsh -lc "cat /bots/hugo/skills/research/SKILL.md"` },
      { command: `/bin/zsh -lc 'head -n 80 /bots/hugo/skills/research/SKILL.md'` },
      { command: `/bin/zsh -lc "sed -n '1,200p' /bots/hugo/skills/release/SKILL.md"` },
      // Named in a search, not read.
      { command: `/bin/zsh -lc "rg -n todo /bots/hugo/skills/release/SKILL.md"` },
    ],
    ["research", "release"],
    inShop,
  );
  assert.deepStrictEqual(Object.fromEntries(used), { research: 2, release: 1 });
});

const read = (command: string, mine = ["research", "release"], places = inShop) =>
  Object.fromEntries(WorkflowAgentThreads.skillsUsed([{ command }], mine, places));

it.each([
  "cat ../bots/hugo/skills/research/SKILL.md",
  "cat /bots/hugo/skills/research/SKILL.md | head -n 40",
  "tail -n +1 /bots/hugo/skills/research/SKILL.md",
  "sed -n 1,200p /bots/hugo/skills/research/SKILL.md",
  "cd /bots/hugo/skills/research && cat SKILL.md",
  `cd "/bots/hugo/skills" && sed -n '1,200p' ./research/SKILL.md 2>/dev/null`,
  `/bin/bash -lc "cd /bots/hugo && cat skills/research/SKILL.md | sed -n '1,80p'"`,
  "pwd; cat ~/.yunoo/bots/hugo/skills/research/SKILL.md",
])("counts a skill read by %s", (command) => {
  assert.deepStrictEqual(read(command), { research: 1 });
});

it.each([
  "echo 'cat /bots/hugo/skills/research/SKILL.md'",
  "sed -i s/a/b/ /bots/hugo/skills/research/SKILL.md",
  "sed -n -i.bak 1p /bots/hugo/skills/research/SKILL.md",
  "cat /bots/hugo/skills/research/SKILL.md | wc -l",
  "cat /bots/hugo/skills/research/SKILL.md > /tmp/copy",
  "cat /tmp/new > /bots/hugo/skills/research/SKILL.md",
  "cat > notes <<EOF\ncat /bots/hugo/skills/research/SKILL.md\nEOF",
  "ls /bots/hugo/skills/research && cat README.md",
])("counts no skill for %s", (command) => {
  assert.deepStrictEqual(read(command), {});
});

it("tells the project's skill from the bot's own of that name", () => {
  assert.deepStrictEqual(read("cat .claude/skills/research/SKILL.md"), {});
  assert.deepStrictEqual(read("cd .claude/skills && cat research/SKILL.md"), {});
  assert.deepStrictEqual(
    Object.fromEntries(
      WorkflowAgentThreads.skillsUsed(
        [{ tool: "Read", input: { file_path: "/shop/.claude/skills/research/SKILL.md" } }],
        ["research"],
        inShop,
      ),
    ),
    {},
  );
  // Switched on for the bot, and found in the project alone: that is the one it has.
  assert.deepStrictEqual(read("cat .claude/skills/lint/SKILL.md", ["lint"]), { lint: 1 });
  // The bot's own folder inside the project's.
  assert.deepStrictEqual(
    read("cat /bots/hugo/skills/research/SKILL.md", ["research"], { ...inShop, project: ["/"] }),
    { research: 1 },
  );
});

it.effect("tells them apart by where the thread works and where the bot's skills are", () =>
  Effect.gen(function* () {
    const hugo = { ...setup("full-access").bot, skills: ["research", "lint"] };
    const usesOf = yield* WorkflowAgentThreads.makeUsesOf.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: () =>
              Effect.succeed({
                thread: { projectId: shop, worktreePath: "/worktrees/shop-1" },
                turnItems: [
                  "cat .claude/skills/research/SKILL.md",
                  "cat /shop/.claude/skills/research/SKILL.md",
                  "cat .claude/skills/lint/SKILL.md",
                ].map((input) => ({ type: "command_execution", input })),
              } as never),
          }),
          Layer.mock(ProjectService.ProjectService)({
            getById: () => Effect.succeedSome({ workspaceRoot: "/shop" } as never),
          }),
          Layer.mock(Bots.Bots)({
            get: () => Effect.succeed(hugo),
            skillLibrary: () =>
              Effect.succeed([
                {
                  name: "research",
                  description: "",
                  category: "other",
                  botIds: [hugo.id],
                  versions: [
                    {
                      path: "/bots/hugo/skills/research/SKILL.md",
                      source: "bot",
                      origin: "bot",
                      botId: hugo.id,
                    },
                  ],
                },
              ]),
          }),
        ),
      ),
    );
    const { used, unused } = yield* usesOf(ThreadId.make("thread"), "hugo");
    assert.deepStrictEqual(used, [{ kind: "skill", name: "lint", count: 1 }]);
    assert.deepStrictEqual(unused, [{ kind: "skill", name: "research" }]);
  }),
);

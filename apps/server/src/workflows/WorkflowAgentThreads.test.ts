import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  NodeId,
  type OrchestrationV2RuntimeRequest,
  RuntimeRequestId,
  type BotDetails,
  BotNotFoundError,
  BotId,
  BotSkillName,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadIssueService from "../orchestration-v2/ThreadIssueService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { filesShown } from "./shellFilesShown.ts";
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
  const sends: Array<ThreadManagementService.ThreadManagementSendInput> = [];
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
          getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
          sendToThread: (input) =>
            Effect.sync(() => {
              sends.push(input);
              return { run: { id: "run-2" } } as never;
            }),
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
  return { layer, launches, stopped, sends, bot };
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

it.effect("says on what it sends into a thread that a workflow sent it", () =>
  Effect.gen(function* () {
    const { layer, sends } = setup("full-access");
    yield* Effect.flatMap(WorkflowAgents, (agents) =>
      agents.start({
        key: "a",
        origin: { runId: "run", workflow: "automation", step: "again" },
        title: "Go on",
        prompt: "Go on.",
        outputSchema: undefined,
        model: undefined,
        project: undefined,
        environment: undefined,
        thread: "thread:hugo",
      }),
    ).pipe(Effect.provide(layer));
    assert.deepStrictEqual(
      sends.map(({ threadId, fromWorkflow }) => [threadId, fromWorkflow]),
      [[ThreadId.make("thread:hugo"), true]],
    );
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

it("a question left by a cut turn holds a thread up until its next turn, and no longer", () => {
  const left = request("left", "user_input", 10, null);
  const cut = { startedAt: at(0), completedAt: at(20) };
  const held = (...runs: Parameters<typeof WorkflowAgentThreads.requestsHolding>[1]) =>
    WorkflowAgentThreads.waitedFor(
      WorkflowAgentThreads.requestsHolding([left], runs),
      0,
      DateTime.toEpochMillis(at(50)),
    );
  const minutes = 60_000;
  assert.deepStrictEqual(held(cut), {
    waitedMs: 40 * minutes,
    waitingSince: DateTime.toEpochMillis(at(10)),
  });
  // Waited for until the restart cut its turn, and not while the run stood paused after it.
  assert.deepStrictEqual(held({ startedAt: at(40), completedAt: null }, cut), {
    waitedMs: 10 * minutes,
    waitingSince: null,
  });
  // One queued behind it has not started, so the question still holds.
  assert.isNotNull(held(cut, { startedAt: null, completedAt: null }).waitingSince);
});

/** A thread of the bot in the project `/shop`, given the bot's own skills. */
const inShop = {
  cwds: ["/shop"],
  given: new Map(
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

const read = (
  command: string,
  mine = ["research", "release"],
  places: WorkflowAgentThreads.SkillPlaces = inShop,
) => Object.fromEntries(WorkflowAgentThreads.skillsUsed([{ command }], mine, places));

it.each([
  "cat ../bots/hugo/skills/research/SKILL.md",
  "cat /bots/hugo/skills/research/SKILL.md | head -n 40",
  "tail -n +1 /bots/hugo/skills/research/SKILL.md",
  "sed -n 1,200p /bots/hugo/skills/research/SKILL.md",
  "cd /bots/hugo/skills/research && cat SKILL.md",
  `cd "/bots/hugo/skills" && sed -n '1,200p' ./research/SKILL.md 2>/dev/null`,
  `/bin/bash -lc "cd /bots/hugo && cat skills/research/SKILL.md | sed -n '1,80p'"`,
  `cat "$BOT_DIR/skills/research/SKILL.md"`,
  "false || cat /bots/hugo/skills/research/SKILL.md",
  "true && cat /bots/hugo/skills/research/SKILL.md # the rules",
  "false && ls || cat /bots/hugo/skills/research/SKILL.md",
  "( cd /bots/hugo/skills/research && cat SKILL.md )",
  "(cat /bots/hugo/skills/research/SKILL.md) | head -n 40",
  "(cd /tmp && ls); cat ../bots/hugo/skills/research/SKILL.md",
  "pushd /bots/hugo/skills && cat research/SKILL.md",
  "pushd /tmp && ls && popd && cat ../bots/hugo/skills/research/SKILL.md",
  "LC_ALL=C cat /bots/hugo/skills/research/SKILL.md",
  "env LC_ALL=C cat /bots/hugo/skills/research/SKILL.md",
  "if [ -f notes.md ]; then cat /bots/hugo/skills/research/SKILL.md; fi",
  "if false; then ls; else cat /bots/hugo/skills/research/SKILL.md; fi",
  'for f in notes.md /bots/hugo/skills/research/SKILL.md; do cat "$f"; done',
  "for s in research other; do\n  sed -n 1,80p /bots/hugo/skills/${s}/SKILL.md\ndone",
  'dir=/bots/hugo/skills/research; cat "$dir/SKILL.md"',
  'dir=/bots/hugo/skills/research && cd "$dir" && cat SKILL.md',
  "dir=$(dirname $(which hugo)); cat $dir/skills/research/SKILL.md",
  "case $1 in a) cat /bots/hugo/skills/research/SKILL.md;; esac",
  "{ echo rules; cat /bots/hugo/skills/research/SKILL.md; } | head -n 40",
  "awk 'NR<=80' /bots/hugo/skills/research/SKILL.md",
  "awk -F: '{print $1} END {print NR}' /bots/hugo/skills/research/SKILL.md",
  "rtk cat /bots/hugo/skills/research/SKILL.md",
  "rtk read /bots/hugo/skills/research/SKILL.md",
  "cat /bots/hugo/skills/research/SKILL.md | tee /tmp/copy",
  "cat > notes <<'EOF'\nit's (here\nEOF\ncat /bots/hugo/skills/research/SKILL.md",
  "cat <<A <<-B\na\nA\nb\n\tB\ncat /bots/hugo/skills/research/SKILL.md",
  "wc -l <<< text\ncat /bots/hugo/skills/research/SKILL.md",
  "echo $((1 << 2))\ncat /bots/hugo/skills/research/SKILL.md",
  "ls &&\n  cat /bots/hugo/skills/research/SKILL.md |\n  head -n 40",
  "ls && \\\n  cat /bots/hugo/skills/research/SKILL.md",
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
  "cat /bots/hugo/skills/research/SKILL.md &> /dev/null",
  "cat /bots/hugo/skills/research/SKILL.md &>> /tmp/copy",
  "# cat /bots/hugo/skills/research/SKILL.md",
  "echo hi # ; cat /bots/hugo/skills/research/SKILL.md",
  "false && cat /bots/hugo/skills/research/SKILL.md",
  "false && cat /bots/hugo/skills/research/SKILL.md | head -n 40",
  "true || cat /bots/hugo/skills/research/SKILL.md",
  "(cat /bots/hugo/skills/research/SKILL.md) | wc -l",
  "( cat /bots/hugo/skills/research/SKILL.md ) > /tmp/copy",
  "false && ( cat /bots/hugo/skills/research/SKILL.md )",
  "false &&\n cat /bots/hugo/skills/research/SKILL.md",
  "(cd /bots/hugo/skills/research); cat SKILL.md",
  "pushd /bots/hugo/skills/research && popd && cat SKILL.md",
  "{ cat /bots/hugo/skills/research/SKILL.md; } > /tmp/copy",
  "for f in /bots/hugo/skills/research/SKILL.md; do echo $f; done",
  "for f in /bots/hugo/skills/research/SKILL.md; do cat $f; done | wc -l",
  "if false; then cat /bots/hugo/skills/research/SKILL.md; fi",
  "file=/bots/hugo/skills/research/SKILL.md; echo $file",
  "FILE=/bots/hugo/skills/research/SKILL.md cat notes.md",
  "text=$(cat /bots/hugo/skills/research/SKILL.md)",
  "echo $(cat $(ls) /bots/hugo/skills/research/SKILL.md)",
  "wc -l <(cat /bots/hugo/skills/research/SKILL.md)",
  "files=(cat /bots/hugo/skills/research/SKILL.md)",
  "echo \\(cat /bots/hugo/skills/research/SKILL.md\\)",
  "awk -i inplace 1 /bots/hugo/skills/research/SKILL.md",
  "awk 'END {print NR}' /bots/hugo/skills/research/SKILL.md",
  "awk '{n++} END {print n}' /bots/hugo/skills/research/SKILL.md",
  "awk -v f=/bots/hugo/skills/research/SKILL.md 1 notes.md",
  "rtk ls /bots/hugo/skills/research/SKILL.md",
  "read /bots/hugo/skills/research/SKILL.md",
  "cat /tmp/new | tee /bots/hugo/skills/research/SKILL.md",
  "cat /bots/hugo/skills/research/SKILL.md | tee /tmp/copy | wc -l",
  "cat /bots/hugo/skills/research/SKILL.md | tee /tmp/copy > /dev/null",
  "cat > notes <<EOF\ncat /bots/hugo/skills/research/SKILL.md\nEOF\nls",
])("counts no skill for %s", (command) => {
  assert.deepStrictEqual(read(command), {});
});

it("reads a command of any length", () => {
  const file = "/bots/hugo/skills/research/SKILL.md";
  const many = 50_000;
  for (const command of [
    `cat ${file}${" | cat".repeat(many)}`,
    `${"(".repeat(many)}cat ${file}${")".repeat(many)}`,
    `${"( ".repeat(many)}cat ${file}`,
    `${"echo $(".repeat(many)}${")".repeat(many)}; cat ${file}`,
    `${"cat <<A\nb\nA\n".repeat(many)}cat ${file}`,
    `${"cd a; ".repeat(many)}cat ${file}`,
    `cd /${"x".repeat(4000)}; ${"pushd ../a; ".repeat(many)}cat ${file}`,
    `cd /${"x".repeat(4000)}; ${"(cd ../a; ".repeat(many)}cat ${file}`,
    `${"a=$a$a; a=b$a$a; ".repeat(many)}cat ${file}`,
    `for f in ${"a ".repeat(many)}; do ${"cat $f; ".repeat(many)}done; cat ${file}`,
  ]) {
    assert.deepStrictEqual(read(command), { research: 1 }, command.slice(0, 40));
  }
  // The text it unfolds to is bounded, however short the command is.
  const long = "x".repeat(4000);
  for (const command of [
    `v=${long}; for f in ${"a ".repeat(50)}; do cat ${"$v".repeat(700)}/SKILL.md; done`,
    `v=${long}; ${"cat $v/SKILL.md; ".repeat(2000)}`,
    `cd /${long}; cat ${"SKILL.md ".repeat(20_000)}`,
  ]) {
    const files = filesShown(command, "/shop", "SKILL.md");
    const unfolded = files.reduce((sum, path) => sum + path.length, 0);
    assert.isAtMost(unfolded, 5_000_000, command.slice(-40));
    assert.deepStrictEqual(read(`cat ${file}; ${command}`), { research: 1 }, command.slice(-40));
  }
});

it("counts each skill a loop reads", () => {
  assert.deepStrictEqual(
    read("for s in research release; do cat /bots/hugo/skills/$s/SKILL.md; done"),
    { research: 1, release: 1 },
  );
});

it("counts the version the thread was given, and no other of that name", () => {
  const given = (...files: ReadonlyArray<string>) => ({
    cwds: ["/shop"],
    given: new Map([["research", files]]),
  });
  const project = given("/shop/.claude/skills/research/SKILL.md");
  for (const command of [
    "cat .claude/skills/research/SKILL.md",
    "cd .claude/skills && cat research/SKILL.md",
    "cat /shop/.claude/skills/research/SKILL.md",
  ]) {
    assert.deepStrictEqual(read(command, ["research"], project), { research: 1 }, command);
    assert.deepStrictEqual(read(command), {}, command);
  }
  assert.deepStrictEqual(
    read("cat /bots/hugo/skills/research/SKILL.md", ["research"], project),
    {},
  );
  // A home and a drive are written in several ways.
  const home = given("~/.claude/skills/research/SKILL.md");
  for (const start of ["~", "$HOME", '"${HOME}"']) {
    const command = `cat ${start}/.claude/skills/research/SKILL.md`;
    assert.deepStrictEqual(read(command, ["research"], home), { research: 1 }, command);
  }
  const windows = given("C:\\Users\\me\\.claude\\skills\\research\\SKILL.md");
  for (const start of ["C:", "c:", "/c"]) {
    const command = `cat ${start}/Users/me/.claude/skills/research/SKILL.md`;
    assert.deepStrictEqual(read(command, ["research"], windows), { research: 1 }, command);
  }
  // Nothing chose a version for the thread: each of that name is the bot's.
  const command = "cat .claude/skills/research/SKILL.md";
  assert.deepStrictEqual(read(command, ["research"], { cwds: ["/shop"], given: undefined }), {
    research: 1,
  });
});

it("counts one read once, whichever folder the thread was in", () => {
  const file = ".claude/skills/research/SKILL.md";
  const places = {
    cwds: ["/shop", "/trees/shop-1"],
    given: new Map([["research", [`/shop/${file}`, `/trees/shop-1/${file}`]]]),
  };
  assert.deepStrictEqual(read(`cat ${file}`, ["research"], places), { research: 1 });
  const only = { ...places, given: new Map([["research", [`/trees/shop-1/${file}`]]]) };
  assert.deepStrictEqual(read(`cat ${file}`, ["research"], only), { research: 1 });
  assert.deepStrictEqual(read(`cat ../${file}`, ["research"], places), {});
});

const agents = ["claudeAgent", "codex"] as const;
type Agent = (typeof agents)[number];
const cases = agents.flatMap((driver) =>
  (["the project's folder", "a worktree"] as const).flatMap((where) =>
    (["bot", "claude", "agents", "link", "project only", "bot only"] as const).map((places) => ({
      driver,
      where,
      places,
    })),
  ),
);

/** A home with the project `shop`, one of its worktrees, and the bot Hugo with its skill. */
const makeShop = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-uses-" }));
  const root = path.join(home, "work", "shop");
  const worktree = path.join(home, "trees", "shop-1");
  yield* fs.makeDirectory(root, { recursive: true });
  yield* fs.makeDirectory(worktree, { recursive: true });
  /** Writes the skill in a folder of skills, and says its file. */
  const write = Effect.fnUntraced(function* (skills: string, body = "") {
    const folder = path.join(skills, "research");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(path.join(folder, "SKILL.md"), `---\nname: research\n---\n${body}`);
    return path.join(folder, "SKILL.md");
  });
  const thread = { id: ThreadId.make("thread"), createdAt: yield* DateTime.now };
  const layer = Bots.layer.pipe(
    Layer.provideMerge(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-uses-" })),
    ),
    Layer.provide(Layer.succeed(HostProcess.HomeDirectory, home)),
    Layer.provide(Layer.succeed(HostProcess.Environment, {})),
  );
  const makeHugo = Effect.gen(function* () {
    const bots = yield* Bots.Bots;
    const { id } = yield* bots.create({ name: "Hugo", skills: ["research"], projects: [shop] });
    const own = path.join((yield* bots.get(id)).folder, "skills");
    /** A turn of the thread in `cwd`, as the runtime policy plans it. */
    const turn = (driver: Agent, cwd: string) =>
      bots.skillPlan({
        id,
        agent: driver === "codex" ? "codex" : "claude",
        projectRoot: cwd,
        projectRoots: [root],
        givenTo: thread.id,
      });
    /** What the thread used, now in `cwd`, once it has read `files`. */
    const usesAfter = (driver: Agent, cwd: string, files: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const usesOf = yield* WorkflowAgentThreads.makeUsesOf;
        return yield* usesOf(thread.id, id);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadRecords: () =>
                Effect.succeed({
                  thread: {
                    ...thread,
                    projectId: shop,
                    worktreePath: cwd === root ? null : cwd,
                    providerInstanceId: "agent",
                  },
                  turnItems: files.map((file) => ({
                    type: "command_execution",
                    input: `sed -n '1,200p' ${file}`,
                  })),
                } as never),
            }),
            Layer.mock(ProjectService.ProjectService)({
              getById: () => Effect.succeedSome({ workspaceRoot: root } as never),
            }),
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.succeed([
                {
                  ...claude,
                  instanceId: ProviderInstanceId.make("agent"),
                  driver: ProviderDriverKind.make(driver),
                },
              ]),
            }),
          ),
        ),
      );
    return { bots, id, own, turn, usesAfter };
  });
  return { fs, path, home, root, worktree, write, thread, layer, makeHugo };
});
type Shop = Effect.Success<typeof makeShop>;
type Hugo = Effect.Success<Shop["makeHugo"]>;

const inProject = ".claude/skills";
const readsOf = (count: number) => ({
  used: [{ kind: "skill" as const, name: "research", count }],
  unused: [],
});

/** What moves the skill's versions once the bot has read `file`, which its turn was given. */
const changes: ReadonlyArray<{
  readonly what: string;
  readonly change: (
    shop: Shop,
    hugo: Hugo,
    driver: Agent,
  ) => Effect.Effect<
    { readonly file: string; readonly after: Effect.Effect<void, Error>; readonly now?: Agent },
    Error
  >;
}> = [
  {
    what: "a version appears in the project",
    change: Effect.fnUntraced(function* ({ worktree, write, path }, { own }) {
      const file = yield* write(own);
      return { file, after: Effect.asVoid(write(path.join(worktree, inProject))) };
    }),
  },
  {
    what: "the thread goes to a branch without it",
    change: Effect.fnUntraced(function* ({ fs, root, worktree, write, path }) {
      yield* write(path.join(root, inProject));
      const file = yield* write(path.join(worktree, inProject));
      return { file, after: fs.remove(path.join(worktree, ".claude"), { recursive: true }) };
    }),
  },
  {
    what: "the version is removed, and the bot has its own",
    change: Effect.fnUntraced(function* ({ fs, worktree, write, path }, { own }) {
      yield* write(own);
      const file = yield* write(path.join(worktree, inProject));
      return { file, after: fs.remove(path.dirname(file), { recursive: true }) };
    }),
  },
  {
    what: "the worktree is deleted",
    change: Effect.fnUntraced(function* ({ fs, root, worktree, write, path }) {
      yield* write(path.join(root, inProject));
      const file = yield* write(path.join(worktree, inProject));
      return { file, after: fs.remove(worktree, { recursive: true }) };
    }),
  },
  {
    what: "a person shares it",
    change: Effect.fnUntraced(function* ({ write }, { bots, id, own }) {
      const file = yield* write(own);
      return { file, after: bots.shareSkill({ id, name: BotSkillName.make("research") }) };
    }),
  },
  {
    what: "the bot gets its own",
    change: Effect.fnUntraced(function* ({ home, write, path }, { own }) {
      const file = yield* write(path.join(home, ".agents", "skills"));
      return { file, after: Effect.asVoid(write(own)) };
    }),
  },
  {
    what: "the thread goes to the other agent",
    change: Effect.fnUntraced(function* ({ home, worktree, write, path }, { turn }, driver) {
      const files = {
        claudeAgent: yield* write(path.join(home, ".claude", "skills")),
        codex: yield* write(path.join(home, ".codex", "skills")),
      };
      const now = driver === "codex" ? "claudeAgent" : "codex";
      return { file: files[driver], after: Effect.asVoid(turn(now, worktree)), now };
    }),
  },
  {
    what: "its text changes",
    change: Effect.fnUntraced(function* ({ worktree, write, path }, { own }) {
      yield* write(own);
      const file = yield* write(path.join(worktree, inProject));
      return { file, after: Effect.asVoid(write(path.join(worktree, inProject), "Other.")) };
    }),
  },
  {
    what: "its header breaks",
    change: Effect.fnUntraced(function* ({ fs, worktree, write, path }, { own }) {
      yield* write(own);
      const file = yield* write(path.join(worktree, inProject));
      return { file, after: fs.writeFileString(file, "no header") };
    }),
  },
];

it.layer(NodeServices.layer)("the skills a bot's thread used", (it) => {
  it.effect.each(cases)(
    "counts the version $driver gets in $where, found at: $places",
    ({ driver, where, places }) =>
      Effect.gen(function* () {
        if ((yield* HostProcess.Platform) === "win32") return;
        const { fs, path, home, root, worktree, write, layer, makeHugo } = yield* makeShop;
        const cwd = where === "a worktree" ? worktree : root;
        yield* Effect.gen(function* () {
          const { own, turn, usesAfter } = yield* makeHugo;
          const others: Array<string> = [];
          if (places !== "bot only") {
            for (const each of [root, worktree]) {
              const file = yield* write(path.join(each, inProject));
              if (each !== cwd) others.push(file);
            }
          }
          let given = path.join(cwd, inProject, "research", "SKILL.md");
          if (places === "bot only") given = yield* write(own);
          if (places === "bot") others.push(yield* write(own));
          if (places === "claude" || places === "agents") {
            others.push(yield* write(path.join(home, `.${places}`, "skills")));
          }
          const opened = [given];
          if (places === "link") {
            const skills = path.join(home, inProject);
            yield* fs.makeDirectory(skills, { recursive: true });
            yield* fs.symlink(path.dirname(given), path.join(skills, "research"));
            opened.push(path.join(skills, "research", "SKILL.md"));
            opened.push("~/.claude/skills/research/SKILL.md");
          }
          yield* turn(driver, cwd);
          assert.deepStrictEqual(yield* usesAfter(driver, cwd, opened), readsOf(opened.length));
          assert.deepStrictEqual(yield* usesAfter(driver, cwd, others), {
            used: [],
            unused: [{ kind: "skill", name: "research" }],
          });
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
  );

  it.effect.each(
    agents.flatMap((driver) => changes.map(({ what, change }) => ({ driver, what, change }))),
  )("still counts what $driver read when $what", ({ driver, change }) =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) === "win32") return;
      const place = yield* makeShop;
      yield* Effect.gen(function* () {
        const hugo = yield* place.makeHugo;
        const { file, after, now = driver } = yield* change(place, hugo, driver);
        yield* hugo.turn(driver, place.worktree);
        yield* after;
        // The library is read again only seconds later.
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(yield* hugo.usesAfter(now, place.worktree, [file]), readsOf(1));
      }).pipe(Effect.provide(place.layer));
    }).pipe(Effect.scoped),
  );

  it.effect.each(agents)("knows a file %s read from a folder the thread left", (driver) =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) === "win32") return;
      const { path, root, worktree, write, layer, makeHugo } = yield* makeShop;
      yield* Effect.gen(function* () {
        const { own, turn, usesAfter } = yield* makeHugo;
        yield* write(own);
        yield* write(path.join(worktree, inProject));
        yield* turn(driver, worktree);
        yield* turn(driver, root);
        const file = `${inProject}/research/SKILL.md`;
        assert.deepStrictEqual(yield* usesAfter(driver, root, [file]), readsOf(1));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  it.effect.each(
    agents.flatMap((driver) =>
      (
        [
          "no turn was noted",
          "the server restarted",
          "a turn had no plan",
          "a turn's plan failed",
          "it was forgotten",
          "it was forgotten while a turn was planned",
        ] as const
      ).map((what) => ({ driver, what })),
    ),
  )("goes by the skill's name on $driver when $what", ({ driver, what }) =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) === "win32") return;
      const { fs, path, worktree, write, thread, layer, makeHugo } = yield* makeShop;
      if (what === "the server restarted") yield* TestClock.adjust("1 minute");
      yield* Effect.gen(function* () {
        const { bots, own, turn, usesAfter } = yield* makeHugo;
        const file = yield* write(own);
        yield* write(path.join(worktree, inProject));
        if (what === "it was forgotten while a turn was planned") {
          const planned = yield* Effect.forkChild(turn(driver, worktree), {
            startImmediately: true,
          });
          yield* bots.forgetSkillsGiven(thread.id);
          yield* Fiber.join(planned);
          assert.isUndefined(yield* bots.skillsGiven(thread));
          return;
        }
        // Every turn known here was given the project's version, not the one it read.
        if (what !== "no turn was noted") yield* turn(driver, worktree);
        if (what === "a turn had no plan") {
          yield* bots.noteUnplanned(thread.id);
          yield* turn(driver, worktree);
        }
        if (what === "a turn's plan failed") {
          const sheet = path.join(path.dirname(own), "bot.json");
          const kept = yield* fs.readFileString(sheet);
          yield* fs.writeFileString(sheet, "{");
          yield* Effect.flip(turn(driver, worktree));
          yield* fs.writeFileString(sheet, kept);
          yield* turn(driver, worktree);
        }
        if (what === "it was forgotten") yield* bots.forgetSkillsGiven(thread.id);
        assert.deepStrictEqual(yield* usesAfter(driver, worktree, [file]), readsOf(1));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );
});

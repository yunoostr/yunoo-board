import {
  type Bot,
  BotId,
  type BotMessage,
  BotMessageId,
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  InboxItem,
  type YunooIssueActor,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  botMood,
  botPanelContent,
  botRoster,
  botMoodExpiresAt,
  botsWaitedOn,
  botTasks,
  botThreads,
  isWaiting,
  rootBotThreads,
  summarizeBotThreads,
  taskDotThread,
  taskStatusThread,
  withoutBotMainChats,
  botLine,
  botLineMessage,
  formatBotTime,
  groupBotTasks,
  isTaskOngoing,
  latestBotMessage,
  withoutBotThreads,
} from "./botStatus.ts";

const decodeInboxItem = Schema.decodeSync(InboxItem);

const idle = {
  hasActionableProposedPlan: false,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  interactionMode: "default" as const,
  latestRun: null,
  runtime: null,
};
const working = {
  ...idle,
  runtime: {
    status: "running" as const,
    providerName: "Codex",
    providerInstanceId: ProviderInstanceId.make("codex"),
    activeRunId: null,
    lastError: null,
    updatedAt: "2026-12-10T10:00:00.000Z",
  },
};

describe("summarizeBotThreads", () => {
  it("counts running threads and threads waiting for a decision apart", () => {
    expect(summarizeBotThreads([])).toEqual({ running: 0, needsDecision: 0 });
    expect(
      summarizeBotThreads([
        working,
        { ...working, hasPendingApprovals: true },
        { ...idle, hasPendingUserInput: true },
        idle,
      ]),
    ).toEqual({ running: 1, needsDecision: 2 });
  });
});

describe("botThreads", () => {
  const environmentId = EnvironmentId.make("local");
  const arthur = BotId.make("arthur");

  it("lists the bot's threads in this environment, settled ones included", () => {
    const thread = (name: string, fields: object = {}) => ({
      name,
      id: name,
      environmentId,
      settledAt: null,
      archivedAt: null,
      deletedAt: null,
      source: { botId: arthur },
      lineage: {},
      ...fields,
    });
    const threads = [
      thread("open"),
      thread("settled", { settledAt: "2026-12-10T10:00:00.000Z" }),
      thread("archived", { archivedAt: "2026-12-10T10:00:00.000Z" }),
      thread("deleted", { deletedAt: "2026-12-10T10:00:00.000Z" }),
      thread("other bot", { source: { botId: BotId.make("camille") } }),
      thread("no bot", { source: {} }),
      thread("elsewhere", { environmentId: EnvironmentId.make("remote") }),
    ];
    expect(
      botThreads(threads as never, environmentId, arthur).map((entry) => entry.title ?? entry.id),
    ).toEqual(["open", "settled"]);
  });

  it("counts the workers filed under the bot in its mood, not in its tasks", () => {
    const thread = (id: string, fields: object = {}) =>
      ({
        ...idle,
        id,
        environmentId,
        settledAt: null,
        archivedAt: null,
        deletedAt: null,
        source: { botId: arthur },
        lineage: {},
        ...fields,
      }) as never;
    const worker = (id: string, launcher: string, fields: object = {}) =>
      thread(id, {
        source: { originBot: { botId: arthur }, spawnedBy: { threadId: launcher } },
        ...fields,
      });
    const shells = [
      thread("task"),
      worker("asking", "task", { hasPendingApprovals: true }),
      thread("sub", {
        source: { originBot: { botId: arthur } },
        lineage: { parentThreadId: "asking", relationshipToParent: "subagent" },
      }),
      worker("orphan", "gone"),
      thread("someone", { source: {} }),
      worker("theirs", "someone"),
    ];
    const mine = botThreads(shells, environmentId, arthur);
    expect(mine.map((entry) => entry.id)).toEqual(["task", "asking", "sub", "orphan"]);
    expect(botMood(mine)).toBe("waiting");
    expect(rootBotThreads(mine).map((entry) => entry.id)).toEqual(["task"]);
    expect(botThreads(shells, environmentId, BotId.make("camille"))).toEqual([]);
  });
});

describe("botPanelContent", () => {
  const environmentId = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const hugo = BotId.make("hugo");
  const camille = BotId.make("camille");
  const thread = (id: string, source: object, fields: object = {}) =>
    ({
      id,
      environmentId,
      settledAt: null,
      archivedAt: null,
      deletedAt: null,
      lineage: {},
      source,
      ...fields,
    }) as never;
  const link = (key: string) => ({
    tracker: "linear",
    host: "linear.app",
    scope: "acme",
    key,
    projectId: "project",
    url: `https://linear.app/acme/issue/${key}`,
    source: "agent",
    linkedAt: "2026-12-21T10:00:00.000Z",
    displayKey: key,
    title: key,
  });
  const home = thread("home", { botId: hugo }, { issues: [link("ACME-1")] });
  const shells = [
    home,
    thread(
      "worker",
      { originBot: { botId: hugo }, spawnedBy: { threadId: "home" } },
      {
        issues: [link("ACME-1"), link("ACME-2")],
      },
    ),
    thread(
      "sub",
      { originBot: { botId: hugo } },
      {
        lineage: { parentThreadId: "worker", relationshipToParent: "subagent" },
      },
    ),
    thread("theirs", { botId: camille }, { issues: [link("ACME-3")] }),
  ];
  const issue = (id: string, at: EnvironmentId, assignee: YunooIssueActor | null) => ({
    id,
    environmentId: at,
    assignee,
  });
  const item = (id: string, threadId: string, botId: string | null, at = environmentId) => ({
    environmentId: at,
    item: decodeInboxItem({
      id,
      threadId,
      botId,
      projectId: "project",
      title: id,
      summary: "",
      createdAt: "2026-12-21T10:00:00.000Z",
      readAt: null,
      doneAt: null,
      kind: "question",
      requestId: `request-${id}`,
      questions: [],
    }),
  });

  it("keeps what belongs to the bot and its threads, in its environment", () => {
    const content = botPanelContent({
      shells,
      inbox: [
        item("worker question", "worker", null),
        item("sub approval", "sub", null),
        item("own", "elsewhere", hugo),
        item("theirs", "theirs", camille),
        item("other environment", "worker", hugo, remote),
      ],
      issues: [
        issue("mine", environmentId, { type: "bot", botId: hugo }),
        issue("owner", environmentId, { type: "owner" }),
        issue("unassigned", environmentId, null),
        issue("theirs", environmentId, { type: "bot", botId: camille }),
        issue("remote", remote, { type: "bot", botId: hugo }),
      ],
      environmentId,
      botId: hugo,
      home,
    });
    expect(content.threads.map((entry) => entry.id)).toEqual(["worker"]);
    expect(content.inbox.map((entry) => entry.item.id)).toEqual([
      "worker question",
      "sub approval",
      "own",
    ]);
    expect(content.issues.map((issue) => issue.id)).toEqual(["mine"]);
    expect(content.linkedIssues.map((entry) => entry.key)).toEqual(["ACME-1", "ACME-2"]);
  });
});

describe("botsWaitedOn", () => {
  const arthur = ThreadId.make("arthur-task");
  const camille = BotId.make("camille");
  const camilleBot = { id: camille, name: "Camille" };
  const team = [{ id: BotId.make("arthur"), name: "Arthur" }, camilleBot] satisfies ReadonlyArray<
    Pick<Bot, "id" | "name">
  >;
  const message = (fields: Partial<BotMessage>) =>
    ({
      id: BotMessageId.make("m1"),
      type: "handoff",
      fromBotId: BotId.make("arthur"),
      fromThreadId: arthur,
      toBotId: camille,
      inReplyTo: null,
      ...fields,
    }) as BotMessage;

  it("finds the bot a thread sent a request to until it replies", () => {
    const handoff = message({});
    const reply = message({
      id: BotMessageId.make("m2"),
      type: "reply",
      inReplyTo: handoff.id,
      fromBotId: camille,
      toBotId: BotId.make("arthur"),
    });
    expect(botsWaitedOn([handoff], team, arthur)).toEqual([camilleBot]);
    expect(botsWaitedOn([handoff, reply], team, arthur)).toEqual([]);
    expect(botsWaitedOn([handoff], team, ThreadId.make("other"))).toEqual([]);
    expect(botsWaitedOn([message({ toBotId: BotId.make("gone") })], team, arthur)).toEqual([]);
  });

  it("lists each bot once, whatever the number of messages", () => {
    const sent = [message({}), message({ id: BotMessageId.make("m2"), type: "question" })];
    expect(botsWaitedOn(sent, team, arthur)).toEqual([camilleBot]);
  });

  it("does not call a working thread waiting", () => {
    expect(isWaiting(idle, [camilleBot])).toBe(true);
    expect(isWaiting(working, [camilleBot])).toBe(false);
    expect(isWaiting(idle, [])).toBe(false);
  });

  it("shows the decision, not the wait on a bot, when you have to decide", () => {
    expect(isWaiting({ ...idle, hasPendingApprovals: true }, [camilleBot])).toBe(false);
    expect(isWaiting({ ...idle, hasPendingUserInput: true }, [camilleBot])).toBe(false);
  });
});

describe("botMood", () => {
  const now = Date.parse("2026-12-10T10:10:00.000Z");
  const ended = (status: "completed" | "failed", msAgo: number) => ({
    ...idle,
    latestRun: {
      runId: RunId.make("run"),
      status,
      requestedAt: null,
      startedAt: null,
      // @effect-diagnostics-next-line globalDate:off
      completedAt: new Date(now - msAgo).toISOString(),
      assistantMessageId: null,
    },
  });
  const cases = [
    ["no thread", [], "idle"],
    ["a working thread", [working], "working"],
    ["a pending approval", [{ ...idle, hasPendingApprovals: true }], "waiting"],
    ["a pending question", [{ ...idle, hasPendingUserInput: true }], "waiting"],
    ["a run that ended 10 s ago", [ended("completed", 10_000)], "done"],
    ["a run that ended 5 min ago", [ended("completed", 300_000)], "idle"],
    ["a failed run", [ended("failed", 10_000)], "error"],
    ["an old failed run", [ended("failed", 300_000)], "idle"],
    [
      "a failure and a question",
      [ended("failed", 1_000), { ...idle, hasPendingUserInput: true }],
      "error",
    ],
    [
      "a question and a working thread",
      [working, { ...idle, hasPendingApprovals: true }],
      "waiting",
    ],
    ["a done run and a working thread", [ended("completed", 1_000), working], "working"],
  ] as const;
  it.each(cases)("%s", (_name, threads, expected) => {
    expect(botMood(threads, now)).toBe(expected);
  });

  it("shows a fresh failure even when another thread ended well after it", () => {
    expect(botMood([ended("failed", 90_000), ended("completed", 1_000)], now)).toBe("error");
  });

  it("drops a cancelled or interrupted run to idle", () => {
    const run = ended("completed", 1_000).latestRun;
    expect(botMood([{ ...idle, latestRun: { ...run, status: "cancelled" } }], now)).toBe("idle");
    expect(botMood([{ ...idle, latestRun: { ...run, status: "interrupted" } }], now)).toBe("idle");
  });

  it("only arms a timer while done or error is showing, at the nearest lapse", () => {
    expect(botMoodExpiresAt([idle, working], now)).toBeNull();
    expect(botMoodExpiresAt([ended("completed", 300_000)], now)).toBeNull();
    expect(botMoodExpiresAt([ended("completed", 20_000), ended("failed", 90_000)], now)).toBe(
      now + 30_000,
    );
  });
});

describe("botTasks", () => {
  const environmentId = EnvironmentId.make("local");
  const arthur = BotId.make("arthur");
  const camille = BotId.make("camille");
  const shell = (id: string, fields: Record<string, unknown> = {}) => ({
    ...idle,
    id: ThreadId.make(id),
    title: id,
    environmentId,
    settledAt: null,
    archivedAt: null,
    deletedAt: null,
    source: { botId: arthur },
    lineage: {},
    ...fields,
  });
  const sub = (id: string, parent: string, fields: Record<string, unknown> = {}) =>
    shell(id, {
      lineage: { parentThreadId: ThreadId.make(parent), relationshipToParent: "subagent" },
      ...fields,
    });
  // A thread an agent of `parent` opened with create_threads: no bot, only the bot it came from.
  const worker = (id: string, parent: string, fields: Record<string, unknown> = {}) =>
    shell(id, {
      source: { originBot: { botId: arthur }, spawnedBy: { threadId: ThreadId.make(parent) } },
      ...fields,
    });
  const tasks = (shells: ReadonlyArray<ReturnType<typeof shell>>, bot = arthur) =>
    botTasks(shells as never, environmentId, bot).map((task) => ({
      id: task.thread.id,
      children: task.children.map((child) => child.id),
      dimmed: task.dimmed,
      orphan: task.orphan,
    }));

  it("nests subagents under their parent, deeper ones too", () => {
    expect(tasks([shell("p"), sub("a", "p"), sub("b", "a")])).toEqual([
      { id: "p", children: ["a", "b"], dimmed: false, orphan: null },
    ]);
  });

  it("drops side chats and workflow steps, keeps forks at the root", () => {
    const fork = shell("f", { lineage: { parentThreadId: "p", relationshipToParent: "fork" } });
    const side = shell("s", { lineage: { parentThreadId: "p", sideChat: true } });
    const step = shell("w", { lineage: { workflowStep: true } });
    expect(tasks([shell("p"), fork, side, step]).map((task) => task.id)).toEqual(["p", "f"]);
  });

  it("follows the parent to another bot", () => {
    const shells = [shell("p", { source: { botId: camille } }), sub("a", "p"), worker("w", "p")];
    expect(tasks(shells, arthur)).toEqual([]);
    expect(tasks(shells, camille).map((task) => [task.id, task.children])).toEqual([
      ["p", ["a"]],
      ["w", []],
    ]);
  });

  it("keeps a subagent at the root when its parent is archived or unknown", () => {
    const archived = shell("p", { archivedAt: "2026-12-10T10:00:00.000Z" });
    expect(tasks([archived, sub("a", "p")])).toEqual([
      { id: "a", children: [], dimmed: false, orphan: { parentTitle: "p" } },
    ]);
    expect(tasks([sub("a", "gone")])[0]?.orphan).toEqual({ parentTitle: null });
  });

  it("lists a settled thread only in a group, and only where groups show", () => {
    const settledAt = "2026-12-10T10:00:00.000Z";
    const shells = [
      shell("alone", { settledAt }),
      shell("grouped", { settledAt, group: { id: "g", name: "Payment" } }),
    ];
    expect(tasks(shells)).toEqual([]);
    expect(
      botTasks(shells as never, environmentId, arthur, undefined, { settledInGroups: true }),
    ).toEqual([{ thread: shells[1], children: [], dimmed: false, orphan: null }]);
  });

  it("nests a subagent under its orphan parent, in the order of the threads", () => {
    const archived = shell("p", { archivedAt: "2026-12-10T10:00:00.000Z" });
    expect(tasks([shell("x"), sub("a", "p"), sub("b", "a"), shell("y")], arthur)).toEqual([
      { id: "x", children: [], dimmed: false, orphan: null },
      { id: "a", children: ["b"], dimmed: false, orphan: { parentTitle: null } },
      { id: "y", children: [], dimmed: false, orphan: null },
    ]);
    expect(tasks([archived, sub("a", "p"), sub("b", "a")])).toEqual([
      { id: "a", children: ["b"], dimmed: false, orphan: { parentTitle: "p" } },
    ]);
  });

  it("keeps a subagent with no parent link at the root", () => {
    const lone = shell("a", {
      lineage: { relationshipToParent: "subagent", parentThreadId: null },
    });
    expect(tasks([lone])).toEqual([{ id: "a", children: [], dimmed: false, orphan: null }]);
  });

  it("loses no subagent to a cycle or a chain too long to follow", () => {
    expect(tasks([sub("a", "b"), sub("b", "a")]).map((task) => task.id)).toEqual(["a", "b"]);
    const chain = Array.from({ length: 20 }, (_, index) => sub(`s${index}`, `s${index + 1}`));
    const placed = tasks([shell("s20"), ...chain]).flatMap((task) => [task.id, ...task.children]);
    expect(new Set(placed).size).toBe(21);
  });

  it("puts workers at the root next to their launcher, each with its own subagents", () => {
    expect(
      tasks([shell("p"), worker("w", "p"), sub("a", "p"), sub("b", "w"), worker("v", "b")]),
    ).toEqual([
      { id: "p", children: ["a"], dimmed: false, orphan: null },
      { id: "w", children: ["b"], dimmed: false, orphan: null },
      { id: "v", children: [], dimmed: false, orphan: null },
    ]);
  });

  it("shows the workers of a settled launcher without it", () => {
    const settled = shell("p", { settledAt: "2026-12-10T10:00:00.000Z" });
    expect(tasks([settled, worker("w", "p"), worker("v", "p")])).toEqual([
      { id: "w", children: [], dimmed: false, orphan: null },
      { id: "v", children: [], dimmed: false, orphan: null },
    ]);
  });

  it("leaves workers of a thread with no bot, and old workers with no link, off the bot", () => {
    expect(tasks([shell("p", { source: {} }), worker("w", "p")])).toEqual([]);
    expect(tasks([shell("w", { source: { originBot: { botId: arthur } } })])).toEqual([]);
  });

  it("keeps a worker at the root of its launcher's bot when the launcher is archived", () => {
    const archived = shell("p", { archivedAt: "2026-12-10T10:00:00.000Z" });
    expect(tasks([archived, worker("w", "p"), sub("a", "w")])).toEqual([
      { id: "w", children: ["a"], dimmed: false, orphan: null },
    ]);
    expect(tasks([worker("w", "gone")], camille)).toEqual([]);
  });

  it("files the orphan subagent of a thread with only an origin bot under that bot", () => {
    // A worker's subagent: it copies the worker's origin bot, and has no bot of its own.
    const orphan = sub("a", "w", { source: { originBot: { botId: arthur } } });
    const archived = worker("w", "p", { archivedAt: "2026-12-10T10:00:00.000Z" });
    expect(tasks([archived, orphan])).toEqual([
      { id: "a", children: [], dimmed: false, orphan: { parentTitle: "w" } },
    ]);
    expect(tasks([archived, orphan], camille)).toEqual([]);
  });

  it("lists a worker handed to a bot of its own under that bot", () => {
    const handed = worker("w", "p", {
      source: { botId: camille, spawnedBy: { threadId: ThreadId.make("p") } },
    });
    expect(tasks([shell("p"), handed]).map((task) => task.children)).toEqual([[]]);
    expect(tasks([shell("p"), handed], camille).map((task) => task.id)).toEqual(["w"]);
  });

  it("files a worker that runs as its launcher's bot with its launcher", () => {
    const own = worker("w", "p", {
      source: {
        botId: arthur,
        originBot: { botId: arthur },
        spawnedBy: { threadId: ThreadId.make("p") },
      },
    });
    expect(tasks([shell("p"), own]).map((task) => task.id)).toEqual(["p", "w"]);
    // It follows its launcher to another bot, as a worker with no bot does.
    const moved = shell("p", { source: { botId: camille } });
    expect(tasks([moved, own], arthur)).toEqual([]);
    expect(tasks([moved, own], camille).map((task) => task.id)).toEqual(["p", "w"]);
  });

  it("shows a settled parent dimmed while a subagent runs, and hides it otherwise", () => {
    const settled = shell("p", { settledAt: "2026-12-10T10:00:00.000Z" });
    expect(tasks([settled, sub("a", "p")])).toEqual([
      { id: "p", children: ["a"], dimmed: true, orphan: null },
    ]);
    expect(tasks([settled, sub("a", "p", { settledAt: "2026-12-10T10:00:00.000Z" })])).toEqual([]);
  });

  it("leaves the bot's main chat out and lists the threads it started as tasks", () => {
    const shells = [shell("main"), worker("w", "main"), sub("a", "main"), shell("t")];
    const listed = botTasks(shells as never, environmentId, arthur, ThreadId.make("main"));
    // Its subagent takes its place; its worker and the other task keep theirs.
    expect(listed.map((task) => [task.thread.id, task.children.length])).toEqual([
      ["a", 0],
      ["w", 0],
      ["t", 0],
    ]);
  });

  it("finds the same threads and tasks for every bot at once", () => {
    const settledAt = "2026-12-10T10:00:00.000Z";
    const shells = [
      shell("main"),
      worker("w", "main"),
      sub("a", "main"),
      shell("p", { source: { botId: camille }, settledAt }),
      sub("b", "p"),
      shell("handed", { source: { botId: camille, spawnedBy: { threadId: "main" } } }),
      sub("lost", "gone", { source: { originBot: { botId: arthur } } }),
      shell("nobody", { source: {} }),
      shell("archived", { archivedAt: settledAt }),
      shell("far", { environmentId: EnvironmentId.make("other") }),
    ] as never;
    const roster = botRoster(shells, environmentId);
    for (const bot of [arthur, camille, BotId.make("idle")]) {
      expect(roster.threadsOf(bot)).toEqual(botThreads(shells, environmentId, bot));
      expect(roster.tasksOf(bot, ThreadId.make("main"))).toEqual(
        botTasks(shells, environmentId, bot, ThreadId.make("main")),
      );
    }
    expect(roster.threadsOf(camille).map((thread) => thread.id)).toEqual(["p", "handed"]);
  });
});

describe("taskStatusThread", () => {
  it("shows a decision of a subagent before work, and work before the parent itself", () => {
    const thread = { ...idle, id: "p" } as never;
    const asking = { ...idle, id: "a", hasPendingApprovals: true } as never;
    const busy = { ...working, id: "b" } as never;
    const pick = (children: Array<never>) =>
      (taskStatusThread({ thread, children, dimmed: false, orphan: null }) as { id: string }).id;
    expect(pick([busy, asking])).toBe("a");
    expect(pick([busy])).toBe("b");
    expect(pick([])).toBe("p");
  });
});

describe("rootBotThreads", () => {
  it("leaves subagents, workers, side chats and workflow steps out of the bot's totals", () => {
    const thread = (lineage: object, source: object = {}) =>
      ({ ...working, lineage, source }) as never;
    const spawnedBy = { threadId: ThreadId.make("launcher") };
    const roots = rootBotThreads([
      thread({}),
      thread({ relationshipToParent: "fork" }),
      thread({ relationshipToParent: "subagent" }),
      thread({ sideChat: true }),
      thread({ workflowStep: true }),
      thread({}, { spawnedBy }),
      // A worker handed to a bot of its own is that bot's task.
      thread({}, { spawnedBy, botId: BotId.make("arthur") }),
      // A worker that runs as the bot it was opened from stays a worker.
      thread({}, { spawnedBy, botId: BotId.make("arthur"), originBot: { botId: "arthur" } }),
    ]);
    expect(roots).toHaveLength(3);
    expect(summarizeBotThreads(roots)).toEqual({ running: 3, needsDecision: 0 });
  });
});

describe("withoutBotMainChats", () => {
  const environmentId = EnvironmentId.make("local");
  const thread = (id: string, fields: object = {}) =>
    ({ id, environmentId, pinnedAt: null, source: {}, lineage: {}, ...fields }) as never;
  const ids = (list: ReadonlyArray<{ id: string }>) => list.map((entry) => entry.id);
  const bots = [
    { environmentId, bot: { mainThreadId: ThreadId.make("main") } },
    { environmentId, bot: {} },
  ];

  it("drops each bot's main chat and keeps its other threads, pinned main chats and the rest", () => {
    const shells = [
      thread("main", { source: { botId: BotId.make("arthur") } }),
      thread("task", { source: { botId: BotId.make("arthur") } }),
      thread("pinned-main", { pinnedAt: "2026-12-10T10:00:00.000Z" }),
      thread("plain"),
    ];
    const pinnedMain = [{ environmentId, bot: { mainThreadId: ThreadId.make("pinned-main") } }];
    expect(ids(withoutBotMainChats(shells, bots))).toEqual(["task", "pinned-main", "plain"]);
    expect(ids(withoutBotMainChats(shells, pinnedMain))).toEqual(ids(shells));
  });

  it("keeps a thread of another environment with the same id, and hides nothing before bots load", () => {
    const shells = [
      thread("main", { environmentId: EnvironmentId.make("remote") }),
      thread("main"),
    ];
    expect(ids(withoutBotMainChats(shells, bots))).toEqual(["main"]);
    expect(withoutBotMainChats(shells, null)).toBe(shells);
  });
});

describe("withoutBotThreads", () => {
  const environmentId = EnvironmentId.make("local");
  const arthur = BotId.make("arthur");
  const thread = (id: string, fields: object = {}) =>
    ({
      id,
      environmentId,
      archivedAt: null,
      deletedAt: null,
      pinnedAt: null,
      source: {},
      lineage: {},
      ...fields,
    }) as never;

  it("drops the bot's threads and workers from the list, keeps the pinned and the rest", () => {
    const shells = [
      thread("mine", { source: { botId: arthur } }),
      thread("pinned", { source: { botId: arthur }, pinnedAt: "2026-12-10T10:00:00.000Z" }),
      thread("worker", {
        source: { spawnedBy: { threadId: "mine" } },
        lineage: { relationshipToParent: "worker" },
      }),
      thread("plain"),
    ];
    const bots = [{ environmentId, bot: { id: arthur } }];
    const ids = (list: ReadonlyArray<{ id: string }>) => list.map((entry) => entry.id);
    expect(ids(withoutBotThreads(shells, bots))).toEqual(
      ids(shells).filter((id) => id !== "mine" && id !== "worker"),
    );
    expect(withoutBotThreads(shells, [])).toEqual(shells);
  });

  const ids = (list: ReadonlyArray<{ id: string }>) => list.map((entry) => entry.id);

  it("lists a pinned bot thread, and hides the subagent of a worker", () => {
    const shells = [
      thread("pinned", { source: { botId: arthur }, pinnedAt: "2026-12-10T10:00:00.000Z" }),
      thread("mine", { source: { botId: arthur } }),
      thread("worker", {
        source: { spawnedBy: { threadId: "mine" } },
        lineage: { relationshipToParent: "worker" },
      }),
      thread("sub", { lineage: { relationshipToParent: "subagent", parentThreadId: "worker" } }),
    ];
    const bots = [{ environmentId, bot: { id: arthur } }];
    expect(ids(withoutBotThreads(shells, bots))).toEqual(["pinned"]);
  });

  it("keeps the threads of a bot that lives in another environment", () => {
    const shells = [thread("mine", { source: { botId: arthur } })];
    const bots = [{ environmentId: EnvironmentId.make("remote"), bot: { id: arthur } }];
    expect(ids(withoutBotThreads(shells, bots))).toEqual(["mine"]);
  });

  it("hides the threads that name a bot while the bot list has not loaded, but not the pinned", () => {
    const shells = [
      thread("mine", { source: { botId: arthur } }),
      thread("pinned", { source: { botId: arthur }, pinnedAt: "2026-12-10T10:00:00.000Z" }),
      thread("plain"),
    ];
    expect(ids(withoutBotThreads(shells, null))).toEqual(["pinned", "plain"]);
  });

  it("files the threads of an environment that answered while another one is still awaited", () => {
    const remote = EnvironmentId.make("remote");
    const worker = {
      source: { spawnedBy: { threadId: "mine" } },
      lineage: { relationshipToParent: "worker" },
    };
    const shells = [
      thread("mine", { source: { botId: arthur } }),
      thread("worker", worker),
      thread("ghost", { source: { botId: BotId.make("deleted") } }),
      thread("far", { environmentId: remote, source: { botId: arthur } }),
      thread("far-plain", { environmentId: remote }),
    ];
    const bots = [{ environmentId, bot: { id: arthur } }];
    expect(ids(withoutBotThreads(shells, bots, new Set(["remote"])))).toEqual([
      "ghost",
      "far-plain",
    ]);
  });
});

describe("botLine", () => {
  it("leads with the state, and says offline over any state once the machine is away", () => {
    expect(botLine({ mood: "working", away: false })).toBe("working");
    expect(botLine({ mood: "waiting", away: false })).toBe("waiting");
    expect(botLine({ mood: "error", away: false })).toBe("error");
    expect(botLine({ mood: "idle", away: false })).toBe("rest");
    expect(botLine({ mood: "done", away: false })).toBe("rest");
    expect(botLine({ mood: "working", away: true })).toBe("offline");
  });
});

describe("botLineMessage", () => {
  it("shows the last message on one line, else the role when no state leads", () => {
    expect(
      botLineMessage({
        message: { id: "m", text: "Done.\n\nAll  green" },
        role: "Tests",
        hasLead: true,
      }),
    ).toBe("Done. All green");
    expect(botLineMessage({ message: null, role: " Tests ", hasLead: false })).toBe("Tests");
    expect(botLineMessage({ message: { id: "m", text: "  " }, role: "Tests", hasLead: true })).toBe(
      "",
    );
  });
});

describe("latestBotMessage", () => {
  const thread = (text: string | null, at: string) =>
    ({
      source: {
        latestVisibleMessage:
          text === null
            ? null
            : { text, role: "assistant", updatedAt: DateTime.makeUnsafe(at), id: "m" },
      },
    }) as never;

  it("picks the newest message across the bot's threads", () => {
    expect(
      latestBotMessage([
        thread("older", "2026-12-22T10:00:00.000Z"),
        thread(null, "2026-12-22T12:00:00.000Z"),
        thread("newer", "2026-12-22T11:00:00.000Z"),
      ]),
    ).toEqual({ id: "m", text: "newer", role: "assistant", at: "2026-12-22T11:00:00.000Z" });
    expect(latestBotMessage([])).toBeNull();
  });
});

describe("formatBotTime", () => {
  const pad = (value: number) => String(value).padStart(2, "0");
  const local = (day: number, hours: number, minutes: number) =>
    DateTime.makeZonedUnsafe(`2026-12-${pad(day)}T${pad(hours)}:${pad(minutes)}:00`, {
      timeZone: DateTime.zoneMakeLocal(),
      adjustForTimeZone: true,
    });
  const now = DateTime.toEpochMillis(local(20, 12, 0));
  const at = (day: number, hour = 10, minute = 42) => DateTime.formatIso(local(day, hour, minute));
  const format = (when: string, locale = "fr") =>
    formatBotTime({ at: when, now, locale, yesterday: "hier" });

  it("shows the time today, then yesterday, the weekday, then the date", () => {
    expect(format(at(20))).toBe("10:42");
    expect(format(at(19, 23, 59))).toBe("hier");
    expect(format(at(15))).toBe("mar.");
    expect(format(at(1))).toBe("1 déc.");
  });

  it("follows the locale", () => {
    expect(format(at(20), "en")).toBe("10:42 AM");
    expect(format(at(15), "en")).toBe("Tue");
  });

  it("shows nothing for a date it cannot read", () => {
    expect(format("")).toBe("");
  });

  // regression: the zone was read once at load, so a machine that travelled kept the old "yesterday"
  it("follows the zone the machine is in now, not the one it started in", () => {
    const previous = process.env.TZ;
    const at = "2026-12-20T03:00:00.000Z";
    const now = Date.parse("2026-12-20T12:00:00.000Z");
    const read = () => formatBotTime({ at, now, locale: "fr", yesterday: "hier" });
    try {
      process.env.TZ = "Europe/Paris";
      expect(read()).toBe("4:00");
      // The same instants, 9 hours west: the thread spoke the evening before.
      process.env.TZ = "America/Los_Angeles";
      expect(read()).toBe("hier");
      process.env.TZ = "Europe/Paris";
      expect(read()).toBe("4:00");
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});

describe("isTaskOngoing", () => {
  const thread = (fields: object = {}) =>
    ({
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      pendingSubagentRequest: null,
      latestRun: { status: "completed" },
      runtime: null,
      pullRequests: [],
      settledOverride: null,
      source: { archivedAt: null, deletedAt: null, status: "completed" },
      ...fields,
    }) as never;
  const task = (main: object, ...children: object[]) =>
    ({
      thread: thread(main),
      children: children.map(thread),
      dimmed: false,
      orphan: null,
    }) as never;
  const pullRequest = (state: "open" | "merged") => ({
    pullRequests: [
      {
        source: "agent",
        linkedAt: "2026-12-28T09:00:00.000Z",
        snapshot: { state, isDraft: false, mergedAt: "2026-12-28T10:00:00.000Z" },
      },
    ],
  });
  const settled = { settledOverride: "settled" };

  it("folds only what is merged or settled", () => {
    expect(isTaskOngoing(task(pullRequest("merged")), false)).toBe(false);
    expect(isTaskOngoing(task(settled), false)).toBe(false);
    expect(isTaskOngoing(task({}), false)).toBe(true);
    expect(isTaskOngoing(task({ latestRun: { status: "interrupted" } }), false)).toBe(true);
    expect(isTaskOngoing(task({ latestRun: { status: "failed" } }), false)).toBe(true);
  });

  // regression: a pull request to review was counted with the finished threads
  it("keeps a pull request in review", () => {
    expect(isTaskOngoing(task(pullRequest("open")), false)).toBe(true);
  });

  it("keeps a done task that waits on a bot, or has a subagent that is not through", () => {
    expect(isTaskOngoing(task(settled), true)).toBe(true);
    expect(isTaskOngoing(task(settled, { hasPendingUserInput: true }), false)).toBe(true);
    expect(isTaskOngoing(task(settled, { latestRun: { status: "failed" } }), false)).toBe(true);
    expect(isTaskOngoing(task(settled, { runtime: { status: "running" } }), false)).toBe(true);
    // A subagent that answered never settles by itself.
    expect(isTaskOngoing(task(settled, {}), false)).toBe(false);
  });

  it("shows on a folded task its most urgent thread, itself when nothing under it is", () => {
    const busy = { runtime: { status: "running" } };
    const failed = { latestRun: { status: "failed" } };
    const asking = { hasPendingUserInput: true };
    const queued = { source: { queue: { hold: { type: "place" } } } };
    const plan = {
      interactionMode: "plan",
      hasActionableProposedPlan: true,
      latestRun: { runId: "run-1", status: "completed" },
    };
    // Which one it picks: 0 is the task itself.
    const shown = (...threads: ReadonlyArray<object>) => {
      const [main = {}, ...children] = threads.map((fields, id) => ({ ...fields, id }));
      return taskDotThread(task(main, ...children)).id;
    };
    expect(shown(settled, queued, busy, failed, asking)).toBe(4);
    expect(shown(settled, queued, busy, failed)).toBe(3);
    expect(shown(settled, queued, busy)).toBe(2);
    expect(shown(settled, queued)).toBe(1);
    expect(shown(plan, asking)).toBe(0);
    expect(shown(failed, busy)).toBe(0);
    expect(shown(settled, {})).toBe(0);
    expect(shown(pullRequest("open"), {})).toBe(0);
  });

  it("counts a task in the bot's totals by its decision or its work, whatever its dot shows", () => {
    const failed = { latestRun: { status: "failed" } };
    const total = (...tasks: ReadonlyArray<never>) =>
      summarizeBotThreads(tasks.map(taskStatusThread));
    expect(total(task(failed, { runtime: { status: "running" } }))).toEqual({
      running: 1,
      needsDecision: 0,
    });
    expect(total(task(failed, { hasPendingApprovals: true }))).toEqual({
      running: 0,
      needsDecision: 1,
    });
  });

  describe("groupBotTasks", () => {
    const failed = { latestRun: { status: "failed" } };
    const closed = { ...settled, settledAt: "2026-12-28T10:00:00.000Z" };
    let made = 0;
    const member = (id: string, group: string | null, main: object, ...children: object[]) =>
      task(
        {
          settledAt: null,
          id,
          group: group === null ? null : { id: group, name: group },
          createdAt: `2026-12-28T08:00:${String(++made).padStart(2, "0")}.000Z`,
          ...main,
        },
        ...children,
      );
    const grouped = (tasks: ReadonlyArray<never>, waits = false) => {
      const { ungrouped, groups } = groupBotTasks(tasks, () => waits);
      return {
        ungrouped: ungrouped.map(({ thread }) => thread.id),
        groups: groups.map(({ group, tasks, doneCount, finished, calls }) => ({
          id: group.id,
          tasks: tasks.map(({ thread }) => thread.id),
          doneCount,
          finished,
          calls: calls.length,
        })),
      };
    };

    it("puts the finished groups last and keeps each thread at its place", () => {
      const one = member("one", "first", closed);
      const two = member("two", "second", {});
      const three = member("three", "first", pullRequest("merged"));
      const four = member("four", "second", pullRequest("merged"));
      const alone = member("alone", null, {});
      expect(grouped([four, three, alone, two, one])).toEqual({
        ungrouped: ["alone"],
        groups: [
          { id: "second", tasks: ["two", "four"], doneCount: 1, finished: false, calls: 0 },
          { id: "first", tasks: ["one", "three"], doneCount: 2, finished: true, calls: 0 },
        ],
      });
    });

    it("counts a settled failure as done, and still shows it", () => {
      expect(grouped([member("a", "g", { ...failed, ...closed })]).groups).toEqual([
        { id: "g", tasks: ["a"], doneCount: 1, finished: true, calls: 1 },
      ]);
      expect(grouped([member("a", "g", failed)]).groups[0]).toMatchObject({
        doneCount: 0,
        calls: 1,
      });
    });

    it("does not finish a group while something settled still moves, asks or waits on a bot", () => {
      const running = { runtime: { status: "running" } };
      const open = [
        grouped([member("a", "g", closed, running)]),
        grouped([member("a", "g", { ...closed, hasPendingUserInput: true })]),
        grouped([member("a", "g", closed)], true),
      ];
      expect(open.map(({ groups }) => groups[0]?.finished)).toEqual([false, false, false]);
    });
  });
});

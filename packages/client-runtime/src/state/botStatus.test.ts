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
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  botMood,
  botHomeThread,
  botPanelContent,
  botMoodExpiresAt,
  botsWaitedOn,
  botTasks,
  botThreads,
  isWaiting,
  rootBotThreads,
  summarizeBotThreads,
  taskStatusThread,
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

describe("botHomeThread", () => {
  const environmentId = EnvironmentId.make("local");
  const arthur = BotId.make("arthur");
  const thread = (id: string, fields: object = {}, source: object = {}) =>
    ({
      id,
      environmentId,
      archivedAt: null,
      deletedAt: null,
      createdAt: "2026-12-10T10:00:00.000Z",
      latestUserMessageAt: null,
      lineage: {},
      source: { botId: arthur, creationSource: "web", ...source },
      ...fields,
    }) as never;

  it("picks the thread you started last with the bot, not the one you wrote in last", () => {
    const shells = [
      thread("old", { latestUserMessageAt: "2026-12-20T10:00:00.000Z" }),
      thread("recent", { createdAt: "2026-12-12T10:00:00.000Z" }),
      thread("from mobile", {}, { creationSource: "mobile" }),
    ];
    expect(botHomeThread(shells, environmentId, arthur)).toMatchObject({ id: "recent" });
  });

  it("leaves out mail, automations, workers, subagents and gone threads", () => {
    const later = { createdAt: "2026-12-20T10:00:00.000Z" };
    const shells = [
      thread("chat"),
      thread("mail", later, { creationSource: "server" }),
      thread("worker", later, { spawnedBy: { threadId: "chat" } }),
      thread("sub", { ...later, lineage: { relationshipToParent: "subagent" } }),
      thread("archived", { ...later, archivedAt: later.createdAt }),
      thread("other bot", later, { botId: BotId.make("camille") }),
      thread("elsewhere", { ...later, environmentId: EnvironmentId.make("remote") }),
    ];
    expect(botHomeThread(shells, environmentId, arthur)).toMatchObject({ id: "chat" });
    expect(botHomeThread(shells.slice(1), environmentId, arthur)).toBeNull();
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
});

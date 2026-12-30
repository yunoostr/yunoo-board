import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as BotMailTestkit from "../bots/BotMail.testkit.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  BotId,
  type BotDetails,
  BotNotFoundError,
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type OrchestratorMcpFailure,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as Automations from "../automations/Automations.ts";
import * as BotMail from "../bots/BotMail.ts";
import * as Bots from "../bots/Bots.ts";
import * as ProviderAdapters from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as Launch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadQueue from "../orchestration-v2/ThreadQueue.ts";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as Projects from "../project/ProjectService.ts";
import * as BotAccount from "../protect/BotAccount.ts";
import * as Providers from "../provider/ProviderRegistry.ts";
import * as Schedules from "../scheduledTasks/ScheduledTaskService.ts";
import { scheduledTaskLayer } from "../scheduledTasks/testing/scheduledTaskLayer.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as Secrets from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Git from "../vcs/GitVcsDriver.ts";
import { BotSpaces } from "./botSpaces.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import { botSpaces, idleThreadProjection, liveThreadShell } from "./McpToolAccess.testkit.ts";
import * as Mcp from "./OrchestratorMcpService.ts";

const bot = (id: string, name: string): BotDetails => ({
  id: BotId.make(id),
  name,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  effort: "high",
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-16T09:00:00.000Z",
  updatedAt: "2026-12-16T09:00:00.000Z",
  instructions: "",
  folder: `/bots/${id}`,
});
const knownBots = new Map([
  ["arthur", bot("arthur", "Arthur")],
  ["camille", bot("camille", "Camille")],
]);

const environmentId = EnvironmentId.make("schedule-test");

/**
 * The thread an agent runs in: Arthur's, Camille's, or one without a bot. `thread:from-<bot>` is a
 * thread an agent opened from that bot's work here, `thread:linked-from-<bot>` one a linked
 * environment's agent opened from the work of its own bot of that id, and `thread:deep` one without
 * a bot that comes from itself, like the end of a long chain of forks.
 */
const threadShell = (threadId: ThreadId): OrchestrationV2ThreadShell => {
  const name = threadId.replace(/^thread:/, "");
  const shell = { ...liveThreadShell(threadId), activeRunId: null };
  if (name.startsWith("from-"))
    return { ...shell, originBot: { botId: BotId.make(name.slice(5)) } };
  if (name.startsWith("linked-from-")) {
    return {
      ...shell,
      originBot: { botId: BotId.make(name.slice(12)), linkSessionId: "link" },
    };
  }
  if (name === "deep") {
    return {
      ...shell,
      lineage: { ...shell.lineage, parentThreadId: threadId, relationshipToParent: "fork" },
    };
  }
  return knownBots.has(name) ? { ...shell, botId: BotId.make(name) } : shell;
};

const dependencies = Layer.mergeAll(
  NodeCrypto.layer,
  NodeServices.layer,
  Sqlite.layerMemory,
  ServerSettings.layerTest(),
  ManagedPolicy.layerTest(),
  Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
    namedProjectsRoot: "/projects",
    isScratchProject: () => Effect.succeed(false),
  }),
  Layer.mock(Projects.ProjectService)({
    getById: (id) =>
      Effect.succeedSome({
        id,
        title: id,
        workspaceRoot: `/projects/${id}`,
        defaultModelSelection: null,
        scripts: [],
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
        deletedAt: null,
      }),
  }),
  Layer.mock(Providers.ProviderRegistry)({}),
  Layer.mock(ProviderAdapters.ProviderAdapterRegistryV2)({}),
  Layer.mock(Threads.ThreadManagementService)({
    getThreadRecords: (threadId) => Effect.succeed(idleThreadProjection(threadShell(threadId))),
    getThreadShell: (threadId) => Effect.succeed(threadShell(threadId)),
  }),
  Layer.mock(Bots.Bots)({
    get: (id) => {
      const found = knownBots.get(id);
      return found === undefined
        ? Effect.fail(new BotNotFoundError({ id }))
        : Effect.succeed(found);
    },
  }),
  Layer.mock(Launch.ThreadLaunchService)({
    botsWorkspace: () => Effect.succeedNone,
    isNonGitProject: () => Effect.succeed(false),
  }),
  Layer.mock(ThreadQueue.ThreadQueue)({}),
  Layer.mock(Git.GitVcsDriver)({}),
  Layer.mock(Secrets.SecretRequests)({}),
  Layer.mock(RemoteDelegation.RemoteDelegation)({}),
  Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
  Layer.succeed(BotSpaces, botSpaces()),
);

const client: McpInvocationScope = {
  environmentId: EnvironmentId.make("schedule-test"),
  requestNamespace: "client",
  thread: undefined,
  client: { sessionId: "client", label: "Test", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const fixture = Effect.gen(function* () {
  const schedules = yield* Schedules.ScheduledTaskService;
  const { task } = yield* schedules.upsert({
    title: "Scheduled review",
    prompt: "Review",
    projectId: ProjectId.make("project"),
    schedule: { type: "interval", everyMs: 60_000 },
    enabled: true,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
    runtimeMode: "full-access",
    interactionMode: "default",
  });
  return { schedules, id: task.id };
});

const layer = scheduledTaskLayer.pipe(Layer.provideMerge(dependencies));

it.effect("an MCP edit cannot recreate a concurrently deleted schedule", () =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const editing = {
      ...schedules,
      list: () => schedules.list().pipe(Effect.tap(() => schedules.delete({ id }))),
    };
    const result = yield* Mcp.OrchestratorMcpService.pipe(
      Effect.flatMap((mcp) =>
        mcp.updateScheduledTask(client, { scheduledTaskId: id, enabled: false }),
      ),
      Effect.provide(Mcp.layer.pipe(Layer.provide(BotMailTestkit.layerWithoutChains))),
      Effect.provideService(Schedules.ScheduledTaskService, editing),
      Effect.result,
    );
    expect((yield* schedules.list()).tasks).toEqual([]);
    expect(result._tag).toBe("Failure");
  }).pipe(Effect.provide(layer)),
);

it.effect("an MCP edit starts again, once, from a schedule changed since it was read", () =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    /** The task is changed elsewhere after each of the first `times` reads. */
    const edited = Effect.fnUntraced(function* (times: number, prompt: string) {
      let reads = 0;
      const editing = {
        ...schedules,
        list: Effect.fnUntraced(function* () {
          const read = yield* schedules.list();
          reads += 1;
          if (reads <= times) {
            const task = read.tasks.find((listed) => listed.id === id)!;
            yield* schedules.upsert({ ...task, title: `${prompt} ${reads}` });
          }
          return read;
        }),
      };
      return yield* Mcp.OrchestratorMcpService.pipe(
        Effect.flatMap((mcp) => mcp.updateScheduledTask(client, { scheduledTaskId: id, prompt })),
        Effect.provide(Mcp.layer.pipe(Layer.provide(BotMailTestkit.layerWithoutChains))),
        Effect.provideService(Schedules.ScheduledTaskService, editing),
        Effect.result,
      );
    });
    const stored = Effect.map(schedules.list(), ({ tasks }) =>
      tasks.map(({ prompt, title }) => [title, prompt]),
    );
    expect((yield* edited(1, "One"))._tag).toBe("Success");
    expect(yield* stored).toEqual([["One 1", "One"]]);
    expect(yield* edited(2, "Two")).toMatchObject({
      _tag: "Failure",
      failure: { message: expect.stringContaining("This task changed since it was read") },
    });
    expect(yield* stored).toEqual([["Two 2", "One"]]);
  }).pipe(Effect.provide(layer)),
);

const threadProject = ProjectId.make("project:mcp-test");
const otherProject = ProjectId.make("project:other");

/** An agent running in `thread:<name>`: Arthur's or Camille's thread, or a thread without a bot. */
const inThread = (name: string): McpInvocationScope => ({
  environmentId,
  requestNamespace: name,
  thread: {
    threadId: ThreadId.make(`thread:${name}`),
    providerSessionId: name,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
});
const arthur = inThread("arthur");

const seed = (input: {
  readonly title: string;
  readonly botId?: string;
  readonly projectId?: ProjectId;
  readonly enabled?: boolean;
}) =>
  Schedules.ScheduledTaskService.pipe(
    Effect.flatMap((schedules) =>
      schedules.upsert({
        title: input.title,
        prompt: input.title,
        projectId: input.projectId ?? threadProject,
        schedule: { type: "interval", everyMs: 3_600_000 },
        enabled: input.enabled ?? true,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
        runtimeMode: "full-access",
        interactionMode: "default",
        ...(input.botId === undefined ? {} : { botId: BotId.make(input.botId) }),
      }),
    ),
    Effect.map(({ task }) => task.id),
  );

const withMcp = <A, E>(use: (mcp: Mcp.OrchestratorMcpService["Service"]) => Effect.Effect<A, E>) =>
  Mcp.OrchestratorMcpService.pipe(
    Effect.flatMap(use),
    Effect.provide(Mcp.layer.pipe(Layer.provide(BotMailTestkit.layerWithoutChains))),
  );

const storedBot = (id: string) =>
  Schedules.ScheduledTaskService.pipe(
    Effect.flatMap((schedules) => schedules.list()),
    Effect.map(({ tasks }) => tasks.find((task) => task.id === id)?.botId),
  );

describe("scheduled task tools in a bot's thread", () => {
  it.effect("schedule_task creates an automation of the calling bot", () =>
    Effect.gen(function* () {
      const task = yield* withMcp((mcp) =>
        mcp.scheduleTask(arthur, {
          prompt: "Triage the issues",
          schedule: { type: "interval", everyMs: 15 * 60_000 },
        }),
      );
      expect(yield* storedBot(task.scheduledTaskId)).toBe("arthur");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "list_scheduled_tasks returns the bot's own, from every project unless one is named",
    () =>
      Effect.gen(function* () {
        yield* seed({ title: "Arthur here", botId: "arthur" });
        yield* seed({ title: "Arthur elsewhere", botId: "arthur", projectId: otherProject });
        yield* seed({ title: "Camille here", botId: "camille" });
        yield* seed({ title: "No bot here" });
        const titles = (projectId?: ProjectId) =>
          withMcp((mcp) =>
            mcp.listScheduledTasks(arthur, projectId === undefined ? {} : { projectId }),
          ).pipe(Effect.map(({ tasks }) => tasks.map((task) => task.title).toSorted()));
        expect(yield* titles()).toEqual(["Arthur elsewhere", "Arthur here"]);
        expect(yield* titles(otherProject)).toEqual(["Arthur elsewhere"]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a bot neither changes nor deletes another bot's automation or a task without a bot",
    () =>
      Effect.gen(function* () {
        const camilles = yield* seed({ title: "Camille's", botId: "camille" });
        const unowned = yield* seed({ title: "No bot" });
        const refusal = <A, R>(effect: Effect.Effect<A, OrchestratorMcpFailure, R>) =>
          effect.pipe(
            Effect.flip,
            Effect.map(({ code, message }) => ({ code, message })),
          );
        const belongsToCamille = {
          code: "invalid_request",
          message: "This automation belongs to Camille. You can only change your own.",
        };
        const noBot = {
          code: "invalid_request",
          message: "This scheduled task has no bot. You can only change your own automations.",
        };
        for (const [id, expected] of [
          [camilles, belongsToCamille],
          [unowned, noBot],
        ] as const) {
          expect(
            yield* refusal(
              withMcp((mcp) =>
                mcp.updateScheduledTask(arthur, { scheduledTaskId: id, enabled: false }),
              ),
            ),
          ).toEqual(expected);
          expect(
            yield* refusal(
              withMcp((mcp) => mcp.deleteScheduledTask(arthur, { scheduledTaskId: id })),
            ),
          ).toEqual(expected);
        }
        const { tasks } = yield* Schedules.ScheduledTaskService.pipe(
          Effect.flatMap((schedules) => schedules.list()),
        );
        expect(tasks.map((task) => task.enabled)).toEqual([true, true]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a bot changes and deletes its own automation", () =>
    Effect.gen(function* () {
      const own = yield* seed({ title: "Arthur's", botId: "arthur" });
      const paused = yield* withMcp((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId: own, enabled: false }),
      );
      expect(paused.enabled).toBe(false);
      expect(yield* storedBot(own)).toBe("arthur");
      yield* withMcp((mcp) => mcp.deleteScheduledTask(arthur, { scheduledTaskId: own }));
      expect(yield* storedBot(own)).toBeUndefined();
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a bot turns back on what it paused itself, not what the user paused", () =>
    Effect.gen(function* () {
      const schedules = yield* Schedules.ScheduledTaskService;
      const own = yield* seed({ title: "Arthur's", botId: "arthur" });
      const change = (over: { readonly enabled?: boolean; readonly prompt?: string }) =>
        withMcp((mcp) => mcp.updateScheduledTask(arthur, { scheduledTaskId: own, ...over }));

      expect(yield* change({ enabled: false })).not.toHaveProperty("tellUser");
      const resumed = yield* change({ enabled: true });
      expect(resumed.enabled).toBe(true);
      expect(resumed.tellUser).toContain("active right away, without the user's approval");
      expect(resumed.tellUser).toContain(`Next run: ${resumed.nextRunAt}.`);

      yield* schedules.setEnabled({ id: own, enabled: false });
      const kept = yield* change({ enabled: true, prompt: "Another prompt" });
      expect(kept).toMatchObject({ enabled: false, nextRunAt: null, prompt: "Another prompt" });
      expect(kept.tellUser).toContain("only the user can turn it on");
      // Paused by the user, a pause the bot asks for on top does not make it the bot's.
      yield* change({ enabled: false });
      expect((yield* change({ enabled: true })).enabled).toBe(false);

      yield* schedules.setEnabled({ id: own, enabled: true });
      expect((yield* change({ prompt: "Once more" })).enabled).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a bot turns on one it made paused, not one another agent paused", () =>
    Effect.gen(function* () {
      const schedule = { type: "interval", everyMs: 3_600_000 } as const;
      const made = yield* withMcp((mcp) =>
        mcp.scheduleTask(arthur, { prompt: "Later", schedule, enabled: false }),
      );
      expect(made).not.toHaveProperty("tellUser");
      const update = (scope: McpInvocationScope, enabled: boolean) =>
        withMcp((mcp) =>
          mcp.updateScheduledTask(scope, { scheduledTaskId: made.scheduledTaskId, enabled }),
        );
      expect((yield* update(arthur, true)).enabled).toBe(true);
      // An agent without a bot works for the user it talks to.
      yield* update(inThread("plain"), false);
      expect((yield* update(arthur, true)).enabled).toBe(false);
      expect((yield* update(inThread("plain"), true)).enabled).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a request sent again does not turn back on what the user paused since", () =>
    Effect.gen(function* () {
      const schedules = yield* Schedules.ScheduledTaskService;
      const ask = withMcp((mcp) =>
        mcp.scheduleTask(arthur, {
          prompt: "Every hour",
          schedule: { type: "interval", everyMs: 3_600_000 },
          clientRequestId: "again",
        }),
      );
      const made = yield* ask;
      expect(made.tellUser).toContain("active right away");
      yield* schedules.setEnabled({ id: made.scheduledTaskId, enabled: false });
      const again = yield* ask;
      expect(again).toMatchObject({ scheduledTaskId: made.scheduledTaskId, enabled: false });
      expect(again.tellUser).toContain("only the user can turn it on");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a bot sees that the user added steps to its automation, and cannot delete them", () =>
    Effect.gen(function* () {
      const own = yield* seed({ title: "Arthur's", botId: "arthur" });
      const listed = withMcp((mcp) => mcp.listScheduledTasks(arthur, {})).pipe(
        Effect.map(({ tasks }) => tasks.map(({ addedSteps, prompt }) => [prompt, addedSteps])),
      );
      expect(yield* listed).toEqual([["Arthur's", undefined]]);
      yield* Effect.gen(function* () {
        const automations = yield* Automations.Automations;
        const { automationId: id } = (yield* automations.tasks.get(own))!;
        const { draft, publishedVersion } = yield* automations.find({ id });
        const { graph } = draft;
        const saved = yield* automations.updateDraft({
          id,
          revision: draft.revision,
          graph: {
            ...graph,
            steps: [
              ...graph.steps,
              { id: "tell", title: "", type: "notify", message: [{ text: "Done" }] },
            ],
            links: [...graph.links, { from: "prompt", to: "tell" }],
          },
        });
        const revision = saved.draft?.revision ?? -1;
        yield* automations.publish({ id, baseVersion: publishedVersion, revision });
      }).pipe(
        Effect.provide(
          Automations.layer.pipe(
            Layer.provide(ServerSettings.layerTest({ automationsEnabled: true })),
          ),
          { local: true },
        ),
      );
      expect(yield* listed).toEqual([["Arthur's", 1]]);
      const refused = yield* withMcp((mcp) =>
        mcp.deleteScheduledTask(arthur, { scheduledTaskId: own }),
      ).pipe(Effect.flip);
      expect(refused.message).toContain("ask them to delete it");
      const paused = yield* withMcp((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId: own, enabled: false, prompt: "Less" }),
      );
      expect([paused.enabled, paused.addedSteps]).toEqual([false, 1]);
      // The user still can.
      yield* Effect.flatMap(Schedules.ScheduledTaskService, (tasks) => tasks.delete({ id: own }));
      expect(yield* listed).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a bot schedules no interval under 15 minutes", () =>
    Effect.gen(function* () {
      const own = yield* seed({ title: "Arthur's", botId: "arthur" });
      const fiveMinutes = { type: "interval", everyMs: 5 * 60_000 } as const;
      const message = "Bots can't run more often than every 15 minutes.";
      const created = yield* withMcp((mcp) =>
        mcp.scheduleTask(arthur, { prompt: "Check CI", schedule: fiveMinutes }),
      ).pipe(Effect.flip);
      expect(created.message).toBe(message);
      const edited = yield* withMcp((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId: own, schedule: fiveMinutes }),
      ).pipe(Effect.flip);
      expect(edited.message).toBe(message);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a bot keeps at most 20 active automations", () =>
    Effect.gen(function* () {
      for (let index = 0; index < 20; index++) {
        yield* seed({ title: `Arthur ${index}`, botId: "arthur" });
      }
      const pausedOwn = yield* seed({ title: "Arthur paused", botId: "arthur", enabled: false });
      // Camille's and unowned tasks do not count toward Arthur's.
      yield* seed({ title: "Camille's", botId: "camille" });
      const message = "Arthur already has 20 active automations. Delete or pause one first.";
      const hourly = { type: "interval", everyMs: 3_600_000 } as const;
      const created = yield* withMcp((mcp) =>
        mcp.scheduleTask(arthur, { prompt: "One more", schedule: hourly }),
      ).pipe(Effect.flip);
      expect(created.message).toBe(message);
      const resumed = yield* withMcp((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId: pausedOwn, enabled: true }),
      ).pipe(Effect.flip);
      expect(resumed.message).toBe(message);
      // A paused one can still be edited, and a new one can be saved paused.
      yield* withMcp((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId: pausedOwn, prompt: "Edited" }),
      );
      yield* withMcp((mcp) =>
        mcp.scheduleTask(arthur, { prompt: "Later", schedule: hourly, enabled: false }),
      );
      const camille = yield* withMcp((mcp) =>
        mcp.scheduleTask(inThread("camille"), { prompt: "Camille's next", schedule: hourly }),
      );
      expect(yield* storedBot(camille.scheduledTaskId)).toBe("camille");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an agent outside a bot's thread schedules, lists and deletes as before", () =>
    Effect.gen(function* () {
      const agent = inThread("plain");
      yield* seed({ title: "Arthur's", botId: "arthur" });
      yield* seed({ title: "Elsewhere", projectId: otherProject });
      const task = yield* withMcp((mcp) =>
        mcp.scheduleTask(agent, {
          prompt: "Every minute",
          schedule: { type: "interval", everyMs: 60_000 },
        }),
      );
      expect(yield* storedBot(task.scheduledTaskId)).toBeUndefined();
      const { tasks } = yield* withMcp((mcp) => mcp.listScheduledTasks(agent, {}));
      expect(tasks.map((listed) => listed.title).toSorted()).toEqual(["Arthur's", "Every minute"]);
      const arthurs = tasks.find((listed) => listed.title === "Arthur's");
      if (arthurs === undefined) return expect.unreachable();
      yield* withMcp((mcp) =>
        mcp.deleteScheduledTask(agent, { scheduledTaskId: arthurs.scheduledTaskId }),
      );
      expect(yield* storedBot(arthurs.scheduledTaskId)).toBeUndefined();
    }).pipe(Effect.provide(layer)),
  );
});

/** A linked environment's agent, working for `bot` there. */
const linkedFrom = (bot: string): McpInvocationScope => ({
  ...client,
  requestNamespace: `linked:${bot}`,
  client: {
    sessionId: "link",
    label: "Laptop",
    access: "full-access",
    linked: true,
    senderBotId: BotId.make(bot),
  },
});

describe("scheduled task tools in a thread opened from a bot's work", () => {
  it.effect("don't name the bot of another space that owns an automation", () =>
    Effect.gen(function* () {
      const camilles = yield* seed({ title: "Camille's", botId: "camille" });
      const refused = yield* withMcp((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId: camilles, enabled: false }),
      ).pipe(Effect.flip, Effect.provideService(BotSpaces, botSpaces("camille")));
      expect(refused.message).toBe(
        "This automation belongs to another bot. You can only change your own.",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("act as that bot", () =>
    Effect.gen(function* () {
      yield* seed({ title: "Arthur's", botId: "arthur" });
      const camilles = yield* seed({ title: "Camille's", botId: "camille" });
      const belongsToCamille = "This automation belongs to Camille. You can only change your own.";
      const caller = inThread("from-arthur");
      const { tasks } = yield* withMcp((mcp) => mcp.listScheduledTasks(caller, {}));
      expect(tasks.map((task) => task.title)).toEqual(["Arthur's"]);
      const edited = yield* withMcp((mcp) =>
        mcp.updateScheduledTask(caller, { scheduledTaskId: camilles, enabled: false }),
      ).pipe(Effect.flip);
      expect(edited.message).toBe(belongsToCamille);
      const deleted = yield* withMcp((mcp) =>
        mcp.deleteScheduledTask(caller, { scheduledTaskId: camilles }),
      ).pipe(Effect.flip);
      expect(deleted.message).toBe(belongsToCamille);
      const tooOften = yield* withMcp((mcp) =>
        mcp.scheduleTask(caller, {
          prompt: "Check CI",
          schedule: { type: "interval", everyMs: 5 * 60_000 },
        }),
      ).pipe(Effect.flip);
      expect(tooOften.message).toBe("Bots can't run more often than every 15 minutes.");
      const created = yield* withMcp((mcp) =>
        mcp.scheduleTask(caller, {
          prompt: "Check CI",
          schedule: { type: "interval", everyMs: 15 * 60_000 },
        }),
      );
      expect(yield* storedBot(created.scheduledTaskId)).toBe("arthur");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a linked environment's Arthur touches nothing of this environment's Arthur", () =>
    Effect.gen(function* () {
      // An "arthur" lives on both environments; the linked one is not this one.
      const arthurs = yield* seed({ title: "Arthur's", botId: "arthur" });
      const unowned = yield* seed({ title: "No bot" });
      const refusal =
        "You work for a bot of a linked environment. Its automations live on that environment, so you cannot schedule or change any here.";
      for (const caller of [linkedFrom("arthur"), inThread("linked-from-arthur")]) {
        expect((yield* withMcp((mcp) => mcp.listScheduledTasks(caller, {}))).tasks).toEqual([]);
        for (const id of [arthurs, unowned]) {
          const edited = yield* withMcp((mcp) =>
            mcp.updateScheduledTask(caller, { scheduledTaskId: id, enabled: false }),
          ).pipe(Effect.flip);
          expect(edited.message).toBe(refusal);
          const deleted = yield* withMcp((mcp) =>
            mcp.deleteScheduledTask(caller, { scheduledTaskId: id }),
          ).pipe(Effect.flip);
          expect(deleted.message).toBe(refusal);
        }
        const created = yield* withMcp((mcp) =>
          mcp.scheduleTask(caller, {
            projectId: threadProject,
            prompt: "Check CI",
            schedule: { type: "interval", everyMs: 15 * 60_000 },
          }),
        ).pipe(Effect.flip);
        expect(created.message).toBe(refusal);
      }
      const { tasks } = yield* Schedules.ScheduledTaskService.pipe(
        Effect.flatMap((schedules) => schedules.list()),
      );
      // Both still there and still on.
      expect(
        tasks
          .filter((task) => task.enabled)
          .map((task) => task.title)
          .toSorted(),
      ).toEqual(["Arthur's", "No bot"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a thread without a bot reads as none, however long its lineage", () =>
    Effect.gen(function* () {
      yield* seed({ title: "Camille's", botId: "camille" });
      const { tasks } = yield* withMcp((mcp) => mcp.listScheduledTasks(inThread("deep"), {}));
      expect(tasks.map((task) => task.title)).toEqual(["Camille's"]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("scheduled task tools of a bot under protection", () => {
  const hourly = { type: "interval", everyMs: 3_600_000 } as const;
  const refusedBase = new BotAccount.BotAccountError({ reason: "Protection is on: no such base." });
  /** As with protection on: Arthur works in `threadProject`, and only local branches are bases. */
  const withProtection = <A, E>(
    use: (mcp: Mcp.OrchestratorMcpService["Service"]) => Effect.Effect<A, E>,
    options: { readonly projects?: ReadonlyArray<ProjectId>; readonly asker?: string } = {},
  ) =>
    Mcp.OrchestratorMcpService.pipe(
      Effect.flatMap(use),
      Effect.provide(
        Mcp.layer.pipe(
          Layer.provide(
            Layer.mock(BotMail.BotMail)({
              sendersInto: () =>
                Effect.succeed(
                  options.asker === undefined
                    ? []
                    : [{ botId: options.asker, threadId: ThreadId.make("thread:gone") }],
                ),
            }),
          ),
          Layer.provide(
            Layer.mock(Launch.ThreadLaunchService)({
              botsWorkspace: ({ workspaceStrategy }) =>
                workspaceStrategy?.type === "worktree" &&
                workspaceStrategy.baseRef.startsWith("origin/")
                  ? Effect.fail(refusedBase)
                  : Effect.succeedSome({ type: "worktree", baseRef: "release" }),
            }),
          ),
          Layer.provide(
            Layer.mock(Git.GitVcsDriver)({
              resolvePrimaryRemoteName: () => Effect.succeed("origin"),
              resolveDefaultBranchName: () => Effect.succeed("main"),
              resolveCommit: () => Effect.succeed({ commitSha: "a".repeat(40) }),
            }),
          ),
          Layer.provide(
            Layer.mock(Bots.Bots)({
              get: (id) =>
                Effect.succeed({
                  ...bot(id, "Arthur"),
                  projects: options.projects ?? [threadProject],
                }),
            }),
          ),
          Layer.merge(
            Layer.mock(BotAccount.BotAccount)({
              bound: () => true,
              runsAsOwner: () => false,
              launch: () => undefined,
              release: () => {},
              isOn: Effect.succeed(true),
            }),
          ),
        ),
      ),
    );
  const elsewhere = { prompt: "Sort the issues", schedule: hourly, bindToCurrentThread: false };
  const storedTask = (id: string) =>
    Schedules.ScheduledTaskService.pipe(
      Effect.flatMap((schedules) => schedules.list()),
      Effect.map(({ tasks }) => Option.fromNullishOr(tasks.find((task) => task.id === id))),
    );

  it.effect("a new thread's task gets a worktree from a branch the bots' copy has", () =>
    Effect.gen(function* () {
      const created = yield* withProtection((mcp) => mcp.scheduleTask(arthur, elsewhere));
      const task = Option.getOrThrow(yield* storedTask(created.scheduledTaskId));
      expect(task.workspaceStrategy).toEqual({ type: "worktree", baseRef: "release" });
      expect([task.botId, task.threadId]).toEqual(["arthur", null]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a prompt a bot writes is noted as that bot's, at creation and at a change", () =>
    Effect.gen(function* () {
      const inItself = { prompt: "Look again", schedule: hourly };
      const { scheduledTaskId } = yield* withProtection((mcp) =>
        mcp.scheduleTask(arthur, inItself),
      );
      // A thread opened from a bot's work writes for that bot too.
      yield* withProtection((mcp) =>
        mcp.scheduleTask(inThread("from-arthur"), { ...inItself, prompt: "For Arthur" }),
      );
      const owners = yield* seed({ title: "The owner's", botId: "arthur" });
      yield* withProtection((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId: owners, title: "Renamed" }),
      );
      const written = SqlClient.SqlClient.pipe(
        Effect.flatMap(
          (sql) =>
            sql<{ readonly prompt: string }>`
              SELECT prompt, bot_id AS bot FROM automation_bot_prompts ORDER BY prompt
            `,
        ),
      );
      const both = [
        { prompt: "For Arthur", bot: "arthur" },
        { prompt: "Look again", bot: "arthur" },
      ];
      expect(yield* written).toEqual(both);
      yield* withProtection((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId: owners, prompt: "Another" }),
      );
      yield* withProtection((mcp) =>
        mcp.updateScheduledTask(arthur, { scheduledTaskId, prompt: "Once more" }),
      );
      expect(yield* written).toEqual([
        { prompt: "Another", bot: "arthur" },
        ...both,
        { prompt: "Once more", bot: "arthur" },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a project that isn't the bot's is refused, at creation and at a change", () =>
    Effect.gen(function* () {
      const refused = yield* withProtection((mcp) => mcp.scheduleTask(arthur, elsewhere), {
        projects: [],
      }).pipe(Effect.flip);
      expect(refused.message).toContain("only in its own projects");
      const own = yield* seed({ title: "Arthur's", botId: "arthur" });
      const edited = yield* withProtection(
        (mcp) => mcp.updateScheduledTask(arthur, { scheduledTaskId: own, prompt: "More" }),
        { projects: [] },
      ).pipe(Effect.flip);
      expect(edited.message).toContain("only in its own projects");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a thread that may do less than its bot schedules in itself only", () =>
    Effect.gen(function* () {
      const inItself = { prompt: "Look again", schedule: hourly };
      for (const [caller, options] of [
        // Opened from a bot's work, and one another bot wrote to.
        [inThread("from-arthur"), {}],
        [arthur, { asker: "camille" }],
      ] as const) {
        const refused = yield* withProtection(
          (mcp) => mcp.scheduleTask(caller, elsewhere),
          options,
        ).pipe(Effect.flip);
        expect(refused.message).toContain("must run in it");
        const kept = yield* withProtection((mcp) => mcp.scheduleTask(caller, inItself), options);
        const task = Option.getOrThrow(yield* storedTask(kept.scheduledTaskId));
        expect(task.threadId).toBe(caller.thread?.threadId);
        // Nor by unbinding it afterwards.
        const unbound = yield* withProtection(
          (mcp) =>
            mcp.updateScheduledTask(caller, {
              scheduledTaskId: kept.scheduledTaskId,
              bindToCurrentThread: false,
            }),
          options,
        ).pipe(Effect.flip);
        expect(unbound.message).toContain("must run in it");
      }
    }).pipe(Effect.provide(layer)),
  );
});

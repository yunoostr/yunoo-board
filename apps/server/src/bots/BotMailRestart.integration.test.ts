import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  botMailThreadMessageId,
  type BotMessage,
  type BotMessageId,
  CommandId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderRuntimeRecoveryService from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import { RESENT_PROMPT_NOTE } from "../orchestration-v2/RestartBackgroundNote.ts";
import type { CapturedTurn } from "../orchestration-v2/testkit/CapturingCodexAdapter.ts";
import { copyAsKilled, type Cut, layerServer } from "../orchestration-v2/testkit/KilledServer.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";
import * as BotMail from "./BotMail.ts";
import * as Bots from "./Bots.ts";

const codex = ProviderInstanceId.make("codex");
const modelSelection = { instanceId: codex, model: "gpt-5.1-codex" };
const projectId = ProjectId.make("project:mail");
const arthurThread = ThreadId.make("thread:arthur");
const BODY = "Publish the notes";

const bot = (id: string, name: string): BotDetails => ({
  id: BotId.make(id),
  name,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [projectId],
  model: modelSelection,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-29T00:00:00.000Z",
  updatedAt: "2026-12-29T00:00:00.000Z",
  instructions: "",
  folder: `/bots/${id}`,
});
const team = [bot("arthur", "Arthur"), bot("camille", "Camille")];

const provider: ServerProvider = {
  instanceId: codex,
  driver: ProviderDriverKind.make("codex"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-29T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [],
};

const project = {
  id: projectId,
  title: "Mail",
  workspaceRoot: "/repo",
  repositoryIdentity: null,
  faviconPath: null,
  defaultModelSelection: modelSelection,
  defaultThreadEnvMode: null,
  scripts: [],
  trackedFolders: [],
  pinnedAt: null,
  archivedAt: null,
  createdAt: "2026-12-29T00:00:00.000Z",
  updatedAt: "2026-12-29T00:00:00.000Z",
  deletedAt: null,
};

/** The bot mail, thread launches and orchestrator of one server. Git and the bots' files are fake. */
const layerMailServer = (worktree: string, server: Parameters<typeof layerServer>[0]) =>
  BotMail.layer.pipe(
    Layer.provide(
      Layer.mock(Bots.Bots)({
        list: Effect.succeed({ bots: team, broken: [] }),
        get: (id) => {
          const found = team.find((candidate) => candidate.id === id);
          return found === undefined
            ? Effect.fail(new BotNotFoundError({ id }))
            : Effect.succeed(found);
        },
      }),
    ),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provide(ThreadLaunchService.layer),
    Layer.provideMerge(ThreadManagementService.layer),
    Layer.provide(
      Layer.mergeAll(
        CommandReceiptStore.layer,
        ProviderRegistryMock.layer([provider]),
        WorktreeSetupTracker.layer,
        Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({ get: () => Effect.succeed(null) }),
        Layer.mock(TerminalManager.TerminalManager)({ close: () => Effect.void }),
        Layer.mock(CheckpointStore.CheckpointStore)({
          isGitRepository: () => Effect.succeed(true),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: () => Effect.succeedSome(project),
        }),
        Layer.mock(GitWorkflow.GitWorkflowService)({
          repositoryRoot: () => Effect.succeed(project.workspaceRoot),
          createWorktree: (input) =>
            Effect.succeed({
              worktree: { path: worktree, refName: input.newRefName ?? "task", headSha: "abc" },
            }),
          hasCommit: () => Effect.succeed(true),
          currentBranch: () => Effect.succeed("main"),
          remoteExists: () => Effect.succeed(false),
          listLocalBranchNames: () => Effect.succeed([]),
        }),
        Layer.succeed(ProjectSetupScriptRunner.ProjectSetupScriptRunner, {
          runForThread: () => Effect.succeed({ status: "no-script" as const }),
        }),
        Layer.mock(TextGeneration.TextGeneration)({
          generateBranchName: () => Effect.succeed({ branch: "task" }),
        }),
        Layer.mock(TaskFolders.TaskFolders)({ plan: () => Effect.succeed(null) }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          isScratchProject: () => Effect.succeed(false),
          folderForThread: () => Effect.succeedNone,
        }),
      ),
    ),
    Layer.provideMerge(layerServer(server)),
    Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
  );

const mail = BotMail.BotMail;
const orchestrator = Orchestrator.OrchestratorV2;

const latestRun = (threadId: ThreadId) =>
  orchestrator.use((engine) =>
    Effect.map(engine.getThreadProjection(threadId), ({ runs }) => runs.at(-1)),
  );

/** Waits for the thread's turn to end, however it ends. */
const ended = (threadId: ThreadId) =>
  EventSink.EventSinkV2.use((sink) =>
    sink.stream({ threadId, afterSequence: 0, eventType: "run.updated" }).pipe(
      Stream.filter(
        ({ event }) =>
          event.type === "run.updated" &&
          ["completed", "cancelled", "interrupted"].includes(event.payload.status),
      ),
      Stream.runHead,
    ),
  );

const threadOf = (message: BotMessage) => message.toThreadId ?? ThreadId.make("missing");

/** `owner's answer`: the person's answer in place of the bot that was asked. */
type Mail = BotMessage["type"] | "owner's answer";

/** Sends one mail and kills the server at each cut in turn. The last server finishes the work. */
const mailAcross = (
  type: Mail,
  cuts: ReadonlyArray<Cut>,
  options: {
    /** The user stops the recipient's turn just before the first kill. */
    readonly stopped?: boolean;
    /** The first kill comes before the mail is noted as delivered. */
    readonly unnoted?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "bot-mail-restart-" });
    const worktree = path.join(directory, "worktree");
    yield* fs.makeDirectory(worktree);
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const answers = type === "reply" || type === "owner's answer";
    const send = Effect.gen(function* () {
      const { answerInPlace, get, send } = yield* mail;
      const sql = yield* SqlClient.SqlClient;
      const write = (kind: "question" | "handoff") =>
        send({
          fromThreadId: arthurThread,
          to: "camille",
          type: kind,
          subject: "Notes",
          body: answers ? "Are the notes ready?" : BODY,
        });
      yield* (yield* orchestrator).dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("create"),
        threadId: arthurThread,
        projectId,
        title: "Arthur",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        botId: team[0]!.id,
      });
      if (type === "question" || type === "handoff") {
        return Effect.map(write(type), ({ message }) => message);
      }
      const asked = (yield* write("question")).message;
      yield* ended(threadOf(asked));
      if (type === "owner's answer") {
        return Effect.gen(function* () {
          yield* answerInPlace({ messageId: asked.id, text: BODY });
          const [answer] = yield* sql<{ readonly id: BotMessageId }>`
            SELECT message_id AS "id" FROM bot_messages WHERE from_owner = 1
          `;
          return (answer && (yield* get(answer.id))) ?? assert.fail("no answer was stored");
        });
      }
      return Effect.map(
        send({
          fromThreadId: threadOf(asked),
          to: "arthur",
          type,
          subject: "Re: Notes",
          body: BODY,
          inReplyTo: asked.id,
        }),
        ({ message }) => message,
      );
    });

    let databasePath = path.join(directory, "state-0.sqlite");
    let sent: BotMessage | undefined;
    for (const [index, at] of cuts.entries()) {
      const armed = yield* Ref.make(index > 0);
      const reached = yield* Deferred.make<void>();
      // An owner's answer starts two turns at once: the bot that asked reads it, and the bot it
      // stands in for is told. The kill waits until both are on their way.
      const waitsFor = type === "owner's answer" ? 2 : 1;
      const stalled = new Set<ThreadId>();
      const stall = Effect.fnUntraced(function* (threadId: ThreadId) {
        if (!(yield* Ref.get(armed))) return;
        stalled.add(threadId);
        if (stalled.size === waitsFor) yield* Deferred.succeed(reached, undefined);
        return yield* Effect.never;
      });
      const killed = path.join(directory, `state-${index + 1}.sqlite`);
      yield* Effect.gen(function* () {
        if (index > 0) {
          yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService.use(
            (recovery) => recovery.recover,
          );
        }
        yield* Effect.forkScoped(EffectWorker.runDaemon);
        if (index === 0) {
          const ready = yield* send;
          yield* Ref.set(armed, true);
          sent = yield* ready;
        }
        yield* Deferred.await(reached);
        if (index === 0 && options.stopped === true && sent !== undefined) {
          const threadId = threadOf(sent);
          const run = yield* latestRun(threadId);
          if (run === undefined) return assert.fail("the mail started no turn");
          yield* (yield* orchestrator).dispatch({
            type: "run.interrupt",
            commandId: CommandId.make("stop"),
            threadId,
            runId: run.id,
          });
        }
        if (index === 0 && options.unnoted === true && sent !== undefined) {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
            UPDATE bot_messages
            SET status = 'sent', to_thread_id = ${answers ? sent.toThreadId : null}
            WHERE message_id = ${sent.id}
          `;
          yield* sql`
            UPDATE bot_messages SET status = 'delivered' WHERE message_id = ${sent.inReplyTo}
          `;
        }
        yield* copyAsKilled(databasePath, killed);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerMailServer(worktree, { databasePath, modelSelection, turns, cut: { at, stall } }),
        ),
      );
      databasePath = killed;
    }
    if (sent === undefined) return assert.fail("no mail was sent");
    const target = threadOf(sent);
    const messageId = botMailThreadMessageId(sent.id);
    return yield* Effect.gen(function* () {
      const { recover } = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      yield* recover;
      yield* Effect.forkScoped(EffectWorker.runDaemon);
      const { catchUp } = yield* mail;
      yield* catchUp;
      yield* ended(target);
      yield* catchUp;
      yield* ended(arthurThread).pipe(Effect.when(Effect.succeed(!answers)));
      const sql = yield* SqlClient.SqlClient;
      const engine = yield* orchestrator;
      const threads = yield* sql<{ readonly id: string }>`
        SELECT thread_id AS "id" FROM orchestration_v2_projection_threads
      `;
      const stored = yield* sql<{ readonly type: string; readonly body: string }>`
        SELECT type, body FROM bot_messages ORDER BY created_at
      `;
      const projection = yield* engine.getThreadProjection(target);
      return {
        prompts: (yield* Ref.get(turns))
          .filter((turn) => turn.threadId === target && turn.text.includes(BODY))
          .map((turn) => turn.text),
        copies: projection.messages.filter((message) => message.id === messageId).length,
        status: projection.runs.find((run) => run.userMessageId === messageId)?.status,
        threads: threads.length,
        told: (yield* sql<{ readonly id: string }>`
          SELECT message_id AS "id" FROM orchestration_v2_projection_messages
          WHERE message_id LIKE ${`${OWN_MESSAGE.answeredInPlace}%`}
        `).length,
        stored: stored.map((row) => `${row.type}: ${row.body}`),
      };
    }).pipe(
      Effect.scoped,
      Effect.provide(layerMailServer(worktree, { databasePath, modelSelection, turns })),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const noted = (prompts: ReadonlyArray<string>) =>
  prompts.map((prompt) => prompt.split(RESENT_PROMPT_NOTE).length - 1);

/**
 * What the two bots wrote to each other once the work is over: nothing twice. A turn the restart
 * cancelled would say so instead of the fake provider's answer.
 */
const ANSWER = "reply: Done.";
const exchange = {
  question: [`question: ${BODY}`, ANSWER],
  handoff: [`handoff: ${BODY}`, ANSWER],
  reply: ["question: Are the notes ready?", `reply: ${BODY}`],
  "owner's answer": ["question: Are the notes ready?", `reply: ${BODY}`],
};

it.live.each(["question", "handoff", "reply", "owner's answer"] as const)(
  "sends the %s again, with a warning, when the server died as it was sent",
  (type) =>
    Effect.gen(function* () {
      const result = yield* mailAcross(type, ["after-send"]);
      assert.deepEqual(noted(result.prompts), [0, 1]);
      assert.strictEqual(result.status, "completed");
      assert.strictEqual(result.copies, 1);
      assert.strictEqual(result.threads, 2);
      assert.deepEqual(result.stored, exchange[type]);
    }),
);

it.live.each(["question", "handoff", "reply", "owner's answer"] as const)(
  "sends the %s the provider never got as if nothing happened",
  (type) =>
    Effect.gen(function* () {
      const result = yield* mailAcross(type, ["before-send"]);
      assert.deepEqual(noted(result.prompts), [0]);
      assert.strictEqual(result.status, "completed");
      assert.strictEqual(result.threads, 2);
      assert.deepEqual(result.stored, exchange[type]);
    }),
);

it.live("still warns when the mail was in a session that replaced a lost one", () =>
  Effect.gen(function* () {
    const result = yield* mailAcross("handoff", ["after-resend"]);
    assert.deepEqual(noted(result.prompts), [0, 1]);
    assert.strictEqual(result.threads, 2);
    assert.deepEqual(result.stored, exchange.handoff);
  }),
);

it.live("warns once each time the server dies again as the mail is sent", () =>
  Effect.gen(function* () {
    const result = yield* mailAcross("handoff", ["after-send", "after-send"]);
    assert.deepEqual(noted(result.prompts), [0, 1, 1]);
    assert.strictEqual(result.threads, 2);
    assert.deepEqual(result.stored, exchange.handoff);
  }),
);

it.live.each(["handoff", "reply", "owner's answer"] as const)(
  "delivers the %s once when the server died before it noted the delivery",
  (type) =>
    Effect.gen(function* () {
      const result = yield* mailAcross(type, ["after-send"], { unnoted: true });
      assert.deepEqual(noted(result.prompts), [0, 1]);
      assert.strictEqual(result.copies, 1);
      assert.strictEqual(result.told, type === "owner's answer" ? 1 : 0);
      assert.strictEqual(result.threads, 2);
      assert.deepEqual(result.stored, exchange[type]);
    }),
);

it.live.each(["handoff", "reply"] as const)(
  "leaves the %s alone when the user stopped its thread just before the server died",
  (type) =>
    Effect.gen(function* () {
      const result = yield* mailAcross(type, ["after-send"], { stopped: true });
      assert.deepEqual(noted(result.prompts), [0]);
      assert.strictEqual(result.status, "interrupted");
      assert.strictEqual(result.threads, 2);
    }),
);

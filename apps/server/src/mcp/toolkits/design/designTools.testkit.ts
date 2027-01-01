// The design tools as a bot's agent calls them, on the real service and a store in memory.
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  type ChatAttachment,
  DesignElementId,
  type DesignOperation,
  type DesignTarget,
  EnvironmentId,
  MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type Project,
  ProjectId,
  ProviderInstanceId,
  RunId,
  type TerminalSummary,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
// oxlint-disable-next-line yunoo/no-raw-mcp-registration -- it calls the tools McpHttpServer registered and registers none.
import { McpSchema, McpServer } from "effect/ai";

import * as Bots from "../../../bots/Bots.ts";
import * as ServerConfig from "../../../config.ts";
import * as DesignAssets from "../../../design/assets/DesignAssets.ts";
import * as DesignFiles from "../../../design/DesignFiles.ts";
import * as DesignGestures from "../../../design/DesignGestures.ts";
import * as DesignPictures from "../../../design/picture/DesignPictures.ts";
import * as ShownCards from "../../../orchestration-v2/ShownCards.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as PullRequestService from "../../../pullRequest/PullRequestService.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as WorkspaceFileSystem from "../../../workspace/WorkspaceFileSystem.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ShowHandlers from "../show/handlers.ts";
import { ShowToolkit } from "../show/tools.ts";

const app = ProjectId.make("project:app");
const site = ProjectId.make("project:site");
export const painter = BotId.make("painter");
export const threadId = (name: string) => ThreadId.make(`thread:${name}`);
const runId = (name: string) => RunId.make(`run:${name}`);
export const inApp: DesignTarget = { type: "project", projectId: app };
const owner: DesignFiles.DesignCaller = { type: "owner" };

/** `own` is the painter's thread in the app's project, `other` one in a project it has no part in. */
export const makeWorld = () => {
  const threads = new Map<ThreadId, OrchestrationV2ThreadShell>();
  const stopped = new Set<RunId>();
  const runs: Array<Partial<OrchestrationV2Run>> = [];
  const messages: Array<Partial<OrchestrationV2ConversationMessage>> = [];
  const put = (name: string, change: Partial<OrchestrationV2ThreadShell>) => {
    const id = threadId(name);
    const latestRunId = change.activeRunId ?? threads.get(id)?.latestRunId ?? runId(name);
    const before = threads.get(id) ?? {
      ...liveThreadShell(id, { activeRunId: runId(name) }),
      projectId: app,
      botId: painter,
    };
    threads.set(id, { ...before, latestRunId, ...change });
  };
  put("own", {});
  put("other", { projectId: site });
  return {
    threads,
    put,
    runs,
    messages,
    /** The next run of the thread, with the message that asked for it. */
    turn: (
      name: string,
      message: Partial<OrchestrationV2ConversationMessage>,
      run: Partial<OrchestrationV2Run> = {},
    ) => {
      const ordinal = runs.length + 1;
      const id = RunId.make(`run:${name}:${ordinal}`);
      const messageId = MessageId.make(`message:${name}:${ordinal}`);
      runs.push({ id, ordinal, userMessageId: messageId, ...run });
      messages.push({ id: messageId, runId: id, text: "", ...message });
      put(name, { activeRunId: id });
      return id;
    },
    /** The bot's turn is over, and its background subagent goes on. */
    leaveInBackground: (name: string) =>
      put(name, {
        activeRunId: null,
        pendingBackgroundTasks: [
          {
            taskId: "subagent",
            kind: "subagent",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
        ],
      }),
    /**
     * Stop, as the orchestrator records it: on the turn that runs, else on the last one, whose
     * background work it stops. That work goes on until its agent hears of it.
     */
    stop: (name: string) => {
      const { activeRunId, latestRunId } = threads.get(threadId(name))!;
      stopped.add((activeRunId ?? latestRunId)!);
    },
    stopped,
    /** The files of each thread's conversation. */
    attached: new Map<ThreadId, ReadonlyArray<ChatAttachment>>(),
    /** Runs right before each change a bot makes reaches the design file. */
    beforeChange: { run: Effect.void as Effect.Effect<void, never, DesignFiles.DesignFiles> },
    /** What draws an element for a bot: nothing, unless a test says so. */
    picture: ((_) =>
      Effect.succeed({
        missing: "No browser.",
      })) as DesignPictures.DesignPictures["Service"]["take"],
    /** The cards written in the chats, in order. */
    cards: [] as Array<ShownCards.ShownCard>,
    project: {} as Partial<Project>,
    /** What is on the machine beside the design, for a bot to show. */
    files: new Set<string>(),
    terminals: [] as Array<TerminalSummary>,
    pullRequests: {} as Partial<PullRequestService.PullRequestService["Service"]>,
  };
};
export type World = ReturnType<typeof makeWorld>;

const layerFiles = (world: World) =>
  Layer.effect(
    DesignFiles.DesignFiles,
    Effect.gen(function* () {
      const files = yield* DesignFiles.DesignFiles;
      return DesignFiles.DesignFiles.of({
        ...files,
        apply: (input, caller, stillAllowed, answer) =>
          (caller.type === "bot"
            ? world.beforeChange.run.pipe(Effect.provideService(DesignFiles.DesignFiles, files))
            : Effect.void
          ).pipe(Effect.andThen(files.apply(input, caller, stillAllowed, answer))),
      });
    }),
  ).pipe(Layer.provide(DesignFiles.layer));

const layerServices = (world: World, designEnabled: boolean) =>
  Layer.mergeAll(DesignAssets.layer, DesignGestures.layer).pipe(
    Layer.provideMerge(
      Layer.mock(DesignPictures.DesignPictures)({ take: (input) => world.picture(input) }),
    ),
    Layer.provideMerge(
      Layer.mock(ShownCards.ShownCards)({
        write: (card) =>
          Effect.sync(() => {
            world.cards.push(card);
            return true;
          }),
      }),
    ),
    Layer.provideMerge(layerFiles(world)),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(Bots.Bots)({
          get: (id) =>
            id === painter
              ? Effect.succeed({ id, name: "Painter", projects: [app] } as unknown as BotDetails)
              : Effect.fail(new BotNotFoundError({ id })),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(world.threads.get(id) ?? null),
          getThreadRecords: ((
            id: ThreadId,
            fields: ReadonlyArray<string>,
            filter: {
              readonly runIds?: ReadonlyArray<RunId>;
              readonly messageIds?: ReadonlyArray<MessageId>;
              readonly messageRunIds?: ReadonlyArray<RunId>;
              readonly turnItemRunIds?: ReadonlyArray<RunId>;
            } = {},
          ) =>
            Effect.succeed({
              runs: !fields.includes("runs")
                ? []
                : filter.runIds === undefined
                  ? world.runs
                  : filter.runIds.map(
                      (id) => world.runs.find((run) => run.id === id) ?? { id, userMessageId: id },
                    ),
              messages: !fields.includes("messages")
                ? []
                : filter.messageIds === undefined && filter.messageRunIds === undefined
                  ? [{ attachments: world.attached.get(id) ?? [] }]
                  : world.messages.filter(
                      ({ id, runId }) =>
                        filter.messageIds?.some((each) => each === id) === true ||
                        filter.messageRunIds?.some((each) => each === runId) === true,
                    ),
              turnItems: (filter.turnItemRunIds ?? [])
                .filter((run) => world.stopped.has(run))
                .map((run) => ({ type: "run_interrupt_request", runId: run, status: "completed" })),
            })) as never,
          streamDomainEvents: Stream.never,
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: (id) =>
            Effect.succeedSome({
              id,
              workspaceRoot: `/work/${id}`,
              ...world.project,
            } as unknown as Project),
        }),
        ServerSettings.layerTest({ designEnabled }),
        Layer.mock(PullRequestService.PullRequestService)(world.pullRequests),
        Layer.mock(TerminalManager.TerminalManager)({
          listMetadata: Effect.sync(() => world.terminals),
        }),
        Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({
          getMetadata: ({ paths }) =>
            Effect.succeed({
              entries: paths.map((path) => (world.files.has(path) ? { kind: "file" } : null)),
            }),
        }),
      ),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "design-tools-" })),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(NodeServices.layer),
  );

export const registration = Layer.mergeAll(
  McpHttpServer.layerDesignTools,
  McpHttpServer.toolkitRegistration(ShowToolkit, ShowHandlers.layer),
);

export const layerWorld = (world: World, designEnabled = true) =>
  registration.pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provideMerge(layerServices(world, designEnabled)),
  );

export const scopeOf = (name: string): McpInvocationContext.McpThreadInvocationScope => ({
  environmentId: EnvironmentId.make("here"),
  requestNamespace: name,
  thread: {
    threadId: threadId(name),
    providerSessionId: name,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set<McpInvocationContext.McpCapability>(["orchestration", "bot-memory"]),
  issuedAt: 1,
  design: true,
});

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "scripted-bot", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "scripted-bot", version: "1" },
  },
  getClient: Effect.die("unused"),
});

export interface Answer {
  readonly isError: boolean;
  /** What the agent reads. */
  readonly text: string;
  readonly data: {
    readonly [key: string]: never;
  } & {
    readonly code: string;
    readonly message: string;
    readonly note: string;
    readonly version: number;
    readonly created: ReadonlyArray<{
      readonly key?: string;
      readonly id: string;
      readonly version: number;
    }>;
    readonly element: Answer["data"];
    readonly settings: Record<string, unknown>;
    readonly holds: { readonly count: number; readonly code: string };
    /** What the library lists, on the first part of a list. */
    readonly saved?: string;
    readonly leftOut: ReadonlyArray<string>;
    readonly elements: string;
    readonly total: number;
    readonly next: string;
    readonly description: string;
    readonly deleted: number;
    readonly id: string;
  };
}

/** Calls a tool as the agent of a thread does. */
export const answerOf = (name: string, args: Record<string, unknown>, thread = "own") =>
  McpServer.McpServer.pipe(
    Effect.flatMap((server) => server.callTool({ name, arguments: args })),
    Effect.map((result) => {
      if (!("content" in result)) throw new Error("the tool asked for something");
      return result;
    }),
    Effect.provideService(McpInvocationContext.McpInvocationContext, scopeOf(thread)),
    Effect.provideService(McpSchema.McpServerClient, client),
  );

/** The same, with what that agent reads. */
export const ask = (name: string, args: Record<string, unknown>, thread = "own") =>
  answerOf(name, args, thread).pipe(
    Effect.map((result): Answer => {
      const content = result.content[0];
      const text = content?.type === "text" ? content.text : "";
      return {
        isError: result.isError === true,
        text,
        data: text.startsWith("{") ? JSON.parse(text) : {},
      };
    }),
  );

let batches = 0;
/** A change made by hand. */
export const byHand = (...operations: ReadonlyArray<DesignOperation>) =>
  DesignFiles.DesignFiles.pipe(
    Effect.flatMap((files) =>
      files.apply({ target: inApp, batchId: `hand-${++batches}`, operations }, owner),
    ),
  );

/** The file as the screen gets it. */
export const theFile = DesignFiles.DesignFiles.pipe(
  Effect.flatMap((files) => files.read(inApp, owner)),
);
export const inFile = (id: string) =>
  Effect.map(theFile, ({ elements }) => elements.find((element) => element.id === id));

/** The hand moves an element, from the version it has now. */
export const dragged = (id: string, x: number) =>
  Effect.gen(function* () {
    const element = (yield* inFile(id))!;
    yield* byHand({
      type: "update",
      id: DesignElementId.make(id),
      expectedVersion: element.version,
      props: { x },
    });
  });

type NewElement = Record<string, unknown>;
const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

/** A phone screen of 40 elements, in the calls a bot would make. */
export const phoneScreen: ReadonlyArray<ReadonlyArray<NewElement>> = (() => {
  const first: Array<NewElement> = [
    {
      key: "phone",
      type: "frame",
      settings: { name: "Walks", ...at(80, 80, 390, 844), fill: "#f7f5f0", radius: 40 },
    },
    {
      parent: "phone",
      type: "text",
      settings: {
        name: "Title",
        ...at(24, 64, 342, 40),
        text: "Good morning",
        fontSize: 32,
        fontWeight: 700,
        fill: "#1d1b16",
      },
    },
    {
      parent: "phone",
      type: "text",
      settings: {
        name: "Subtitle",
        ...at(24, 108, 342, 22),
        text: "Seven walks near you",
        fontSize: 16,
        fill: "#6b675e",
      },
    },
  ];
  const cards = Array.from({ length: 7 }, (_, index): ReadonlyArray<NewElement> => {
    const key = `card-${index}`;
    return [
      {
        key,
        parent: "phone",
        type: "frame",
        settings: {
          name: `Card ${index + 1}`,
          ...at(24, 150 + index * 82, 342, 72),
          fill: "#ffffff",
          radius: 16,
          stroke: { color: "#e6e1d6", width: 1 },
        },
      },
      {
        parent: key,
        type: "rectangle",
        settings: { name: "Photo", ...at(8, 8, 56, 56), fill: "#8fb58a", radius: 12 },
      },
      {
        parent: key,
        type: "text",
        settings: {
          name: "Place",
          ...at(76, 14, 180, 22),
          text: `The lake path ${index + 1}`,
          fontSize: 16,
          fill: "#1d1b16",
        },
      },
      {
        parent: key,
        type: "text",
        settings: {
          name: "Length",
          ...at(76, 38, 180, 18),
          text: `${index + 3} km, easy`,
          fontSize: 13,
          fill: "#6b675e",
        },
      },
      {
        parent: key,
        type: "ellipse",
        settings: { name: "Save", ...at(298, 24, 24, 24), fill: "#f0c36d" },
      },
    ];
  });
  const button: ReadonlyArray<NewElement> = [
    {
      key: "button",
      parent: "phone",
      type: "frame",
      settings: { name: "Button", ...at(24, 752, 342, 56), fill: "#2f6f4f", radius: 28 },
    },
    {
      parent: "button",
      type: "text",
      settings: {
        name: "Label",
        ...at(24, 16, 294, 24),
        text: "Start a walk",
        fontSize: 18,
        align: "center",
        fill: "#ffffff",
      },
    },
  ];
  return [first, ...cards, button];
})();

/** Draws the screen, each call naming the phone by the id the first one gave. */
export const drawPhoneScreen = Effect.gen(function* () {
  const answers: Array<Answer> = [];
  const ids = new Map<string, string>();
  for (const elements of phoneScreen) {
    const answer = yield* ask("design_create", {
      elements: elements.map((element) => ({
        ...element,
        ...(typeof element.parent === "string" && {
          parent: ids.get(element.parent) ?? element.parent,
        }),
      })),
    });
    if (answer.isError) throw new Error(answer.text);
    for (const { key, id } of answer.data.created) if (key !== undefined) ids.set(key, id);
    answers.push(answer);
  }
  return { answers, ids };
});

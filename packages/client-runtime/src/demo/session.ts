import {
  DEFAULT_SERVER_SETTINGS,
  ORCHESTRATION_PROTOCOL_VERSION,
  ORCHESTRATION_V2_WS_METHODS,
  ProviderDriverKind,
  RpcScopeAuthorization,
  WS_METHODS,
  type EnvironmentId,
  type OrchestrationV2Command,
  type ServerConfig,
  type ServerConfigStreamEvent,
  ThreadId,
} from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SynchronizedRef from "effect/SynchronizedRef";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import type { FromClient, FromServer } from "effect/rpc/RpcMessage";
import * as RpcServer from "effect/rpc/RpcServer";

import { WsRpcClientGroup } from "../rpc/clientGroup.ts";
import type { RpcSession } from "../rpc/session.ts";
import type { DemoLocale } from "./content.ts";
import { DEMO_AUTH } from "./environment.ts";
import {
  DEMO_MODEL,
  DEMO_PROVIDER_INSTANCE_ID,
  DEMO_REPLY_DELAY_MS,
  DEMO_WORKSPACE_ROOT,
  type DemoState,
  type DemoTransition,
  demoBotDetails,
  demoBotLayout,
  demoBotList,
  demoInboxList,
  demoMainThreadId,
  demoShellSnapshot,
  demoThreadOfPullRequest,
  demoThreadProjection,
  initialDemoState,
  launchDemoTask,
  markDemoInbox,
  mergeDemoPullRequest,
  respondToDemoRequest,
  sendDemoMessage,
  visitDemoThread,
} from "./scenario.ts";

/** The language of the demo content, read when the demo environment first connects. */
export const DemoContentLocale = Context.Reference<() => DemoLocale>(
  "@yunoo/client-runtime/demo/DemoContentLocale",
  { defaultValue: () => () => "en" },
);

/**
 * Every RPC the demo answers. The others fail as a server that does not know them would, so a
 * screen the demo does not cover shows its usual error instead of hanging.
 */
const DEMO_METHODS = [
  WS_METHODS.serverGetConfig,
  WS_METHODS.serverProbe,
  WS_METHODS.subscribeServerConfig,
  WS_METHODS.subscribeServerLifecycle,
  WS_METHODS.serverReportClientActivity,
  WS_METHODS.serverRefreshProviders,
  WS_METHODS.serverDiscoverSourceControl,
  WS_METHODS.subscribeVcsStatus,
  WS_METHODS.vcsListRefs,
  WS_METHODS.vcsRefreshStatus,
  WS_METHODS.botsList,
  WS_METHODS.botsGet,
  WS_METHODS.botsListSkills,
  WS_METHODS.botsOpenMainThread,
  WS_METHODS.botsReadMemory,
  WS_METHODS.botsSubscribe,
  WS_METHODS.botsLayoutSubscribe,
  WS_METHODS.botMailSubscribe,
  WS_METHODS.inboxList,
  WS_METHODS.inboxSubscribe,
  WS_METHODS.inboxMarkRead,
  WS_METHODS.inboxMarkDone,
  WS_METHODS.pushRegister,
  WS_METHODS.pushUnregister,
  WS_METHODS.pushSetKinds,
  WS_METHODS.pullRequestsRunAction,
  ORCHESTRATION_V2_WS_METHODS.subscribeShell,
  ORCHESTRATION_V2_WS_METHODS.subscribeThread,
  ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion,
  ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
  ORCHESTRATION_V2_WS_METHODS.launchThread,
  ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  ORCHESTRATION_V2_WS_METHODS.getThreadFamily,
  ORCHESTRATION_V2_WS_METHODS.getThreadTitles,
] as const;

type ClientRpcs = RpcGroup.Rpcs<typeof WsRpcClientGroup>;
type DemoMethod = (typeof DEMO_METHODS)[number];
type OtherMethod = Exclude<ClientRpcs["_tag"], DemoMethod>;
type DemoRpcs = Extract<ClientRpcs, { readonly _tag: DemoMethod }>;

const demoMethods: ReadonlySet<string> = new Set(DEMO_METHODS);
const isOtherMethod = (tag: string): tag is OtherMethod => !demoMethods.has(tag);
const DemoRpcGroup = WsRpcClientGroup.omit(
  ...Array.from(WsRpcClientGroup.requests.keys()).filter(isOtherMethod),
);
const isDemoMessage = (message: FromClient<ClientRpcs>): message is FromClient<DemoRpcs> =>
  message._tag !== "Request" || demoMethods.has(message.tag);

export interface DemoStore {
  readonly state: SubscriptionRef.SubscriptionRef<DemoState>;
  /** Applies a change now and runs its scripted answer after a short pause. */
  readonly apply: (
    transition: (state: DemoState, now: number) => DemoTransition,
  ) => Effect.Effect<void>;
}

const makeDemoStore = Effect.fn("DemoStore.make")(function* (locale: DemoLocale) {
  const state = yield* SubscriptionRef.make(
    initialDemoState(locale, yield* Clock.currentTimeMillis),
  );
  const scope = yield* Effect.scope;
  const apply: DemoStore["apply"] = Effect.fn("DemoStore.apply")(function* (transition) {
    const now = yield* Clock.currentTimeMillis;
    const { followUp } = yield* SubscriptionRef.modify(state, (current) => {
      const next = transition(current, now);
      return [next, next.state] as const;
    });
    if (followUp === undefined) return;
    yield* Effect.sleep(DEMO_REPLY_DELAY_MS).pipe(
      Effect.andThen(Clock.currentTimeMillis),
      Effect.flatMap((later) =>
        SubscriptionRef.update(state, (current) => followUp(current, later)),
      ),
      Effect.forkIn(scope),
    );
  });
  return { state, apply } satisfies DemoStore;
});

/** The demo's state, shared by its sessions while the app runs. */
export class DemoEnvironment extends Context.Service<
  DemoEnvironment,
  {
    readonly store: Effect.Effect<DemoStore>;
    /** Forgets every change, so the next session starts the scenario again. */
    readonly reset: Effect.Effect<void>;
  }
>()("@yunoo/client-runtime/demo/session/DemoEnvironment") {}

export const layer = Layer.effect(
  DemoEnvironment,
  Effect.gen(function* () {
    const parent = yield* Effect.scope;
    const locale = yield* DemoContentLocale;
    const current = yield* SynchronizedRef.make(
      Option.none<{ readonly store: DemoStore; readonly scope: Scope.Closeable }>(),
    );
    const store = SynchronizedRef.modifyEffect(current, (existing) =>
      Option.match(existing, {
        onSome: (value) => Effect.succeed([value.store, existing] as const),
        onNone: Effect.fnUntraced(function* () {
          const scope = yield* Scope.fork(parent);
          const created = yield* makeDemoStore(locale()).pipe(Scope.provide(scope));
          return [created, Option.some({ store: created, scope })] as const;
        }),
      }),
    );
    const reset = SynchronizedRef.getAndSet(current, Option.none()).pipe(
      Effect.flatMap((previous) =>
        Option.match(previous, {
          onNone: () => Effect.void,
          onSome: ({ scope }) => Scope.close(scope, Exit.void),
        }),
      ),
    );
    return DemoEnvironment.of({ store, reset });
  }),
);

function demoServerConfig(input: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly now: number;
}): ServerConfig {
  return {
    environment: {
      environmentId: input.environmentId,
      label: input.label,
      platform: { os: "linux", arch: "arm64" },
      serverVersion: "demo",
      orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
      alwaysOn: true,
      capabilities: { repositoryIdentity: false },
    },
    auth: DEMO_AUTH,
    cwd: DEMO_WORKSPACE_ROOT,
    keybindingsConfigPath: `${DEMO_WORKSPACE_ROOT}/.yunoo/keybindings.json`,
    keybindings: [],
    issues: [],
    providers: [
      {
        instanceId: DEMO_PROVIDER_INSTANCE_ID,
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Claude",
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: DateTime.formatIso(DateTime.makeUnsafe(input.now)),
        models: [
          {
            slug: DEMO_MODEL,
            name: "Claude Opus 5.5",
            isCustom: false,
            isDefault: true,
            capabilities: null,
          },
        ],
        slashCommands: [],
        skills: [],
      },
    ],
    availableEditors: [],
    observability: {
      logsDirectoryPath: `${DEMO_WORKSPACE_ROOT}/.yunoo/logs`,
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
      otlpLogsEnabled: false,
    },
    settings: DEFAULT_SERVER_SETTINGS,
    serverTime: DateTime.formatIso(DateTime.makeUnsafe(input.now)),
  };
}

function dispatch(store: DemoStore, command: OrchestrationV2Command) {
  switch (command.type) {
    case "message.dispatch":
      return store.apply((state, now) =>
        sendDemoMessage(
          state,
          { threadId: command.threadId, messageId: command.messageId, text: command.text },
          now,
        ),
      );
    case "runtime-request.respond": {
      const answer = "answers" in command ? Object.values(command.answers ?? {})[0] : undefined;
      return store.apply((state, now) =>
        respondToDemoRequest(
          state,
          {
            threadId: command.threadId,
            requestId: command.requestId,
            ...(typeof answer === "string" ? { answer } : {}),
            ...("decision" in command && command.decision !== undefined
              ? { decision: command.decision }
              : {}),
          },
          now,
        ),
      );
    }
    case "thread.visit":
      return store.apply((state, now) => ({
        state: visitDemoThread(state, command.threadId, now),
      }));
    default:
      return Effect.void;
  }
}

const configStream = (config: ServerConfig) => {
  const snapshot: ServerConfigStreamEvent = { version: 1, type: "snapshot", config };
  return Stream.concat(Stream.make(snapshot), Stream.never);
};

const sequence = (store: DemoStore) =>
  SubscriptionRef.get(store.state).pipe(Effect.map((state) => ({ sequence: state.sequence })));

const changes = (store: DemoStore) => SubscriptionRef.changes(store.state);

const layerHandlers = (store: DemoStore, config: ServerConfig) =>
  DemoRpcGroup.toLayer(
    Effect.succeed({
      [WS_METHODS.serverGetConfig]: () => Effect.succeed(config),
      [WS_METHODS.serverProbe]: () =>
        Clock.currentTimeMillis.pipe(
          Effect.map((now) => ({ serverTime: DateTime.formatIso(DateTime.makeUnsafe(now)) })),
        ),
      [WS_METHODS.subscribeServerConfig]: () => configStream(config),
      [WS_METHODS.subscribeServerLifecycle]: () =>
        Stream.concat(
          Stream.make({
            version: 1 as const,
            sequence: 1,
            type: "welcome" as const,
            payload: {
              environment: config.environment,
              cwd: config.cwd,
              projectName: config.environment.label,
            },
          }),
          Stream.never,
        ),
      [WS_METHODS.serverReportClientActivity]: () => Effect.void,
      [WS_METHODS.serverRefreshProviders]: () => Effect.succeed({ providers: config.providers }),
      [WS_METHODS.serverDiscoverSourceControl]: () =>
        Effect.succeed({ versionControlSystems: [], sourceControlProviders: [] }),
      // The demo projects are no repositories: the screens show no branch to pick.
      [WS_METHODS.subscribeVcsStatus]: () => Stream.never,
      [WS_METHODS.vcsListRefs]: () =>
        Effect.succeed({
          refs: [],
          isRepo: false,
          hasPrimaryRemote: false,
          nextCursor: null,
          totalCount: 0,
        }),
      [WS_METHODS.vcsRefreshStatus]: () => Effect.succeed({ omitted: true as const }),
      [WS_METHODS.botsList]: () => SubscriptionRef.get(store.state).pipe(Effect.map(demoBotList)),
      [WS_METHODS.botsGet]: ({ id }) =>
        SubscriptionRef.get(store.state).pipe(
          Effect.flatMap((state) => {
            const bot = demoBotDetails(state, id);
            return bot === undefined ? Effect.die(`No demo bot ${id}`) : Effect.succeed(bot);
          }),
        ),
      [WS_METHODS.botsListSkills]: () => Effect.succeed([]),
      [WS_METHODS.botsOpenMainThread]: ({ id }) =>
        Effect.succeed({ threadId: ThreadId.make(demoMainThreadId(id)) }),
      // The demo bots remember nothing yet: their memory reads as an empty file.
      [WS_METHODS.botsReadMemory]: () => Effect.succeed(""),
      [WS_METHODS.botsSubscribe]: () =>
        changes(store).pipe(
          Stream.map((state) => ({ type: "snapshot" as const, list: demoBotList(state) })),
          Stream.take(1),
          Stream.concat(Stream.never),
        ),
      [WS_METHODS.botsLayoutSubscribe]: () =>
        changes(store).pipe(Stream.map(demoBotLayout), Stream.take(1), Stream.concat(Stream.never)),
      [WS_METHODS.botMailSubscribe]: () =>
        Stream.concat(Stream.make({ type: "snapshot" as const, messages: [] }), Stream.never),
      [WS_METHODS.inboxList]: () =>
        SubscriptionRef.get(store.state).pipe(Effect.map(demoInboxList)),
      [WS_METHODS.inboxSubscribe]: () =>
        changes(store).pipe(
          Stream.map((state) => ({ type: "snapshot" as const, list: demoInboxList(state) })),
        ),
      [WS_METHODS.inboxMarkRead]: ({ ids, read }) =>
        store.apply((state, now) => ({ state: markDemoInbox(state, { ids, read }, now) })),
      [WS_METHODS.inboxMarkDone]: ({ ids, done }) =>
        store.apply((state, now) => ({ state: markDemoInbox(state, { ids, done }, now) })),
      // No push notification ever leaves the demo.
      [WS_METHODS.pushRegister]: () => Effect.void,
      [WS_METHODS.pushUnregister]: () => Effect.void,
      [WS_METHODS.pushSetKinds]: () => Effect.void,
      [WS_METHODS.pullRequestsRunAction]: ({ number, action }) =>
        (action === "merge"
          ? store.apply((state, now) => {
              const thread = demoThreadOfPullRequest(state, number);
              return {
                state: thread === undefined ? state : mergeDemoPullRequest(state, thread.id, now),
              };
            })
          : Effect.void
        ).pipe(Effect.as(undefined)),
      [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
        changes(store).pipe(
          Stream.flatMap((state) =>
            Stream.make(
              { kind: "snapshot" as const, snapshot: demoShellSnapshot(state) },
              { kind: "synchronized" as const },
            ),
          ),
        ),
      [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: ({ threadId }) =>
        changes(store).pipe(
          Stream.flatMap((state) => {
            const projection = demoThreadProjection(state, threadId);
            return projection === undefined
              ? Stream.empty
              : Stream.make(
                  { kind: "snapshot" as const, snapshotSequence: state.sequence, projection },
                  { kind: "synchronized" as const },
                );
          }),
        ),
      [ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion]: () =>
        Stream.concat(Stream.make(null), Stream.never),
      [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command) =>
        dispatch(store, command).pipe(Effect.andThen(sequence(store))),
      [ORCHESTRATION_V2_WS_METHODS.launchThread]: Effect.fn("DemoSession.launchThread")(
        function* (input) {
          const threadId = input.threadId ?? `demo-thread-${yield* Clock.currentTimeMillis}`;
          const existed = (yield* SubscriptionRef.get(store.state)).threads.some(
            (thread) => thread.id === threadId,
          );
          yield* store.apply((state, now) =>
            launchDemoTask(
              state,
              {
                threadId,
                botId: input.botId,
                projectId: input.projectId,
                title: input.title,
                text: input.initialMessage?.text ?? input.title,
                ...(input.initialMessage?.messageId === undefined
                  ? {}
                  : { messageId: input.initialMessage.messageId }),
              },
              now,
            ),
          );
          const state = yield* SubscriptionRef.get(store.state);
          const projection = demoThreadProjection(state, threadId);
          if (projection === undefined) return yield* Effect.die(`No demo thread ${threadId}`);
          return {
            threadId: projection.thread.id,
            projection,
            resumed: existed,
            sequence: state.sequence,
          };
        },
      ),
      [ORCHESTRATION_V2_WS_METHODS.getThreadProjection]: ({ threadId }) =>
        SubscriptionRef.get(store.state).pipe(
          Effect.flatMap((state) => {
            const projection = demoThreadProjection(state, threadId);
            return projection === undefined
              ? Effect.die(`No demo thread ${threadId}`)
              : Effect.succeed(projection);
          }),
        ),
      [ORCHESTRATION_V2_WS_METHODS.getThreadFamily]: ({ threadId }) =>
        SubscriptionRef.get(store.state).pipe(
          Effect.map((state) => {
            const snapshot = demoShellSnapshot(state);
            return {
              snapshotSequence: snapshot.snapshotSequence,
              threads: snapshot.threads.filter((thread) => thread.id === threadId),
            };
          }),
        ),
      [ORCHESTRATION_V2_WS_METHODS.getThreadTitles]: ({ threadIds }) =>
        SubscriptionRef.get(store.state).pipe(
          Effect.map((state) =>
            Object.fromEntries(
              state.threads
                .filter((thread) => new Set<string>(threadIds).has(thread.id))
                .map((thread) => [thread.id, thread.title]),
            ),
          ),
        ),
    }),
  );

const layerAllowEverything = Layer.succeed(RpcScopeAuthorization, (effect) => effect);

/**
 * A session to the demo environment: the client the screens use, answered by handlers that read
 * and change `store` in this process. Nothing goes over the network.
 */
export const makeDemoSession = Effect.fn("DemoSession.make")(function* (
  store: DemoStore,
  environment: { readonly environmentId: EnvironmentId; readonly label: string },
) {
  const config = demoServerConfig({ ...environment, now: yield* Clock.currentTimeMillis });
  const handlers = yield* Layer.build(
    layerHandlers(store, config).pipe(Layer.provideMerge(layerAllowEverything)),
  );
  let writeToClient: (message: FromServer<ClientRpcs>) => Effect.Effect<void> = () => Effect.void;
  const server = yield* RpcServer.makeNoSerialization(DemoRpcGroup, {
    onFromServer: (message) => writeToClient(message),
  }).pipe(Effect.provide(handlers));
  const { client, write } = yield* RpcClient.makeNoSerialization(WsRpcClientGroup, {
    supportsAck: true,
    onFromClient: ({ message }): Effect.Effect<void, RpcClientError.RpcClientError> => {
      if (message._tag === "Request" && !demoMethods.has(message.tag)) {
        // Answered once the request is registered, as a server's reply would be.
        const exit = Exit.die(`The demo environment does not answer ${message.tag}.`);
        return Effect.yieldNow.pipe(
          Effect.andThen(
            Effect.suspend(() =>
              writeToClient({ _tag: "Exit", clientId: 0, requestId: message.id, exit }),
            ),
          ),
        );
      }
      return isDemoMessage(message) ? server.write(0, message) : Effect.void;
    },
  });
  writeToClient = write;
  let frames = 0;
  return {
    client,
    initialConfig: Effect.succeed(config),
    subscribeServerConfig: () => configStream(config),
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.sync(() => ++frames),
    awaitingReply: Effect.succeed(false),
    closed: Effect.never,
  } satisfies RpcSession;
});

import * as SecretResolver from "@yunoo/secret-provider-core/server/SecretResolver";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { WebSocket } from "@effect/platform-node/NodeWS";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Bind an isolated WebSocket negotiation fixture.
import * as NodeHttp from "node:http";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as AzureDevOpsDriver from "@yunoo/source-control-azure-devops/server/driver";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as ForgejoDriver from "@yunoo/source-control-forgejo/server/driver";
import * as TestSourceControlHost from "@yunoo/source-control-testing/TestSourceControlHost";
import * as SourceControlRateLimit from "@yunoo/source-control-core/server/SourceControlRateLimit";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import {
  AuthAccessReadScope,
  AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  BotSecretId,
  BotSecretNameInvalidError,
  BotSecretNotFoundError,
  type ManagedPolicySummary,
  type WorkflowRun,
  type WorkflowStep,
  AuthSessionId,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  NodeId,
  ORCHESTRATION_PROTOCOL_VERSION,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2ThreadFamily,
  OrchestrationV2WorktreeThreadIds,
  DesignError,
  EnvironmentId,
  EventId,
  GitManagerError,
  IssueTrackerKind,
  VcsProcessSpawnError,
  MessageId,
  mcpClientScopes,
  ProjectId,
  AutomationId,
  AutomationNotFoundError,
  BotId,
  BotNotFoundError,
  type Bot,
  BotDetails,
  ThreadId,
  TurnItemId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  RunId,
  WS_METHODS,
  WsRpcGroup,
  WsServerRefreshProvidersRpc,
  WsSubscribeServerConfigRpc,
  isListedThreadLineage,
  OrchestrationV2ThreadStreamItem,
  SERVER_SETTINGS_DEFAULTS_DIGEST,
  ScheduledTaskError,
  SourceControlProviderKind,
  SourceControlRepositoryError,
  ServerConfigStreamEvent,
  ServerSettingsUpdateResult,
  applyServerProviderDeltas,
  applyServerSettingsWirePatch,
  expandCompactServerConfig,
  expandProviderModelCapabilities,
  type AuthAccessStreamEvent,
  type OrchestrationV2AppThread,
  type OrchestrationV2Checkpoint,
  type OrchestrationV2CheckpointScope,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2SearchThreadInput,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationProjectShell,
  type ProviderOptionDescriptor,
  type ServerProvider,
  UsageLimitSourceId,
  type UsageLimitSourceSnapshot,
  WorkflowDoubtError,
  type Space,
  SpaceId,
  SOURCE_CONTROL_MEDIA_ASSET,
} from "@yunoo/contracts";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  KEYBINDINGS_DEFAULTS_DIGEST,
  mergeWithDefaultKeybindings,
} from "@yunoo/shared/keybindings";
import { SOCKET_FRAME_PARTS_QUERY_PARAM } from "@yunoo/shared/socketFrameParts";
import * as Deferred from "effect/Deferred";
import type { ProviderInstance } from "@yunoo/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Cause from "effect/Cause";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Headers, HttpRouter, HttpServer } from "effect/http";
import * as Context from "effect/Context";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as VcsProcess from "./vcs/VcsProcess.ts";
import * as ProviderInstallationGate from "./provider/ProviderInstallationGate.ts";
import { RPC_WEBSOCKET_OPTIONS } from "./rpcFrameSocket.ts";
import * as Ws from "./ws.ts";
import { type Rpc, RpcGroup, RpcMessage, RpcSerialization, RpcServer } from "effect/rpc";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SqlClient from "effect/sql/SqlClient";
import {
  applyShellStreamEvents,
  mergeShellSnapshotProjects,
} from "../../../packages/client-runtime/src/state/shellReducer.ts";
import * as Statement from "effect/sql/Statement";
import { vi } from "vite-plus/test";

import * as AssetSigner from "./assets/AssetSigner.ts";
import * as WorkspacePreviewRevisions from "./assets/WorkspacePreviewRevisions.ts";
import * as PreviewAutomationBroker from "./mcp/PreviewAutomationBroker.ts";
import * as ServerBrowser from "./preview/ServerBrowser.ts";
import * as AcpRegistryRuntimeCoordinator from "@yunoo/provider-acp-registry/server/AcpRegistryRuntimeCoordinator";
import * as AcpRegistrySupport from "@yunoo/provider-acp-registry/server/AcpRegistrySupport";
import * as AgentSessionImporter from "./project/AgentSessionImporter.ts";
import * as AgentSessionScanner from "./project/AgentSessionScanner.ts";
import * as AntigravityInstallation from "./provider/AntigravityInstallation.ts";
import * as ProviderInstallation from "./provider/providerInstallation.ts";
import * as BackgroundPolicy from "./background/BackgroundPolicy.ts";
import * as CheckpointDiffQuery from "./checkpointing/CheckpointDiffQuery.ts";
import * as NativeChildWorkQuery from "./orchestration-v2/NativeChildWorkQuery.ts";
import * as CommandOutputHub from "./orchestration-v2/CommandOutputHub.ts";
import * as ThreadViewers from "./orchestration-v2/ThreadViewers.ts";
import { fakeSourceControlDriverInstance } from "@yunoo/source-control-testing/fakeSourceControlDriver";
import * as BuiltInDrivers from "./sourceControl/builtInDrivers.ts";
import { sourceControlDefinitions } from "./sourceControl/sourceControlDefinitions.ts";
import * as CodexInstallation from "./provider/CodexInstallation.ts";
import * as DeviceService from "./device/DeviceService.ts";
import * as DocumentText from "./provider/DocumentText.ts";
import {
  applyThreadStreamItem,
  initialThreadStreamState,
} from "../../../packages/client-runtime/src/state/threadStream.ts";
import * as DirectEndpoints from "./environment/DirectEndpoints.ts";
import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as EnvironmentTheme from "./environmentTheme.ts";
import * as GitWorkflowService from "./git/GitWorkflowService.ts";
import * as HostResources from "./resourceTelemetry/HostResources.ts";
import * as ManagedProjectFolders from "./project/ManagedProjectFolders.ts";
import * as ThreadWorkspaceService from "./project/ThreadWorkspaceService.ts";
import * as McpAppRequests from "./mcpApps/McpAppRequests.ts";
import * as AgentMcpServers from "./mcp/AgentMcpServers.ts";
import * as McpServerTrial from "./mcp/McpServerTrial.ts";
import * as McpSignIn from "./mcpApps/McpSignIn.ts";
import * as ModelManifest from "./provider/ModelManifest.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as OtlpEndpointCheck from "./observability/OtlpEndpointCheck.ts";
import * as PairingGrantStore from "./auth/PairingGrantStore.ts";
import * as RpcAuthorization from "./auth/RpcAuthorization.ts";
import * as PeerLinkRequests from "./peer/PeerLinkRequests.ts";
import * as PeerThreadRelay from "./peer/PeerThreadRelay.ts";
import * as PeerClientPairing from "./peer/PeerClientPairing.ts";
import * as ThreadHandoff from "./peer/handoff/ThreadHandoff.ts";
import * as PeerLinks from "./peer/PeerLinks.ts";
import * as PortScanner from "./preview/PortScanner.ts";
import * as PreviewManager from "./preview/Manager.ts";
import * as ProcessDiagnostics from "./diagnostics/ProcessDiagnostics.ts";
import * as ProcessResourceMonitor from "./diagnostics/ProcessResourceMonitor.ts";
import * as ProjectCloneTracker from "./project/ProjectCloneTracker.ts";
import * as ProjectSetupScriptRunner from "./project/ProjectSetupScriptRunner.ts";
import * as BotAccountTestkit from "./protect/BotAccount.testkit.ts";
import * as ProtectionSetupTestkit from "./protect/ProtectionSetup.testkit.ts";
import * as ProviderAuthService from "./provider/ProviderAuthService.ts";
import * as AcpRegistrySessions from "./provider/AcpRegistrySessions.ts";
import * as ProviderInstanceRegistry from "./provider/ProviderInstanceRegistry.ts";
import * as ProviderLatestVersions from "@yunoo/provider-core/server/ProviderLatestVersions";
import * as ProviderMaintenanceRunner from "./provider/providerMaintenanceRunner.ts";
import * as ProviderRegistry from "./provider/ProviderRegistry.ts";
import * as ProviderSessionManager from "./orchestration-v2/ProviderSessionManager.ts";
import * as PullRequestReviewGuideService from "./pullRequest/PullRequestReviewGuideService.ts";
import * as IssueService from "./issue/IssueService.ts";
import * as ThreadIssueService from "./orchestration-v2/ThreadIssueService.ts";
import * as IssueTrackerConnections from "./issue/IssueTrackerConnections.ts";
import * as LinearWorkspaces from "./issue/LinearWorkspaces.ts";
import * as PullRequestService from "./pullRequest/PullRequestService.ts";
import * as PullRequestSyncReactor from "./orchestration-v2/PullRequestSyncReactor.ts";
import * as RemoteOpenTargets from "./environment/RemoteOpenTargets.ts";
import * as RepositoryIdentityResolver from "./project/RepositoryIdentityResolver.ts";
import * as ResourceTelemetry from "./resourceTelemetry/ResourceTelemetry.ts";
import * as ReviewService from "./review/ReviewService.ts";
import * as ScheduledTasks from "./scheduledTasks/ScheduledTaskService.ts";
import * as Workflows from "./workflows/Workflows.ts";
import * as WorkflowFilesConsent from "./workflows/WorkflowFilesConsent.ts";
import * as WorkflowFilesConsentWrites from "./workflows/WorkflowFilesConsentWrites.ts";
import * as WorkflowRuntime from "./workflows/WorkflowRuntime.ts";
import * as SecretRequests from "./secrets/SecretRequests.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import * as ServerLifecycleEvents from "./serverLifecycleEvents.ts";
import * as ServerRuntimeStartup from "./serverRuntimeStartup.ts";
import * as SessionStore from "./auth/SessionStore.ts";
import * as SourceControlDiscovery from "./sourceControl/SourceControlDiscovery.ts";
import * as SourceControlRepositoryService from "./sourceControl/SourceControlRepositoryService.ts";
import * as SourceControlSignIn from "./sourceControl/SourceControlSignIn.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import * as SettledThreadDeletion from "./orchestration-v2/SettledThreadDeletion.ts";
import * as WorktreeUsage from "./worktreeUsage.ts";
import * as DatabaseStorage from "./persistence/DatabaseStorage.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import * as ThreadLaunchService from "./orchestration-v2/ThreadLaunchService.ts";
import * as ThreadSearch from "./orchestration-v2/ThreadSearch.ts";
import * as UsageLimitSources from "./usage/UsageLimitSources.ts";
import * as UsageService from "./usage/UsageService.ts";
import * as VcsProvisioningService from "./vcs/VcsProvisioningService.ts";
import * as VcsStatusBroadcaster from "./vcs/VcsStatusBroadcaster.ts";
import * as KnownWorkspaces from "./workspace/KnownWorkspaces.ts";
import * as WorkspaceEntries from "./workspace/WorkspaceEntries.ts";
import * as WorkspaceFolders from "./workspace/WorkspaceFolders.ts";
import * as LayoutCommandApprovalWrites from "./workspace/LayoutCommandApprovalWrites.ts";
import * as TaskFolders from "./workspace/TaskFolders.ts";
import { ThreadWorktreeRestore } from "./workspace/restoreMissingWorktree.ts";
import * as WorkspaceFileSystem from "./workspace/WorkspaceFileSystem.ts";
import * as WorktreeSetupTracker from "./project/WorktreeSetupTracker.ts";
import * as ProjectFaviconResolver from "./project/ProjectFaviconResolver.ts";
import * as TraceDiagnostics from "./diagnostics/TraceDiagnostics.ts";
import * as TriageService from "./triage/TriageService.ts";
import * as TextGenerators from "./textGeneration/TextGenerators.ts";
import * as WorkspacePaths from "./workspace/WorkspacePaths.ts";
import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as SecretCheck from "./secrets/SecretCheck.ts";
import * as ServerConfigModule from "./config.ts";
import * as BotMail from "./bots/BotMail.ts";
import * as Bots from "./bots/Bots.ts";
import * as Spaces from "./bots/Spaces.ts";
import * as Inbox from "./inbox/Inbox.ts";
import * as PushDevices from "./push/PushDevices.ts";
import * as Automations from "./automations/Automations.ts";
import * as AutomationFix from "./automations/AutomationFix.ts";
import * as AutomationHistory from "./automations/AutomationHistory.ts";
import * as AutomationHooks from "./automations/AutomationHooks.ts";
import * as PublicDoor from "./publicDoor/PublicDoor.ts";
import * as AutomationAskBot from "./automations/AutomationAskBot.ts";
import * as AutomationReview from "./automations/AutomationReview.ts";
import * as AutomationRuns from "./automations/AutomationRuns.ts";
import * as IssueWork from "./issues/IssueWork.ts";
import * as BotMainThread from "./bots/BotMainThread.ts";
import * as SkillDrafts from "./bots/SkillDrafts.ts";
import * as AppCalls from "./composio/AppCalls.ts";
import * as AppSignIns from "./composio/AppSignIns.ts";
import * as AppTroubles from "./composio/AppTroubles.ts";
import * as AtelierApps from "./composio/AtelierApps.ts";
import * as BotSecrets from "./bots/BotSecrets.ts";
import * as ComposioConnection from "./composio/ComposioConnection.ts";
import * as SkillGithub from "./bots/SkillGithub.ts";
import * as SkillSync from "./bots/SkillSync.ts";
import * as DesignAssets from "./design/assets/DesignAssets.ts";
import * as DesignFiles from "./design/DesignFiles.ts";
import * as DesignGestures from "./design/DesignGestures.ts";
import * as ShownCards from "./orchestration-v2/ShownCards.ts";
import * as PreviewCards from "./preview/PreviewCards.ts";
import * as YunooIssues from "./issues/YunooIssues.ts";
import * as Keybindings from "./keybindings.ts";
import { USAGE_LIMITS_COMMAND } from "@yunoo/shared/usageLimits";
import * as FeatureFlags from "@yunoo/shared/FeatureFlags";
import * as ServerSettings from "./serverSettings.ts";
import * as ManagedPolicy from "./policy/ManagedPolicy.ts";

import * as EventStore from "./orchestration-v2/EventStore.ts";
import * as ThreadManagement from "./orchestration-v2/ThreadManagementService.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import * as EventSink from "./orchestration-v2/EventSink.ts";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import { projectIdentitiesDigest } from "./orchestration-v2/ShellStream.ts";
import * as OrchestrationEventStore from "./persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import * as ProjectEnrichment from "./project/ProjectEnrichmentService.ts";
import * as ProjectService from "./project/ProjectService.ts";
import {
  layerWsRpc,
  sameProvidersIgnoringCheckedAt,
  subscribeOrchestrationV2Shell,
  subscribeOrchestrationV2Thread,
  WS_RPC_SERVER_OPTIONS,
} from "./ws.ts";

it("sameProvidersIgnoringCheckedAt ignores volatile check stamps but catches real and legacy snapshot changes", () => {
  const base: ServerProvider = {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-10-25T00:00:00.000Z",
    models: [{ slug: "gpt", name: "GPT", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-10-25T00:00:00.000Z",
      windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 25 }],
    },
    versionAdvisory: {
      status: "current",
      currentVersion: "1.0.0",
      latestVersion: "1.0.0",
      updateCommand: null,
      canUpdate: false,
      checkedAt: null,
      message: null,
    },
    workspaceSnapshots: [
      { cwd: "/repo", checkedAt: "2026-10-25T00:00:00.000Z", slashCommands: [], skills: [] },
    ],
  };

  assert.isTrue(
    sameProvidersIgnoringCheckedAt(
      [base],
      [
        {
          ...base,
          checkedAt: "2026-10-25T00:05:00.000Z",
          usageLimits: { ...base.usageLimits!, checkedAt: "2026-10-25T00:05:00.000Z" },
          versionAdvisory: {
            ...base.versionAdvisory!,
            checkedAt: "2026-10-25T00:05:00.000Z",
          },
        },
      ],
    ),
  );
  assert.isFalse(sameProvidersIgnoringCheckedAt([base], [{ ...base, status: "warning" }]));
  assert.isFalse(
    sameProvidersIgnoringCheckedAt(
      [base],
      [
        {
          ...base,
          usageLimits: {
            ...base.usageLimits!,
            windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 30 }],
          },
        },
      ],
    ),
  );
  assert.isFalse(
    sameProvidersIgnoringCheckedAt(
      [base],
      [{ ...base, versionAdvisory: { ...base.versionAdvisory!, latestVersion: "1.1.0" } }],
    ),
  );
  assert.isFalse(
    sameProvidersIgnoringCheckedAt(
      [base],
      [
        {
          ...base,
          workspaceSnapshots: [
            { cwd: "/repo", checkedAt: "2026-10-25T00:05:00.000Z", slashCommands: [], skills: [] },
          ],
        },
      ],
    ),
  );
});
const ReplayTestLayer = OrchestrationEventStore.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

const resumeSkipsUnknownTypes = (scope: "thread" | "shell") =>
  Effect.gen(function* () {
    const store = yield* OrchestrationEventStore.OrchestrationEventStore;
    const sql = yield* SqlClient.SqlClient;
    const now = "2026-01-05T00:00:00.000Z";
    const threadId = ThreadId.make("thread:replay");
    const projectId = ProjectId.make("project:replay");
    const project = {
      id: projectId,
      title: "Replay",
      workspaceRoot: "/tmp/replay",
      defaultModelSelection: null,
      scripts: [],
      createdAt: now,
      updatedAt: now,
    } satisfies OrchestrationProjectShell;
    const insert = (version: number, unknown = false) => sql<{ sequence: number }>`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, actor_kind, payload_json, metadata_json, application_event_version
        ) VALUES (
          ${`replay:${version}`}, ${scope === "thread" ? "thread" : "project"},
          ${scope === "thread" ? threadId : projectId}, ${version},
          ${unknown ? "future.event" : scope === "thread" ? "provider-session.detached" : "project.meta-updated"},
          ${now}, 'server', ${JSON.stringify(
            scope === "thread"
              ? { providerSessionId: "session:replay", detachedAt: now }
              : { projectId, updatedAt: now },
          )}, '{}', 2
        ) RETURNING sequence
      `;
    const [before] = yield* insert(0);
    yield* insert(1, true);
    const [after] = yield* insert(2);
    const [highWater] = yield* insert(3, true);
    const updates = yield* PubSub.unbounded();
    let liveSequence = 0;
    const consume = <A extends { readonly kind: string; readonly sequence?: number }, E, R>(
      stream: Stream.Stream<A, E, R>,
    ) =>
      stream.pipe(
        Stream.tap((item) =>
          Effect.gen(function* () {
            if (item.kind !== "synchronized") return;
            const [live] = yield* insert(4);
            liveSequence = live!.sequence;
            const events = yield* store
              .readApplicationEvents({
                afterSequence: highWater!.sequence,
                throughSequence: liveSequence,
              })
              .pipe(Stream.runCollect);
            yield* store.publishCommitted(events);
          }),
        ),
        Stream.takeUntil((item) => item.sequence === liveSequence),
        Stream.map((item) => ({
          kind: item.kind as string,
          sequence: item.sequence,
          throughSequence: "throughSequence" in item ? item.throughSequence : undefined,
        })),
        Stream.runCollect,
      );
    const subscription = Effect.gen(function* () {
      return scope === "thread"
        ? yield* subscribeOrchestrationV2Thread({
            threadId,
            afterSequence: before!.sequence,
            requestCompletionMarker: true,
          }).pipe(Effect.flatMap(consume))
        : yield* subscribeOrchestrationV2Shell({
            afterSequence: before!.sequence,
            requestCompletionMarker: true,
          }).pipe(Effect.flatMap(consume));
    });
    const items = yield* subscription.pipe(
      Effect.provideService(ThreadManagement.ThreadManagementService, {
        getShellSnapshot: () => Effect.die("shell resume must not load a full snapshot"),
        listActiveSubagentThreadIds: () => Effect.succeed([]),
        streamStoredEventsFrom: (
          input: Parameters<
            ThreadManagement.ThreadManagementService["Service"]["streamStoredEventsFrom"]
          >[0],
        ) => {
          assert.equal(input?.afterSequence, highWater!.sequence);
          return store
            .streamApplicationEvents({ afterSequence: input?.afterSequence ?? 0 })
            .pipe(Stream.filter((event): event is OrchestrationV2StoredEvent => "event" in event));
        },
      } as unknown as ThreadManagement.ThreadManagementService["Service"]),
      Effect.provideService(ProjectStore.ProjectStoreV2, {
        listShells: () => Effect.succeed([]),
      } as unknown as ProjectStore.ProjectStoreV2["Service"]),
      Effect.provideService(ProjectService.ProjectService, {
        getShell: () => Effect.succeedSome(project),
      } as unknown as ProjectService.ProjectService["Service"]),
      Effect.provideService(ProjectEnrichment.ProjectEnrichmentService, {
        subscribeChanges: PubSub.subscribe(updates),
      } as ProjectEnrichment.ProjectEnrichmentService["Service"]),
    );
    assert.deepEqual(
      items.map((item) => item.kind),
      scope === "thread"
        ? ["event", "synchronized", "event"]
        : ["project.updated", "synchronized", "project.updated"],
    );
    assert.deepEqual(
      items.flatMap((item) => (item.sequence === undefined ? [] : [item.sequence])),
      [after!.sequence, liveSequence],
    );
    assert.equal(
      items.find((item) => item.kind === "synchronized")?.throughSequence,
      scope === "shell" ? highWater!.sequence : undefined,
    );
  }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer));

it.effect("thread resume skips unknown types, synchronizes, and receives the live tail", () =>
  resumeSkipsUnknownTypes("thread"),
);

// Shell updates batch through `Stream.groupedWithin`, whose window needs real time to close.
it.live("shell resume skips unknown types, synchronizes, and receives the live tail", () =>
  resumeSkipsUnknownTypes("shell"),
);

it.effect("coalesces streaming replay before synchronization and the live tail", () =>
  Effect.gen(function* () {
    const store = yield* OrchestrationEventStore.OrchestrationEventStore;
    const sql = yield* SqlClient.SqlClient;
    const threadId = ThreadId.make("thread:streaming-replay");
    const now = "2026-10-27T00:00:00.000Z";
    const insert = (version: number, text: string, streaming: boolean) => sql<{
      sequence: number;
    }>`
      INSERT INTO orchestration_events (
        event_id, aggregate_kind, stream_id, stream_version, event_type,
        occurred_at, actor_kind, payload_json, metadata_json, application_event_version
      ) VALUES (
        ${`streaming-replay:${version}`}, 'thread', ${threadId}, ${version}, 'message.updated',
        ${now}, 'server', ${JSON.stringify({
          createdBy: "agent",
          creationSource: "web",
          id: "message:streaming-replay",
          threadId,
          runId: null,
          nodeId: null,
          role: "assistant",
          text,
          attachments: [],
          streaming,
          createdAt: now,
          updatedAt: now,
        })}, '{}', 2
      ) RETURNING sequence
    `;
    yield* insert(0, "H", true);
    yield* insert(1, "He", true);
    const [latest] = yield* insert(2, "Hello", true);
    const [completed] = yield* insert(3, "Hello!", false);
    const items = yield* subscribeOrchestrationV2Thread({
      threadId,
      afterSequence: 0,
      requestCompletionMarker: true,
    }).pipe(
      Effect.flatMap(Stream.runCollect),
      Effect.provideService(ThreadManagement.ThreadManagementService, {
        streamStoredEventsFrom: () =>
          Stream.unwrap(
            insert(4, "Next", false).pipe(
              Effect.map(() =>
                store.readAgentEvents({ threadId, afterSequence: completed!.sequence }),
              ),
            ),
          ),
      } as unknown as ThreadManagement.ThreadManagementService["Service"]),
    );
    assert.deepEqual(
      items.map((item) =>
        item.kind === "event"
          ? [item.sequence, item.event.type === "message.updated" ? item.event.payload.text : null]
          : [item.kind],
      ),
      [
        [latest!.sequence, "Hello"],
        [completed!.sequence, "Hello!"],
        ["synchronized"],
        [completed!.sequence + 1, "Next"],
      ],
    );
  }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect("shell groups read distinct threads once and keep each event's own sequence", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = "2026-10-27T00:00:00.000Z";
    const insert = (aggregateKind: "thread" | "project", streamId: string, version: number) =>
      sql<{ sequence: number }>`
      INSERT INTO orchestration_events (
        event_id, aggregate_kind, stream_id, stream_version, event_type,
        occurred_at, actor_kind, payload_json, metadata_json, application_event_version
      ) VALUES (
        ${`shell-group:${streamId}:${version}`}, ${aggregateKind}, ${streamId}, ${version},
        ${aggregateKind === "thread" ? "provider-session.detached" : "project.meta-updated"},
        ${now}, 'server', ${JSON.stringify(
          aggregateKind === "thread"
            ? { providerSessionId: "session:shell-group", detachedAt: now }
            : { projectId: streamId, updatedAt: now },
        )}, '{}', 2
      ) RETURNING sequence
    `.pipe(Effect.map(([row]) => row!.sequence));
    const shell = (id: string, archivedAt: string | null = null) =>
      ({ id: ThreadId.make(id), archivedAt }) as unknown as OrchestrationV2ThreadShell;
    const project = {
      id: ProjectId.make("project:group"),
    } as unknown as OrchestrationProjectShell;

    const after = yield* insert("project", "project:before", 0);
    yield* insert("thread", "thread:active", 0);
    const archived = yield* insert("thread", "thread:archived", 0);
    const projectUpdated = yield* insert("project", project.id, 0);
    const active = yield* insert("thread", "thread:active", 1);
    const missing = yield* insert("thread", "thread:missing", 0);

    const shellReads: Array<ReadonlyArray<string> | undefined> = [];
    let batchFails = false;
    const collect = (afterSequence: number) =>
      subscribeOrchestrationV2Shell({ afterSequence, requestCompletionMarker: true }).pipe(
        Effect.flatMap((stream) =>
          stream.pipe(
            Stream.takeUntil((item) => item.kind === "synchronized"),
            Stream.runCollect,
          ),
        ),
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          listActiveSubagentThreadIds: () => Effect.succeed([]),
          getShellSnapshot: (options?: { readonly threadIds?: ReadonlyArray<string> }) =>
            Effect.suspend(() => {
              shellReads.push(options?.threadIds);
              return batchFails
                ? Effect.fail("batch failed")
                : Effect.succeed({
                    schemaVersion: 1,
                    snapshotSequence: Number.MAX_SAFE_INTEGER,
                    threads: [shell("thread:active")],
                    archivedThreads: [shell("thread:archived", now)],
                  });
            }),
          getThreadShell: (threadId: string) =>
            Effect.sync(() => {
              shellReads.push([`scalar:${threadId}`]);
              return threadId === "thread:missing"
                ? null
                : shell(threadId, threadId === "thread:archived" ? now : null);
            }),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([]),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
        Effect.provideService(ProjectService.ProjectService, {
          getShell: () => Effect.succeedSome(project),
        } as unknown as ProjectService.ProjectService["Service"]),
        Effect.provideServiceEffect(
          ProjectEnrichment.ProjectEnrichmentService,
          PubSub.unbounded().pipe(
            Effect.map(
              (changes) =>
                ({
                  subscribeChanges: PubSub.subscribe(changes),
                }) as unknown as ProjectEnrichment.ProjectEnrichmentService["Service"],
            ),
          ),
        ),
      );

    const collectSummary = (afterSequence: number) =>
      collect(afterSequence).pipe(
        Effect.map((items) =>
          items.flatMap((item): ReadonlyArray<ReadonlyArray<string | number>> =>
            item.kind === "thread.updated"
              ? [[item.kind, item.sequence, item.thread.id]]
              : item.kind === "thread.removed"
                ? [[item.kind, item.sequence, item.threadId]]
                : item.kind === "project.updated"
                  ? [[item.kind, item.sequence, item.project.id]]
                  : [],
          ),
        ),
      );
    const expectedGroup = [
      ["thread.removed", archived, "thread:archived"],
      ["project.updated", projectUpdated, project.id],
      ["thread.updated", active, "thread:active"],
      ["thread.removed", missing, "thread:missing"],
    ];

    assert.deepEqual(yield* collectSummary(after), expectedGroup);
    assert.deepEqual(shellReads, [["thread:archived", "thread:active", "thread:missing"]]);

    shellReads.length = 0;
    assert.deepEqual(yield* collectSummary(active), [
      ["thread.removed", missing, "thread:missing"],
    ]);
    assert.deepEqual(shellReads, [["scalar:thread:missing"]]);

    shellReads.length = 0;
    batchFails = true;
    assert.deepEqual(yield* collectSummary(after), expectedGroup);
    assert.deepEqual(shellReads, [
      ["thread:archived", "thread:active", "thread:missing"],
      ["scalar:thread:archived"],
      ["scalar:thread:active"],
      ["scalar:thread:missing"],
    ]);

    // Past the event replay's cap, the published-event log replays one row per changed key.
    let longGapHead = 0;
    for (let version = 2; version < 1_200; version++) {
      longGapHead = yield* insert("thread", "thread:active", version);
    }
    const store = yield* OrchestrationEventStore.OrchestrationEventStore;
    yield* store.publishCommitted(
      yield* store
        .readApplicationEvents({ afterSequence: 0, throughSequence: longGapHead })
        .pipe(Stream.runCollect),
    );
    shellReads.length = 0;
    batchFails = false;
    const longGapItems = Array.from(yield* collect(after));
    assert.deepEqual(
      longGapItems.flatMap((item): ReadonlyArray<ReadonlyArray<string | number>> =>
        item.kind === "thread.updated"
          ? [[item.kind, item.sequence, item.thread.id]]
          : item.kind === "thread.removed"
            ? [[item.kind, item.sequence, item.threadId]]
            : item.kind === "project.updated"
              ? [[item.kind, item.sequence, item.project.id]]
              : [],
      ),
      [
        ["thread.removed", archived, "thread:archived"],
        ["project.updated", projectUpdated, project.id],
        ["thread.removed", missing, "thread:missing"],
        ["thread.updated", longGapHead, "thread:active"],
      ],
    );
    assert.deepEqual(longGapItems.at(-1), { kind: "synchronized", throughSequence: longGapHead });
    assert.deepEqual(shellReads, [["thread:archived", "thread:missing", "thread:active"]]);
  }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect(
  "shell replay certifies highWater on synchronized so filtered gaps do not force a reload",
  () =>
    Effect.gen(function* () {
      const store = yield* OrchestrationEventStore.OrchestrationEventStore;
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-10-27T00:00:00.000Z";
      const subagentId = ThreadId.make("thread:filtered-subagent");
      const projectId = ProjectId.make("project:filtered-replay");
      const project = {
        id: projectId,
        title: "Filtered",
        workspaceRoot: "/tmp/filtered",
        defaultModelSelection: null,
        scripts: [],
        createdAt: now,
        updatedAt: now,
      } satisfies OrchestrationProjectShell;
      let nextVersion = 0;
      const insertProject = (sequence?: number) =>
        sequence === undefined
          ? sql<{ sequence: number }>`
              INSERT INTO orchestration_events (
                event_id, aggregate_kind, stream_id, stream_version, event_type,
                occurred_at, actor_kind, payload_json, metadata_json, application_event_version
              ) VALUES (
                ${`filtered-replay:project:${nextVersion}`}, 'project', ${projectId}, ${nextVersion++},
                'project.meta-updated', ${now}, 'server',
                ${JSON.stringify({ projectId, updatedAt: now })}, '{}', 2
              ) RETURNING sequence
            `.pipe(Effect.map(([row]) => row!.sequence))
          : sql<{ sequence: number }>`
              INSERT INTO orchestration_events (
                sequence, event_id, aggregate_kind, stream_id, stream_version, event_type,
                occurred_at, actor_kind, payload_json, metadata_json, application_event_version
              ) VALUES (
                ${sequence}, ${`filtered-replay:project:${nextVersion}`}, 'project', ${projectId}, ${nextVersion++},
                'project.meta-updated', ${now}, 'server',
                ${JSON.stringify({ projectId, updatedAt: now })}, '{}', 2
              ) RETURNING sequence
            `.pipe(Effect.map(([row]) => row!.sequence));
      const insertFilteredSubagentMessages = (count: number) =>
        sql.withTransaction(
          Effect.gen(function* () {
            let last = 0;
            for (let index = 0; index < count; index++) {
              const version = nextVersion++;
              const [row] = yield* sql<{ sequence: number }>`
                INSERT INTO orchestration_events (
                  event_id, aggregate_kind, stream_id, stream_version, event_type,
                  occurred_at, actor_kind, payload_json, metadata_json, application_event_version
                ) VALUES (
                  ${`filtered-replay:subagent:${version}`}, 'thread', ${subagentId}, ${version},
                  'message.updated', ${now}, 'server', ${JSON.stringify({
                    createdBy: "agent",
                    creationSource: "web",
                    id: `message:filtered:${version}`,
                    threadId: subagentId,
                    runId: null,
                    nodeId: null,
                    role: "assistant",
                    text: "delta",
                    attachments: [],
                    streaming: true,
                    createdAt: now,
                    updatedAt: now,
                  })}, '{}', 2
                ) RETURNING sequence
              `;
              last = row!.sequence;
            }
            return last;
          }),
        );

      const baseline = yield* insertProject(10_000);
      assert.equal(baseline, 10_000);
      const afterFiltered = yield* insertFilteredSubagentMessages(900);
      assert.equal(afterFiltered, 10_900);

      const runShell = (
        input: Parameters<typeof subscribeOrchestrationV2Shell>[0],
        eventStore: OrchestrationEventStore.OrchestrationEventStore["Service"] = {
          ...store,
          streamProjectedApplicationEvents: () => Stream.empty,
        },
      ) =>
        subscribeOrchestrationV2Shell(input).pipe(
          Effect.flatMap(Stream.runCollect),
          Effect.provideService(OrchestrationEventStore.OrchestrationEventStore, eventStore),
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            listActiveSubagentThreadIds: () => Effect.succeed([subagentId]),
            listActiveShellIndex: () => Effect.succeed([]),
            readShellSnapshot: () =>
              Effect.succeed(
                Effect.succeed({
                  schemaVersion: 2,
                  snapshotSequence: afterFiltered,
                  threads: [],
                  archivedThreads: [],
                }),
              ),
          } as unknown as ThreadManagement.ThreadManagementService["Service"]),
          Effect.provideService(ProjectStore.ProjectStoreV2, {
            listShells: () => Effect.succeed([]),
          } as unknown as ProjectStore.ProjectStoreV2["Service"]),
          Effect.provideService(ProjectService.ProjectService, {
            getShell: () => Effect.succeedSome(project),
          } as unknown as ProjectService.ProjectService["Service"]),
          Effect.provideServiceEffect(
            ProjectEnrichment.ProjectEnrichmentService,
            PubSub.unbounded().pipe(
              Effect.tap(PubSub.shutdown),
              Effect.map(
                (changes) =>
                  ({
                    subscribeChanges: PubSub.subscribe(changes),
                  }) as unknown as ProjectEnrichment.ProjectEnrichmentService["Service"],
              ),
            ),
          ),
        );

      // 1. 900 filtered subagent events emit only a verified synchronized marker at 10,900.
      const firstResume = Array.from(
        yield* runShell({
          afterSequence: baseline,
          httpSnapshotFallback: true,
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(firstResume, [{ kind: "synchronized", throughSequence: 10_900 }]);

      // Idle resume at highWater omits throughSequence.
      const idleResume = Array.from(
        yield* runShell({
          afterSequence: afterFiltered,
          httpSnapshotFallback: true,
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(idleResume, [{ kind: "synchronized" }]);

      // Full snapshot omits throughSequence on synchronized (snapshot already carries snapshotSequence).
      const fullSnapshot = Array.from(
        yield* runShell({
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(
        fullSnapshot.map((item) => (item.kind === "synchronized" ? item : { kind: item.kind })),
        [{ kind: "snapshot" }, { kind: "synchronized" }],
      );

      // Old client omitting requestCompletionMarker receives no synchronized marker.
      const legacyClient = Array.from(
        yield* runShell({
          afterSequence: baseline,
          httpSnapshotFallback: true,
        }),
      );
      assert.deepEqual(legacyClient, []);

      // 2. 101 more events push the gap from baseline to 1,001 (> 1,000), including one visible delta.
      const visible = yield* insertProject();
      const afterSecondGap = yield* insertFilteredSubagentMessages(100);
      assert.equal(afterSecondGap, 11_001);

      // Resuming from the certified 10,900 delivers the visible delta strictly before synchronized(11,001).
      const secondResume = Array.from(
        yield* runShell({
          afterSequence: afterFiltered,
          httpSnapshotFallback: true,
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(
        secondResume.map((item) =>
          item.kind === "project.updated" ? { kind: item.kind, sequence: item.sequence } : item,
        ),
        [
          { kind: "project.updated", sequence: visible },
          { kind: "synchronized", throughSequence: 11_001 },
        ],
      );

      // Without the advanced cursor, baseline (10,000) would now be refused with snapshot-required.
      const staleResume = Array.from(
        yield* runShell({
          afterSequence: baseline,
          httpSnapshotFallback: true,
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(staleResume, [{ kind: "snapshot-required" }]);

      // 3. A mid-replay projection failure fails the stream and never emits synchronized.
      const runFailingReplay = (afterSequence: number) =>
        Effect.gen(function* () {
          const emittedBeforeFailure: Array<unknown> = [];
          const exit = yield* subscribeOrchestrationV2Shell({
            afterSequence,
            httpSnapshotFallback: true,
            requestCompletionMarker: true,
          }).pipe(
            Effect.flatMap((stream) =>
              stream.pipe(
                Stream.tap((item) =>
                  Effect.sync(() => {
                    emittedBeforeFailure.push(item);
                  }),
                ),
                Stream.runDrain,
              ),
            ),
            Effect.provideService(OrchestrationEventStore.OrchestrationEventStore, {
              ...store,
              streamProjectedApplicationEvents: () => Stream.empty,
            }),
            Effect.provideService(ThreadManagement.ThreadManagementService, {
              listActiveSubagentThreadIds: () => Effect.succeed([subagentId]),
            } as unknown as ThreadManagement.ThreadManagementService["Service"]),
            Effect.provideService(ProjectStore.ProjectStoreV2, {
              listShells: () => Effect.succeed([]),
            } as unknown as ProjectStore.ProjectStoreV2["Service"]),
            Effect.provideService(ProjectService.ProjectService, {
              getShell: () => Effect.fail("project read failed"),
            } as unknown as ProjectService.ProjectService["Service"]),
            Effect.provideServiceEffect(
              ProjectEnrichment.ProjectEnrichmentService,
              PubSub.unbounded().pipe(
                Effect.map(
                  (changes) =>
                    ({
                      subscribeChanges: PubSub.subscribe(changes),
                    }) as unknown as ProjectEnrichment.ProjectEnrichmentService["Service"],
                ),
              ),
            ),
            Effect.exit,
          );
          assert.isTrue(Exit.isFailure(exit));
          assert.deepEqual(emittedBeforeFailure, []);
        });
      yield* runFailingReplay(afterFiltered);

      // 4. Changed-key replay (> 1,000 events in ShellChangeLog) certifies throughSequence on
      //    both visible+filtered and all-filtered/empty replays, and never on failed or evicted resumes.
      const publishRange = (fromExclusive: number, throughInclusive: number) =>
        store
          .readApplicationEvents({
            afterSequence: fromExclusive,
            throughSequence: throughInclusive,
          })
          .pipe(Stream.runCollect, Effect.flatMap(store.publishCommitted));
      yield* publishRange(baseline - 1, afterSecondGap);

      const changesWithVisible = Array.from(
        yield* runShell({
          afterSequence: baseline,
          httpSnapshotFallback: true,
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(
        changesWithVisible.map((item) =>
          item.kind === "project.updated" ? { kind: item.kind, sequence: item.sequence } : item,
        ),
        [
          { kind: "project.updated", sequence: visible },
          { kind: "synchronized", throughSequence: afterSecondGap },
        ],
      );

      // Changed-key replay mid-projection failure never emits synchronized.
      yield* runFailingReplay(baseline);

      // Purely filtered > 1,000-event changed-key replay emits only synchronized(throughSequence).
      const afterLongFiltered = yield* insertFilteredSubagentMessages(1_050);
      yield* publishRange(afterSecondGap, afterLongFiltered);
      const changesAllFiltered = Array.from(
        yield* runShell({
          afterSequence: afterSecondGap,
          httpSnapshotFallback: true,
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(changesAllFiltered, [
        { kind: "synchronized", throughSequence: afterLongFiltered },
      ]);

      // Oversize event replay falls back to verified changed-key replay when covered, or refuses when not.
      const oversizeStore: OrchestrationEventStore.OrchestrationEventStore["Service"] = {
        ...store,
        streamProjectedApplicationEvents: () => Stream.empty,
        getReplayStats: () => Effect.succeed({ eventCount: 1, rawPayloadBytes: 9 * 1024 * 1024 }),
      };
      const oversizeCovered = Array.from(
        yield* runShell(
          {
            afterSequence: afterSecondGap,
            httpSnapshotFallback: true,
            requestCompletionMarker: true,
          },
          oversizeStore,
        ),
      );
      assert.deepEqual(oversizeCovered, [
        { kind: "synchronized", throughSequence: afterLongFiltered },
      ]);

      // Evicting the cursor from ShellChangeLog (> 50 distinct keys) forces snapshot-required or an
      // authoritative snapshot without throughSequence.
      const evictedHead = yield* sql.withTransaction(
        Effect.gen(function* () {
          let last = afterLongFiltered;
          for (let index = 0; index < 51; index++) {
            const evictProjectId = ProjectId.make(`project:evict:${index}`);
            const version = nextVersion++;
            const [row] = yield* sql<{ sequence: number }>`
              INSERT INTO orchestration_events (
                event_id, aggregate_kind, stream_id, stream_version, event_type,
                occurred_at, actor_kind, payload_json, metadata_json, application_event_version
              ) VALUES (
                ${`filtered-replay:evict:${version}`}, 'project', ${evictProjectId}, 0,
                'project.meta-updated', ${now}, 'server',
                ${JSON.stringify({ projectId: evictProjectId, updatedAt: now })}, '{}', 2
              ) RETURNING sequence
            `;
            last = row!.sequence;
          }
          return last;
        }),
      );
      yield* publishRange(afterLongFiltered, evictedHead);
      const evictedRefused = Array.from(
        yield* runShell({
          afterSequence: baseline,
          httpSnapshotFallback: true,
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(evictedRefused, [{ kind: "snapshot-required" }]);
      const evictedSnapshot = Array.from(
        yield* runShell({
          afterSequence: baseline,
          requestCompletionMarker: true,
        }),
      );
      assert.deepEqual(
        evictedSnapshot.map((item) => (item.kind === "synchronized" ? item : { kind: item.kind })),
        [{ kind: "snapshot" }, { kind: "synchronized" }],
      );
      const oversizeEvicted = Array.from(
        yield* runShell(
          {
            afterSequence: afterLongFiltered,
            httpSnapshotFallback: true,
            requestCompletionMarker: true,
          },
          oversizeStore,
        ),
      );
      assert.deepEqual(oversizeEvicted, [{ kind: "snapshot-required" }]);
    }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

// Shell updates batch through `Stream.groupedWithin`, whose window needs real time to close.
it.live.each(["events", "changes", "live", "live-compact-deltas"] as const)(
  "a nested child that wakes after filtered events reaches its root on the client (%s)",
  (mode) =>
    Effect.gen(function* () {
      const compactDeltas = mode === "live-compact-deltas";
      const isLiveWake = mode === "live" || compactDeltas;
      const store = yield* OrchestrationEventStore.OrchestrationEventStore;
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-12-05T00:00:00.000Z";
      const versions = new Map<string, number>();
      const insert = (threadId: ThreadId, transcript = false) => {
        const version = versions.get(threadId) ?? 0;
        versions.set(threadId, version + 1);
        return sql<{ sequence: number }>`
          INSERT INTO orchestration_events (
            event_id, aggregate_kind, stream_id, stream_version, event_type,
            occurred_at, actor_kind, payload_json, metadata_json, application_event_version
          ) VALUES (
            ${`wake:${threadId}:${version}`}, 'thread', ${threadId}, ${version},
            ${transcript ? "message.updated" : "provider-session.detached"}, ${now}, 'server',
            ${JSON.stringify(
              transcript
                ? {
                    createdBy: "agent",
                    creationSource: "web",
                    id: `message:wake:${version}`,
                    threadId,
                    runId: null,
                    nodeId: null,
                    role: "assistant",
                    text: "Working",
                    attachments: [],
                    streaming: true,
                    createdAt: now,
                    updatedAt: now,
                  }
                : { providerSessionId: "session:wake", detachedAt: now },
            )}, '{}', 2
          ) RETURNING sequence
        `.pipe(Effect.map(([row]) => row!.sequence));
      };
      const publish = (afterSequence: number) =>
        Effect.gen(function* () {
          yield* store.publishCommitted(
            yield* store
              .readApplicationEvents({
                afterSequence,
                throughSequence: yield* store.latestApplicationSequence,
              })
              .pipe(Stream.runCollect),
          );
        });
      const shell = (id: string, parent: string | null, title: string | null = null) =>
        ({
          id: ThreadId.make(id),
          projectId: ProjectId.make("project:wake"),
          title: title ?? id,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          pinnedAt: null,
          snoozedUntil: null,
          lineage: {
            parentThreadId: parent === null ? null : ThreadId.make(parent),
            relationshipToParent: parent === null ? null : "subagent",
            rootThreadId: ThreadId.make("thread:root"),
          },
          status: "completed",
          activityRunStatus: title === null ? null : "running",
          pendingRuntimeRequest: null,
          pendingBackgroundTasks: [],
        }) as unknown as OrchestrationV2ThreadShell;
      const root = shell("thread:root", null);
      const middle = shell("thread:middle", "thread:root");
      let child = shell("thread:child", "thread:middle");
      const rows = () => [root, middle, child];
      const work = (title: string) =>
        Effect.suspend(() => {
          child = shell("thread:child", "thread:middle", title);
          return insert(child.id);
        });

      // The client holds a trimmed snapshot: the dormant middle and child are left out.
      const cursor = yield* insert(root.id);
      const filtered = mode === "changes" ? 1_100 : 10;
      for (let index = 0; index < filtered; index++) yield* insert(child.id, true);
      let wake = isLiveWake ? 0 : yield* work("Working");
      const highWater = yield* store.latestApplicationSequence;
      yield* publish(0);

      let again = 0;
      const items = yield* subscribeOrchestrationV2Shell({
        afterSequence: cursor,
        requestCompletionMarker: true,
        omitIdleSubagents: true,
        omitOlderSettled: true,
        ...(compactDeltas ? { compactShell: true, compactIds: true, acceptShellDeltas: true } : {}),
      }).pipe(
        Effect.flatMap((stream) =>
          stream.pipe(
            Stream.tap((item) =>
              Effect.gen(function* () {
                if (isLiveWake && item.kind === "synchronized") {
                  wake = yield* work("Working");
                  yield* publish(highWater);
                } else if (
                  again === 0 &&
                  wake > 0 &&
                  (item.kind === "snapshot" || ("sequence" in item && item.sequence >= wake))
                ) {
                  // The child works on, so the chain the client now holds is enough.
                  const before = yield* store.latestApplicationSequence;
                  again = yield* work("Still working");
                  yield* publish(before);
                }
              }),
            ),
            Stream.takeUntil((item) => "sequence" in item && item.sequence === again),
            Stream.runCollect,
          ),
        ),
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          listActiveSubagentThreadIds: () => Effect.succeed([middle.id, child.id]),
          getThreadShell: (threadId: string) =>
            Effect.sync(() => rows().find((row) => row.id === threadId) ?? null),
          getShellSnapshot: (options?: { readonly threadIds?: ReadonlyArray<string> }) =>
            Effect.sync(() => ({
              schemaVersion: 1,
              snapshotSequence: 0,
              threads: rows().filter((row) => options?.threadIds?.includes(row.id) ?? true),
              archivedThreads: [],
            })),
          listActiveShellIndex: () =>
            Effect.sync(() =>
              rows().map((row) => ({
                ...row,
                mayBeLive: row.activityRunStatus !== null,
                hasRemoteTasks: false,
              })),
            ),
          readShellSnapshot: (options: { readonly threadIds?: ReadonlyArray<string> }) =>
            Effect.succeed(
              Effect.sync(() => ({
                schemaVersion: 1,
                snapshotSequence: 0,
                threads: rows().filter((row) => options.threadIds?.includes(row.id) ?? true),
                archivedThreads: [],
              })),
            ),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([]),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
        Effect.provideService(
          ProjectService.ProjectService,
          {} as unknown as ProjectService.ProjectService["Service"],
        ),
        Effect.provideServiceEffect(
          ProjectEnrichment.ProjectEnrichmentService,
          PubSub.unbounded().pipe(
            Effect.map(
              (changes) =>
                ({
                  subscribeChanges: PubSub.subscribe(changes),
                }) as unknown as ProjectEnrichment.ProjectEnrichmentService["Service"],
            ),
          ),
        ),
      );

      // The client's reducer commits a cursor after each item, and the completion marker moves it
      // past the filtered events it certifies.
      let held: OrchestrationV2ShellSnapshot = {
        schemaVersion: 1,
        snapshotSequence: cursor,
        projects: [],
        threads: [root],
        archivedThreads: [],
      };
      for (const item of items) {
        if (item.kind === "snapshot") {
          held = mergeShellSnapshotProjects(held, item.snapshot);
        } else if (item.kind === "synchronized" && item.throughSequence !== undefined) {
          held = {
            ...held,
            snapshotSequence: Math.max(held.snapshotSequence, item.throughSequence),
          };
        } else if ("sequence" in item) {
          held = applyShellStreamEvents(held, [item]);
        }
      }
      const byId = new Map(held.threads.map((thread) => [thread.id, thread] as const));
      let listed = byId.get(child.id);
      while (listed?.lineage.parentThreadId != null && !isListedThreadLineage(listed.lineage)) {
        listed = byId.get(listed.lineage.parentThreadId);
      }
      assert.equal(listed?.id, root.id);
      assert.equal(byId.get(child.id)?.title, "Still working");
      // One snapshot carries the chain; the child's next update goes out alone.
      const kinds = items.map((item) =>
        item.kind === "thread.updated"
          ? `${item.thread.id}@${item.sequence}`
          : item.kind === "thread.patched"
            ? `patch:${item.threadId}@${item.sequence}`
            : item.kind,
      );
      assert.deepEqual(
        kinds,
        compactDeltas
          ? ["synchronized", "snapshot", `patch:${child.id}@${again}`]
          : isLiveWake
            ? ["synchronized", "snapshot", `${child.id}@${again}`]
            : ["snapshot", "synchronized", `${child.id}@${again}`],
      );
      if (compactDeltas) {
        const syncItem = items[0];
        const snapItem = items[1];
        const patchItem = items[2];
        assert.deepEqual(syncItem, { kind: "synchronized", throughSequence: highWater });
        assert.isTrue(
          snapItem?.kind === "snapshot" &&
            snapItem.compactShell === true &&
            snapItem.idTable === true,
        );
        assert.deepEqual(patchItem, {
          kind: "thread.patched",
          sequence: again,
          location: "active",
          threadId: child.id,
          patch: { title: "Still working" },
        });
      }
    }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect("shares each live event item across subscribers and dedupes bodies per subscriber", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:shared-live");
    const messageId = MessageId.make("message:shared-live");
    const at = DateTime.makeUnsafe("2026-10-31T00:00:00.000Z");
    const owner = { threadId, runId: null, nodeId: null, createdAt: at, updatedAt: at };
    // DateTime memoizes its formatted parts, so only the plain records are frozen.
    const freeze = <A>(value: A): A => {
      if (typeof value === "object" && value !== null && !DateTime.isDateTime(value)) {
        for (const child of Object.values(value)) freeze(child);
        Object.freeze(value);
      }
      return value;
    };
    const live: ReadonlyArray<OrchestrationV2StoredEvent> = freeze([
      {
        sequence: 1,
        commandId: null,
        event: {
          id: EventId.make("event:shared-live:message"),
          type: "message.updated",
          threadId,
          occurredAt: at,
          payload: {
            ...owner,
            id: messageId,
            role: "assistant",
            text: "Done",
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "provider",
          },
        },
      },
      {
        sequence: 2,
        commandId: null,
        event: {
          id: EventId.make("event:shared-live:reply"),
          type: "turn-item.updated",
          threadId,
          occurredAt: at,
          payload: {
            ...owner,
            id: TurnItemId.make("item:shared-live:reply"),
            type: "assistant_message",
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            title: null,
            status: "completed",
            messageId,
            text: "Done",
            streaming: false,
            startedAt: at,
            completedAt: at,
          },
        },
      },
    ] as ReadonlyArray<OrchestrationV2StoredEvent>);
    const stringify = yield* Effect.acquireRelease(
      Effect.sync(() => vi.spyOn(JSON, "stringify")),
      (spy) => Effect.sync(() => spy.mockRestore()),
    );
    // The EventSink hands every subscriber the same projected objects.
    const subscribe = (acceptDedupedBodies: boolean) =>
      subscribeOrchestrationV2Thread({ threadId, afterSequence: 0, acceptDedupedBodies }).pipe(
        Effect.flatMap(Stream.runCollect),
        Effect.map((items) => Array.from(items)),
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          streamStoredEventsFrom: () => Stream.fromIterable(live),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
      );
    const [deduped, first, second] = yield* Effect.forEach([true, false, false], subscribe);

    assert.lengthOf(first!, live.length);
    first!.forEach((item, index) => {
      assert.strictEqual(item, second![index]);
      assert.strictEqual(item.kind === "event" && item.event, live[index]!.event);
    });
    assert.strictEqual(deduped![0], first![0]);
    const reply = deduped![1];
    assert.deepInclude(reply?.kind === "event" ? reply.event.payload : undefined, {
      text: "",
      textOmitted: true,
    });
    // The live buffer sizes each shared item once, not once per subscriber.
    assert.lengthOf(
      stringify.mock.calls.filter(([value]) => value?.kind === "event"),
      live.length,
    );
  }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect("shell enrichment loads only projects at refreshed workspace roots", () =>
  Effect.gen(function* () {
    const projects = yield* ProjectStore.make;
    const changes = yield* PubSub.unbounded<ProjectEnrichment.ProjectEnrichmentChange>();
    const at = "2026-10-27T00:00:00.000Z";
    const workspaceRoot = "/tmp/enrichment-refresh";
    const ids = Array.from({ length: 64 }, (_, index) =>
      ProjectId.make(`project:enrichment:${index}`),
    );
    for (const [index, projectId] of ids.entries()) {
      yield* projects.apply({
        sequence: index + 1,
        eventId: EventId.make(`event:${projectId}`),
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: at,
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId,
          title: projectId,
          workspaceRoot: index < 2 ? workspaceRoot : `${workspaceRoot}/${index}`,
          defaultModelSelection: null,
          scripts: [],
          createdAt: at,
          updatedAt: at,
        },
      });
    }

    const rowsRead: Array<number> = [];
    const unresolved = {
      repositoryIdentity: null,
      faviconPath: null,
      repositoryIdentityResolved: false,
    };
    const stream = yield* subscribeOrchestrationV2Shell({
      afterSequence: 0,
      requestCompletionMarker: true,
    }).pipe(
      Effect.provideService(ThreadManagement.ThreadManagementService, {
        listActiveSubagentThreadIds: () => Effect.succeed([]),
      } as unknown as ThreadManagement.ThreadManagementService["Service"]),
      Effect.provideService(ProjectStore.ProjectStoreV2, {
        ...projects,
        listShells: (options) =>
          projects
            .listShells(options)
            .pipe(Effect.tap((rows) => Effect.sync(() => rowsRead.push(rows.length)))),
      }),
      Effect.provideService(
        ProjectService.ProjectService,
        {} as ProjectService.ProjectService["Service"],
      ),
      Effect.provideService(ProjectEnrichment.ProjectEnrichmentService, {
        subscribeChanges: PubSub.subscribe(changes),
        getAvailable: () => Effect.succeed(unresolved),
      } as unknown as ProjectEnrichment.ProjectEnrichmentService["Service"]),
    );
    const [refresh] = yield* stream.pipe(
      Stream.tap((item) =>
        item.kind === "synchronized"
          ? PubSub.publish(changes, {
              workspaceRoot,
              repositoryIdentityResolved: true,
              enrichment: { ...unresolved, repositoryIdentityResolved: true },
            }).pipe(Effect.andThen(TestClock.adjust("25 millis")))
          : Effect.void,
      ),
      Stream.filter((item) => item.kind === "snapshot"),
      Stream.take(1),
      Stream.runCollect,
    );
    assert.isDefined(refresh);
    assert.deepEqual(
      refresh.snapshot.projects.map((project) => project.id),
      ids.slice(0, 2),
    );
    assert.deepEqual(refresh.resolvedRepositoryIdentityRoots, [workspaceRoot]);
    assert.deepEqual(rowsRead, [64, 2], "startup and refresh project rows read");
  }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect("shell snapshots omit idle children and older settled threads only on request", () =>
  Effect.gen(function* () {
    const shell = (
      id: string,
      parent: string | null,
      activityRunStatus: "running" | null,
      settledDaysAgo: number | null = null,
      root = parent ?? id,
    ) =>
      ({
        id: ThreadId.make(id),
        projectId: "project",
        archivedAt: null,
        status: activityRunStatus ?? "completed",
        activityRunStatus,
        pendingRuntimeRequest: null,
        pendingBackgroundTasks: [],
        settledOverride: settledDaysAgo === null ? null : "settled",
        settledAt:
          settledDaysAgo === null ? null : DateTime.makeUnsafe(-settledDaysAgo * 86_400_000),
        lineage: {
          parentThreadId: parent === null ? null : ThreadId.make(parent),
          relationshipToParent: parent === null ? null : "subagent",
          rootThreadId: ThreadId.make(root),
        },
      }) as unknown as OrchestrationV2ThreadShell;
    const threads = [
      shell("parent", null, null),
      shell("idle", "parent", null),
      shell("live", "parent", "running"),
      ...Array.from({ length: 25 }, (_, index) => shell(`recent-${index}`, null, null, 1)),
      shell("old", null, null, 30),
      shell("remote-parent", null, null, 40),
      shell("remote-child-parent", "parent", null),
      // A live grandchild keeps the idle subagent between it and its root.
      shell("chain-middle", "parent", null),
      shell("chain-leaf", "chain-middle", "running", null, "parent"),
      // A dormant chain is left out, but its older settled root stays listed.
      shell("nested-root", null, null, 50),
      shell("nested-middle", "nested-root", null),
      shell("nested-leaf", "nested-middle", null, null, "nested-root"),
    ];
    const firstSnapshot = (input: {
      readonly omitIdleSubagents?: boolean;
      readonly omitOlderSettled?: boolean;
    }) =>
      subscribeOrchestrationV2Shell(input).pipe(
        Effect.flatMap((stream) => stream.pipe(Stream.take(1), Stream.runCollect)),
        Effect.map(([item]) => (item?.kind === "snapshot" ? item.snapshot : null)),
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          listActiveShellIndex: () =>
            Effect.succeed(
              threads.map((thread) => ({
                ...thread,
                pinnedAt: null,
                snoozedUntil: null,
                mayBeLive: thread.activityRunStatus !== null,
                hasRemoteTasks: thread.id.startsWith("remote-"),
              })),
            ),
          readShellSnapshot: (options?: { readonly threadIds?: ReadonlyArray<string> }) =>
            Effect.succeed(
              Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 0,
                threads: threads.filter(
                  (thread) => options?.threadIds?.includes(thread.id) ?? true,
                ),
                archivedThreads: [],
              }),
            ),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([]),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
        Effect.provideService(ProjectService.ProjectService, {
          getShell: () => Effect.succeedNone,
        } as unknown as ProjectService.ProjectService["Service"]),
        Effect.provideServiceEffect(
          ProjectEnrichment.ProjectEnrichmentService,
          PubSub.unbounded().pipe(
            Effect.map(
              (changes) =>
                ({
                  subscribeChanges: PubSub.subscribe(changes),
                }) as unknown as ProjectEnrichment.ProjectEnrichmentService["Service"],
            ),
          ),
        ),
      );

    const recent = threads.slice(3, 28).map((thread) => thread.id);
    const full = yield* firstSnapshot({});
    assert.deepEqual(
      full?.threads.map((thread) => thread.id),
      threads.map((thread) => thread.id),
    );
    assert.isUndefined(full?.olderSettled);
    const withoutChildren = yield* firstSnapshot({ omitIdleSubagents: true });
    assert.deepEqual(
      withoutChildren?.threads.map((thread) => thread.id),
      [
        "parent",
        "live",
        ...recent,
        "old",
        "remote-parent",
        "remote-child-parent",
        "chain-middle",
        "chain-leaf",
        "nested-root",
      ],
    );
    // A linked environment's clients nest its task under its parent, so that parent stays: an
    // older settled thread or an idle subagent.
    const withoutOld = yield* firstSnapshot({ omitIdleSubagents: true, omitOlderSettled: true });
    assert.deepEqual(
      withoutOld?.threads.map((thread) => thread.id),
      [
        "parent",
        "live",
        ...recent,
        "remote-parent",
        "remote-child-parent",
        "chain-middle",
        "chain-leaf",
        "nested-root",
      ],
    );
    assert.deepEqual(withoutOld?.olderSettled?.counts, [
      { projectId: ProjectId.make("project"), count: 3 },
    ]);
  }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

// Build the production RPC layer; unrelated capabilities fail if this test calls them.
const layerUnusedConfigRpcServices = Layer.mergeAll(
  Layer.mock(KnownWorkspaces.KnownWorkspaces)({}),
  Layer.mock(BuiltInDrivers.SourceControlDrivers)({ kinds: [], loaded: () => [] }),
  Layer.mock(DocumentText.DocumentText)({}),
  Layer.mock(ServerSecretStore.ServerSecretStore)({}),
  Layer.mock(SecretCheck.SecretCheck)({}),
  Layer.mock(WorkspacePaths.WorkspacePaths)({}),
  Layer.mock(TraceDiagnostics.TraceDiagnostics)({}),
  Layer.mock(TriageService.TriageService)({}),
  Layer.mock(TextGenerators.TextGenerators)({}),
  Layer.mock(ProjectFaviconResolver.ProjectFaviconResolver)({}),
  Layer.mock(ProjectEnrichment.ProjectEnrichmentService)({}),
  Layer.mock(AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator)({}),
  Layer.mock(AcpRegistrySupport.AcpRegistryCatalog)({}),
  Layer.mock(AcpRegistrySessions.AcpRegistrySessions)({}),
  Layer.mock(AgentSessionImporter.AgentSessionImporter)({}),
  Layer.mock(AgentSessionScanner.AgentSessionScanner)({}),
  Layer.mock(AntigravityInstallation.AntigravityInstallation)({
    managedDirectory: "/unused",
    supported: true,
  }),
  Layer.mock(BackgroundPolicy.BackgroundPolicy)({}),
  Layer.mock(CheckpointDiffQuery.CheckpointDiffQuery)({}),
  Layer.mock(NativeChildWorkQuery.NativeChildWorkQuery)({}),
  Layer.mock(CommandOutputHub.CommandOutputHub)({}),
  ThreadViewers.layer,
  Layer.mock(CodexInstallation.CodexInstallation)({ managedDirectory: "/unused" }),
  Layer.mock(DeviceService.DeviceService)({}),
  Layer.mock(EnvironmentTheme.EnvironmentThemeService)({}),
  Layer.mock(GitWorkflowService.GitWorkflowService)({}),
  Layer.mock(HostResources.HostResources)({}),
  Layer.mock(McpAppRequests.McpAppRequests)({}),
  Layer.mock(McpSignIn.McpSignIn)({}),
  Layer.mock(AgentMcpServers.AgentMcpServers)({}),
  Layer.mock(McpServerTrial.McpServerTrial)({}),
  Layer.mock(ModelManifest.ModelManifest)({}),
  Layer.mock(OrchestrationEventStore.OrchestrationEventStore)({}),
  Layer.mock(Orchestrator.OrchestratorV2)({}),
  Layer.mock(OtlpEndpointCheck.OtlpEndpointCheck)({}),
  Layer.mock(PairingGrantStore.PairingGrantStore)({}),
  Layer.mock(PeerLinks.PeerLinks)({}),
  Layer.mock(PeerLinkRequests.PeerLinkRequests)({}),
  Layer.mock(PeerThreadRelay.PeerThreadRelay)({}),
  Layer.mock(PeerClientPairing.PeerClientPairing)({}),
  Layer.mock(ThreadHandoff.ThreadHandoff)({}),
  Layer.mock(PortScanner.PortDiscovery)({ trackAgent: () => () => undefined }),
  Layer.mock(PreviewManager.PreviewManager)({}),
  Layer.mock(ProcessDiagnostics.ProcessDiagnostics)({}),
  Layer.mock(ProcessResourceMonitor.ProcessResourceMonitor)({}),
  Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({}),
  Layer.mock(ProjectService.ProjectService)({}),
  Layer.mock(ProjectSetupScriptRunner.ProjectSetupScriptRunner)({}),
  Layer.mock(ProjectStore.ProjectStoreV2)({}),
  Layer.mock(ProviderAuthService.ProviderAuthService)({}),
  Layer.mock(ProviderInstallation.ProviderInstallation)({}),
  Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({}),
  Layer.mock(ProviderLatestVersions.ProviderLatestVersions)({}),
  Layer.mock(ProviderMaintenanceRunner.ProviderMaintenanceRunner)({}),
  Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({}),
  Layer.mock(PullRequestReviewGuideService.PullRequestReviewGuideService)({}),
  Layer.mock(PullRequestService.PullRequestService)({}),
  Layer.mock(IssueService.IssueService)({}),
  Layer.mock(ThreadIssueService.ThreadIssueService)({}),
  Layer.mock(IssueTrackerConnections.IssueTrackerConnections)({}),
  Layer.mock(LinearWorkspaces.LinearWorkspaces)({}),
  Layer.mock(PullRequestSyncReactor.PullRequestSyncReactor)({}),
  Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
  Layer.mock(ResourceTelemetry.ResourceTelemetry)({}),
  Layer.mock(ReviewService.ReviewService)({}),
  Layer.mock(ScheduledTasks.ScheduledTaskService)({}),
  Workflows.layerDisabled,
  Layer.mock(WorkflowRuntime.WorkflowDefinitions)({}),
  WorkflowFilesConsent.WorkflowFilesConsent.layerTest(false),
  Layer.mock(WorkflowFilesConsentWrites.WorkflowFilesConsentWrites)({}),
  Layer.mock(SecretRequests.SecretRequests)({}),
  Layer.mock(SecretResolver.SecretResolver)({}),
  Layer.mock(ServerLifecycleEvents.ServerLifecycleEvents)({}),
  Layer.mock(ServerRuntimeStartup.ServerRuntimeStartup)({}),
  Layer.mock(SessionStore.SessionStore)({ cookieName: "config-test" }),
  Layer.mock(SourceControlDiscovery.SourceControlDiscovery)({}),
  Layer.mock(SourceControlRepositoryService.SourceControlRepositoryService)({}),
  Layer.mock(SourceControlSignIn.SourceControlSignIn)({}),
  Layer.mock(StorageCleanup.StorageCleanup)({}),
  Layer.mock(WorktreeUsage.WorktreeUsage)({}),
  Layer.mock(SettledThreadDeletion.SettledThreadDeletion)({}),
  Layer.mock(DatabaseStorage.DatabaseStorage)({}),
  Layer.mock(TerminalManager.TerminalManager)({}),
  Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
  Layer.mock(ThreadManagement.ThreadManagementService)({}),
  Layer.mock(Bots.Bots)({}),
  Layer.mock(Spaces.Spaces)({}),
  BotAccountTestkit.layerOff,
  ProtectionSetupTestkit.layerTest(),
  Layer.mock(Inbox.Inbox)({}),
  Layer.mock(PushDevices.PushDevices)({}),
  Layer.mock(Automations.Automations)({ tasks: {} as never }),
  Layer.mock(AutomationRuns.AutomationRuns)({}),
  Layer.mock(AutomationReview.AutomationReview)({ forgetBot: () => Effect.void }),
  Layer.mock(AutomationAskBot.AutomationAskBot)({}),
  Layer.mock(AutomationFix.AutomationFix)({}),
  Layer.mock(AutomationHistory.AutomationHistory)({}),
  Layer.mock(AutomationHooks.AutomationHooks)({}),
  Layer.mock(PublicDoor.PublicDoor)({ turnsAway: () => false }),
  Layer.mock(BotMail.BotMail)({}),
  Layer.mock(DesignFiles.DesignFiles)({}),
  Layer.mock(DesignAssets.DesignAssets)({}),
  Layer.mergeAll(
    Layer.mock(DesignGestures.DesignGestures)({}),
    Layer.mock(PreviewCards.PreviewCards)({}),
    Layer.mock(ShownCards.ShownCards)({}),
  ),
  Layer.mock(YunooIssues.YunooIssues)({}),
  Layer.mock(IssueWork.IssueWork)({}),
  Layer.mock(BotMainThread.BotMainThread)({}),
  Layer.mock(SkillDrafts.SkillDrafts)({ discardAll: () => Effect.void }),
  Layer.mock(ComposioConnection.ComposioConnection)({}),
  Layer.mock(BotSecrets.BotSecrets)({}),
  Layer.mock(SkillSync.SkillSync)({}),
  Layer.mock(AtelierApps.AtelierApps)({}),
  Layer.mock(AppCalls.AppCalls)({ isCut: () => false, status: Stream.empty }),
  Layer.mock(AppSignIns.AppSignIns)({}),
  Layer.mock(AppTroubles.AppTroubles)({}),
  Layer.mock(SkillGithub.SkillGithub)({}),
  Layer.mock(ThreadSearch.ThreadSearch)({}),
  Layer.mock(UsageService.UsageService)({}),
  Layer.mock(VcsProvisioningService.VcsProvisioningService)({}),
  Layer.mock(VcsStatusBroadcaster.VcsStatusBroadcaster)({}),
  Layer.mock(WorkspaceEntries.WorkspaceEntries)({}),
  Layer.mock(WorkspaceFolders.WorkspaceFolders)({}),
  Layer.mock(TaskFolders.TaskFolders)({}),
  Layer.mock(ThreadWorktreeRestore)({}),
  Layer.mock(LayoutCommandApprovalWrites.LayoutCommandApprovalWrites)({}),
  Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({}),
  Layer.mock(WorktreeSetupTracker.WorktreeSetupTracker)({}),
  FeatureFlags.layerTest(),
);

const layerConfigSources = Layer.mergeAll(
  Keybindings.layer,
  AssetSigner.layer.pipe(Layer.provide(ServerSecretStore.layer)),
  WorkspacePreviewRevisions.layer,
  ServerSettings.layer.pipe(
    Layer.provide(Layer.merge(ServerSecretStore.layer, ManagedPolicy.layerTest())),
  ),
).pipe(
  Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
  Layer.provideMerge(
    Layer.fresh(
      ServerConfigModule.layerTest(process.cwd(), { prefix: "yunoo-config-subscription-test-" }),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.live.each([
  { subject: "desktop-bootstrap", extensions: "", framed: false },
  { subject: "one-time-token", extensions: "permessage-deflate", framed: false },
])(
  "negotiates compression and batches compressed frames for $subject sessions (framed=$framed)",
  ({ subject, extensions, framed }) =>
    Effect.gen(function* () {
      const services = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ServerBrowser.ServerBrowser)({
          profileReporter: Effect.succeed(() => Effect.void),
        }),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          authenticateWebSocketUpgrade: () =>
            Effect.succeed({
              sessionId: AuthSessionId.make("compression-test"),
              subject,
              method: "bearer-access-token",
              scopes: [],
            }),
        }),
        Layer.mock(SessionStore.SessionStore)({
          cookieName: "compression-test",
          markConnected: () => Effect.void,
          markDisconnected: () => Effect.void,
          awaitInvalidation: () => Effect.never,
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          namedProjectsRoot: process.cwd(),
        }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ProviderRegistry.ProviderRegistry)({}),
        Layer.mock(UsageLimitSources.UsageLimitSources)({}),
        Layer.mock(ExternalLauncher.ExternalLauncher)({}),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
        Layer.mock(DirectEndpoints.DirectEndpoints)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({}),
        Layer.mock(VcsProcess.VcsProcess)({
          run: (input) =>
            Effect.fail(
              new VcsProcessSpawnError({
                operation: input.operation,
                command: input.command,
                cwd: input.cwd,
                cause: "No VCS commands in the compression fixture",
              }),
            ),
        }),
        ProviderInstallationGate.layer,
        FetchHttpClient.layer,
      );
      const context = yield* Layer.build(
        HttpRouter.serve(Ws.layer, { disableListenLog: true }).pipe(
          Layer.provideMerge(
            NodeHttpServer.layer(NodeHttp.createServer, {
              host: "127.0.0.1",
              port: 0,
              websocket: RPC_WEBSOCKET_OPTIONS,
            }),
          ),
          Layer.provide(services),
          Layer.provide(layerConfigSources),
        ),
      );
      const server = Context.get(context, HttpServer.HttpServer);
      const origin = HttpServer.formatAddress(server.address).replace(/^http/, "ws");
      const socket = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new WebSocket(
              `${origin}/ws?${ORCHESTRATION_PROTOCOL_QUERY_PARAM}=${ORCHESTRATION_PROTOCOL_VERSION}${framed ? `&${SOCKET_FRAME_PARTS_QUERY_PARAM}=1` : ""}`,
              {
                origin: "yunoo://app",
              },
            ),
        ),
        (socket) => Effect.sync(() => socket.terminate()),
      );
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve, reject) => {
            socket.once("open", resolve);
            socket.once("error", reject);
          }),
      );
      assert.equal(socket.extensions, extensions);

      const frames = yield* Effect.callback<number>((resume) => {
        let count = 0;
        let answers = 0;
        socket.on("message", (data) => {
          count += 1;
          answers += RpcSerialization.json.makeUnsafe().decode(String(data)).length;
          if (answers === 40) resume(Effect.succeed(count));
        });
        socket.send(JSON.stringify(Array.from({ length: 40 }, () => ({ _tag: "Ping" }))));
      });
      if (extensions === "") assert.equal(frames, 40);
      else assert.isBelow(frames, 10);
    }).pipe(Effect.scoped),
);

it.effect.each([
  "pending",
  "cached",
  "omit-keybindings",
  "expired-editors",
  "expired-targets",
  "direct-pending",
  "direct-cached",
  "direct-settled",
  "direct-reversed-completion",
  "direct-failed",
  "direct-interrupted",
] as const)(
  "%s endpoint discovery preserves initial config and updates through discovery and ACK",
  (discovery) =>
    Effect.gen(function* () {
      const keybindings = yield* Keybindings.Keybindings;
      const settings = yield* ServerSettings.ServerSettingsService;
      const keybindingsSubscribed = yield* Deferred.make<void>();
      const settingsSubscribed = yield* Deferred.make<void>();
      const keybindingsChanges = keybindings.subscribeChanges.pipe(
        Effect.tap(() => Deferred.succeed(keybindingsSubscribed, undefined)),
      );
      const settingsChanges = settings.subscribeChanges.pipe(
        Effect.tap(() => Deferred.succeed(settingsSubscribed, undefined)),
      );
      const initialKeybindings = (yield* keybindings.getSnapshot).keybindings;
      const discoveryStarted = yield* Deferred.make<void>();
      const finishDiscovery = yield* Deferred.make<void>();
      const remoteDiscoveryStarted = yield* Deferred.make<void>();
      const finishRemoteDiscovery = yield* Deferred.make<void>();
      const targets = [{ kind: "mdns" as const, host: "test.local" }];
      const omitKeybindings = discovery === "omit-keybindings";
      const direct = discovery.startsWith("direct-");
      const bound = [{ kind: "lan" as const, httpBaseUrl: "http://192.168.1.10:3773/" }];
      const fresherBound = [
        ...bound,
        { kind: "lan" as const, httpBaseUrl: "http://192.168.1.20:3773/" },
      ];
      const tailnet = { kind: "tailnet" as const, httpBaseUrl: "https://test.ts.net/" };
      const endpoints = [...bound, tailnet];
      const mergedEndpoints = [...fresherBound, tailnet];
      const directStarted = yield* Deferred.make<void>();
      const finishDirect = yield* Deferred.make<void>();
      const directStopped = yield* Deferred.make<void>();
      const availableStarted = yield* Deferred.make<void>();
      const finishAvailable = yield* Deferred.make<void>();
      let resolveAvailableCalls = 0;
      const responses = yield* Queue.unbounded<ServerConfigStreamEvent>();
      const configRpcServices = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({
          // An expired cache answers stale at once; only the settled read sees its refresh.
          resolveAvailableEditors: () =>
            Deferred.succeed(discoveryStarted, undefined).pipe(
              Effect.andThen(
                discovery === "expired-editors" ? Effect.void : Deferred.await(finishDiscovery),
              ),
              Effect.as(discovery === "expired-editors" ? [] : (["file-manager"] as const)),
            ),
          resolveSettledAvailableEditors: () =>
            Deferred.await(finishDiscovery).pipe(Effect.as(["file-manager"] as const)),
          resolveFileManagerRevealKind: () => Effect.succeed("file-explorer"),
          resolveSettledFileManagerRevealKind: () => Effect.succeed("file-explorer"),
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([]),
          streamChanges: Stream.never,
        }),
        Layer.mock(UsageLimitSources.UsageLimitSources)({ streamChanges: Stream.make([]) }),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
          resolveTargets: () =>
            Deferred.succeed(remoteDiscoveryStarted, undefined).pipe(
              Effect.andThen(
                discovery === "cached" || direct || discovery === "expired-targets"
                  ? Effect.void
                  : Deferred.await(finishRemoteDiscovery),
              ),
              Effect.as(discovery === "expired-targets" ? [] : targets),
            ),
          resolveSettledTargets: () =>
            (discovery === "cached" || direct
              ? Effect.void
              : Deferred.await(finishRemoteDiscovery)
            ).pipe(Effect.as(targets)),
        }),
        Layer.mock(DirectEndpoints.DirectEndpoints)({
          resolveAvailable: () =>
            Effect.suspend(() => {
              resolveAvailableCalls += 1;
              return discovery === "direct-reversed-completion"
                ? Deferred.succeed(availableStarted, undefined).pipe(
                    Effect.andThen(Deferred.await(finishAvailable)),
                    Effect.as(bound),
                  )
                : Effect.succeed(discovery === "direct-cached" ? endpoints : bound);
            }),
          resolve: () =>
            direct
              ? Deferred.succeed(directStarted, undefined).pipe(
                  Effect.andThen(
                    discovery === "direct-cached" || discovery === "direct-settled"
                      ? Effect.void
                      : discovery === "direct-reversed-completion"
                        ? Deferred.await(availableStarted)
                        : Deferred.await(finishDirect),
                  ),
                  Effect.andThen(
                    discovery === "direct-failed"
                      ? Effect.die("probe failed")
                      : Effect.succeed(
                          discovery === "direct-reversed-completion" ? mergedEndpoints : endpoints,
                        ),
                  ),
                  Effect.tap(() =>
                    discovery === "direct-reversed-completion"
                      ? Deferred.succeed(finishAvailable, undefined)
                      : Effect.void,
                  ),
                  Effect.onExit(() => Deferred.succeed(directStopped, undefined)),
                )
              : Effect.succeed(bound),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          scratchRoot: Effect.succeedNone,
          namedProjectsRoot: process.cwd(),
        }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId: EnvironmentId.make("config-test"),
            label: "Config test",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          getDescriptor: () =>
            Effect.succeed({
              policy: "loopback-browser",
              bootstrapMethods: [],
              sessionMethods: ["browser-session-cookie"],
              sessionCookieName: "config-test-session",
            }),
        }),
        // Signal subscription on either accessor so the test also fails, rather
        // than hangs, against a handler that subscribes after the snapshot.
        Layer.succeed(Keybindings.Keybindings, {
          ...keybindings,
          streamChanges: Stream.unwrap(keybindingsChanges),
          subscribeChanges: keybindingsChanges,
        }),
        Layer.succeed(ServerSettings.ServerSettingsService, {
          ...settings,
          streamChanges: Stream.unwrap(settingsChanges),
          subscribeChanges: settingsChanges,
        }),
      );
      const server = yield* RpcServer.makeNoSerialization(
        RpcGroup.make(WsSubscribeServerConfigRpc),
        {
          ...WS_RPC_SERVER_OPTIONS,
          onFromServer: (response) =>
            response._tag === "Chunk"
              ? Effect.forEach(response.values, (event) => Queue.offer(responses, event), {
                  discard: true,
                })
              : Effect.void,
        },
      ).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("config-test"),
              subject: "config-test",
              method: "browser-session-cookie",
              scopes: [],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(configRpcServices)),
        ),
      );
      const requestId = RpcMessage.RequestId("config");
      const acknowledge = server.write(0, { _tag: "Ack", requestId });
      yield* server.write(0, {
        _tag: "Request",
        id: requestId,
        tag: WS_METHODS.subscribeServerConfig,
        payload: omitKeybindings ? { omitKeybindings: true } : {},
        headers: Headers.empty,
      });
      yield* Deferred.await(discoveryStarted);
      assert.isTrue(yield* Deferred.isDone(remoteDiscoveryStarted));

      const snapshot = yield* Queue.take(responses);
      assert.equal(snapshot.type, "snapshot");
      if (snapshot.type !== "snapshot") return yield* Effect.die("Missing initial snapshot");
      assert.deepEqual(snapshot.config.availableEditors, []);
      assert.deepEqual(
        snapshot.config.remoteOpenTargets,
        discovery === "cached" || direct ? targets : [],
      );
      assert.deepEqual(
        snapshot.config.directEndpoints,
        discovery === "direct-reversed-completion"
          ? mergedEndpoints
          : discovery === "direct-cached" || discovery === "direct-settled"
            ? endpoints
            : bound,
      );
      if (discovery === "direct-settled") {
        assert.equal(resolveAvailableCalls, 0);
      }
      assert.isFalse(snapshot.config.settings.defaultAutoPull);
      assert.deepEqual(snapshot.config.keybindings, omitKeybindings ? [] : initialKeybindings);
      const duringDiscovery = yield* settings.updateSettings({ defaultAutoPull: true });
      const duringAck = yield* keybindings.upsertKeybindingRule({
        key: "mod+alt+y",
        command: "terminal.toggle",
      });
      yield* acknowledge;
      if (!omitKeybindings) yield* Deferred.await(keybindingsSubscribed);
      yield* Deferred.await(settingsSubscribed);

      // Later updates expose a dropped buffered event as a value mismatch, not a timeout.
      const latestSettings = yield* settings.updateSettings({ enableProviderUpdateChecks: false });
      const latestKeybindings = yield* keybindings.upsertKeybindingRule({
        key: "mod+alt+z",
        command: "terminal.split",
      });
      const expectedSettings = [duringDiscovery, latestSettings].map((value) =>
        ServerSettings.redactServerSettingsForClient(value, { secretReferences: true }),
      );
      const expectedKeybindings = omitKeybindings
        ? []
        : [duringAck.keybindings, latestKeybindings.keybindings];
      // The two sources can interleave, but each must retain its own publication order.
      const expectedUpdateCount = expectedSettings.length + expectedKeybindings.length;
      for (let i = 0; i < expectedUpdateCount; i++) {
        const event = yield* Queue.take(responses);
        if (event.type === "settingsUpdated") {
          assert.deepEqual(event.payload.settings, expectedSettings.shift());
        } else {
          assert.equal(event.type, "keybindingsUpdated");
          if (event.type !== "keybindingsUpdated")
            return yield* Effect.die("Unexpected config event");
          assert.deepEqual(event.payload.keybindings, expectedKeybindings.shift());
          assert.deepEqual(event.payload.issues, []);
        }
        yield* acknowledge;
      }
      assert.isEmpty(expectedSettings);
      assert.isEmpty(expectedKeybindings);
      if (discovery === "pending" || discovery === "expired-targets") {
        yield* Deferred.await(remoteDiscoveryStarted);
        yield* Deferred.succeed(finishRemoteDiscovery, undefined);
        const resolved = yield* Queue.take(responses);
        assert.equal(resolved.type, "snapshot");
        if (resolved.type !== "snapshot") return yield* Effect.die("Missing remote targets");
        assert.deepEqual(resolved.config.remoteOpenTargets, targets);
        assert.deepEqual(
          resolved.config.settings,
          ServerSettings.redactServerSettingsForClient(latestSettings, { secretReferences: true }),
        );
        assert.deepEqual(resolved.config.keybindings, latestKeybindings.keybindings);
        yield* acknowledge;
      }
      if (direct) {
        yield* Deferred.await(directStarted);
        if (discovery === "direct-pending") {
          yield* Deferred.succeed(finishDirect, undefined);
          const resolved = yield* Queue.take(responses);
          assert.equal(resolved.type, "snapshot");
          if (resolved.type !== "snapshot") return yield* Effect.die("Missing direct endpoints");
          assert.deepEqual(resolved.config.directEndpoints, endpoints);
          assert.deepEqual(
            resolved.config.settings,
            ServerSettings.redactServerSettingsForClient(latestSettings, {
              secretReferences: true,
            }),
          );
          assert.deepEqual(resolved.config.keybindings, latestKeybindings.keybindings);
          yield* acknowledge;
        } else if (discovery === "direct-failed") {
          yield* Deferred.succeed(finishDirect, undefined);
          yield* Deferred.await(directStopped);
          yield* settings.updateSettings({ defaultAutoPull: false });
          const event = yield* Queue.take(responses);
          assert.equal(event.type, "settingsUpdated");
          yield* acknowledge;
        }
      }
      yield* Deferred.succeed(finishDiscovery, undefined);
      const resolvedEditors = yield* Queue.take(responses);
      assert.equal(resolvedEditors.type, "snapshot");
      if (resolvedEditors.type !== "snapshot") return yield* Effect.die("Missing editors");
      assert.deepEqual(resolvedEditors.config.availableEditors, ["file-manager"]);
      assert.equal(resolvedEditors.config.shellRevealInFileManagerKind, "file-explorer");
      assert.deepEqual(
        resolvedEditors.config.keybindings,
        omitKeybindings ? [] : latestKeybindings.keybindings,
      );
      yield* acknowledge;
      yield* server.write(0, { _tag: "Interrupt", requestId, interruptors: [] });
      if (direct) yield* Deferred.await(directStopped);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(layerConfigSources),
          Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
          Layer.mock(ServerBrowser.ServerBrowser)({}),
        ),
      ),
    ),
);

it.effect(
  "subscribeServerConfig with discoveryDeltas emits compact discoveryUpdated events instead of full snapshots",
  () =>
    Effect.gen(function* () {
      const finishEditors = yield* Deferred.make<void>();
      const finishRemote = yield* Deferred.make<void>();
      const finishDirect = yield* Deferred.make<void>();
      const targets = [{ kind: "mdns" as const, host: "test.local" }];
      const bound = [{ kind: "lan" as const, httpBaseUrl: "http://192.168.1.10:3773/" }];
      const endpoints = [
        ...bound,
        { kind: "tailnet" as const, httpBaseUrl: "https://test.ts.net/" },
      ];
      const responses = yield* Queue.unbounded<ServerConfigStreamEvent>();
      const configRpcServices = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({
          resolveAvailableEditors: () =>
            Deferred.await(finishEditors).pipe(Effect.as(["file-manager"] as const)),
          resolveSettledAvailableEditors: () =>
            Deferred.await(finishEditors).pipe(Effect.as(["file-manager"] as const)),
          resolveFileManagerRevealKind: () => Effect.succeed("file-explorer"),
          resolveSettledFileManagerRevealKind: () => Effect.succeed("file-explorer"),
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([]),
          streamChanges: Stream.never,
        }),
        Layer.mock(UsageLimitSources.UsageLimitSources)({ streamChanges: Stream.make([]) }),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
          resolveTargets: () => Deferred.await(finishRemote).pipe(Effect.as(targets)),
          resolveSettledTargets: () => Deferred.await(finishRemote).pipe(Effect.as(targets)),
        }),
        Layer.mock(DirectEndpoints.DirectEndpoints)({
          resolveAvailable: () => Effect.succeed(bound),
          resolve: () => Deferred.await(finishDirect).pipe(Effect.as(endpoints)),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          scratchRoot: Effect.succeedNone,
          namedProjectsRoot: process.cwd(),
        }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId: EnvironmentId.make("config-delta-test"),
            label: "Config delta test",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          getDescriptor: () =>
            Effect.succeed({
              policy: "loopback-browser",
              bootstrapMethods: [],
              sessionMethods: ["browser-session-cookie"],
              sessionCookieName: "config-delta-test-session",
            }),
        }),
      );
      const server = yield* RpcServer.makeNoSerialization(
        RpcGroup.make(WsSubscribeServerConfigRpc),
        {
          ...WS_RPC_SERVER_OPTIONS,
          onFromServer: (response) =>
            response._tag === "Chunk"
              ? Effect.forEach(response.values, (event) => Queue.offer(responses, event), {
                  discard: true,
                })
              : Effect.void,
        },
      ).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("config-delta-test"),
              subject: "config-delta-test",
              method: "browser-session-cookie",
              scopes: [],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(configRpcServices)),
        ),
      );
      const requestId = RpcMessage.RequestId("config-delta");
      const acknowledge = server.write(0, { _tag: "Ack", requestId });
      yield* server.write(0, {
        _tag: "Request",
        id: requestId,
        tag: WS_METHODS.subscribeServerConfig,
        payload: { discoveryDeltas: true },
        headers: Headers.empty,
      });

      const snapshot = yield* Queue.take(responses);
      assert.equal(snapshot.type, "snapshot");
      const snapshotBytes = JSON.stringify(snapshot).length;
      yield* acknowledge;

      yield* Deferred.succeed(finishRemote, undefined);
      const remoteEvent = yield* Queue.take(responses);
      assert.deepEqual(remoteEvent, {
        version: 1,
        type: "discoveryUpdated",
        payload: { remoteOpenTargets: targets },
      });
      yield* acknowledge;

      yield* Deferred.succeed(finishDirect, undefined);
      const directEvent = yield* Queue.take(responses);
      assert.deepEqual(directEvent, {
        version: 1,
        type: "discoveryUpdated",
        payload: { directEndpoints: endpoints },
      });
      yield* acknowledge;

      yield* Deferred.succeed(finishEditors, undefined);
      const editorsEvent = yield* Queue.take(responses);
      assert.deepEqual(editorsEvent, {
        version: 1,
        type: "discoveryUpdated",
        payload: {
          availableEditors: ["file-manager"],
          shellRevealInFileManager: true,
          shellRevealInFileManagerKind: "file-explorer",
        },
      });
      yield* acknowledge;

      const deltaBytes = JSON.stringify([remoteEvent, directEvent, editorsEvent]).length;
      assert.isBelow(deltaBytes, snapshotBytes * 0.25);

      yield* server.write(0, { _tag: "Interrupt", requestId, interruptors: [] });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(layerConfigSources),
          Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
          Layer.mock(ServerBrowser.ServerBrowser)({}),
        ),
      ),
    ),
);

it.effect("a scratch folder whose Git check recovers after the snapshot reaches the client", () =>
  Effect.gen(function* () {
    const gitAnswers = yield* Deferred.make<void>();
    const responses = yield* Queue.unbounded<ServerConfigStreamEvent>();
    const configRpcServices = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.mock(ExternalLauncher.ExternalLauncher)({
        resolveAvailableEditors: () => Effect.succeed([]),
        resolveSettledAvailableEditors: () => Effect.succeed([]),
        resolveFileManagerRevealKind: () => Effect.undefined,
        resolveSettledFileManagerRevealKind: () => Effect.undefined,
      }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.succeed([]),
        streamChanges: Stream.never,
      }),
      Layer.mock(UsageLimitSources.UsageLimitSources)({ streamChanges: Stream.make([]) }),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
        resolveTargets: () => Effect.succeed([]),
        resolveSettledTargets: () => Effect.succeed([]),
      }),
      Layer.mock(DirectEndpoints.DirectEndpoints)({
        resolve: () => Effect.succeed([]),
        resolveAvailable: () => Effect.succeed([]),
      }),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
        scratchRoot: Effect.succeedNone,
        settledScratchRoot: Deferred.await(gitAnswers).pipe(
          Effect.as(Option.some("/yunoo/scratch")),
        ),
        namedProjectsRoot: process.cwd(),
      }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getDescriptor: Effect.succeed({
          environmentId: EnvironmentId.make("config-scratch-test"),
          label: "Config scratch test",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0",
          capabilities: { repositoryIdentity: false },
        }),
      }),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({
        getDescriptor: () =>
          Effect.succeed({
            policy: "loopback-browser",
            bootstrapMethods: [],
            sessionMethods: ["browser-session-cookie"],
            sessionCookieName: "config-scratch-test-session",
          }),
      }),
    );
    const server = yield* RpcServer.makeNoSerialization(RpcGroup.make(WsSubscribeServerConfigRpc), {
      ...WS_RPC_SERVER_OPTIONS,
      onFromServer: (response) =>
        response._tag === "Chunk"
          ? Effect.forEach(response.values, (event) => Queue.offer(responses, event), {
              discard: true,
            })
          : Effect.void,
    }).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("config-scratch-test"),
            subject: "config-scratch-test",
            method: "browser-session-cookie",
            scopes: [],
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(Layer.provide(configRpcServices)),
      ),
    );
    const requestId = RpcMessage.RequestId("config-scratch");
    yield* server.write(0, {
      _tag: "Request",
      id: requestId,
      tag: WS_METHODS.subscribeServerConfig,
      payload: {},
      headers: Headers.empty,
    });

    const snapshot = yield* Queue.take(responses);
    if (snapshot.type !== "snapshot") return yield* Effect.die("Missing initial snapshot");
    assert.isUndefined(snapshot.config.scratchWorkspaceRoot);
    yield* server.write(0, { _tag: "Ack", requestId });

    yield* Deferred.succeed(gitAnswers, undefined);
    const recovered = yield* Queue.take(responses);
    if (recovered.type !== "snapshot") return yield* Effect.die("Expected a config snapshot");
    assert.equal(recovered.config.scratchWorkspaceRoot, "/yunoo/scratch");

    yield* server.write(0, { _tag: "Interrupt", requestId, interruptors: [] });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.fresh(layerConfigSources),
        Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
        Layer.mock(ServerBrowser.ServerBrowser)({}),
      ),
    ),
  ),
);

it.effect("access changes made while the snapshot loads reach the client after it", () =>
  Effect.gen(function* () {
    const pairingChanges = yield* PubSub.unbounded<PairingGrantStore.BootstrapCredentialChange>();
    const sessionChanges = yield* PubSub.unbounded<SessionStore.SessionCredentialChange>();
    const subscribed = yield* Queue.unbounded<void>();
    const subscribe = <A>(changes: PubSub.PubSub<A>) =>
      Stream.unwrap(
        PubSub.subscribe(changes).pipe(
          Effect.tap(() => Queue.offer(subscribed, undefined)),
          Effect.map(Stream.fromSubscription),
        ),
      );
    const revokedElsewhere = AuthSessionId.make("revoked-elsewhere");
    const responses = yield* Queue.unbounded<AuthAccessStreamEvent>();
    const server = yield* RpcServer.makeNoSerialization(WsRpcGroup, {
      ...WS_RPC_SERVER_OPTIONS,
      onFromServer: (response) =>
        response._tag === "Chunk"
          ? Effect.forEach(
              response.values,
              (event) => Queue.offer(responses, event as AuthAccessStreamEvent),
              {
                discard: true,
              },
            )
          : Effect.void,
    }).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("current"),
            subject: "current",
            method: "browser-session-cookie",
            scopes: [],
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(
          Layer.merge(RpcAuthorization.layer([AuthAccessReadScope])),
          Layer.provide(
            Layer.mergeAll(
              layerUnusedConfigRpcServices,
              Layer.mock(ExternalLauncher.ExternalLauncher)({}),
              Layer.mock(ProviderRegistry.ProviderRegistry)({}),
              Layer.mock(UsageLimitSources.UsageLimitSources)({}),
              Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
              Layer.mock(DirectEndpoints.DirectEndpoints)({}),
              Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
                namedProjectsRoot: "/unused",
              }),
              Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
              Layer.mock(ServerEnvironment.ServerEnvironment)({}),
              Layer.mock(EnvironmentAuth.EnvironmentAuth)({
                listPairingLinks: () => Effect.succeed([]),
                // Another client revokes a session after the snapshot read it.
                listClientSessions: () =>
                  PubSub.publish(sessionChanges, {
                    type: "clientRemoved",
                    sessionId: revokedElsewhere,
                  }).pipe(Effect.as([])),
              }),
              Layer.mock(PairingGrantStore.PairingGrantStore)({
                streamChanges: subscribe(pairingChanges),
              }),
              Layer.mock(SessionStore.SessionStore)({
                cookieName: "auth-access-test",
                streamChanges: subscribe(sessionChanges),
              }),
            ),
          ),
        ),
      ),
    );
    const requestId = RpcMessage.RequestId("auth-access");
    yield* server.write(0, {
      _tag: "Request",
      id: requestId,
      tag: WS_METHODS.subscribeAuthAccess,
      payload: {},
      headers: Headers.empty,
    });
    const snapshot = yield* Queue.take(responses);
    assert.equal(snapshot.type, "snapshot");
    yield* server.write(0, { _tag: "Ack", requestId });
    yield* Queue.take(subscribed);
    yield* Queue.take(subscribed);

    // A later change arrives either way, so a dropped revocation fails as a mismatch.
    yield* PubSub.publish(pairingChanges, { type: "pairingLinkRemoved", id: "later" });
    const next = yield* Queue.take(responses);
    assert.deepEqual(next, {
      version: 1,
      revision: 2,
      type: "clientRemoved",
      payload: { sessionId: revokedElsewhere },
    });
    yield* server.write(0, { _tag: "Ack", requestId });
    assert.equal((yield* Queue.take(responses)).type, "pairingLinkRemoved");
    yield* server.write(0, { _tag: "Ack", requestId });
    yield* server.write(0, { _tag: "Interrupt", requestId, interruptors: [] });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.fresh(layerConfigSources),
        Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
        Layer.mock(ServerBrowser.ServerBrowser)({}),
      ),
    ),
  ),
);

it.effect("on-demand clients get provider config without workspace snapshots", () =>
  Effect.gen(function* () {
    const instanceId = ProviderInstanceId.make("claudeAgent");
    const snapshotFor = (cwd: string, checkedAt: string) => ({
      cwd,
      checkedAt,
      slashCommands: [{ name: `${cwd.slice(1)}-command` }],
      skills: [],
    });
    const provider: ServerProvider = {
      instanceId,
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-10-25T00:00:00.000Z",
      models: [],
      slashCommands: [{ name: "machine-command", description: "A machine command" }],
      skills: [
        {
          name: "machine-skill",
          description: "Machine skill",
          path: "/skills/machine-skill",
          enabled: true,
        },
      ],
      workspaceSnapshots: [
        snapshotFor("/a", "2026-10-25T00:00:00.000Z"),
        snapshotFor("/b", "2026-10-25T00:00:00.000Z"),
      ],
    };
    let scansCwd = true;
    let registryProviders: ReadonlyArray<ServerProvider> = [provider];
    const providerChanges = yield* Queue.unbounded<ReadonlyArray<ServerProvider>>();
    const pulled = yield* Queue.unbounded<void>();
    const responses = yield* Queue.unbounded<unknown>();
    const configRpcServices = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.mock(ExternalLauncher.ExternalLauncher)({
        resolveAvailableEditors: () => Effect.succeed([]),
        resolveSettledAvailableEditors: () => Effect.succeed([]),
        resolveFileManagerRevealKind: () => Effect.undefined,
        resolveSettledFileManagerRevealKind: () => Effect.undefined,
      }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.sync(() => registryProviders),
        streamChanges: Stream.fromQueue(providerChanges).pipe(
          Stream.tap(() => Queue.offer(pulled, undefined)),
        ),
        refresh: () => Effect.sync(() => registryProviders),
        refreshWorkspaceSnapshot: () => Effect.sync(() => registryProviders),
      }),
      Layer.mock(ProjectService.ProjectService)({
        workspaceScanDirectory: (cwd) => Effect.succeed(cwd),
      }),
      Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        listInstances: Effect.sync(() => [
          (scansCwd
            ? { instanceId, snapshotForCwd: () => Effect.die("unused") }
            : { instanceId }) as never,
        ]),
        getInstance: () =>
          Effect.sync(
            () =>
              (scansCwd
                ? { instanceId, snapshotForCwd: () => Effect.die("unused") }
                : { instanceId }) as never,
          ),
      }),
      Layer.mock(UsageLimitSources.UsageLimitSources)({
        current: Effect.succeed([]),
        streamChanges: Stream.make([]),
        refresh: Effect.void,
      }),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
        resolveTargets: () => Effect.succeed([]),
        resolveSettledTargets: () => Effect.succeed([]),
      }),
      Layer.mock(DirectEndpoints.DirectEndpoints)({
        resolve: () => Effect.succeed([]),
        resolveAvailable: () => Effect.succeed([]),
      }),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
        scratchRoot: Effect.succeedNone,
        namedProjectsRoot: process.cwd(),
      }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getDescriptor: Effect.succeed({
          environmentId: EnvironmentId.make("config-test"),
          label: "Config test",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0",
          capabilities: { repositoryIdentity: false },
        }),
      }),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({
        getDescriptor: () =>
          Effect.succeed({
            policy: "loopback-browser",
            bootstrapMethods: [],
            sessionMethods: ["browser-session-cookie"],
            sessionCookieName: "config-test-session",
          }),
      }),
    );
    const server = yield* RpcServer.makeNoSerialization(
      RpcGroup.make(WsSubscribeServerConfigRpc, WsServerRefreshProvidersRpc),
      {
        ...WS_RPC_SERVER_OPTIONS,
        onFromServer: (response) =>
          response._tag === "Chunk"
            ? Effect.forEach(response.values, (value) => Queue.offer(responses, value), {
                discard: true,
              })
            : response._tag === "Exit" && response.exit._tag === "Success"
              ? Queue.offer(responses, response.exit.value)
              : Effect.void,
      },
    ).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("config-test"),
            subject: "config-test",
            method: "browser-session-cookie",
            scopes: [],
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(Layer.provide(configRpcServices)),
      ),
    );
    const configRequest = RpcMessage.RequestId("config");
    yield* server.write(0, {
      _tag: "Request",
      id: configRequest,
      tag: WS_METHODS.subscribeServerConfig,
      payload: { workspaceSnapshotsOnDemand: true, providerCatalogsOnDemand: true },
      headers: Headers.empty,
    });
    const snapshot = (yield* Queue.take(responses)) as ServerConfigStreamEvent;
    if (snapshot.type !== "snapshot") return yield* Effect.die("Missing initial snapshot");
    assert.isUndefined(snapshot.config.providers[0]?.workspaceSnapshots);
    // The cwd snapshot the client fetches carries the catalog, so only command names are sent.
    assert.deepEqual(snapshot.config.providers[0]?.slashCommands, [{ name: "machine-command" }]);
    assert.deepEqual(snapshot.config.providers[0]?.skills, [
      { name: "machine-skill", path: "/skills/machine-skill", enabled: true },
    ]);
    yield* server.write(0, { _tag: "Ack", requestId: configRequest });

    // A rescan that only touches a snapshot sends nothing; the next real change does.
    yield* Queue.offer(providerChanges, [
      { ...provider, workspaceSnapshots: [snapshotFor("/a", "2026-10-25T00:05:00.000Z")] },
    ]);
    yield* Queue.take(pulled);
    yield* TestClock.adjust("1 second");
    // Late /usage-limits discovery still reaches the client, so it refetches its cwd snapshot.
    yield* Queue.offer(providerChanges, [
      {
        ...provider,
        status: "warning",
        slashCommands: [...provider.slashCommands, USAGE_LIMITS_COMMAND],
      },
    ]);
    yield* Queue.take(pulled);
    yield* TestClock.adjust("1 second");
    const update = (yield* Queue.take(responses)) as ServerConfigStreamEvent;
    if (update.type !== "providerStatuses") return yield* Effect.die("Expected provider update");
    assert.equal(update.payload.providers[0]?.status, "warning");
    assert.isUndefined(update.payload.providers[0]?.workspaceSnapshots);
    assert.deepEqual(update.payload.providers[0]?.slashCommands, [
      { name: "machine-command" },
      { name: USAGE_LIMITS_COMMAND.name },
    ]);
    yield* server.write(0, { _tag: "Ack", requestId: configRequest });
    // A replacement that cannot scan a cwd sends its full machine catalog.
    scansCwd = false;
    yield* Queue.offer(providerChanges, [{ ...provider, status: "warning" }]);
    yield* Queue.take(pulled);
    yield* TestClock.adjust("1 second");
    const replaced = (yield* Queue.take(responses)) as ServerConfigStreamEvent;
    if (replaced.type !== "providerStatuses") return yield* Effect.die("Expected provider update");
    assert.deepEqual(replaced.payload.providers[0]?.slashCommands, provider.slashCommands);
    assert.deepEqual(replaced.payload.providers[0]?.skills, provider.skills);

    yield* server.write(0, {
      _tag: "Request",
      id: RpcMessage.RequestId("refresh"),
      tag: WS_METHODS.serverRefreshProviders,
      payload: { instanceId, cwd: "/b", workspaceSnapshotsOnDemand: true },
      headers: Headers.empty,
    });
    const refreshed = (yield* Queue.take(responses)) as {
      readonly providers: ReadonlyArray<ServerProvider>;
    };
    assert.deepEqual(
      refreshed.providers.map((entry) => [entry.workspaceSnapshots, entry.slashCommands]),
      [[[snapshotFor("/b", "2026-10-25T00:00:00.000Z")], []]],
    );
    // A failed scan still gives a client without the machine catalog its commands.
    scansCwd = true;
    yield* server.write(0, {
      _tag: "Request",
      id: RpcMessage.RequestId("refresh-failed-scan"),
      tag: WS_METHODS.serverRefreshProviders,
      payload: {
        instanceId,
        cwd: "/c",
        workspaceSnapshotsOnDemand: true,
        providerCatalogsOnDemand: true,
      },
      headers: Headers.empty,
    });
    const fallback = (yield* Queue.take(responses)) as {
      readonly providers: ReadonlyArray<ServerProvider>;
    };
    assert.deepEqual(fallback.providers[0]?.workspaceSnapshots, [
      {
        cwd: "/c",
        checkedAt: provider.checkedAt,
        slashCommands: provider.slashCommands,
        slashCommandsPending: true,
        skills: provider.skills,
      },
    ]);
    yield* server.write(0, { _tag: "Interrupt", requestId: configRequest, interruptors: [] });

    // A client that takes digests and deltas, against a catalog of over 200 KB.
    const heavy: ServerProvider = {
      ...provider,
      slashCommands: [
        ...Array.from({ length: 250 }, (_, index) => ({
          name: `command-${index}`,
          description: "d".repeat(400),
        })),
        { name: "compact", description: "Compact the conversation" },
      ],
      skills: Array.from({ length: 200 }, (_, index) => ({
        name: `skill-${index}`,
        description: "d".repeat(500),
        path: `/home/user/.claude/skills/skill-${index}/SKILL.md`,
        enabled: true,
      })),
    };
    registryProviders = [heavy];
    const lightRequest = RpcMessage.RequestId("light-config");
    yield* server.write(0, {
      _tag: "Request",
      id: lightRequest,
      tag: WS_METHODS.subscribeServerConfig,
      payload: {
        workspaceSnapshotsOnDemand: true,
        providerCatalogsOnDemand: true,
        providerCatalogDigests: true,
        providerStatusDeltas: true,
      },
      headers: Headers.empty,
    });
    const light = (yield* Queue.take(responses)) as ServerConfigStreamEvent;
    if (light.type !== "snapshot") return yield* Effect.die("Missing light snapshot");
    const digest = light.config.providers[0]?.catalogDigest;
    assert.isString(digest);
    assert.deepEqual(
      [light.config.providers[0]?.slashCommands, light.config.providers[0]?.skills],
      [[{ name: "compact" }], []],
    );
    // Budget for the first config a phone decodes: the catalog stays out of it.
    assert.isBelow(JSON.stringify(light.config.providers).length, 1024);
    yield* server.write(0, { _tag: "Ack", requestId: lightRequest });

    // A probe that only restamps checkedAt sends nothing: the next push is the 00:10 one below.
    yield* Queue.offer(providerChanges, [{ ...heavy, checkedAt: "2026-10-25T00:01:00.000Z" }]);
    yield* Queue.take(pulled);
    yield* TestClock.adjust("1 second");

    // A health check sends the provider without the lists the client already holds.
    yield* Queue.offer(providerChanges, [{ ...heavy, checkedAt: "2026-10-25T00:10:00.000Z" }]);
    yield* Queue.take(pulled);
    yield* TestClock.adjust("1 second");
    const delta = (yield* Queue.take(responses)) as ServerConfigStreamEvent;
    if (delta.type !== "providerStatusDeltas") return yield* Effect.die("Expected provider deltas");
    assert.deepEqual(
      delta.payload.providers.map((entry) => [
        entry.checkedAt,
        entry.catalogDigest,
        entry.models,
        entry.slashCommands,
        entry.skills,
      ]),
      [["2026-10-25T00:10:00.000Z", digest, undefined, undefined, undefined]],
    );
    yield* server.write(0, { _tag: "Ack", requestId: lightRequest });

    // A backward checkedAt change is emitted immediately instead of being suppressed.
    yield* Queue.offer(providerChanges, [{ ...heavy, checkedAt: "2026-10-25T00:09:00.000Z" }]);
    yield* Queue.take(pulled);
    yield* TestClock.adjust("1 second");
    const backward = (yield* Queue.take(responses)) as ServerConfigStreamEvent;
    if (backward.type !== "providerStatusDeltas") {
      return yield* Effect.die("Expected provider deltas");
    }
    assert.equal(backward.payload.providers[0]?.checkedAt, "2026-10-25T00:09:00.000Z");
    yield* server.write(0, { _tag: "Ack", requestId: lightRequest });

    // A changed description changes the digest, so the client loads the lists again.
    yield* Queue.offer(providerChanges, [
      {
        ...heavy,
        checkedAt: "2026-10-25T00:20:00.000Z",
        skills: heavy.skills.map((skill, index) =>
          index === 0 ? { ...skill, description: "changed" } : skill,
        ),
      },
    ]);
    yield* Queue.take(pulled);
    yield* TestClock.adjust("1 second");
    const redescribed = (yield* Queue.take(responses)) as ServerConfigStreamEvent;
    if (redescribed.type !== "providerStatusDeltas") {
      return yield* Effect.die("Expected provider deltas");
    }
    assert.notEqual(redescribed.payload.providers[0]?.catalogDigest, digest);
    yield* server.write(0, { _tag: "Ack", requestId: lightRequest });

    // A caller that only waits for a machine refresh gets no provider list back.
    yield* server.write(0, {
      _tag: "Request",
      id: RpcMessage.RequestId("refresh-omitted"),
      tag: WS_METHODS.serverRefreshProviders,
      payload: { workspaceSnapshotsOnDemand: true, omitProviders: true },
      headers: Headers.empty,
    });
    assert.deepEqual(yield* Queue.take(responses), { providers: [] });

    // The cwd snapshot brings the lists the digest stands for, under the same digest.
    yield* server.write(0, {
      _tag: "Request",
      id: RpcMessage.RequestId("refresh-machine-catalog"),
      tag: WS_METHODS.serverRefreshProviders,
      payload: {
        instanceId,
        cwd: "/b",
        workspaceSnapshotsOnDemand: true,
        providerCatalogsOnDemand: true,
        omitProviders: true,
        machineCatalog: true,
      },
      headers: Headers.empty,
    });
    const loaded = (yield* Queue.take(responses)) as {
      readonly providers: ReadonlyArray<ServerProvider>;
    };
    assert.equal(loaded.providers[0]?.catalogDigest, digest);
    assert.deepEqual(loaded.providers[0]?.slashCommands[0], { name: "command-0" });
    assert.deepEqual(loaded.providers[0]?.skills[0], {
      name: "skill-0",
      path: "/home/user/.claude/skills/skill-0/SKILL.md",
      enabled: true,
    });
    assert.lengthOf(loaded.providers[0]?.workspaceSnapshots ?? [], 1);
    yield* server.write(0, { _tag: "Interrupt", requestId: lightRequest, interruptors: [] });

    // A client that never reads keybindings and takes capability profiles gets neither the
    // keybindings nor the repeated option descriptors; an older client's snapshot is unchanged.
    const effort = {
      id: "effort",
      label: "Effort",
      type: "select" as const,
      options: [{ id: "low", label: "Low" }],
    };
    const withModels: ServerProvider = {
      ...provider,
      models: ["a", "b", "c"].map((slug) => ({
        slug,
        name: slug,
        isCustom: false,
        capabilities: { optionDescriptors: [effort] },
      })),
    };
    registryProviders = [withModels];
    const snapshotWith = (id: string, payload: object) =>
      Effect.gen(function* () {
        const requestId = RpcMessage.RequestId(id);
        yield* server.write(0, {
          _tag: "Request",
          id: requestId,
          tag: WS_METHODS.subscribeServerConfig,
          payload,
          headers: Headers.empty,
        });
        const event = (yield* Queue.take(responses)) as ServerConfigStreamEvent;
        if (event.type !== "snapshot" && event.type !== "compactSnapshot") {
          return yield* Effect.die("Missing snapshot");
        }
        yield* server.write(0, { _tag: "Interrupt", requestId, interruptors: [] });
        return event;
      });
    const legacy = yield* snapshotWith("legacy-config", { workspaceSnapshotsOnDemand: true });
    const slim = yield* snapshotWith("slim-config", {
      workspaceSnapshotsOnDemand: true,
      omitKeybindings: true,
      modelCapabilityProfiles: true,
    });
    assert.equal(legacy.type, "snapshot");
    assert.isAbove(legacy.config.keybindings.length, 0);
    assert.deepEqual(
      legacy.config.providers[0]?.models.map((model) => model.capabilities),
      [0, 1, 2].map(() => ({ optionDescriptors: [effort] })),
    );
    if (slim.type !== "compactSnapshot") return yield* Effect.die("Expected a compact snapshot");
    assert.deepEqual([slim.config.keybindings, slim.config.issues], [[], []]);
    assert.deepEqual(slim.config.modelCapabilityProfiles, { p0: [effort] });
    assert.deepEqual(
      slim.config.providers[0]?.models.map((model) => model.capabilities),
      [0, 1, 2].map(() => ({ optionProfileId: "p0" })),
    );
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.fresh(layerConfigSources),
        Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
        Layer.mock(ServerBrowser.ServerBrowser)({}),
      ),
    ),
  ),
);

it.effect(
  "subscribeServerConfig with checkStampDeltas emits compact checkStampsUpdated deltas without resending catalogs",
  () =>
    Effect.gen(function* () {
      const instanceId = ProviderInstanceId.make("claudeAgent");
      const hubId = UsageLimitSourceId.make("hub");
      const initialProvider: ServerProvider = {
        instanceId,
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        installed: true,
        version: "1.0.0",
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: "2026-10-25T00:00:00.000Z",
        models: Array.from({ length: 40 }, (_, index) => ({
          slug: `model-${index}`,
          name: `Model ${index}`,
          isCustom: false,
          capabilities: null,
        })),
        slashCommands: Array.from({ length: 80 }, (_, index) => ({
          name: `command-${index}`,
          description: "d".repeat(200),
        })),
        skills: Array.from({ length: 60 }, (_, index) => ({
          name: `skill-${index}`,
          description: "s".repeat(200),
          path: `/home/user/.claude/skills/skill-${index}/SKILL.md`,
          enabled: true,
        })),
        usageLimits: {
          checkedAt: "2026-10-25T00:00:00.000Z",
          windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 10 }],
        },
        versionAdvisory: {
          status: "current",
          currentVersion: "1.0.0",
          latestVersion: "1.0.0",
          updateCommand: null,
          canUpdate: false,
          checkedAt: "2026-10-25T00:00:00.000Z",
          message: null,
        },
      };
      const initialSource: UsageLimitSourceSnapshot = {
        id: hubId,
        kind: "cliproxy",
        label: "Team Hub",
        origin: "http://hub.test:8317",
        endpoint: "http://hub.test:8317",
        checkedAt: "2026-10-25T00:00:00.000Z",
        accounts: [
          {
            id: "acc-1",
            driver: ProviderDriverKind.make("codex"),
            email: "first@example.com",
            plan: "Pro",
            models: Array.from({ length: 50 }, (_, index) => `gpt-model-${index}`),
            usageLimits: {
              checkedAt: "2026-10-25T00:00:00.000Z",
              windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 35 }],
            },
          },
          {
            id: "acc-2",
            driver: ProviderDriverKind.make("claudeAgent"),
            email: "second@example.com",
            plan: "Max",
            models: Array.from({ length: 50 }, (_, index) => `claude-model-${index}`),
            usageLimits: {
              checkedAt: "2026-10-25T00:00:00.000Z",
              windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 50 }],
            },
          },
        ],
      };

      const providerChanges = yield* Queue.unbounded<ReadonlyArray<ServerProvider>>();
      const providerPulled = yield* Queue.unbounded<void>();
      const sourceChanges = yield* PubSub.unbounded<ReadonlyArray<UsageLimitSourceSnapshot>>();
      const responses = yield* Queue.unbounded<ServerConfigStreamEvent>();
      const configRpcServices = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({
          resolveAvailableEditors: () => Effect.succeed([]),
          resolveSettledAvailableEditors: () => Effect.succeed([]),
          resolveFileManagerRevealKind: () => Effect.undefined,
          resolveSettledFileManagerRevealKind: () => Effect.undefined,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([initialProvider]),
          streamChanges: Stream.fromQueue(providerChanges).pipe(
            Stream.tap(() => Queue.offer(providerPulled, undefined)),
          ),
        }),
        Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
          listInstances: Effect.succeed([
            {
              instanceId,
              snapshotForCwd: () => Effect.undefined,
            } as unknown as ProviderInstance,
          ]),
        }),
        Layer.mock(UsageLimitSources.UsageLimitSources)({
          current: Effect.succeed([initialSource]),
          get streamChanges() {
            return Stream.unwrap(
              Effect.map(PubSub.subscribe(sourceChanges), (subscription) =>
                Stream.concat(Stream.make([initialSource]), Stream.fromSubscription(subscription)),
              ),
            );
          },
        }),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
          resolveTargets: () => Effect.succeed([]),
          resolveSettledTargets: () => Effect.succeed([]),
        }),
        Layer.mock(DirectEndpoints.DirectEndpoints)({
          resolveAvailable: () => Effect.succeed([]),
          resolve: () => Effect.succeed([]),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          scratchRoot: Effect.succeedNone,
          namedProjectsRoot: process.cwd(),
        }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId: EnvironmentId.make("check-stamp-delta-test"),
            label: "Check stamp delta test",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          getDescriptor: () =>
            Effect.succeed({
              policy: "loopback-browser",
              bootstrapMethods: [],
              sessionMethods: ["browser-session-cookie"],
              sessionCookieName: "check-stamp-delta-test-session",
            }),
        }),
      );

      const server = yield* RpcServer.makeNoSerialization(
        RpcGroup.make(WsSubscribeServerConfigRpc),
        {
          ...WS_RPC_SERVER_OPTIONS,
          onFromServer: (response) =>
            response._tag === "Chunk"
              ? Effect.forEach(response.values, (event) => Queue.offer(responses, event), {
                  discard: true,
                })
              : Effect.void,
        },
      ).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("check-stamp-delta-test"),
              subject: "check-stamp-delta-test",
              method: "browser-session-cookie",
              scopes: [],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(configRpcServices)),
        ),
      );

      const requestId = RpcMessage.RequestId("check-stamps");
      const ack = server.write(0, { _tag: "Ack", requestId });
      yield* server.write(0, {
        _tag: "Request",
        id: requestId,
        tag: WS_METHODS.subscribeServerConfig,
        payload: {
          workspaceSnapshotsOnDemand: true,
          providerCatalogsOnDemand: true,
          providerCatalogDigests: true,
          providerStatusDeltas: true,
          usageLimitSources: true,
          discoveryDeltas: true,
          checkStampDeltas: true,
        },
        headers: Headers.empty,
      });

      const snapshot = yield* Queue.take(responses);
      assert.equal(snapshot.type, "snapshot");
      yield* ack;
      const initialSourcesEvent = yield* Queue.take(responses);
      assert.equal(initialSourcesEvent.type, "usageLimitSourcesUpdated");
      const fullSourceEventBytes = JSON.stringify(initialSourcesEvent).length;
      yield* ack;

      // 1. Provider health tick with only checkedAt changes sends a tiny checkStampsUpdated delta.
      yield* Queue.offer(providerChanges, [
        {
          ...initialProvider,
          checkedAt: "2026-10-25T00:05:00.000Z",
          usageLimits: {
            ...initialProvider.usageLimits!,
            checkedAt: "2026-10-25T00:05:00.000Z",
          },
        },
      ]);
      yield* Queue.take(providerPulled);
      yield* TestClock.adjust("1 second");
      const providerStampEvent = yield* Queue.take(responses);
      assert.deepEqual(providerStampEvent, {
        version: 1,
        type: "checkStampsUpdated",
        payload: {
          providers: [
            {
              instanceId,
              checkedAt: "2026-10-25T00:05:00.000Z",
              usageLimitsCheckedAt: "2026-10-25T00:05:00.000Z",
            },
          ],
        },
      });
      assert.isBelow(JSON.stringify(providerStampEvent).length, 256);
      yield* ack;

      // 2. Hub poll where acc-1 succeeded and acc-2 kept its last good reading sends only acc-1's stamp.
      yield* PubSub.publish(sourceChanges, [
        {
          ...initialSource,
          checkedAt: "2026-10-25T00:05:00.000Z",
          accounts: [
            {
              ...initialSource.accounts[0]!,
              usageLimits: {
                ...initialSource.accounts[0]!.usageLimits,
                checkedAt: "2026-10-25T00:05:00.000Z",
              },
            },
            initialSource.accounts[1]!,
          ],
        },
      ]);
      const sourceStampEvent = yield* Queue.take(responses);
      assert.deepEqual(sourceStampEvent, {
        version: 1,
        type: "checkStampsUpdated",
        payload: {
          usageLimitSources: [
            {
              id: hubId,
              checkedAt: "2026-10-25T00:05:00.000Z",
              accounts: [{ index: 0, id: "acc-1", checkedAt: "2026-10-25T00:05:00.000Z" }],
            },
          ],
        },
      });
      assert.isBelow(JSON.stringify(sourceStampEvent).length, fullSourceEventBytes * 0.2);
      yield* ack;

      // 3. A real quota change still delivers providerStatusDeltas (still omitting unchanged catalogs).
      yield* Queue.offer(providerChanges, [
        {
          ...initialProvider,
          checkedAt: "2026-10-25T00:10:00.000Z",
          usageLimits: {
            checkedAt: "2026-10-25T00:10:00.000Z",
            windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 25 }],
          },
        },
      ]);
      yield* Queue.take(providerPulled);
      yield* TestClock.adjust("1 second");
      const realProviderDelta = yield* Queue.take(responses);
      assert.equal(realProviderDelta.type, "providerStatusDeltas");
      if (realProviderDelta.type === "providerStatusDeltas") {
        assert.equal(realProviderDelta.payload.providers[0]?.models, undefined);
        assert.equal(realProviderDelta.payload.providers[0]?.slashCommands, undefined);
        assert.equal(realProviderDelta.payload.providers[0]?.skills, undefined);
        assert.equal(
          realProviderDelta.payload.providers[0]?.usageLimits?.windows[0]?.usedPercent,
          25,
        );
      }
      yield* ack;

      // 4. A real hub balance change still delivers usageLimitSourcesUpdated.
      yield* PubSub.publish(sourceChanges, [
        {
          ...initialSource,
          checkedAt: "2026-10-25T00:10:00.000Z",
          accounts: [
            {
              ...initialSource.accounts[0]!,
              usageLimits: {
                checkedAt: "2026-10-25T00:10:00.000Z",
                windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 48 }],
              },
            },
            initialSource.accounts[1]!,
          ],
        },
      ]);
      const realSourceUpdate = yield* Queue.take(responses);
      assert.equal(realSourceUpdate.type, "usageLimitSourcesUpdated");

      yield* server.write(0, { _tag: "Interrupt", requestId, interruptors: [] });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(layerConfigSources),
          Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
          Layer.mock(ServerBrowser.ServerBrowser)({}),
        ),
      ),
    ),
);

it.effect(
  "worktree requests run a project's layout commands only for a session that may run commands",
  () =>
    Effect.gen(function* () {
      const browser = yield* ServerBrowser.ServerBrowser;
      const requested = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
        const seen: TaskFolders.ProjectCommandsNow[] = [];
        const exits = yield* Queue.unbounded<string>();
        const services = Layer.mergeAll(
          layerUnusedConfigRpcServices,
          Layer.mock(TaskFolders.TaskFolders)({
            createForProjectFolder: (_input, options) =>
              Effect.sync(() => seen.push(options.projectCommands)).pipe(
                Effect.as({ worktree: { path: "/repo-worktrees/feature", refName: "feature" } }),
              ),
            removeIfTaskFolder: (input) =>
              Effect.sync(() => seen.push(input.projectCommands)).pipe(Effect.as(true)),
          }),
          Layer.mock(VcsStatusBroadcaster.VcsStatusBroadcaster)({
            refreshStatus: () => Effect.die("unused"),
          }),
          Layer.mock(ExternalLauncher.ExternalLauncher)({}),
          Layer.mock(ProviderRegistry.ProviderRegistry)({}),
          Layer.mock(UsageLimitSources.UsageLimitSources)({}),
          Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
          Layer.mock(DirectEndpoints.DirectEndpoints)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
          Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
          Layer.mock(ServerEnvironment.ServerEnvironment)({}),
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
        );
        const server = yield* RpcServer.makeNoSerialization(WsRpcGroup, {
          ...WS_RPC_SERVER_OPTIONS,
          onFromServer: (response) =>
            response._tag === "Exit" ? Queue.offer(exits, response.exit._tag) : Effect.void,
        }).pipe(
          Effect.provide(
            layerWsRpc(
              {
                sessionId: AuthSessionId.make("worktree-test"),
                subject: "worktree-test",
                method: "browser-session-cookie",
                scopes: [...scopes],
              },
              browser,
              () => Effect.void,
              { secretReferences: true },
            ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
          ),
        );
        yield* server.write(0, {
          _tag: "Request",
          id: RpcMessage.RequestId("create"),
          tag: WS_METHODS.vcsCreateWorktree,
          payload: { cwd: "/repo", refName: "main", newRefName: "feature", path: null },
          headers: Headers.empty,
        });
        assert.equal(yield* Queue.take(exits), "Success");
        yield* server.write(0, {
          _tag: "Request",
          id: RpcMessage.RequestId("remove"),
          tag: WS_METHODS.vcsRemoveWorktree,
          payload: { cwd: "/repo", path: "/repo-worktrees/feature" },
          headers: Headers.empty,
        });
        assert.equal(yield* Queue.take(exits), "Success");
        return seen;
      }, Effect.scoped);

      assert.deepEqual(yield* requested([AuthSourceControlWriteScope]), [
        "request-not-permitted",
        "request-not-permitted",
      ]);
      assert.deepEqual(
        yield* requested([AuthSourceControlWriteScope, AuthOrchestrationOperateScope]),
        ["permitted", "permitted"],
      );
      assert.deepEqual(yield* requested([AuthSourceControlWriteScope, AuthTerminalOperateScope]), [
        "permitted",
        "permitted",
      ]);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(layerConfigSources),
          Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
          Layer.mock(ServerBrowser.ServerBrowser)({}),
        ),
      ),
    ),
);

it.effect(
  "a project's layout command is approved only from a session that may use the terminal",
  () =>
    Effect.gen(function* () {
      const browser = yield* ServerBrowser.ServerBrowser;
      const projectId = ProjectId.make("project:layout");
      const approval = { kind: "create", command: "make worktree" } as const;
      const requested = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
        const recorded: unknown[] = [];
        const exits = yield* Queue.unbounded<string>();
        const services = Layer.mergeAll(
          layerUnusedConfigRpcServices,
          Layer.mock(TaskFolders.TaskFolders)({
            layoutCommands: () => Effect.succeed({ commands: [{ ...approval, approved: true }] }),
          }),
          Layer.mock(LayoutCommandApprovalWrites.LayoutCommandApprovalWrites)({
            set: (input) => Effect.sync(() => void recorded.push(input)),
          }),
          Layer.mock(VcsStatusBroadcaster.VcsStatusBroadcaster)({}),
          Layer.mock(ExternalLauncher.ExternalLauncher)({}),
          Layer.mock(ProviderRegistry.ProviderRegistry)({}),
          Layer.mock(UsageLimitSources.UsageLimitSources)({}),
          Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
          Layer.mock(DirectEndpoints.DirectEndpoints)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
          Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
          Layer.mock(ServerEnvironment.ServerEnvironment)({}),
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
        );
        const server = yield* RpcServer.makeNoSerialization(WsRpcGroup, {
          ...WS_RPC_SERVER_OPTIONS,
          onFromServer: (response) =>
            response._tag === "Exit" ? Queue.offer(exits, response.exit._tag) : Effect.void,
        }).pipe(
          Effect.provide(
            layerWsRpc(
              {
                sessionId: AuthSessionId.make("layout-test"),
                subject: "layout-test",
                method: "browser-session-cookie",
                scopes: [...scopes],
              },
              browser,
              () => Effect.void,
              { secretReferences: true },
            ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
          ),
        );
        yield* server.write(0, {
          _tag: "Request",
          id: RpcMessage.RequestId("approve"),
          tag: WS_METHODS.workspaceApproveLayoutCommands,
          payload: { projectId, approvals: [approval] },
          headers: Headers.empty,
        });
        return { exit: yield* Queue.take(exits), recorded };
      }, Effect.scoped);

      // Everything the broadest agent session holds, and every other scope short of the terminal.
      assert.deepEqual(yield* requested(mcpClientScopes("full-access")), {
        exit: "Failure",
        recorded: [],
      });
      assert.deepEqual(
        yield* requested(
          AuthEnvironmentScope.literals.filter((scope) => scope !== AuthTerminalOperateScope),
        ),
        { exit: "Failure", recorded: [] },
      );
      assert.deepEqual(yield* requested([AuthTerminalOperateScope]), {
        exit: "Success",
        recorded: [{ projectId, ...approval }],
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(layerConfigSources),
          Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
          Layer.mock(ServerBrowser.ServerBrowser)({}),
        ),
      ),
    ),
);

it.effect("a git action that fails partway still refreshes the repository status", () =>
  Effect.gen(function* () {
    const failure = new GitManagerError({ operation: "test", cwd: "/repo", detail: "push failed" });
    const refreshFailure = new GitManagerError({
      operation: "refresh",
      cwd: "/repo",
      detail: "refresh failed",
    });
    const refreshed = yield* Deferred.make<string>();
    const exits = yield* Queue.unbounded<Exit.Exit<unknown, unknown>>();
    const services = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.mock(GitWorkflowService.GitWorkflowService)({
        runStackedAction: () => Effect.fail(failure),
      }),
      Layer.mock(VcsStatusBroadcaster.VcsStatusBroadcaster)({
        refreshStatus: (cwd) =>
          Deferred.succeed(refreshed, cwd).pipe(Effect.andThen(Effect.fail(refreshFailure))),
      }),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    );
    const server = yield* RpcServer.makeNoSerialization(WsRpcGroup, {
      ...WS_RPC_SERVER_OPTIONS,
      onFromServer: (response) =>
        response._tag === "Exit" ? Queue.offer(exits, response.exit) : Effect.void,
    }).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("git-test"),
            subject: "git-test",
            method: "browser-session-cookie",
            scopes: [AuthSourceControlWriteScope],
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(
          Layer.provide(services),
          Layer.merge(RpcAuthorization.layer([AuthSourceControlWriteScope])),
        ),
      ),
    );
    yield* server.write(0, {
      _tag: "Request",
      id: RpcMessage.RequestId("git"),
      tag: WS_METHODS.gitRunStackedAction,
      payload: { actionId: "action", cwd: "/repo", action: "commit_push" },
      headers: Headers.empty,
    });
    const exit = yield* Queue.take(exits);
    assert.deepEqual(Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit, failure);
    assert.equal(yield* Deferred.await(refreshed), "/repo");
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.fresh(layerConfigSources),
        Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
        Layer.mock(ServerBrowser.ServerBrowser)({}),
      ),
    ),
  ),
);

it.effect.each([
  { reason: "invalid", said: "AssetAttachmentNotFoundError" },
  { reason: "not-found", said: "AssetAttachmentNotFoundError" },
  // It may be there the next time: a client asks again.
  { reason: "storage", said: "AssetWorkspaceContextResolutionError" },
] as const)("a file of a design that cannot be given is $said for $reason", ({ reason, said }) =>
  Effect.gen(function* () {
    const resource = {
      _tag: "design-asset",
      target: { type: "thread", threadId: ThreadId.make("thread:font") },
      asset: "a".repeat(64),
    } as const;
    const exits = yield* Queue.unbounded<Exit.Exit<unknown, unknown>>();
    const services = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.mock(DesignAssets.DesignAssets)({
        fileNameOf: () => Effect.fail(new DesignError({ reason, message: "No file name" })),
      }),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    );
    const server = yield* RpcServer.makeNoSerialization(WsRpcGroup, {
      ...WS_RPC_SERVER_OPTIONS,
      onFromServer: (response) =>
        response._tag === "Exit" ? Queue.offer(exits, response.exit) : Effect.void,
    }).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("design-test"),
            subject: "design-test",
            method: "browser-session-cookie",
            scopes: [AuthOrchestrationReadScope],
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(
          Layer.provide(services),
          Layer.merge(RpcAuthorization.layer([AuthOrchestrationReadScope])),
        ),
      ),
    );
    yield* server.write(0, {
      _tag: "Request",
      id: RpcMessage.RequestId("asset"),
      tag: WS_METHODS.assetsCreateUrl,
      payload: { resource },
      headers: Headers.empty,
    });
    const exit = yield* Queue.take(exits);
    assert.propertyVal(Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit, "_tag", said);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.fresh(layerConfigSources),
        Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
        Layer.mock(ServerBrowser.ServerBrowser)({}),
      ),
    ),
  ),
);

// Pruned history cannot be replayed: a cursor below the boundary must resync from a snapshot,
// or, for a shell client that loads it over HTTP, be told to without the server building one.
it.effect.each([
  { scope: "thread", httpSnapshotFallback: false },
  { scope: "shell", httpSnapshotFallback: false },
  { scope: "shell", httpSnapshotFallback: true },
] as const)(
  "$scope resume from a cursor below the pruned boundary (HTTP fallback: $httpSnapshotFallback)",
  ({ scope, httpSnapshotFallback }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-10-13T00:00:00.000Z";
      const threadId = ThreadId.make("thread:pruned");
      const insert = (version: number) => sql<{ sequence: number }>`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, actor_kind, payload_json, metadata_json, application_event_version
        ) VALUES (
          ${`pruned:${version}`}, 'thread', ${threadId}, ${version}, 'provider-session.detached',
          ${now}, 'server', ${JSON.stringify({ providerSessionId: "session:pruned", detachedAt: now })},
          '{}', 2
        ) RETURNING sequence
      `;
      const [first] = yield* insert(0);
      const [second] = yield* insert(1);
      yield* insert(2);
      yield* sql`
        INSERT INTO orchestration_v2_projection_metadata (
          projection_name, schema_version, last_sequence, updated_at
        ) VALUES (${OrchestrationEventStore.EVENT_LOG_PRUNED_THROUGH}, 2, ${second!.sequence}, ${now})
      `;
      const subscription = Effect.gen(function* () {
        const items: ReadonlyArray<unknown> =
          scope === "thread"
            ? yield* Stream.runCollect(
                yield* subscribeOrchestrationV2Thread({ threadId, afterSequence: first!.sequence }),
              )
            : yield* Stream.runCollect(
                yield* subscribeOrchestrationV2Shell({
                  afterSequence: first!.sequence,
                  ...(httpSnapshotFallback ? { httpSnapshotFallback: true as const } : {}),
                }),
              );
        return items;
      });
      const exit = yield* subscription.pipe(
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          getThreadSnapshot: () => Effect.die("snapshot"),
          listActiveShellIndex: () => Effect.die("snapshot"),
          readShellSnapshot: () => Effect.die("snapshot"),
          listActiveSubagentThreadIds: () => Effect.die("replay"),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([]),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
        Effect.provideService(
          ProjectService.ProjectService,
          {} as ProjectService.ProjectService["Service"],
        ),
        Effect.provideService(ProjectEnrichment.ProjectEnrichmentService, {
          subscribeChanges: PubSub.subscribe(yield* PubSub.unbounded()),
        } as ProjectEnrichment.ProjectEnrichmentService["Service"]),
        Effect.exit,
      );
      assert.deepEqual(
        Exit.isFailure(exit) ? Cause.squash(exit.cause) : Array.from(exit.value),
        httpSnapshotFallback ? [{ kind: "snapshot-required" }] : "snapshot",
      );
    }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect("thread resume replays a deleted thread's deletion and nothing recorded before it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = "2026-10-13T00:00:00.000Z";
    const threadId = ThreadId.make("thread:deleted-resume");
    const insert = (version: number, type: string, payload: object) => sql`
      INSERT INTO orchestration_events (
        event_id, aggregate_kind, stream_id, stream_version, event_type,
        occurred_at, actor_kind, payload_json, metadata_json, application_event_version
      ) VALUES (
        ${`deleted-resume:${version}`}, 'thread', ${threadId}, ${version}, ${type},
        ${now}, 'server', ${JSON.stringify(payload)}, '{}', 2
      )
    `;
    const detached = { providerSessionId: "session:deleted-resume", detachedAt: now };
    yield* insert(0, "provider-session.detached", detached);
    yield* insert(1, "provider-session.detached", detached);
    yield* insert(2, "thread.deleted", {
      createdBy: "user",
      creationSource: "web",
      id: threadId,
      projectId: "project:deleted-resume",
      title: "Deleted",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "default" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      deletedAt: now,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
    });

    const items = yield* subscribeOrchestrationV2Thread({ threadId, afterSequence: 0 }).pipe(
      Effect.flatMap(Stream.runCollect),
      Effect.provideService(ThreadManagement.ThreadManagementService, {
        streamStoredEventsFrom: () => Stream.empty,
      } as unknown as ThreadManagement.ThreadManagementService["Service"]),
    );
    assert.deepEqual(
      Array.from(items).map((item) => item.kind === "event" && item.event.type),
      ["thread.deleted"],
    );
  }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect("subscribeOrchestrationV2Thread emits text-deltas only when opted in", () =>
  Effect.gen(function* () {
    const now = DateTime.makeUnsafe("2026-10-13T00:00:00.000Z");
    const later = DateTime.makeUnsafe("2026-10-13T00:00:01.000Z");
    const threadId = ThreadId.make("thread:text-deltas-opt-in");
    const messageId = MessageId.make("message:text-deltas");
    const itemId = TurnItemId.make("item:text-deltas");
    const stored = (
      sequence: number,
      event: Omit<OrchestrationV2DomainEvent, "id" | "threadId">,
    ): OrchestrationV2StoredEvent => ({
      sequence,
      commandId: null,
      event: {
        id: EventId.make(`delta:${sequence}`),
        threadId,
        ...event,
      } as OrchestrationV2DomainEvent,
    });
    const makeMessage = (text: string, streaming: boolean, updatedAt: DateTime.Utc) => ({
      id: messageId,
      threadId,
      runId: null,
      nodeId: null,
      role: "assistant" as const,
      text,
      attachments: [],
      streaming,
      createdBy: "agent" as const,
      creationSource: "provider" as const,
      createdAt: now,
      updatedAt,
    });
    const makeReplyItem = (text: string, streaming: boolean, updatedAt: DateTime.Utc) => ({
      id: itemId,
      type: "assistant_message" as const,
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: streaming ? ("running" as const) : ("completed" as const),
      title: null,
      startedAt: now,
      completedAt: streaming ? null : updatedAt,
      updatedAt,
      messageId,
      text,
      streaming,
    });
    const makeToolItem = (id: string, ordinal: number) => ({
      id: TurnItemId.make(id),
      type: "command_execution" as const,
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed" as const,
      title: "Check",
      input: "pwd",
      exitCode: 0,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
    });
    const liveEvents: ReadonlyArray<OrchestrationV2StoredEvent> = [
      stored(1, {
        type: "message.updated",
        occurredAt: now,
        payload: makeMessage("Hel", true, now),
      }),
      stored(2, {
        type: "turn-item.updated",
        occurredAt: now,
        payload: makeReplyItem("Hel", true, now),
      }),
      // Non-coalescible completed tool flushes each streaming pair immediately without timers.
      stored(3, {
        type: "turn-item.updated",
        occurredAt: now,
        payload: makeToolItem("item:tool-1", 2),
      }),
      stored(4, {
        type: "message.updated",
        occurredAt: later,
        payload: makeMessage("Hello", true, later),
      }),
      stored(5, {
        type: "turn-item.updated",
        occurredAt: later,
        payload: makeReplyItem("Hello", true, later),
      }),
      stored(6, {
        type: "turn-item.updated",
        occurredAt: later,
        payload: makeToolItem("item:tool-2", 3),
      }),
      stored(7, {
        type: "message.updated",
        occurredAt: later,
        payload: makeMessage("Hello!", false, later),
      }),
      stored(8, {
        type: "turn-item.updated",
        occurredAt: later,
        payload: makeReplyItem("Hello!", false, later),
      }),
    ];
    const collect = (acceptTextDeltas: boolean) =>
      subscribeOrchestrationV2Thread({
        threadId,
        afterSequence: 0,
        acceptDedupedBodies: true,
        ...(acceptTextDeltas ? { acceptTextDeltas: true } : {}),
      }).pipe(
        Effect.flatMap(Stream.runCollect),
        Effect.map((items) => Array.from(items)),
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          streamStoredEventsFrom: () => Stream.fromIterable(liveEvents),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
      );

    const legacyItems = yield* collect(false);
    const deltaItems = yield* collect(true);

    assert.deepEqual(
      legacyItems.map((item) => [item.kind, "sequence" in item ? item.sequence : null]),
      liveEvents.map((event) => ["event" as const, event.sequence]),
    );
    assert.deepEqual(
      deltaItems.map((item) => [item.kind, "sequence" in item ? item.sequence : null]),
      [
        ["event", 1],
        ["event", 2],
        ["event", 3],
        ["text-delta", 5],
        ["event", 6],
        ["text-delta", 8],
      ],
    );
    assert.deepEqual(deltaItems[3], {
      kind: "text-delta",
      sequence: 5,
      target: "message",
      id: messageId,
      mirrorItemId: itemId,
      offset: 3,
      chunk: "lo",
      occurredAt: later,
    });
    assert.deepEqual(deltaItems[5], {
      kind: "text-delta",
      sequence: 8,
      target: "message",
      id: messageId,
      mirrorItemId: itemId,
      offset: 5,
      chunk: "!",
      occurredAt: later,
      done: true,
    });
  }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect(
  "settled reasoning keeps its final chunk as a delta before compaction, live and on replay",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = DateTime.makeUnsafe("2026-10-13T00:00:00.000Z");
      const later = DateTime.makeUnsafe("2026-10-13T00:00:01.000Z");
      const threadId = ThreadId.make("thread:reasoning-compact-delta");
      const itemId = TurnItemId.make("item:reasoning-compact-delta");
      // Longer than the compaction threshold, so the settled body would become a preview.
      const streamedText = "Reasoning step that keeps going. ".repeat(10);
      const reasoning = (text: string, streaming: boolean, updatedAt: DateTime.Utc) => ({
        id: itemId,
        type: "reasoning" as const,
        threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: streaming ? ("running" as const) : ("completed" as const),
        title: null,
        startedAt: now,
        completedAt: streaming ? null : updatedAt,
        updatedAt,
        text,
        streaming,
      });
      const events = [
        { occurredAt: now, payload: reasoning(streamedText, true, now) },
        { occurredAt: later, payload: reasoning(`${streamedText}Final tail.`, false, later) },
      ];
      const subscribe = (live: ReadonlyArray<OrchestrationV2StoredEvent>) =>
        subscribeOrchestrationV2Thread({
          threadId,
          afterSequence: 0,
          acceptDedupedBodies: true,
          acceptTextDeltas: true,
          acceptCompactItemBodies: true,
        }).pipe(
          Effect.flatMap(Stream.runCollect),
          Effect.map((items) => Array.from(items)),
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            streamStoredEventsFrom: () => Stream.fromIterable(live),
          } as unknown as ThreadManagement.ThreadManagementService["Service"]),
        );
      const finalDelta = (sequence: number) => ({
        kind: "text-delta" as const,
        sequence,
        target: "turn-item" as const,
        id: itemId,
        offset: streamedText.length,
        chunk: "Final tail.",
        occurredAt: later,
        done: true as const,
      });

      const liveItems = yield* subscribe(
        events.map((event, index) => ({
          sequence: index + 1,
          commandId: null,
          event: {
            id: EventId.make(`reasoning-delta:${index}`),
            threadId,
            type: "turn-item.updated" as const,
            ...event,
          },
        })),
      );
      assert.deepEqual(liveItems.at(-1), finalDelta(2));

      let lastSequence = 0;
      for (const [version, event] of events.entries()) {
        const [row] = yield* sql<{ sequence: number }>`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, actor_kind, payload_json, metadata_json, application_event_version
        ) VALUES (
          ${`reasoning-replay:${version}`}, 'thread', ${threadId}, ${version}, 'turn-item.updated',
          ${DateTime.formatIso(event.occurredAt)}, 'server',
          ${JSON.stringify(event.payload)}, '{}', 2
        ) RETURNING sequence
      `;
        lastSequence = row!.sequence;
      }
      const replayItems = yield* subscribe([]);
      assert.deepEqual(replayItems.at(-1), finalDelta(lastSequence));
    }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

it.effect(
  "mid-turn socket drop and afterSequence resume with text-deltas matches legacy projection",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const t0 = DateTime.makeUnsafe("2026-10-13T00:00:00.000Z");
      const t1 = DateTime.makeUnsafe("2026-10-13T00:00:01.000Z");
      const t2 = DateTime.makeUnsafe("2026-10-13T00:00:02.000Z");
      const third = DateTime.makeUnsafe("2026-10-13T00:00:03.000Z");
      const t4 = DateTime.makeUnsafe("2026-10-13T00:00:04.000Z");
      const threadId = ThreadId.make("thread:text-deltas-resume");
      const projectId = ProjectId.make("project:text-deltas-resume");
      const messageId = MessageId.make("message:text-deltas-resume");
      const itemId = TurnItemId.make("item:text-deltas-resume");
      const makeMessage = (text: string, streaming: boolean, updatedAt: DateTime.Utc) => ({
        id: messageId,
        threadId,
        runId: null,
        nodeId: null,
        role: "assistant" as const,
        text,
        attachments: [],
        streaming,
        createdBy: "agent" as const,
        creationSource: "provider" as const,
        createdAt: t0,
        updatedAt,
      });
      const makeReplyItem = (text: string, streaming: boolean, updatedAt: DateTime.Utc) => ({
        id: itemId,
        type: "assistant_message" as const,
        threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: streaming ? ("running" as const) : ("completed" as const),
        title: null,
        startedAt: t0,
        completedAt: streaming ? null : updatedAt,
        updatedAt,
        messageId,
        text,
        streaming,
      });
      const makeToolItem = (id: string, ordinal: number, updatedAt: DateTime.Utc) => ({
        id: TurnItemId.make(id),
        type: "command_execution" as const,
        threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal,
        status: "completed" as const,
        title: `Check ${ordinal}`,
        input: "pwd",
        exitCode: 0,
        startedAt: updatedAt,
        completedAt: updatedAt,
        updatedAt,
      });

      let streamVersion = 0;
      const persistEvent = (
        event:
          | {
              readonly type: "message.updated";
              readonly occurredAt: DateTime.Utc;
              readonly payload: ReturnType<typeof makeMessage>;
            }
          | {
              readonly type: "turn-item.updated";
              readonly occurredAt: DateTime.Utc;
              readonly payload: ReturnType<typeof makeReplyItem> | ReturnType<typeof makeToolItem>;
            },
      ) =>
        Effect.gen(function* () {
          const version = streamVersion++;
          const eventId = EventId.make(`resume-delta:${version}`);
          const [row] = yield* sql<{ sequence: number }>`
            INSERT INTO orchestration_events (
              event_id, aggregate_kind, stream_id, stream_version, event_type,
              occurred_at, actor_kind, payload_json, metadata_json, application_event_version
            ) VALUES (
              ${eventId}, 'thread', ${threadId}, ${version}, ${event.type},
              ${DateTime.formatIso(event.occurredAt)}, 'server',
              ${JSON.stringify(event.payload)}, '{}', 2
            ) RETURNING sequence
          `;
          return row!.sequence;
        });

      // Pre-drop turn: seq 1-3 already persisted, seq 4-5 arrive live as a fused text-delta before drop.
      yield* persistEvent({
        type: "message.updated",
        occurredAt: t0,
        payload: makeMessage("Hel", true, t0),
      });
      yield* persistEvent({
        type: "turn-item.updated",
        occurredAt: t0,
        payload: makeReplyItem("Hel", true, t0),
      });
      const initialHighWater = yield* persistEvent({
        type: "turn-item.updated",
        occurredAt: t0,
        payload: makeToolItem("item:resume-tool-1", 2, t0),
      });
      const preDropLive: ReadonlyArray<OrchestrationV2StoredEvent> = [
        {
          sequence: initialHighWater + 1,
          commandId: null,
          event: {
            id: EventId.make("resume-delta:3"),
            threadId,
            type: "message.updated",
            occurredAt: t1,
            payload: makeMessage("Hello", true, t1),
          },
        },
        {
          sequence: initialHighWater + 2,
          commandId: null,
          event: {
            id: EventId.make("resume-delta:4"),
            threadId,
            type: "turn-item.updated",
            occurredAt: t1,
            payload: makeReplyItem("Hello", true, t1),
          },
        },
      ];

      const makeLiveTailService = (
        events: ReadonlyArray<OrchestrationV2StoredEvent>,
        onAfterSequence?: (afterSequence: number | undefined) => void,
      ) =>
        ({
          streamStoredEventsFrom: (
            input: Parameters<
              ThreadManagement.ThreadManagementService["Service"]["streamStoredEventsFrom"]
            >[0],
          ) => {
            onAfterSequence?.(input?.afterSequence);
            const afterSequence = input?.afterSequence ?? 0;
            return Stream.fromIterable(events.filter((event) => event.sequence > afterSequence));
          },
        }) as unknown as ThreadManagement.ThreadManagementService["Service"];

      let preDropTailAfterSequence: number | undefined;
      const preDropItems = yield* subscribeOrchestrationV2Thread({
        threadId,
        afterSequence: 0,
        requestCompletionMarker: true,
        acceptDedupedBodies: true,
        acceptTextDeltas: true,
      }).pipe(
        Effect.flatMap(Stream.runCollect),
        Effect.map((items) => Array.from(items)),
        Effect.provideService(
          ThreadManagement.ThreadManagementService,
          makeLiveTailService(preDropLive, (afterSequence) => {
            preDropTailAfterSequence = afterSequence;
          }),
        ),
      );
      assert.equal(preDropTailAfterSequence, initialHighWater);

      // Persist the two pre-drop live events plus missed mid-turn events recorded while disconnected.
      yield* persistEvent({
        type: "message.updated",
        occurredAt: t1,
        payload: makeMessage("Hello", true, t1),
      });
      const dropSequence = yield* persistEvent({
        type: "turn-item.updated",
        occurredAt: t1,
        payload: makeReplyItem("Hello", true, t1),
      });
      assert.equal(dropSequence, initialHighWater + 2);
      yield* persistEvent({
        type: "message.updated",
        occurredAt: t2,
        payload: makeMessage("Hello, ", true, t2),
      });
      yield* persistEvent({
        type: "turn-item.updated",
        occurredAt: t2,
        payload: makeReplyItem("Hello, ", true, t2),
      });
      yield* persistEvent({
        type: "turn-item.updated",
        occurredAt: t2,
        payload: makeToolItem("item:resume-tool-2", 3, t2),
      });
      yield* persistEvent({
        type: "message.updated",
        occurredAt: third,
        payload: makeMessage("Hello, world", true, third),
      });
      yield* persistEvent({
        type: "turn-item.updated",
        occurredAt: third,
        payload: makeReplyItem("Hello, world", true, third),
      });
      const replayEndSequence = yield* persistEvent({
        type: "turn-item.updated",
        occurredAt: third,
        payload: makeToolItem("item:resume-tool-3", 4, third),
      });

      // Live tail events arriving after resume completes the turn.
      const liveTail: ReadonlyArray<OrchestrationV2StoredEvent> = [
        {
          sequence: replayEndSequence + 1,
          commandId: null,
          event: {
            id: EventId.make("resume-delta:live-msg"),
            threadId,
            type: "message.updated",
            occurredAt: t4,
            payload: makeMessage("Hello, world!", false, t4),
          },
        },
        {
          sequence: replayEndSequence + 2,
          commandId: null,
          event: {
            id: EventId.make("resume-delta:live-item"),
            threadId,
            type: "turn-item.updated",
            occurredAt: t4,
            payload: makeReplyItem("Hello, world!", false, t4),
          },
        },
      ];

      let resumedTailAfterSequence: number | undefined;
      const resumedItems = yield* subscribeOrchestrationV2Thread({
        threadId,
        afterSequence: dropSequence,
        requestCompletionMarker: true,
        acceptDedupedBodies: true,
        acceptTextDeltas: true,
      }).pipe(
        Effect.flatMap(Stream.runCollect),
        Effect.map((items) => Array.from(items)),
        Effect.provideService(
          ThreadManagement.ThreadManagementService,
          makeLiveTailService(liveTail, (afterSequence) => {
            resumedTailAfterSequence = afterSequence;
          }),
        ),
      );
      assert.equal(resumedTailAfterSequence, replayEndSequence);

      // Unbroken legacy non-delta stream over the exact same sequence of events.
      let legacyTailAfterSequence: number | undefined;
      const legacyItems = yield* subscribeOrchestrationV2Thread({
        threadId,
        afterSequence: 0,
        requestCompletionMarker: true,
        acceptDedupedBodies: true,
      }).pipe(
        Effect.flatMap(Stream.runCollect),
        Effect.map((items) => Array.from(items)),
        Effect.provideService(
          ThreadManagement.ThreadManagementService,
          makeLiveTailService(liveTail, (afterSequence) => {
            legacyTailAfterSequence = afterSequence;
          }),
        ),
      );
      assert.equal(legacyTailAfterSequence, replayEndSequence);

      const codec = Schema.toCodecJson(OrchestrationV2ThreadStreamItem);
      const wireRoundTrip = (items: ReadonlyArray<OrchestrationV2ThreadStreamItem>) =>
        items.map((item) =>
          Schema.decodeSync(codec)(JSON.parse(JSON.stringify(Schema.encodeSync(codec)(item)))),
        );

      const initialProjection: OrchestrationV2ThreadProjection = {
        thread: {
          id: threadId,
          projectId,
          title: "Resume delta test",
          providerInstanceId: ProviderInstanceId.make("codex"),
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "default" },
          runtimeMode: "approval-required",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdBy: "user",
          creationSource: "web",
          createdAt: t0,
          updatedAt: t0,
          archivedAt: null,
          deletedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
        },
        runs: [],
        attempts: [],
        nodes: [],
        messages: [],
        turnItems: [],
        visibleTurnItems: [],
        checkpointScopes: [],
        checkpoints: [],
        plans: [],
        subagents: [],
        runtimeRequests: [],
        contextHandoffs: [],
        contextTransfers: [],
        providerSessions: [],
        providerThreads: [],
        providerTurns: [],
        updatedAt: t0,
      };
      const seed = applyThreadStreamItem(initialThreadStreamState, {
        kind: "snapshot",
        snapshotSequence: 0,
        projection: initialProjection,
      });

      const afterDrop = wireRoundTrip(preDropItems).reduce(applyThreadStreamItem, seed);
      const preDropSyncIndex = preDropItems.findIndex((item) => item.kind === "synchronized");
      assert.isAbove(preDropSyncIndex, 0);
      assert.equal(afterDrop.sequence, dropSequence);
      assert.isTrue(
        preDropItems
          .slice(preDropSyncIndex + 1)
          .some((item) => item.kind === "text-delta" && item.sequence === dropSequence),
      );

      const afterResume = wireRoundTrip(resumedItems).reduce(applyThreadStreamItem, afterDrop);
      const legacyFinal = wireRoundTrip(legacyItems).reduce(applyThreadStreamItem, seed);

      assert.isTrue(legacyItems.every((item) => item.kind !== "text-delta"));
      const syncIndex = resumedItems.findIndex((item) => item.kind === "synchronized");
      assert.isAbove(syncIndex, 0);
      assert.isTrue(resumedItems.slice(0, syncIndex).some((item) => item.kind === "text-delta"));
      assert.isTrue(
        resumedItems
          .slice(syncIndex + 1)
          .some((item) => item.kind === "text-delta" && item.target === "message" && item.done),
      );
      assert.equal(afterResume.sequence, replayEndSequence + 2);
      assert.deepEqual(afterResume.projection, legacyFinal.projection);
    }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

// A prune pass can delete replayed rows after the boundary check; the read must not be trusted.
it.effect.each(["thread", "shell"] as const)(
  "%s resume loads a snapshot when pruning advances during the replay read",
  (scope) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-10-13T00:00:00.000Z";
      const threadId = ThreadId.make("thread:prune-race");
      const insert = (version: number) => sql<{ sequence: number }>`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, actor_kind, payload_json, metadata_json, application_event_version
        ) VALUES (
          ${`prune-race:${version}`}, 'thread', ${threadId}, ${version}, 'provider-session.detached',
          ${now}, 'server', ${JSON.stringify({ providerSessionId: "session:race", detachedAt: now })},
          '{}', 2
        ) RETURNING sequence
      `;
      const [first] = yield* insert(0);
      const [second] = yield* insert(1);
      yield* insert(2);

      const readStarted = yield* Deferred.make<void>();
      const releaseRead = yield* Deferred.make<void>();
      let gated = false;
      const gateReplayRead: Statement.Transformer = (statement) => {
        const [query] = statement.compile();
        // The paged replay read (readApplicationRows), not the stats or high-water queries.
        if (!gated && /^\s*SELECT\s+sequence,\s+event_id,/.test(query)) {
          gated = true;
          return Deferred.succeed(readStarted, undefined).pipe(
            Effect.andThen(Deferred.await(releaseRead)),
            Effect.as(statement),
          );
        }
        return Effect.succeed(statement);
      };
      const subscription = Effect.gen(function* () {
        const stream =
          scope === "thread"
            ? yield* subscribeOrchestrationV2Thread({ threadId, afterSequence: first!.sequence })
            : yield* subscribeOrchestrationV2Shell({
                afterSequence: first!.sequence,
                requestCompletionMarker: true,
              });
        return stream;
      }).pipe(
        Effect.provideService(Statement.CurrentTransformer, gateReplayRead),
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          getThreadSnapshot: () => Effect.die("snapshot"),
          listActiveShellIndex: () => Effect.die("snapshot"),
          readShellSnapshot: () => Effect.die("snapshot"),
          listActiveSubagentThreadIds: () => Effect.succeed([]),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([]),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
        Effect.provideService(
          ProjectService.ProjectService,
          {} as ProjectService.ProjectService["Service"],
        ),
        Effect.provideService(ProjectEnrichment.ProjectEnrichmentService, {
          subscribeChanges: PubSub.subscribe(yield* PubSub.unbounded()),
        } as ProjectEnrichment.ProjectEnrichmentService["Service"]),
        Effect.exit,
        Effect.forkChild,
      );
      const fiber = yield* subscription;
      yield* Deferred.await(readStarted);
      // A pass publishes its boundary, then deletes the rows it covers.
      yield* sql`
        INSERT INTO orchestration_v2_projection_metadata (
          projection_name, schema_version, last_sequence, updated_at
        ) VALUES (${OrchestrationEventStore.EVENT_LOG_PRUNED_THROUGH}, 2, ${second!.sequence}, ${now})
      `;
      yield* sql`DELETE FROM orchestration_events WHERE sequence = ${second!.sequence}`;
      yield* Deferred.succeed(releaseRead, undefined);
      const exit = yield* Fiber.join(fiber);
      assert.deepEqual(Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit, "snapshot");
    }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

// A cursor at the high-water missed nothing, even below the boundary; resuming must not resend
// a snapshot. The shell cases are a client that just loaded the HTTP snapshot of a pruned
// database: it gets the marker, and the project identities only when it does not name them.
it.effect.each([
  { scope: "thread", knowsIdentities: false, isRepository: true, kinds: [] },
  {
    scope: "shell",
    knowsIdentities: false,
    isRepository: true,
    kinds: ["snapshot", "synchronized"],
  },
  { scope: "shell", knowsIdentities: true, isRepository: true, kinds: ["synchronized"] },
  // The client keeps a cached identity over an absent one, so "resolved to none" still goes out.
  {
    scope: "shell",
    knowsIdentities: true,
    isRepository: false,
    kinds: ["snapshot", "synchronized"],
  },
] as const)(
  "$scope resume at its own high-water below the pruned boundary skips the snapshot (knows identities: $knowsIdentities, repository: $isRepository)",
  ({ scope, knowsIdentities, isRepository, kinds }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-10-13T00:00:00.000Z";
      const threadId = ThreadId.make("thread:idle");
      const [last] = yield* sql<{ sequence: number }>`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, actor_kind, payload_json, metadata_json, application_event_version
        ) VALUES (
          'idle:0', 'thread', ${threadId}, 0, 'provider-session.detached',
          ${now}, 'server', ${JSON.stringify({ providerSessionId: "session:idle", detachedAt: now })},
          '{}', 2
        ) RETURNING sequence
      `;
      yield* sql`
        INSERT INTO orchestration_v2_projection_metadata (
          projection_name, schema_version, last_sequence, updated_at
        ) VALUES (${OrchestrationEventStore.EVENT_LOG_PRUNED_THROUGH}, 2, ${last!.sequence + 10}, ${now})
      `;
      const identity = isRepository
        ? ({
            canonicalKey: "github.com/yunoo/idle",
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "git@github.com:yunoo/idle",
            },
          } as const)
        : null;
      const project = {
        id: ProjectId.make("project:idle"),
        title: "Idle",
        workspaceRoot: "/tmp/idle",
        defaultModelSelection: null,
        scripts: [],
        createdAt: now,
        updatedAt: now,
      } satisfies OrchestrationProjectShell;
      const subscription = Effect.gen(function* () {
        if (scope === "thread") {
          return yield* subscribeOrchestrationV2Thread({
            threadId,
            afterSequence: last!.sequence,
          }).pipe(Effect.as([]));
        }
        const events = yield* OrchestrationEventStore.OrchestrationEventStore;
        const stream = yield* subscribeOrchestrationV2Shell({
          afterSequence: last!.sequence,
          requestCompletionMarker: true,
          ...(knowsIdentities
            ? {
                knownProjectIdentities: projectIdentitiesDigest([
                  { ...project, repositoryIdentity: identity },
                ]),
              }
            : {}),
        }).pipe(
          Effect.provideService(OrchestrationEventStore.OrchestrationEventStore, {
            ...events,
            readApplicationEvents: () => Stream.die("A cursor at the head has no events to replay"),
          }),
        );
        return yield* stream.pipe(
          Stream.takeUntil((item) => item.kind === "synchronized"),
          Stream.map((item) => item.kind),
          Stream.runCollect,
        );
      });
      const exit = yield* subscription.pipe(
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          getThreadSnapshot: () => Effect.die("snapshot"),
          listActiveShellIndex: () => Effect.die("snapshot"),
          readShellSnapshot: () => Effect.die("snapshot"),
          listActiveSubagentThreadIds: () => Effect.succeed([]),
          streamStoredEventsFrom: () => Stream.empty,
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([project]),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
        Effect.provideService(
          ProjectService.ProjectService,
          {} as ProjectService.ProjectService["Service"],
        ),
        Effect.provideService(ProjectEnrichment.ProjectEnrichmentService, {
          subscribeChanges: PubSub.subscribe(yield* PubSub.unbounded()),
          getAvailable: () =>
            Effect.succeed({
              repositoryIdentity: identity,
              faviconPath: null,
              repositoryIdentityResolved: true,
            }),
        } as unknown as ProjectEnrichment.ProjectEnrichmentService["Service"]),
        Effect.exit,
      );
      // A snapshot load dies with "snapshot", so success means the resume replayed nothing.
      assert.deepEqual(
        Exit.isFailure(exit) ? Cause.squash(exit.cause) : Array.from(exit.value),
        kinds,
      );
    }).pipe(Effect.scoped, Effect.provide(ReplayTestLayer)),
);

const acpDriver = ProviderDriverKind.make("acpRegistry");
const acpInstanceId = ProviderInstanceId.make("acpRegistry_test");
const acpProjectId = ProjectId.make("project:acp");
const acpThreadId = (sessionId: string) =>
  IdAllocator.deriveThreadFromProviderThread({
    driver: acpDriver,
    providerInstanceId: acpInstanceId,
    nativeThreadId: sessionId,
  });
const acpSessionTags = [
  WS_METHODS.serverListAcpRegistrySessions,
  WS_METHODS.serverImportAcpRegistrySession,
  WS_METHODS.serverDeleteAcpRegistrySession,
  WS_METHODS.serverPrepareAcpRegistryAgent,
] as const;
const acpSessionRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof acpSessionTags)[number]
    > => !(acpSessionTags as ReadonlyArray<string>).includes(tag),
  ),
);
const acpStores = Layer.mergeAll(
  EventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
).pipe(Layer.provideMerge(SqlitePersistence.layerMemory));

const seedAcpThread = Effect.fn(function* (
  sessionId: string,
  state: { readonly imported: boolean; readonly ran: boolean; readonly nativeId?: string },
) {
  const sink = yield* EventSink.EventSinkV2;
  const now = DateTime.makeUnsafe("2026-10-23T00:00:00.000Z");
  const threadId = acpThreadId(sessionId);
  const thread: OrchestrationV2AppThread = {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId: acpProjectId,
    title: sessionId,
    providerInstanceId: acpInstanceId,
    modelSelection: { instanceId: acpInstanceId, model: "default" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    ...(state.imported ? { historyOrigin: "v1_import" as const } : {}),
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
  };
  const events: Array<OrchestrationV2DomainEvent> = [
    {
      id: EventId.make(`${threadId}:created`),
      type: "thread.created",
      threadId,
      occurredAt: now,
      payload: thread,
    },
  ];
  if (state.nativeId !== undefined) {
    events.push({
      id: EventId.make(`${threadId}:provider`),
      type: "provider-thread.updated",
      threadId,
      occurredAt: now,
      payload: {
        id: ProviderThreadId.make(`${threadId}:provider`),
        appThreadId: threadId,
        ownerNodeId: null,
        driver: acpDriver,
        providerInstanceId: acpInstanceId,
        providerSessionId: null,
        nativeThreadRef: { driver: acpDriver, nativeId: state.nativeId, strength: "strong" },
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: null,
        lastRunOrdinal: null,
        handoffIds: [],
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
        pendingBackgroundTasks: [],
      },
    });
  }
  if (state.ran) {
    events.push({
      id: EventId.make(`${threadId}:run`),
      type: "run.updated",
      threadId,
      occurredAt: now,
      payload: {
        id: RunId.make(`${threadId}:run`),
        threadId,
        ordinal: 1,
        providerInstanceId: acpInstanceId,
        modelSelection: thread.modelSelection,
        providerThreadId: null,
        userMessageId: MessageId.make(`${threadId}:prompt`),
        rootNodeId: null,
        activeAttemptId: null,
        status: "completed",
        requestedAt: now,
        startedAt: now,
        completedAt: now,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
  }
  yield* sink.write({ events });
  return threadId;
});

it.effect("ACP session RPCs list a thread missing its history and repair it on import", () =>
  Effect.gen(function* () {
    const otherProjectId = ProjectId.make("project:acp-other");
    let ownerRoot = "/workspace/acp";
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const pending = yield* seedAcpThread("pending", { imported: false, ran: false });
    const complete = yield* seedAcpThread("complete", { imported: true, ran: false });
    const ran = yield* seedAcpThread("ran", { imported: false, ran: true });
    const owned = yield* seedAcpThread("existing-yunoo-thread", {
      imported: false,
      ran: true,
      nativeId: "owned-session",
    });
    const crossProject = yield* seedAcpThread("existing-pending-thread", {
      imported: false,
      ran: false,
      nativeId: "cross-project",
    });
    const repaired: Array<{ threadId: ThreadId; workspaceRoot: string }> = [];
    const deleted: Array<string> = [];
    const session = (sessionId: string) => ({
      sessionId,
      cwd: "/workspace/acp",
      additionalDirectories: [],
      title: null,
      updatedAt: null,
      importedThreadId: null,
    });
    const instance = {
      driverKind: acpDriver,
      snapshot: {
        getSnapshot: Effect.succeed({
          nativeSessions: { canList: true, canLoad: true, canDelete: true },
        }),
      },
      acpSessionManagement: {
        listSessions: ({ cwd }: { readonly cwd: string }) =>
          Effect.succeed({
            sessions:
              cwd === "/workspace/acp"
                ? ["new", "pending", "complete", "ran", "owned-session", "cross-project"].map(
                    session,
                  )
                : [],
            nextCursor: null,
            canLoad: true,
            canResume: true,
            canDelete: true,
          }),
        deleteSession: ({ sessionId }: { readonly sessionId: string }) =>
          Effect.sync(() => {
            deleted.push(sessionId);
          }),
      },
    } as unknown as ProviderInstance;
    const dependencies = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.fresh(layerConfigSources),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
      Layer.mock(ProjectService.ProjectService)({
        getById: (id) =>
          Effect.succeedSome({
            id,
            title: "ACP",
            workspaceRoot: id === acpProjectId ? ownerRoot : "/workspace/acp",
            defaultModelSelection: null,
            scripts: [],
            createdAt: "2026-10-23T00:00:00.000Z",
            updatedAt: "2026-10-23T00:00:00.000Z",
            deletedAt: null,
          }),
      }),
      Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
        getInstance: () => Effect.succeed(instance),
      }),
      Layer.mock(AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator)({
        withSessionMutation: (effect) => effect,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: (threadId) =>
          projections
            .getThreadShell(threadId)
            .pipe(
              Effect.mapError(
                (cause) => new Orchestrator.OrchestratorProjectionError({ threadId, cause }),
              ),
            ),
      }),
      // Repairing an existing thread must not launch another one.
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
      Layer.mock(AgentSessionImporter.AgentSessionImporter)({
        importNativeHistory: ({ threadId, workspaceRoot }) =>
          Effect.sync(() => repaired.push({ threadId, workspaceRoot })).pipe(Effect.as(1)),
      }),
      Layer.succeed(SqlClient.SqlClient, sql),
    );
    const services = AcpRegistrySessions.layer.pipe(Layer.provideMerge(dependencies));
    const client = yield* RpcTest.makeClient(acpSessionRpcs).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("acp-test"),
            subject: "acp-test",
            method: "browser-session-cookie",
            scopes: [],
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(
          Layer.provide(services),
          Layer.merge(
            RpcAuthorization.layer([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
          ),
        ),
      ),
    );

    const listed = yield* client[WS_METHODS.serverListAcpRegistrySessions]({
      instanceId: acpInstanceId,
      projectId: acpProjectId,
    });
    assert.deepEqual(
      listed.sessions.map(({ sessionId, importedThreadId, nativeHistoryPending }) => [
        sessionId,
        importedThreadId,
        nativeHistoryPending,
      ]),
      [
        ["new", null, undefined],
        ["pending", pending, true],
        ["complete", complete, undefined],
        ["ran", ran, undefined],
        ["owned-session", owned, undefined],
        ["cross-project", crossProject, true],
      ],
    );

    const imported = yield* client[WS_METHODS.serverImportAcpRegistrySession]({
      instanceId: acpInstanceId,
      projectId: acpProjectId,
      sessionId: "pending",
    });
    assert.deepEqual(imported, { threadId: pending, imported: true });
    assert.deepEqual(repaired, [{ threadId: pending, workspaceRoot: "/workspace/acp" }]);
    const reopened = yield* client[WS_METHODS.serverImportAcpRegistrySession]({
      instanceId: acpInstanceId,
      projectId: acpProjectId,
      sessionId: "owned-session",
    });
    assert.deepEqual(reopened, { threadId: owned, imported: false });
    assert.deepEqual(repaired, [{ threadId: pending, workspaceRoot: "/workspace/acp" }]);
    const deletion = yield* client[WS_METHODS.serverDeleteAcpRegistrySession]({
      instanceId: acpInstanceId,
      projectId: acpProjectId,
      sessionId: "owned-session",
    }).pipe(Effect.exit);
    assert.isTrue(Exit.isFailure(deletion));
    assert.deepEqual(deleted, []);

    // The owner project moved, and a new project now points to the session's original directory.
    ownerRoot = "/workspace/moved";
    const otherListing = yield* client[WS_METHODS.serverListAcpRegistrySessions]({
      instanceId: acpInstanceId,
      projectId: otherProjectId,
    });
    const pendingElsewhere = otherListing.sessions.find(
      ({ sessionId }) => sessionId === "cross-project",
    );
    assert.strictEqual(pendingElsewhere?.nativeHistoryPending, true);

    const retried = yield* client[WS_METHODS.serverImportAcpRegistrySession]({
      instanceId: acpInstanceId,
      projectId: otherProjectId,
      sessionId: "cross-project",
    });
    assert.strictEqual(retried.imported, true);
    assert.strictEqual(retried.threadId, crossProject);
    assert.deepEqual(repaired, [
      { threadId: pending, workspaceRoot: "/workspace/acp" },
      { threadId: crossProject, workspaceRoot: "/workspace/acp" },
    ]);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        EventSink.layer.pipe(Layer.provideMerge(acpStores)),
        Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
        Layer.mock(ServerBrowser.ServerBrowser)({}),
      ),
    ),
  ),
);

const workflowTags = [
  WS_METHODS.workflowsGet,
  WS_METHODS.workflowsAnswer,
  WS_METHODS.workflowsResume,
  WS_METHODS.workflowsCancel,
  WS_METHODS.workflowsSayStopped,
] as const;
const workflowRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof workflowTags)[number]
    > => !(workflowTags as ReadonlyArray<string>).includes(tag),
  ),
);
const workflowRun: WorkflowRun = {
  runId: "run-1",
  workflow: "release",
  version: 1,
  title: "Release 1.2",
  status: "paused",
  detail: "build failed: exit 1",
  result: null,
  pauses: 1,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:01:00.000Z",
  endedAt: null,
};
const workflowStep: WorkflowStep = {
  name: "build",
  kind: "step",
  status: "failed",
  attempts: 2,
  detail: "exit 1",
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: "2026-11-01T00:00:10.000Z",
  endedAt: "2026-11-01T00:01:00.000Z",
};

/** A client for the workflow RPCs whose session holds `scopes`; `calls` records what reached the service. */
/** A run paused on a step that may be done already, and since when: a later pause is another. */
const doubtful = { runId: "run-in-doubt", pausedAt: "" };
/** Questions that take no answer, by name, with why. */
const refusedAnswers: Readonly<Record<string, string>> = {
  answered: Workflows.ANSWERED_ALREADY,
  closed: Workflows.QUESTION_CLOSED,
  unknown: "There is no run run-1, so nothing takes this.",
};
const makeWorkflowClient = Effect.fn("test.makeWorkflowClient")(function* (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  calls: Array<unknown>,
) {
  const services = Layer.mergeAll(
    layerUnusedConfigRpcServices,
    Layer.mock(ExternalLauncher.ExternalLauncher)({}),
    Layer.mock(ProviderRegistry.ProviderRegistry)({}),
    Layer.mock(UsageLimitSources.UsageLimitSources)({}),
    Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
    Layer.mock(DirectEndpoints.DirectEndpoints)({}),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
    Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
    Layer.mock(ServerEnvironment.ServerEnvironment)({}),
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({
      // Another client's session beside this one: the answer names only the one that sent it.
      listClientSessions: () =>
        Effect.succeed([
          { current: false, client: { label: "Desktop", deviceType: "desktop" } },
          { current: true, client: { label: "Pixel 9", deviceType: "mobile" } },
        ] as never),
    }),
    Layer.mock(Workflows.Workflows)({
      get: (runId) =>
        runId === workflowRun.runId
          ? Effect.succeed({
              run: workflowRun,
              steps: [workflowStep],
              references: [],
              questions: [],
            })
          : Effect.fail(new Workflows.WorkflowRunNotFoundError({ runId })),
      answer: (runId, name, value, answeredBy) =>
        name === "held" || name === "soon"
          ? new Workflows.WorkflowAnswerHeldError({ workflow: "w", isLoading: name === "soon" })
          : name in refusedAnswers
            ? Effect.fail(new Workflows.WorkflowInputError({ problem: refusedAnswers[name]! }))
            : Effect.sync(() => calls.push({ answer: [runId, name], value, answeredBy })),
      // The run is at no pause any more: nothing is done for one.
      resume: (runId, at) =>
        runId === doubtful.runId && at?.isDoubtShown === false
          ? Effect.fail(new WorkflowDoubtError({ pausedAt: doubtful.pausedAt }))
          : Effect.sync(() => calls.push({ resume: runId, ...at }) < 0),
      cancel: (runId, reason) => Effect.sync(() => calls.push({ cancel: runId, reason }) < 0),
      sayStopped: (_runId, step) =>
        Effect.succeed(
          step === "in doubt" ? "closed" : step === "starting" ? "tooSoon" : "settled",
        ),
    }),
  );
  return yield* RpcTest.makeClient(workflowRpcs).pipe(
    Effect.provide(
      layerWsRpc(
        {
          sessionId: AuthSessionId.make("workflow-test"),
          subject: "workflow-test",
          method: "browser-session-cookie",
          scopes: [...scopes],
        },
        yield* ServerBrowser.ServerBrowser,
        () => Effect.void,
        { secretReferences: true },
      ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
    ),
  );
});
const layerWorkflowRpcTest = Layer.mergeAll(
  Layer.fresh(layerConfigSources),
  Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
  Layer.mock(ServerBrowser.ServerBrowser)({}),
);

/** A client for the ACP Registry RPCs; `calls` records what reached the agent or the catalog. */
const makeAcpRegistryClient = Effect.fn("test.makeAcpRegistryClient")(function* (
  calls: Array<string>,
  options: {
    readonly nativeSessions?: { readonly canList: boolean };
    readonly managedPolicy?: ManagedPolicySummary;
  },
) {
  const scopes = [AuthOrchestrationReadScope, AuthProvidersManageScope];
  const instance = {
    driverKind: acpDriver,
    snapshot: { getSnapshot: Effect.succeed({ nativeSessions: options.nativeSessions }) },
  } as unknown as ProviderInstance;
  const services = Layer.mergeAll(
    layerUnusedConfigRpcServices,
    Layer.mock(ExternalLauncher.ExternalLauncher)({}),
    Layer.mock(ProviderRegistry.ProviderRegistry)({}),
    Layer.mock(UsageLimitSources.UsageLimitSources)({}),
    Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
    Layer.mock(DirectEndpoints.DirectEndpoints)({}),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
    Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
    Layer.mock(ServerEnvironment.ServerEnvironment)({}),
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    ServerSettings.layerTest({}, options.managedPolicy),
    Layer.mock(AcpRegistrySupport.AcpRegistryCatalog)({
      prepare: ({ agentId }) =>
        Effect.sync(() => calls.push(`prepare:${agentId}`)).pipe(
          Effect.as({ agentId, version: "1.0.0", distribution: "npx", prepared: true } as const),
        ),
    }),
    Layer.mock(AcpRegistrySessions.AcpRegistrySessions)({
      project: () => Effect.succeed({ workspaceRoot: "/workspace/acp" } as never),
      sessionManager: () =>
        Effect.succeed({
          instance,
          manager: {
            listSessions: () =>
              Effect.sync(() => calls.push("listSessions")).pipe(
                Effect.as({ sessions: [], nextCursor: null }),
              ),
          } as unknown as NonNullable<ProviderInstance["acpSessionManagement"]>,
        }),
    }),
  );
  return yield* RpcTest.makeClient(acpSessionRpcs).pipe(
    Effect.provide(
      layerWsRpc(
        {
          sessionId: AuthSessionId.make("acp-test"),
          subject: "acp-test",
          method: "browser-session-cookie",
          scopes,
        },
        yield* ServerBrowser.ServerBrowser,
        () => Effect.void,
        { secretReferences: true },
      ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
    ),
  );
});

it.effect("preparing an ACP Registry agent follows the policy's allowed providers", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const policy = (...allowedDrivers: ReadonlyArray<string>): ManagedPolicySummary => ({
      organization: "Example Corp",
      lockedSettings: [],
      limits: {
        providers: {
          allowedDrivers: [
            ProviderDriverKind.make("codex"),
            ...allowedDrivers.map((driver) => ProviderDriverKind.make(driver)),
          ],
          lockedInstanceFields: {},
        },
      },
    });

    const excluded = yield* makeAcpRegistryClient(calls, { managedPolicy: policy() });
    const refused = yield* excluded[WS_METHODS.serverPrepareAcpRegistryAgent]({
      agentId: "example-agent",
    }).pipe(Effect.flip);
    assert.strictEqual(
      refused._tag === "AcpRegistryOperationError" ? refused.message : refused._tag,
      "Example Corp's policy does not allow the ACP Registry provider.",
    );
    assert.deepEqual(calls, []);

    const included = yield* makeAcpRegistryClient(calls, {
      managedPolicy: policy("acpRegistry"),
    });
    yield* included[WS_METHODS.serverPrepareAcpRegistryAgent]({ agentId: "example-agent" });
    const unmanaged = yield* makeAcpRegistryClient(calls, {});
    yield* unmanaged[WS_METHODS.serverPrepareAcpRegistryAgent]({ agentId: "example-agent" });
    assert.deepEqual(calls, ["prepare:example-agent", "prepare:example-agent"]);
  }).pipe(Effect.provide(layerWorkflowRpcTest)),
);

it.effect("a session that can only read sees a workflow run but cannot steer it", () =>
  Effect.gen(function* () {
    const calls: Array<unknown> = [];
    const client = yield* makeWorkflowClient([AuthOrchestrationReadScope], calls);

    assert.equal((yield* client[WS_METHODS.workflowsGet]({ runId: "run-1" })).run.runId, "run-1");
    const refused = yield* Effect.all([
      client[WS_METHODS.workflowsAnswer]({ runId: "run-1", name: "approve", choice: "yes" }).pipe(
        Effect.flip,
      ),
      client[WS_METHODS.workflowsResume]({ runId: "run-1" }).pipe(Effect.flip),
      client[WS_METHODS.workflowsCancel]({ runId: "run-1" }).pipe(Effect.flip),
      client[WS_METHODS.workflowsSayStopped]({ runId: "run-1", step: "in doubt" }).pipe(
        Effect.flip,
      ),
    ]);
    assert.deepEqual(
      refused.map((error) => error._tag),
      Array.from({ length: 4 }, () => "EnvironmentAuthorizationError"),
    );
    assert.deepEqual(calls, []);
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

const spaceWrites = [
  WS_METHODS.spacesCreate,
  WS_METHODS.spacesUpdate,
  WS_METHODS.spacesReorder,
  WS_METHODS.spacesDelete,
] as const;
const spaceTags = [WS_METHODS.spacesSubscribe, ...spaceWrites] as const;
const spaceRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof spaceTags)[number]
    > => !(spaceTags as ReadonlyArray<string>).includes(tag),
  ),
);
const spaceNow: Space = {
  id: SpaceId.make("shop"),
  name: "Boutique",
  color: "#3fb8a1",
  icon: null,
  isDefault: false,
  createdAt: "2026-12-29T00:00:00.000Z",
  updatedAt: "2026-12-29T00:00:00.000Z",
};
const makeSpacesClient = Effect.fn("test.makeSpacesClient")(function* (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  calls: Array<string>,
) {
  const list = { spaces: [spaceNow], bots: [] };
  const called = <A>(name: string, answer: A) =>
    Effect.sync(() => {
      calls.push(name);
      return answer;
    });
  const services = Layer.mergeAll(
    layerUnusedConfigRpcServices,
    Layer.mock(ExternalLauncher.ExternalLauncher)({}),
    Layer.mock(ProviderRegistry.ProviderRegistry)({}),
    Layer.mock(UsageLimitSources.UsageLimitSources)({}),
    Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
    Layer.mock(DirectEndpoints.DirectEndpoints)({}),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
    Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
    Layer.mock(ServerEnvironment.ServerEnvironment)({}),
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    Layer.mock(Spaces.Spaces)({
      events: Stream.make(list),
      create: () => called("create", spaceNow),
      update: () => called("update", spaceNow),
      reorder: () => called("reorder", list),
      remove: () => called("remove", { movedBots: [] }),
    }),
  );
  return yield* RpcTest.makeClient(spaceRpcs).pipe(
    Effect.provide(
      layerWsRpc(
        {
          sessionId: AuthSessionId.make("spaces-test"),
          subject: "spaces-test",
          method: "browser-session-cookie",
          scopes: [...scopes],
        },
        yield* ServerBrowser.ServerBrowser,
        () => Effect.void,
        { secretReferences: true },
      ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
    ),
  );
});

it.effect.each(spaceWrites.map((method, index) => ({ method, index })))(
  "a session that can only read sees the spaces, but $method is refused",
  ({ index }) =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const ask = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
        const client = yield* makeSpacesClient(scopes, calls);
        const seen = yield* client[WS_METHODS.spacesSubscribe]({}).pipe(Stream.runCollect);
        assert.deepEqual(
          seen.map(({ spaces }) => spaces),
          [[spaceNow]],
        );
        const id = spaceNow.id;
        const writes = [
          client[WS_METHODS.spacesCreate]({ name: "Four", color: "#3fb8a1", icon: null }).pipe(
            Effect.asVoid,
          ),
          client[WS_METHODS.spacesUpdate]({ id, name: "Four", addBots: [BotId.make("hugo")] }).pipe(
            Effect.asVoid,
          ),
          client[WS_METHODS.spacesReorder]({ ids: [id] }).pipe(Effect.asVoid),
          client[WS_METHODS.spacesDelete]({ id }).pipe(Effect.asVoid),
        ];
        return yield* writes[index]!.pipe(
          Effect.match({ onFailure: ({ _tag }) => _tag, onSuccess: () => "done" }),
        );
      });
      const reads = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
      assert.equal(yield* ask(reads), "EnvironmentAuthorizationError");
      assert.deepEqual(calls, []);
      assert.equal(yield* ask([...reads, AuthSettingsWriteScope]), "done");
      assert.lengthOf(calls, 1);
    }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

const consentTags = [
  WS_METHODS.workflowsReviewFiles,
  WS_METHODS.workflowsAllowFiles,
  WS_METHODS.workflowsStopFiles,
  WS_METHODS.serverGetSettings,
  WS_METHODS.serverUpdateSettings,
  WS_METHODS.subscribeServerConfig,
] as const;
const consentRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof consentTags)[number]
    > => !(consentTags as ReadonlyArray<string>).includes(tag),
  ),
);

/** A client of a server that asks for the consent, over a real settings file and database. */
const makeConsentClient = Effect.fn("test.makeConsentClient")(function* (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
) {
  const services = Layer.mergeAll(
    layerUnusedConfigRpcServices,
    Layer.mock(ExternalLauncher.ExternalLauncher)({
      resolveAvailableEditors: () => Effect.succeed([]),
      resolveSettledAvailableEditors: () => Effect.succeed([]),
      resolveFileManagerRevealKind: () => Effect.succeed("file-explorer"),
      resolveSettledFileManagerRevealKind: () => Effect.succeed("file-explorer"),
    }),
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed([]),
      streamChanges: Stream.never,
    }),
    Layer.mock(UsageLimitSources.UsageLimitSources)({ streamChanges: Stream.never }),
    Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
      resolveTargets: () => Effect.succeed([]),
      resolveSettledTargets: () => Effect.succeed([]),
    }),
    Layer.mock(DirectEndpoints.DirectEndpoints)({
      resolveAvailable: () => Effect.succeed([]),
      resolve: () => Effect.succeed([]),
    }),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
      scratchRoot: Effect.succeedNone,
      namedProjectsRoot: "/unused",
    }),
    Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
    Layer.mock(ServerEnvironment.ServerEnvironment)({
      getDescriptor: Effect.succeed({
        environmentId: EnvironmentId.make("consent-test"),
        label: "Consent test",
        platform: { os: "linux", arch: "x64" },
        serverVersion: "0.0.0",
        capabilities: { repositoryIdentity: false },
      }),
    }),
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({
      getDescriptor: () =>
        Effect.succeed({
          policy: "loopback-browser",
          bootstrapMethods: [],
          sessionMethods: ["browser-session-cookie"],
          sessionCookieName: "consent-test-session",
        }),
    }),
    WorkflowFilesConsentWrites.layer.pipe(
      Layer.provideMerge(WorkflowFilesConsent.layer),
      Layer.provide(ManagedPolicy.layerTest()),
    ),
  );
  return yield* RpcTest.makeClient(consentRpcs).pipe(
    Effect.provide(
      layerWsRpc(
        {
          sessionId: AuthSessionId.make("consent-test"),
          subject: "consent-test",
          method: "browser-session-cookie",
          scopes: [...scopes],
        },
        yield* ServerBrowser.ServerBrowser,
        () => Effect.void,
        { secretReferences: true },
      ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
    ),
  );
});

it.effect("only a session that may run commands on the server allows its workflow files", () =>
  Effect.gen(function* () {
    // Every other scope at once: what a narrower link, a linked environment or an outside
    // client may hold.
    const others = AuthEnvironmentScope.literals.filter(
      (scope) => scope !== AuthTerminalOperateScope,
    );
    assert.notInclude(mcpClientScopes("full-access"), AuthTerminalOperateScope);
    const limited = yield* makeConsentClient(others);
    const { digest } = yield* limited[WS_METHODS.workflowsReviewFiles]({});
    const refused = yield* Effect.all([
      limited[WS_METHODS.workflowsAllowFiles]({ digest: digest ?? "" }).pipe(Effect.flip),
      limited[WS_METHODS.workflowsStopFiles]({}).pipe(Effect.flip),
    ]);
    for (const error of refused) {
      assert.deepInclude(error, {
        _tag: "EnvironmentAuthorizationError",
        requiredScope: AuthTerminalOperateScope,
      });
    }
    assert.isFalse((yield* limited[WS_METHODS.workflowsReviewFiles]({})).isAllowed);
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("a settings write cannot turn workflow files on, and still turns them off", () =>
  Effect.gen(function* () {
    const client = yield* makeConsentClient(AuthEnvironmentScope.literals);
    const patch = (workflowsEnabled: boolean) =>
      client[WS_METHODS.serverUpdateSettings]({
        patch: { workflowsEnabled, defaultAutoPull: workflowsEnabled },
      });
    const read = client[WS_METHODS.serverGetSettings]({});

    const refused = yield* Effect.flip(patch(true));
    assert.match(refused.message, /Open workflow files/);
    assert.deepInclude(yield* read, { workflowsEnabled: false, defaultAutoPull: false });

    const { digest } = yield* client[WS_METHODS.workflowsReviewFiles]({});
    assert.isTrue((yield* client[WS_METHODS.workflowsAllowFiles]({ digest: digest! })).isAllowed);
    // Clients from before read the setting to know whether workflows run.
    assert.isTrue((yield* read).workflowsEnabled);
    assert.deepInclude(yield* patch(true), { workflowsEnabled: true, defaultAutoPull: true });
    const settings = yield* ServerSettings.ServerSettingsService;
    assert.isFalse((yield* settings.getSettings).workflowsEnabled);

    assert.deepInclude(yield* patch(false), { workflowsEnabled: false, defaultAutoPull: false });
    assert.isFalse((yield* client[WS_METHODS.workflowsReviewFiles]({})).isAllowed);
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("tells every client at once that workflow files may run, or not any more", () =>
  Effect.gen(function* () {
    const client = yield* makeConsentClient(AuthEnvironmentScope.literals);
    const seen: Array<boolean> = [];
    const { digest } = yield* client[WS_METHODS.workflowsReviewFiles]({});
    yield* client[WS_METHODS.subscribeServerConfig]({}).pipe(
      Stream.filterMap((event) =>
        event.type === "snapshot"
          ? Result.succeed(event.config.settings.workflowsEnabled)
          : event.type === "settingsUpdated"
            ? Result.succeed(event.payload.settings.workflowsEnabled)
            : Result.failVoid,
      ),
      Stream.changes,
      Stream.take(3),
      Stream.runForEach((isOn) => {
        seen.push(isOn);
        if (isOn) return client[WS_METHODS.workflowsStopFiles]({});
        return seen.length === 1
          ? client[WS_METHODS.workflowsAllowFiles]({ digest: digest! }).pipe(Effect.asVoid)
          : Effect.void;
      }),
    );
    assert.deepStrictEqual(seen, [false, true, false]);
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("says apart from its words that a question took another answer or was closed", () =>
  Effect.gen(function* () {
    const client = yield* makeWorkflowClient([AuthOrchestrationOperateScope], []);
    const refused = (name: string) =>
      client[WS_METHODS.workflowsAnswer]({ runId: "run-1", name, choice: "yes" }).pipe(Effect.flip);
    assert.deepInclude(yield* refused("answered"), {
      _tag: "WorkflowRequestError",
      message: Workflows.ANSWERED_ALREADY,
      isAnswered: true,
    });
    const closed = yield* refused("closed");
    assert.deepInclude(closed, { _tag: "WorkflowRequestError", isClosed: true });
    assert.notProperty(closed, "isAnswered");
    assert.notProperty(yield* refused("unknown"), "isClosed");
    const held = yield* refused("held");
    assert.deepInclude(held, { _tag: "WorkflowRequestError", isStuck: true });
    assert.include(held.message, "The question stays open");
    assert.notProperty(held, "isLoading");
    const soon = yield* refused("soon");
    assert.deepInclude(soon, { _tag: "WorkflowRequestError", isLoading: true });
    assert.notInclude(soon.message, "stop the run");
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("who asked about one pause of a run hears that it had moved on, and no other", () =>
  Effect.gen(function* () {
    const client = yield* makeWorkflowClient([AuthOrchestrationOperateScope], []);
    const at = { runId: "run-1", pausedAt: "2026-12-23T09:00:00.000Z" };
    const late = yield* Effect.all([
      client[WS_METHODS.workflowsResume](at).pipe(Effect.flip),
      client[WS_METHODS.workflowsCancel](at).pipe(Effect.flip),
    ]);
    assert.deepEqual(
      late.map((error) => error._tag),
      ["WorkflowMovedOnError", "WorkflowMovedOnError"],
    );
    // A client from before names no pause: its answer is the one it knows.
    assert.isUndefined(yield* client[WS_METHODS.workflowsResume]({ runId: "run-1" }));
    assert.isUndefined(yield* client[WS_METHODS.workflowsCancel]({ runId: "run-1" }));
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("who closes a step that is no longer in doubt hears that nothing was done", () =>
  Effect.gen(function* () {
    const client = yield* makeWorkflowClient([AuthOrchestrationOperateScope], []);
    const close = (step: string) =>
      client[WS_METHODS.workflowsSayStopped]({ runId: "run-1", step });
    assert.isUndefined(yield* close("in doubt"));
    assert.equal((yield* Effect.flip(close("closed")))._tag, "WorkflowMovedOnError");
    assert.equal((yield* Effect.flip(close("starting")))._tag, "WorkflowStepStartingError");
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("a step that may be done already is done again only for who was told so", () =>
  Effect.gen(function* () {
    const calls: Array<unknown> = [];
    const connect = makeWorkflowClient([AuthOrchestrationOperateScope], calls);
    const client = yield* connect;
    doubtful.pausedAt = "2026-12-23T09:00:00.000Z";
    const { runId, pausedAt } = doubtful;
    for (const _again of [1, 2]) {
      const input = { runId, pausedAt, isDoubtShown: false };
      const refused = yield* client[WS_METHODS.workflowsResume](input).pipe(Effect.flip);
      assert.deepInclude(refused, { _tag: "WorkflowDoubtError", pausedAt });
      yield* TestClock.adjust("1 minute");
    }

    // A client from before shows no doubt: it is told as it asks, in the words it can show.
    const askedBy = (from: typeof client) => from[WS_METHODS.workflowsResume]({ runId });
    const isTold = Effect.fnUntraced(function* (from: typeof client) {
      const told = yield* Effect.flip(askedBy(from));
      assert.strictEqual(told._tag, "WorkflowRequestError");
      assert.match(told.message, /may already be done.* To resume, ask again\.$/);
    });
    // A double click, or the same request sent again at once, is no second answer.
    yield* Effect.all([isTold(client), isTold(client)], { concurrency: "unbounded" });
    yield* TestClock.adjust("2 seconds");
    yield* isTold(client);
    yield* TestClock.adjust("3 seconds");
    // Another connection was told nothing: after a cut, or on a server started again.
    yield* isTold(yield* connect);
    assert.deepEqual(calls, []);
    yield* askedBy(client);
    const resumed = { resume: runId, pausedAt, isDoubtShown: true };
    assert.deepEqual(calls, [resumed]);

    // The run stops again: that is another doubt, told in its turn.
    doubtful.pausedAt = "2026-12-23T10:00:00.000Z";
    yield* TestClock.adjust("1 minute");
    yield* isTold(client);
    assert.deepEqual(calls, [resumed]);
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

const decodeBot = Schema.decodeUnknownEffect(BotDetails);
const deletedBotJson = {
  id: "arthur",
  name: "Arthur",
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "approval-required",
  skills: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  instructions: "",
  folder: "/unused/arthur",
};
const reviewTags = [
  WS_METHODS.automationsGetProposal,
  WS_METHODS.automationsApplyProposal,
  WS_METHODS.automationsKeepProposal,
  WS_METHODS.automationsRefuseProposal,
  WS_METHODS.automationsAskBot,
] as const;
const reviewRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof reviewTags)[number]
    > => !(reviewTags as ReadonlyArray<string>).includes(tag),
  ),
);

it.effect("only who may publish an automation decides on what a bot prepared", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const id = AutomationId.make("one");
    const called = (name: string) =>
      Effect.sync(() => void calls.push(name)).pipe(
        Effect.andThen(Effect.fail(new AutomationNotFoundError({ id }))),
      );
    const clientWith = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
      const services = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({}),
        Layer.mock(ProviderRegistry.ProviderRegistry)({}),
        Layer.mock(UsageLimitSources.UsageLimitSources)({}),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
        Layer.mock(DirectEndpoints.DirectEndpoints)({}),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({}),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
        Layer.mock(AutomationReview.AutomationReview)({
          get: (_input, mayRunCode) => called(`get:${mayRunCode}`),
          apply: (_input, mayRunCode) => called(`apply:${mayRunCode}`),
          keep: () => called("keep"),
          refuse: () => called("refuse"),
        }),
        Layer.mock(AutomationAskBot.AutomationAskBot)({
          ask: () =>
            Effect.sync(() => {
              calls.push("ask");
              return { threadId: ThreadId.make("thread") };
            }),
        }),
      );
      return yield* RpcTest.makeClient(reviewRpcs).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("review-test"),
              subject: "review-test",
              method: "browser-session-cookie",
              scopes: [...scopes],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
        ),
      );
    });
    const asked = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
      const client = yield* clientWith(scopes);
      const tagOf = <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(
          Effect.as("done"),
          Effect.catch((error) => Effect.succeed(error._tag)),
        );
      return [
        yield* tagOf(client[WS_METHODS.automationsGetProposal]({ id })),
        yield* tagOf(client[WS_METHODS.automationsApplyProposal]({ id, stamp: "s" })),
        yield* tagOf(client[WS_METHODS.automationsKeepProposal]({ id, stamp: "s" })),
        yield* tagOf(client[WS_METHODS.automationsRefuseProposal]({ id, stamp: "s" })),
        yield* tagOf(
          client[WS_METHODS.automationsAskBot]({ botId: BotId.make("hugo"), request: "Sort" }),
        ),
      ];
    });
    const refused = "EnvironmentAuthorizationError";
    const reached = "AutomationNotFoundError";
    assert.deepEqual(yield* asked([AuthOrchestrationReadScope]), [
      reached,
      refused,
      refused,
      refused,
      refused,
    ]);
    assert.deepEqual(calls.splice(0), ["get:false"]);
    assert.deepEqual(yield* asked([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]), [
      reached,
      reached,
      reached,
      reached,
      "done",
    ]);
    assert.deepEqual(calls, ["get:false", "apply:false", "keep", "refuse", "ask"]);
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

const botSecretsTags = [
  WS_METHODS.botSecretsSubscribe,
  WS_METHODS.botSecretsCreate,
  WS_METHODS.botSecretsUpdate,
  WS_METHODS.botSecretsDelete,
] as const;
const botSecretsRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof botSecretsTags)[number]
    > => !(botSecretsTags as ReadonlyArray<string>).includes(tag),
  ),
);

it.effect("lets only who manages providers change a bot's key, and only the owner list them", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const gone = (name: string) =>
      Effect.andThen(
        Effect.sync(() => calls.push(name)),
        Effect.fail(new BotSecretNotFoundError()),
      );
    const reached = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
      const services = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({}),
        Layer.mock(ProviderRegistry.ProviderRegistry)({}),
        Layer.mock(UsageLimitSources.UsageLimitSources)({}),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
        Layer.mock(DirectEndpoints.DirectEndpoints)({}),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({}),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
        Layer.mock(BotSecrets.BotSecrets)({
          list: Stream.sync(() => {
            calls.push("list");
            return { _tag: "ready" as const, secrets: [] };
          }),
          create: () =>
            Effect.andThen(
              Effect.sync(() => calls.push("create")),
              Effect.fail(new BotSecretNameInvalidError()),
            ),
          update: () => gone("update"),
          remove: () => gone("remove"),
        }),
      );
      const client = yield* RpcTest.makeClient(botSecretsRpcs).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("bot-secrets-test"),
              subject: "bot-secrets-test",
              method: "browser-session-cookie",
              scopes: [...scopes],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
        ),
      );
      const id = BotSecretId.make("made-up");
      const access = { type: "none" } as const;
      const value = Redacted.make("made-up-value-0001");
      const tagOf = <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
        Effect.match(call, { onFailure: (error) => error._tag, onSuccess: () => "done" });
      return [
        yield* tagOf(Stream.runHead(client[WS_METHODS.botSecretsSubscribe]({}))),
        yield* tagOf(
          client[WS_METHODS.botSecretsCreate]({ name: "", description: "", access, value }),
        ),
        yield* tagOf(
          client[WS_METHODS.botSecretsUpdate]({ id, version: 1, confirmedRemoving: [] }),
        ),
        yield* tagOf(client[WS_METHODS.botSecretsDelete]({ id, version: 1 })),
      ];
    });
    const refused = "EnvironmentAuthorizationError";
    assert.deepEqual(yield* reached([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]), [
      refused,
      refused,
      refused,
      refused,
    ]);
    assert.deepEqual(calls, []);
    assert.deepEqual(yield* reached([AuthSettingsWriteScope]), ["done", refused, refused, refused]);
    assert.deepEqual(calls.splice(0), ["list"]);
    assert.deepEqual(yield* reached([AuthProvidersManageScope]), [
      refused,
      "BotSecretNameInvalidError",
      "BotSecretNotFoundError",
      "BotSecretNotFoundError",
    ]);
    assert.deepEqual(calls, ["create", "update", "remove"]);
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

const botsDeleteTags = [WS_METHODS.botsDelete] as const;
const botsDeleteRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof botsDeleteTags)[number]
    > => !(botsDeleteTags as ReadonlyArray<string>).includes(tag),
  ),
);

it.effect.each([
  { case: "deletes the bot's automations and proposals after the bot", automationsFail: false },
  { case: "still deletes the bot when its automations cannot be deleted", automationsFail: true },
])("botsDelete $case", ({ automationsFail }) =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const scopes = [AuthSettingsWriteScope];
    const sql = yield* SqlClient.SqlClient;
    const services = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
      Layer.mock(Bots.Bots)({
        skillDraftThread: () => Effect.succeed(null),
        get: (id) =>
          id === "arthur"
            ? decodeBot(deletedBotJson).pipe(Effect.orDie)
            : Effect.fail(new BotNotFoundError({ id })),
        remove: (id) =>
          id === "arthur"
            ? Effect.sync(() => void calls.push(`remove:${id}`))
            : Effect.fail(new BotNotFoundError({ id })),
      }),
      Layer.mock(AutomationRuns.AutomationRuns)({
        stopForBot: (id, name) => Effect.sync(() => void calls.push(`stopForBot:${id}:${name}`)),
      }),
      Layer.mock(AutomationReview.AutomationReview)({
        forgetBot: (id) => Effect.sync(() => void calls.push(`forgetBot:${id}`)),
      }),
      Layer.mock(ScheduledTasks.ScheduledTaskService)({
        deleteForBot: (id) =>
          Effect.sync(() => void calls.push(`deleteForBot:${id}`)).pipe(
            Effect.andThen(
              automationsFail
                ? Effect.fail(new ScheduledTaskError({ message: "disk full" }))
                : Effect.void,
            ),
          ),
      }),
      Layer.succeed(SqlClient.SqlClient, sql),
    );
    const client = yield* RpcTest.makeClient(botsDeleteRpcs).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("bots-delete-test"),
            subject: "bots-delete-test",
            method: "browser-session-cookie",
            scopes,
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
      ),
    );

    yield* client[WS_METHODS.botsDelete]({ id: BotId.make("arthur") });
    // A bot that cannot be removed keeps its automations.
    const missing = yield* client[WS_METHODS.botsDelete]({ id: BotId.make("camille") }).pipe(
      Effect.flip,
    );
    assert.equal(missing._tag, "BotNotFoundError");
    // Its automation threads stop before it goes, and say who was deleted.
    assert.deepEqual(calls, [
      "stopForBot:arthur:Arthur",
      "remove:arthur",
      "forgetBot:arthur",
      "deleteForBot:arthur",
    ]);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(layerWorkflowRpcTest, Layer.fresh(SqlitePersistence.layerMemory)),
    ),
    Effect.scoped,
  ),
);

const omittableShellTags = [
  ORCHESTRATION_V2_WS_METHODS.getThreadFamily,
  ORCHESTRATION_V2_WS_METHODS.getWorktreeThreadIds,
] as const;
const omittableShellRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof omittableShellTags)[number]
    > => !(omittableShellTags as ReadonlyArray<string>).includes(tag),
  ),
);
const omittableShellStores = Layer.mergeAll(
  EventStore.layer,
  OrchestrationEventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
).pipe(Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)));
const decodeWireThreadFamily = Schema.decodeUnknownEffect(
  Schema.toCodecJson(OrchestrationV2ThreadFamily),
);
const decodeWireWorktreeThreadIds = Schema.decodeUnknownEffect(
  Schema.toCodecJson(OrchestrationV2WorktreeThreadIds),
);

const seedOmittableShellThread = Effect.fn("test.seedOmittableShellThread")(function* (input: {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly instanceId: ProviderInstanceId;
  readonly parentThreadId?: ThreadId | null;
  readonly rootThreadId?: ThreadId;
  readonly worktreePath?: string | null;
  readonly archived?: boolean;
  readonly deleted?: boolean;
}) {
  const sink = yield* EventSink.EventSinkV2;
  const now = DateTime.makeUnsafe("2026-10-23T00:00:00.000Z");
  const parentThreadId = input.parentThreadId ?? null;
  const baseThread: OrchestrationV2AppThread = {
    createdBy: "user",
    creationSource: "web",
    id: input.id,
    projectId: input.projectId,
    title: `Thread ${input.id}`,
    providerInstanceId: input.instanceId,
    modelSelection: { instanceId: input.instanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: input.worktreePath ?? null,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId,
      relationshipToParent: parentThreadId === null ? null : "subagent",
      rootThreadId: input.rootThreadId ?? input.id,
    },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
  };
  const events: Array<OrchestrationV2DomainEvent> = [
    {
      id: EventId.make(`${input.id}:created`),
      type: "thread.created",
      threadId: input.id,
      occurredAt: now,
      payload: baseThread,
    },
  ];
  if (input.archived === true) {
    events.push({
      id: EventId.make(`${input.id}:archived`),
      type: "thread.archived",
      threadId: input.id,
      occurredAt: now,
      payload: { ...baseThread, archivedAt: now },
    });
  }
  if (input.deleted === true) {
    events.push({
      id: EventId.make(`${input.id}:deleted`),
      type: "thread.deleted",
      threadId: input.id,
      occurredAt: now,
      payload: { ...baseThread, deletedAt: now },
    });
  }
  yield* sink.write({ events });
});

// Serves the omittable-shell RPCs through RpcServer JSON wire serialization against real SQLite stores.
const makeOmittableShellWireCaller = Effect.fn("test.makeOmittableShellWireCaller")(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;
  const scopes = [AuthOrchestrationReadScope];
  const services = Layer.mergeAll(
    layerUnusedConfigRpcServices,
    Layer.fresh(layerConfigSources),
    Layer.mock(ExternalLauncher.ExternalLauncher)({}),
    Layer.mock(ProviderRegistry.ProviderRegistry)({}),
    Layer.mock(UsageLimitSources.UsageLimitSources)({}),
    Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
    Layer.mock(DirectEndpoints.DirectEndpoints)({}),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
    Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
    Layer.mock(ServerEnvironment.ServerEnvironment)({}),
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      readShellSnapshot: (options) => {
        const projectionError = (cause: unknown) =>
          new Orchestrator.OrchestratorProjectionError({
            threadId: ThreadId.make("thread:shell"),
            cause,
          });
        return projections
          .readShellSnapshot(options)
          .pipe(Effect.mapError(projectionError), Effect.map(Effect.mapError(projectionError)));
      },
    }),
    Layer.succeed(OrchestrationEventStore.OrchestrationEventStore, applicationEvents),
    Layer.succeed(SqlClient.SqlClient, sql),
  );
  const responses = yield* Queue.unbounded<RpcMessage.FromServerEncoded>();
  const receive = yield* Deferred.make<Parameters<RpcServer.Protocol["Service"]["run"]>[0]>();
  const protocol = yield* RpcServer.Protocol.make((write) =>
    Effect.gen(function* () {
      yield* Deferred.succeed(receive, write);
      const serialization = yield* RpcSerialization.RpcSerialization;
      return {
        disconnects: yield* Queue.unbounded<number>(),
        send: (_clientId, response) => Queue.offer(responses, response),
        end: () => Effect.void,
        clientIds: Effect.succeed(new Set([0])),
        initialMessage: Effect.succeedNone,
        supportsAck: true,
        supportsTransferables: false,
        supportsSpanPropagation: false,
        supportsNotifications: true,
        codecFor: serialization.codecFor,
      };
    }),
  ).pipe(Effect.provide(RpcSerialization.layerJson));

  yield* RpcServer.make(omittableShellRpcs, WS_RPC_SERVER_OPTIONS).pipe(
    Effect.provide(
      layerWsRpc(
        {
          sessionId: AuthSessionId.make("omittable-shell-test"),
          subject: "omittable-shell-test",
          method: "browser-session-cookie",
          scopes,
        },
        yield* ServerBrowser.ServerBrowser,
        () => Effect.void,
        { secretReferences: true },
      ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
    ),
    Effect.provideService(RpcServer.Protocol, protocol),
    Effect.forkScoped,
  );

  const write = yield* Deferred.await(receive);
  let nextRequestId = 1;
  return Effect.fn("test.callOmittableShellWire")(function* (
    tag: (typeof omittableShellTags)[number],
    payload: unknown,
  ) {
    const id = String(nextRequestId++);
    yield* write(0, { _tag: "Request", id, tag, payload, headers: [] });
    const response = yield* Queue.take(responses);
    assert.strictEqual(response._tag, "Exit");
    if (response._tag !== "Exit") throw new Error(`Unexpected RPC response: ${response._tag}`);
    assert.strictEqual(response.exit._tag, "Success");
    if (response.exit._tag !== "Success") {
      throw new Error(`RPC ${tag} failed: ${JSON.stringify(response.exit)}`);
    }
    return response.exit.value;
  });
});

const layerOmittableShellTest = Layer.mergeAll(
  EventSink.layer.pipe(Layer.provideMerge(Layer.fresh(omittableShellStores))),
  Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
  Layer.mock(ServerBrowser.ServerBrowser)({}),
);

it.effect(
  "getThreadFamily with compactShell and compactIds encodes active family threads compactly and excludes archived ones",
  () =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("project:family-compact");
      const instanceId = ProviderInstanceId.make("codex-family-instance");
      const rootId = ThreadId.make("thread:family-root");
      const activeChildId = ThreadId.make("thread:family-active-child");
      const archivedChildId = ThreadId.make("thread:family-archived-child");
      const unrelatedId = ThreadId.make("thread:unrelated-root");

      yield* seedOmittableShellThread({ id: rootId, projectId, instanceId });
      yield* seedOmittableShellThread({
        id: activeChildId,
        projectId,
        instanceId,
        parentThreadId: rootId,
        rootThreadId: rootId,
      });
      yield* seedOmittableShellThread({
        id: archivedChildId,
        projectId,
        instanceId,
        parentThreadId: rootId,
        rootThreadId: rootId,
        archived: true,
      });
      yield* seedOmittableShellThread({ id: unrelatedId, projectId, instanceId });

      const call = yield* makeOmittableShellWireCaller();
      const plainWire = (yield* call(ORCHESTRATION_V2_WS_METHODS.getThreadFamily, {
        threadId: rootId,
      })) as Record<string, unknown>;
      const compactWire = (yield* call(ORCHESTRATION_V2_WS_METHODS.getThreadFamily, {
        threadId: activeChildId,
        compactShell: true,
        compactIds: true,
      })) as Record<string, unknown>;

      assert.isUndefined(plainWire.compactShell);
      assert.isUndefined(plainWire.ids);
      assert.strictEqual(compactWire.compactShell, true);
      assert.isTrue(Array.isArray(compactWire.ids));
      const ids = compactWire.ids as ReadonlyArray<string>;
      assert.isTrue(ids.includes(projectId));
      assert.isTrue(ids.includes(rootId));
      assert.isTrue(ids.includes(instanceId));
      assert.isTrue(ids.includes("gpt-5.4"));
      const compactRows = compactWire.threads as ReadonlyArray<Record<string, unknown>>;
      assert.strictEqual(compactRows.length, 2);
      for (const row of compactRows) {
        assert.isFalse("runtimeMode" in row);
        assert.isFalse("interactionMode" in row);
        assert.isFalse("providerInstanceId" in row);
        assert.isFalse("archivedAt" in row);
        assert.strictEqual(typeof row.projectId, "number");
      }
      assert.isBelow(JSON.stringify(compactWire).length, JSON.stringify(plainWire).length);

      const plainDecoded = yield* decodeWireThreadFamily(plainWire);
      const compactDecoded = yield* decodeWireThreadFamily(compactWire);
      assert.deepEqual(compactDecoded, plainDecoded);
      assert.deepEqual(
        compactDecoded.threads.map((thread) => thread.id).toSorted(),
        [activeChildId, rootId].toSorted(),
      );
    }).pipe(Effect.provide(Layer.fresh(layerOmittableShellTest)), Effect.scoped),
);

it.effect("getWorktreeThreadIds returns both active and archived threads owning a worktree", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("project:worktree-owners");
    const instanceId = ProviderInstanceId.make("codex-worktree-instance");
    const sharedWorktree = "/worktrees/shared-feature";
    const archivedOnlyWorktree = "/worktrees/archived-only";
    const activeOwnerId = ThreadId.make("thread:worktree-active");
    const archivedOwnerId = ThreadId.make("thread:worktree-archived");
    const archivedOnlyOwnerId = ThreadId.make("thread:worktree-archived-only");
    const deletedThreadId = ThreadId.make("thread:worktree-deleted");
    const otherWorktreeId = ThreadId.make("thread:worktree-other");

    yield* seedOmittableShellThread({
      id: activeOwnerId,
      projectId,
      instanceId,
      worktreePath: sharedWorktree,
    });
    yield* seedOmittableShellThread({
      id: archivedOwnerId,
      projectId,
      instanceId,
      worktreePath: sharedWorktree,
      archived: true,
    });
    yield* seedOmittableShellThread({
      id: archivedOnlyOwnerId,
      projectId,
      instanceId,
      worktreePath: archivedOnlyWorktree,
      archived: true,
    });
    yield* seedOmittableShellThread({
      id: deletedThreadId,
      projectId,
      instanceId,
      worktreePath: sharedWorktree,
      deleted: true,
    });
    yield* seedOmittableShellThread({
      id: otherWorktreeId,
      projectId,
      instanceId,
      worktreePath: "/worktrees/other",
    });

    const call = yield* makeOmittableShellWireCaller();
    const sharedResult = yield* decodeWireWorktreeThreadIds(
      yield* call(ORCHESTRATION_V2_WS_METHODS.getWorktreeThreadIds, {
        worktreePath: sharedWorktree,
      }),
    );
    assert.deepEqual(
      sharedResult.threadIds.toSorted(),
      [activeOwnerId, archivedOwnerId].toSorted(),
    );

    const archivedOnlyResult = yield* decodeWireWorktreeThreadIds(
      yield* call(ORCHESTRATION_V2_WS_METHODS.getWorktreeThreadIds, {
        worktreePath: archivedOnlyWorktree,
      }),
    );
    assert.deepEqual(archivedOnlyResult.threadIds, [archivedOnlyOwnerId]);
  }).pipe(Effect.provide(Layer.fresh(layerOmittableShellTest)), Effect.scoped),
);

const launchThreadTags = [ORCHESTRATION_V2_WS_METHODS.launchThread] as const;
const launchThreadRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof launchThreadTags)[number]
    > => !(launchThreadTags as ReadonlyArray<string>).includes(tag),
  ),
);

const haikuModels: ServerProvider["models"] = [
  {
    slug: "claude-haiku-5-5",
    name: "Haiku",
    isCustom: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: [{ id: "low", label: "Low" }],
        },
      ],
    },
  },
];

const botLaunchProjectId = ProjectId.make("project:bot-launch");
const botLaunchClaude = ProviderInstanceId.make("claude");
const botLaunchProvider = {
  instanceId: botLaunchClaude,
  driver: ProviderDriverKind.make("claudeAgent"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-10T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: haikuModels,
} as const satisfies ServerProvider;

const botLaunchTime = DateTime.makeUnsafe("2026-12-10T00:00:00.000Z");

const botLaunchProjection: OrchestrationV2ThreadProjection = {
  thread: {
    id: ThreadId.make("thread:bot-launch"),
    projectId: botLaunchProjectId,
    title: "Fix the signup form",
    providerInstanceId: botLaunchClaude,
    modelSelection: { instanceId: botLaunchClaude, model: "claude-haiku-5-5" },
    runtimeMode: "auto-accept-edits",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make("thread:bot-launch"),
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    createdAt: botLaunchTime,
    updatedAt: botLaunchTime,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
  },
  runs: [],
  attempts: [],
  nodes: [],
  messages: [],
  turnItems: [],
  visibleTurnItems: [],
  checkpointScopes: [],
  checkpoints: [],
  plans: [],
  subagents: [],
  runtimeRequests: [],
  contextHandoffs: [],
  contextTransfers: [],
  providerSessions: [],
  providerThreads: [],
  providerTurns: [],
  updatedAt: botLaunchTime,
};

const arthur = {
  id: BotId.make("arthur"),
  name: "Arthur",
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: { instanceId: botLaunchClaude, model: "claude-haiku-5-5" },
  effort: "low",
  permissions: "auto-accept-edits",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} as const satisfies Bot;

/** Sends one bot launch through the RPC server and returns once it has answered. */
const launchAsBot = (options: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly launch: ThreadLaunchService.ThreadLaunchService["Service"]["launch"];
  readonly addedProjects: Array<readonly [string, string]>;
}) =>
  Effect.gen(function* () {
    const projectId = botLaunchProjectId;
    const scopes = [AuthOrchestrationOperateScope];
    const services = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.fresh(layerConfigSources),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
      Layer.mock(ServerRuntimeStartup.ServerRuntimeStartup)({
        enqueueCommand: (effect) => effect,
      }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.succeed(options.providers),
      }),
      Layer.mock(Bots.Bots)({
        skillDraftThread: () => Effect.succeed(null),
        get: (id) => Effect.succeed({ ...arthur, id, instructions: "", folder: "/bots/arthur" }),
        update: (input) =>
          Effect.sync(() => {
            options.addedProjects.push(
              ...(input.addProjects ?? []).map((added) => [input.id, added] as const),
            );
            return { ...arthur, id: input.id, projects: input.addProjects ?? [] };
          }),
      }),
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({
        resolveClientWorkspaceStrategy: (input) => Effect.succeed(input.workspaceStrategy),
        checkWorktreeBase: () => Effect.void,
        launch: options.launch,
      }),
    );
    const responses = yield* Queue.unbounded<RpcMessage.FromServerEncoded>();
    const receive = yield* Deferred.make<Parameters<RpcServer.Protocol["Service"]["run"]>[0]>();
    const protocol = yield* RpcServer.Protocol.make((write) =>
      Effect.gen(function* () {
        yield* Deferred.succeed(receive, write);
        const serialization = yield* RpcSerialization.RpcSerialization;
        return {
          disconnects: yield* Queue.unbounded<number>(),
          send: (_clientId, response) => Queue.offer(responses, response),
          end: () => Effect.void,
          clientIds: Effect.succeed(new Set([0])),
          initialMessage: Effect.succeedNone,
          supportsAck: true,
          supportsTransferables: false,
          supportsSpanPropagation: false,
          supportsNotifications: true,
          codecFor: serialization.codecFor,
        };
      }),
    ).pipe(Effect.provide(RpcSerialization.layerJson));
    yield* RpcServer.make(launchThreadRpcs, WS_RPC_SERVER_OPTIONS).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("bot-launch-test"),
            subject: "bot-launch-test",
            method: "browser-session-cookie",
            scopes,
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
      ),
      Effect.provideService(RpcServer.Protocol, protocol),
      Effect.forkScoped,
    );
    const write = yield* Deferred.await(receive);
    yield* write(0, {
      _tag: "Request",
      id: "1",
      tag: ORCHESTRATION_V2_WS_METHODS.launchThread,
      payload: {
        commandId: "command:bot-launch",
        projectId,
        title: "Fix the signup form",
        modelSelection: { instanceId: "codex", model: "gpt-5.5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        workspaceStrategy: { type: "root", branch: "main" },
        botId: "arthur",
      },
      headers: [],
    });
    let response = yield* Queue.take(responses);
    while (response._tag !== "Exit") response = yield* Queue.take(responses);
  }).pipe(Effect.provide(Layer.fresh(layerOmittableShellTest)), Effect.scoped);

it.effect("launches a bot's task on the bot's model and permissions, in a new worktree", () =>
  Effect.gen(function* () {
    const launched = yield* Deferred.make<ThreadLaunchService.ThreadLaunchInput>();
    const addedProjects: Array<readonly [string, string]> = [];
    yield* launchAsBot({
      providers: [botLaunchProvider],
      addedProjects,
      launch: (input) =>
        Deferred.succeed(launched, input).pipe(
          Effect.as({
            threadId: botLaunchProjection.thread.id,
            projection: botLaunchProjection,
            resumed: false,
          }),
        ),
    });

    const input = yield* Deferred.await(launched);
    assert.deepStrictEqual(input.modelSelection, {
      instanceId: botLaunchClaude,
      model: "claude-haiku-5-5",
      options: [{ id: "effort", value: "low" }],
    });
    assert.strictEqual(input.runtimeMode, "auto-accept-edits");
    assert.deepStrictEqual(input.workspaceStrategy, { type: "worktree", baseRef: "main" });
    assert.strictEqual(input.botId, "arthur");
    // The task started, so the bot now works on the project.
    assert.deepStrictEqual(addedProjects, [["arthur", botLaunchProjectId]]);
  }),
);

it.effect("adds nothing to the bot's projects when the launch is refused or fails", () =>
  Effect.gen(function* () {
    const refused: Array<readonly [string, string]> = [];
    yield* launchAsBot({
      providers: [],
      addedProjects: refused,
      launch: () => Effect.die("a refused bot never reaches the launch"),
    });
    assert.deepStrictEqual(refused, []);

    const failed: Array<readonly [string, string]> = [];
    yield* launchAsBot({
      providers: [botLaunchProvider],
      addedProjects: failed,
      launch: (input) =>
        Effect.fail(
          new ThreadLaunchService.ThreadLaunchError({
            operation: "create-thread",
            commandId: input.commandId,
            projectId: input.projectId,
            cause: "stopped by the test",
          }),
        ),
    });
    assert.deepStrictEqual(failed, []);
  }),
);

const serverConfigEventJsonCodec = Schema.toCodecJson(ServerConfigStreamEvent);
const encodeServerConfigEventJson = Schema.encodeSync(serverConfigEventJsonCodec);
const decodeServerConfigEventJson = Schema.decodeUnknownSync(serverConfigEventJsonCodec);
const serverSettingsUpdateResultJsonCodec = Schema.toCodecJson(ServerSettingsUpdateResult);
const encodeServerSettingsUpdateResultJson = Schema.encodeSync(serverSettingsUpdateResultJsonCodec);
const decodeServerSettingsUpdateResultJson = Schema.decodeUnknownSync(
  serverSettingsUpdateResultJsonCodec,
);

const compactConfigTags = [
  WS_METHODS.subscribeServerConfig,
  WS_METHODS.serverUpdateSettings,
  WS_METHODS.serverUpsertKeybinding,
  WS_METHODS.serverRemoveKeybinding,
] as const;
const compactConfigRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof compactConfigTags)[number]
    > => !(compactConfigTags as ReadonlyArray<string>).includes(tag),
  ),
);
type CompactConfigRpcError = Rpc.ErrorExit<RpcGroup.Rpcs<typeof compactConfigRpcs>>;

const makeCompactConfigResponseHandler =
  (
    streamQueues: ReadonlyMap<
      RpcMessage.RequestId,
      Queue.Queue<ServerConfigStreamEvent, CompactConfigRpcError>
    >,
    unaryReplies: Queue.Queue<readonly [string, unknown], CompactConfigRpcError>,
  ) =>
  (
    response: RpcMessage.FromServer<RpcGroup.Rpcs<typeof compactConfigRpcs>>,
  ): Effect.Effect<void> => {
    if (response._tag === "Chunk") {
      const target = streamQueues.get(response.requestId);
      return target
        ? Effect.forEach(
            response.values,
            (event) => Queue.offer(target, event as ServerConfigStreamEvent),
            { discard: true },
          )
        : Effect.void;
    }
    if (response._tag === "Exit") {
      const streamTarget = streamQueues.get(response.requestId);
      if (streamTarget) {
        return response.exit._tag === "Failure"
          ? Queue.failCause(streamTarget, response.exit.cause).pipe(Effect.asVoid)
          : Queue.failCause(
              streamTarget,
              Cause.die(`Subscription ${String(response.requestId)} ended unexpectedly`),
            ).pipe(Effect.asVoid);
      }
      return response.exit._tag === "Success"
        ? Queue.offer(unaryReplies, [String(response.requestId), response.exit.value]).pipe(
            Effect.asVoid,
          )
        : Queue.failCause(unaryReplies, response.exit.cause).pipe(Effect.asVoid);
    }
    if (response._tag === "Defect") {
      const cause = Cause.die(response.defect);
      return Effect.forEach(streamQueues.values(), (queue) => Queue.failCause(queue, cause), {
        discard: true,
      }).pipe(Effect.andThen(Queue.failCause(unaryReplies, cause)), Effect.asVoid);
    }
    return Effect.void;
  };

it.effect(
  "compact ServerConfig cuts bootstrap and settings-edit RX bytes while keeping exact parity with legacy clients",
  () =>
    Effect.gen(function* () {
      const keybindings = yield* Keybindings.Keybindings;
      yield* keybindings.syncDefaultKeybindingsOnStartup;

      const claudeOptions: ReadonlyArray<ProviderOptionDescriptor> = [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          currentValue: "high",
          description: "Controls reasoning depth and response latency.",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High", isDefault: true },
            { id: "max", label: "Max" },
          ],
        },
        {
          id: "fastMode",
          label: "Fast mode",
          type: "boolean",
          currentValue: false,
          description: "Use lower-latency routing when available.",
        },
        {
          id: "contextWindow",
          label: "Context window",
          type: "select",
          currentValue: "200k",
          options: [
            { id: "200k", label: "200K", isDefault: true },
            { id: "1m", label: "1M" },
          ],
        },
      ];
      const codexOptions: ReadonlyArray<ProviderOptionDescriptor> = [
        {
          id: "reasoningEffort",
          label: "Reasoning effort",
          type: "select",
          currentValue: "medium",
          description: "Controls Codex reasoning token budget.",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
            { id: "xhigh", label: "Extra high" },
          ],
        },
        {
          id: "serviceTier",
          label: "Service tier",
          type: "select",
          currentValue: "default",
          options: [
            { id: "default", label: "Default", isDefault: true },
            { id: "fast", label: "Fast" },
          ],
        },
      ];
      const antigravityOptions: ReadonlyArray<ProviderOptionDescriptor> = [
        {
          id: "thought_level",
          label: "Thinking level",
          type: "select",
          currentValue: "medium",
          description: "Controls thinking budget for Antigravity models.",
          options: [
            { id: "minimal", label: "Minimal" },
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
        },
      ];

      const makeProvider = (
        instanceId: string,
        driver: string,
        count: number,
        optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>,
        checkedAt = "2026-11-01T00:00:00.000Z",
      ): ServerProvider => ({
        instanceId: ProviderInstanceId.make(instanceId),
        driver: ProviderDriverKind.make(driver),
        enabled: true,
        installed: true,
        version: "1.0.0",
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt,
        models: Array.from({ length: count }, (_, index) => ({
          slug: `${driver}-model-${index}`,
          name: `${driver} Model ${index}`,
          isCustom: false,
          capabilities: { optionDescriptors },
        })),
        slashCommands: [],
        skills: [],
      });

      const initialProviders: ReadonlyArray<ServerProvider> = [
        makeProvider("claudeAgent", "claudeAgent", 10, claudeOptions),
        makeProvider("codex", "codex", 8, codexOptions),
        makeProvider("antigravity", "antigravity", 8, antigravityOptions),
      ];
      let currentProviders = initialProviders;
      const providerChanges = yield* PubSub.unbounded<ReadonlyArray<ServerProvider>>();
      const providerSubscribed = yield* Queue.unbounded<void>();
      const providerPulled = yield* Queue.unbounded<void>();
      const legacyEvents = yield* Queue.unbounded<ServerConfigStreamEvent, CompactConfigRpcError>();
      const compactEvents = yield* Queue.unbounded<
        ServerConfigStreamEvent,
        CompactConfigRpcError
      >();
      const unaryReplies = yield* Queue.unbounded<
        readonly [string, unknown],
        CompactConfigRpcError
      >();
      const legacyRequestId = RpcMessage.RequestId("legacy-config");
      const compactRequestId = RpcMessage.RequestId("compact-config");
      const streamQueues = new Map([
        [legacyRequestId, legacyEvents],
        [compactRequestId, compactEvents],
      ]);
      const scopes = [AuthOrchestrationReadScope, AuthSettingsWriteScope];
      const services = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({
          resolveAvailableEditors: () => Effect.succeed([]),
          resolveSettledAvailableEditors: () => Effect.succeed([]),
          resolveFileManagerRevealKind: () => Effect.undefined,
          resolveSettledFileManagerRevealKind: () => Effect.undefined,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.sync(() => currentProviders),
          streamChanges: Stream.unwrap(
            PubSub.subscribe(providerChanges).pipe(
              Effect.tap(() => Queue.offer(providerSubscribed, undefined)),
              Effect.map((subscription) =>
                Stream.fromSubscription(subscription).pipe(
                  Stream.tap(() => Queue.offer(providerPulled, undefined)),
                ),
              ),
            ),
          ),
        }),
        Layer.mock(UsageLimitSources.UsageLimitSources)({ streamChanges: Stream.make([]) }),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
          resolveTargets: () => Effect.succeed([]),
          resolveSettledTargets: () => Effect.succeed([]),
        }),
        Layer.mock(DirectEndpoints.DirectEndpoints)({
          resolve: () => Effect.succeed([]),
          resolveAvailable: () => Effect.succeed([]),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          scratchRoot: Effect.succeedNone,
          namedProjectsRoot: process.cwd(),
        }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId: EnvironmentId.make("compact-config-test"),
            label: "Compact Config Test",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "1.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          getDescriptor: () =>
            Effect.succeed({
              policy: "loopback-browser",
              bootstrapMethods: [],
              sessionMethods: ["browser-session-cookie"],
              sessionCookieName: "compact-config-session",
            }),
        }),
      );
      const server = yield* RpcServer.makeNoSerialization(compactConfigRpcs, {
        ...WS_RPC_SERVER_OPTIONS,
        onFromServer: makeCompactConfigResponseHandler(streamQueues, unaryReplies),
      }).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("compact-test"),
              subject: "compact-test",
              method: "browser-session-cookie",
              scopes,
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
        ),
      );

      yield* server.write(0, {
        _tag: "Request",
        id: legacyRequestId,
        tag: WS_METHODS.subscribeServerConfig,
        payload: {},
        headers: Headers.empty,
      });
      yield* server.write(0, {
        _tag: "Request",
        id: compactRequestId,
        tag: WS_METHODS.subscribeServerConfig,
        payload: {
          keybindingsOverridesOnly: true,
          keybindingsDefaultsDigest: KEYBINDINGS_DEFAULTS_DIGEST,
          modelCapabilityProfiles: true,
          sparseSettings: true,
          settingsDefaultsDigest: SERVER_SETTINGS_DEFAULTS_DIGEST,
          providerStatusDeltas: true,
        },
        headers: Headers.empty,
      });

      const legacyBootstrap = yield* Queue.take(legacyEvents);
      const compactBootstrap = yield* Queue.take(compactEvents);
      assert.equal(legacyBootstrap.type, "snapshot");
      assert.equal(compactBootstrap.type, "compactSnapshot");
      if (legacyBootstrap.type !== "snapshot" || compactBootstrap.type !== "compactSnapshot") {
        return yield* Effect.die("Missing initial bootstrap snapshots");
      }

      const legacyBootstrapWire = JSON.stringify(encodeServerConfigEventJson(legacyBootstrap));
      const compactBootstrapWire = JSON.stringify(encodeServerConfigEventJson(compactBootstrap));
      const decodedCompactBootstrap = decodeServerConfigEventJson(JSON.parse(compactBootstrapWire));
      assert.equal(decodedCompactBootstrap.type, "compactSnapshot");
      if (decodedCompactBootstrap.type !== "compactSnapshot") {
        return yield* Effect.die("Expected compactSnapshot after wire round-trip");
      }
      assert.deepEqual(decodedCompactBootstrap.config.keybindings, []);
      assert.equal(decodedCompactBootstrap.config.keybindingsOverridesOnly, true);
      assert.equal(
        Object.keys(decodedCompactBootstrap.config.modelCapabilityProfiles ?? {}).length,
        3,
      );
      assert.isDefined(decodedCompactBootstrap.config.sparseSettings);
      assert.equal(decodedCompactBootstrap.config.sparseSettings?.idleCompaction, "onReturn");
      assert.isAtMost(Object.keys(decodedCompactBootstrap.config.sparseSettings ?? {}).length, 3);

      const expandedBootstrap = {
        ...expandCompactServerConfig(decodedCompactBootstrap.config),
        keybindings: mergeWithDefaultKeybindings(decodedCompactBootstrap.config.keybindings),
      };
      const { serverTime: _expandedServerTime, ...expandedWithoutTime } = expandedBootstrap;
      const { serverTime: _legacyServerTime, ...legacyWithoutTime } = legacyBootstrap.config;
      assert.deepEqual(expandedWithoutTime, legacyWithoutTime);
      assert.isAtMost(
        Buffer.byteLength(compactBootstrapWire),
        Buffer.byteLength(legacyBootstrapWire) * 0.3,
      );

      yield* server.write(0, { _tag: "Ack", requestId: legacyRequestId });
      yield* server.write(0, { _tag: "Ack", requestId: compactRequestId });

      yield* server.write(0, {
        _tag: "Request",
        id: RpcMessage.RequestId("update-legacy"),
        tag: WS_METHODS.serverUpdateSettings,
        payload: { patch: { defaultAutoPull: true } },
        headers: Headers.empty,
      });
      const [, legacyReplyValue] = yield* Queue.take(unaryReplies);
      const legacySettingsEvent = yield* Queue.take(legacyEvents);
      const compactSettingsEvent = yield* Queue.take(compactEvents);
      yield* server.write(0, { _tag: "Ack", requestId: legacyRequestId });
      yield* server.write(0, { _tag: "Ack", requestId: compactRequestId });

      yield* server.write(0, {
        _tag: "Request",
        id: RpcMessage.RequestId("update-compact"),
        tag: WS_METHODS.serverUpdateSettings,
        payload: {
          patch: { enableProviderUpdateChecks: false },
          sparseResult: true,
          settingsDefaultsDigest: SERVER_SETTINGS_DEFAULTS_DIGEST,
        },
        headers: Headers.empty,
      });
      const [, compactReplyValue] = yield* Queue.take(unaryReplies);
      const legacySettingsEvent2 = yield* Queue.take(legacyEvents);
      const compactSettingsEvent2 = yield* Queue.take(compactEvents);
      yield* server.write(0, { _tag: "Ack", requestId: legacyRequestId });
      yield* server.write(0, { _tag: "Ack", requestId: compactRequestId });

      assert.equal(legacySettingsEvent.type, "settingsUpdated");
      assert.equal(compactSettingsEvent.type, "settingsPatched");
      assert.equal(legacySettingsEvent2.type, "settingsUpdated");
      assert.equal(compactSettingsEvent2.type, "settingsPatched");
      if (
        legacySettingsEvent.type !== "settingsUpdated" ||
        compactSettingsEvent.type !== "settingsPatched" ||
        legacySettingsEvent2.type !== "settingsUpdated" ||
        compactSettingsEvent2.type !== "settingsPatched"
      ) {
        return yield* Effect.die("Expected settings update events");
      }

      const afterFirstPatch = applyServerSettingsWirePatch(
        expandedBootstrap.settings,
        compactSettingsEvent.payload,
      );
      assert.deepEqual(afterFirstPatch, legacySettingsEvent.payload.settings);
      const afterSecondPatch = applyServerSettingsWirePatch(
        afterFirstPatch,
        compactSettingsEvent2.payload,
      );
      assert.deepEqual(afterSecondPatch, legacySettingsEvent2.payload.settings);

      const legacyFirstReplyWire = JSON.stringify(
        encodeServerSettingsUpdateResultJson(legacyReplyValue as never),
      );
      assert.isUndefined((JSON.parse(legacyFirstReplyWire) as Record<string, unknown>)._tag);
      assert.deepEqual(
        decodeServerSettingsUpdateResultJson(JSON.parse(legacyFirstReplyWire)),
        legacySettingsEvent.payload.settings,
      );

      // Encode an unmarked full reply for the same second edit so the size ratio isolates compaction.
      const legacyReplyWire = JSON.stringify(
        encodeServerSettingsUpdateResultJson(legacySettingsEvent2.payload.settings),
      );
      assert.isUndefined((JSON.parse(legacyReplyWire) as Record<string, unknown>)._tag);
      const compactReplyWire = JSON.stringify(
        encodeServerSettingsUpdateResultJson(compactReplyValue as never),
      );
      assert.deepEqual(
        decodeServerSettingsUpdateResultJson(JSON.parse(compactReplyWire)),
        legacySettingsEvent2.payload.settings,
      );

      const legacyEditRxBytes =
        Buffer.byteLength(legacyReplyWire) +
        Buffer.byteLength(JSON.stringify(encodeServerConfigEventJson(legacySettingsEvent2)));
      const compactEditRxBytes =
        Buffer.byteLength(compactReplyWire) +
        Buffer.byteLength(JSON.stringify(encodeServerConfigEventJson(compactSettingsEvent2)));
      assert.isAtMost(compactEditRxBytes, legacyEditRxBytes * 0.25);

      yield* server.write(0, {
        _tag: "Request",
        id: RpcMessage.RequestId("upsert-kb"),
        tag: WS_METHODS.serverUpsertKeybinding,
        payload: {
          key: "mod+d",
          command: "diff.toggle",
          when: "false",
          replace: { key: "mod+d", command: "diff.toggle", when: "!terminalFocus" },
          overridesOnly: true,
          keybindingsDefaultsDigest: KEYBINDINGS_DEFAULTS_DIGEST,
        },
        headers: Headers.empty,
      });
      const [, upsertReply] = yield* Queue.take(unaryReplies);
      const legacyKbEvent = yield* Queue.take(legacyEvents);
      const compactKbEvent = yield* Queue.take(compactEvents);
      yield* server.write(0, { _tag: "Ack", requestId: legacyRequestId });
      yield* server.write(0, { _tag: "Ack", requestId: compactRequestId });

      assert.equal(legacyKbEvent.type, "keybindingsUpdated");
      assert.equal(compactKbEvent.type, "keybindingsUpdated");
      if (
        legacyKbEvent.type !== "keybindingsUpdated" ||
        compactKbEvent.type !== "keybindingsUpdated"
      ) {
        return yield* Effect.die("Expected keybindingsUpdated");
      }
      assert.equal(compactKbEvent.payload.keybindings.length, 1);
      assert.equal(compactKbEvent.payload.overridesOnly, true);
      assert.deepEqual(
        (upsertReply as { readonly keybindings: unknown }).keybindings,
        compactKbEvent.payload.keybindings,
      );
      assert.equal((upsertReply as { readonly overridesOnly?: boolean }).overridesOnly, true);
      assert.equal(
        mergeWithDefaultKeybindings(compactKbEvent.payload.keybindings).length,
        DEFAULT_RESOLVED_KEYBINDINGS.length,
      );
      assert.deepEqual(
        mergeWithDefaultKeybindings(compactKbEvent.payload.keybindings).filter(
          (rule) => rule.command === "diff.toggle",
        ),
        legacyKbEvent.payload.keybindings.filter((rule) => rule.command === "diff.toggle"),
      );

      yield* Queue.take(providerSubscribed);
      yield* Queue.take(providerSubscribed);
      const updatedProviders: ReadonlyArray<ServerProvider> = [
        makeProvider("claudeAgent", "claudeAgent", 11, claudeOptions, "2026-11-01T00:05:00.000Z"),
        initialProviders[1]!,
        initialProviders[2]!,
      ];
      currentProviders = updatedProviders;
      yield* PubSub.publish(providerChanges, updatedProviders);
      yield* Queue.take(providerPulled);
      yield* Queue.take(providerPulled);
      yield* TestClock.adjust("1 second");

      const legacyProviderEvent = yield* Queue.take(legacyEvents);
      const compactProviderEvent = yield* Queue.take(compactEvents);
      assert.equal(legacyProviderEvent.type, "providerStatuses");
      assert.equal(compactProviderEvent.type, "providerStatusDeltas");
      if (
        legacyProviderEvent.type !== "providerStatuses" ||
        compactProviderEvent.type !== "providerStatusDeltas"
      ) {
        return yield* Effect.die("Expected provider status events");
      }
      assert.isDefined(compactProviderEvent.payload.modelCapabilityProfiles);
      const expandedDeltaProviders = applyServerProviderDeltas(
        expandedBootstrap.providers,
        expandProviderModelCapabilities(
          compactProviderEvent.payload.providers,
          compactProviderEvent.payload.modelCapabilityProfiles,
        ),
      );
      assert.deepEqual(expandedDeltaProviders, legacyProviderEvent.payload.providers);

      yield* server.write(0, { _tag: "Interrupt", requestId: legacyRequestId, interruptors: [] });
      yield* server.write(0, { _tag: "Interrupt", requestId: compactRequestId, interruptors: [] });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(layerConfigSources),
          Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
          Layer.mock(ServerBrowser.ServerBrowser)({}),
        ),
      ),
      Effect.scoped,
    ),
);

it.effect(
  "falls back to full settings and keybindings when defaults digests are missing or mismatched",
  () =>
    Effect.gen(function* () {
      const keybindings = yield* Keybindings.Keybindings;
      yield* keybindings.syncDefaultKeybindingsOnStartup;

      const sharedOptions: ReadonlyArray<ProviderOptionDescriptor> = [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          currentValue: "high",
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High", isDefault: true },
          ],
        },
      ];
      const providers: ReadonlyArray<ServerProvider> = [
        {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: true,
          installed: true,
          version: "1.0.0",
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-11-01T00:00:00.000Z",
          models: [
            {
              slug: "claude-a",
              name: "Claude A",
              isCustom: false,
              capabilities: { optionDescriptors: sharedOptions },
            },
            {
              slug: "claude-b",
              name: "Claude B",
              isCustom: false,
              capabilities: { optionDescriptors: sharedOptions },
            },
          ],
          slashCommands: [],
          skills: [],
        },
      ];

      const missingEvents = yield* Queue.unbounded<
        ServerConfigStreamEvent,
        CompactConfigRpcError
      >();
      const mismatchedEvents = yield* Queue.unbounded<
        ServerConfigStreamEvent,
        CompactConfigRpcError
      >();
      const unaryReplies = yield* Queue.unbounded<
        readonly [string, unknown],
        CompactConfigRpcError
      >();
      const missingRequestId = RpcMessage.RequestId("missing-digest-config");
      const mismatchedRequestId = RpcMessage.RequestId("mismatched-digest-config");
      const streamQueues = new Map([
        [missingRequestId, missingEvents],
        [mismatchedRequestId, mismatchedEvents],
      ]);
      const scopes = [AuthOrchestrationReadScope, AuthSettingsWriteScope];
      const services = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({
          resolveAvailableEditors: () => Effect.succeed([]),
          resolveSettledAvailableEditors: () => Effect.succeed([]),
          resolveFileManagerRevealKind: () => Effect.undefined,
          resolveSettledFileManagerRevealKind: () => Effect.undefined,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed(providers),
          streamChanges: Stream.never,
        }),
        Layer.mock(UsageLimitSources.UsageLimitSources)({ streamChanges: Stream.make([]) }),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
          resolveTargets: () => Effect.succeed([]),
          resolveSettledTargets: () => Effect.succeed([]),
        }),
        Layer.mock(DirectEndpoints.DirectEndpoints)({
          resolve: () => Effect.succeed([]),
          resolveAvailable: () => Effect.succeed([]),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          scratchRoot: Effect.succeedNone,
          namedProjectsRoot: process.cwd(),
        }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId: EnvironmentId.make("digest-mismatch-test"),
            label: "Digest Mismatch Test",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "1.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          getDescriptor: () =>
            Effect.succeed({
              policy: "loopback-browser",
              bootstrapMethods: [],
              sessionMethods: ["browser-session-cookie"],
              sessionCookieName: "digest-mismatch-session",
            }),
        }),
      );
      const server = yield* RpcServer.makeNoSerialization(compactConfigRpcs, {
        ...WS_RPC_SERVER_OPTIONS,
        onFromServer: makeCompactConfigResponseHandler(streamQueues, unaryReplies),
      }).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("digest-mismatch"),
              subject: "digest-mismatch",
              method: "browser-session-cookie",
              scopes,
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
        ),
      );

      yield* server.write(0, {
        _tag: "Request",
        id: missingRequestId,
        tag: WS_METHODS.subscribeServerConfig,
        payload: {
          keybindingsOverridesOnly: true,
          sparseSettings: true,
        },
        headers: Headers.empty,
      });
      yield* server.write(0, {
        _tag: "Request",
        id: mismatchedRequestId,
        tag: WS_METHODS.subscribeServerConfig,
        payload: {
          keybindingsOverridesOnly: true,
          keybindingsDefaultsDigest: "0000000000000000",
          modelCapabilityProfiles: true,
          sparseSettings: true,
          settingsDefaultsDigest: "ffffffffffffffff",
        },
        headers: Headers.empty,
      });

      const missingBootstrap = yield* Queue.take(missingEvents);
      const mismatchedBootstrap = yield* Queue.take(mismatchedEvents);
      assert.equal(missingBootstrap.type, "snapshot");
      assert.equal(mismatchedBootstrap.type, "compactSnapshot");
      if (missingBootstrap.type !== "snapshot" || mismatchedBootstrap.type !== "compactSnapshot") {
        return yield* Effect.die("Expected fallback bootstrap events");
      }
      assert.deepEqual(missingBootstrap.config.keybindings, DEFAULT_RESOLVED_KEYBINDINGS);
      assert.deepEqual(mismatchedBootstrap.config.keybindings, DEFAULT_RESOLVED_KEYBINDINGS);
      assert.isUndefined(mismatchedBootstrap.config.keybindingsOverridesOnly);
      assert.isUndefined(mismatchedBootstrap.config.sparseSettings);
      assert.deepEqual(mismatchedBootstrap.config.settings, missingBootstrap.config.settings);
      assert.isDefined(mismatchedBootstrap.config.modelCapabilityProfiles);

      yield* server.write(0, { _tag: "Ack", requestId: missingRequestId });
      yield* server.write(0, { _tag: "Ack", requestId: mismatchedRequestId });

      yield* server.write(0, {
        _tag: "Request",
        id: RpcMessage.RequestId("update-missing-digest"),
        tag: WS_METHODS.serverUpdateSettings,
        payload: { patch: { defaultAutoPull: true }, sparseResult: true },
        headers: Headers.empty,
      });
      const [, missingUpdateReply] = yield* Queue.take(unaryReplies);
      const missingSettingsEvent = yield* Queue.take(missingEvents);
      const mismatchedSettingsEvent = yield* Queue.take(mismatchedEvents);
      yield* server.write(0, { _tag: "Ack", requestId: missingRequestId });
      yield* server.write(0, { _tag: "Ack", requestId: mismatchedRequestId });

      yield* server.write(0, {
        _tag: "Request",
        id: RpcMessage.RequestId("update-mismatched-digest"),
        tag: WS_METHODS.serverUpdateSettings,
        payload: {
          patch: { enableProviderUpdateChecks: false },
          sparseResult: true,
          settingsDefaultsDigest: "ffffffffffffffff",
        },
        headers: Headers.empty,
      });
      const [, mismatchedUpdateReply] = yield* Queue.take(unaryReplies);
      const missingSettingsEvent2 = yield* Queue.take(missingEvents);
      const mismatchedSettingsEvent2 = yield* Queue.take(mismatchedEvents);
      yield* server.write(0, { _tag: "Ack", requestId: missingRequestId });
      yield* server.write(0, { _tag: "Ack", requestId: mismatchedRequestId });

      assert.equal(missingSettingsEvent.type, "settingsUpdated");
      assert.equal(mismatchedSettingsEvent.type, "settingsUpdated");
      assert.equal(missingSettingsEvent2.type, "settingsUpdated");
      assert.equal(mismatchedSettingsEvent2.type, "settingsUpdated");

      const missingReplyWire = JSON.parse(
        JSON.stringify(encodeServerSettingsUpdateResultJson(missingUpdateReply as never)),
      ) as Record<string, unknown>;
      const mismatchedReplyWire = JSON.parse(
        JSON.stringify(encodeServerSettingsUpdateResultJson(mismatchedUpdateReply as never)),
      ) as Record<string, unknown>;
      assert.isUndefined(missingReplyWire._tag);
      assert.isUndefined(mismatchedReplyWire._tag);
      assert.equal(missingReplyWire.defaultAutoPull, true);
      assert.equal(mismatchedReplyWire.enableProviderUpdateChecks, false);

      yield* server.write(0, {
        _tag: "Request",
        id: RpcMessage.RequestId("upsert-mismatched-digest"),
        tag: WS_METHODS.serverUpsertKeybinding,
        payload: {
          key: "mod+alt+y",
          command: "terminal.toggle",
          replace: { key: "mod+j", command: "terminal.toggle" },
          overridesOnly: true,
          keybindingsDefaultsDigest: "0000000000000000",
        },
        headers: Headers.empty,
      });
      const [, mismatchedUpsertReply] = yield* Queue.take(unaryReplies);
      const missingKbEvent = yield* Queue.take(missingEvents);
      const mismatchedKbEvent = yield* Queue.take(mismatchedEvents);
      yield* server.write(0, { _tag: "Ack", requestId: missingRequestId });
      yield* server.write(0, { _tag: "Ack", requestId: mismatchedRequestId });

      assert.equal(missingKbEvent.type, "keybindingsUpdated");
      assert.equal(mismatchedKbEvent.type, "keybindingsUpdated");
      if (
        missingKbEvent.type !== "keybindingsUpdated" ||
        mismatchedKbEvent.type !== "keybindingsUpdated"
      ) {
        return yield* Effect.die("Expected full keybindingsUpdated events");
      }
      assert.isUndefined(missingKbEvent.payload.overridesOnly);
      assert.isUndefined(mismatchedKbEvent.payload.overridesOnly);
      assert.equal(missingKbEvent.payload.keybindings.length, DEFAULT_RESOLVED_KEYBINDINGS.length);
      assert.equal(
        mismatchedKbEvent.payload.keybindings.length,
        DEFAULT_RESOLVED_KEYBINDINGS.length,
      );
      const upsertResult = mismatchedUpsertReply as {
        readonly keybindings: ReadonlyArray<unknown>;
        readonly overridesOnly?: boolean;
      };
      assert.isUndefined(upsertResult.overridesOnly);
      assert.equal(upsertResult.keybindings.length, DEFAULT_RESOLVED_KEYBINDINGS.length);

      yield* server.write(0, { _tag: "Interrupt", requestId: missingRequestId, interruptors: [] });
      yield* server.write(0, {
        _tag: "Interrupt",
        requestId: mismatchedRequestId,
        interruptors: [],
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(layerConfigSources),
          Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
          Layer.mock(ServerBrowser.ServerBrowser)({}),
        ),
      ),
      Effect.scoped,
    ),
);

const txCleanupTags = [
  ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  ORCHESTRATION_V2_WS_METHODS.searchThread,
  ORCHESTRATION_V2_WS_METHODS.searchThreadStream,
  WS_METHODS.serverGetConfig,
] as const;
const txCleanupRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      (typeof txCleanupTags)[number]
    > => !(txCleanupTags as ReadonlyArray<string>).includes(tag),
  ),
);

it.effect(
  "getThreadProjection serves targeted slices without materializing full snapshots and keeps full legacy reads working",
  () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe("2026-11-05T00:00:00.000Z");
      const threadId = ThreadId.make("thread-targeted-projection");
      const projectId = ProjectId.make("project-targeted-projection");
      const providerInstanceId = ProviderInstanceId.make("claudeAgent");
      const thread: OrchestrationV2AppThread = {
        createdBy: "user",
        creationSource: "web",
        id: threadId,
        projectId,
        title: "Targeted",
        providerInstanceId,
        modelSelection: { instanceId: providerInstanceId, model: "claude-sonnet-4-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        deletedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
      };
      const session: OrchestrationV2ProviderSession = {
        id: ProviderSessionId.make("session-targeted"),
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId,
        status: "ready",
        cwd: "/workspace/targeted",
        model: "claude-sonnet-4-5",
        capabilities: {
          sessions: {
            supportsMultipleProviderThreadsPerSession: false,
            supportsModelSwitchInSession: false,
            supportsProviderSwitchingViaHandoff: false,
            supportsRuntimeModeSwitchInSession: false,
            pendingRequestsSurviveRestart: false,
          },
          threads: {
            canCreateEmptyThread: false,
            canReadThreadSnapshot: false,
            canRollbackThread: false,
            canForkThread: false,
            canForkFromTurn: false,
            canForkFromSubagentThread: false,
            exposesNativeThreadId: false,
          },
          turns: {
            exposesNativeTurnId: false,
            emitsTurnStarted: false,
            emitsTurnCompleted: false,
            supportsInterrupt: false,
            supportsActiveSteering: false,
            supportsSteeringByInterruptRestart: false,
            supportsQueuedMessages: false,
            terminalStatusQuality: "none",
          },
          streaming: {
            streamsAssistantText: false,
            streamsReasoning: false,
            streamsToolOutput: false,
            streamsPlanText: false,
            emitsMessageCompleted: false,
          },
          tools: {
            exposesToolItemIds: false,
            emitsToolStarted: false,
            emitsToolCompleted: false,
            emitsToolOutput: false,
            supportsMcpTools: false,
            supportsDynamicToolCallbacks: false,
          },
          approvals: {
            supportsCommandApproval: false,
            supportsFileReadApproval: false,
            supportsFileChangeApproval: false,
            supportsApplyPatchApproval: false,
            approvalsHaveNativeRequestIds: false,
            approvalCallbacksAreLiveOnly: false,
            approvalsCanOriginateFromSubagents: false,
          },
          planning: {
            emitsPlanUpdated: false,
            emitsTodoList: false,
            emitsProposedPlan: false,
            supportsStructuredQuestions: false,
            planDeltasHaveItemIds: false,
          },
          subagents: {
            supportsSubagents: false,
            exposesSubagentThreadIds: false,
            emitsSubagentLifecycle: false,
            canWaitForSubagents: false,
            canCloseSubagents: false,
            canForkSubagentThread: false,
          },
          context: {
            acceptsSystemContext: false,
            acceptsDeveloperContext: false,
            acceptsSyntheticUserContext: false,
            canGenerateSummaries: false,
            canConsumeHandoffSummaries: false,
            supportsDeltaHandoff: false,
            supportsFullThreadHandoff: false,
            maxRecommendedHandoffChars: null,
          },
          checkpointing: {
            appCanCheckpointFilesystem: false,
            supportsNestedCheckpointScopes: false,
            providerCanRollbackConversation: false,
            providerRollbackReturnsSnapshot: false,
            providerCanReadConversationSnapshot: false,
          },
          identity: {
            nativeThreadIds: "none",
            nativeTurnIds: "none",
            nativeItemIds: "none",
            nativeRequestIds: "none",
          },
          runtimePolicy: { enforcement: "client-boundary" },
        },
        extensionStatuses: [],
        createdAt: now,
        updatedAt: now,
        lastError: null,
      };
      const subagentA: OrchestrationV2Subagent = {
        id: NodeId.make("subagent-a"),
        threadId,
        runId: RunId.make("run-1"),
        parentNodeId: NodeId.make("node-root"),
        origin: "provider_native",
        createdBy: "agent",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId,
        providerThreadId: null,
        childThreadId: null,
        nativeTaskRef: null,
        prompt: "First",
        title: null,
        model: null,
        result: null,
        status: "running",
        startedAt: now,
        completedAt: null,
        updatedAt: now,
      };
      const subagentB: OrchestrationV2Subagent = {
        ...subagentA,
        id: NodeId.make("subagent-b"),
        prompt: "Second",
      };
      const scope: OrchestrationV2CheckpointScope = {
        id: CheckpointScopeId.make("scope-root"),
        threadId,
        runId: null,
        nodeId: NodeId.make("node-root"),
        parentScopeId: null,
        providerThreadId: null,
        kind: "root_run",
        ordinalWithinParent: 0,
        advancesAppRunCount: true,
        cwd: "/workspace/targeted",
        createdAt: now,
      };
      const checkpoint: OrchestrationV2Checkpoint = {
        id: CheckpointId.make("checkpoint-1"),
        threadId,
        scopeId: scope.id,
        runId: RunId.make("run-1"),
        nodeId: NodeId.make("node-root"),
        parentCheckpointId: null,
        ordinalWithinScope: 1,
        appRunOrdinal: 1,
        ref: CheckpointRef.make("refs/yunoo/1"),
        status: "ready",
        files: [{ path: "src/index.ts", kind: "modified", additions: 10, deletions: 2 }],
        capturedAt: now,
      };
      const messageId = MessageId.make("msg-1");
      const userTurnItem = {
        createdBy: "user",
        creationSource: "web",
        id: TurnItemId.make("item-msg-1"),
        threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "completed",
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "user_message",
        messageId,
        inputIntent: "turn_start",
        text: "Heavy history message",
        attachments: [],
      } as const;
      const checkpointTurnItem = {
        createdBy: "system",
        creationSource: "server",
        id: TurnItemId.make("item-checkpoint-1"),
        threadId,
        runId: null,
        nodeId: NodeId.make("node-root"),
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "completed",
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "checkpoint",
        checkpointId: checkpoint.id,
        scopeId: scope.id,
        files: checkpoint.files,
      } as const;
      const fullProjection: OrchestrationV2ThreadProjection = {
        thread,
        runs: [],
        attempts: [],
        nodes: [],
        subagents: [subagentA, subagentB],
        providerSessions: [session],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
        messages: [
          {
            createdBy: "user",
            creationSource: "web",
            id: messageId,
            threadId,
            runId: null,
            nodeId: null,
            role: "user",
            text: "Heavy history message",
            attachments: [],
            streaming: false,
            createdAt: now,
            updatedAt: now,
          },
        ],
        plans: [],
        turnItems: [userTurnItem, checkpointTurnItem],
        checkpointScopes: [scope],
        checkpoints: [checkpoint],
        contextHandoffs: [],
        contextTransfers: [],
        visibleTurnItems: [
          {
            position: 0,
            visibility: "local",
            sourceThreadId: threadId,
            sourceItemId: userTurnItem.id,
            item: userTurnItem,
          },
          {
            position: 1,
            visibility: "local",
            sourceThreadId: threadId,
            sourceItemId: checkpointTurnItem.id,
            item: checkpointTurnItem,
          },
        ],
        updatedAt: now,
      };
      const recordCalls: Array<{
        readonly fields: ReadonlyArray<string>;
        readonly filter: unknown;
      }> = [];
      let snapshotWindowCalls = 0;
      const deletedThreadId = ThreadId.make("thread-targeted-deleted");

      const services = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({}),
        Layer.mock(ProviderRegistry.ProviderRegistry)({}),
        Layer.mock(UsageLimitSources.UsageLimitSources)({}),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
        Layer.mock(DirectEndpoints.DirectEndpoints)({}),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({}),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadRecords: (requestedThreadId, fields, filter) =>
            Effect.sync(() => {
              recordCalls.push({ fields, filter });
              return (
                requestedThreadId === deletedThreadId
                  ? {
                      ...fullProjection,
                      thread: { ...thread, id: deletedThreadId, deletedAt: now },
                    }
                  : fullProjection
              ) as never;
            }),
          getThreadSnapshotWindow: () =>
            Effect.sync(() => {
              snapshotWindowCalls += 1;
              return {
                schemaVersion: 1,
                snapshotSequence: 1,
                projection: fullProjection,
                historyCursor: null,
                hasMoreHistory: false,
                latestLocalTurnOrdinal: null,
              };
            }),
        }),
      );
      const client = yield* RpcTest.makeClient(txCleanupRpcs).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("targeted-projection-test"),
              subject: "targeted-projection-test",
              method: "browser-session-cookie",
              scopes: [AuthOrchestrationReadScope],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(
            Layer.provide(services),
            Layer.merge(RpcAuthorization.layer([AuthOrchestrationReadScope])),
          ),
        ),
      );

      const sessionsOnly = yield* client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
        threadId,
        fields: ["providerSessions"],
      });
      assert.deepEqual(
        sessionsOnly.providerSessions.map((entry) => entry.id),
        [session.id],
      );
      assert.deepEqual(sessionsOnly.messages, []);
      assert.deepEqual(sessionsOnly.checkpoints, []);

      const singleSubagent = yield* client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
        threadId,
        fields: ["subagents"],
        subagentId: subagentB.id,
      });
      assert.deepEqual(
        singleSubagent.subagents.map((entry) => entry.id),
        [subagentB.id],
      );
      assert.deepEqual(singleSubagent.providerSessions, []);

      const expectedFilesTotal = { count: 1, additions: 10, deletions: 2 };
      const checkpointsLight = yield* client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
        threadId,
        fields: ["checkpoints", "checkpointScopes"],
        omitCheckpointFiles: true,
      });
      assert.deepEqual(
        checkpointsLight.checkpoints.map((entry) => [entry.id, entry.files, entry.filesTotal]),
        [[checkpoint.id, [], expectedFilesTotal]],
      );
      assert.deepEqual(
        checkpointsLight.checkpointScopes.map((entry) => entry.id),
        [scope.id],
      );
      assert.equal(snapshotWindowCalls, 0);
      assert.deepEqual(recordCalls, [
        { fields: ["providerSessions"], filter: undefined },
        { fields: ["subagents"], filter: { subagentIds: [subagentB.id] } },
        { fields: ["checkpoints", "checkpointScopes"], filter: undefined },
      ]);

      const deletedError = yield* client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
        threadId: deletedThreadId,
        fields: [],
      }).pipe(Effect.flip);
      assert.strictEqual(deletedError._tag, "OrchestrationV2GetThreadProjectionError");

      const transcriptSlice = yield* client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
        threadId,
        fields: ["runs", "providerThreads", "turnItems"],
        omitCheckpointFiles: true,
      });
      assert.equal(snapshotWindowCalls, 1);
      assert.deepEqual(transcriptSlice.messages, []);
      assert.deepEqual(transcriptSlice.checkpoints, []);
      assert.deepEqual(transcriptSlice.providerSessions, []);
      const slicedCheckpointItem = transcriptSlice.turnItems.find(
        (item) => item.type === "checkpoint",
      );
      assert.deepEqual(slicedCheckpointItem?.files, []);
      assert.deepEqual(slicedCheckpointItem?.filesTotal, expectedFilesTotal);
      assert.strictEqual(slicedCheckpointItem?.filesOmitted, true);

      const legacyFull = yield* client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
        threadId,
      });
      assert.equal(snapshotWindowCalls, 2);
      assert.equal(legacyFull.messages.length, 1);
      const legacyFullCheckpointItem = legacyFull.turnItems.find(
        (item) => item.type === "checkpoint",
      );
      const legacyFullVisibleCheckpointItem = legacyFull.visibleTurnItems.find(
        (row) => row.item.type === "checkpoint",
      )?.item;
      assert.deepEqual(
        [
          legacyFull.checkpoints[0]?.files.length,
          legacyFullCheckpointItem?.files.length,
          legacyFullVisibleCheckpointItem?.type === "checkpoint"
            ? legacyFullVisibleCheckpointItem.files.length
            : -1,
        ],
        [1, 1, 1],
      );

      const legacyWithoutCheckpointFiles = yield* client[
        ORCHESTRATION_V2_WS_METHODS.getThreadProjection
      ]({
        threadId,
        omitCheckpointFiles: true,
      });
      assert.equal(snapshotWindowCalls, 3);
      assert.equal(legacyWithoutCheckpointFiles.messages.length, 1);
      const omittedTurnCheckpointItem = legacyWithoutCheckpointFiles.turnItems.find(
        (item) => item.type === "checkpoint",
      );
      const omittedVisibleCheckpointItem = legacyWithoutCheckpointFiles.visibleTurnItems.find(
        (row) => row.item.type === "checkpoint",
      )?.item;
      assert.deepEqual(
        [
          legacyWithoutCheckpointFiles.checkpoints[0]?.files.length,
          omittedTurnCheckpointItem?.files.length,
          omittedVisibleCheckpointItem?.type === "checkpoint"
            ? omittedVisibleCheckpointItem.files.length
            : -1,
        ],
        [0, 0, 0],
      );
      assert.deepEqual(legacyWithoutCheckpointFiles.checkpoints[0]?.filesTotal, expectedFilesTotal);
      assert.deepEqual(omittedTurnCheckpointItem?.filesTotal, expectedFilesTotal);
      assert.strictEqual(omittedTurnCheckpointItem?.filesOmitted, true);
      assert.strictEqual(omittedVisibleCheckpointItem?.type, "checkpoint");
      if (omittedVisibleCheckpointItem?.type === "checkpoint") {
        assert.deepEqual(omittedVisibleCheckpointItem.filesTotal, expectedFilesTotal);
        assert.strictEqual(omittedVisibleCheckpointItem.filesOmitted, true);
      }
    }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect(
  "searchThread and searchThreadStream resolve skills from ProviderRegistry when omitted and preserve explicit client skills",
  () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe("2026-11-05T00:00:00.000Z");
      const threadId = ThreadId.make("thread-search-skills");
      const projectId = ProjectId.make("project-search-skills");
      const defaultProviderId = ProviderInstanceId.make("claudeAgent");
      const overrideProviderId = ProviderInstanceId.make("codex");
      let worktreePath: string | null = "/workspace/worktree-a";
      const providers: ReadonlyArray<ServerProvider> = [
        {
          instanceId: defaultProviderId,
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: true,
          installed: true,
          version: "1.0.0",
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-11-05T00:00:00.000Z",
          models: [],
          slashCommands: [],
          skills: [
            {
              name: "machine-skill",
              displayName: "Machine Skill",
              path: "/skills/machine/SKILL.md",
              enabled: true,
            },
          ],
          workspaceSnapshots: [
            {
              cwd: "/workspace/worktree-a",
              checkedAt: "2026-11-05T00:00:00.000Z",
              slashCommands: [],
              skills: [
                {
                  name: "worktree-skill",
                  displayName: "Worktree Skill",
                  path: "/workspace/worktree-a/.agents/skills/worktree-skill/SKILL.md",
                  enabled: true,
                },
              ],
            },
            {
              cwd: "/workspace/project-root",
              checkedAt: "2026-11-05T00:00:00.000Z",
              slashCommands: [],
              skills: [
                {
                  name: "project-skill",
                  displayName: "Project Skill",
                  path: "/workspace/project-root/.agents/skills/project-skill/SKILL.md",
                  enabled: true,
                },
              ],
            },
          ],
        },
        {
          instanceId: overrideProviderId,
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          installed: true,
          version: "1.0.0",
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-11-05T00:00:00.000Z",
          models: [],
          slashCommands: [],
          skills: [
            {
              name: "codex-skill",
              displayName: "Codex Skill",
              path: "/skills/codex/SKILL.md",
              enabled: true,
            },
          ],
        },
      ];
      const receivedSearchInputs: Array<OrchestrationV2SearchThreadInput> = [];
      const receivedStreamInputs: Array<OrchestrationV2SearchThreadInput> = [];
      const emptyResult = {
        complete: true,
        snapshotSequence: 1,
        totalMatches: 0,
        activeIndex: 0,
        match: null,
      };
      const services = Layer.mergeAll(
        layerUnusedConfigRpcServices,
        Layer.mock(ExternalLauncher.ExternalLauncher)({
          resolveAvailableEditors: () => Effect.succeed([]),
          resolveFileManagerRevealKind: () => Effect.undefined,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed(providers),
        }),
        Layer.mock(UsageLimitSources.UsageLimitSources)({
          current: Effect.succeed([]),
        }),
        Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
          resolveTargets: () => Effect.succeed([]),
          resolveSettledTargets: () => Effect.succeed([]),
        }),
        Layer.mock(DirectEndpoints.DirectEndpoints)({
          resolve: () => Effect.succeed([]),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          scratchRoot: Effect.succeedNone,
          namedProjectsRoot: "/unused",
        }),
        Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId: EnvironmentId.make("search-skills-test"),
            label: "Search skills test",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          getDescriptor: () =>
            Effect.succeed({
              policy: "loopback-browser",
              bootstrapMethods: [],
              sessionMethods: ["browser-session-cookie"],
              sessionCookieName: "search-skills-session",
            }),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: (id) =>
            Effect.succeedSome({
              id,
              title: "Search",
              workspaceRoot: "/workspace/project-root",
              defaultModelSelection: null,
              scripts: [],
              createdAt: "2026-11-05T00:00:00.000Z",
              updatedAt: "2026-11-05T00:00:00.000Z",
              deletedAt: null,
            }),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadRecords: () =>
            Effect.succeed({
              thread: {
                createdBy: "user",
                creationSource: "web",
                id: threadId,
                projectId,
                title: "Search",
                providerInstanceId: defaultProviderId,
                modelSelection: { instanceId: defaultProviderId, model: "claude-sonnet-4-5" },
                runtimeMode: "full-access",
                interactionMode: "default",
                branch: null,
                worktreePath,
                activeProviderThreadId: null,
                lineage: {
                  parentThreadId: null,
                  relationshipToParent: null,
                  rootThreadId: threadId,
                },
                forkedFrom: null,
                createdAt: now,
                updatedAt: now,
                archivedAt: null,
                deletedAt: null,
                settledOverride: null,
                settledAt: null,
                lastVisitedAt: null,
              },
            } as never),
          searchThread: (input) =>
            Effect.sync(() => {
              receivedSearchInputs.push(input);
              return emptyResult;
            }),
          searchThreadStream: (input) =>
            Stream.fromEffect(
              Effect.sync(() => {
                receivedStreamInputs.push(input);
                return emptyResult;
              }),
            ),
        }),
      );
      const client = yield* RpcTest.makeClient(txCleanupRpcs).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("search-skills-test"),
              subject: "search-skills-test",
              method: "browser-session-cookie",
              scopes: [AuthOrchestrationReadScope],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(
            Layer.provide(services),
            Layer.merge(RpcAuthorization.layer([AuthOrchestrationReadScope])),
          ),
        ),
      );

      const serverConfig = yield* client[WS_METHODS.serverGetConfig]({});
      assert.strictEqual(serverConfig.threadFindServerSkills, true);

      yield* client[ORCHESTRATION_V2_WS_METHODS.searchThread]({
        threadId,
        query: "Worktree Skill",
      });
      worktreePath = null;
      yield* client[ORCHESTRATION_V2_WS_METHODS.searchThread]({
        threadId,
        query: "Project Skill",
      });
      yield* client[ORCHESTRATION_V2_WS_METHODS.searchThread]({
        threadId,
        providerInstanceId: overrideProviderId,
        query: "Codex Skill",
      });
      yield* client[ORCHESTRATION_V2_WS_METHODS.searchThread]({
        threadId,
        query: "Legacy",
        skills: [{ name: "legacy-skill", displayName: "Legacy Skill" }],
      });
      yield* client[ORCHESTRATION_V2_WS_METHODS.searchThreadStream]({
        threadId,
        query: "Stream Skill",
      }).pipe(Stream.runCollect);

      assert.deepEqual(
        receivedSearchInputs.map((entry) => entry.skills),
        [
          [{ name: "worktree-skill", displayName: "Worktree Skill" }],
          [{ name: "project-skill", displayName: "Project Skill" }],
          [{ name: "codex-skill", displayName: "Codex Skill" }],
          [{ name: "legacy-skill", displayName: "Legacy Skill" }],
        ],
      );
      assert.deepEqual(
        receivedStreamInputs.map((entry) => entry.skills),
        [[{ name: "project-skill", displayName: "Project Skill" }]],
      );
    }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

const vcsRefreshStatusRpcs = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<
      keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
      typeof WS_METHODS.vcsRefreshStatus
    > => tag !== WS_METHODS.vcsRefreshStatus,
  ),
);

it.effect("vcs.refreshStatus omits the full status payload when omitResult is true", () =>
  Effect.gen(function* () {
    const scopes = [AuthOrchestrationReadScope, AuthSourceControlWriteScope];
    const calls: Array<{ readonly cwd: string; readonly localOnly?: boolean }> = [];
    const fullStatus = {
      isRepo: true,
      hasPrimaryRemote: true,
      isDefaultRef: false,
      refName: "feature/opt",
      hasWorkingTreeChanges: true,
      workingTree: {
        files: [{ path: "a.ts", insertions: 10, deletions: 2 }],
        insertions: 10,
        deletions: 2,
      },
      hasUpstream: true,
      aheadCount: 1,
      behindCount: 0,
      pr: null,
      refsDigest: "digest-1",
    };
    let includeRefsDigest = true;
    const services = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.mock(VcsStatusBroadcaster.VcsStatusBroadcaster)({
        refreshStatus: (cwd, options) =>
          Effect.sync(() => {
            calls.push({
              cwd,
              ...(options?.localOnly === undefined ? {} : { localOnly: options.localOnly }),
            });
            if (includeRefsDigest) return fullStatus;
            const { refsDigest: _refsDigest, ...withoutDigest } = fullStatus;
            return withoutDigest;
          }),
      }),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    );
    const client = yield* RpcTest.makeClient(vcsRefreshStatusRpcs).pipe(
      Effect.provide(
        layerWsRpc(
          {
            sessionId: AuthSessionId.make("vcs-refresh-test"),
            subject: "vcs-refresh-test",
            method: "browser-session-cookie",
            scopes,
          },
          yield* ServerBrowser.ServerBrowser,
          () => Effect.void,
          { secretReferences: true },
        ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
      ),
    );

    assert.deepEqual(yield* client[WS_METHODS.vcsRefreshStatus]({ cwd: "/repo" }), fullStatus);
    assert.deepEqual(
      yield* client[WS_METHODS.vcsRefreshStatus]({ cwd: "/repo", omitResult: true }),
      { omitted: true, refsDigest: "digest-1" },
    );

    includeRefsDigest = false;
    assert.deepEqual(
      yield* client[WS_METHODS.vcsRefreshStatus]({
        cwd: "/repo",
        localOnly: true,
        omitResult: true,
      }),
      { omitted: true },
    );
    assert.deepEqual(calls, [
      { cwd: "/repo", localOnly: false },
      { cwd: "/repo", localOnly: false },
      { cwd: "/repo", localOnly: true },
    ]);
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("reads Git only in known workspaces for a session that cannot run commands", () =>
  Effect.gen(function* () {
    const methods = [
      WS_METHODS.vcsRefreshStatus,
      WS_METHODS.subscribeVcsStatus,
      WS_METHODS.vcsRefreshBranch,
      WS_METHODS.subscribeVcsBranch,
      WS_METHODS.vcsListRefs,
      WS_METHODS.gitResolvePullRequest,
    ] as const;
    const rpcs = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
          (typeof methods)[number]
        > => !methods.some((method) => method === tag),
      ),
    );
    const read: Array<string> = [];
    const branch = { isRepo: false, refName: null };
    const status = {
      isRepo: false,
      hasPrimaryRemote: false,
      isDefaultRef: false,
      refName: null,
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
      hasUpstream: false,
      aheadCount: 0,
      behindCount: 0,
      pr: null,
    };
    const note = (cwd: string) => Effect.sync(() => void read.push(cwd));
    const services = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.mock(KnownWorkspaces.KnownWorkspaces)({
        contains: (realPath) => Effect.succeed(realPath === "/known-project"),
      }),
      Layer.mock(VcsStatusBroadcaster.VcsStatusBroadcaster)({
        refreshStatus: (cwd) => note(cwd).pipe(Effect.as(status)),
        refreshBranchStatus: ({ cwd }) => note(cwd).pipe(Effect.as(branch)),
        streamBranchStatus: ({ cwd }) => Stream.fromEffect(note(cwd).pipe(Effect.as(branch))),
        streamStatus: ({ cwd }) =>
          Stream.fromEffect(
            note(cwd).pipe(Effect.as({ _tag: "remoteUpdated" as const, remote: null })),
          ),
      }),
      Layer.mock(GitWorkflowService.GitWorkflowService)({
        listRefs: ({ cwd }) =>
          note(cwd).pipe(
            Effect.as({
              refs: [],
              isRepo: false,
              hasPrimaryRemote: false,
              nextCursor: null,
              totalCount: 0,
            }),
          ),
        resolvePullRequest: ({ cwd }) => note(cwd).pipe(Effect.andThen(Effect.die("resolved"))),
      }),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    );
    const clientWith = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
      return yield* RpcTest.makeClient(rpcs).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("known-workspaces-test"),
              subject: "known-workspaces-test",
              method: "browser-session-cookie",
              scopes: [...scopes],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
        ),
      );
    });

    const reader = yield* clientWith([AuthOrchestrationReadScope]);
    const elsewhere = { cwd: "/elsewhere" };
    for (const [name, call] of Object.entries({
      refreshStatus: reader[WS_METHODS.vcsRefreshStatus](elsewhere),
      subscribeStatus: reader[WS_METHODS.subscribeVcsStatus](elsewhere).pipe(Stream.runDrain),
      refreshBranch: reader[WS_METHODS.vcsRefreshBranch](elsewhere),
      subscribeBranch: reader[WS_METHODS.subscribeVcsBranch](elsewhere).pipe(Stream.runDrain),
      listRefs: reader[WS_METHODS.vcsListRefs](elsewhere),
      resolvePullRequest: reader[WS_METHODS.gitResolvePullRequest]({
        ...elsewhere,
        reference: "1",
      }),
    })) {
      const exit = yield* Effect.exit(call);
      assert.include(JSON.stringify(exit), "EnvironmentAuthorizationError", name);
    }
    assert.deepEqual(read, []);

    const known = { cwd: "/known-project" };
    yield* reader[WS_METHODS.vcsRefreshStatus](known);
    yield* reader[WS_METHODS.subscribeVcsStatus](known).pipe(Stream.runDrain);
    yield* reader[WS_METHODS.vcsListRefs](known);
    assert.deepEqual(read, ["/known-project", "/known-project", "/known-project"]);

    const operator = yield* clientWith([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]);
    yield* operator[WS_METHODS.vcsRefreshStatus](elsewhere);
    assert.equal(read.at(-1), "/elsewhere");
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("lends the host's sign-in to a reader only for media of a project's repository", () =>
  Effect.gen(function* () {
    const rpcs = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.assetsCreateUrl
        > => tag !== WS_METHODS.assetsCreateUrl,
      ),
    );
    const github = sourceControlDefinitions.mediaUrl(
      "https://raw.githubusercontent.com/me/app/main/shot.png",
    )!.definition;
    const services = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.succeed(
        BuiltInDrivers.SourceControlDrivers,
        BuiltInDrivers.fromInstances([
          fakeSourceControlDriverInstance(github.kind, {
            pullRequests: null,
            fetchMedia: () => Effect.die("Nothing is fetched to sign a URL."),
          }),
        ]),
      ),
      Layer.mock(AssetSigner.AssetSigner)({ sign: () => Effect.succeed("signature") }),
      Layer.mock(PullRequestService.PullRequestService)({
        isProjectRepository: (host, repository) =>
          Effect.succeed(host === "github.com" && repository === "me/app"),
      }),
      Layer.mock(KnownWorkspaces.KnownWorkspaces)({
        contains: (realPath) => Effect.succeed(realPath === "/known-project"),
      }),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    );
    const isAnonymous = Effect.fnUntraced(function* (
      scopes: ReadonlyArray<AuthEnvironmentScope>,
      media: { readonly url: string; readonly repository?: string; readonly cwd?: string },
    ) {
      const client = yield* RpcTest.makeClient(rpcs).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("host-media-test"),
              subject: "host-media-test",
              method: "browser-session-cookie",
              scopes: [...scopes],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
        ),
      );
      const { relativeUrl } = yield* client[WS_METHODS.assetsCreateUrl]({
        resource: { _tag: SOURCE_CONTROL_MEDIA_ASSET, cwd: "/elsewhere", ...media },
      });
      const payload = relativeUrl.split("/")[3]!.split(".")[0]!;
      return Buffer.from(payload, "base64url").toString().includes('"anonymous":true');
    });
    const raw = (repository: string) =>
      `https://raw.githubusercontent.com/${repository}/main/shot.png`;
    const upload = "https://github.com/user-attachments/assets/1a1842fb";
    const reader = [AuthOrchestrationReadScope];

    assert.isFalse(yield* isAnonymous(reader, { url: raw("me/app") }));
    assert.isTrue(yield* isAnonymous(reader, { url: raw("me/other") }));
    // The repository the URL names counts, not the one the caller adds.
    assert.isTrue(yield* isAnonymous(reader, { url: raw("me/other"), repository: "me/app" }));
    assert.isFalse(yield* isAnonymous(reader, { url: upload, repository: "me/app" }));
    assert.isTrue(yield* isAnonymous(reader, { url: upload, repository: "me/other" }));
    assert.isFalse(yield* isAnonymous(reader, { url: upload, cwd: "/known-project" }));
    assert.isTrue(yield* isAnonymous(reader, { url: upload }));
    // A session that runs commands on the host already has its sign-in.
    assert.isFalse(
      yield* isAnonymous([...reader, AuthOrchestrationOperateScope], { url: raw("me/other") }),
    );
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

it.effect("reads from a host for a reader only in the repositories of projects", () =>
  Effect.gen(function* () {
    const pullRequestReads = [
      WS_METHODS.pullRequestsSummary,
      WS_METHODS.pullRequestsRouting,
      WS_METHODS.pullRequestsStack,
      WS_METHODS.pullRequestsDetail,
      WS_METHODS.pullRequestsPreview,
      WS_METHODS.pullRequestsChecks,
      WS_METHODS.pullRequestsActivity,
      WS_METHODS.pullRequestsReviewGuide,
      WS_METHODS.pullRequestsThreadComments,
      WS_METHODS.pullRequestsDiffFileContents,
      WS_METHODS.pullRequestsFilesViewed,
      WS_METHODS.pullRequestsChangeBreakdown,
      WS_METHODS.pullRequestsReviewerCandidates,
      WS_METHODS.pullRequestsLabelCandidates,
    ] as const;
    const issueReads = [
      WS_METHODS.issuesDetail,
      WS_METHODS.issuesComments,
      WS_METHODS.issuesTemplates,
      WS_METHODS.issuesCandidates,
    ] as const;
    const repositoryReads = [
      WS_METHODS.sourceControlLookupRepository,
      WS_METHODS.sourceControlAppAccess,
      WS_METHODS.sourceControlStarred,
    ] as const;
    // These take no repository, look only among the projects' own, or ask no host.
    const withoutRepository = [
      WS_METHODS.pullRequestsList,
      WS_METHODS.pullRequestsListStats,
      WS_METHODS.pullRequestsFilterOptions,
      WS_METHODS.pullRequestsRoutingIdentity,
      WS_METHODS.pullRequestsLinkedThreads,
      WS_METHODS.pullRequestsInvalidate,
      WS_METHODS.pullRequestsReportState,
      WS_METHODS.pullRequestsSubscribeRefreshes,
      WS_METHODS.pullRequestsSubscribeLinkedThreadRefreshes,
      WS_METHODS.issuesList,
      WS_METHODS.issuesLinkedThreads,
    ];
    // A new read belongs in one of these lists.
    assert.sameMembers(
      Object.entries(RpcAuthorization.RPC_REQUIRED_SCOPES).flatMap(([method, scope]) =>
        scope === AuthOrchestrationReadScope &&
        /^(?:pullRequests|issues|sourceControl)\./.test(method)
          ? [method]
          : [],
      ),
      [...pullRequestReads, ...issueReads, ...repositoryReads, ...withoutRepository],
    );

    const methods = [
      ...pullRequestReads,
      ...issueReads,
      ...repositoryReads,
      WS_METHODS.gitResolvePullRequest,
    ] as const;
    const rpcs = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
          (typeof methods)[number]
        > => !methods.some((method) => method === tag),
      ),
    );
    const reached: Array<string> = [];
    const read = (what: string) =>
      Effect.sync(() => void reached.push(what)).pipe(Effect.andThen(Effect.die("read")));
    const onHost = () => read("host");
    const resolved = (repository: string, webUrl = `https://github.com/${repository}/pull/1`) => ({
      pullRequest: {
        number: 1,
        title: repository,
        url: webUrl,
        baseBranch: "main",
        headBranch: "feat/page",
        state: "open" as const,
      },
    });
    // The real Forgejo driver, on a server that holds a repository of a project and another one.
    const forgejoRequests: Array<string> = [];
    const forgejo = yield* ForgejoDriver.driver.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          TestSourceControlHost.layer({
            process: {
              run: (input) =>
                Effect.succeed(
                  TestSourceControlHost.processOutput(
                    input.command === "git" ? "http://code.test:3000/me/app.git" : "",
                  ),
                ),
            },
          }),
          SourceControlRateLimit.layer,
          FeatureFlags.layerTest(),
          Layer.succeed(
            FileSystem.FileSystem,
            FileSystem.makeNoop({
              exists: () => Effect.succeed(true),
              readFileString: () =>
                Effect.succeed(
                  JSON.stringify({
                    hosts: { "code.test:3000": { type: "Application", token: "test-token" } },
                  }),
                ),
            }),
          ),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              forgejoRequests.push(request.url);
              const repository = /\/repos\/(me\/(?:app|other))\/pulls\/7$/.exec(request.url)?.[1];
              const branch = { ref: "main", sha: "a".repeat(40), repo: null };
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  repository === undefined
                    ? new Response("{}", { status: 404 })
                    : Response.json({
                        number: 7,
                        title: repository,
                        html_url: `http://code.test:3000/${repository}/pulls/7`,
                        state: "open",
                        merged: false,
                        base: branch,
                        head: { ...branch, ref: "feat/page" },
                      }),
                ),
              );
            }),
          ),
        ).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
      ),
    );
    // The real Azure DevOps driver in a checkout whose `origin` is a fork of the project's
    // repository, `site/web`. `az` finds a pull request by its number in the whole organization.
    const azure = yield* AzureDevOpsDriver.driver.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          TestSourceControlHost.layer({
            process: {
              run: ({ args }) => {
                const number = Number(args[args.indexOf("--id") + 1]);
                const project = number === 7 ? "site" : "secret";
                return Effect.succeed(
                  TestSourceControlHost.processOutput(
                    JSON.stringify({
                      pullRequestId: number,
                      title: project,
                      status: "active",
                      sourceRefName: "refs/heads/feat/page",
                      targetRefName: "refs/heads/main",
                      repository: {
                        name: "web",
                        webUrl: `https://dev.azure.com/acme/${project}/_git/web`,
                        project: { name: project },
                      },
                    }),
                  ),
                );
              },
            },
          }),
          SourceControlRateLimit.layer,
          FeatureFlags.layerTest(),
          Layer.succeed(HostProcess.Platform, "linux"),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("Unexpected request")),
          ),
        ).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
      ),
    );
    const azureContext = {
      provider: {
        kind: SourceControlProviderKind.make("azure-devops"),
        name: "Azure DevOps",
        baseUrl: "https://dev.azure.com",
      },
      remoteName: "origin",
      remoteUrl: "https://dev.azure.com/acme/forks/_git/web",
    };
    const services = Layer.mergeAll(
      layerUnusedConfigRpcServices,
      Layer.mock(KnownWorkspaces.KnownWorkspaces)({
        contains: (realPath) => Effect.succeed(realPath.startsWith("/known-project")),
      }),
      Layer.mock(PullRequestService.PullRequestService)({
        isProjectRepository: (host, repository) =>
          Effect.succeed(host === "github.com" && repository === "me/app"),
        isProjectPullRequest: (url) =>
          Effect.succeed(
            [
              "https://github.com/me/app/pull/1",
              "http://code.test:3000/me/app/pulls/7",
              "https://dev.azure.com/acme/site/_git/web/pullrequest/7",
            ].includes(url),
          ),
        withRoutingCredential: (_reference, operation) => operation,
        summary: onHost,
        routing: onHost,
        stack: onHost,
        detail: onHost,
        preview: onHost,
        checks: onHost,
        activity: onHost,
        threadComments: onHost,
        diffFileContents: onHost,
        filesViewed: onHost,
        changeBreakdown: onHost,
        reviewerCandidates: onHost,
        labelCandidates: onHost,
      }),
      Layer.mock(PullRequestReviewGuideService.PullRequestReviewGuideService)({ get: onHost }),
      Layer.mock(IssueService.IssueService)({
        repositoryOutsideProject: ({ host = "github.com", scope, tracker }) =>
          Effect.succeed(tracker === "linear" ? null : { host, repository: scope }),
        detail: onHost,
        comments: onHost,
        templates: onHost,
        candidates: onHost,
      }),
      Layer.mock(SourceControlRepositoryService.SourceControlRepositoryService)({
        lookupRepository: ({ provider, repository }) =>
          repository === "me/missing"
            ? Effect.fail(
                new SourceControlRepositoryError({ provider, operation: "lookup", detail: "404" }),
              )
            : Effect.succeed({
                provider,
                nameWithOwner: repository,
                url: `https://github.com/${repository}`,
                sshUrl: `git@github.com:${repository}.git`,
              }),
      }),
      Layer.mock(SourceControlSignIn.SourceControlSignIn)({ access: onHost, starred: onHost }),
      Layer.mock(GitWorkflowService.GitWorkflowService)({
        resolvePullRequest: ({ cwd, reference }) =>
          cwd === "/known-project/forgejo" || cwd === "/known-project/azure"
            ? (cwd === "/known-project/azure"
                ? azure.sourceControl.getChangeRequest({ cwd, reference, context: azureContext })
                : forgejo.sourceControl.getChangeRequest({ cwd, reference })
              ).pipe(
                Effect.map(({ title, url }) => resolved(title, url)),
                Effect.mapError(
                  ({ detail }) =>
                    new GitManagerError({ operation: "resolvePullRequest", cwd, detail }),
                ),
              )
            : Effect.sync(() => {
                reached.push(reference);
                return resolved(reference === "me:other" ? "me/other" : "me/app");
              }),
      }),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(UsageLimitSources.UsageLimitSources)({}),
      Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/unused" }),
      Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
      Layer.mock(ServerEnvironment.ServerEnvironment)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
    );
    const clientWith = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
      return yield* RpcTest.makeClient(rpcs).pipe(
        Effect.provide(
          layerWsRpc(
            {
              sessionId: AuthSessionId.make("project-repositories-test"),
              subject: "project-repositories-test",
              method: "browser-session-cookie",
              scopes: [...scopes],
            },
            yield* ServerBrowser.ServerBrowser,
            () => Effect.void,
            { secretReferences: true },
          ).pipe(Layer.provide(services), Layer.merge(RpcAuthorization.layer(scopes))),
        ),
      );
    });
    const reader = yield* clientWith([AuthOrchestrationReadScope]);
    const operator = yield* clientWith([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]);

    const projectId = ProjectId.make("project-1");
    const github = SourceControlProviderKind.make("github");
    const outcome = <A, E>(call: Effect.Effect<A, E>) =>
      Effect.exit(call).pipe(Effect.map((exit) => JSON.stringify(exit)));
    const readsOf = (client: typeof reader, repository: string) => {
      const pullRequest = { projectId, host: "github.com", repository, number: 1 };
      const issue = {
        projectId,
        tracker: IssueTrackerKind.make("github"),
        host: "github.com",
        scope: repository,
        key: "1",
      };
      const onGitHub = { provider: github, host: "github.com", repository };
      return {
        summary: outcome(client[WS_METHODS.pullRequestsSummary](pullRequest)),
        routing: outcome(client[WS_METHODS.pullRequestsRouting](pullRequest)),
        stack: outcome(client[WS_METHODS.pullRequestsStack](pullRequest)),
        detail: outcome(client[WS_METHODS.pullRequestsDetail](pullRequest)),
        preview: outcome(client[WS_METHODS.pullRequestsPreview](pullRequest)),
        checks: outcome(client[WS_METHODS.pullRequestsChecks](pullRequest)),
        activity: outcome(client[WS_METHODS.pullRequestsActivity](pullRequest)),
        reviewGuide: outcome(client[WS_METHODS.pullRequestsReviewGuide](pullRequest)),
        threadComments: outcome(
          client[WS_METHODS.pullRequestsThreadComments]({
            ...pullRequest,
            threadId: "thread",
            cursor: "cursor",
          }),
        ),
        diffFileContents: outcome(
          client[WS_METHODS.pullRequestsDiffFileContents]({
            ...pullRequest,
            changeType: "change",
            newPath: "a.ts",
            oldPath: "a.ts",
          }),
        ),
        filesViewed: outcome(client[WS_METHODS.pullRequestsFilesViewed](pullRequest)),
        changeBreakdown: outcome(client[WS_METHODS.pullRequestsChangeBreakdown](pullRequest)),
        reviewerCandidates: outcome(client[WS_METHODS.pullRequestsReviewerCandidates](pullRequest)),
        labelCandidates: outcome(client[WS_METHODS.pullRequestsLabelCandidates](pullRequest)),
        issue: outcome(client[WS_METHODS.issuesDetail](issue)),
        issueComments: outcome(client[WS_METHODS.issuesComments]({ ...issue, cursor: "cursor" })),
        issueTemplates: outcome(client[WS_METHODS.issuesTemplates](issue)),
        issueCandidates: outcome(client[WS_METHODS.issuesCandidates](issue)),
        appAccess: outcome(client[WS_METHODS.sourceControlAppAccess](onGitHub)),
        starred: outcome(client[WS_METHODS.sourceControlStarred](onGitHub)),
      };
    };
    for (const [name, call] of Object.entries(readsOf(reader, "me/other"))) {
      assert.match(
        yield* call,
        /repository-without-project|is not a project in Yunoo|EnvironmentAuthorizationError/,
        name,
      );
    }
    assert.deepEqual(reached, []);
    const allowed = [
      ...Object.entries(readsOf(reader, "me/app")),
      ...Object.entries(readsOf(operator, "me/other")),
    ];
    for (const [name, call] of allowed) {
      yield* call;
      assert.deepEqual(reached.splice(0), ["host"], name);
    }
    // A standalone tracker's issues belong to no repository.
    yield* Effect.exit(
      reader[WS_METHODS.issuesDetail]({
        projectId,
        tracker: IssueTrackerKind.make("linear"),
        scope: "ENG",
        key: "ENG-1",
      }),
    );
    assert.deepEqual(reached.splice(0), ["host"]);

    const lookup = (client: typeof reader, repository: string) =>
      client[WS_METHODS.sourceControlLookupRepository]({ provider: github, repository });
    assert.equal((yield* lookup(reader, "me/app")).nameWithOwner, "me/app");
    assert.equal((yield* lookup(operator, "me/other")).nameWithOwner, "me/other");
    assert.deepEqual(
      yield* Effect.flip(lookup(reader, "me/other")),
      yield* Effect.flip(lookup(reader, "me/missing")),
    );

    const resolve = (client: typeof reader, reference: string) =>
      Effect.exit(
        client[WS_METHODS.gitResolvePullRequest]({ cwd: "/known-project", reference }),
      ).pipe(Effect.map(() => reached.splice(0)));
    const url = (repository: string) => `https://github.com/${repository}/pull/1`;
    for (const reference of ["1", "#1", "me:branch", url("me/app")]) {
      assert.deepEqual(yield* resolve(reader, reference), [reference]);
    }
    for (const reference of [
      url("me/other"),
      url("me/other").replace("//", "/"),
      "https://github.com/me/other",
    ]) {
      assert.deepEqual(yield* resolve(reader, reference), [], reference);
    }
    // What is read is the address that was checked.
    assert.deepEqual(yield* resolve(reader, `${url("me/other")}/../../../app/pull/1`), [
      url("me/app"),
    ]);
    assert.deepEqual(yield* resolve(operator, url("me/other")), [url("me/other")]);

    // The repository that answered decides, however the reference named it.
    const titleOf = (client: typeof reader, reference: string, cwd = "/known-project/forgejo") =>
      client[WS_METHODS.gitResolvePullRequest]({ cwd, reference }).pipe(
        Effect.match({
          onSuccess: ({ pullRequest }) => pullRequest.title,
          onFailure: (error) => error.message,
        }),
      );
    const refusal = yield* titleOf(reader, url("me/other"));
    assert.match(refusal, /not in a project in Yunoo/);
    assert.equal(yield* titleOf(reader, "me:other", "/known-project"), refusal);
    for (const address of [
      (path: string) => `http://code.test:3000/${path}`,
      (path: string) => `ssh://git@code.test/${path}`,
      (path: string) => `git@code.test:${path}`,
      (path: string) => `code.test:${path}`,
    ]) {
      forgejoRequests.length = 0;
      const own = address("me/app/pulls/7");
      const other = address("me/other/pulls/7");
      assert.equal(yield* titleOf(reader, own), "me/app", own);
      assert.equal(yield* titleOf(reader, other), refusal, other);
      assert.equal(yield* titleOf(operator, other), "me/other", other);
      // One that does not exist reads the same.
      assert.equal(yield* titleOf(reader, address("me/missing/pulls/7")), refusal);
      assert.include(forgejoRequests, "https://code.test:3000/api/v1/repos/me/other/pulls/7");
    }
    assert.equal(yield* titleOf(reader, "7"), "me/app");
    const fork = "/known-project/azure";
    assert.equal(yield* titleOf(reader, "7", fork), "site");
    assert.equal(yield* titleOf(operator, "7", fork), "site");
    assert.equal(yield* titleOf(reader, "8", fork), refusal);
    assert.equal(yield* titleOf(operator, "8", fork), "secret");
  }).pipe(Effect.provide(layerWorkflowRpcTest), Effect.scoped),
);

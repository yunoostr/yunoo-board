import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput, GitRunStackedActionInput } from "./git.ts";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
  mcpClientScopes,
} from "./auth.ts";
import { PeerLinkLinkPairingInput } from "./peerLink.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.providerAuthRemoveMethod]: AuthProvidersManageScope,
  // An MCP sign-in stores a credential for the agent, as an account sign-in does.
  [WS_METHODS.providerMcpSignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignOut]: AuthProvidersManageScope,
  [WS_METHODS.providerMcpSignInComplete]: AuthProvidersManageScope,
  // The Composio key opens the owner's apps to bots; anyone who may read sees its state only.
  [WS_METHODS.composioSetKey]: AuthProvidersManageScope,
  [WS_METHODS.composioDisconnect]: AuthProvidersManageScope,
  // A bot's key is a credential it uses in the owner's name, as a provider's variables are.
  [WS_METHODS.botSecretsCreate]: AuthProvidersManageScope,
  [WS_METHODS.botSecretsUpdate]: AuthProvidersManageScope,
  [WS_METHODS.botSecretsDelete]: AuthProvidersManageScope,
  // What a bot may do in the owner's apps. A bot's credentials are accepted only on /mcp, which has
  // no tool for it: no bot changes its own rights, nor another's.
  [WS_METHODS.appsSetAccess]: AuthSettingsWriteScope,
  [WS_METHODS.appsCut]: AuthSettingsWriteScope,
  [WS_METHODS.appsRestore]: AuthSettingsWriteScope,
  [WS_METHODS.appsDismissPause]: AuthSettingsWriteScope,
  [WS_METHODS.appsClearHistory]: AuthSettingsWriteScope,
  // Connecting an account stores a credential at Composio, as the key does here.
  [WS_METHODS.appsSignIn]: AuthProvidersManageScope,
  [WS_METHODS.appsCancelSignIn]: AuthProvidersManageScope,
  [WS_METHODS.appsDisconnect]: AuthProvidersManageScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  [WS_METHODS.serverDeleteWorkingCopies]: AuthSourceControlWriteScope,
  // Restarts the server, as an update does.
  [WS_METHODS.serverReclaimDatabaseSpace]: AuthEnvironmentMaintainScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckSecretSource]: AuthSettingsWriteScope,
  [WS_METHODS.mcpServersSetAccess]: AuthSettingsWriteScope,
  [WS_METHODS.mcpServersTry]: AuthSettingsWriteScope,
  // Listing models spends the stored API key, so only those who can choose a model may.
  [WS_METHODS.serverListTextGeneratorModels]: AuthSettingsWriteScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesCreate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesComment]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesSetState]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesReact]: AuthSourceControlWriteScope,
  [WS_METHODS.linearUpdateIssues]: AuthSourceControlWriteScope,
  // A tracker credential and a project's binding are settings, saved under the same grant.
  [WS_METHODS.issueTrackersConnect]: AuthSettingsWriteScope,
  [WS_METHODS.issueTrackersBindProject]: AuthSettingsWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadsMoveWorkspace]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlStar]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.workspaceAddTaskFolderRepository]: AuthSourceControlWriteScope,
  // The server runs an approved layout command: approving one is running code there, as a terminal does.
  [WS_METHODS.workspaceApproveLayoutCommands]: AuthTerminalOperateScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  // A bot's instructions and permission mode drive the agents it runs: Settings' bar.
  [WS_METHODS.botsCreate]: AuthSettingsWriteScope,
  [WS_METHODS.botsUpdate]: AuthSettingsWriteScope,
  [WS_METHODS.botsSetPicture]: AuthSettingsWriteScope,
  [WS_METHODS.botsDelete]: AuthSettingsWriteScope,
  [WS_METHODS.botsSetLayout]: AuthSettingsWriteScope,
  // Which bots are together, so who can write to whom: never a bot's to change.
  [WS_METHODS.spacesCreate]: AuthSettingsWriteScope,
  [WS_METHODS.spacesUpdate]: AuthSettingsWriteScope,
  [WS_METHODS.spacesReorder]: AuthSettingsWriteScope,
  [WS_METHODS.spacesDelete]: AuthSettingsWriteScope,
  // A skill is read by the bot's agents, and an import reads a folder of the server's machine.
  [WS_METHODS.botsCreateSkill]: AuthSettingsWriteScope,
  [WS_METHODS.botsImportSkill]: AuthSettingsWriteScope,
  [WS_METHODS.botsSetSkillCategory]: AuthSettingsWriteScope,
  [WS_METHODS.botsShareSkill]: AuthSettingsWriteScope,
  [WS_METHODS.botsSaveSkill]: AuthSettingsWriteScope,
  // Hands back every file of the folder, as an edit does.
  [WS_METHODS.botsReadSkillFiles]: AuthSettingsWriteScope,
  // A draft is a skill folder a bot writes, and its threads run with the bot's rights.
  [WS_METHODS.botsStartSkillDraft]: AuthSettingsWriteScope,
  [WS_METHODS.botsMergeSkill]: AuthSettingsWriteScope,
  // Reads a repository from the Internet and installs instructions for agents.
  [WS_METHODS.botsGithubPreview]: AuthSettingsWriteScope,
  [WS_METHODS.botsGithubInstall]: AuthSettingsWriteScope,
  [WS_METHODS.botsGithubUpdatePreview]: AuthSettingsWriteScope,
  [WS_METHODS.botsGithubGoBack]: AuthSettingsWriteScope,
  [WS_METHODS.botsReadSkillDraft]: AuthSettingsWriteScope,
  [WS_METHODS.botsWriteSkillDraft]: AuthSettingsWriteScope,
  [WS_METHODS.botsDiscardSkillDraft]: AuthSettingsWriteScope,
  [WS_METHODS.botsTrySkillDraft]: AuthSettingsWriteScope,
  [WS_METHODS.botsEndSkillTrial]: AuthSettingsWriteScope,
  // Keeping one version replaces files in other tools' and projects' folders.
  [WS_METHODS.botsSkillSyncPlan]: AuthSettingsWriteScope,
  [WS_METHODS.botsSkillSyncApply]: AuthSettingsWriteScope,
  [WS_METHODS.botsSkillSyncRestore]: AuthSettingsWriteScope,
  [WS_METHODS.botsSkillSyncRevert]: AuthSettingsWriteScope,
  [WS_METHODS.botsSkillSyncRevertPlan]: AuthSettingsWriteScope,
  [WS_METHODS.botsSkillSyncPrune]: AuthSettingsWriteScope,
  // Read and done are the owner's triage of decisions on threads, as visiting a thread is.
  [WS_METHODS.inboxMarkRead]: AuthOrchestrationOperateScope,
  [WS_METHODS.inboxMarkDone]: AuthOrchestrationOperateScope,
  [WS_METHODS.yunooIssuesCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.yunooIssuesUpdate]: AuthOrchestrationOperateScope,
  [WS_METHODS.yunooIssuesComment]: AuthOrchestrationOperateScope,
  [WS_METHODS.yunooIssuesDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.yunooIssuesSetProjectKey]: AuthOrchestrationOperateScope,
  [WS_METHODS.yunooIssuesSaveView]: AuthOrchestrationOperateScope,
  [WS_METHODS.yunooIssuesDeleteView]: AuthOrchestrationOperateScope,
  [WS_METHODS.yunooIssuesDecidePlan]: AuthOrchestrationOperateScope,
  // Drawing is work on a thread or its project, as an issue is.
  [WS_METHODS.designApply]: AuthOrchestrationOperateScope,
  [WS_METHODS.designRestoreVersion]: AuthOrchestrationOperateScope,
  [WS_METHODS.designCopyVersion]: AuthOrchestrationOperateScope,
  [WS_METHODS.designUndoComments]: AuthOrchestrationOperateScope,
  [WS_METHODS.designKeepComments]: AuthOrchestrationOperateScope,
  [WS_METHODS.designAddAsset]: AuthOrchestrationOperateScope,
  [WS_METHODS.botsDecideExchange]: AuthOrchestrationOperateScope,
  [WS_METHODS.botsHandleSilentTask]: AuthOrchestrationOperateScope,
  // Speaks as the owner. A bot's credentials are accepted only on /mcp, which has no tool for it.
  [WS_METHODS.botsAnswerInPlace]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // An answer, a resume and a cancel each decide what a run's agents do next. Saying that one has
  // stopped ends what a cancel began.
  [WS_METHODS.workflowsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsResume]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsSayStopped]: AuthOrchestrationOperateScope,
  // The server runs this file: saving it is running code there, as a terminal does.
  [WS_METHODS.workflowsSaveDefinition]: AuthTerminalOperateScope,
  [WS_METHODS.workflowsDeleteDefinition]: AuthTerminalOperateScope,
  // Lets the server run every file of the folder, or stops it. No bot can call either.
  [WS_METHODS.workflowsAllowFiles]: AuthTerminalOperateScope,
  [WS_METHODS.workflowsStopFiles]: AuthTerminalOperateScope,
  // A graph runs no code of its own, so changing one asks what a scheduled task asks. A bot
  // thread's credentials are accepted only on /mcp, which has no tool for these.
  [WS_METHODS.automationsCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsUpdateDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsRestartDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsPublish]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsPauseAll]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsResumeAll]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsDelete]: AuthOrchestrationOperateScope,
  // Deciding on what a bot prepared publishes, or takes it away: as much as doing it by hand.
  [WS_METHODS.automationsApplyProposal]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsKeepProposal]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsRefuseProposal]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsAskBot]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsRunNow]: AuthOrchestrationOperateScope,
  // A try reads the trackers as the project's account does.
  [WS_METHODS.automationsTry]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsInboxDone]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsRotateHook]: AuthOrchestrationOperateScope,
  [WS_METHODS.automationsSetHookKey]: AuthOrchestrationOperateScope,
  // It lets anyone on the Internet reach this server: as much as giving access to it.
  [WS_METHODS.automationsSetHookInternet]: AuthAccessWriteScope,
  [WS_METHODS.automationsKeepExample]: AuthOrchestrationOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairClient]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairLink]: AuthAccessWriteScope,
  // Moving a thread ends its work here and starts it on the linked environment.
  [WS_METHODS.threadHandoffStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffAdopt]: AuthOrchestrationOperateScope,
  // Send stores and sends a report from a thread's turn: the bar of running that thread.
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);
const decodeLinkPairing = Schema.decodeUnknownSync(PeerLinkLinkPairingInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  // Handing out access takes holding it: the caller gets back a credential it can spend itself.
  if (method === WS_METHODS.peerLinksPairLink && input !== undefined) {
    const held = mcpClientScopes(decodeLinkPairing(input).access);
    return [AuthAccessWriteScope, ...held];
  }
  // Checking a secret source resolves a caller-named reference and applies it to providers.
  if (method === WS_METHODS.serverCheckSecretSource) {
    return [AuthSettingsWriteScope, AuthProvidersManageScope];
  }
  // The same bar as a settings patch that adds a server: it reaches agents, and can run a command.
  if (method === WS_METHODS.mcpServersSetAccess || method === WS_METHODS.mcpServersTry) {
    return [AuthSettingsWriteScope, AuthProvidersManageScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}

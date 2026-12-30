import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  ThreadId,
  type MessageId,
} from "@yunoo/contracts";
import { StackActions, useNavigation, useRoute } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { Menu } from "../../components/ui/Menu";
import * as Dialog from "../../components/ui/Dialog";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import { composerContextSendBlockReason } from "../../lib/composerContext";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveSelectableModelSelection,
} from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { abortComposerDraftOperations } from "../../state/composerDraftOperations";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";
import { useProjects, useEnvironmentServerConfig } from "../../state/entities";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import {
  clearComposerDraftContent,
  composerContextImportsAtom,
  composerDraftsAtom,
  composerDraftsLoadedAtom,
  findBotTaskDraftKey,
  getComposerDraftSnapshot,
  scheduleUnusedComposerAttachmentCleanup,
} from "../../state/use-composer-drafts";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import {
  useRemoteConnections,
  useRemoteEnvironmentRuntime,
} from "../../state/use-remote-environment-registry";
import { connectionTone } from "../connection/connectionTone";
import { runtimeConnectionErrorText } from "../connection/environmentStatusText";
import { draftThreadShell } from "../threads/draft-thread-shell";
import { useNewTaskFlow } from "../threads/new-task-flow-provider";
import {
  botTaskFlowKey,
  readNewTaskFlowState,
  updateNewTaskFlowState,
} from "../threads/new-task-flow-state";
import { ThreadScreenBinding, ThreadScreenFallback } from "../threads/ThreadScreenHost";
import { botLaunchProject, botLaunchProjects } from "./bot-page.logic";

/** The page slides in over the closing sheet; the keyboard waits for it to settle. */
const FOCUS_AFTER_OPEN_MS = 500;

export interface BotTaskComposerBody {
  readonly headerInset: number;
  readonly bottomInset: number;
  readonly focusComposer: () => void;
}

/**
 * The composer of a bot's page: the new-task draft of the app, stamped with the bot, so the task
 * is created for it and shows among its tasks. Sending opens the new task's chat.
 */
export function BotTaskComposer(props: {
  readonly entry: DirectoryBot;
  readonly header: ReactNode;
  readonly renderBody: (body: BotTaskComposerBody) => ReactNode;
  /** Stands in while the bot has no project, or its machine no model, to start a task with. */
  readonly renderUnavailable: (reason: "project" | "model") => ReactNode;
  /** Gives the composer the focus once, the first time it can type. */
  readonly focusOnOpen?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const route = useRoute();
  const flow = useNewTaskFlow();
  const projects = useProjects();
  const { entry } = props;
  const { environmentId } = entry;
  const flowKey = botTaskFlowKey(route.key, {
    environmentId: String(environmentId),
    botId: String(entry.bot.id),
  });
  const draftsLoaded = useAtomValue(composerDraftsLoadedAtom);
  const [metadata, setMetadata] = useState(makeTurnCommandMetadata);
  const promptInputRef = useRef<ComposerEditorHandle>(null);

  const choices = botLaunchProjects({
    environmentId,
    botProjects: entry.bot.projects,
    projects,
  });
  const { selectedProject, draftKey, setProject } = flow;
  const launchProject = botLaunchProject(
    choices,
    selectedProject?.environmentId === environmentId ? selectedProject.id : undefined,
  );

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- binds the page's draft to the bot's project once the saved drafts have loaded, and again after a send clears it
  useEffect(() => {
    if (!draftsLoaded || launchProject === null) return;
    if (readNewTaskFlowState(flowKey).draftKey === null) {
      const saved = findBotTaskDraftKey(appAtomRegistry.get(composerDraftsAtom), {
        environmentId,
        botId: entry.bot.id,
      });
      if (saved !== null) updateNewTaskFlowState(flowKey, { draftKey: saved });
    }
    const shown =
      draftKey !== null &&
      selectedProject?.environmentId === launchProject.environmentId &&
      selectedProject.id === launchProject.id;
    if (!shown) setProject(launchProject);
  }, [
    draftsLoaded,
    draftKey,
    entry.bot.id,
    environmentId,
    flowKey,
    launchProject,
    selectedProject,
    setProject,
  ]);

  const composerReady = selectedProject !== null && flow.selectedModel !== null;
  const focusPending = useRef(props.focusOnOpen === true);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- focuses the native editor once the sheet that opened this page has finished closing
  useEffect(() => {
    if (!focusPending.current || !composerReady) return;
    const timer = setTimeout(() => {
      focusPending.current = false;
      promptInputRef.current?.focus();
      // Spent: a restored navigation state or a deep link must not raise the keyboard again.
      navigation.setParams({ focusComposer: undefined, view: "threads" });
    }, FOCUS_AFTER_OPEN_MS);
    return () => clearTimeout(timer);
  }, [composerReady, navigation]);

  const { onReconnectEnvironment } = useRemoteConnections();
  const runtime = useRemoteEnvironmentRuntime(environmentId);
  const connectionState = runtime?.connectionState ?? "offline";
  const environmentConnected = connectionState === "connected";
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const attachmentBlockReason = composerAttachmentUploadBlockReason(
    {
      environmentId,
      attachments: flow.attachments,
      connected: environmentConnected,
      serverConfig,
      states: uploadStates,
    },
    m,
  );
  const attachmentsUploading =
    environmentConnected &&
    composerAttachmentsStillUploading({
      environmentId,
      attachments: flow.attachments,
      serverConfig,
      states: uploadStates,
    });
  const queuesInsteadOfStarting = !environmentConnected || attachmentsUploading;
  const contextImports = useAtomValue(composerContextImportsAtom);
  const isImportingContext = draftKey !== null && contextImports[draftKey] === true;
  const interactionLocked = flow.submitting || isImportingContext;

  const { onPickDraftMedia, onPickDraftFiles, onNativePasteImages, onNativePasteText } =
    useComposerAttachmentActions({
      draftKey,
      serverConfig,
      locked: interactionLocked,
    });

  async function handleStart(): Promise<MessageId | null> {
    const project = flow.selectedProject;
    const key = flow.draftKey;
    if (!project || !key || interactionLocked) return null;
    if (
      environmentConnected &&
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return null;
    }
    const draft = getComposerDraftSnapshot(key);
    if (appAtomRegistry.get(composerContextImportsAtom)[key]) return null;
    const modelSelection =
      resolveSelectableModelSelection(serverConfig, draft.modelSelection ?? null, project.id) ??
      flow.selectedModel;
    if (
      attachmentBlockReason !== null ||
      !modelSelection ||
      (draft.text.trim().length === 0 && draft.attachments.length === 0)
    ) {
      return null;
    }
    if (
      environmentConnected &&
      isModelSelectionUnavailable(serverConfig, modelSelection, project.id)
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        modelSelection,
        project.id,
      );
      Dialog.alert(title, detail);
      return null;
    }
    if (draft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        gt`Too many attachments`,
        gt`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
      );
      return null;
    }
    const contextBlockReason = composerContextSendBlockReason(draft.context);
    if (contextBlockReason) {
      Dialog.alert(gt`Too much context`, contextBlockReason);
      return null;
    }
    const message = flow.buildPendingTaskMessage(metadata, {
      currentCheckoutBranch: queuesInsteadOfStarting ? null : flow.currentCheckoutBranchName,
    });
    if (!message) return null;
    flow.setSubmitting(true);
    const queued = await settlePromise(() => enqueueThreadOutboxMessage(message));
    flow.setSubmitting(false);
    if (AsyncResult.isFailure(queued)) {
      Dialog.alert(
        gt`Could not queue task`,
        errorDisplayMessage(squashAtomCommandFailure(queued), m) ??
          gt`The task could not be saved to the outbox.`,
      );
      return null;
    }
    promptInputRef.current?.blur();
    abortComposerDraftOperations(key);
    const snapshot = getComposerDraftSnapshot(key);
    clearComposerDraftContent(key, {
      clearModelSelection: true,
      clearWorkspaceSelection: true,
      deferAttachmentCleanup: true,
    });
    scheduleUnusedComposerAttachmentCleanup(snapshot.attachments);
    updateNewTaskFlowState(flowKey, { draftKey: null });
    setMetadata(makeTurnCommandMetadata());
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(message.environmentId),
        threadId: String(message.threadId),
      }),
    );
    return message.messageId;
  }

  const body = (headerInset: number, bottomInset: number) =>
    props.renderBody({
      headerInset,
      bottomInset,
      focusComposer: () => promptInputRef.current?.focus(),
    });

  if (choices.length === 0 || (selectedProject !== null && !flow.selectedModel)) {
    return (
      <ThreadScreenFallback header={props.header}>
        {props.renderUnavailable(choices.length === 0 ? "project" : "model")}
      </ThreadScreenFallback>
    );
  }
  // The draft binds in the effect above; until then the surface stays as it was.
  if (!selectedProject || !flow.selectedModel) return null;

  const projectLabel = launchProject?.title ?? selectedProject.title;
  const projectChip = (
    <ComposerInlineControl
      accessibilityLabel={gt`Project: ${{ project: projectLabel }}`}
      icon="folder"
      label={projectLabel}
      maxWidth={160}
      disabled={interactionLocked}
      static={choices.length < 2}
      showChevron={choices.length > 1}
    />
  );
  const toolbarControl =
    choices.length < 2 ? (
      projectChip
    ) : (
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Project: ${{ project: projectLabel }}`}
        title={gt`Project`}
        actions={choices.map((project) => ({
          id: project.id,
          title: project.title,
          state: project.id === selectedProject.id ? ("on" as const) : ("off" as const),
        }))}
        onPressAction={({ nativeEvent }) => {
          const next = choices.find((project) => project.id === nativeEvent.event);
          if (next) setProject(next);
        }}
      >
        {projectChip}
      </Menu>
    );

  const thread = draftThreadShell(
    {
      environmentId,
      projectId: selectedProject.id,
      threadId: ThreadId.make(metadata.threadId),
      modelSelection: flow.selectedModel,
      runtimeMode: flow.runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: flow.selectedBranchName,
      worktreePath: flow.selectedWorktreePath,
      createdAt: metadata.createdAt,
    },
    m,
  );
  return (
    <ThreadScreenBinding
      environmentId={environmentId}
      header={props.header}
      draftMode={{
        content: body,
        controls: () => null,
        editorRef: promptInputRef,
        sendBlockedReason: flow.submitting ? gt`Starting the thread…` : null,
        interactionLocked,
        placeholder: gt`New task for ${{ name: entry.bot.name }}…`,
        toolbarControl,
      }}
      canOperateThread={canOperate}
      selectedThread={thread}
      selectedThreadDetailRef={null}
      contentPresentation={{ kind: "ready" }}
      screenTone={connectionTone(connectionState, m)}
      connectionError={runtime ? runtimeConnectionErrorText(runtime, m) : null}
      environmentLabel={entry.environmentLabel}
      feedbackSubmissions={[]}
      onDismissFeedback={() => {}}
      selectedThreadFeed={[]}
      activityRun={null}
      activeWorkStartedAt={null}
      isCompacting={false}
      creationState={null}
      activePendingApproval={null}
      activePendingApprovals={[]}
      respondingApprovalId={null}
      activePendingUserInput={null}
      activePendingUserInputDrafts={{}}
      activePendingUserInputAnswers={null}
      respondingUserInputId={null}
      connectionStateLabel={connectionState}
      activeThreadBusy={false}
      canStopThread={false}
      queuedRunEdit={null}
      composerDraftKey={draftKey}
      followUpBehavior="queue"
      canSteerActiveTurn={false}
      isSavingQueuedEdit={false}
      onCancelQueuedRunEdit={() => {}}
      onRemoveQueuedEditAttachment={() => {}}
      projectWorkspaceRoot={selectedProject.workspaceRoot}
      threadCwd={flow.workspaceCwd}
      selectedThreadQueueCount={0}
      queuedMessages={[]}
      dispatchingMessageId={null}
      serverConfig={serverConfig}
      usesAutomaticContentInsets
      onOpenConnectionEditor={() => navigation.navigate("Connections")}
      onChangeDraftMessage={flow.setPrompt}
      onPickDraftMedia={onPickDraftMedia}
      onPickDraftFiles={onPickDraftFiles}
      onNativePasteImages={onNativePasteImages}
      onNativePasteText={onNativePasteText}
      onRemoveDraftImage={flow.removeAttachment}
      onStopThread={() => {}}
      onResumeQueue={null}
      onSendMessage={handleStart}
      offersSideChat={false}
      onSendCommand={async () => null}
      onReconnectEnvironment={() => onReconnectEnvironment(environmentId)}
      canSwitchThreadProvider={false}
      onRespondToApproval={async () => {}}
      onSelectUserInputOption={() => false}
      onChangeUserInputCustomAnswer={() => {}}
      onSubmitUserInput={async () => {}}
      onDismissUserInput={async () => {}}
    />
  );
}

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import type { ComposerTextPaste } from "../../native/YunooComposerEditor.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { settlePromise, squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import {
  isSkillReloadCommand,
  resolveProviderSlashCommandsForCwd,
} from "@yunoo/client-runtime/providerSkills";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { clampFileAttachmentUploadBytes } from "@yunoo/client-runtime/state/attachments";
import { pastedTextDisposition, replaceTextSelection } from "@yunoo/client-runtime/text-paste";
import {
  AuthOrchestrationOperateScope,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type ServerConfig as YunooServerConfig,
  type UsageLimitsReport,
} from "@yunoo/contracts";
import {
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  isUsageLimitsCommand,
} from "@yunoo/shared/usageLimits";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { Keyboard, Platform, View } from "react-native";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { filePreviewGallery } from "../../lib/filePreviewGallery";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  getComposerDraftSnapshot,
  setComposerDraftReplyTo,
  setComposerDraftText,
  composerContextImportsAtom,
  countComposerDraftAttachmentsAfterSelection,
  useComposerDraft,
  useComposerDraftResetGeneration,
} from "../../state/use-composer-drafts";
import { ComposerReplyQuote } from "./MessageQuote";
import { keptQueuedEditAttachments, type QueuedRunEdit } from "../../state/queued-run-edit";
import type { ComposerDocumentAttachment } from "../../lib/composerContext";
import { isHiddenInDemo, takesAttachments } from "../../state/demo.logic";
import { useProject, useProjects, useVisibleThreadShells } from "../../state/entities";
import { useMentionableEnvironments } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useEnvironmentScopeDenied } from "../../state/session";
import { scopeProjectRef } from "@yunoo/client-runtime/environment";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import {
  ComposerAttachmentStrip,
  ComposerAttachmentThumbnail,
} from "../../components/ComposerAttachmentStrip";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import {
  COMPOSER_BOTTOM_GUTTER,
  COMPOSER_TRANSITION_DURATION_MS,
  ComposerSurface,
  INLINE_EDITOR_MIN_WIDTH,
  useComposerChrome,
  useCompactComposerEditor,
} from "../../components/ComposerSurface";
import { fileRoutePathSegments } from "../files/filePath";
import {
  ComposerActionButton,
  ComposerInlineControl,
  ComposerToolbarRow,
} from "../../components/ComposerToolbar";
import { formatTokens } from "@yunoo/shared/usageFormat";
import { ComposerModelControl } from "../../components/ComposerModelControl";
import {
  composerStripAttachments,
  type DraftComposerFileAttachment,
  type ComposerMediaSource,
} from "../../lib/composerImages";
import { composerAttachmentUploadKey } from "../../lib/composerAttachmentUploadQueue";
import {
  buildModelOptions,
  isModelSelectionUnavailable,
  serverConfigForCwd,
} from "../../lib/modelOptions";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { Menu } from "../../components/ui/Menu";
import {
  composerRunsDraftLocally,
  type ActiveTurnComposerAction,
} from "@yunoo/client-runtime/state/composer-dispatch";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  composerTrailingActions,
  resolveComposerSendPresentation,
  type ComposerSendPresentation,
} from "./composerSendPresentation";
import { useSubmitAfterNativeImages } from "./useSubmitAfterNativeImages";
import { ComposerCommandPopover } from "./ComposerCommandPopover";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";
import { ComposerQueuedEditAttachments } from "./ComposerQueuedEdit";
import { useComposerCommandMenu } from "./use-composer-command-menu";
import type { ComposerEnvironmentCandidate } from "@yunoo/client-runtime/composerThreadItems";
import { offersLinkedEnvironments } from "@yunoo/client-runtime/link-request";
import {
  ComposerDictationCancelAction,
  ComposerDictationDraftContent,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import {
  ChatComposer,
  ChatFieldButton,
  ChatMicButton,
  ChatSendButton,
  useChatDictationFocus,
  useChatFieldEditor,
  useChatFieldText,
} from "../../new-design/chat/ChatComposer";
import { ChatComposerSheet } from "../../new-design/chat/ChatComposerSheet";
import { useChatDesign } from "../../new-design/chat/chatContext";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { insertIntoDraft, putCommandFirst } from "../../new-design/chat/composerInsertion";
import { perfProbe } from "../development/perf-probe-hooks";
import {
  useThreadSettingsSheetPresentation,
  type NavigationWithFinishTransitioning,
} from "./use-thread-settings-sheet-presentation";

export const COMPOSER_COLLAPSED_CHROME = 60;
export const THREAD_COMPOSER_BOTTOM_GUTTER = COMPOSER_BOTTOM_GUTTER;

const NO_MACHINES: ReadonlyArray<ComposerEnvironmentCandidate> = [];

export interface ThreadComposerProps {
  readonly isDraft?: boolean;
  readonly canOperateThread: boolean;
  readonly placeholder: string;
  /** Shown in the toolbar in place of the model control. */
  readonly toolbarControl?: ReactNode;
  readonly contentMaxWidth?: number;
  readonly draftControls?: ReactNode;
  readonly bottomInset?: number;
  readonly connectionState: RemoteClientConnectionState;
  readonly environmentLabel: string | null;
  readonly selectedThread: EnvironmentThreadShell;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly hasCompactableConversation: boolean;
  /** Set while the next send compacts the thread first. */
  readonly compactBeforeSend?: {
    readonly tokens: number;
    readonly keepFullHistory: boolean;
    readonly toggleKeepFullHistory: () => void;
  } | null;
  /** Arms a fresh session for the next message; absent where `/clear` is unavailable. */
  readonly onFreshSession?: () => void;
  readonly offersSideChat?: boolean;
  readonly serverConfig: YunooServerConfig | null;
  readonly queueCount: number;
  readonly activeThreadBusy: boolean;
  /** Sending declines a pending approval and redirects the agent, so `/side` is plain text. */
  readonly redirectsApproval: boolean;
  readonly canStopThread: boolean;
  readonly environmentId: EnvironmentId;
  readonly projectCwd: string | null;
  readonly sendBlockedReason?: string | null;
  readonly interactionLocked?: boolean;
  readonly draftKey?: string;
  readonly queuedEdit?: {
    readonly edit: QueuedRunEdit;
    readonly saving: boolean;
    readonly onRemoveExistingAttachment: (attachmentId: string) => void;
  } | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly hidden: boolean;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<void>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  /** Present while the thread's queue is held. */
  readonly onResumeQueue: (() => Promise<void>) | null;
  /** `stillSendable` reports whether the draft is unchanged after any wait before sending. */
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
  ) => Promise<MessageId | null>;
  readonly onShowUsageLimits: (report: UsageLimitsReport | null) => void;
  readonly canSwitchProvider: boolean;
  readonly onHeightChange?: (height: number) => void;
  readonly onEditorFocusChange?: (focused: boolean) => void;
}

const COMPOSER_ATTACHMENT_ENTERING =
  Platform.OS === "android"
    ? FadeIn.duration(160)
    : FadeIn.delay(COMPOSER_TRANSITION_DURATION_MS).duration(160).reduceMotion(ReduceMotion.System);

const FOLLOW_UP_ACTION_LABEL = {
  queue: msg({ context: "verb, send after the current turn" })`Queue`,
  steer: msg("Steer now"),
  restart: msg("Restart turn"),
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  queue: msg("Run after the current turn"),
  steer: msg("Interrupt what the agent is doing"),
  restart: msg("Start the turn over with this message"),
} as const;

const usageLimitsNow = (selection: ModelSelection, serverConfig: YunooServerConfig | null) =>
  collectProviderUsageLimits(
    selection.instanceId,
    serverConfig?.providers ?? [],
    serverConfig?.usageLimitSources ?? [],
    Date.now(),
    selection.model,
  );

function SendActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly presentation: ComposerSendPresentation;
  readonly disabled: boolean;
  readonly onSend: (followUp?: ActiveTurnComposerAction) => void;
}) {
  const { presentation } = props;
  const gt = useGT();
  const m = useMessages();
  const inChat = useChatDesign() !== null;
  const button = inChat ? (
    <ChatSendButton
      label={props.accessibilityLabel}
      icon={presentation.icon}
      disabled={props.disabled}
      onPress={() => props.onSend()}
    />
  ) : (
    <ComposerActionButton
      accessibilityLabel={props.accessibilityLabel}
      size={props.size}
      icon={presentation.icon}
      variant="primary"
      disabled={props.disabled}
      onPress={() => props.onSend()}
    />
  );
  if (!presentation.offersFollowUpChoice || presentation.action === null || props.disabled) {
    return button;
  }
  const actions = [presentation.action, presentation.alternate].filter(
    (action): action is ActiveTurnComposerAction => action !== null,
  );
  return (
    <Menu
      accessibilityLabel={gt`Choose how to send this message`}
      shouldOpenOnLongPress
      actions={actions.map((action) => ({
        id: action,
        title: m(FOLLOW_UP_ACTION_LABEL[action]),
        subtitle: m(FOLLOW_UP_ACTION_SUBTITLE[action]),
        state: action === presentation.action ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) =>
        props.onSend(nativeEvent.event as ActiveTurnComposerAction)
      }
    >
      {button}
    </Menu>
  );
}

export const ThreadComposer = function ThreadComposer(props: ThreadComposerProps) {
  const gt = useGT();
  const messages = useMessages();
  const project = useProject(scopeProjectRef(props.environmentId, props.selectedThread.projectId));
  const projects = useProjects();
  const { themeVariables: materialTheme } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const navigation = useNavigation();
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useComposerTextRole();
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  const [isFocused, setIsFocused] = useState(false);
  const pendingPastedTextAttachmentCountRef = useRef(0);
  const pendingNativeImagePasteCountRef = useRef(0);
  const [pendingNativeImageCount, setPendingNativeImageCount] = useState(0);
  const [pendingPastedTextAttachmentCount, setPendingPastedTextAttachmentCount] = useState(0);
  const settingsRoutePresentedRef = useRef(false);
  const settingsSheetPresentation = useThreadSettingsSheetPresentation({
    editorRef: inputRef,
    onPresent: () => {
      if (settingsRoutePresentedRef.current) return;
      settingsRoutePresentedRef.current = true;
      // The draft composer edits the new-task flow, which owns its own settings route.
      navigation.dispatch(
        props.isDraft
          ? StackActions.push("NewTaskThreadSettings")
          : StackActions.push("ThreadSettingsSheet", {
              environmentId: props.environmentId,
              threadId: props.selectedThread.id,
              draftKey: composerDraftKey,
            } satisfies ExistingThreadSettingsRouteParams),
      );
    },
  });
  const disposeSettingsSheetPresentation = useEffectEvent(settingsSheetPresentation.dispose);
  const wasExpandedBeforePreviewRef = useRef(false);
  const inFlightThreadIdsRef = useRef(new Set<string>());

  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const composerOwnerKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const composerDraftKey = props.draftKey ?? composerOwnerKey;
  const readResetGeneration = useComposerDraftResetGeneration(composerDraftKey);
  const {
    text: draftMessage,
    attachments: draftAttachments,
    context: draftContext,
    replyTo: draftReplyTo,
  } = useComposerDraft(composerDraftKey);
  const queuedEdit = props.queuedEdit ?? null;
  const queuedEditAttachments =
    queuedEdit === null ? [] : keptQueuedEditAttachments(queuedEdit.edit, draftContext);
  const hasContent =
    draftMessage.trim().length > 0 ||
    draftAttachments.length > 0 ||
    queuedEditAttachments.length > 0;
  const onResumeQueue = props.onResumeQueue;
  const [resumingQueue, setResumingQueue] = useState(false);
  const showResumeAction =
    !hasContent && !props.canStopThread && queuedEdit === null && onResumeQueue !== null;
  const handleResumeQueue = async () => {
    if (resumingQueue || onResumeQueue === null) return;
    setResumingQueue(true);
    await onResumeQueue();
    setResumingQueue(false);
  };

  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const stripAttachments = composerStripAttachments(
    draftAttachments,
    (attachment) => uploadStates[composerAttachmentUploadKey(props.environmentId, attachment.id)],
  );
  const attachmentsUploading =
    props.connectionState === "connected" &&
    composerAttachmentsStillUploading({
      environmentId: props.environmentId,
      attachments: draftAttachments,
      serverConfig: props.serverConfig,
      states: uploadStates,
    });
  const currentModelSelection = props.selectedThread.modelSelection;
  const modelUnavailable =
    props.connectionState === "connected" &&
    isModelSelectionUnavailable(
      props.serverConfig,
      currentModelSelection,
      props.selectedThread.projectId,
    );
  const selectedProviderStatus = (() => {
    if (!props.serverConfig) return null;
    return (
      props.serverConfig.providers.find(
        (p) => p.instanceId === props.selectedThread.modelSelection.instanceId,
      ) ?? null
    );
  })();
  const openDraftDocument = (attachment: ComposerDocumentAttachment) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadAttachment", {
      environmentId: String(props.environmentId),
      threadId: String(props.selectedThread.id),
      attachmentId: attachment.attachmentId,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: String(attachment.sizeBytes),
      draftKey: composerDraftKey,
    });
  };
  const { onSendMessage, onChangeDraftMessage, onShowUsageLimits } = props;
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  // Updating a queued message saves `/usage-limits` as its text.
  const usageLimitsOffered =
    queuedEdit === null &&
    selectedProviderStatus !== null &&
    hasProviderUsageLimits(
      selectedProviderStatus.driver,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
    );
  const draftRunsLocally = composerRunsDraftLocally({
    text: draftMessage,
    holdsOnlyText: draftAttachments.length === 0 && draftReplyTo === undefined,
    // A redirect's text answers its approval, so `/side` there is that text.
    sideChat: !props.redirectsApproval,
    usageLimits: usageLimitsOffered,
    codexFeedback: selectedProviderStatus?.driver === "codex",
    freshSession: props.onFreshSession !== undefined && draftContext === undefined,
  });
  const sendPresentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: queuedEdit !== null,
      running: props.activeThreadBusy && !draftRunsLocally,
      canSteer: props.canSteerActiveTurn,
      followUpBehavior: props.followUpBehavior,
      deliveryDeferred:
        !draftRunsLocally &&
        (props.connectionState !== "connected" || props.queueCount > 0 || attachmentsUploading),
    },
    messages,
  );
  const sendLabel = sendPresentation.label;
  const openUsageLimits = () => {
    const report = usageLimitsNow(currentModelSelection, props.serverConfig);
    onShowUsageLimits(report);
    if (!report) {
      Dialog.alert(
        gt`Usage limits unavailable`,
        gt`This provider does not currently report limits.`,
      );
    }
    return report !== null;
  };

  const mentionableEnvironments = useMentionableEnvironments();
  // Mentions name any model for the agent, so they aren't limited to models this thread can switch to.
  const mentionModelOptions = buildModelOptions(
    props.serverConfig,
    currentModelSelection,
    undefined,
    props.selectedThread.projectId,
  );
  const composerMenu = useComposerCommandMenu({
    projects,
    draftMessage: draftMessage,
    ownerKey: composerDraftKey,
    environmentId: props.environmentId,
    threadShells: useVisibleThreadShells(),
    environments: offersLinkedEnvironments(props.serverConfig)
      ? mentionableEnvironments
      : NO_MACHINES,
    linkedEnvironments: useLinkedEnvironments(props.environmentId),
    currentThreadId: props.selectedThread.id,
    projectCwd: props.projectCwd,
    pullRequestProjectId: props.serverConfig ? (project?.id ?? null) : null,
    pullRequestRepository: project?.repositoryIdentity?.displayName ?? null,
    threadPullRequests: props.selectedThread.pullRequests,
    selectedProviderStatus,
    hasThread: !props.isDraft,
    hasCompactableConversation: props.hasCompactableConversation,
    onChangeDraftMessage: props.onChangeDraftMessage,
    offersUsageLimits: usageLimitsOffered,
    onUsageLimits:
      usageLimitsOffered && draftAttachments.length === 0 ? openUsageLimits : undefined,
    onOpenModelPicker: settingsSheetPresentation.open,
    modelOptions: mentionModelOptions,
    modelProviders: props.serverConfig?.providers,
    ...(props.onFreshSession === undefined ? {} : { onFreshSession: props.onFreshSession }),
    offersSideChat: props.offersSideChat === true,
  });
  const voiceInput = useVoiceInputController({
    ownerKey: composerDraftKey,
    label: props.selectedThread.title || gt`Untitled thread`,
    readDraftMessage: () => getComposerDraftSnapshot(composerDraftKey).text,
    selection: composerMenu.selection,
    hidden: props.hidden,
    onChangeDraftMessage: (text) => setComposerDraftText(composerDraftKey, text),
    onChangeSelection: composerMenu.onSelectionChange,
  });
  const isSubmissionLocked =
    props.interactionLocked === true || queuedEdit?.saving === true || voiceInput.blocksSubmission;
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    messages,
  );
  const isVoiceInputPresented = voicePresentation.statusKind === "active";
  const isExpanded = isFocused || settingsSheetPresentation.keepsComposerExpanded;
  const { usesLargeControls, paddingVertical: surfacePaddingVertical } = useComposerChrome();
  const [compactRowWidth, setCompactRowWidth] = useState(0);
  const compactAttachmentLimit = compactRowWidth >= 500 ? 3 : 1;
  // Animate only while typing; a thread switch or restored draft lands in place.
  const compactEditor = useCompactComposerEditor(
    bodyText,
    draftMessage,
    Platform.OS === "ios" && isFocused,
  );
  const inChat = useChatDesign() !== null;
  const newFrame = useNewFrame();
  const chatFieldText = useChatFieldText();
  const chatField = useChatFieldEditor(chatFieldText, draftMessage);
  const [addSheet, setAddSheet] = useState<{ readonly typing: boolean } | null>(null);
  const showsCompactDictation = isVoiceInputPresented;
  const isToolbarVisible = isVoiceInputPresented;
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  useChatDictationFocus(isVoiceInputPresented, { start: focusStart, finish: focusFinish });
  const hasEditingAttachments =
    queuedEditAttachments.length > 0 || stripAttachments.length > 0 || pendingNativeImageCount > 0;
  const attachmentBlockReason = composerAttachmentUploadBlockReason(
    {
      environmentId: props.environmentId,
      attachments: draftAttachments,
      connected: props.connectionState === "connected",
      serverConfig: props.serverConfig,
      states: uploadStates,
    },
    messages,
  );
  const contextImports = useAtomValue(composerContextImportsAtom);
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt`Saving…` : null) ??
    props.sendBlockedReason ??
    (pendingPastedTextAttachmentCount > 0 ? gt`Attaching pasted text` : null) ??
    attachmentBlockReason;
  const canSend =
    (props.canOperateThread || props.connectionState !== "connected") &&
    hasContent &&
    !contextImports[composerDraftKey] &&
    !isSubmissionLocked &&
    sendBlockedReason === null &&
    !modelUnavailable;

  // A pending sheet presentation or focus restore has no composer left to act on.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- disposes the pending settings sheet presentation and focus restore on unmount
  useEffect(() => () => disposeSettingsSheetPresentation(), []);

  const onPressPreview = (source: FilePreviewSource) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewVideo(null);
    setPreviewFile(
      (current) =>
        current ?? {
          ...source,
          gallery: filePreviewGallery(source, composerImageGallery(draftAttachments)),
        },
    );
  };

  const closePreview = () => {
    setPreviewFile(null);
    setPreviewVideo(null);
    if (wasExpandedBeforePreviewRef.current) {
      setTimeout(() => {
        if (navigation.isFocused()) inputRef.current?.focus();
      }, 100);
    }
  };

  const onPressVideo = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewFile(null);
    setPreviewVideo((current) => current ?? { type: "local", attachment, sourceIdentifier });
  };

  const onEditorFocusChange = props.onEditorFocusChange;
  const handleFocus = () => {
    setIsFocused(true);
    settingsSheetPresentation.onEditorFocusChange(true);
    onEditorFocusChange?.(true);
  };

  const handleBlur = () => {
    setIsFocused(false);
    settingsSheetPresentation.onEditorFocusChange(false);
    onEditorFocusChange?.(false);
  };
  const fieldDesign = useRef(inChat);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- focuses the native field that replaces the one being written in when a phone folds or unfolds
  useEffect(() => {
    if (fieldDesign.current === inChat) return;
    fieldDesign.current = inChat;
    if (isFocused) inputRef.current?.focus();
  }, [inChat, isFocused, inputRef]);
  const handleSend = async (followUp?: ActiveTurnComposerAction) => {
    if (isSubmissionLocked || sendBlockedReason !== null) return;
    // Sending now would leave a still-converting pasted image out of the turn, so wait for it.
    if (nativeImageSubmit.deferSend(followUp)) return;
    if (pendingPastedTextAttachmentCountRef.current > 0) return;
    if (
      usageLimitsOffered &&
      isUsageLimitsCommand(draftMessage) &&
      draftAttachments.length === 0 &&
      draftReplyTo === undefined
    ) {
      if (openUsageLimits()) onChangeDraftMessage("");
      return;
    }
    const threadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
    if (inFlightThreadIdsRef.current.has(threadKey)) return;
    inFlightThreadIdsRef.current.add(threadKey);
    await inputRef.current?.flushPendingInput();
    const draftAtSend = getComposerDraftSnapshot(composerDraftKey);
    const stillSendable = () => {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      return (
        pendingPastedTextAttachmentCountRef.current === 0 &&
        pendingNativeImagePasteCountRef.current === 0 &&
        draft.text === draftAtSend.text &&
        draft.replyTo === draftAtSend.replyTo &&
        draft.attachments.length === draftAtSend.attachments.length &&
        draft.attachments.every(
          (attachment, index) => attachment.id === draftAtSend.attachments[index]?.id,
        )
      );
    };
    const sent = await settlePromise(() => onSendMessage(followUp, stillSendable));
    inFlightThreadIdsRef.current.delete(threadKey);
    if (AsyncResult.isFailure(sent)) {
      console.error("[composer] send failed", squashAtomCommandFailure(sent));
      return;
    }
    if (sent.value === null) return;
    if (isSkillReloadCommand(draftAtSend.text) && props.projectCwd) {
      void refreshProviders({
        environmentId: props.environmentId,
        input: {
          instanceId: currentModelSelection.instanceId,
          cwd: props.projectCwd,
          fresh: true,
        },
      });
    }
  };

  const nativeImageSubmit = useSubmitAfterNativeImages({
    draftKey: composerDraftKey,
    readResetGeneration,
    blocked: isSubmissionLocked || sendBlockedReason !== null,
    onPasteImages: props.onNativePasteImages,
    onSubmit: (followUp) => void handleSend(followUp),
  });

  const lockedProviderInstanceId = props.canSwitchProvider
    ? undefined
    : currentModelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfigForCwd(props.serverConfig, props.projectCwd),
    currentModelSelection,
    lockedProviderInstanceId,
    props.selectedThread.projectId,
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === currentModelSelection.instanceId &&
        option.selection.model === currentModelSelection.model,
    ) ?? null;
  const openSettings = () => {
    settingsSheetPresentation.open();
  };

  useFocusEffect(() => {
    if (!settingsRoutePresentedRef.current) {
      return;
    }

    settingsRoutePresentedRef.current = false;
    settingsSheetPresentation.onDismissed();
  });

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- subscribes to the native stack's finishTransitioning event to restore the keyboard after a sheet dismisses
  useEffect(
    () =>
      // The native-stack patch exposes UIKit dismissal completion; restore the keyboard then.
      (navigation as unknown as NavigationWithFinishTransitioning).addListener(
        "finishTransitioning",
        settingsSheetPresentation.onStackTransitionsFinished,
      ),
    [navigation, settingsSheetPresentation.onStackTransitionsFinished],
  );

  // Removable attachments: inside the card, or above the focused one-row composer.
  const editingAttachments = hasEditingAttachments ? (
    <>
      {queuedEdit !== null && queuedEditAttachments.length > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={COMPOSER_ATTACHMENT_ENTERING}
          exiting={FadeOut.duration(120)}
        >
          <ComposerQueuedEditAttachments
            environmentId={props.environmentId}
            attachments={queuedEditAttachments}
            disabled={isSubmissionLocked}
            onRemove={queuedEdit.onRemoveExistingAttachment}
          />
        </Animated.View>
      ) : null}
      {stripAttachments.length > 0 || pendingNativeImageCount > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={COMPOSER_ATTACHMENT_ENTERING}
          exiting={FadeOut.duration(120)}
        >
          <ComposerAttachmentStrip
            environmentId={props.environmentId}
            attachments={stripAttachments}
            pendingImageCount={pendingNativeImageCount}
            onRemove={isSubmissionLocked ? () => undefined : props.onRemoveDraftImage}
            onPressPreview={isSubmissionLocked ? undefined : onPressPreview}
            onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
            onPressDocument={
              isSubmissionLocked
                ? undefined
                : (attachment) =>
                    openDraftDocument({
                      attachmentId: attachment.id,
                      name: attachment.name,
                      mimeType: attachment.mimeType,
                      sizeBytes: attachment.sizeBytes,
                    })
            }
          />
        </Animated.View>
      ) : null}
    </>
  ) : null;

  const modelControl = (
    // Only the expanded label can truncate; shrinking the icon-only control clips the icon.
    <View className={compactEditor.isExpanded ? "min-w-0 shrink" : "shrink-0"}>
      <ComposerModelControl
        size={usesLargeControls ? "large" : "regular"}
        modelOption={currentModelOption}
        selection={currentModelSelection}
        provider={selectedProviderStatus?.driver}
        reportedSelection={props.reportedModelSelection}
        prompt={draftMessage}
        surfaceColor={composerPanel}
        iconOnly={!compactEditor.isExpanded}
        onPress={openSettings}
      />
    </View>
  );

  const trailingActions = (showsSend: boolean) =>
    composerTrailingActions({
      canStop: props.canStopThread,
      canResume: onResumeQueue !== null,
      hasContent,
      editingQueuedMessage: queuedEdit !== null,
      showsSend,
    }).map((action) => {
      const size = usesLargeControls ? "large" : "regular";
      switch (action) {
        case "stop":
          return inChat ? (
            <ChatFieldButton
              key={action}
              icon="stop.fill"
              label={gt`Stop agent`}
              circle="fill"
              disabled={!props.canOperateThread}
              onPress={props.onStopThread}
            />
          ) : (
            <ComposerActionButton
              key={action}
              size={size}
              accessibilityLabel={gt`Stop agent`}
              icon="stop.fill"
              variant="danger"
              disabled={!props.canOperateThread}
              onPress={props.onStopThread}
            />
          );
        case "resume":
          return inChat ? (
            <ChatFieldButton
              key={action}
              icon="play"
              label={gt`Resume thread`}
              circle="strong"
              disabled={!props.canOperateThread || resumingQueue}
              onPress={() => void handleResumeQueue()}
            />
          ) : (
            <ComposerActionButton
              key={action}
              size={size}
              accessibilityLabel={gt`Resume thread`}
              icon="play"
              disabled={!props.canOperateThread || resumingQueue}
              onPress={() => void handleResumeQueue()}
            />
          );
        case "send":
          return (
            <SendActionButton
              key={action}
              size={size}
              accessibilityLabel={sendBlockedReason ?? sendLabel}
              presentation={sendPresentation}
              disabled={!canSend}
              onSend={handleSend}
            />
          );
      }
    });

  const compactBeforeSend =
    props.compactBeforeSend && !showResumeAction && queuedEdit === null
      ? props.compactBeforeSend
      : null;
  const compactTokens = compactBeforeSend ? formatTokens(compactBeforeSend.tokens) : null;
  const compactControl =
    compactBeforeSend && compactTokens !== null ? (
      <ComposerInlineControl
        size={usesLargeControls ? "large" : "regular"}
        icon="arrow.down.right.and.arrow.up.left"
        label={compactTokens}
        selected={!compactBeforeSend.keepFullHistory}
        showChevron={false}
        disabled={!props.canOperateThread}
        accessibilityLabel={
          compactBeforeSend.keepFullHistory
            ? gt`Next send keeps all ${{ tokens: compactTokens }} tokens of history`
            : gt`Next send compacts ${{ tokens: compactTokens }} tokens of history first`
        }
        accessibilityHint={
          compactBeforeSend.keepFullHistory ? gt`Compacts first` : gt`Keeps the full history`
        }
        onPress={compactBeforeSend.toggleKeepFullHistory}
      />
    ) : null;

  const opensFiles = !(
    isHiddenInDemo(props.environmentId, "ThreadFile") ||
    isHiddenInDemo(props.environmentId, "NewTaskFile")
  );
  const openMention = (path: string) => {
    Keyboard.dismiss();
    if (props.isDraft) {
      navigation.navigate("NewTaskFile", {
        environmentId: String(props.environmentId),
        cwd: props.projectCwd ?? undefined,
        path: fileRoutePathSegments(path),
      });
    } else {
      navigation.navigate("ThreadFile", {
        environmentId: String(props.environmentId),
        threadId: String(props.selectedThread.id),
        path: fileRoutePathSegments(path),
      });
    }
  };

  const editor = (
    <ComposerEditor
      hidden={props.hidden}
      draftKey={composerDraftKey}
      environmentId={props.environmentId}
      onOpenMention={opensFiles ? openMention : undefined}
      onOpenAttachment={openDraftDocument}
      chipsInert={!isExpanded}
      onInertChipPress={() => inputRef.current?.focus()}
      ref={inputRef}
      multiline
      value={draftMessage}
      // The save uses a draft snapshot; further typing would be discarded on success.
      readOnly={isSubmissionLocked}
      skills={composerMenu.skills}
      selection={composerMenu.selection}
      onChangeText={(text) => {
        perfProbe?.key();
        if (!isSubmissionLocked) props.onChangeDraftMessage(text);
      }}
      onSelectionChange={composerMenu.onSelectionChange}
      onPasteImages={(uris) => {
        if (isSubmissionLocked) return;
        pendingNativeImagePasteCountRef.current += 1;
        setPendingNativeImageCount((count) => count + uris.length);
        void nativeImageSubmit.pasteImages(uris).finally(() => {
          pendingNativeImagePasteCountRef.current -= 1;
          setPendingNativeImageCount((count) => count - uris.length);
        });
      }}
      onPasteImagesPending={(delta) => setPendingNativeImageCount((count) => count + delta)}
      onPasteText={(paste) => {
        if (isSubmissionLocked) return;
        const insertPaste = () => {
          const insertion = replaceTextSelection({
            value: paste.value,
            selection: paste.selection,
            text: paste.text,
          });
          const selection = { start: insertion.cursor, end: insertion.cursor };
          props.onChangeDraftMessage(insertion.value);
          composerMenu.onSelectionChange(selection);
        };
        const capabilities = props.serverConfig?.environment.capabilities;
        const advertisedMax = capabilities?.fileAttachments?.maxUploadBytes;
        const maxBytes =
          advertisedMax === undefined ? null : clampFileAttachmentUploadBytes(advertisedMax);
        const wouldExceedInputLimit =
          paste.value.length -
            Math.max(0, paste.selection.end - paste.selection.start) +
            paste.text.length >
          PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
        const canAttach =
          maxBytes !== null &&
          countComposerDraftAttachmentsAfterSelection(composerDraftKey, {
            text: paste.value,
            ...paste.selection,
          }) < PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
          new TextEncoder().encode(paste.text).byteLength <= maxBytes;
        if (
          pastedTextDisposition({
            text: paste.text,
            wouldExceedInputLimit,
            canAttach: true,
          }) === "attachment"
        ) {
          if (canAttach) {
            pendingPastedTextAttachmentCountRef.current += 1;
            setPendingPastedTextAttachmentCount(pendingPastedTextAttachmentCountRef.current);
            const finishAttachment = () => {
              pendingPastedTextAttachmentCountRef.current = Math.max(
                0,
                pendingPastedTextAttachmentCountRef.current - 1,
              );
              setPendingPastedTextAttachmentCount(pendingPastedTextAttachmentCountRef.current);
            };
            void props.onNativePasteText(paste).then(finishAttachment, finishAttachment);
          } else if (!wouldExceedInputLimit) {
            insertPaste();
          } else {
            Dialog.alert(
              gt`Pasted text is too large for this message`,
              gt`Remove some text or an attachment, then paste again.`,
            );
          }
          return;
        }
        insertPaste();
      }}
      placeholder={draftReplyTo && !props.redirectsApproval ? gt`Your reply` : props.placeholder}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onSubmit={(alternate) =>
        void handleSend(
          alternate && sendPresentation.alternate !== null ? sendPresentation.alternate : undefined,
        )
      }
      submitTitle={sendPresentation.label}
      alternateSubmitTitle={
        sendPresentation.alternate === null
          ? sendPresentation.label
          : messages(FOLLOW_UP_ACTION_LABEL[sendPresentation.alternate])
      }
      {...(inChat ? chatField : compactEditor).editorProps}
      textStyle={{
        ...(inChat ? chatFieldText : bodyText),
        color: foregroundColor,
      }}
    />
  );

  const above = (
    <>
      {!isSubmissionLocked &&
      composerMenu.trigger &&
      (composerMenu.items.length > 0 || composerMenu.trigger.kind === "pull-request") ? (
        <ComposerPopoverAnchor>
          <ComposerCommandPopover
            items={composerMenu.items}
            triggerKind={composerMenu.trigger.kind}
            isLoading={composerMenu.isLoading}
            error={composerMenu.error}
            linear={composerMenu.linear}
            onSelect={composerMenu.onSelect}
          />
        </ComposerPopoverAnchor>
      ) : null}

      {selectedProviderStatus?.compatibilityAdvisory?.message &&
      (selectedProviderStatus.compatibilityAdvisory.status === "unsupported" ||
        selectedProviderStatus.compatibilityAdvisory.status === "broken") ? (
        <Text
          accessibilityRole={
            selectedProviderStatus.compatibilityAdvisory.status === "broken" ? "alert" : undefined
          }
          accessibilityLiveRegion={
            selectedProviderStatus.compatibilityAdvisory.status === "broken"
              ? "assertive"
              : "polite"
          }
          className={
            selectedProviderStatus.compatibilityAdvisory.status === "broken"
              ? "bg-danger px-3 py-2 text-xs text-danger-foreground"
              : "px-3 py-2 text-xs text-foreground"
          }
        >
          {selectedProviderStatus.compatibilityAdvisory.message}
        </Text>
      ) : null}
      {modelUnavailable ? (
        <Button
          label={gt`Model unavailable. Open model settings.`}
          tone="text"
          onPress={openSettings}
        />
      ) : null}
    </>
  );
  const fieldNotices = (
    <>
      <ComposerDictationError
        error={voiceInput.state.phase === "error" ? voiceInput.state.error : null}
        onDismiss={voiceInput.cancel}
      />
      {draftReplyTo ? (
        <ComposerReplyQuote
          record={draftReplyTo}
          threadRef={{
            environmentId: props.environmentId,
            threadId: props.selectedThread.id,
          }}
          disabled={isSubmissionLocked}
          onCancel={() => setComposerDraftReplyTo(composerDraftKey, undefined)}
        />
      ) : null}
    </>
  );
  const blockNotice =
    attachmentBlockReason !== null ? (
      <View className="flex-row items-center gap-1.5 px-4 py-1.5">
        <SymbolView
          name="exclamationmark.triangle"
          size={13}
          tintColorClassName="accent-warning-foreground"
        />
        <Text accessibilityRole="alert" className="min-w-0 flex-1 text-xs text-warning-foreground">
          {attachmentBlockReason}
        </Text>
      </View>
    ) : null;
  const below =
    props.connectionState === "connected" && operateDenied ? (
      <Text className="pt-2 text-xs text-foreground-muted">
        <T>This connection cannot control this task. You can still edit your draft.</T>
      </Text>
    ) : null;
  const previews = (
    <>
      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
    </>
  );

  if (inChat) {
    const write = (next: { readonly text: string; readonly cursor: number }) => {
      onChangeDraftMessage(next.text);
      composerMenu.onSelectionChange({ start: next.cursor, end: next.cursor });
      inputRef.current?.focus();
    };
    return (
      <>
        <ChatComposer
          paddingBottom={(props.bottomInset ?? 0) + THREAD_COMPOSER_BOTTOM_GUTTER}
          contentMaxWidth={props.contentMaxWidth}
          onHeightChange={props.onHeightChange}
          above={
            <>
              {props.draftControls}
              {above}
              {props.toolbarControl ? (
                <View className="flex-row pl-3">{props.toolbarControl}</View>
              ) : null}
            </>
          }
          joined={
            <>
              {fieldNotices}
              {editingAttachments}
              {blockNotice}
            </>
          }
          editor={editor}
          field={chatField}
          plusDisabled={isSubmissionLocked}
          onPlus={() => setAddSheet({ typing: isFocused })}
          mic={
            <ChatMicButton
              ref={dictationStartRef}
              state={voiceInput.state}
              isAvailable={voiceInput.isAvailable}
              disabled={isSubmissionLocked}
              onStart={voiceInput.start}
              onCancel={voiceInput.cancel}
            />
          }
          actions={trailingActions(true)}
          dictation={
            isVoiceInputPresented
              ? {
                  phase: voiceInput.state.phase,
                  presentation: voicePresentation,
                  audioLevels: voiceInput.audioLevels,
                  elapsedSeconds: voiceInput.elapsedSeconds,
                  onCancel: voiceInput.cancel,
                  onConfirm: voiceInput.stop,
                }
              : null
          }
          dictationActions={trailingActions(voicePresentation.showsSend)}
          finishRef={dictationFinishRef}
          below={below}
        />
        {addSheet === null ? null : (
          <ChatComposerSheet
            environmentId={props.environmentId}
            thread={props.selectedThread}
            settings={
              props.isDraft
                ? null
                : {
                    environmentId: props.environmentId,
                    threadId: props.selectedThread.id,
                    draftKey: composerDraftKey,
                  }
            }
            // Only the "New message" page: elsewhere the draft's own controls choose the project.
            choosesFolder={newFrame && props.isDraft === true && !props.toolbarControl}
            supportsFiles={props.serverConfig !== null}
            skills={composerMenu.skills}
            offersGoal={
              selectedProviderStatus !== null &&
              resolveProviderSlashCommandsForCwd(selectedProviderStatus, props.projectCwd).some(
                (command) => command.name === "goal",
              )
            }
            modelName={currentModelOption?.label ?? currentModelSelection.model}
            projectName={project?.title ?? null}
            machineName={props.environmentLabel}
            compact={
              compactBeforeSend && compactTokens !== null && props.canOperateThread
                ? {
                    tokens: compactTokens,
                    on: !compactBeforeSend.keepFullHistory,
                    toggle: compactBeforeSend.toggleKeepFullHistory,
                  }
                : null
            }
            onPickMedia={(source) => void props.onPickDraftMedia(source)}
            onPickFiles={() => void props.onPickDraftFiles()}
            onInsert={(piece) =>
              write(insertIntoDraft(draftMessage, composerMenu.selection, piece))
            }
            onInsertFirst={(command) => write(putCommandFirst(draftMessage, command))}
            onOpenSettings={openSettings}
            onClosed={(acted) => {
              setAddSheet(null);
              if (addSheet.typing && !acted) inputRef.current?.focus();
            }}
          />
        )}
        {previews}
      </>
    );
  }

  return (
    <Animated.View
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      className="px-[12px]"
      style={{
        paddingTop: 6,
        paddingBottom: (props.bottomInset ?? 0) + THREAD_COMPOSER_BOTTOM_GUTTER,
        backgroundColor:
          Platform.OS === "android" ? themeColorWithAlpha(composerPanel, 1) : undefined,
      }}
    >
      {/* Use a plain View: Reanimated Animated.View drops experimental_backgroundImage on Android. */}
      <View
        className={
          Platform.OS === "android"
            ? "hidden"
            : "absolute inset-0 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90"
        }
        pointerEvents="none"
      />
      <Animated.View
        className="relative w-full self-center"
        style={{ maxWidth: props.contentMaxWidth }}
      >
        {props.draftControls}
        {above}

        <ComposerSurface
          animateLayout={false}
          style={{
            borderRadius: usesLargeControls ? 31 : 27,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical: surfacePaddingVertical,
          }}
        >
          {fieldNotices}
          {isExpanded ? editingAttachments : null}
          {blockNotice}
          <View
            onLayout={(event) => {
              compactEditor.onRowLayout(event);
              setCompactRowWidth(event.nativeEvent.layout.width);
            }}
          >
            <ComposerDictationDraftContent
              className="flex-row items-end"
              compact
              hidden={showsCompactDictation}
            >
              {takesAttachments(props.environmentId) ? (
                <ComposerAttachmentButton
                  size={usesLargeControls ? "large" : "regular"}
                  disabled={isSubmissionLocked}
                  supportsFiles={props.serverConfig !== null}
                  onPickMedia={props.onPickDraftMedia}
                  onPickFiles={props.onPickDraftFiles}
                />
              ) : null}
              <Animated.View
                className="min-w-0 flex-1"
                onLayout={compactEditor.onEditorLayout}
                style={[
                  {
                    minWidth:
                      compactEditor.isExpanded ||
                      stripAttachments.length > 0 ||
                      compactControl !== null
                        ? 0
                        : INLINE_EDITOR_MIN_WIDTH,
                  },
                  compactEditor.containerStyle,
                  compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                ]}
              ></Animated.View>
              {/* TalkBack orders siblings by position; outside this row the editor reads after Send. */}
              <Animated.View
                style={[
                  compactEditor.editorStyle,
                  // iOS destroys a view under display: none; the editor would lose its focus and caret.
                  Platform.OS === "android" && showsCompactDictation
                    ? { display: "none" }
                    : undefined,
                ]}
              >
                {editor}
              </Animated.View>
              {!isExpanded && stripAttachments.length > 0 ? (
                <View className="h-[44px] shrink-0 flex-row items-center gap-1 pl-1">
                  {stripAttachments.slice(0, compactAttachmentLimit).map((attachment) => (
                    <ComposerAttachmentThumbnail
                      environmentId={props.environmentId}
                      key={attachment.id}
                      attachment={attachment}
                      size={30}
                      borderRadius={8}
                      compact
                      onPressPreview={isSubmissionLocked ? undefined : onPressPreview}
                      onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
                    />
                  ))}
                  {stripAttachments.length > compactAttachmentLimit ? (
                    <View className="size-[30px] items-center justify-center rounded-lg bg-subtle-strong">
                      <Text className="text-foreground-muted text-2xs font-yunoo-bold">
                        +{stripAttachments.length - compactAttachmentLimit}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
              <View
                className="min-w-0 shrink flex-row items-center"
                style={
                  compactEditor.isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined
                }
              >
                <Animated.View
                  key={compactEditor.isExpanded ? "expanded" : "compact"}
                  className="min-w-0 shrink flex-row items-center"
                  entering={compactEditor.toolbarControlsEntering}
                >
                  {compactControl}
                  {props.toolbarControl ?? modelControl}
                </Animated.View>
                <ComposerDictationStartAction
                  ref={dictationStartRef}
                  size={usesLargeControls ? "large" : "regular"}
                  state={voiceInput.state}
                  isAvailable={voiceInput.isAvailable}
                  disabled={isSubmissionLocked}
                  onStart={voiceInput.start}
                  onCancel={voiceInput.cancel}
                />
                {trailingActions(true)}
              </View>
            </ComposerDictationDraftContent>
          </View>
          <Animated.View
            accessibilityElementsHidden={!isToolbarVisible}
            collapsable={false}
            importantForAccessibility={isToolbarVisible ? "auto" : "no-hide-descendants"}
            pointerEvents={isToolbarVisible ? "auto" : "none"}
            style={{ position: "absolute", bottom: surfacePaddingVertical, left: 0, right: 0 }}
          >
            <ComposerDictationToolbar
              showsDictation={isVoiceInputPresented}
              onShown={focusFinish}
              onHidden={focusStart}
              visible={isToolbarVisible}
            >
              <ComposerToolbarRow
                paddingBottom={0}
                paddingHorizontal={0}
                paddingTop={0}
                style={{ gap: 0 }}
              >
                <ComposerDictationCancelAction
                  size={usesLargeControls ? "large" : "regular"}
                  presentation={voicePresentation}
                  onCancel={voiceInput.cancel}
                />
                <ComposerDictationStatus
                  audioLevels={voiceInput.audioLevels}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  phase={voiceInput.state.phase}
                  presentation={voicePresentation}
                />
                <View className="shrink-0 flex-row items-center">
                  <ComposerDictationPrimaryAction
                    ref={dictationFinishRef}
                    size={usesLargeControls ? "large" : "regular"}
                    state={voiceInput.state}
                    presentation={voicePresentation}
                    isAvailable={voiceInput.isAvailable}
                    disabled={isSubmissionLocked}
                    onStart={voiceInput.start}
                    onConfirm={voiceInput.stop}
                    onCancel={voiceInput.cancel}
                  />
                  {trailingActions(voicePresentation.showsSend)}
                </View>
              </ComposerToolbarRow>
            </ComposerDictationToolbar>
          </Animated.View>
        </ComposerSurface>

        {below}
      </Animated.View>

      {previews}
    </Animated.View>
  );
};

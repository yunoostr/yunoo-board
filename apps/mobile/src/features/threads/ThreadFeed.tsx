import { notificationChildThreadId } from "@yunoo/client-runtime/state/thread-execution";
import { CollapsibleUserMessageBody } from "./CollapsibleUserMessageBody";
import { msg, T, useGT, useLocale, useMessages } from "gt-react-native";
import { m } from "../../i18n/messages";
import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { readAloudController } from "../read-aloud/playback";
import { ReadAloudButton } from "../read-aloud/ReadAloudButton";
import { ReadAloudMarkdownText } from "../read-aloud/ReadAloudMarkdownText";
import {
  markReadAloudUserScroll,
  readAloudFeedScrolled,
  registerReadAloudFeed,
} from "../read-aloud/readAloudFollow";
import { resolveWorktreeSetupAnchorIndex } from "./worktree-setup-state";
import { Sheet } from "../../components/ui/Sheet";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import {
  assistantMessageWords,
  collectMobileAssistantTextSelectors,
} from "../../lib/assistantCitationSelection";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ASSISTANT_CITATION_MAX_TEXT_LENGTH, type AssistantCitation } from "@yunoo/contracts";
import { ConversationLinks, MessageLinks } from "../links/linkBadgeContext";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import {
  ThreadMarkdownVideo,
  ThreadMediaRetainContext,
  ThreadMediaVisibleContext,
} from "./ThreadMarkdownVideo";
import { useMarkdownImageSource } from "../../native/useMarkdownImageSource";
import {
  enrichedContextLinkCustomization,
  enrichedThreadLinkCustomization,
  withChipIcon,
} from "../../native/useEnrichedLinkVariants";
import {
  enrichedSkillInstructionsPath,
  enrichedSkillReference,
} from "../../lib/enrichedLinkPresentation";
import { formatProviderSkillDisplayName } from "@yunoo/shared/inlineSkills";
import {
  ThreadContextDivider,
  ThreadStatusLine,
  type ThreadStatusLineModel,
} from "./thread-context-divider";
import {
  ThreadHandoffDivider,
  ThreadMovedDivider,
  ThreadHandoffRow,
  ThreadModelSwitchDivider,
} from "./thread-handoff-row";
import { LinkRequestCard } from "./LinkRequestCard";
import { HandoffRequestCard } from "./HandoffRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import {
  WorktreePreparingHeader,
  WorktreeSetupCard,
  WorktreeSetupDetails,
  WorktreeSetupFoldChip,
  worktreeSetupHandedOff,
  type WorktreeSetupCardProps,
} from "./worktree-setup-card";
import * as Haptics from "expo-haptics";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { KeyboardController } from "react-native-keyboard-controller";
import { useViewabilityAmount, type LegendListRef } from "@legendapp/list/react-native";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { HandoffEndpoints } from "@yunoo/client-runtime/handoff";
import {
  IDLE_COMPACTING_LABELS,
  resolveUserMessageFileCards,
  resolveUserMessagePresentation,
} from "@yunoo/client-runtime/user-message";
import { botMailApartKey, botQuestionSeenKey } from "@yunoo/client-runtime/state/botMailRows";
import type { WorkflowOpening } from "@yunoo/client-runtime/state/subagentRuntime";
import {
  AuthFilesystemReadScope,
  idleCompactionOf,
  isOrchestrationV2WorkActive,
  type OrchestrationMessageContext,
  type ThreadId,
  type BotId,
  type ChatAttachment,
  type ChatFileAttachment,
  type ChatImageAttachment,
  type EnvironmentId,
  isThreadMoveMessage,
  type MessageId,
  type OrchestrationV2ProjectedTurnItem,
  type RunId,
  type ScheduledTaskId,
  type ScopedThreadRef,
} from "@yunoo/contracts";
import type { ToolCallVisibility } from "@yunoo/contracts/settings";
import { encodeComposerContextFragment } from "@yunoo/shared/composerContextClipboard";
import {
  hasThreadLinks,
  formatThreadLink,
  parseThreadLinkHref,
  threadLinkRefs,
} from "@yunoo/shared/threadLinks";
import {
  parseComposerContextHref,
  collectComposerContextReferences,
  replaceComposerContextReferences,
  stripAttachmentOnlyBootstrapPrompt,
  formatComposerContextReference,
} from "@yunoo/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@yunoo/shared/composerInlineTokens";
import { ComposerContextSheet } from "../../components/ComposerContextSheet";
import { writeComposerContextClipboard } from "../../lib/composerContextClipboard";
import type { CodexArtifactTemplate } from "@yunoo/shared/codexArtifactTemplates";
import { codexArtifactTemplatePresentationLabel } from "@yunoo/shared/codexArtifactTemplatesCopy";
import { resolveAssetUrl } from "@yunoo/client-runtime/state/assets";
import { formatAttachmentSize } from "@yunoo/client-runtime/state/attachments";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import {
  executeAtomQuery,
  settlePromise,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { classifyMarkdownImageSource } from "@yunoo/client-runtime/markdown-images";
import {
  contextCompactionTokenCounts,
  resolveViewedImageAsset,
  viewedImageMarkdownSource,
} from "@yunoo/client-runtime/work-log/presentation";
import {
  renderCodexInlineDirectivesAsMarkdown,
  splitCodexArtifactTemplateMarkdown,
} from "@yunoo/shared/codexMarkdownDirectives";
import { CHAT_LIST_ANCHOR_OFFSET, resolveChatListAnchoredEndSpace } from "@yunoo/shared/chatList";
import { imageMimeType } from "@yunoo/shared/image";
import { videoMimeType } from "@yunoo/shared/video";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { textDirection } from "@yunoo/shared/textDirection";
import { useFocusEffect, useIsFocused, useNavigation } from "@react-navigation/native";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType } from "../../native/native-layout-metrics";
import { isDuoDevice } from "../../lib/device-type";
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  use,
  useId,
  type ComponentPropsWithRef,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  Image,
  ScrollView,
  Platform,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  Share,
  StyleSheet,
  type ColorValue,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { useResolveClassNames } from "uniwind";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useFilePreviewGallery, FilePreviewGallery } from "../../components/ui/FilePreviewGallery";
import { assetImageSource } from "../../lib/assetImageSource";
import {
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../lib/filePreviewGallery";
import { composerImageGallery } from "../../lib/composerImageGallery";
import {
  isFileBackedComposerAttachment,
  type FileBackedComposerAttachment,
} from "../../lib/composerImages";
import { useLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import {
  rememberSentImage,
  sentImageHandoff,
  type SentImageHandoff,
} from "../../lib/sentImageHandoff";
import { messageImageGallery } from "./messageImageGallery";
import { MARKDOWN_IMAGE_MAX_WIDTH, resolveMarkdownImageDisplaySize } from "./markdownImageSize";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { inlineFilePreviewKind, isPdfFile } from "../../lib/filePreview";
import { ThreadInlineFilePreview } from "./ThreadInlineFilePreview";
import { flattenThemeColor, themeColorWithContrast } from "../../lib/mobileTheme";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { MessageTextPressContext } from "../../native/messageTextPress";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import Animated, { FadeIn, FadeInDown, type SharedValue } from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  notifyClipboardWriteStart,
  subscribeClipboardWriteStart,
} from "../../lib/clipboardWriteObserver";
import { copyTextWithHaptic, tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import type { AttachPreviewFile } from "../../lib/mediaActionsSource";
import { splitMarkdownDetails } from "../../lib/markdownDetails";
import { markdownReferenceDefinitions, withReferenceDefinitions } from "../../lib/markdownDocument";
import { hasWideMarkdownBlock } from "../../lib/wideMarkdownBlocks";
import {
  SelectableMarkdownText,
  type MarkdownFileContextMenu,
  type MarkdownImageRenderer,
  type MarkdownImageSourceResolver,
  type MarkdownLinkCustomization,
  type NativeMarkdownTextStyle,
  type SelectableMarkdownSkill,
} from "../../native/SelectableMarkdownText";

import { AppText as Text } from "../../components/ui/AppText";
import { Toast } from "../../components/ui/Toast";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import {
  attachmentVideoPreviewSource,
  mediaVideoThumbnailKey,
  type MediaVideoPreviewSource,
} from "../../lib/videoPreviewSource";
import { CopyTextButton } from "./CopyTextButton";
import { Menu } from "../../components/ui/Menu";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useBarInset, useContentTopInset } from "../../components/ui/useBarInset";
import { linkablePrompt } from "../prompt-links/linkablePrompt";
import { copyPromptLink } from "../prompt-links/prompt-link-actions";
import {
  parseReviewCommentMessageSegments,
  reviewCommentChipLabel,
} from "../review/reviewCommentSelection";
import {
  ReviewCommentCard,
  useReviewCommentColors,
  type ReviewCommentColors,
} from "../review/ReviewCommentCard";
import { cn } from "../../lib/cn";
import {
  deriveCenteredContentHorizontalPadding,
  deriveThreadWorkLogSizing,
  type LayoutVariant,
} from "../../lib/layout";
import {
  DEFAULT_BASE_FONT_SIZE,
  resolveNativeMarkdownTypography,
} from "../../lib/appearancePreferences";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../lib/markdownLinks";
import {
  createThreadFeedCache,
  createWorkRowCopyCoordinator,
  feedEntryHistoryEndOrdinal,
  threadFeedCompactionLabels,
  failedFeedRunIds,
  feedRowOutcome,
  deriveThreadFeedPresentation,
  threadFeedRunIsUnsettled,
  isContextCompactionActivityGroup,
  isContextHandoffActivityGroup,
  isLinkRequestActivityGroup,
  isHandoffRequestActivityGroup,
  isSecretRequestActivityGroup,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
  type WorkRowCopyCoordinator,
  type WorkRowCopyRequest,
  messageFoldRunId,
  terminalReplyIds,
  threadFeedEntryMatchesSource,
} from "@yunoo/client-runtime/work-log/thread-feed";
import { takeReply } from "@yunoo/client-runtime/message-reply";
import type { ReplyParts } from "@yunoo/client-runtime/reply-deliverables";
import {
  arrangeThreadFeed,
  LIVE_STATUS_ROW_ID,
  LIVE_WORK_KEY,
} from "@yunoo/client-runtime/work-log/arrange-thread-feed";
import {
  historyGapSeamsByRow,
  INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadBoundary,
  type ThreadHistoryAutoLoadGap,
  type ThreadHistoryAutoLoadState,
  type ThreadHistoryAutoLoadViewport,
  type ThreadHistoryGapSeam,
} from "@yunoo/client-runtime/state/threads";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import {
  resolveThreadFeedReflowAnchor,
  resolveThreadWorkGroupInitialScroll,
  type ThreadFeedReflowAnchor,
  type ThreadWorkGroupScrollPosition,
} from "./thread-feed-scroll-position";
import {
  collapsedWorkLogHeight,
  ThreadDisclosureChevron,
  THREAD_DISCLOSURE_TRANSITION_MS,
  ThreadWorkGroupToggle,
  ThreadWorkLog,
  WORK_GROUP_TOGGLE_HEIGHT,
} from "./thread-work-log";
import {
  appendPendingThreadMessages,
  createLiveStatusAppender,
  createThreadFeedGrouping,
  isCompactionCommandFeedEntry,
  type GroupedThreadFeedRow,
  isArrangedRow,
  type ThreadFeedRow,
} from "./pending-thread-feed";
import { createBotMailArranger, isBotMailMessage } from "./bot-mail-feed";
import { createBotRequestArranger } from "./bot-request-feed";
import { BotRequestsLine } from "./BotRequestRows";
import { createQuestionArranger } from "./question-feed";
import { QuestionFeedRow, type ThreadAsksView } from "../../new-design/requests/AskRow";
import {
  type BotMailFeedView,
  BotMailGroup,
  botMailLineId,
  BotMailMessage,
  type BotMailToggle,
} from "./BotMailRows";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { resolveThreadFeedFixedItemSize } from "./thread-feed-item-size";
import { ThreadLiveStatusRow } from "./ThreadLiveStatusRow";
import { NO_RESUME, ThreadOutcomeRow, type ThreadResume } from "./ThreadOutcomeRow";
import { answeredQuestion, ThreadQuestionExchange } from "./ThreadQuestionExchange";
import { ReplyWorkToggle, RunFoldButton } from "./ThreadWorkFold";
import { htmlRenderFrameHeight } from "@yunoo/shared/htmlRender";
import { htmlRenderRowHeight, ThreadHtmlRender } from "./HtmlRenderWebView";
import { CreatedBotCard } from "./CreatedBotCard";
import { ThreadMcpApp } from "./McpAppWebView";
import { ChatBubble, ChatMessageFooter } from "../../new-design/chat/ChatBubble";
import { ChatDayLabel } from "../../new-design/chat/ChatDayLabel";
import { useChatDesign } from "../../new-design/chat/chatContext";
import { ChatEmpty } from "../../new-design/chat/ChatEmpty";
import { ChatPairs } from "../../new-design/chat/ChatPairs";
import { chatPairTextStyles, chatTextStyle } from "../../new-design/chat/chatMarkdownStyles";
import { CHAT } from "../../new-design/chat/chatMetrics";
import { dayStarts } from "../../new-design/chat/dayLabels";
import { splitTablePairs } from "../../new-design/chat/tablePairs";
import type { NewDesignColors } from "../../new-design/colors";
import { MessageActions, MessageReactionPill, type ActionableMessage } from "./MessageActions";
import { MessageQuote } from "./MessageQuote";
import { automationOfTask, useEnvironmentAutomations } from "../../state/automations";
import { assetEnvironment, useAssetUrl, useRefreshAssetUrl } from "../../state/assets";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { readEnvironmentScope, usePreparedConnection } from "../../state/session";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import {
  agentWorkingDirectories,
  findAgentDirectoryMatch,
  needsWorkspaceBasenameLookup,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  workspaceLinkLookupQuery,
} from "@yunoo/client-runtime/workspace-basename-lookup";
import {
  useEnvironmentServerConfig,
  resolveThreadLink,
  useEnvironmentPreviewTunnelOff,
  useLiveThreadLinkLabels,
  useQuietThreadShell,
  useThreadChipIcons,
} from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useThreadBotMail } from "../../state/bot-requests";
import { useAnsweredByAgent } from "../../state/conversation-asks";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useEnvironmentQuery } from "../../state/query";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { serverEnvironment } from "../../state/server";
import { useModelMentions } from "../../state/model-mentions";
import { composerDocumentAttachmentRecord } from "../../lib/composerContext";
import * as Option from "effect/Option";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { ThreadWorkflowOpening, useWorkflowOpening } from "./thread-workflow-opening";
import {
  fileRoutePathSegments,
  isAbsolutePath,
  resolveFileLinkPath,
  resolveWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { useForkFromReply } from "./useForkFromReply";
import { resolveUserMessageIntentBadge } from "./userMessageIntentBadge";
import { fileChipClipboardPath, fileChipMenu, resolveFileChipTarget } from "./fileChipMenu";
import { mediaLibraryKind } from "../../lib/saveToMediaLibrary";
import { replyPartsOf, ThreadReplyDeliverables } from "./ThreadReplyDeliverables";
import { useFileChipShare, useFileShare } from "./useFileChipShare";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useOpenThreadLink } from "./useOpenThreadLink";
import {
  MarkdownImageAvailableWidthContext,
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "./ThreadMarkdownImage";
import { INLINE_SVG_DATA_URL } from "../../lib/svgDataUrl";
import { ZoomableImagePressable } from "./ZoomableImagePressable";
import { openSettings } from "../settings/settings-navigation";
import { loopbackUrlForDevice } from "../browser/browserTabs";
import { useOpenLocalPreview } from "../browser/useOpenLocalPreview";
import {
  THREAD_FEED_MAINTAIN_SCROLL_AT_END,
  THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD,
} from "./threadFeedEndFollow";
import { useMessageTimeFormatter } from "./useMessageTimeFormatter";
import { perfProbe, type PerfProbe } from "../development/perf-probe-hooks";

// iOS interactive dismissal starts only once the finger reaches the keyboard, below the floating
// composer, so a drag toward older messages dismisses it explicitly.
const KEYBOARD_DISMISS_DRAG_DISTANCE = 16;

const linkedThreadEnvironmentIds = (markdown: string, environmentId: EnvironmentId) =>
  hasThreadLinks(markdown)
    ? threadLinkRefs(markdown, environmentId).map((ref) => ref.environmentId)
    : [];

const WIDE_MARKDOWN_BLOCK_OPTIONS = {
  // iOS blockquotes and selectable text measure separately; definite bubble width matches UIKit's drawing width.
  includeBlockquotes: Platform.OS === "ios",
  includeOrderedLists: Platform.OS === "android",
} as const;

// Rows re-measure within a few frames of a width change.
const REFLOW_ANCHOR_TTL_MS = 1_000;
const FEED_PADDING_TOP = 12;
const VIEWED_IMAGE_GAP = 8;
const NO_DAYS: ReadonlyMap<string, string> = new Map();
const USER_BUBBLE_HORIZONTAL_PADDING = 3.5 * 3.5;
const ASSISTANT_ROW_HORIZONTAL_PADDING = 3.5;
// Virtualization remounts old rows; only newly created content should replay an entrance.
const FRESH_ENTRY_WINDOW_MS = 3_000;
function isFreshTimestamp(input: string): boolean {
  const timestamp = Date.parse(input);
  return Number.isFinite(timestamp) && Date.now() - timestamp < FRESH_ENTRY_WINDOW_MS;
}

function nowTimestampMs(): number {
  return performance.now();
}

export interface ThreadFeedHistoryControls {
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadEarlier: () => void;
  /** Loads the entry: the history down to it, or the page around it when it is far back. */
  readonly onLoadThrough: (entryId: string) => void;
  readonly gaps: ReadonlyArray<ThreadHistoryGapSeam>;
  readonly onLoadGap: (seamItemId: string) => Promise<unknown>;
  /** A visible turn item holds a deferred turn fold, which can hide a jump target. */
  readonly hasDeferredTurnWork: boolean;
}

export interface ThreadFeedProps {
  /** The cached messages can be out of date while the thread checks in; they dim until it is current. */
  readonly syncing?: boolean;
  readonly toolCallVisibility?: ToolCallVisibility;
  readonly windowsHost?: boolean;
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly preparingWorktree?: boolean;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly dispatchingMessageId: MessageId | null;
  readonly onEditPendingMessage: ((message: QueuedThreadMessage) => void) | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Null while the thread's creation is queued: reading detail then caches a not-found as deleted. */
  readonly detailRef: ScopedThreadRef | null;
  readonly threadTitle: string;
  /** The thread's bot, whose face stays on the last line between turns. */
  readonly botId: BotId | null;
  /** What is asked of the person in the conversation; null where another place asks it. */
  readonly asks: ThreadAsksView | null;
  /** What the agent waits for from the person, which the last line then says. */
  readonly awaitingUser: "approval" | "input" | null;
  readonly workspaceRoot?: string | null;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly pendingHandoff?: HandoffEndpoints | null;
  /** Thread states that close the feed: background work, then snooze or settle. */
  readonly statusLines?: ReadonlyArray<ThreadStatusLineModel>;
  readonly footer?: ReactNode;
  /** The bots this thread waits for, at the end of the conversation in the new design. */
  readonly waitLine?: ReactNode;
  readonly contentPresentation: ThreadContentPresentation;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly resume?: ThreadResume;
  readonly runlessWorkActive?: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly freeze: SharedValue<boolean>;
  readonly anchorMessageId: MessageId | null;
  /** A message to scroll to once it is in the feed; see `onJumpedToMessage`. */
  readonly jumpToMessageId?: MessageId | null;
  readonly onJumpedToMessage?: () => void;
  /** Opens the feed at this row instead of its end, when the first render holds the row. */
  readonly resumePosition?: ThreadWorkGroupScrollPosition;
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly sendingWithKeyboard?: boolean;
  readonly fitShortFeedToViewport?: boolean;
  readonly contentBottomInset?: number;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly contentMaxWidth?: number;
  readonly contentSideInsets?: { readonly left: number; readonly right: number };
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onIsAtEndChange?: (isAtEnd: boolean) => void;
  /** Once the feed has landed: each time it scrolls or its content changes size. */
  readonly onMoved?: () => void;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  readonly onCiteAssistantText?: (citation: AssistantCitation) => void;
  readonly onAttachPreviewFile?: AttachPreviewFile | undefined;
}

async function copyTextOrThrow(text: string): Promise<void> {
  if (!(await tryCopyTextWithHaptic(text))) throw new Error("The clipboard refused the text.");
}

const USER_MESSAGE_COPY_MENU_ACTIONS = [
  { id: "copy-prompt-link", title: msg("Copy prompt link"), image: "link" },
];

function UserMessageCopyButton(props: {
  readonly text: string;
  readonly onBeforeCopy: () => void;
  readonly onCopy: (() => Promise<void>) | undefined;
  readonly tintColor: ColorValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const button = (
    <CopyTextButton
      accessibilityLabel={gt`Copy message`}
      text={props.text}
      onBeforeCopy={props.onBeforeCopy}
      onCopy={props.onCopy}
      tintColor={props.tintColor}
      buttonSize={28}
      iconSize={13}
    />
  );
  const linkText = linkablePrompt(props.text);
  if (linkText === null) return button;
  return (
    <Menu
      actions={USER_MESSAGE_COPY_MENU_ACTIONS.map((action) => ({
        ...action,
        title: m(action.title),
      }))}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "copy-prompt-link") {
          props.onBeforeCopy();
          void copyPromptLink(linkText);
        }
      }}
      shouldOpenOnLongPress
    >
      {button}
    </Menu>
  );
}

function AssistantForkButton(props: {
  readonly environmentId: EnvironmentId;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly sourceTitle: string;
}) {
  const { fork, busy } = useForkFromReply(props);
  const gt = useGT();

  if (fork === null) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Fork from this response`}
      disabled={busy}
      onPress={fork}
      className="h-7 w-7 items-center justify-center disabled:opacity-40"
      style={
        Platform.OS === "android"
          ? { width: props.buttonSize, height: props.buttonSize }
          : undefined
      }
    >
      {busy ? (
        <AppActivityIndicator size="small" />
      ) : (
        <SymbolView
          name="arrow.triangle.branch"
          size={props.iconSize}
          tintColor={props.iconColor}
        />
      )}
    </Pressable>
  );
}

function AssistantShareButton(props: {
  readonly text: string;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
}) {
  const gt = useGT();
  if (props.text.trim().length === 0) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Share response`}
      onPress={() => {
        void Haptics.selectionAsync();
        Share.share({ message: props.text }).catch((cause: unknown) =>
          console.error("Failed to share response.", cause),
        );
      }}
      className="h-7 w-7 items-center justify-center"
      style={
        Platform.OS === "android"
          ? { width: props.buttonSize, height: props.buttonSize }
          : undefined
      }
    >
      <SymbolView name="square.and.arrow.up" size={props.iconSize} tintColor={props.iconColor} />
    </Pressable>
  );
}

function MessageImage(props: {
  readonly source: ComponentPropsWithRef<typeof ExpoImage>["source"];
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly accessibilityLabel: string;
  readonly handoff?: SentImageHandoff;
  readonly onPress: () => void;
  readonly onLoad?: (size: { readonly width: number; readonly height: number }) => void;
  readonly onError?: () => void;
}) {
  const imageStyle = useResolveClassNames(props.className);
  const messagePress = use(MessageTextPressContext);
  const [loadedSize, setSize] = useState<{ width: number; height: number } | null>(null);
  // Until it loads, assume a handed-off image is a photo larger than the bubble's caps.
  const size =
    loadedSize ??
    (props.handoff ? { width: props.handoff.aspectRatio * 4096, height: 4096 } : null);
  const contentFit = props.maxWidth === undefined ? "cover" : "contain";
  const displaySize =
    props.maxWidth !== undefined && size !== null
      ? resolveMarkdownImageDisplaySize({
          sourceWidth: size.width,
          sourceHeight: size.height,
          availableWidth: props.maxWidth,
        })
      : null;
  return (
    <ZoomableImagePressable
      accessibilityRole="imagebutton"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      onLongPress={messagePress?.onLongPress}
      style={[
        imageStyle,
        { overflow: "hidden" },
        props.maxWidth !== undefined
          ? (displaySize ?? {
              width: Math.min(props.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH),
              aspectRatio: 1.3,
            })
          : props.height !== undefined
            ? { height: props.height }
            : undefined,
      ]}
    >
      <ExpoImage
        source={props.source}
        cachePolicy="memory-disk"
        style={{ width: "100%", height: "100%" }}
        contentFit={contentFit}
        placeholder={props.handoff ? { uri: props.handoff.uri } : undefined}
        placeholderContentFit={contentFit}
        onLoad={(event) => {
          if (props.maxWidth !== undefined) setSize(event.source);
          props.onLoad?.(event.source);
        }}
        onError={props.onError}
      />
    </ZoomableImagePressable>
  );
}

function MessageAttachmentImage(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly handoff?: SentImageHandoff;
  readonly onImageLoad?: (image: SentImageHandoff) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const previewSource = remoteAttachmentImageSource(props.environmentId, props.attachmentId, props);
  const { resource } = previewSource;
  const sourceIdentifier = filePreviewSourceIdentifier(previewSource);
  const uri = useAssetUrl(props.environmentId, resource);
  const refreshAssetUrl = useRefreshAssetUrl(props.environmentId, resource);
  const retriedImage = useRef(false);
  const { handoff } = props;
  const source =
    uri !== null
      ? assetImageSource(props.environmentId, resource, uri)
      : handoff !== undefined
        ? { uri: handoff.uri }
        : null;

  if (source === null) {
    return (
      <View
        className={`${props.className} items-center justify-center`}
        style={
          props.maxWidth !== undefined
            ? { width: Math.min(props.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH), aspectRatio: 1.3 }
            : props.height !== undefined
              ? { height: props.height }
              : undefined
        }
      >
        <AppActivityIndicator />
      </View>
    );
  }

  return (
    <PresentationSource identifier={sourceIdentifier}>
      <MessageImage
        key={props.attachmentId}
        source={source}
        className={props.className}
        maxWidth={props.maxWidth}
        height={props.height}
        accessibilityLabel={gt`Open ${{ name: props.name }}`}
        {...handoffProps(handoff)}
        onPress={() => props.onPressPreview(withGallery({ ...previewSource, sourceIdentifier }))}
        onLoad={(size) => {
          retriedImage.current = false;
          if (handoff)
            props.onImageLoad?.({ uri: handoff.uri, aspectRatio: size.width / size.height });
        }}
        onError={() => {
          if (retriedImage.current) return;
          retriedImage.current = true;
          void refreshAssetUrl();
        }}
      />
    </PresentationSource>
  );
}

function isImageAttachment(attachment: ChatAttachment): attachment is ChatImageAttachment {
  return attachment.type === "image" || imageMimeType(attachment) !== null;
}

function isFileAttachment(attachment: ChatAttachment): attachment is ChatFileAttachment {
  return attachment.type === "file";
}

function isMediaAttachment(attachment: ChatAttachment): boolean {
  return (
    isImageAttachment(attachment) ||
    (isFileAttachment(attachment) && videoMimeType(attachment) !== null)
  );
}

function MessageAttachmentFile(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatFileAttachment;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly standaloneFile?: boolean;
  readonly available?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const sourceIdentifier = useId();
  const navigation = useNavigation();
  const { selectedThread } = useThreadSelection();
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  const preparedConnection = usePreparedConnection(props.environmentId);
  const { attachment } = props;
  const videoType = videoMimeType(attachment);
  const isPdf = isPdfFile(attachment);
  const fileTypeLabel = isPdf
    ? "PDF"
    : (attachment.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() ??
      gt({ context: "generic file type label" })`File`);
  const sizeLabel = formatAttachmentSize(attachment.sizeBytes, messages, locale);
  const httpBaseUrl = Option.isSome(preparedConnection)
    ? preparedConnection.value.httpBaseUrl
    : null;
  const openingRef = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setOpening(false);
      return () => {
        openingRef.current?.abort();
        openingRef.current = null;
      };
      // oxlint-disable-next-line react/memo-dependencies -- Changing the attachment or connection cancels the previous file open even while this screen stays focused.
    }, [props.environmentId, attachment.id, httpBaseUrl]),
  );

  const shareFile = (sourceIdentifier?: string) => {
    if (props.available === false || httpBaseUrl === null || openingRef.current) return;
    const controller = new AbortController();
    openingRef.current = controller;
    setOpening(true);
    const finish = (message: string | null) => {
      if (message !== null && !controller.signal.aborted) {
        Dialog.alert(gt`Could not open attachment`, message);
      }
      if (openingRef.current === controller) {
        openingRef.current = null;
        setOpening(false);
      }
    };
    void (async () => {
      const result = await createAssetUrl({
        environmentId: props.environmentId,
        input: {
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: attachment.mimeType,
          },
        },
      });
      if (controller.signal.aborted) return finish(null);
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        return finish(errorDisplayMessage(error, m) ?? gt`The attachment is unavailable.`);
      }
      const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      if (url === null) return finish(gt`The attachment could not be opened.`);
      const shared = await settlePromise(() =>
        downloadAndShareAttachment({
          url,
          attachment,
          signal: controller.signal,
          sourceIdentifier,
        }),
      );
      if (shared._tag === "Failure") {
        const error = squashAtomCommandFailure(shared);
        return finish(errorDisplayMessage(error, m) ?? gt`The attachment is unavailable.`);
      }
      finish(null);
    })();
  };

  const openAttachment = () =>
    isPdf
      ? props.onPressPreview({
          kind: "pdf",
          name: attachment.name,
          environmentId: props.environmentId,
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: "application/pdf",
          },
          sourceIdentifier,
        })
      : navigation.navigate("ThreadAttachment", {
          environmentId: String(props.environmentId),
          ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
          attachmentId: attachment.id,
          name: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: String(attachment.sizeBytes),
        });
  const inlineKind = inlineFilePreviewKind(attachment);
  if (inlineKind) {
    return (
      <PresentationSource identifier={sourceIdentifier}>
        <ThreadInlineFilePreview
          key={attachment.id}
          source={{
            kind: "document",
            name: attachment.name,
            mimeType: attachment.mimeType,
            environmentId: props.environmentId,
            resource: {
              _tag: "attachment",
              attachmentId: attachment.id,
              fileName: attachment.name,
              mimeType: attachment.mimeType,
              disposition: "inline",
            },
          }}
          sizeBytes={attachment.sizeBytes}
          onOpen={openAttachment}
          onPlaybackStart={props.onPlaybackStart}
          onLongPress={() => shareFile(sourceIdentifier)}
        />
      </PresentationSource>
    );
  }

  if (videoType !== null) {
    return (
      <View className="my-1" style={{ width: 224, maxWidth: "100%" }}>
        <ThreadMarkdownVideo
          source={attachmentVideoPreviewSource(props.environmentId, attachment, sourceIdentifier)}
          onPlaybackStart={props.onPlaybackStart}
        />
      </View>
    );
  }

  const disabled = props.available === false || opening || httpBaseUrl === null;
  return (
    <PresentationSource
      identifier={sourceIdentifier}
      className="my-1"
      style={{ width: 280, maxWidth: "100%" }}
    >
      <View className="min-w-0 flex-row items-center overflow-hidden rounded-xl border border-border bg-card">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
          accessibilityValue={{ text: `${fileTypeLabel}, ${sizeLabel}` }}
          accessibilityState={{ disabled, busy: opening }}
          disabled={disabled}
          className="min-w-0 flex-1 flex-row items-center gap-3 p-3 active:bg-subtle"
          onLongPress={() => shareFile(sourceIdentifier)}
          onPress={openAttachment}
        >
          <View className="h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-subtle">
            {opening ? (
              <AppActivityIndicator size="small" />
            ) : (
              <PierreEntryIcon path={attachment.name} kind="file" size={26} />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="font-yunoo-medium text-sm text-foreground" numberOfLines={2}>
              {attachment.name}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {fileTypeLabel} · {sizeLabel}
            </Text>
          </View>
          <SymbolView name="chevron.right" size={12} tintColorClassName="accent-foreground-muted" />
        </Pressable>
        {props.standaloneFile ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Download ${{ name: attachment.name }}`}
            accessibilityState={{ disabled, busy: opening }}
            disabled={disabled}
            className="mr-1 min-h-11 w-11 items-center justify-center rounded-lg active:bg-subtle disabled:opacity-40"
            onPress={() => shareFile(sourceIdentifier)}
          >
            <SymbolView name="arrow.down" size={16} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        ) : null}
      </View>
    </PresentationSource>
  );
}

const handoffProps = (handoff: SentImageHandoff | undefined) => (handoff ? { handoff } : {});

function UserMessageMedia(props: {
  readonly messageId: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly pendingAttachments: QueuedThreadMessage["attachments"];
  readonly environmentId: EnvironmentId;
  readonly maxWidth: number;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  const attachments = [...props.pendingAttachments, ...props.attachments];
  const collage = attachments.length > 1 && attachments.every(isImageAttachment);
  const imageProps = (index: number) => ({
    className: "w-full bg-user-bubble-foreground/15",
    maxWidth: collage ? undefined : props.maxWidth,
    height: !collage
      ? undefined
      : attachments.length === 2 || (attachments.length === 3 && index === 0)
        ? 192
        : attachments.length === 3
          ? (192 - StyleSheet.hairlineWidth) / 2
          : 96,
  });
  const media = [
    ...props.pendingAttachments.map((attachment, index) => {
      const image = isImageAttachment(attachment);
      return {
        image,
        content:
          image && attachment.uploadedAttachmentId ? (
            <MessageAttachmentImage
              environmentId={props.environmentId}
              attachmentId={attachment.uploadedAttachmentId}
              name={attachment.name}
              mimeType={attachment.mimeType}
              {...imageProps(index)}
              {...handoffProps(sentImageHandoff(props.messageId, index, attachment.id))}
              onImageLoad={(loaded) => rememberSentImage(props.messageId, index, loaded)}
              onPressPreview={props.onPressPreview}
            />
          ) : !image ? (
            <UserMessageVideo
              environmentId={props.environmentId}
              messageId={props.messageId}
              index={index}
              local={isFileBackedComposerAttachment(attachment) ? attachment : null}
              uploaded={
                attachment.uploadedAttachmentId === undefined
                  ? null
                  : { ...attachment, type: "file", id: attachment.uploadedAttachmentId }
              }
              onPlaybackStart={props.onPlaybackStart}
            />
          ) : (
            <PendingMessageImage
              attachment={attachment}
              {...imageProps(index)}
              {...handoffProps(sentImageHandoff(props.messageId, index, attachment.id))}
              onImageLoad={(image) => rememberSentImage(props.messageId, index, image)}
              onPressPreview={props.onPressPreview}
            />
          ),
      };
    }),
    ...props.attachments.map((attachment, index) => ({
      image: isImageAttachment(attachment),
      content: isImageAttachment(attachment) ? (
        <MessageAttachmentImage
          environmentId={props.environmentId}
          attachmentId={attachment.id}
          name={attachment.name}
          mimeType={attachment.mimeType}
          {...imageProps(props.pendingAttachments.length + index)}
          {...handoffProps(sentImageHandoff(props.messageId, index))}
          onPressPreview={props.onPressPreview}
        />
      ) : isFileAttachment(attachment) ? (
        <UserMessageVideo
          environmentId={props.environmentId}
          messageId={props.messageId}
          index={index}
          local={null}
          uploaded={attachment}
          onPlaybackStart={props.onPlaybackStart}
        />
      ) : null,
    })),
  ];
  return collage ? (
    <View
      className="overflow-hidden rounded-[20px] bg-border"
      style={{ width: 320, maxWidth: "100%", alignSelf: "flex-end", gap: StyleSheet.hairlineWidth }}
    >
      {media.length === 3 ? (
        <View className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
          <View className="min-w-0" style={{ flex: 3 }}>
            {media[0]!.content}
          </View>
          <View className="min-w-0" style={{ flex: 2, gap: StyleSheet.hairlineWidth }}>
            {media[1]!.content}
            {media[2]!.content}
          </View>
        </View>
      ) : (
        media
          .filter((_, index) => index % 2 === 0)
          .map((item, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- delivery re-ids attachments; position is the stable identity
            <View key={index} className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
              <View className="min-w-0 flex-1">{item.content}</View>
              {media[index * 2 + 1] ? (
                <View className="min-w-0 flex-1">{media[index * 2 + 1]!.content}</View>
              ) : null}
            </View>
          ))
      )}
      <View pointerEvents="none" className="absolute inset-0 rounded-[20px] border border-border" />
    </View>
  ) : (
    <View className="items-end gap-2">
      {media.map((item, index) => (
        <View
          // oxlint-disable-next-line react/no-array-index-key -- delivery re-ids attachments; a new key would remount the media
          key={index}
          className="overflow-hidden rounded-[20px]"
          style={{ width: item.image ? undefined : 320, maxWidth: "100%" }}
        >
          {item.content}
          <View
            pointerEvents="none"
            className="absolute inset-0 rounded-[20px] border border-border"
          />
        </View>
      ))}
    </View>
  );
}

function PendingMessageImage(props: {
  readonly attachment: QueuedThreadMessage["attachments"][number];
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly handoff?: SentImageHandoff;
  readonly onImageLoad?: (image: SentImageHandoff) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const { attachment, handoff } = props;
  const fileBacked = isFileBackedComposerAttachment(attachment);
  const preview = useLocalAttachmentPreview(fileBacked ? attachment : null);
  // The composer already showed this image; reuse its pixels and shape instead of a blank box.
  const uri =
    handoff?.uri ?? (fileBacked ? preview.uri : (attachment.dataUrl ?? attachment.previewUri));
  return (
    <MessageImage
      key={attachment.id}
      source={uri == null ? undefined : { uri }}
      className={props.className}
      maxWidth={props.maxWidth}
      height={props.height}
      accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
      {...handoffProps(handoff)}
      onLoad={(size) => {
        if (uri) props.onImageLoad?.({ uri, aspectRatio: size.width / size.height });
      }}
      onPress={() => {
        const source = composerImageGallery([attachment])[0];
        if (source) props.onPressPreview(withGallery(source));
      }}
    />
  );
}

/**
 * A sent video from queueing through delivery. Every stage renders this one player under a
 * thumbnail key of message and position, so swapping the local file for the server copy keeps
 * the poster on screen instead of remounting to black and extracting a frame again.
 */
function UserMessageVideo(props: {
  readonly environmentId: EnvironmentId;
  readonly messageId: string;
  readonly index: number;
  readonly local: FileBackedComposerAttachment | null;
  readonly uploaded: ChatFileAttachment | null;
  readonly onPlaybackStart: () => void;
}) {
  const sourceIdentifier = useId();
  const preview = useLocalAttachmentPreview(props.local);
  const localMimeType =
    props.local !== null ? (videoMimeType(props.local) ?? props.local.mimeType) : null;
  const current: MediaVideoPreviewSource | null =
    props.local !== null && localMimeType !== null && preview.uri !== null
      ? {
          type: "media",
          name: props.local.name,
          mimeType: localMimeType,
          uri: preview.uri,
          actionsSource: {
            name: props.local.name,
            mimeType: localMimeType,
            attachment: props.local,
          },
        }
      : props.uploaded !== null
        ? attachmentVideoPreviewSource(props.environmentId, props.uploaded, sourceIdentifier)
        : null;
  // Each copy of a message reopens its local file; keep the last source while the next one loads.
  const [shown, setShown] = useState(current);
  if (
    current !== null &&
    (shown === null || mediaVideoThumbnailKey(current) !== mediaVideoThumbnailKey(shown))
  ) {
    setShown(current);
  }
  const source = current ?? shown;
  if (source === null) {
    return (
      <View className="aspect-video items-center justify-center bg-black">
        {preview.error ? (
          <Text className="p-3 text-center text-xs text-white/70">{preview.error.message}</Text>
        ) : (
          <AppActivityIndicator />
        )}
      </View>
    );
  }
  return (
    <ThreadMarkdownVideo
      source={source}
      thumbnailKey={JSON.stringify(["user-message-video", props.messageId, props.index])}
      onPlaybackStart={props.onPlaybackStart}
      borderRadius={20}
    />
  );
}

/** A message's files as its bubble shows them. */
function MessageAttachmentList(props: {
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly environmentId: EnvironmentId;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  return props.attachments.map((attachment) =>
    isImageAttachment(attachment) ? (
      <MessageAttachmentImage
        key={attachment.id}
        environmentId={props.environmentId}
        attachmentId={attachment.id}
        name={attachment.name}
        mimeType={attachment.mimeType}
        className="mt-1.5 aspect-[1.3] w-full rounded-[18px] bg-subtle-strong"
        onPressPreview={props.onPressPreview}
      />
    ) : isFileAttachment(attachment) ? (
      <MessageAttachmentFile
        key={attachment.id}
        environmentId={props.environmentId}
        attachment={attachment}
        onPressPreview={props.onPressPreview}
        onPlaybackStart={props.onPlaybackStart}
      />
    ) : (
      <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
    ),
  );
}

function MessageAttachmentUnknown(props: { readonly name: string }) {
  return (
    <View className="flex-row items-center gap-2 py-1">
      <PierreEntryIcon path={props.name} kind="file" size={16} />
      <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
        {props.name}
      </Text>
    </View>
  );
}

// LegendList only computes hook visibility when the list has a viewability config.
const THREAD_MEDIA_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };

// The composer and overlays beside the feed keep UIKit from finding it on its own, so
// register it with the screen controller. Header minimization observes this scroll view.
function ThreadFeedScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <Animated.ScrollView {...props} />
    </NativeScrollViewMarker>
  );
}

function ThreadMediaVisibility(props: {
  readonly rowId: string;
  readonly setRetainedRowId: Dispatch<SetStateAction<string | null>>;
  readonly children: ReactNode;
}) {
  const { rowId, setRetainedRowId } = props;
  const [visible, setVisible] = useState(false);
  useViewabilityAmount<ThreadFeedEntry>(
    useCallback((token) => setVisible(token.sizeVisible > 0), []),
  );
  const retain = useCallback(
    (retained: boolean) =>
      setRetainedRowId((current) => (retained ? rowId : current === rowId ? null : current)),
    [rowId, setRetainedRowId],
  );
  return (
    <ThreadMediaRetainContext value={retain}>
      <ThreadMediaVisibleContext value={visible}>{props.children}</ThreadMediaVisibleContext>
    </ThreadMediaRetainContext>
  );
}

/** The reply a link sits in; a file it cites may be where the agent worked before writing it. */
type MarkdownLinkReply = Pick<OrchestrationV2ProjectedTurnItem, "sourceThreadId" | "sourceItemId">;

interface MarkdownLinkHandlers {
  readonly onLinkPress: (href: string, reply?: MarkdownLinkReply) => void;
  readonly fileContextMenu: (href: string) => MarkdownFileContextMenu | undefined;
  readonly onFileContextMenuAction: (
    href: string,
    actionId: string,
    reply?: MarkdownLinkReply,
  ) => void;
  /** `withGallery` pages the image through its message's images; the feed's viewer sits outside that scope. */
  readonly onImagePress?: (
    href: string,
    withGallery?: (source: FilePreviewSource) => FilePreviewSource,
  ) => void;
  readonly resolveImageSource?: MarkdownImageSourceResolver;
  readonly fileEmbedLabel?: (href: string, standalone: boolean) => string | null;
  readonly linkCustomization?: (href: string) => MarkdownLinkCustomization | undefined;
}

interface MarkdownStyleSets {
  readonly user: MarkdownStyleSet;
  readonly assistant: MarkdownStyleSet;
}

interface MarkdownStyleSet {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
}

const ARTIFACT_TEMPLATE_SYMBOL_BY_KIND: Record<
  CodexArtifactTemplate["artifactKind"],
  AppSymbolName
> = {
  document: "doc.text",
  presentation: "rectangle.on.rectangle",
  spreadsheet: "file.spreadsheet",
  site: "globe",
  "google-docs": "doc.text",
  "google-slides": "rectangle.on.rectangle",
  "google-sheets": "file.spreadsheet",
  image: "photo",
  email: "envelope",
  slack: "text.bubble",
};

function ArtifactTemplateCard(props: {
  readonly template: CodexArtifactTemplate;
  readonly onUse?: ((template: CodexArtifactTemplate) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const direction = textDirection(props.template.displayName);
  return (
    <View
      className="my-2 min-w-0 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3"
      style={direction ? { direction } : undefined}
    >
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-subtle">
        <SymbolView
          name={ARTIFACT_TEMPLATE_SYMBOL_BY_KIND[props.template.artifactKind]}
          size={20}
          tintColorClassName="accent-foreground-muted"
        />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-yunoo-bold text-sm text-foreground" numberOfLines={1}>
          {props.template.displayName}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {codexArtifactTemplatePresentationLabel(props.template.artifactKind, messages)}
        </Text>
      </View>
      {props.onUse ? (
        <Button
          label={gt`Use template`}
          tone="secondary"
          accessibilityLabel={gt`Use ${{ name: props.template.displayName }} template`}
          onPress={() => props.onUse?.(props.template)}
        />
      ) : null}
    </View>
  );
}

const AssistantMarkdownContent = memo(function AssistantMarkdownContent(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly citationSource?: Pick<AssistantCitation, "threadId" | "messageId">;
  readonly onCiteAssistantText?: (citation: AssistantCitation) => void;
  readonly markdownStyles: MarkdownStyleSet;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly reply?: MarkdownLinkReply | undefined;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  /** The read-aloud button's id for this reply; its text is `markdown`. */
  readonly readAloudId?: string | undefined;
  /** The reply is finished, so a selection in it can be read from. */
  readonly readAloudReadable?: boolean;
}) {
  const gt = useGT();
  const liveMarkdown = useLiveThreadLinkLabels(
    props.markdown,
    props.environmentId,
    useLinkedEnvironments(
      hasThreadLinks(props.markdown) ? props.environmentId : null,
      linkedThreadEnvironmentIds(props.markdown, props.environmentId),
    ),
  );
  const [quoteSelection, setQuoteSelection] = useState<{
    markdown: string;
    selectors: ReturnType<typeof collectMobileAssistantTextSelectors>;
  } | null>(null);
  if (quoteSelection !== null && quoteSelection.markdown !== liveMarkdown) setQuoteSelection(null);
  const quoteChoices = quoteSelection?.selectors ?? [];
  const cite = ({ selector }: (typeof quoteChoices)[number]) => {
    if (!props.citationSource || !props.onCiteAssistantText) return;
    setQuoteSelection(null);
    props.onCiteAssistantText({
      version: 1,
      environmentId: props.environmentId,
      ...props.citationSource,
      ...selector,
    });
  };
  const models = useModelMentions(props.environmentId, props.markdown);
  const threadIcons = useThreadChipIcons(props.environmentId, liveMarkdown);
  const withGallery = useFilePreviewGallery();
  const onImagePress = props.linkHandlers.onImagePress;
  const linkHandlers: MarkdownLinkHandlers = {
    ...props.linkHandlers,
    ...(onImagePress ? { onImagePress: (href: string) => onImagePress(href, withGallery) } : {}),
    onLinkPress: (href) => props.linkHandlers.onLinkPress(href, props.reply),
    onFileContextMenuAction: (href, actionId) =>
      props.linkHandlers.onFileContextMenuAction(href, actionId, props.reply),
    linkCustomization: (href) =>
      withChipIcon(props.linkHandlers.linkCustomization?.(href), threadIcons.get(href)),
  };

  return (
    <>
      <AssistantMarkdownBlocks
        markdown={liveMarkdown}
        onCiteText={
          props.onCiteAssistantText && props.citationSource
            ? (text, path) => {
                if (!text.trim()) return;
                if (text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) {
                  Dialog.alert(
                    gt`Quote is too long`,
                    gt`Select up to ${{ max: ASSISTANT_CITATION_MAX_TEXT_LENGTH.toLocaleString() }} characters to cite.`,
                  );
                  return;
                }
                const selectors = collectMobileAssistantTextSelectors(liveMarkdown, path, text);
                if (selectors.length === 0) {
                  Dialog.alert(
                    gt`Unable to locate quote`,
                    gt`Select more surrounding text to cite its source accurately.`,
                  );
                  return;
                }
                if (selectors.length === 1) cite(selectors[0]!);
                else setQuoteSelection({ markdown: liveMarkdown, selectors });
              }
            : undefined
        }
        markdownStyles={props.markdownStyles}
        linkHandlers={linkHandlers}
        onUseArtifactTemplate={props.onUseArtifactTemplate}
        renderImage={props.renderImage}
        skills={props.skills}
        models={models}
        readAloud={
          props.readAloudId
            ? {
                id: props.readAloudId,
                markdown: props.markdown,
                readable: props.readAloudReadable ?? false,
              }
            : undefined
        }
      />
      {quoteChoices.length > 0 && props.onCiteAssistantText ? (
        <Sheet title={gt`Choose quote source`} onClose={() => setQuoteSelection(null)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 20 }}
          >
            <ListSection
              title={gt`This text appears more than once. Choose the passage you selected.`}
            >
              {quoteChoices.map((choice) => (
                <ListActionRow
                  key={choice.selector.start}
                  label={gt`Occurrence ${{ index: choice.index + 1 }} of ${{ count: choice.count }}`}
                  description={`${choice.selector.prefix}${choice.selector.text}${choice.selector.suffix}`}
                  onPress={() => cite(choice)}
                />
              ))}
            </ListSection>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
});

// Folds split first, so an artifact card inside a fold stays inside it.
function AssistantMarkdownBlocks(props: {
  readonly markdown: string;
  readonly citationPath?: string;
  readonly onCiteText?: (text: string, path: string) => void;
  /** The reply's reference definitions, passed down by the enclosing fold. */
  readonly definitions?: ReadonlyArray<string> | undefined;
  readonly markdownStyles: MarkdownStyleSet;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly models: ReturnType<typeof useModelMentions>;
  readonly readAloud?:
    | { readonly id: string; readonly markdown: string; readonly readable: boolean }
    | undefined;
}) {
  const m = useMessages();
  const { blocks, definitions } = useMemo(() => {
    const blocks = splitMarkdownDetails(props.markdown, m).map((block) =>
      block.kind === "details"
        ? block
        : { ...block, segments: splitCodexArtifactTemplateMarkdown(block.markdown) },
    );
    const [first] = blocks;
    // A reply rendered as one document resolves its own references; skip the extra parse.
    const whole = blocks.length === 1 && first?.kind === "markdown" && first.segments.length === 1;
    return {
      blocks,
      definitions: props.definitions ?? (whole ? [] : markdownReferenceDefinitions(props.markdown)),
    };
  }, [m, props.markdown, props.definitions]);
  const chat = useChatDesign();
  const { fontFamilies } = useAppearancePreferences();
  const renderText = (
    markdown: string,
    path: string,
    key: string,
    textStyle?: NativeMarkdownTextStyle,
  ) => {
    const markdownProps = {
      markdown: renderCodexInlineDirectivesAsMarkdown(
        withReferenceDefinitions(markdown, definitions),
      ),
      skills: props.skills,
      models: props.models,
      textStyle: textStyle ?? props.markdownStyles.nativeTextStyle,
      onCiteText: props.onCiteText
        ? (text: string) => props.onCiteText?.(text, `${props.citationPath ?? ""}${path}`)
        : undefined,
      ...props.linkHandlers,
      renderImage: props.renderImage,
    };
    return props.readAloud ? (
      <ReadAloudMarkdownText key={key} {...markdownProps} readAloud={props.readAloud} />
    ) : (
      <SelectableMarkdownText key={key} {...markdownProps} />
    );
  };
  return blocks.map((block, blockIndex) => {
    if (block.kind === "details") {
      return (
        <MarkdownDetailsFold
          key={`details:${block.sourceOffset}`}
          summary={block.summary}
          initiallyOpen={block.open}
        >
          <AssistantMarkdownBlocks
            {...props}
            markdown={block.body}
            definitions={definitions}
            citationPath={`${props.citationPath ?? ""}${blockIndex}/`}
          />
        </MarkdownDetailsFold>
      );
    }
    return block.segments.map((segment, segmentIndex) => {
      const offset = block.sourceOffset + segment.sourceOffset;
      if (segment.kind === "artifact-template") {
        return (
          <ArtifactTemplateCard
            key={`artifact-template:${offset}`}
            template={segment.template}
            onUse={props.onUseArtifactTemplate}
          />
        );
      }
      if (segment.markdown.trim().length === 0) return null;
      if (chat !== null && segment.markdown.includes("|")) {
        const parts = splitTablePairs(segment.markdown);
        if (parts.some((part) => part.kind === "pairs")) {
          const texts = chatPairTextStyles(
            props.markdownStyles.nativeTextStyle,
            chat,
            fontFamilies.medium,
          );
          return parts.map((part) =>
            part.kind === "pairs" ? (
              <ChatPairs
                key={`pairs:${offset + part.offset}`}
                heads={part.heads}
                pairs={part.pairs}
                renderText={(markdown, piece) =>
                  renderText(markdown, `${blockIndex}:${segmentIndex}`, piece, texts[piece])
                }
              />
            ) : part.markdown.trim().length === 0 ? null : (
              renderText(
                part.markdown,
                `${blockIndex}:${segmentIndex}`,
                `markdown:${offset + part.offset}`,
              )
            ),
          );
        }
      }
      return renderText(segment.markdown, `${blockIndex}:${segmentIndex}`, `markdown:${offset}`);
    });
  });
}
/** What a fold's text loses to its indent. */
const FOLD_INDENT = 20;

function MarkdownDetailsFold(props: {
  readonly summary: string;
  readonly initiallyOpen: boolean;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(props.initiallyOpen);
  const iconSubtleColor = useUniwindTheme()["--color-icon-subtle"];
  const width = use(MarkdownImageAvailableWidthContext);
  return (
    <View className="my-2 border-y border-border">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.summary}
        accessibilityState={{ expanded }}
        hitSlop={4}
        className="min-h-10 flex-row items-center gap-2 py-2"
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((value) => !value);
        }}
      >
        <ThreadDisclosureChevron
          expanded={expanded}
          collapsedDirection="right"
          size={12}
          tintColor={iconSubtleColor}
        />
        <Text className="min-w-0 shrink font-yunoo-medium text-sm text-foreground">
          {props.summary}
        </Text>
      </Pressable>
      {expanded ? (
        <View className="pb-3" style={{ paddingLeft: FOLD_INDENT }}>
          <MarkdownImageAvailableWidthContext value={Math.max(0, width - FOLD_INDENT)}>
            {props.children}
          </MarkdownImageAvailableWidthContext>
        </View>
      ) : null}
    </View>
  );
}

function useMarkdownStyles(): MarkdownStyleSets {
  const { appearance, fontFamilies, monoFontFamily } = useAppearancePreferences();
  const nativeMarkdownTypography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const markdownBodyColor = theme["--color-md-body"];
  const markdownStrongColor = theme["--color-md-strong"];
  const markdownLinkColor = theme["--color-md-link"];
  const markdownBlockquoteBorder = theme["--color-md-blockquote-border"];
  const markdownCodeBg = theme["--color-md-code-bg"];
  const markdownCodeText = theme["--color-md-code-text"];
  const markdownInlineCodeText = theme["--color-foreground-secondary"];
  const markdownHrColor = theme["--color-md-hr"];
  // Native chip drawing parses opaque hex only, and this role is translucent.
  const contextChipBorderColor = flattenThemeColor(
    theme["--color-border"],
    theme["--color-user-bubble"],
  );
  const markdownUserBodyColor = theme["--color-user-bubble-foreground"];
  const markdownUserCodeBg = theme["--color-md-user-code-bg"];
  const markdownUserCodeText = theme["--color-md-user-code-text"];
  const markdownUserInlineCodeText = theme["--color-user-bubble-foreground-muted"];
  const markdownUserFenceBg = theme["--color-md-user-fence-bg"];
  const regularFontFamily = fontFamilies.regular;
  const boldFontFamily = fontFamilies.bold;
  const chat = useChatDesign();

  const sets: MarkdownStyleSets = {
    user: {
      nativeTextStyle: {
        color: markdownUserBodyColor,
        strongColor: markdownUserBodyColor,
        mutedColor: markdownUserBodyColor,
        linkColor: themeColorWithContrast(markdownLinkColor, theme["--color-user-bubble"]),
        inlineCodeColor: markdownUserInlineCodeText,
        codeColor: markdownUserCodeText,
        codeBackgroundColor: markdownUserCodeBg,
        codeBlockBackgroundColor: markdownUserFenceBg,
        fileTextColor: markdownUserBodyColor,
        quoteMarkerColor: markdownUserBodyColor,
        dividerColor: markdownUserBodyColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
        monoFontFamily,
      },
    },
    assistant: {
      nativeTextStyle: {
        color: markdownBodyColor,
        strongColor: markdownStrongColor,
        mutedColor: markdownBodyColor,
        linkColor: markdownLinkColor,
        inlineCodeColor: markdownInlineCodeText,
        codeColor: markdownCodeText,
        codeBackgroundColor: markdownCodeBg,
        codeBlockBackgroundColor: markdownCodeBg,
        fileTextColor: markdownCodeText,
        quoteMarkerColor: markdownBlockquoteBorder,
        dividerColor: markdownHrColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
        monoFontFamily,
        reply: {
          quietColor: theme["--color-foreground-muted"],
          quietFontFamily: fontFamilies.medium,
        },
      },
    },
  };
  if (chat === null) return sets;
  const scale = appearance.baseFontSize / DEFAULT_BASE_FONT_SIZE;
  return {
    user: { nativeTextStyle: chatTextStyle(sets.user.nativeTextStyle, chat, scale) },
    assistant: { nativeTextStyle: chatTextStyle(sets.assistant.nativeTextStyle, chat, scale) },
  };
}

/** Messages from other agents fold to one line so the user's own messages stay easy to find. */
function AgentMessageFoldHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId?: ThreadId;
  /** A linked environment's sender title, for when this client cannot reach it. */
  readonly senderTitle?: string;
  readonly summary: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly iconSubtleColor: ColorValue;
}) {
  const senderShell = useQuietThreadShell(
    props.senderThreadId ? scopeThreadRef(props.environmentId, props.senderThreadId) : null,
  );
  const gt = useGT();
  const label = senderShell?.title.trim() || props.senderTitle?.trim() || gt`Agent`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label }}: ${{ summary: props.summary }}`}
      accessibilityHint={
        props.expanded ? gt`Double tap to hide the message.` : gt`Double tap to show the message.`
      }
      accessibilityState={{ expanded: props.expanded }}
      hitSlop={4}
      className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onToggle();
      }}
    >
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={14}
        tintColorClassName="accent-user-bubble-foreground-muted"
      />
      <Text
        numberOfLines={1}
        className="max-w-[50%] shrink-0 font-yunoo-medium text-sm text-user-bubble-foreground-muted"
      >
        {label}
      </Text>
      <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
        {props.summary}
      </Text>
      <ThreadDisclosureChevron
        expanded={props.expanded}
        collapsedDirection="down"
        size={11}
        tintColor={props.iconSubtleColor}
      />
    </Pressable>
  );
}

function OpenSenderThreadButton(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId: ThreadId;
  /** In a linked environment, shown only when this client is connected to it. */
  readonly linked?: boolean;
}) {
  const openLinkedThread = useOpenLinkedThread();
  const linkedEnvironment = useEnvironmentPresentation(props.linked ? props.environmentId : null);
  if (props.linked && linkedEnvironment.presentation === null) return null;
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={6}
      onPress={() =>
        openLinkedThread({
          environmentId: String(props.environmentId),
          threadId: String(props.senderThreadId),
        })
      }
    >
      <Text className="font-yunoo-medium text-xs text-foreground-secondary">
        <T>Open thread</T>
      </Text>
    </Pressable>
  );
}

/** Automation prompts are long, repeated runbooks; a folded bubble keeps them out of the way. */
function ThreadAutomationMessageRow(props: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
  readonly context?: OrchestrationMessageContext;
  readonly scheduledTaskId: ScheduledTaskId | undefined;
  readonly timestampLabel: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly bubbleColor: ColorValue;
  readonly bubbleMaxWidth: number | "85%";
  readonly contentMaxWidth: number;
  readonly iconSubtleColor: ColorValue;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly onCancelPendingWorkRowCopy: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const tasks = useEnvironmentQuery(
    props.scheduledTaskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const taskTitle = tasks.data?.tasks.find((task) => task.id === props.scheduledTaskId)?.title;
  const summary = taskTitle ?? props.text.trim().split(/\r?\n/, 1)[0] ?? "";
  const machine = useEnvironmentAutomations(props.environmentId);
  const automation = props.scheduledTaskId
    ? automationOfTask(machine, props.scheduledTaskId)
    : undefined;

  return (
    <View className="mb-2 items-end">
      <View
        className="min-w-0 rounded-[20px]"
        style={{
          backgroundColor: props.bubbleColor,
          maxWidth: props.bubbleMaxWidth,
          ...(props.expanded ? { width: props.bubbleMaxWidth } : null),
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Automation: ${{ summary }}`}
          accessibilityHint={
            props.expanded ? gt`Double tap to hide the prompt.` : gt`Double tap to show the prompt.`
          }
          accessibilityState={{ expanded: props.expanded }}
          hitSlop={4}
          className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onToggle();
          }}
        >
          <SymbolView
            name="calendar.badge.clock"
            size={14}
            tintColorClassName="accent-user-bubble-foreground-muted"
          />
          <Text className="font-yunoo-medium text-sm text-user-bubble-foreground-muted">
            <T>Automation</T>
          </Text>
          <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
            {summary}
          </Text>
          <ThreadDisclosureChevron
            expanded={props.expanded}
            collapsedDirection="down"
            size={11}
            tintColor={props.iconSubtleColor}
          />
        </Pressable>
        {props.expanded ? (
          <View className="px-3.5 pb-2.5">
            <MarkdownImageAvailableWidthContext value={props.contentMaxWidth}>
              <UserMessageContent
                text={props.text}
                environmentId={props.environmentId}
                context={props.context}
                markdownStyles={props.markdownStyles}
                reviewCommentColors={props.reviewCommentColors}
                skills={props.skills}
                linkHandlers={props.linkHandlers}
                renderImage={props.renderImage}
                onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
              />
            </MarkdownImageAvailableWidthContext>
          </View>
        ) : null}
      </View>
      {props.expanded ? (
        <View className="mt-1 flex-row items-center justify-end gap-2 pr-0.5">
          {props.scheduledTaskId ? (
            <Pressable
              accessibilityRole="link"
              hitSlop={6}
              onPress={() =>
                automation === undefined
                  ? openSettings(navigation, "SettingsScheduledTasks")
                  : navigation.navigate("Automation", {
                      environmentId: props.environmentId,
                      automationId: automation.id,
                    })
              }
            >
              <Text className="font-yunoo-medium text-xs text-foreground-secondary">
                <T>Open automation</T>
              </Text>
            </Pressable>
          ) : null}
          <Text className="font-yunoo-medium text-xs tabular-nums text-foreground-secondary">
            {props.timestampLabel}
          </Text>
          <UserMessageCopyButton
            text={props.text}
            onBeforeCopy={props.onCancelPendingWorkRowCopy}
            onCopy={undefined}
            tintColor={props.iconSubtleColor}
          />
        </View>
      ) : null}
    </View>
  );
}

/** Leads with why yunoo compacted, when it did so without being asked. */
function compactionLabel(
  label: string,
  title: string | undefined,
  item: OrchestrationV2ProjectedTurnItem["item"],
  m: ReturnType<typeof useMessages>,
) {
  const compacted =
    item.type === "compaction" &&
    item.status !== "failed" &&
    item.status !== "cancelled" &&
    item.status !== "interrupted" &&
    !isOrchestrationV2WorkActive(item.status);
  const tokens = compacted ? contextCompactionTokenCounts(item) : null;
  const text =
    title === undefined || !compacted
      ? label
      : tokens
        ? m(msg`${{ title }} ${{ before: tokens.before }} → ${{ after: tokens.after }} tokens`)
        : title;
  // Non-breaking spaces keep "549K → 16.8K tokens" on one line when the label wraps.
  return text.replace(/ (→|tokens)/g, "\u00A0$1").replace(/→ /g, "→\u00A0");
}

function renderFeedEntry(
  info: { item: ThreadFeedRow; index: number },
  props: Pick<
    ThreadFeedProps,
    | "environmentId"
    | "onUseArtifactTemplate"
    | "onCiteAssistantText"
    | "skills"
    | "dispatchingMessageId"
    | "onEditPendingMessage"
    | "threadId"
    | "detailRef"
    | "botId"
    | "awaitingUser"
    | "resume"
    | "workspaceRoot"
    | "worktreeSetup"
  > & {
    /** The live line of the turn the worktree setup handed off to. */
    readonly setupChipRowId: string | null;
    readonly setupDetailsOpen: boolean;
    readonly onOpenSetupDetails: () => void;
    /** The sent message the live line speaks for. */
    readonly sendingMessageId: string | null;
    /** The error or stop on the conversation's last line. */
    readonly closingOutcomeId: string | null;
    readonly formatMessageTime: (input: string) => string;
    readonly copiedRowId: string | null;
    readonly expandedWorkRows: Record<string, boolean>;
    readonly workRowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
    readonly workGroupScrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
    readonly terminalAssistantMessageIds: ReadonlySet<string>;
    readonly unsettledTurnId: RunId | null;
    readonly compactionLabelsByEntryId: ReadonlyMap<string, { title: string; compacting: string }>;
    readonly failedRunIds: ReadonlySet<RunId>;
    readonly onCancelPendingWorkRowCopy: () => void;
    readonly onCopyWorkRow: (request: WorkRowCopyRequest) => void;
    readonly onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
    readonly onToggleWorkRow: (rowId: string, anchorKey: string) => void;
    readonly onToggleToolRow: (rowId: string, anchorKey: string, groupId?: string) => void;
    readonly onToggleUserMessage: (rowId: string, anchorKey: string) => void;
    readonly onToggleTurnFold: (runId: RunId, anchorKey: string) => void;
    /** Null where a message shows as an agent's, not as bot mail. */
    readonly botMailView: BotMailFeedView | null;
    readonly asks: ThreadAsksView | null;
    readonly onFoldAsk: (rowId: string) => void;
    readonly latestRunFailed: boolean;
    readonly onPressPreview: (source: FilePreviewSource) => void;
    readonly onPlaybackStart: () => void;
    readonly markdownLinkHandlers: MarkdownLinkHandlers;
    /** Where replies name files from; null while files stay links, as on an older server. */
    readonly deliverablesCwd: string | null;
    readonly onShareFile: ReturnType<typeof useFileShare>;
    readonly renderMarkdownImage: MarkdownImageRenderer;
    readonly renderViewedImage: MarkdownImageRenderer;
    readonly renderReasoning: (text: string, sourceId?: MessageId) => ReactNode;
    readonly iconSubtleColor: string | import("react-native").ColorValue;
    readonly replyActionSize: { readonly button: number; readonly icon: number };
    readonly screenColor: string;
    readonly userBubbleColor: string | import("react-native").ColorValue;
    readonly markdownStyles: MarkdownStyleSets;
    readonly reviewCommentColors: ReviewCommentColors;
    readonly reviewCommentBubbleWidth: number;
    readonly themeAppearance: "light" | "dark";
    readonly duoColumns: boolean;
    readonly userBubbleMaxWidth: number;
    readonly markdownContentWidth: number;
    readonly contentWidth: number;
    /** The new design's colors, null in the tablet layout. */
    readonly chat: NewDesignColors | null;
    readonly waitLine: ReactNode;
    readonly threadTitle: string;
    readonly workflowOpening: WorkflowOpening | null;
    readonly userMessageGrouping: GroupedThreadFeedRow["userMessageGrouping"];
    readonly m: ReturnType<typeof useMessages>;
  },
) {
  const entry = info.item;
  const { markdownStyles, iconSubtleColor, userBubbleColor, m, chat } = props;
  const bubblePadding = chat === null ? USER_BUBBLE_HORIZONTAL_PADDING : CHAT.padding.horizontal;
  const inReplyBubble = (wide: boolean, children: ReactNode) =>
    chat === null ? (
      <MarkdownImageAvailableWidthContext value={props.markdownContentWidth}>
        {children}
      </MarkdownImageAvailableWidthContext>
    ) : (
      <ChatBubble contentWidth={props.contentWidth} wide={wide}>
        {children}
      </ChatBubble>
    );

  if (entry.type === "bot-mail-group") {
    return props.botMailView === null ? null : (
      <View className={chat === null ? "px-1" : undefined}>
        <BotMailGroup feed={props.botMailView} row={entry} />
      </View>
    );
  }

  if (entry.type === "bot-requests") {
    return props.botMailView === null ? null : (
      <View className={chat === null ? "px-1" : undefined}>
        <BotRequestsLine feed={props.botMailView} row={entry} />
      </View>
    );
  }

  if (entry.type === "question") {
    return props.botMailView === null || props.asks === null ? null : (
      <MarkdownImageAvailableWidthContext value={props.botMailView.contentWidth}>
        <QuestionFeedRow
          row={entry}
          view={props.asks}
          feed={props.botMailView}
          workspaceRoot={props.workspaceRoot ?? null}
          onFold={props.onFoldAsk}
        />
      </MarkdownImageAvailableWidthContext>
    );
  }

  // The list has a row of its own for it.
  if (entry.type === "bot-request") return null;

  if (entry.type === "live-status") {
    return (
      <ThreadLiveStatusRow
        key={props.threadId}
        environmentId={props.environmentId}
        botId={props.botId}
        row={entry}
        compactingLabel={
          entry.compactionId === null
            ? undefined
            : props.compactionLabelsByEntryId.get(entry.compactionId)?.compacting
        }
        awaitingUser={props.awaitingUser}
        latestRunFailed={props.latestRunFailed}
        iconSubtleColor={iconSubtleColor}
        themeAppearance={props.themeAppearance}
        onToggleWork={() => props.onToggleTurnFold(LIVE_WORK_KEY, LIVE_STATUS_ROW_ID)}
        waitLine={props.waitLine}
        trailing={
          props.worktreeSetup && entry.id === props.setupChipRowId ? (
            <WorktreeSetupFoldChip
              {...props.worktreeSetup}
              detailsOpen={props.setupDetailsOpen}
              onOpenDetails={props.onOpenSetupDetails}
            />
          ) : null
        }
      />
    );
  }

  if (entry.type === "run-fold") {
    return (
      <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
        <RunFoldButton
          key={entry.id}
          fold={entry}
          environmentId={props.environmentId}
          threadId={props.threadId}
          onToggle={(runId) => props.onToggleTurnFold(runId, entry.id)}
          rowSizing={props.workRowSizing}
          iconColor={iconSubtleColor}
        />
      </View>
    );
  }

  // The live line speaks for it.
  if (entry.type === "thinking") return null;

  if (entry.type === "html-render") {
    return (
      <ThreadHtmlRender
        environmentId={props.environmentId}
        threadId={props.threadId}
        render={entry.render}
        frameWidth={props.contentWidth}
        iconColor={iconSubtleColor}
      />
    );
  }

  const renderDeliverables = (
    { deliverables }: ReplyParts,
    reply: OrchestrationV2ProjectedTurnItem | undefined,
  ) =>
    deliverables.length === 0 || props.deliverablesCwd === null ? null : (
      <ThreadReplyDeliverables
        environmentId={props.environmentId}
        threadId={props.threadId}
        cwd={props.deliverablesCwd}
        deliverables={deliverables}
        reply={
          reply === undefined
            ? null
            : { sourceThreadId: reply.sourceThreadId, sourceItemId: reply.sourceItemId }
        }
        onShareFile={props.onShareFile}
        onOpenPullRequest={props.markdownLinkHandlers.onLinkPress}
        renderLink={(markdown) => (
          <AssistantMarkdownContent
            markdown={markdown}
            environmentId={props.environmentId}
            markdownStyles={markdownStyles.assistant}
            linkHandlers={props.markdownLinkHandlers}
            {...(reply === undefined ? {} : { reply })}
            onUseArtifactTemplate={props.onUseArtifactTemplate}
            renderImage={props.renderMarkdownImage}
            skills={props.skills}
          />
        )}
      />
    );

  if (entry.type === "sent-message") {
    const parts = replyPartsOf(entry, entry.text, props.deliverablesCwd);
    return (
      <View className={chat === null ? "mb-1 px-1" : "mb-1"}>
        {parts.body === ""
          ? null
          : inReplyBubble(
              hasWideMarkdownBlock(parts.body, WIDE_MARKDOWN_BLOCK_OPTIONS),
              <AssistantMarkdownContent
                markdown={parts.body}
                environmentId={props.environmentId}
                markdownStyles={markdownStyles.assistant}
                linkHandlers={props.markdownLinkHandlers}
                onUseArtifactTemplate={props.onUseArtifactTemplate}
                renderImage={props.renderMarkdownImage}
                skills={props.skills}
              />,
            )}
        {renderDeliverables(parts, undefined)}
      </View>
    );
  }

  if (entry.type === "viewed-images") {
    const thumbnailWidth = Math.floor((props.contentWidth - VIEWED_IMAGE_GAP) / 2);
    return (
      <View className="flex-row flex-wrap pb-2" style={{ gap: VIEWED_IMAGE_GAP }}>
        {entry.images.map(({ path, pending }) => (
          <View key={path} style={{ width: thumbnailWidth }}>
            {pending ? (
              // The running Read may not have written the file yet, so hold its frame unrequested.
              <ThreadMarkdownImageView
                uri={null}
                sourceKey={path}
                unavailable={false}
                alt={null}
                onPressPreview={props.onPressPreview}
              />
            ) : (
              props.renderViewedImage({ href: path, alt: null, title: null })
            )}
          </View>
        ))}
      </View>
    );
  }

  if (entry.type === "created-bot") {
    return <CreatedBotCard environmentId={props.environmentId} created={entry.bot} />;
  }

  if (entry.type === "mcp-app") {
    return (
      <ThreadMcpApp
        key={entry.app.attachmentId}
        environmentId={props.environmentId}
        threadId={entry.sourceThreadId}
        conversationThreadId={props.threadId}
        itemId={entry.itemId}
        revision={entry.revision}
        app={entry.app}
        width={props.contentWidth}
      />
    );
  }

  if (entry.type === "work-toggle") {
    return (
      <ThreadWorkGroupToggle
        environmentId={props.environmentId}
        rowSizing={props.workRowSizing}
        expanded={entry.expanded}
        hiddenCount={entry.hiddenCount}
        iconSubtleColor={iconSubtleColor}
        summary={entry.summary}
        summaryKind={entry.summaryKind}
        themeAppearance={props.themeAppearance}
        toolSurface={entry.toolSurface}
        toolIcon={entry.toolIcon}
        toolSourceKey={entry.toolSourceKey}
        summaryToolIcon={entry.summaryToolIcon}
        hasFailure={entry.hasFailure}
        shimmer={entry.shimmer}
        thought={entry.thought}
        onToggle={() => props.onToggleWorkGroup(entry.groupId, entry.id)}
      />
    );
  }

  if (entry.type === "activity-group" && isContextHandoffActivityGroup(entry)) {
    return (
      <ThreadHandoffRow
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
        surfaceColor={props.screenColor}
      />
    );
  }

  if (entry.type === "activity-group" && isSecretRequestActivityGroup(entry)) {
    return (
      <SecretRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isHandoffRequestActivityGroup(entry)) {
    return (
      <HandoffRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isLinkRequestActivityGroup(entry)) {
    return (
      <LinkRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isContextCompactionActivityGroup(entry)) {
    const label = entry.activities[0]!.summary;
    const item = entry.activities[0]!.projectedItem.item;
    const active =
      props.unsettledTurnId !== null &&
      entry.runId === props.unsettledTurnId &&
      item.status === "running";
    const labels = props.compactionLabelsByEntryId.get(entry.id);
    const failure =
      item.type === "compaction" && item.status === "failed" ? item.summary?.trim() : undefined;
    return (
      <ThreadContextDivider
        label={
          failure
            ? `${label} · ${failure}`
            : active && labels
              ? labels.compacting
              : compactionLabel(label, labels?.title, item, m)
        }
        icon={
          item.status === "failed" ? "exclamationmark.circle" : "arrow.down.right.and.arrow.up.left"
        }
        iconColor={iconSubtleColor}
        active={active}
        failed={item.status === "failed"}
      />
    );
  }

  if (entry.type === "message") {
    const { message } = entry;
    const isUser = message.role === "user";
    const presentation = resolveUserMessagePresentation(message);
    const renderedText = presentation.text;
    const styles = isUser ? markdownStyles.user : markdownStyles.assistant;
    const attachments = message.attachments ?? [];
    const hasReviewCommentContext = presentation.text.includes("<review_comment");
    // Android does not reposition children after maxWidth clamps bubbles; definite width prevents wide-block overlap.
    const hasWideBlock = hasWideMarkdownBlock(renderedText, WIDE_MARKDOWN_BLOCK_OPTIONS);
    const assistantTurnStillInProgress =
      message.role === "assistant" &&
      props.unsettledTurnId !== null &&
      message.runId === props.unsettledTurnId;
    const showAssistantMeta =
      message.role === "assistant" &&
      props.terminalAssistantMessageIds.has(message.id) &&
      !assistantTurnStillInProgress &&
      !message.streaming;

    const workToggle = entry.workFold ? (
      <ReplyWorkToggle
        key={entry.workFold.id}
        fold={entry.workFold}
        separated={showAssistantMeta && chat === null}
        environmentId={props.environmentId}
        threadId={props.threadId}
        onToggle={(runId) => props.onToggleTurnFold(runId, entry.id)}
      />
    ) : null;

    if (isUser && props.workflowOpening?.messageId === message.id) {
      return (
        <ThreadWorkflowOpening
          environmentId={props.environmentId}
          threadId={props.threadId}
          opening={props.workflowOpening}
        />
      );
    }
    if (isUser && isThreadMoveMessage(message)) {
      return (
        <ThreadMovedDivider
          fromEnvironmentId={message.linkedSender?.environmentId}
          toEnvironmentId={props.environmentId}
          iconColor={iconSubtleColor}
        />
      );
    }
    if (isCompactionCommandFeedEntry(entry)) {
      // Stands in for the compaction item until the provider reports it.
      const active = props.unsettledTurnId !== null && message.runId === props.unsettledTurnId;
      const reason = idleCompactionOf(message);
      return (
        <ThreadContextDivider
          label={
            !active
              ? m(msg("Context compaction"))
              : reason === undefined
                ? m(msg("Compacting context"))
                : props.m(IDLE_COMPACTING_LABELS[reason])
          }
          icon="arrow.down.right.and.arrow.up.left"
          iconColor={iconSubtleColor}
          active={active}
        />
      );
    }
    if (isUser && presentation.attribution === "automation") {
      const rowId = `automation:${message.id}`;
      return (
        <ThreadAutomationMessageRow
          environmentId={props.environmentId}
          text={presentation.text}
          context={message.context}
          scheduledTaskId={presentation.scheduledTaskId}
          timestampLabel={props.formatMessageTime(message.createdAt)}
          expanded={props.expandedWorkRows[rowId] ?? false}
          onToggle={() => props.onToggleWorkRow(rowId, entry.id)}
          bubbleColor={userBubbleColor}
          bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
          contentMaxWidth={props.userBubbleMaxWidth - bubblePadding * 2}
          iconSubtleColor={iconSubtleColor}
          markdownStyles={markdownStyles.user}
          reviewCommentColors={props.reviewCommentColors}
          skills={props.skills}
          linkHandlers={props.markdownLinkHandlers}
          renderImage={props.renderMarkdownImage}
          onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
        />
      );
    }
    if (entry.shownWithRequest) return null;
    if (props.botMailView !== null && isBotMailMessage(message)) {
      return (
        <View className={chat === null ? "px-1" : undefined}>
          <BotMailMessage
            feed={props.botMailView}
            message={message}
            state={entry.botMail}
            fallback={() => renderFeedEntry(info, { ...props, botMailView: null })}
          />
        </View>
      );
    }
    if (isUser) {
      const enterAnimated = isFreshTimestamp(message.createdAt);
      const foldRowId = presentation.attribution === "agent" ? `agent:${message.id}` : null;
      // A linked environment's agent sent it from a thread there.
      const senderRef =
        message.linkedSender ??
        (message.senderThreadId
          ? scopeThreadRef(props.environmentId, message.senderThreadId)
          : null);
      const foldExpanded = foldRowId !== null && (props.expandedWorkRows[foldRowId] ?? false);
      const bubbleBodyVisible = foldRowId === null || foldExpanded;
      // The message it replies to is quoted above its text, not named inside it.
      const { text: writtenText, replyTo } =
        foldRowId === null
          ? takeReply(presentation.text, message.context)
          : { text: presentation.text, replyTo: undefined };
      const ownText = stripAttachmentOnlyBootstrapPrompt(writtenText);
      const context = message.context;
      const copyWithContext = context
        ? () =>
            writeComposerContextClipboard(message.text, {
              version: 1,
              source: { environmentId: props.environmentId, messageId: message.id },
              records: context.records,
            })
        : undefined;
      const actionable: ActionableMessage | null =
        foldRowId === null
          ? {
              messageId: message.id,
              projectedItem: message.projectedItem,
              role: "user",
              words: () =>
                composerFileLinksToPlainText(
                  replaceComposerContextReferences(ownText, (ref) => ref.label),
                ).trim() ||
                (attachments[0]?.name ?? ""),
              takesReply: presentation.attribution === null,
              copy:
                presentation.text.trim().length > 0
                  ? () => {
                      props.onCancelPendingWorkRowCopy();
                      return copyWithContext
                        ? copyWithContext()
                        : copyTextOrThrow(presentation.text);
                    }
                  : undefined,
              more: {
                at: message.createdAt,
                text: presentation.text,
                quotable: false,
                readAloudId: null,
                forkTitle: null,
              },
            }
          : null;
      const intentBadge = props.userMessageGrouping.continuesSteer
        ? null
        : resolveUserMessageIntentBadge(
            message.inputIntent,
            message.projectedItem?.item.status === "pending",
            props.m,
          );
      const referenceIds = new Set(
        collectComposerContextReferences(message.text).map((reference) => reference.contextId),
      );
      const inlineAttachmentIds = new Set(
        message.context?.records.flatMap((record) =>
          "attachmentId" in record && referenceIds.has(record.contextId)
            ? [record.attachmentId]
            : [],
        ),
      );
      const standaloneMedia = foldRowId === null;
      const mediaAttachments = standaloneMedia ? attachments.filter(isMediaAttachment) : [];
      const visibleAttachments = attachments.filter(
        (attachment) =>
          !(standaloneMedia && isMediaAttachment(attachment)) &&
          (isImageAttachment(attachment) || !inlineAttachmentIds.has(attachment.id)),
      );
      const pendingAttachments = entry.pendingMessage?.attachments ?? [];
      const pendingMedia = standaloneMedia ? pendingAttachments.filter(isMediaAttachment) : [];
      const pendingBubbleAttachments = standaloneMedia
        ? pendingAttachments.filter(
            (attachment) =>
              !isMediaAttachment(attachment) && !inlineAttachmentIds.has(attachment.id),
          )
        : pendingAttachments;
      const fileCards = standaloneMedia
        ? resolveUserMessageFileCards({
            text: presentation.text,
            attachments: attachments.length > 0 ? attachments : pendingAttachments,
            context: message.context,
          })
        : null;
      const hasBubble =
        fileCards === null &&
        (foldRowId !== null ||
          presentation.text.trim().length > 0 ||
          visibleAttachments.length + pendingBubbleAttachments.length > 0);
      const waitsToLeave =
        entry.pendingMessage !== undefined &&
        !entry.acknowledged &&
        entry.id !== props.sendingMessageId;
      const senderLink =
        foldRowId !== null && senderRef ? (
          <OpenSenderThreadButton
            environmentId={senderRef.environmentId}
            senderThreadId={senderRef.threadId}
            linked={message.linkedSender !== undefined}
          />
        ) : null;
      const badge = intentBadge ? (
        <View
          accessible
          accessibilityLabel={intentBadge.accessibilityLabel}
          className="flex-row items-center gap-1"
        >
          <SymbolView name="arrow.uturn.forward" size={12} tintColor={iconSubtleColor} />
          <Text className="font-yunoo-medium text-xs text-foreground-secondary">
            {intentBadge.label}
          </Text>
        </View>
      ) : null;
      const editPending =
        props.onEditPendingMessage !== null &&
        entry.pendingMessage &&
        !entry.acknowledged &&
        !entry.pendingMessage.creation &&
        entry.pendingMessage.messageId !== props.dispatchingMessageId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={m(msg("Edit pending message"))}
            hitSlop={8}
            className="size-7 items-center justify-center"
            onPress={() => {
              if (entry.pendingMessage && props.onEditPendingMessage) {
                props.onEditPendingMessage(entry.pendingMessage);
              }
            }}
          >
            <SymbolView name="pencil" size={14} tintColor={iconSubtleColor} />
          </Pressable>
        ) : null;
      return (
        <Animated.View
          // A prompt sits close to its own response; the answer's margin separates turns.
          className={cn(
            "items-end",
            props.userMessageGrouping.groupedWithNext ? "mb-1" : chat === null ? "mb-2" : "mb-3.5",
          )}
          {...(enterAnimated ? { entering: FadeInDown.duration(220) } : {})}
        >
          {presentation.attribution === "yunoo" ? (
            <Text className="mb-1 pr-1 font-yunoo-medium text-2xs text-foreground-muted opacity-60">
              {m(msg("Sent by Yunoo"))}
            </Text>
          ) : null}
          <MessageActions
            message={actionable}
            footer={
              chat !== null ? (
                <ChatMessageFooter own>
                  {actionable ? <MessageReactionPill message={actionable} /> : null}
                  {bubbleBodyVisible ? senderLink : null}
                  {bubbleBodyVisible ? badge : null}
                  {waitsToLeave ? (
                    <Text className="text-xs text-foreground-muted">
                      {m(msg({ context: "message not yet sent" })`Pending`)}
                    </Text>
                  ) : null}
                  {editPending}
                </ChatMessageFooter>
              ) : bubbleBodyVisible ? (
                <View className="mt-1 flex-row items-center justify-end gap-1 pr-0.5">
                  {actionable ? <MessageReactionPill message={actionable} /> : null}
                  {senderLink}
                  {badge}
                  {intentBadge ? (
                    <Text
                      accessible={false}
                      accessibilityElementsHidden
                      importantForAccessibility="no"
                      className="font-yunoo-medium text-xs text-foreground-secondary"
                    >
                      ·
                    </Text>
                  ) : null}
                  <Text className="font-yunoo-medium text-xs tabular-nums text-foreground-secondary">
                    {waitsToLeave
                      ? m(msg({ context: "message not yet sent" })`Pending`)
                      : props.formatMessageTime(message.createdAt)}
                  </Text>
                  {editPending}
                  {presentation.text.trim().length > 0 ? (
                    <UserMessageCopyButton
                      text={presentation.text}
                      onBeforeCopy={props.onCancelPendingWorkRowCopy}
                      onCopy={copyWithContext}
                      tintColor={iconSubtleColor}
                    />
                  ) : null}
                </View>
              ) : null
            }
          >
            {mediaAttachments.length + pendingMedia.length > 0 ? (
              <View
                className={hasBubble ? "mb-2" : undefined}
                style={{ width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
              >
                <UserMessageMedia
                  messageId={message.id}
                  attachments={mediaAttachments}
                  pendingAttachments={pendingMedia}
                  environmentId={props.environmentId}
                  maxWidth={props.userBubbleMaxWidth}
                  onPressPreview={props.onPressPreview}
                  onPlaybackStart={props.onPlaybackStart}
                />
              </View>
            ) : null}
            {fileCards ? (
              <View
                className="items-end"
                style={{ maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
              >
                {fileCards.map((file) => {
                  const pendingFile = pendingAttachments.find(
                    (attachment) => attachment.id === file.id,
                  );
                  return (
                    <MessageAttachmentFile
                      key={file.id}
                      environmentId={props.environmentId}
                      attachment={
                        pendingFile?.uploadedAttachmentId
                          ? { ...file, id: pendingFile.uploadedAttachmentId }
                          : file
                      }
                      available={
                        pendingFile === undefined || pendingFile.uploadedAttachmentId !== undefined
                      }
                      onPressPreview={props.onPressPreview}
                      onPlaybackStart={props.onPlaybackStart}
                      standaloneFile
                    />
                  );
                })}
              </View>
            ) : null}
            {hasBubble ? (
              <View
                className="min-w-0 rounded-[20px]"
                style={{
                  backgroundColor: userBubbleColor,
                  ...(chat === null ? null : { borderRadius: CHAT.radius }),
                  maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth,
                  ...(!bubbleBodyVisible
                    ? null
                    : hasReviewCommentContext
                      ? { width: props.reviewCommentBubbleWidth }
                      : hasWideBlock || foldExpanded
                        ? { width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }
                        : null),
                }}
              >
                {foldRowId !== null ? (
                  <AgentMessageFoldHeader
                    environmentId={senderRef?.environmentId ?? props.environmentId}
                    senderThreadId={senderRef?.threadId}
                    {...(message.linkedSender ? { senderTitle: message.linkedSender.title } : {})}
                    summary={composerFileLinksToPlainText(
                      replaceComposerContextReferences(presentation.text, (ref) => ref.label)
                        .split(/\r?\n/)
                        .find((line) => line.trim().length > 0)
                        ?.trim() ?? "",
                    ).trim()}
                    expanded={foldExpanded}
                    onToggle={() => props.onToggleWorkRow(foldRowId, entry.id)}
                    iconSubtleColor={iconSubtleColor}
                  />
                ) : null}
                {bubbleBodyVisible ? (
                  <View
                    className={cn("gap-2 px-3.5 pb-2.5", foldRowId === null && "pt-2.5")}
                    style={
                      chat === null
                        ? undefined
                        : { paddingHorizontal: bubblePadding, paddingBottom: CHAT.padding.bottom }
                    }
                  >
                    {pendingBubbleAttachments.map((attachment) =>
                      attachment.type === "image" && attachment.uploadedAttachmentId ? (
                        <MessageAttachmentImage
                          key={attachment.id}
                          environmentId={props.environmentId}
                          attachmentId={attachment.uploadedAttachmentId}
                          name={attachment.name}
                          mimeType={attachment.mimeType}
                          className="h-[140px] w-[180px] rounded-[14px]"
                          onPressPreview={props.onPressPreview}
                        />
                      ) : attachment.type === "image" ? (
                        <Pressable
                          key={attachment.id}
                          accessibilityRole="imagebutton"
                          accessibilityLabel={m(msg`Open ${{ name: attachment.name }}`)}
                          onPress={() => {
                            const source = composerImageGallery([attachment])[0];
                            if (source)
                              props.onPressPreview({
                                ...source,
                                gallery: composerImageGallery(
                                  entry.pendingMessage?.attachments ?? [],
                                  props.environmentId,
                                ),
                              });
                          }}
                        >
                          <Image
                            source={{ uri: attachment.previewUri }}
                            style={{ width: 180, height: 140, borderRadius: 14 }}
                          />
                        </Pressable>
                      ) : (
                        <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                      ),
                    )}
                    {/* An empty container still takes a gap, which pads every attachment-free bubble. */}
                    {visibleAttachments.length > 0 ? (
                      <View
                        className={inlineAttachmentIds.size ? "flex-row flex-wrap gap-2" : "gap-2"}
                      >
                        {visibleAttachments.map((attachment) => {
                          return isImageAttachment(attachment) ? (
                            <MessageAttachmentImage
                              key={attachment.id}
                              environmentId={props.environmentId}
                              attachmentId={attachment.id}
                              name={attachment.name}
                              mimeType={attachment.mimeType}
                              className={
                                inlineAttachmentIds.size
                                  ? "h-24 w-24 rounded-[14px] bg-user-bubble-foreground/15"
                                  : "aspect-[1.3] w-full rounded-[14px] bg-user-bubble-foreground/15"
                              }
                              onPressPreview={props.onPressPreview}
                            />
                          ) : isFileAttachment(attachment) ? (
                            <MessageAttachmentFile
                              key={attachment.id}
                              environmentId={props.environmentId}
                              attachment={attachment}
                              onPressPreview={props.onPressPreview}
                              onPlaybackStart={props.onPlaybackStart}
                            />
                          ) : (
                            <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                          );
                        })}
                      </View>
                    ) : null}
                    {replyTo ? (
                      <MessageQuote record={replyTo} threadRef={props.detailRef} inBubble />
                    ) : null}
                    {ownText.trim().length > 0 ? (
                      <MarkdownImageAvailableWidthContext
                        value={props.userBubbleMaxWidth - bubblePadding * 2}
                      >
                        <CollapsibleUserMessageBody
                          collapsible={foldRowId === null}
                          expanded={props.expandedWorkRows[`message:${message.id}`] ?? false}
                          onToggle={() =>
                            props.onToggleUserMessage(`message:${message.id}`, entry.id)
                          }
                          bubbleColor={userBubbleColor}
                        >
                          <UserMessageContent
                            text={ownText}
                            environmentId={props.environmentId}
                            context={message.context}
                            markdownStyles={styles}
                            reviewCommentColors={props.reviewCommentColors}
                            skills={props.skills}
                            linkHandlers={props.markdownLinkHandlers}
                            renderImage={props.renderMarkdownImage}
                            onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
                          />
                        </CollapsibleUserMessageBody>
                      </MarkdownImageAvailableWidthContext>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
          </MessageActions>
        </Animated.View>
      );
    }

    if (renderedText.trim().length === 0 && attachments.length === 0) {
      return null;
    }

    // Copying, sharing and reading aloud keep the whole reply.
    const parts = replyPartsOf(
      message,
      renderedText,
      message.role === "assistant" && !message.streaming ? props.deliverablesCwd : null,
    );
    const readAloudId = `${props.environmentId}:${props.threadId}:${message.id}`;
    const actionable: ActionableMessage | null = showAssistantMeta
      ? {
          messageId: message.id,
          projectedItem: message.projectedItem,
          role: "assistant",
          words: () => assistantMessageWords(renderedText),
          takesReply: renderedText.trim().length > 0,
          copy:
            renderedText.trim().length > 0
              ? () => {
                  props.onCancelPendingWorkRowCopy();
                  return copyTextOrThrow(renderedText);
                }
              : undefined,
          more: {
            at: message.updatedAt,
            text: renderedText,
            quotable: props.onCiteAssistantText !== undefined,
            readAloudId,
            forkTitle: props.threadTitle,
          },
        }
      : null;
    const enterAnimated = isFreshTimestamp(message.createdAt);
    const closesTurn =
      showAssistantMeta && !(message.runId && props.failedRunIds.has(message.runId));
    return (
      <Animated.View
        className={cn(
          chat !== null ? (closesTurn ? "mb-3.5" : "mb-1") : closesTurn ? "mb-5 px-1" : "mb-1 px-1",
          (hasWideBlock || parts.deliverables.length > 0) && "w-full",
        )}
        {...(enterAnimated ? { entering: FadeIn.duration(220) } : {})}
      >
        <MessageActions
          message={actionable}
          footer={
            chat !== null ? (
              // What acts on the reply is in its menu: only what it says of itself stays here.
              <ChatMessageFooter>
                {workToggle}
                {actionable ? <MessageReactionPill message={actionable} /> : null}
              </ChatMessageFooter>
            ) : showAssistantMeta ? (
              <View className="mt-1 flex-row flex-wrap items-center gap-1">
                <CopyTextButton
                  accessibilityLabel={m(msg("Copy message"))}
                  text={renderedText}
                  onBeforeCopy={props.onCancelPendingWorkRowCopy}
                  tintColor={iconSubtleColor}
                  buttonSize={props.replyActionSize.button}
                  iconSize={props.replyActionSize.icon}
                />
                <AssistantShareButton
                  text={renderedText}
                  iconColor={iconSubtleColor}
                  buttonSize={props.replyActionSize.button}
                  iconSize={props.replyActionSize.icon}
                />
                {message.projectedItem ? (
                  <AssistantForkButton
                    environmentId={props.environmentId}
                    iconColor={iconSubtleColor}
                    buttonSize={props.replyActionSize.button}
                    iconSize={props.replyActionSize.icon}
                    projectedItem={message.projectedItem}
                    sourceTitle={props.threadTitle}
                  />
                ) : null}
                <ReadAloudButton
                  id={readAloudId}
                  text={renderedText}
                  buttonSize={props.replyActionSize.button}
                  iconSize={props.replyActionSize.icon}
                />
                <Text className="font-yunoo-medium text-xs tabular-nums text-foreground-secondary">
                  {props.formatMessageTime(message.updatedAt)}
                </Text>
                {workToggle}
                {actionable ? <MessageReactionPill message={actionable} /> : null}
              </View>
            ) : workToggle ? (
              // A reply without actions, as while a steered turn goes on, still leads to its work.
              <View className="mt-1 flex-row flex-wrap items-center gap-1">{workToggle}</View>
            ) : null
          }
        >
          {parts.body.trim().length > 0
            ? inReplyBubble(
                hasWideBlock,
                <AssistantMarkdownContent
                  markdown={parts.body}
                  environmentId={props.environmentId}
                  citationSource={{ threadId: props.threadId, messageId: message.id }}
                  onCiteAssistantText={props.onCiteAssistantText}
                  markdownStyles={styles}
                  linkHandlers={props.markdownLinkHandlers}
                  reply={message.projectedItem}
                  onUseArtifactTemplate={props.onUseArtifactTemplate}
                  renderImage={props.renderMarkdownImage}
                  skills={props.skills}
                  readAloudId={readAloudId}
                  readAloudReadable={showAssistantMeta}
                />,
              )
            : null}
          {renderDeliverables(parts, message.projectedItem)}
          <MessageAttachmentList
            attachments={attachments}
            environmentId={props.environmentId}
            onPressPreview={props.onPressPreview}
            onPlaybackStart={props.onPlaybackStart}
          />
        </MessageActions>
      </Animated.View>
    );
  }

  const outcome = feedRowOutcome(entry);
  if (outcome !== null) {
    return (
      <ThreadOutcomeRow
        key={outcome.id}
        environmentId={props.environmentId}
        activity={outcome}
        botId={props.botId}
        closing={props.closingOutcomeId === outcome.id}
        nothingAbove={entry.nothingAbove === true}
        resume={props.resume ?? NO_RESUME}
        copied={props.copiedRowId === outcome.id}
        expanded={props.expandedWorkRows[outcome.id] ?? false}
        onToggle={() => props.onToggleToolRow(outcome.id, entry.id)}
        onCopy={() =>
          props.onCopyWorkRow({
            row: outcome,
            fetchedItem: null,
            isRead: false,
            fetchTurnItem: () => Promise.resolve(null),
          })
        }
      />
    );
  }

  const question = answeredQuestion(entry.activities[0]);
  if (question !== null) {
    return (
      <ThreadQuestionExchange
        key={question.activity.id}
        environmentId={props.environmentId}
        item={question.item}
        answer={question.answer}
        time={props.formatMessageTime(question.activity.createdAt)}
        bubbleColor={userBubbleColor}
        bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
        textStyle={markdownStyles.assistant.nativeTextStyle}
        onLinkPress={props.markdownLinkHandlers.onLinkPress}
      />
    );
  }

  return (
    <ThreadWorkLog
      activities={entry.activities}
      continuesWorkLog={entry.continuesWorkLog}
      environmentId={props.environmentId}
      workspaceRoot={props.workspaceRoot}
      anchorKey={entry.id}
      copiedRowId={props.copiedRowId}
      expandedRows={props.expandedWorkRows}
      rowSizing={props.workRowSizing}
      scrollPositions={props.workGroupScrollPositions}
      iconSubtleColor={iconSubtleColor}
      edgeFadeColor={props.screenColor}
      themeAppearance={props.themeAppearance}
      onCopyRow={props.onCopyWorkRow}
      onToggleRow={props.onToggleToolRow}
      renderImage={props.renderViewedImage}
      renderReasoning={props.renderReasoning}
      onPressPreview={props.onPressPreview}
    />
  );
}

type UserMessageContentProps = {
  readonly text: string;
  readonly environmentId: EnvironmentId;
  readonly context?: OrchestrationMessageContext;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly onCancelPendingWorkRowCopy: () => void;
};

function UserMessageContent(props: UserMessageContentProps) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const [selected, setSelected] = useState<{ contextId: string; label: string } | null>(null);
  const navigation = useNavigation();
  const openThreadLink = useOpenThreadLink(props.environmentId);
  const { selectedThread } = useThreadSelection();
  const liveText = useLiveThreadLinkLabels(
    props.text,
    props.environmentId,
    useLinkedEnvironments(
      hasThreadLinks(props.text) ? props.environmentId : null,
      linkedThreadEnvironmentIds(props.text, props.environmentId),
    ),
  );
  const threadIcons = useThreadChipIcons(props.environmentId, liveText, props.context?.records);
  const displayLabel = (label: string, contextId: string) => {
    const record = props.context?.records.find((item) => item.contextId === contextId);
    return record?.kind === "review-comment" && "rangeLabel" in record
      ? reviewCommentChipLabel(label, record.rangeLabel, messages)
      : label;
  };
  const text = replaceComposerContextReferences(liveText, (ref) => {
    const available = props.context?.records.some((record) => record.contextId === ref.contextId);
    const label = available
      ? displayLabel(ref.label, ref.contextId)
      : gt`${{ label: ref.label }} (unavailable)`;
    return `[${label}](yunoo-context://v1/${ref.kind}/${ref.contextId})`;
  });
  const onLinkPress = (href: string) => {
    const reference = parseComposerContextHref(href);
    if (!reference) return props.linkHandlers.onLinkPress?.(href);
    const record = props.context?.records.find(
      (record) => record.contextId === reference.contextId,
    );
    if (record?.kind === "mention" && "path" in record) {
      props.linkHandlers.onLinkPress?.(record.path);
      return;
    }
    if (record?.kind === "thread" && "threadId" in record) {
      openThreadLink(scopeThreadRef(record.environmentId, record.threadId));
      return;
    }
    const document = composerDocumentAttachmentRecord(record);
    if (document) {
      navigation.navigate("ThreadAttachment", {
        environmentId: String(props.environmentId),
        ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
        attachmentId: document.attachmentId,
        name: document.name,
        mimeType: document.mimeType,
        sizeBytes: String(document.sizeBytes),
      });
      return;
    }
    setSelected({
      contextId: reference.contextId,
      label: record ? displayLabel(record.label, record.contextId) : gt`Context unavailable`,
    });
  };
  return (
    <>
      <UserMessageMarkdownContent
        {...props}
        text={text}
        linkHandlers={{
          ...props.linkHandlers,
          onLinkPress,
          fileContextMenu: (href) => {
            const reference = parseComposerContextHref(href);
            if (!reference) return props.linkHandlers.fileContextMenu(href);
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            return {
              title: record?.label ?? gt`Context unavailable`,
              actions: [
                { id: "open-context", title: gt`Open context` },
                { id: "copy-context", title: gt`Copy context`, disabled: !record },
              ],
            };
          },
          onFileContextMenuAction: (href, actionId) => {
            const reference = parseComposerContextHref(href);
            if (!reference) return props.linkHandlers.onFileContextMenuAction(href, actionId);
            if (actionId === "open-context") return onLinkPress(href);
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            if (actionId === "copy-context" && record) {
              props.onCancelPendingWorkRowCopy();
              void writeComposerContextClipboard(
                formatComposerContextReference({
                  ...reference,
                  label: record.label,
                }),
                {
                  version: 1,
                  source: { environmentId: props.environmentId },
                  records: [record],
                },
              )
                .then(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
                .catch(() => {
                  Dialog.alert(gt`Could not copy context`, gt`Try copying this context again.`);
                });
            }
          },
          linkCustomization: (href) =>
            withChipIcon(
              enrichedContextLinkCustomization(
                href,
                props.context?.records ?? [],
                messages,
                locale,
              ) ?? props.linkHandlers.linkCustomization?.(href),
              threadIcons.get(href),
            ),
        }}
      />
      {selected ? (
        <ComposerContextSheet
          label={selected.label}
          environmentId={props.environmentId}
          records={props.context?.records}
          record={props.context?.records.find((record) => record.contextId === selected.contextId)}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

function UserMessageMarkdownContent(props: UserMessageContentProps) {
  const text = props.text;
  const models = useModelMentions(props.environmentId, text);
  const messages = useMessages();
  const segments = parseReviewCommentMessageSegments(text, messages);
  const hasReviewComment = segments.some((segment) => segment.kind === "review-comment");
  const contextClipboardFragment = props.context
    ? (encodeComposerContextFragment({
        version: 1,
        source: { environmentId: props.environmentId },
        records: props.context.records,
      }) ?? undefined)
    : undefined;
  if (!hasReviewComment) {
    return (
      <SelectableMarkdownText
        markdown={text}
        userMessage
        contextClipboardFragment={contextClipboardFragment}
        skills={props.skills}
        models={models}
        textStyle={props.markdownStyles.nativeTextStyle}
        preserveSoftBreaks
        {...props.linkHandlers}
        renderImage={props.renderImage}
      />
    );
  }

  return (
    <View className="w-full gap-2">
      {segments.map((segment) => {
        if (segment.kind === "review-comment") {
          return (
            <ReviewCommentCard
              key={segment.comment.id}
              comment={segment.comment}
              colors={props.reviewCommentColors}
            />
          );
        }

        const text = segment.text.trim();
        if (text.length === 0) {
          return null;
        }

        return (
          <SelectableMarkdownText
            key={segment.id}
            markdown={text}
            userMessage
            contextClipboardFragment={contextClipboardFragment}
            skills={props.skills}
            models={models}
            textStyle={props.markdownStyles.nativeTextStyle}
            preserveSoftBreaks
            {...props.linkHandlers}
            renderImage={props.renderImage}
          />
        );
      })}
    </View>
  );
}

function ThreadFeedPlaceholder(props: {
  readonly bottomInset: number;
  readonly detail: string;
  readonly horizontalPadding: number;
  readonly title: string;
  readonly topInset: number;
}) {
  return (
    <View
      style={{
        flex: 1,
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: props.topInset,
        paddingBottom: props.bottomInset,
        paddingHorizontal: props.horizontalPadding + 24,
      }}
    >
      <View className="max-w-[320px] items-center gap-2">
        <Text className="text-center font-yunoo-bold text-lg text-foreground">{props.title}</Text>
        <Text className="text-center text-sm leading-normal text-foreground-secondary">
          {props.detail}
        </Text>
      </View>
    </View>
  );
}

// A hook's return value is frozen to the compiler, so ThreadFeed's later
// hooks can't drag this derivation into an uncached scope.
function useThreadFeedPresentation(
  props: ThreadFeedProps,
  expandedTurnIds: ReadonlySet<RunId>,
  expandedWorkGroups: Record<string, boolean>,
  revealedMessageId: MessageId | null,
): ReadonlyArray<ThreadFeedRow> {
  const [feedCache] = useState(createThreadFeedCache);
  const [arrangeBotRequests] = useState(createBotRequestArranger);
  const [arrangeBotMail] = useState(createBotMailArranger);
  const [arrangeQuestions] = useState(createQuestionArranger);
  const mail = useThreadBotMail(props.detailRef);
  const answeredByAgent = useAnsweredByAgent(props.asks === null ? null : props.detailRef);
  const messages = useMessages();
  const locale = useLocale();
  const toolCallVisibility = props.toolCallVisibility ?? "showAll";
  const expandedGroupIds = new Set(
    Object.entries(expandedWorkGroups)
      .filter(([, expanded]) => expanded)
      .map(([groupId]) => groupId),
  );
  const rows = deriveThreadFeedPresentation(
    props.feed,
    props.latestRun,
    expandedTurnIds,
    expandedGroupIds,
    props.activeWorkStartedAt,
    props.runlessWorkActive ?? false,
    feedCache,
    {
      toolCallVisibility,
      revealedMessageId,
      windowsHost: props.windowsHost ?? false,
    },
    messages,
    locale,
  );
  const arranged = arrangeBotMail(
    arrangeBotRequests(
      arrangeThreadFeed(rows, {
        feed: props.feed,
        latestRun: props.latestRun,
        isWorking: props.activeWorkStartedAt !== null && props.latestRun?.status !== "preparing",
        activeWorkStartedAt: props.activeWorkStartedAt,
        expandedRunIds: expandedTurnIds,
        toolCallVisibility,
        hasBot: props.botId !== null,
      }),
      { mail, revealedMessageId },
    ),
    { mail, marks: expandedGroupIds, revealedMessageId },
  );
  return appendPendingThreadMessages<ThreadFeedRow>(
    props.asks === null
      ? arranged
      : arrangeQuestions(arranged, {
          asks: props.asks.asks,
          openId: props.asks.openId,
          own: {
            environmentId: props.environmentId,
            threadId: props.threadId,
            botId: props.botId,
          },
          answeredByAgent,
        }),
    props.feed,
    props.queuedMessages,
  );
}

type DisclosureLayout = {
  /** Each row's top relative to the anchor row's top, before the toggle. */
  positions: ReadonlyMap<string, number>;
  anchorIndex: number;
  /** Distance from the anchor's top to the end of the content, before the toggle. */
  anchorToEnd: number;
  list: LegendListRef;
  playing: boolean;
};
const DISCLOSURE_DETAIL_DELAY_MS = 135;
const DISCLOSURE_DETAIL_FADE_MS = 70;
const unsubscribeNothing = () => {};

function feedContentEnd(state: ReturnType<LegendListRef["getState"]>): number | undefined {
  const last = state.data.length - 1;
  if (last < 0) return undefined;
  const position = state.positionAtIndex(last);
  return position === undefined ? undefined : position + state.sizeAtIndex(last);
}

const SYNC_DIMMED_STYLE = { opacity: 0.76 } as const;

function DisclosureRow(props: {
  itemKey: string;
  index: number;
  layout: DisclosureLayout | null;
  dimmed: boolean;
  children: ReactNode;
}) {
  const { itemKey, layout } = props;
  const previous = layout?.positions.get(itemKey);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!layout || layout.playing || previous === undefined) return unsubscribeNothing;
      const state = layout.list.getState();
      const stops = [
        state.listenToPosition(itemKey, notify),
        state.listen("totalSize", notify),
        state.listen("isAtEnd", notify),
        state.listen("isFollowingEnd", notify),
      ];
      return () => {
        for (const stop of stops) stop();
      };
    },
    [itemKey, layout, previous],
  );
  // Rows hold their old screen spot relative to whatever stays still: the content end
  // while the feed sits at the bottom (end follow, or a collapse that clamps the scroll),
  // otherwise the anchored disclosure row.
  const getOffset = () => {
    if (!layout || layout.playing || previous === undefined) return 0;
    const state = layout.list.getState();
    const position = state.positionAtIndex(props.index);
    if (position === undefined) return 0;
    if (state.isFollowingEnd || state.isAtEnd) {
      const end = feedContentEnd(state);
      return end === undefined ? 0 : previous - layout.anchorToEnd - (position - end);
    }
    if (previous <= 0) return 0;
    const anchor = state.positionAtIndex(layout.anchorIndex);
    return anchor === undefined ? 0 : previous - (position - anchor);
  };
  const offset = useSyncExternalStore(subscribe, getOffset, getOffset);
  const entering = !!layout && previous === undefined;
  return (
    <Animated.View
      collapsable={false}
      style={
        layout
          ? {
              opacity: entering && !layout.playing ? 0 : props.dimmed ? 0.76 : 1,
              transform: [{ translateY: offset }],
              transitionProperty: layout?.playing ? (entering ? "opacity" : "transform") : "none",
              transitionDuration: entering
                ? DISCLOSURE_DETAIL_FADE_MS
                : THREAD_DISCLOSURE_TRANSITION_MS,
              transitionDelay: entering ? DISCLOSURE_DETAIL_DELAY_MS : 0,
              transitionTimingFunction: "ease-out",
            }
          : props.dimmed
            ? SYNC_DIMMED_STYLE
            : undefined
      }
    >
      {props.children}
    </Animated.View>
  );
}

// A thread switch remounts the feed. Starting from the last split pane's size lays rows out once,
// instead of at width 0 and again when the new feed's own layout reports the same width.
let lastSplitViewport: { windowWidth: number; width: number; height: number } | null = null;

/** Tells mobile:metrics' probe the commit that first showed this thread's rows. */
function PerfContentMark(props: { readonly probe: PerfProbe; readonly thread: string }) {
  const { probe, thread } = props;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reports the visible commit to the dev-only perf probe
  useLayoutEffect(() => probe.contentShown(thread), [probe, thread]);
  return null;
}

export const ThreadFeed = memo(function ThreadFeed(props: ThreadFeedProps) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const formatMessageTime = useMessageTimeFormatter();
  // Reading stops on leaving the thread: when another thread shows, or this one closes. Screens
  // opened over it, such as a file preview, keep it reading.
  const readsHere = useCallback(
    () =>
      readAloudController
        .getSnapshot()
        .id?.startsWith(`${props.environmentId}:${props.threadId}:`) === true,
    [props.environmentId, props.threadId],
  );
  useFocusEffect(
    useCallback(() => {
      if (readAloudController.getSnapshot().id && !readsHere()) readAloudController.stop();
    }, [readsHere]),
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- Closing the thread stops its reading, which outlives the screen otherwise.
  useEffect(
    () => () => {
      if (readsHere()) readAloudController.stop();
    },
    [readsHere],
  );
  const { listRef, onIsAtEndChange, onHeaderMaterialVisibilityChange, onMoved } = props;
  const workflowOpening = useWorkflowOpening(props.detailRef);
  const deviceType = useDeviceType();
  const duoColumns = useNativeWorkspaceColumnsSupported() && isDuoDevice(deviceType);
  const openPullRequest = useOpenPullRequest();
  const navigation = useNavigation();
  const openThreadLink = useOpenThreadLink(props.environmentId);
  const openLocalPreview = useOpenLocalPreview();
  const previewTunnelOff = useEnvironmentPreviewTunnelOff(props.environmentId);
  // Without the tunnel, loopback links fall through to the system browser like any other link.
  const deviceLoopbackUrl = (href: string) =>
    previewTunnelOff ? null : loopbackUrlForDevice(href);
  // Recycling a row disposes its native audio player, so a started clip's row stays rendered.
  const [retainedMediaRowId, setRetainedMediaRowId] = useState<string | null>(null);
  const focused = useIsFocused();
  if (!focused && retainedMediaRowId !== null) setRetainedMediaRowId(null);
  const { themeAppearance } = useAppearancePreferences();
  const copyFeedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workRowCopyRef = useRef<WorkRowCopyCoordinator | null>(null);
  const headerMaterialVisibleRef = useRef(false);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const { appearance } = useAppearancePreferences();
  const workRowSizing = deriveThreadWorkLogSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const settledPaneWidth = useWorkspaceSettledContentWidth();
  const splitLayout = (props.layoutVariant ?? "compact") !== "compact";
  const [initialSplitViewport] = useState(() =>
    splitLayout && lastSplitViewport?.windowWidth === windowWidth ? lastSplitViewport : null,
  );
  const [measuredViewportWidth, setViewportWidth] = useState(() =>
    splitLayout ? (initialSplitViewport?.width ?? 0) : windowWidth,
  );
  const viewportWidth =
    settledPaneWidth !== null ? Math.round(settledPaneWidth) : measuredViewportWidth;
  const [viewportHeight, setViewportHeight] = useState(() => initialSplitViewport?.height ?? 0);
  const [disclosureLayout, setDisclosureLayout] = useState<DisclosureLayout | null>(null);
  const disclosureMotionRef = useRef<DisclosureLayout | null>(null);
  const disclosureMotionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disclosureSettleFrameRef = useRef<number | null>(null);
  const disclosureSettleSecondFrameRef = useRef<number | null>(null);
  const reflowAnchorRef = useRef<
    (ThreadFeedReflowAnchor & { readonly rowTopOffset: number }) | null
  >(null);
  const reflowFrameRef = useRef<number | null>(null);
  const reduceMotion = useReduceMotionEnabled();
  const [interactionState, setInteractionState] = useState<{
    readonly copiedRowId: string | null;
    readonly expandedWorkGroups: Record<string, boolean>;
    readonly expandedWorkRows: Record<string, boolean>;
    readonly expandedTurnIds: ReadonlySet<RunId>;
    readonly revealedMessageId: MessageId | null;
  }>({
    copiedRowId: null,
    expandedWorkGroups: {},
    expandedWorkRows: {},
    expandedTurnIds: new Set(),
    revealedMessageId: null,
  });
  const { copiedRowId, expandedWorkGroups, expandedWorkRows, expandedTurnIds, revealedMessageId } =
    interactionState;
  const markdownLinkRequest = useRef<AbortController | null>(null);
  const onInlinePlaybackStart = () => {
    markdownLinkRequest.current?.abort();
  };
  const cancelPendingWorkRowCopy = () => {
    notifyClipboardWriteStart();
  };
  useFocusEffect(
    useCallback(
      () => () => {
        markdownLinkRequest.current?.abort();
        workRowCopyRef.current?.cancel();
      },
      [],
    ),
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- subscribes to app clipboard writes so a slow work-row detail fetch never overwrites a newer copy
  useEffect(() => subscribeClipboardWriteStart(() => workRowCopyRef.current?.cancel()), []);
  // A preview belongs to the thread and presentation it was opened from: a change closes it and
  // aborts a pending lookup.
  const markdownLinkScope = JSON.stringify([
    props.environmentId,
    props.threadId,
    props.contentPresentation.kind,
  ]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- A scope change (thread or presentation) aborts pending link lookups and copy detail fetches opened from the old scope.
  useLayoutEffect(
    () => () => {
      markdownLinkRequest.current?.abort();
      workRowCopyRef.current?.cancel();
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- re-run cleanup whenever scope changes
    [markdownLinkScope],
  );
  const [preview, setPreview] = useState<{
    readonly scope: string;
    readonly file: FilePreviewSource | null;
    readonly video: VideoPreviewSource | null;
  } | null>(null);
  if (preview !== null && preview.scope !== markdownLinkScope) setPreview(null);
  const expandedFile = preview?.scope === markdownLinkScope ? preview.file : null;
  const expandedVideo = preview?.scope === markdownLinkScope ? preview.video : null;
  const openPreview = (
    scope: string,
    media: { file: FilePreviewSource } | { video: VideoPreviewSource },
  ) =>
    setPreview((current) => {
      const live = current?.scope === scope ? current : null;
      return {
        scope,
        file: "file" in media ? media.file : (live?.file ?? null),
        video: "video" in media ? media.video : (live?.video ?? null),
      };
    });
  const closeFilePreview = () =>
    setPreview((current) => (current === null ? null : { ...current, file: null }));
  const closeVideoPreview = () =>
    setPreview((current) => (current === null ? null : { ...current, video: null }));
  const [savedToPhotos, setSavedToPhotos] = useState(false);
  const savedToPhotosTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- clears the temporary save toast timer on unmount
  useEffect(
    () => () => {
      if (savedToPhotosTimerRef.current !== null) clearTimeout(savedToPhotosTimerRef.current);
    },
    [],
  );
  const showSavedToPhotos = () => {
    if (savedToPhotosTimerRef.current !== null) clearTimeout(savedToPhotosTimerRef.current);
    setSavedToPhotos(true);
    savedToPhotosTimerRef.current = setTimeout(() => {
      savedToPhotosTimerRef.current = null;
      setSavedToPhotos(false);
    }, 2_000);
  };
  const fileShareSourceIdentifier = useId();
  const shareFileChip = useFileChipShare(
    props.environmentId,
    props.threadId,
    fileShareSourceIdentifier,
    showSavedToPhotos,
  );
  const onShareFile = useFileShare(props.environmentId, fileShareSourceIdentifier);
  const serverConfig = useEnvironmentServerConfig(props.environmentId);
  // Until the server has said what it can do, take it that it can: a reopened conversation would
  // otherwise show links first and move once the rows replace them.
  const deliverablesCwd =
    serverConfig === null || serverConfig.environment.capabilities.workspaceFileDownloads === true
      ? (props.workspaceRoot ?? null)
      : null;
  const horizontalPadding = splitLayout ? 20 : 16;
  const contentLeftInset = props.contentSideInsets?.left ?? 0;
  const contentRightInset = props.contentSideInsets?.right ?? 0;
  const usableViewportWidth = Math.max(0, viewportWidth - contentLeftInset - contentRightInset);
  const contentHorizontalPadding = deriveCenteredContentHorizontalPadding({
    viewportWidth: usableViewportWidth,
    maxContentWidth: props.contentMaxWidth ?? null,
    minimumPadding: horizontalPadding,
  });
  const contentWidth = Math.max(0, usableViewportWidth - contentHorizontalPadding * 2);
  const chat = useChatDesign();
  const userBubbleMaxWidth = contentWidth * (chat === null ? 0.85 : CHAT.bubbleShare);
  const markdownContentWidth = Math.max(0, contentWidth - ASSISTANT_ROW_HORIZONTAL_PADDING * 2);
  const reviewCommentBubbleWidth = Math.min(Math.max(280, contentWidth * 0.85), contentWidth);
  const barInset = useBarInset();
  const columnTopInset = useContentTopInset();
  const bottomContentInset = props.contentBottomInset ?? 18;
  const usesNativeAutomaticInsets =
    props.usesAutomaticContentInsets === true && Platform.OS === "ios";
  // Without the native contentInset, a list-header spacer clears the bar the column lays content under.
  const topContentInset = usesNativeAutomaticInsets ? 0 : columnTopInset;
  const anchorTopInset = usesNativeAutomaticInsets ? barInset : topContentInset;

  const theme = useUniwindTheme();
  const iconSubtleColor = theme["--color-icon-subtle"];
  const { buttonSize: androidButtonSize, smallIconSize: androidIconSize } =
    useAndroidControlSizing();
  const replyActionSize = useMemo(
    () =>
      Platform.OS === "android"
        ? { button: androidButtonSize, icon: androidIconSize }
        : { button: 28, icon: 13 },
    [androidButtonSize, androidIconSize],
  );
  const screenColor = theme["--color-screen"];
  const userBubbleColor = theme["--color-user-bubble"];
  const openSkillInstructions = (path: string) => {
    void Haptics.selectionAsync();
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(path),
    });
  };
  const resolveLinkedThread = (href: string) => {
    const link = parseThreadLinkHref(href);
    if (!link) return null;
    const resolved = resolveThreadLink(
      (atom) => appAtomRegistry.get(atom),
      link,
      props.environmentId,
    );
    if (resolved !== null || link.environmentId !== null) return resolved;
    // A v1 link names no environment, so it falls back to this message's.
    return scopeThreadRef(props.environmentId, link.threadId);
  };
  // Prefer the thread workspace before looking across projects or in agent directories.
  const findFileLinkTarget = async (
    linkPath: string,
    path: string,
    signal: AbortSignal,
    reply: MarkdownLinkReply | undefined,
  ): Promise<string> => {
    const relativePath = resolveWorkspaceRelativeFilePath(props.workspaceRoot, path);
    if (
      !props.workspaceRoot ||
      !relativePath ||
      /[\\/]$/.test(linkPath) ||
      workspaceLinkLookupQuery(linkPath, props.workspaceRoot) === null ||
      !readEnvironmentScope(props.environmentId, AuthFilesystemReadScope)
    ) {
      return relativePath ?? path;
    }
    const workspaceRoot = props.workspaceRoot;
    const basenameLookup = needsWorkspaceBasenameLookup(relativePath);
    const originalPath = resolveWorkspaceFilePath(workspaceRoot, relativePath);
    const queryOptions = { signal, reportFailure: false, reportDefect: false };
    const searchRoot = (root: string) =>
      executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.searchEntries({
          environmentId: props.environmentId,
          input: {
            cwd: root,
            query: workspaceLinkLookupQuery(relativePath, root) ?? relativePath,
            kind: "file",
            limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
          },
        }),
        queryOptions,
      ).then((result) => ({
        root,
        entries: result._tag === "Success" ? result.value.entries : [],
      }));
    const metadataOf = (target: string) =>
      executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.fileMetadata({
          environmentId: props.environmentId,
          input: { path: target },
        }),
        queryOptions,
      );
    const lookup = async () => {
      const own = await searchRoot(workspaceRoot);
      let match = pickWorkspaceLinkMatch(relativePath, workspaceRoot, own.entries);
      const otherProject = match === null;
      if (otherProject) {
        const threadProjectId = appAtomRegistry.get(
          environmentThreadShells.threadShellAtom(
            scopeThreadRef(props.environmentId, props.threadId),
          ),
        )?.projectId;
        const otherRoots = appAtomRegistry
          .get(environmentProjects.projectsAtom)
          .flatMap((project) =>
            project.environmentId === props.environmentId &&
            project.id !== threadProjectId &&
            project.workspaceRoot !== workspaceRoot
              ? [project.workspaceRoot]
              : [],
          );
        if (otherRoots.length > 0) {
          const projectSearches = await Promise.all(otherRoots.map(searchRoot));
          match = pickProjectLinkMatch(relativePath, [own, ...projectSearches]);
        }
      }
      if (match === null && reply !== undefined && !signal.aborted) {
        // An unresolved project lookup falls back to the agent's working directories.
        const agentRoots = agentWorkingDirectories(
          appAtomRegistry.get(
            environmentThreadDetails.quietThreadAtom(
              scopeThreadRef(props.environmentId, props.threadId),
            ),
          )?.projection.visibleTurnItems ?? [],
          reply,
        ).filter((root) => root !== workspaceRoot);
        const agentPaths = agentRoots.map((root) => resolveWorkspaceFilePath(root, relativePath));
        if (agentPaths.length === 0) return relativePath;
        const [original, ...found] = await Promise.all(
          [originalPath, ...agentPaths].map(metadataOf),
        );
        if (original?._tag !== "Success" || original.value !== null) return relativePath;
        const index = found.findIndex(
          (result) => result._tag === "Success" && result.value?.kind === "file",
        );
        const literal = agentPaths[index];
        if (literal !== undefined || !basenameLookup) {
          return literal ?? relativePath;
        }
        return (
          (await findAgentDirectoryMatch(relativePath, agentRoots, searchRoot)) ?? relativePath
        );
      }
      if (!match || match === relativePath || signal.aborted) return relativePath;
      const metadata = await metadataOf(originalPath);
      // Another project's file never replaces a thread-local file the search missed.
      return metadata._tag === "Success" &&
        (basenameLookup && !otherProject
          ? metadata.value?.kind !== "directory"
          : metadata.value === null)
        ? match
        : relativePath;
    };
    return lookup().catch(() => relativePath);
  };
  const onMarkdownLinkPress = (
    href: string,
    imageEmbed = false,
    reply?: MarkdownLinkReply,
    withGallery?: (source: FilePreviewSource) => FilePreviewSource,
  ) => {
    markdownLinkRequest.current?.abort();
    const request = new AbortController();
    markdownLinkRequest.current = request;
    const skill = enrichedSkillReference(href, props.skills);
    if (skill) {
      const instructionsPath = enrichedSkillInstructionsPath(skill);
      if (instructionsPath) openSkillInstructions(instructionsPath);
      return;
    }
    // Safari would open the phone's own localhost, so these open on the device by default.
    const deviceUrl = deviceLoopbackUrl(href);
    if (deviceUrl) {
      openLocalPreview(
        { environmentId: String(props.environmentId), threadId: String(props.threadId) },
        deviceUrl,
      );
      return;
    }
    if (parseThreadLinkHref(href)) {
      const target = resolveLinkedThread(href);
      if (target) openThreadLink(target);
      return;
    }
    const media = resolveMarkdownMediaPreview(href, {
      environmentId: props.environmentId,
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
      imageEmbed,
    });
    if (media && media.kind !== "file") {
      void Haptics.selectionAsync();
      const scope = markdownLinkScope;
      const openMediaPreview = () => {
        if (request.signal.aborted) return;
        openPreview(
          scope,
          media.kind === "video"
            ? { video: media.source }
            : { file: withGallery ? withGallery(media.source) : media.source },
        );
      };
      const resource = "resource" in media.source ? media.source.resource : null;
      const mediaPath = resource && "path" in resource ? resource.path : null;
      if (
        typeof mediaPath === "string" &&
        readEnvironmentScope(props.environmentId, AuthFilesystemReadScope)
      ) {
        void executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.fileMetadata({
            environmentId: props.environmentId,
            input: { path: mediaPath },
          }),
          { signal: request.signal, reportFailure: false, reportDefect: false },
        ).then((result) => {
          if (request.signal.aborted) return;
          if (result._tag === "Success" && result.value?.kind === "directory") {
            navigation.navigate("ThreadFile", {
              environmentId: String(props.environmentId),
              threadId: String(props.threadId),
              path: fileRoutePathSegments(mediaPath),
            });
          } else openMediaPreview();
        }, openMediaPreview);
      } else openMediaPreview();
      return;
    }

    const presentation = resolveMarkdownLinkPresentation(href);
    if (presentation.kind === "file") {
      const path = resolveFileLinkPath(props.workspaceRoot, presentation.path);
      if (path === null) return;
      void findFileLinkTarget(presentation.path, path, request.signal, reply).then((target) => {
        if (request.signal.aborted) return;
        void Haptics.selectionAsync();
        navigation.navigate("ThreadFile", {
          environmentId: String(props.environmentId),
          threadId: String(props.threadId),
          path: fileRoutePathSegments(target),
          ...(presentation.line ? { line: String(presentation.line) } : {}),
        });
      });
      return;
    }

    if (presentation.href) {
      if (/^https?:\/\//i.test(presentation.href) && isPdfFile({ name: presentation.href })) {
        openPreview(markdownLinkScope, {
          file: { kind: "pdf", uri: presentation.href, name: "Document.pdf" },
        });
        return;
      }
      void openPullRequest(presentation.href);
    }
  };
  const resolveImageSource = useMarkdownImageSource({
    environmentId: props.environmentId,
    threadId: props.threadId,
    workspaceRoot: props.workspaceRoot ?? null,
  });
  const markdownLinkHandlers: MarkdownLinkHandlers = {
    fileEmbedLabel: (href, standalone) =>
      markdownFileEmbedLabel(
        href,
        {
          environmentId: props.environmentId,
          threadId: props.threadId,
          workspaceRoot: props.workspaceRoot,
        },
        standalone,
      ),
    onLinkPress: (href, reply) => onMarkdownLinkPress(href, false, reply),
    linkCustomization: enrichedThreadLinkCustomization,
    onImagePress: (href, withGallery) => onMarkdownLinkPress(href, true, undefined, withGallery),
    resolveImageSource,
    fileContextMenu: (href) => {
      const skill = enrichedSkillReference(href, props.skills);
      if (skill) {
        return {
          title: formatProviderSkillDisplayName(skill),
          actions: [
            {
              id: "open-skill",
              title: gt`View instructions`,
              disabled: !enrichedSkillInstructionsPath(skill),
            },
            { id: "copy-skill", title: gt`Copy skill` },
          ],
        };
      }
      const thread = resolveLinkedThread(href);
      if (thread) {
        return {
          title:
            appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread))?.title ??
            gt`Thread`,
          actions: [
            { id: "open-thread", title: gt`Open thread` },
            { id: "copy-thread-link", title: gt`Copy link` },
          ],
        };
      }
      // The environment's localhost, which this device can only reach through the tunnel.
      if (deviceLoopbackUrl(href)) {
        return {
          title: href,
          actions: [
            { id: "open-on-device", title: gt`Open on this device` },
            { id: "copy-link", title: gt`Copy link` },
          ],
        };
      }
      const target = resolveFileChipTarget(href, props.workspaceRoot);
      return target ? fileChipMenu(target, m, mediaLibraryKind) : undefined;
    },
    onFileContextMenuAction: (href, actionId, reply) => {
      const skill = enrichedSkillReference(href, props.skills);
      if (skill) {
        const instructionsPath = enrichedSkillInstructionsPath(skill);
        if (actionId === "open-skill" && instructionsPath) openSkillInstructions(instructionsPath);
        else if (actionId === "copy-skill") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(`$${skill.name}`);
        }
        return;
      }
      const thread = resolveLinkedThread(href);
      if (thread) {
        if (actionId === "open-thread") onMarkdownLinkPress(href);
        else if (actionId === "copy-thread-link") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(formatThreadLink(thread));
        }
        return;
      }
      const deviceUrl = deviceLoopbackUrl(href);
      if (deviceUrl) {
        if (actionId === "open-on-device") {
          markdownLinkRequest.current?.abort();
          openLocalPreview(
            { environmentId: String(props.environmentId), threadId: String(props.threadId) },
            deviceUrl,
          );
        } else if (actionId === "copy-link") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(href);
        }
        return;
      }
      const target = resolveFileChipTarget(href, props.workspaceRoot);
      if (!target) return;
      switch (actionId) {
        case "copy-full-path":
        case "copy-relative-path": {
          const presentation = resolveMarkdownLinkPresentation(href);
          const path =
            presentation.kind === "file"
              ? resolveFileLinkPath(props.workspaceRoot, presentation.path)
              : null;
          if (presentation.kind !== "file" || path === null) return;
          cancelPendingWorkRowCopy();
          markdownLinkRequest.current?.abort();
          const request = new AbortController();
          markdownLinkRequest.current = request;
          void findFileLinkTarget(presentation.path, path, request.signal, reply).then((found) => {
            if (request.signal.aborted) return;
            const fullPath =
              props.workspaceRoot && !isAbsolutePath(found)
                ? resolveWorkspaceFilePath(props.workspaceRoot, found)
                : found;
            const clipboardPath = fileChipClipboardPath(
              {
                ...target,
                ...(target.fullPath ? { fullPath } : {}),
                ...(target.relativePath
                  ? {
                      relativePath:
                        resolveWorkspaceRelativeFilePath(props.workspaceRoot, fullPath) ??
                        target.relativePath,
                    }
                  : {}),
              },
              actionId,
            );
            if (clipboardPath !== undefined) copyTextWithHaptic(clipboardPath);
          });
          return;
        }
        case "open-file":
          onMarkdownLinkPress(href, false, reply);
          return;
        case "save-to-library":
          shareFileChip(target, "save-to-library");
          return;
        case "save":
          shareFileChip(target);
          return;
      }
    },
  };
  const renderMarkdownImage: MarkdownImageRenderer = (image) => {
    const media = resolveMarkdownMediaPreview(image.href, {
      environmentId: props.environmentId,
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
      imageEmbed: true,
    });
    if (media?.kind === "video") {
      return (
        <ThreadMarkdownVideo
          key={image.href}
          source={{ ...media.source, name: image.alt ?? media.source.name }}
          onPlaybackStart={onInlinePlaybackStart}
        />
      );
    }
    if (media?.kind === "audio") {
      return (
        <ThreadInlineFilePreview
          key={image.href}
          source={media.source}
          onOpen={() => onMarkdownLinkPress(image.href, true)}
          onPlaybackStart={onInlinePlaybackStart}
        />
      );
    }
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (media && (media.kind === "pdf" || media.kind === "document" || media.kind === "file")) ||
      (fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name =
        media?.source.name ?? (fileLink.kind === "file" ? fileLink.label : gt`Open file`);
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={gt`Open ${{ name }}`}
          onPress={() => onMarkdownLinkPress(image.href, true)}
          style={{
            color: markdownStyles.assistant.nativeTextStyle.linkColor,
            fontSize: markdownStyles.assistant.nativeTextStyle.fontSize,
            lineHeight: markdownStyles.assistant.nativeTextStyle.lineHeight,
          }}
        >
          {name}
        </Text>
      );
    }
    const imageSource = classifyMarkdownImageSource(image.href, props.workspaceRoot ?? null);
    if (imageSource._tag === "Direct") {
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(imageSource.uri)}
          sourceKey={imageSource.uri}
          format={
            /\.svg(?:[?#]|$)/i.test(imageSource.uri) || INLINE_SVG_DATA_URL.test(imageSource.uri)
              ? "svg"
              : undefined
          }
          unavailable={false}
          alt={image.alt}
          actionsSource={media?.source.actionsSource}
          onPressPreview={onPressPreview}
        />
      );
    }
    if (
      media?.kind !== "image" ||
      !("resource" in media.source) ||
      media.source.resource._tag !== "media-file"
    ) {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    return (
      <ThreadMarkdownImage
        environmentId={media.source.environmentId}
        resource={media.source.resource}
        alt={image.alt}
        srcFragment={media.source.srcFragment}
        actionsSource={media.source.actionsSource}
        onPressPreview={onPressPreview}
      />
    );
  };
  const renderViewedImage: MarkdownImageRenderer = (image) => {
    const viewedImage = resolveViewedImageAsset(image.href, {
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
    });
    const media = viewedImage
      ? resolveMarkdownMediaPreview(viewedImageMarkdownSource(image.href), {
          environmentId: props.environmentId,
          threadId: props.threadId,
          workspaceRoot: props.workspaceRoot,
          imageEmbed: true,
        })
      : null;
    const actionsSource = media?.source.actionsSource;
    return viewedImage ? (
      <ThreadMarkdownImage
        environmentId={props.environmentId}
        resource={viewedImage.resource}
        alt={viewedImage.alt}
        srcFragment={viewedImage.srcFragment}
        actionsSource={
          actionsSource && "resource" in actionsSource
            ? { ...actionsSource, resource: viewedImage.resource }
            : undefined
        }
        onPressPreview={onPressPreview}
      />
    ) : null;
  };
  const markdownStyles = useMarkdownStyles();
  const renderReasoning = (text: string, sourceId?: MessageId) => (
    <AssistantMarkdownContent
      markdown={text}
      environmentId={props.environmentId}
      {...(sourceId
        ? {
            citationSource: { threadId: props.threadId, messageId: sourceId },
            onCiteAssistantText: props.onCiteAssistantText,
          }
        : {})}
      markdownStyles={markdownStyles.assistant}
      linkHandlers={markdownLinkHandlers}
      renderImage={renderMarkdownImage}
      skills={props.skills}
    />
  );
  const reviewCommentColors = useReviewCommentColors();
  const unsettledTurnId = threadFeedRunIsUnsettled(props.latestRun) ? props.latestRun.runId : null;
  const compactionLabelsByEntryId = useMemo(
    () => threadFeedCompactionLabels(props.feed, m),
    [props.feed, m],
  );
  // LegendList does not invalidate visible rows when only the renderItem closure changes.
  // Include turn completion so unchanged message rows reveal their footer and spacing
  // even when the final message update arrives before the turn settles.
  // One sheet for the setup's card, chip, and summary row, so it stays open as setup moves between them.
  const [setupDetailsThreadId, setSetupDetailsThreadId] = useState<string | null>(null);
  const setupDetailsOpen = setupDetailsThreadId === props.threadId && !!props.worktreeSetup;
  const openSetupDetails = () => setSetupDetailsThreadId(props.threadId);
  const listAppearanceData = {
    // Rows hold translated text, so a language switch has to invalidate them.
    locale,
    syncing: props.syncing,
    setupDetailsOpen,
    disclosureLayout,
    reduceMotion,
    onCiteAssistantText: props.onCiteAssistantText,
    formatMessageTime,
    worktreeSetup: props.worktreeSetup,
    preparingWorktree: props.preparingWorktree,
    dispatchingMessageId: props.dispatchingMessageId,
    unsettledTurnId,
    copiedRowId,
    expandedWorkGroups,
    expandedWorkRows,
    workRowSizing,
    iconSubtleColor,
    markdownStyles,
    reviewCommentColors,
    themeAppearance,
    userBubbleColor,
    viewportWidth,
    contentWidth,
    skills: props.skills,
    workflowOpening,
  };
  const reportHeaderMaterialVisibility = (visible: boolean) => {
    if (headerMaterialVisibleRef.current === visible) {
      return;
    }
    headerMaterialVisibleRef.current = visible;
    onHeaderMaterialVisibilityChange?.(visible);
  };
  const feedThreadKey = scopedThreadKey(props.environmentId, props.threadId);
  const [loadedListKey, setLoadedListKey] = useState<string | null>(null);
  const [landedListKey, setLandedListKey] = useState<string | null>(null);
  // LegendList reports ready, and shows its rows, while rows measured during its initial scroll can
  // still leave it hundreds of points short of the end; isAtEnd stays true through that.
  const settling = props.feed.length > 0 && landedListKey !== feedThreadKey;
  const landingFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportMetrics = (ready: boolean) => {
    const state = listRef.current?.getState();
    if (!state) return;
    if (
      settling &&
      ready &&
      (state.distanceFromEnd <= 2 || !state.isFollowingEnd || props.jumpToMessageId)
    ) {
      setLandedListKey(feedThreadKey);
    }
    // Offset 0 before the first positioning, and the gaps while rows measure in, are not the
    // user leaving the end; only a scroll away stops end following.
    onIsAtEndChange?.(settling || state.isAtEnd || state.isFollowingEnd);
    if (!settling) onMoved?.();
  };
  const handleMetricsChange = () => reportMetrics(loadedListKey === feedThreadKey);
  const historyAutoLoadRef = useRef<ThreadHistoryAutoLoadState>(
    INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  );
  const autoLoadThreadKeyRef = useRef(feedThreadKey);
  const autoLoadSettleFrameRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const keyboardDismissDragOriginRef = useRef<number | null>(null);
  const reflowScrollPendingRef = useRef(false);
  const reflowSettleFrameRef = useRef<number | null>(null);
  const headerSizeRef = useRef(usesNativeAutomaticInsets ? 0 : topContentInset);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- clears the landing fallback timer when the feed unmounts
  useEffect(
    () => () => {
      if (landingFallback.current !== null) clearTimeout(landingFallback.current);
      if (autoLoadSettleFrameRef.current !== null) {
        cancelAnimationFrame(autoLoadSettleFrameRef.current);
        autoLoadSettleFrameRef.current = null;
      }
      if (reflowSettleFrameRef.current !== null) {
        cancelAnimationFrame(reflowSettleFrameRef.current);
        reflowSettleFrameRef.current = null;
      }
      reflowScrollPendingRef.current = false;
    },
    [],
  );
  const [workGroupScrollPositions] = useState(
    () => new Map<string, ThreadWorkGroupScrollPosition>(),
  );

  // Opening at a message: once the filled list has loaded, the render that sees
  // the jump unfolds a run hiding the message and stops following the end, so
  // the committed list holds the target row with end maintenance off.
  const { jumpToMessageId } = props;
  const jumpReady = !!jumpToMessageId && loadedListKey === feedThreadKey;
  if (jumpReady && revealedMessageId !== jumpToMessageId) {
    // What was looked for may be anywhere in a bot's message: its line opens.
    const lineId = botMailLineId(jumpToMessageId);
    setInteractionState((current) => ({
      ...current,
      revealedMessageId: jumpToMessageId,
      expandedWorkRows: { ...current.expandedWorkRows, [lineId]: true },
    }));
  }
  const [appendLiveStatus] = useState(createLiveStatusAppender);
  const presentedFeed: ReadonlyArray<ThreadFeedRow> = appendLiveStatus(
    useThreadFeedPresentation(props, expandedTurnIds, expandedWorkGroups, revealedMessageId),
    {
      hasBot: props.botId !== null,
      preparingWorktree:
        props.preparingWorktree === true ||
        (props.worktreeSetup?.snapshot.phase === "running" &&
          !worktreeSetupHandedOff(props.worktreeSetup)),
    },
    m,
  );
  const sendingMessageId =
    presentedFeed.findLast((entry) => entry.type === "live-status")?.sendingMessageId ?? null;
  const lastRow = presentedFeed.at(-1);
  const closingOutcomeId = lastRow === undefined ? null : (feedRowOutcome(lastRow)?.id ?? null);
  const jumpRunId =
    jumpReady &&
    !presentedFeed.some((entry) => threadFeedEntryMatchesSource(entry, jumpToMessageId))
      ? messageFoldRunId(props.feed, jumpToMessageId, presentedFeed)
      : null;
  if (jumpRunId && !expandedTurnIds.has(jumpRunId)) {
    setInteractionState((current) => ({
      ...current,
      expandedTurnIds: new Set(current.expandedTurnIds).add(jumpRunId),
    }));
  }
  const setupAnchorIndex = resolveWorktreeSetupAnchorIndex(
    presentedFeed,
    props.worktreeSetup && worktreeSetupHandedOff(props.worktreeSetup)
      ? props.worktreeSetup.snapshot
      : null,
  );
  // As on web, setup still running after the agent took the turn rides on the live line.
  const setupChipRowId =
    props.worktreeSetup &&
    worktreeSetupHandedOff(props.worktreeSetup) &&
    props.worktreeSetup.snapshot.phase === "running"
      ? (presentedFeed.find(
          (entry, index) =>
            index > setupAnchorIndex && entry.type === "live-status" && entry.startedAt !== null,
        )?.id ?? null)
      : null;
  const [groupFeed] = useState(createThreadFeedGrouping);
  const groupedFeed = groupFeed(presentedFeed, {
    workflowOpeningMessageId: workflowOpening?.messageId,
    setupAnchorIndex: props.worktreeSetup || props.preparingWorktree ? setupAnchorIndex : undefined,
  });
  // The list reads its initial scroll once, so later rows cannot move a feed that opened at its end.
  const [resumeScroll] = useState(() =>
    resolveThreadWorkGroupInitialScroll(groupedFeed, props.resumePosition),
  );
  const days =
    chat === null
      ? NO_DAYS
      : dayStarts(
          groupedFeed.map((row) => ({
            id: row.id,
            at:
              row.type === "message"
                ? row.message.createdAt
                : isArrangedRow(row)
                  ? row.createdAt
                  : null,
          })),
        );
  const gapSeamsByRow = historyGapSeamsByRow(props.historyControls?.gaps, groupedFeed, (row) =>
    row.type === "live-status"
      ? undefined
      : isArrangedRow(row)
        ? row.historyEndOrdinal
        : feedEntryHistoryEndOrdinal(row),
  );
  const gapRowsKey = gapSeamsByRow.size === 0 ? "" : JSON.stringify([...gapSeamsByRow]);
  const historyLoading = props.historyControls?.loading ?? false;
  const listExtraData = {
    appearance: listAppearanceData,
    gapRowsKey,
    gapLoading: gapSeamsByRow.size > 0 && historyLoading,
    daysKey: [...days.keys()].join(),
    waitLine: props.waitLine,
    asks: props.asks,
  };
  // Between turns it takes the place of the live line, which has nothing to say then.
  const waitLineBelow =
    props.waitLine != null &&
    !groupedFeed.some((row) => row.type === "live-status" && row.activity === null);
  const onLoadGap = props.historyControls?.onLoadGap;
  const gapControls = (rowId: string | null) =>
    onLoadGap
      ? gapSeamsByRow
          .get(rowId)
          ?.map((seam) => (
            <ThreadFeedGapControl
              key={seam}
              loading={historyLoading}
              onLoad={() => onLoadGap(seam)}
            />
          ))
      : null;
  const { contentInsetEndAdjustment } = props;
  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    const bottom = contentInsetEndAdjustment.get();
    if (list && bottom > 0) list.reportContentInset({ bottom });
  };
  const jumpIndex = jumpReady
    ? presentedFeed.findIndex((entry) => threadFeedEntryMatchesSource(entry, jumpToMessageId))
    : null;
  const landJump = useEffectEvent((index: number) => {
    const list = listRef.current;
    if (!list) return;
    let cancelled = false;
    const positioning =
      index === -1 ? undefined : list.scrollToIndex({ index, viewPosition: 0.2, animated: false });
    void Promise.resolve(positioning).then(() => {
      if (!cancelled && listRef.current === list) props.onJumpedToMessage?.();
    });
    return () => {
      cancelled = true;
    };
  });
  // A jump can unfold a run; keep end maintenance off until its position settles.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- scrolls the native list to the jump target after the commit that rendered its row
  useEffect(() => {
    if (jumpIndex !== null) return landJump(jumpIndex);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Jumping to a different message whose row index is unchanged must still land the jump.
  }, [jumpToMessageId, jumpIndex]);

  const viewportRef = useRef<ViewInstance>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- registers this feed so read aloud can scroll the word it reads into view
  useEffect(
    () =>
      registerReadAloudFeed({
        measure: (callback) =>
          viewportRef.current?.measureInWindow((_x, top, _width, height) =>
            callback({ top, height }),
          ),
        offset: () => listRef.current?.getState().scroll ?? 0,
        scrollBy: (delta) => {
          const list = listRef.current;
          if (list)
            void list.scrollToOffset({
              offset: Math.max(0, list.getState().scroll + delta),
              animated: true,
            });
        },
      }),
    [listRef],
  );

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    if (splitLayout) lastSplitViewport = { windowWidth, width: nextWidth, height: nextHeight };
    setViewportWidth((current) => (Math.abs(current - nextWidth) > 1 ? nextWidth : current));
    setViewportHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
  };

  const anchoredEndSpace = resolveChatListAnchoredEndSpace(
    presentedFeed,
    props.anchorMessageId,
    (entry) => (entry.type === "message" ? entry.id : null),
    { anchorOffset: anchorTopInset + CHAT_LIST_ANCHOR_OFFSET },
  );
  const contentTopInsetOffset = usesNativeAutomaticInsets ? anchorTopInset : 0;
  const historyAutoLoadSuppressed =
    settling ||
    loadedListKey !== feedThreadKey ||
    props.jumpToMessageId != null ||
    anchoredEndSpace !== undefined;
  const dispatchHistoryAutoLoad = (
    type: "scroll" | "intent-up" | "sync" | "layout-settled",
    nativeEvent?: NativeScrollEvent,
  ) => {
    if (props.historyControls === undefined && historyAutoLoadRef.current.phase === "idle") {
      return;
    }
    const listState = listRef.current?.getState();
    if (!listState || listState.dataKey !== feedThreadKey) return;
    const scrollOffset = (nativeEvent?.contentOffset.y ?? listState.scroll) + contentTopInsetOffset;
    const viewportSize = Math.max(
      0,
      (nativeEvent?.layoutMeasurement.height ?? listState.scrollLength) - contentTopInsetOffset,
    );
    const contentSize = listState.contentLength;
    const viewport: ThreadHistoryAutoLoadViewport = {
      scrollOffset,
      viewportSize,
      contentSize,
      timestampMs: nowTimestampMs(),
      suppressed:
        historyAutoLoadSuppressed ||
        reflowAnchorRef.current !== null ||
        reflowScrollPendingRef.current,
    };
    const gaps: ThreadHistoryAutoLoadGap[] = [];
    if (gapSeamsByRow.size > 0 && props.historyControls?.onLoadGap) {
      const headerSize = headerSizeRef.current;
      for (const [rowId, seams] of gapSeamsByRow) {
        const rowPosition = rowId === null ? undefined : listState.positionByKey(rowId);
        const offset =
          rowId === null
            ? contentSize
            : rowPosition !== undefined && Number.isFinite(rowPosition)
              ? headerSize + rowPosition
              : Number.NaN;
        for (const seamItemId of seams) {
          gaps.push({ seamItemId, offset });
        }
      }
    }
    const boundary: ThreadHistoryAutoLoadBoundary = {
      hasMoreHistory: props.historyControls?.hasMoreHistory ?? false,
      loading: props.historyControls?.loading ?? false,
      error: props.historyControls?.error ?? null,
      leadingItemId: props.feed[0]?.id ?? null,
      gaps,
    };
    const next = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
      type,
      viewport,
      boundary,
    });
    historyAutoLoadRef.current = next.state;
    if (next.effect?.type === "load" && props.historyControls) {
      if (next.effect.target.kind === "top") {
        props.historyControls.onLoadEarlier();
      } else {
        void props.historyControls.onLoadGap(next.effect.target.seamItemId);
      }
    }
  };
  const dispatchHistoryAutoLoadEvent = useEffectEvent((type: "sync" | "layout-settled") =>
    dispatchHistoryAutoLoad(type),
  );
  const scheduleHistoryAutoLoadSettle = useEffectEvent(() => {
    if (historyAutoLoadRef.current.phase !== "settling") return;
    if (autoLoadSettleFrameRef.current !== null) {
      cancelAnimationFrame(autoLoadSettleFrameRef.current);
    }
    autoLoadSettleFrameRef.current = requestAnimationFrame(() => {
      autoLoadSettleFrameRef.current = null;
      if (historyAutoLoadRef.current.phase === "settling") {
        dispatchHistoryAutoLoadEvent("layout-settled");
      }
    });
  });
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { nativeEvent } = event;
    reportHeaderMaterialVisibility(
      nativeEvent.contentOffset.y + (usesNativeAutomaticInsets ? barInset : 0) > 6,
    );
    handleMetricsChange();
    readAloudFeedScrolled();
    const dragOrigin = keyboardDismissDragOriginRef.current;
    if (
      dragOrigin !== null &&
      dragOrigin - nativeEvent.contentOffset.y > KEYBOARD_DISMISS_DRAG_DISTANCE
    ) {
      keyboardDismissDragOriginRef.current = null;
      void KeyboardController.dismiss();
    }
    if (props.historyControls !== undefined || historyAutoLoadRef.current.phase !== "idle") {
      const normalizedOffset = nativeEvent.contentOffset.y + contentTopInsetOffset;
      dispatchHistoryAutoLoad(
        isDraggingRef.current && normalizedOffset < -1 ? "intent-up" : "scroll",
        nativeEvent,
      );
    }
  };
  const handleTotalSizeChange = () => {
    handleMetricsChange();
    scheduleHistoryAutoLoadSettle();
  };
  const handleHeaderSizeChange = (size: number) => {
    if (Number.isFinite(size)) {
      headerSizeRef.current = size;
    }
    handleMetricsChange();
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- subscribes to the list's end state and size updates to report metrics and settle history auto-loads
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("isAtEnd", handleMetricsChange),
      state.listen("isFollowingEnd", handleMetricsChange),
      state.listen("totalSize", handleTotalSizeChange),
      state.listen("footerSize", handleMetricsChange),
      state.listen("headerSize", handleHeaderSizeChange),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [listRef, handleHeaderSizeChange, handleMetricsChange, handleTotalSizeChange]);
  const historyHasMore = props.historyControls?.hasMoreHistory ?? false;
  const historyError = props.historyControls?.error ?? null;
  const historyLeadingItemId = props.feed[0]?.id ?? null;
  const syncHistoryAutoLoad = useEffectEvent(
    (snapshot: {
      readonly threadKey: string;
      readonly hasMoreHistory: boolean;
      readonly loading: boolean;
      readonly error: string | null;
      readonly leadingItemId: string | null;
      readonly gapRowsKey: string;
      readonly suppressed: boolean;
    }) => {
      if (autoLoadThreadKeyRef.current !== snapshot.threadKey) {
        autoLoadThreadKeyRef.current = snapshot.threadKey;
        isDraggingRef.current = false;
        reflowScrollPendingRef.current = false;
        if (autoLoadSettleFrameRef.current !== null) {
          cancelAnimationFrame(autoLoadSettleFrameRef.current);
          autoLoadSettleFrameRef.current = null;
        }
        if (reflowSettleFrameRef.current !== null) {
          cancelAnimationFrame(reflowSettleFrameRef.current);
          reflowSettleFrameRef.current = null;
        }
        historyAutoLoadRef.current = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
          type: "reset",
        }).state;
      }
      dispatchHistoryAutoLoad("sync");
      if (historyAutoLoadRef.current.phase === "settling") {
        scheduleHistoryAutoLoadSettle();
      } else if (autoLoadSettleFrameRef.current !== null) {
        cancelAnimationFrame(autoLoadSettleFrameRef.current);
        autoLoadSettleFrameRef.current = null;
      }
    },
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- syncs the imperative scroll history auto-loader with thread switches, load completion, and layout settle
  useEffect(() => {
    syncHistoryAutoLoad({
      threadKey: feedThreadKey,
      hasMoreHistory: historyHasMore,
      loading: historyLoading,
      error: historyError,
      leadingItemId: historyLeadingItemId,
      gapRowsKey,
      suppressed: historyAutoLoadSuppressed,
    });
  }, [
    feedThreadKey,
    gapRowsKey,
    historyAutoLoadSuppressed,
    historyError,
    historyHasMore,
    historyLeadingItemId,
    historyLoading,
  ]);
  const failedRunIds = failedFeedRunIds(props.feed, props.latestRun);
  const terminalAssistantMessageIds = terminalReplyIds(props.feed);
  // An interrupted run unfolds; a run that is no longer latest folds back.
  const [previousLatestRun, setPreviousLatestRun] = useState(props.latestRun);
  if (previousLatestRun !== props.latestRun) {
    setPreviousLatestRun(props.latestRun);
    const latest = props.latestRun;
    const previous = previousLatestRun;
    if (latest && previous) {
      if (latest.runId !== previous.runId) {
        if (expandedTurnIds.has(previous.runId)) {
          setInteractionState((current) => {
            const next = new Set(current.expandedTurnIds);
            next.delete(previous.runId);
            return { ...current, expandedTurnIds: next };
          });
        }
      } else if (previous.status === "running" && latest.status === "interrupted") {
        setInteractionState((current) => ({
          ...current,
          expandedTurnIds: new Set(current.expandedTurnIds).add(latest.runId),
        }));
      }
    }
  }

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- clears copy feedback, pending copy fetches, disclosure animation timers, and disclosure and reflow frames on unmount
  useEffect(
    () => () => {
      workRowCopyRef.current?.cancel();
      if (copyFeedbackTimeoutRef.current) clearTimeout(copyFeedbackTimeoutRef.current);
      if (disclosureMotionTimer.current !== null) clearTimeout(disclosureMotionTimer.current);
      if (disclosureSettleFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleFrameRef.current);
      }
      if (disclosureSettleSecondFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
      }
      if (reflowFrameRef.current !== null) cancelAnimationFrame(reflowFrameRef.current);
    },
    [],
  );

  const settleDisclosureAfterLayout = () => {
    if (disclosureSettleFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleFrameRef.current);
    }
    if (disclosureSettleSecondFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
    }
    disclosureSettleFrameRef.current = requestAnimationFrame(() => {
      disclosureSettleSecondFrameRef.current = requestAnimationFrame(() => {
        const motion = disclosureMotionRef.current;
        if (motion && !motion.playing) {
          const playing = { ...motion, playing: true };
          disclosureMotionRef.current = playing;
          setDisclosureLayout(playing);
          disclosureMotionTimer.current = setTimeout(
            () => {
              disclosureMotionRef.current = null;
              setDisclosureLayout(null);
              disclosureMotionTimer.current = null;
            },
            DISCLOSURE_DETAIL_DELAY_MS + DISCLOSURE_DETAIL_FADE_MS + 16,
          );
        }
        disclosureSettleFrameRef.current = null;
        disclosureSettleSecondFrameRef.current = null;
      });
    });
  };

  const preserveDisclosurePosition = (anchorKey: string, pauseLiveFollow = false) => {
    const list = listRef.current;
    const working = props.activeWorkStartedAt !== null || props.runlessWorkActive === true;
    if (list && (pauseLiveFollow || !(working && list.getState().isFollowingEnd))) {
      list.cancelScroll();
      list.anchorVisibleContent({ key: anchorKey });
    }
    if (list && !reduceMotion) {
      const state = list.getState();
      const anchorIndex = state.indexByKey(anchorKey);
      if (anchorIndex !== undefined) {
        const anchor = state.positionAtIndex(anchorIndex);
        const anchorTop = state.elementAtIndex(anchorIndex)?.getBoundingClientRect().top;
        const positions = new Map<string, number>();
        for (let i = state.startBuffered; i <= state.endBuffered; i++) {
          const item = groupedFeed[i];
          if (!item) continue;
          const displayed =
            disclosureMotionRef.current &&
            state.elementAtIndex(i)?.firstElementChild?.getBoundingClientRect().top;
          positions.set(
            item.id,
            displayed != null && anchorTop !== undefined
              ? displayed - anchorTop
              : state.positionAtIndex(i) - anchor,
          );
        }
        const motion = {
          positions,
          anchorIndex,
          anchorToEnd: (feedContentEnd(state) ?? anchor) - anchor,
          list,
          playing: false,
        };
        if (disclosureMotionTimer.current !== null) clearTimeout(disclosureMotionTimer.current);
        disclosureMotionRef.current = motion;
        setDisclosureLayout(motion);
        settleDisclosureAfterLayout();
      }
    }
  };

  const handleItemSizeChanged = (info: { readonly itemKey: string; readonly size: number }) => {
    if (disclosureMotionRef.current && !disclosureMotionRef.current.playing) {
      settleDisclosureAfterLayout();
    }
    const reflowAnchor = reflowAnchorRef.current;
    if (reflowAnchor?.key !== info.itemKey) return;
    // Positions update after this callback; correct once the batch has settled.
    if (reflowFrameRef.current !== null) cancelAnimationFrame(reflowFrameRef.current);
    reflowFrameRef.current = requestAnimationFrame(() => {
      reflowFrameRef.current = null;
      const list = listRef.current;
      if (reflowAnchorRef.current !== reflowAnchor || !list) return;
      reflowAnchorRef.current = null;
      const state = list.getState();
      const position = state.positionByKey(reflowAnchor.key);
      const size = state.sizes.get(reflowAnchor.key);
      if (position === undefined || size === undefined) return;
      reflowScrollPendingRef.current = true;
      dispatchHistoryAutoLoad("sync");
      if (reflowSettleFrameRef.current !== null) {
        cancelAnimationFrame(reflowSettleFrameRef.current);
        reflowSettleFrameRef.current = null;
      }
      void Promise.resolve(
        list.scrollToOffset({
          offset:
            position + reflowAnchor.rowTopOffset + reflowAnchor.ratio * (size - reflowAnchor.size),
          animated: false,
        }),
      ).finally(() => {
        if (!reflowScrollPendingRef.current) return;
        reflowSettleFrameRef.current = requestAnimationFrame(() => {
          reflowSettleFrameRef.current = null;
          if (!reflowScrollPendingRef.current) return;
          reflowScrollPendingRef.current = false;
          if (historyAutoLoadRef.current.phase === "idle") {
            dispatchHistoryAutoLoad("sync");
          }
        });
      });
    });
  };

  const commitCopyWorkRow = (rowId: string, value: string) => {
    copyTextWithHaptic(value, {
      target: "thread-work-row",
      feedback: "selection",
    });
    setInteractionState((current) => ({ ...current, copiedRowId: rowId }));
    if (copyFeedbackTimeoutRef.current) {
      clearTimeout(copyFeedbackTimeoutRef.current);
    }
    copyFeedbackTimeoutRef.current = setTimeout(() => {
      setInteractionState((current) =>
        current.copiedRowId === rowId ? { ...current, copiedRowId: null } : current,
      );
      copyFeedbackTimeoutRef.current = null;
    }, 1200);
  };

  const onCopyWorkRow = (request: WorkRowCopyRequest) => {
    let coordinator = workRowCopyRef.current;
    if (coordinator === null) {
      coordinator = createWorkRowCopyCoordinator({ onCopyStart: notifyClipboardWriteStart });
      workRowCopyRef.current = coordinator;
    }
    void coordinator.copy({
      ...request,
      resolve: m,
      onCopy: commitCopyWorkRow,
    });
  };

  const onToggleWorkGroup = (groupId: string, anchorKey: string) => {
    preserveDisclosurePosition(anchorKey, true);
    setInteractionState((current) => ({
      ...current,
      expandedWorkGroups: {
        ...current.expandedWorkGroups,
        [groupId]: !(current.expandedWorkGroups[groupId] ?? false),
      },
    }));
  };

  // Lone rows share their group's disclosure state so opened details survive a second call joining.
  const toggleWorkRow = (rowId: string, groupId?: string) => {
    setInteractionState((current) => {
      const expanded = !(current.expandedWorkRows[rowId] ?? false);
      return {
        ...current,
        expandedWorkRows: { ...current.expandedWorkRows, [rowId]: expanded },
        ...(groupId === undefined
          ? {}
          : { expandedWorkGroups: { ...current.expandedWorkGroups, [groupId]: expanded } }),
      };
    });
  };

  const onToggleWorkRow = (rowId: string, anchorKey: string) => {
    preserveDisclosurePosition(anchorKey);
    toggleWorkRow(rowId);
  };

  const onToggleBotMail = ({ ids, anchorKey, open, apart }: BotMailToggle) => {
    preserveDisclosurePosition(anchorKey, true);
    const apartKey = open && apart !== undefined ? botMailApartKey(apart) : null;
    setInteractionState((current) => ({
      ...current,
      expandedWorkRows: {
        ...current.expandedWorkRows,
        ...Object.fromEntries(ids.map((id, index) => [id, open && index === 0])),
      },
      expandedWorkGroups:
        apartKey === null
          ? current.expandedWorkGroups
          : { ...current.expandedWorkGroups, [apartKey]: true },
    }));
  };
  const onSeeBotQuestion = (messageId: MessageId) => {
    const key = botQuestionSeenKey(messageId);
    setInteractionState((current) =>
      current.expandedWorkGroups[key]
        ? current
        : { ...current, expandedWorkGroups: { ...current.expandedWorkGroups, [key]: true } },
    );
  };

  const onToggleToolRow = (rowId: string, anchorKey: string, groupId?: string) => {
    // The conversation's last line opens downwards: the list follows its end, so it shows.
    if (rowId !== closingOutcomeId) preserveDisclosurePosition(anchorKey, true);
    toggleWorkRow(rowId, groupId);
  };

  const onToggleUserMessage = (rowId: string, anchorKey: string) => {
    const list = listRef.current;
    if (expandedWorkRows[rowId] && list) {
      const anchor = list.anchorVisibleContent({ key: anchorKey, hold: false });
      const nextKey = groupedFeed[groupedFeed.findIndex((item) => item.id === anchorKey) + 1]?.id;
      // Once the message top is scrolled away, collapse toward it like the web: what follows stays put.
      if (anchor && anchor.offset > 0 && nextKey) {
        onToggleWorkRow(rowId, nextKey);
        return;
      }
    }
    onToggleWorkRow(rowId, anchorKey);
  };

  const onToggleTurnFold = (runId: RunId, anchorKey: string) => {
    preserveDisclosurePosition(anchorKey);
    setInteractionState((current) => {
      const next = new Set(current.expandedTurnIds);
      if (next.has(runId)) {
        next.delete(runId);
      } else {
        next.add(runId);
      }
      return { ...current, expandedTurnIds: next };
    });
  };

  const onPressPreview = (source: FilePreviewSource) => {
    markdownLinkRequest.current?.abort();
    openPreview(markdownLinkScope, { file: source });
  };

  // Without this, every row above the viewport is assumed to be
  // estimatedItemSize tall, and scrolling up through unmeasured content
  // corrects each row's height as it mounts — the feed visibly jumps.
  const getFixedItemSize = (entry: ThreadFeedRow) => {
    if (gapSeamsByRow.has(entry.id)) return undefined;
    if (entry.type === "html-render") {
      return htmlRenderRowHeight(htmlRenderFrameHeight(entry.render, contentWidth));
    }
    if (workRowSizing.fixedRowHeight === undefined) {
      return undefined;
    }
    switch (entry.type) {
      case "run-fold":
      case "live-status":
        return entry.type === "live-status" && chat !== null
          ? CHAT.lastLine
          : resolveThreadFeedFixedItemSize(entry.type);
      case "work-toggle":
        return entry.thought ? undefined : WORK_GROUP_TOGGLE_HEIGHT;
      case "activity-group":
        if (entry.activities[0]?.projectedItem.item.type === "subagent") {
          return undefined;
        }
        if (isContextCompactionActivityGroup(entry) || isContextHandoffActivityGroup(entry)) {
          return undefined;
        }
        // A launched thread's report is a taller card than a work row.
        if (
          entry.activities.some(
            ({ projectedItem: { item } }) =>
              item.type === "notification" && notificationChildThreadId(item.source) !== undefined,
          )
        ) {
          return undefined;
        }
        if (
          entry.activities[0]?.groupedToolDetail &&
          entry.activities.every((activity) => activity.workEntry.itemType === "reasoning")
        ) {
          return undefined;
        }
        return entry.activities.some(
          (activity) => activity.prominent || expandedWorkRows[activity.id],
        ) ||
          feedRowOutcome(entry) !== null ||
          answeredQuestion(entry.activities[0]) !== null
          ? undefined
          : collapsedWorkLogHeight(entry.activities, entry.continuesWorkLog);
      default:
        return undefined;
    }
  };
  // Row geometry inputs mostly arrive as props with no handler here. LegendList
  // reads getFixedItemSize only when it renders, so its size cache is cleared
  // after the commit that hands it rows at the new geometry; clearing earlier
  // re-caches old sizes.
  const { textSizeKey } = workRowSizing;
  const hasHtmlRenders = presentedFeed.some((entry) => entry.type === "html-render");
  const previousRowGeometry = useRef({ textSizeKey, contentWidth, gapRowsKey });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- clears LegendList size caches after the commit that brings new row geometry
  useLayoutEffect(() => {
    const previous = previousRowGeometry.current;
    if (
      previous.textSizeKey === textSizeKey &&
      previous.contentWidth === contentWidth &&
      previous.gapRowsKey === gapRowsKey
    )
      return;
    previousRowGeometry.current = { textSizeKey, contentWidth, gapRowsKey };
    const list = listRef.current;
    // Rows re-wrap, so MVCP's hold on the first visible row's top would let a long message above
    // the reading line move the passage being read. Take the row under the line while the list
    // still has the old sizes, and put the same part of it back on the line once it re-measures.
    reflowAnchorRef.current = null;
    let reflowAnchor: ThreadFeedReflowAnchor | undefined;
    if (list && (previous.textSizeKey !== textSizeKey || previous.contentWidth !== contentWidth)) {
      const state = list.getState();
      const first =
        state.isFollowingEnd || state.isAtEnd || state.isAtStart
          ? undefined
          : list.anchorVisibleContent({ hold: false });
      const firstPosition = first && state.positionByKey(first.key);
      if (first && firstPosition !== undefined) {
        const readingLine = anchorTopInset + (state.scrollLength - anchorTopInset) / 2;
        reflowAnchor = resolveThreadFeedReflowAnchor(
          groupedFeed,
          state,
          firstPosition + first.offset + readingLine,
        );
      }
    }
    if (
      previous.textSizeKey !== textSizeKey ||
      previous.gapRowsKey !== gapRowsKey ||
      hasHtmlRenders
    ) {
      list?.clearCaches({ mode: "sizes" });
    }
    if (list && reflowAnchor) {
      list.anchorVisibleContent({ key: reflowAnchor.key });
      const state = list.getState();
      const position = state.positionByKey(reflowAnchor.key);
      if (position !== undefined) {
        const anchor = { ...reflowAnchor, rowTopOffset: state.scroll - position };
        reflowAnchorRef.current = anchor;
        // A row whose height did not change never reports; don't let a later change use this anchor.
        setTimeout(() => {
          if (reflowAnchorRef.current === anchor) reflowAnchorRef.current = null;
        }, REFLOW_ANCHOR_TTL_MS);
      }
    }
  }, [
    textSizeKey,
    contentWidth,
    hasHtmlRenders,
    gapRowsKey,
    listRef,
    previousRowGeometry,
    anchorTopInset,
    groupedFeed,
    reflowAnchorRef,
  ]);

  // Like a message that folds: what stands under a card whose top is scrolled away stays put.
  const onFoldAsk = (rowId: string, byHand = false) => {
    const anchor = listRef.current?.anchorVisibleContent({ key: rowId, hold: false });
    const nextKey = groupedFeed[groupedFeed.findIndex((item) => item.id === rowId) + 1]?.id;
    preserveDisclosurePosition(anchor && anchor.offset > 0 && nextKey ? nextKey : rowId, byHand);
  };

  const botMailView: BotMailFeedView = {
    environmentId: props.environmentId,
    threadRef: scopeThreadRef(props.environmentId, props.threadId),
    botId: props.botId,
    newDesign: chat !== null,
    contentWidth: chat === null ? markdownContentWidth : contentWidth,
    iconColor: iconSubtleColor,
    formatTime: formatMessageTime,
    expanded: expandedWorkRows,
    onToggle: onToggleBotMail,
    onSeeQuestion: onSeeBotQuestion,
    inPlace: chat === null ? null : props.asks,
    onFold: onFoldAsk,
    renderBody: (text, width) => (
      <MarkdownImageAvailableWidthContext value={width}>
        <UserMessageContent
          text={text}
          environmentId={props.environmentId}
          markdownStyles={markdownStyles.assistant}
          reviewCommentColors={reviewCommentColors}
          skills={props.skills}
          linkHandlers={markdownLinkHandlers}
          renderImage={renderMarkdownImage}
          onCancelPendingWorkRowCopy={cancelPendingWorkRowCopy}
        />
      </MarkdownImageAvailableWidthContext>
    ),
  };

  // A field that leaves the list loses the keyboard, and what is being typed with it.
  const writingRowId = groupedFeed.find(({ id }) => id === props.asks?.writingRowId)?.id ?? null;
  const retainedRowIds = [retainedMediaRowId, writingRowId].filter((id) => id !== null);

  const renderItem = (info: { item: GroupedThreadFeedRow; index: number }) => (
    <DisclosureRow
      key={info.item.id}
      itemKey={info.item.id}
      index={info.index}
      layout={disclosureLayout}
      // Messages waiting to send are this device's own, so they stay clear.
      dimmed={
        props.syncing === true &&
        info.item.type !== "live-status" &&
        !(info.item.type === "message" && info.item.pendingMessage !== undefined)
      }
    >
      <MessageImageGalleryScope
        entry={info.item}
        environmentId={props.environmentId}
        threadId={props.threadId}
        workspaceRoot={props.workspaceRoot}
      >
        <ThreadMediaVisibility rowId={info.item.id} setRetainedRowId={setRetainedMediaRowId}>
          {gapControls(info.item.id)}
          {days.has(info.item.id) ? <ChatDayLabel at={days.get(info.item.id)!} /> : null}
          {info.item.type === "message" &&
          info.item.message.projectedItem?.item.type === "user_message" &&
          info.item.message.projectedItem.item.freshContext ? (
            <ThreadContextDivider
              label={gt`New session`}
              icon="arrow.clockwise"
              iconColor={iconSubtleColor}
            />
          ) : null}
          {info.item.type === "message" &&
          !isCompactionCommandFeedEntry(info.item) &&
          info.item.message.projectedItem?.item.type === "user_message" &&
          info.item.message.projectedItem.item.modelSwitch ? (
            <ThreadModelSwitchDivider
              environmentId={props.environmentId}
              modelSwitch={info.item.message.projectedItem.item.modelSwitch}
              iconColor={iconSubtleColor}
            />
          ) : null}
          <MessageLinks
            row={info.item.id}
            isWriting={info.item.type === "message" && info.item.message.streaming}
          >
            {renderFeedEntry(info, {
              m,
              userMessageGrouping: info.item.userMessageGrouping,
              formatMessageTime,
              environmentId: props.environmentId,
              dispatchingMessageId: props.dispatchingMessageId,
              sendingMessageId,
              setupChipRowId,
              botId: props.botId,
              awaitingUser: props.awaitingUser,
              resume: props.resume,
              closingOutcomeId,
              latestRunFailed: props.latestRun?.status === "failed",
              worktreeSetup: props.worktreeSetup,
              setupDetailsOpen,
              onOpenSetupDetails: openSetupDetails,
              onEditPendingMessage: props.onEditPendingMessage,
              onUseArtifactTemplate: props.onUseArtifactTemplate,
              onCiteAssistantText: props.onCiteAssistantText,
              threadId: props.threadId,
              detailRef: props.detailRef,
              copiedRowId,
              expandedWorkRows,
              workRowSizing,
              workGroupScrollPositions,
              terminalAssistantMessageIds,
              unsettledTurnId,
              compactionLabelsByEntryId,
              failedRunIds,
              onCancelPendingWorkRowCopy: cancelPendingWorkRowCopy,
              onCopyWorkRow,
              onToggleWorkGroup,
              onToggleWorkRow,
              onToggleToolRow,
              onToggleUserMessage,
              onToggleTurnFold,
              botMailView,
              asks: props.asks,
              onFoldAsk,
              onPressPreview,
              onPlaybackStart: onInlinePlaybackStart,
              markdownLinkHandlers,
              deliverablesCwd,
              onShareFile,
              renderMarkdownImage,
              renderViewedImage,
              renderReasoning,
              iconSubtleColor,
              replyActionSize,
              screenColor,
              userBubbleColor,
              markdownStyles,
              reviewCommentColors,
              reviewCommentBubbleWidth,
              themeAppearance,
              duoColumns,
              userBubbleMaxWidth,
              markdownContentWidth,
              contentWidth,
              chat,
              waitLine: props.waitLine ?? null,
              threadTitle: props.threadTitle,
              skills: props.skills,
              workspaceRoot: props.workspaceRoot,
              workflowOpening,
            })}
          </MessageLinks>
          {props.worktreeSetup && info.index === setupAnchorIndex ? (
            <WorktreeSetupCard
              key={props.threadId}
              {...props.worktreeSetup}
              chipCarried={setupChipRowId !== null}
              detailsOpen={setupDetailsOpen}
              onOpenDetails={openSetupDetails}
            />
          ) : props.preparingWorktree && info.index === setupAnchorIndex ? (
            <WorktreePreparingHeader />
          ) : null}
        </ThreadMediaVisibility>
      </MessageImageGalleryScope>
    </DisclosureRow>
  );

  if (props.contentPresentation.kind === "unavailable" && props.queuedMessages.length === 0) {
    return (
      <View style={{ flex: 1, marginLeft: contentLeftInset, marginRight: contentRightInset }}>
        <ThreadFeedPlaceholder
          title={props.contentPresentation.title}
          detail={props.contentPresentation.detail}
          topInset={topContentInset}
          bottomInset={bottomContentInset}
          horizontalPadding={horizontalPadding}
        />
      </View>
    );
  }

  const content = (
    <PresentationSource identifier={fileShareSourceIdentifier} style={{ flex: 1 }}>
      <View ref={viewportRef} className="flex-1" onLayout={handleViewportLayout}>
        {/* In a split, rows only re-wrap in the render that hands the list its new width. A native
            column resize would re-wrap them first, and the list would place the taller or shorter
            rows at their old offsets until their measurements came back. */}
        <View
          className="flex-1"
          style={splitLayout && viewportWidth > 0 ? { width: viewportWidth } : undefined}
        >
          {perfProbe && !settling && props.feed.length > 0 ? (
            <PerfContentMark key={feedThreadKey} probe={perfProbe} thread={feedThreadKey} />
          ) : null}
          {/* oxlint-disable-next-line yunoo/require-registered-list-scroll -- ThreadFeedScrollView is passed through the iOS-only spread below; the prop rejects undefined. */}
          <KeyboardAwareLegendList
            ref={attachList}
            dataKey={feedThreadKey}
            style={settling ? { flex: 1, opacity: 0 } : { flex: 1 }}
            // RN 0.81+ drops inset-area touches (facebook/react-native#54123), making blank post-send space unscrollable.
            applyWorkaroundForContentInsetHitTestBug
            {...(Platform.OS === "ios" ? { ScrollViewComponent: ThreadFeedScrollView } : {})}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustsScrollIndicatorInsets={usesNativeAutomaticInsets}
            scrollIndicatorInsets={{ top: anchorTopInset, bottom: 0 }}
            {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
            contentInsetEndAdjustment={props.contentInsetEndAdjustment}
            keyboardOffset={props.keyboardOffset}
            {...(usesNativeAutomaticInsets ? { contentInset: { top: anchorTopInset } } : {})}
            freeze={props.freeze}
            // What arrives does not move the card one writes in.
            maintainScrollAtEnd={
              jumpReady || writingRowId !== null ? false : THREAD_FEED_MAINTAIN_SCROLL_AT_END
            }
            maintainScrollAtEndThreshold={THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD}
            maintainVisibleContentPosition
            data={groupedFeed}
            extraData={listExtraData}
            renderItem={renderItem}
            viewabilityConfig={THREAD_MEDIA_VIEWABILITY_CONFIG}
            keyExtractor={(entry) => entry.id}
            getItemType={(entry) => {
              if (feedRowOutcome(entry) !== null) return "outcome";
              if (entry.type === "activity-group" && answeredQuestion(entry.activities[0]) !== null)
                return "question";
              if (entry.type !== "message") return entry.type;
              if (isCompactionCommandFeedEntry(entry)) return "message:compaction";
              if (entry.shownWithRequest) return "bot-mail";
              if (entry.botMail !== undefined) {
                return entry.botMail === "calm" ? "bot-mail" : "bot-question";
              }
              if (
                entry.message.role === "assistant" &&
                !terminalAssistantMessageIds.has(entry.message.id)
              ) {
                return "message:assistant-progress";
              }
              const { attribution } = resolveUserMessagePresentation(entry.message);
              return attribution === "automation" || attribution === "agent"
                ? `message:${attribution}`
                : `message:${entry.message.role}`;
            }}
            getFixedItemSize={getFixedItemSize}
            drawDistance={500}
            {...(retainedRowIds.length > 0 ? { alwaysRender: { keys: retainedRowIds } } : {})}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
            // Android scrolls a tapped selectable message into view when it takes focus, which reads
            // as a user scroll and drops end following before the keyboard closes.
            scrollsChildToFocus={false}
            keyboardLiftBehavior={props.sendingWithKeyboard ? "persistent" : "whenAtEnd"}
            // Seed the initial viewport before native onLayout.
            {...(viewportHeight > 0 && viewportWidth > 0
              ? { estimatedListSize: { height: viewportHeight, width: viewportWidth } }
              : {})}
            scrollToOverflowEnabled
            estimatedItemSize={180}
            alignItemsAtEnd
            {...(resumeScroll
              ? {
                  // The position was read from the viewport's top, which the content inset covers.
                  initialScrollIndex: {
                    index: resumeScroll.index,
                    viewOffset: resumeScroll.viewOffset - contentTopInsetOffset,
                  },
                }
              : { initialScrollAtEnd: true })}
            onReady={() => {
              setLoadedListKey(feedThreadKey);
              // A feed that opens at a row has no way to travel to its end, so it has landed.
              if (resumeScroll) setLandedListKey(feedThreadKey);
              reportMetrics(true);
              // Never leave the feed hidden if end following stalls short of the end.
              landingFallback.current = setTimeout(() => setLandedListKey(feedThreadKey), 1000);
            }}
            onLayout={handleMetricsChange}
            onMetricsChange={({ headerSize }) => {
              if (Number.isFinite(headerSize)) {
                headerSizeRef.current = headerSize;
              }
            }}
            onItemSizeChanged={handleItemSizeChanged}
            onScroll={handleScroll}
            onScrollBeginDrag={(event) => {
              isDraggingRef.current = true;
              keyboardDismissDragOriginRef.current =
                Platform.OS === "ios" && KeyboardController.isVisible()
                  ? event.nativeEvent.contentOffset.y
                  : null;
              reflowAnchorRef.current = null;
              markReadAloudUserScroll();
              reflowScrollPendingRef.current = false;
              if (reflowSettleFrameRef.current !== null) {
                cancelAnimationFrame(reflowSettleFrameRef.current);
                reflowSettleFrameRef.current = null;
              }
            }}
            onScrollEndDrag={() => {
              isDraggingRef.current = false;
              keyboardDismissDragOriginRef.current = null;
            }}
            scrollEventThrottle={16}
            ListHeaderComponent={
              <>
                {usesNativeAutomaticInsets ? null : <View style={{ height: topContentInset }} />}
                {setupAnchorIndex < 0 && props.worktreeSetup ? (
                  <WorktreeSetupCard
                    key={props.threadId}
                    {...props.worktreeSetup}
                    chipCarried={setupChipRowId !== null}
                    detailsOpen={setupDetailsOpen}
                    onOpenDetails={openSetupDetails}
                  />
                ) : setupAnchorIndex < 0 && props.preparingWorktree ? (
                  <WorktreePreparingHeader />
                ) : null}
                {props.historyControls ? (
                  <ThreadFeedLoadEarlierControl {...props.historyControls} />
                ) : null}
              </>
            }
            ListFooterComponent={
              props.pendingHandoff ||
              props.statusLines?.length ||
              gapSeamsByRow.has(null) ||
              waitLineBelow ||
              props.footer ? (
                <>
                  {gapControls(null)}
                  {waitLineBelow ? props.waitLine : null}
                  {props.pendingHandoff ? (
                    <ThreadHandoffDivider
                      environmentId={props.environmentId}
                      endpoints={props.pendingHandoff}
                      iconColor={iconSubtleColor}
                      surfaceColor={screenColor}
                      label={gt`Context handoff pending`}
                    />
                  ) : null}
                  {props.statusLines?.map((line) => (
                    <ThreadStatusLine key={line.key} line={line} iconColor={iconSubtleColor} />
                  ))}
                  {props.footer}
                </>
              ) : null
            }
            contentContainerStyle={{
              ...(props.fitShortFeedToViewport ? { minHeight: "100%" } : {}),
              paddingTop: FEED_PADDING_TOP,
              paddingLeft: contentHorizontalPadding + contentLeftInset,
              paddingRight: contentHorizontalPadding + contentRightInset,
            }}
          />
        </View>
        {presentedFeed.length === 0 &&
        !props.worktreeSetup &&
        props.activeWorkStartedAt === null &&
        props.contentPresentation.kind === "ready" ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { left: contentLeftInset, right: contentRightInset }]}
          >
            {chat === null ? (
              <ThreadFeedPlaceholder
                title={gt`No conversation yet`}
                detail={gt`Ask the agent to inspect the repo, run a command, or continue the active thread.`}
                topInset={topContentInset}
                bottomInset={bottomContentInset}
                horizontalPadding={horizontalPadding}
              />
            ) : (
              <View
                style={{ flex: 1, paddingTop: topContentInset, paddingBottom: bottomContentInset }}
              >
                <ChatEmpty environmentId={props.environmentId} botId={props.botId} />
              </View>
            )}
          </View>
        ) : null}
        <VideoPreviewModal
          source={expandedVideo}
          onRequestClose={closeVideoPreview}
          onAttachFile={props.onAttachPreviewFile}
        />
        {setupDetailsOpen && props.worktreeSetup ? (
          <WorktreeSetupDetails
            {...props.worktreeSetup}
            onClose={() => setSetupDetailsThreadId(null)}
          />
        ) : null}
        <FilePreviewModal
          source={expandedFile}
          onRequestClose={closeFilePreview}
          onAttachFile={props.onAttachPreviewFile}
        />
        {Platform.OS === "ios" && savedToPhotos ? (
          <View
            pointerEvents="none"
            className="absolute z-[100]"
            style={{
              top: barInset + 8,
              left: contentLeftInset + 12,
              right: contentRightInset + 12,
            }}
          >
            <Toast message={gt`Saved to Photos`} singleLine />
          </View>
        ) : null}
      </View>
    </PresentationSource>
  );
  return (
    <ConversationLinks environmentId={props.environmentId} threadId={props.threadId}>
      {content}
    </ConversationLinks>
  );
});

function ThreadFeedGapControl(props: { loading?: boolean; onLoad: () => Promise<unknown> }) {
  const gt = useGT();
  const loading = props.loading === true;
  return (
    <View className="mb-3 items-center px-2">
      <Button
        label={loading ? gt`Loading skipped activity…` : gt`Load skipped activity`}
        tone="secondary"
        accessibilityLabel={gt`Load skipped activity`}
        disabled={loading}
        onPress={() => {
          void props.onLoad();
        }}
        icon="ellipsis"
        loading={loading}
      />
    </View>
  );
}

function ThreadFeedLoadEarlierControl(props: ThreadFeedHistoryControls) {
  const gt = useGT();
  const theme = useUniwindTheme();
  const mutedColor = theme["--color-icon-subtle"];
  if (!props.hasMoreHistory && props.error === null) {
    return null;
  }
  return (
    <View className="mb-3 items-center gap-1.5 px-2">
      {props.hasMoreHistory ? (
        <View className="self-center">
          <Button
            label={props.loading ? gt`Loading earlier activity…` : gt`Load earlier activity`}
            tone="secondary"
            accessibilityLabel={gt`Load earlier activity`}
            disabled={props.loading}
            onPress={props.onLoadEarlier}
            icon="chevron.up"
            loading={props.loading}
          />
        </View>
      ) : null}
      {props.error !== null ? (
        <Text className="text-center text-xs" style={{ color: mutedColor }}>
          {props.error}
        </Text>
      ) : null}
    </View>
  );
}

function MessageImageGalleryScope(props: {
  entry: ThreadFeedRow;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  workspaceRoot: string | null | undefined;
  children: ReactNode;
}) {
  const { entry, environmentId, threadId, workspaceRoot } = props;
  const images =
    entry.type === "message"
      ? [
          ...messageImageGallery(entry.message, { environmentId, threadId, workspaceRoot }),
          ...composerImageGallery(entry.pendingMessage?.attachments ?? [], environmentId),
        ]
      : [];
  return <FilePreviewGallery value={images}>{props.children}</FilePreviewGallery>;
}

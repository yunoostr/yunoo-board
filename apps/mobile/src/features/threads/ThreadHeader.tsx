import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import type { ComponentProps } from "react";
import { useWindowDimensions } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, EnvironmentId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import * as Dialog from "../../components/ui/Dialog";
import { isHiddenInDemo } from "../../state/demo.logic";
import { serverEnvironment } from "../../state/server";
import { shellEnvironment } from "../../state/shell";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { findAppBarMenuItem } from "../../components/ui/menuActionItems";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { BotChatTitle } from "../../new-design/threads/BotChatTitle";
import { ThreadHeaderTitle } from "./ThreadHeaderTitle";
import { useThreadPaneWidth } from "./thread-pane-width";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  useThreadLinkedPullRequests,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import type { ThreadReply } from "./thread-read-aloud";
import { useThreadToolItems } from "./useThreadToolItems";

// Measured on iPhone: the back button with its margin, then the "more" button with the bar's spacing.
const BAR_BACK_WIDTH = 88;
const BAR_BUTTON_WIDTH = 58;

export function ThreadHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly subtitleAccent?: boolean;
  /** Draws who the chat is with beside the title; a draft has none and keeps the plain title. */
  readonly chat?: Pick<ComponentProps<typeof ThreadHeaderTitle>, "bot" | "onOpenBot"> & {
    /** In the new design: touching a bot's name shows its threads. */
    readonly onOpenThreads?: () => void;
  };
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly hasSubagents?: boolean;
  readonly onOpenAgentsInspector?: () => void;
  /** The latest reply the chat can read aloud; a draft has none. */
  readonly reply?: ThreadReply | null;
  /** What only this kind of thread does, before its tools. */
  readonly extraItems?: ReadonlyArray<AppBarMenuItem>;
}) {
  const gt = useGT();
  const m = useMessages();
  const paneWidth = useThreadPaneWidth();
  const { width: windowWidth } = useWindowDimensions();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const agentsVisible = props.inspectorMode === "agents" && panes.auxiliaryPaneVisible;
  const navigation = useNavigation();
  const { linkedPullRequests } = useThreadLinkedPullRequests(props.gitControls);
  const tools = useThreadToolItems({
    environmentId,
    threadId: String(props.gitControls.threadId),
    draft: props.draft === true,
    reply: props.reply ?? null,
  });
  const openDevin = async () => {
    if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    const result = await openInEditor({
      environmentId,
      input: { cwd: props.cwd, editor: "devin" },
    });
    if (AsyncResult.isFailure(result)) {
      Dialog.alert(gt`Open in ${{ editor: "Devin" }}`, String(Cause.squash(result.cause)));
    }
  };
  const diffs = gitMenu ? findAppBarMenuItem(gitMenu.items, "git-review") : undefined;
  const newFrame = useNewFrame();
  const chatBot = props.chat?.bot ?? null;
  const items: ReadonlyArray<AppBarMenuItem | null> = [
    ...(props.extraItems ?? []),
    chatBot && props.chat?.onOpenBot
      ? {
          id: "bot-sheet",
          title: chatBot.entry.bot.name,
          subtitle: gt`Threads, for you, issues`,
          icon: "person.crop.circle",
          onPress: props.chat.onOpenBot,
        }
      : null,
    diffs && !isHiddenInDemo(environmentId, "ThreadReview") ? { ...diffs, title: gt`Diffs` } : null,
    props.hasThreadCwd && !isHiddenInDemo(environmentId, "ThreadFiles")
      ? {
          id: "tool-files",
          title: gt`Files`,
          icon: "folder",
          selected: filesVisible,
          disabled: !props.gitControls.canOpenFiles,
          onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
        }
      : null,
    terminalMenu && !isHiddenInDemo(environmentId, "ThreadTerminal")
      ? {
          id: "tool-terminal",
          title: terminalMenu.title,
          icon: "terminal",
          items: terminalMenu.items,
        }
      : null,
    linkedPullRequests.length > 0
      ? {
          id: "tool-pull-requests",
          title: gt`Pull requests`,
          icon: PullRequestGlyph.pullRequest,
          onPress: () =>
            navigation.navigate("ThreadPullRequests", {
              environmentId: String(environmentId),
              threadId: String(props.gitControls.threadId),
            }),
        }
      : null,
    gitMenu && !isHiddenInDemo(environmentId, "GitOverview")
      ? {
          id: "tool-git",
          title: gt`Git`,
          icon: "point.topleft.down.curvedto.point.bottomright.up",
          items: gitMenu.items.filter((item) => item.id !== "git-review"),
        }
      : null,
    tools.design,
    tools.devicePreview,
    tools.browser,
    tools.readAloud,
    props.hasSubagents && props.onOpenAgentsInspector
      ? {
          id: "tool-agents",
          title: gt`Agents`,
          icon: "person.2",
          selected: agentsVisible,
          onPress: agentsVisible ? toggleAuxiliaryPane : props.onOpenAgentsInspector,
        }
      : null,
    tools.queue,
    props.cwd && serverConfig?.availableEditors.includes("devin")
      ? {
          id: "tool-devin",
          title: gt`Open in ${{ editor: "Devin" }}`,
          icon: "desktopcomputer",
          subtitle: serverConfig.environment.label,
          disabled: !canOperate,
          onPress: () => void openDevin(),
        }
      : null,
  ];
  const toolItems = items.filter((item): item is AppBarMenuItem => item !== null);
  const menus: AppBarMenu[] =
    toolItems.length === 0 ? [] : [{ title: gt`More actions`, icon: "ellipsis", items: toolItems }];
  // What the bar leaves the title; the name is cut where the "more" button begins.
  const titleWidth = Math.max(
    0,
    (paneWidth ?? windowWidth) - BAR_BACK_WIDTH - BAR_BUTTON_WIDTH * menus.length,
  );

  const titleContent = () => {
    if (!props.chat) return undefined;
    if (newFrame) {
      // The new design's header writes the title of a thread with no bot itself.
      return chatBot && props.chat.onOpenThreads ? (
        <BotChatTitle
          bot={chatBot}
          title={props.title}
          subtitle={props.subtitle}
          subtitleAccent={props.subtitleAccent}
          onPress={props.chat.onOpenThreads}
        />
      ) : undefined;
    }
    return (
      <ThreadHeaderTitle
        bot={props.chat.bot}
        onOpenBot={props.chat.onOpenBot}
        title={props.title}
        subtitle={props.subtitle}
        subtitleAccent={props.subtitleAccent}
        width={titleWidth}
      />
    );
  };

  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      titleContent={titleContent()}
      onBackToList={goBack}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt`Return to chat`,
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      menus={menus}
      hideBottomBorder
    />
  );
}

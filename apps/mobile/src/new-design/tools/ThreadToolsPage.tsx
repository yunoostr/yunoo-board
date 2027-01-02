import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { select, useGT } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { useThreadHasSubagents } from "../../features/threads/ThreadAgentsSheet";
import { useOpenLinkedThread } from "../../features/threads/useOpenLinkedThread";
import { useThreadToolItems } from "../../features/threads/useThreadToolItems";
import { isHiddenInDemo } from "../../state/demo.logic";
import { useEnvironmentServerConfig, useSideChats } from "../../state/entities";
import { useCloseChatSheet } from "../chat/chatContext";
import { ChatSheetGap, ChatSheetTitle } from "../chat/ChatSheet";
import { NdRow } from "../NdRow";
import { pullRequestTerm, useThreadPullRequests } from "./useThreadPullRequests";

type ToolsProps = {
  readonly thread: EnvironmentThreadShell;
  readonly onBack: () => void;
  /** Writes a command in front of the message, then gives the field back its keyboard. */
  readonly onInsertFirst: (command: string) => void;
};

/**
 * « Thread tools », in the « + » of the message field. A tool that needs something in the thread,
 * such as a page open in the browser, is only there while the thread has it.
 */
export function ThreadToolsPage(props: ToolsProps & { readonly onOpenSideQuestions: () => void }) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const navigation = useNavigation();
  const { thread } = props;
  const { environmentId } = thread;
  const route = { environmentId, threadId: thread.id };
  const pullRequests = useThreadPullRequests(thread);
  const firstPullRequest = pullRequests.lines[0]?.link;
  const hasSubagents = useThreadHasSubagents(route);
  const sideQuestions = useSideChats(route);
  const canAsk = useCanAskSideQuestion(thread);
  const live = useThreadToolItems({
    environmentId,
    threadId: String(thread.id),
    draft: false,
    reply: null,
  });
  return (
    <>
      <ChatSheetTitle title={gt`Tools`} onBack={props.onBack} />
      <NdRow
        icon="info.circle"
        title={gt`Details`}
        onPress={() => close(() => navigation.navigate("ThreadDetails", route))}
      />
      {isHiddenInDemo(environmentId, "ThreadReview") ? null : (
        <NdRow
          icon="file.diff"
          title={gt`Changes`}
          onPress={() => close(() => navigation.navigate("ThreadReview", route))}
        />
      )}
      {firstPullRequest === undefined ? null : (
        <NdRow
          icon={PullRequestGlyph.pullRequest}
          title={gt`${select(
            { term: pullRequestTerm(firstPullRequest.url) },
            { mr: "Merge request", cr: "Change request", other: "Pull request" },
          )}`}
          trailing={pullRequests.lines.length > 1 ? pullRequests.lines.length : undefined}
          onPress={() => close(pullRequests.openAll)}
        />
      )}
      {isHiddenInDemo(environmentId, "ThreadTerminal") ? null : (
        <NdRow
          icon="terminal"
          title={gt`Terminal`}
          onPress={() => close(() => navigation.navigate("ThreadTerminal", route))}
        />
      )}
      {isHiddenInDemo(environmentId, "ThreadFiles") ? null : (
        <NdRow
          icon="folder"
          title={gt`Files`}
          onPress={() => close(() => navigation.navigate("ThreadFiles", route))}
        />
      )}
      <LiveTool icon="pencil.and.ruler" title={gt`Design`} item={live.design} />
      <LiveTool icon="globe" title={gt`Browser`} item={live.browser} />
      <LiveTool
        icon="iphone"
        title={gt({ context: "a phone or simulator the thread runs an app on" })`Device`}
        item={live.devicePreview}
      />
      {hasSubagents ? (
        <NdRow
          icon="robot"
          title={gt`Subagents`}
          onPress={() => close(() => navigation.navigate("ThreadSubagents", route))}
        />
      ) : null}
      {sideQuestions.length > 0 ? (
        <NdRow
          icon="questionmark.bubble"
          title={gt`Side question`}
          trailing={sideQuestions.length}
          onPress={props.onOpenSideQuestions}
        />
      ) : canAsk ? (
        <NdRow
          icon="questionmark.bubble"
          title={gt`Side question`}
          onPress={() => close(() => props.onInsertFirst("/side "))}
        />
      ) : null}
    </>
  );
}

function LiveTool(props: {
  readonly icon: AppSymbolName;
  readonly title: string;
  readonly item: AppBarMenuItem | null;
}) {
  const close = useCloseChatSheet();
  const { item } = props;
  if (item === null || !("onPress" in item)) return null;
  return <NdRow icon={props.icon} title={props.title} onPress={() => close(item.onPress)} />;
}

/** The questions already asked beside the thread, and a way to ask one more. */
export function SideQuestionsPage(props: ToolsProps) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const open = useOpenLinkedThread();
  const { thread } = props;
  const { environmentId } = thread;
  const questions = useSideChats({ environmentId, threadId: thread.id });
  const canAsk = useCanAskSideQuestion(thread);
  return (
    <>
      <ChatSheetTitle title={gt`Side question`} onBack={props.onBack} />
      {questions.map((question) => (
        <NdRow
          key={question.id}
          icon="text.bubble"
          title={question.title}
          onPress={() => close(() => open({ environmentId, threadId: question.id }))}
        />
      ))}
      {canAsk ? (
        <>
          {questions.length === 0 ? null : <ChatSheetGap />}
          <NdRow
            icon="plus"
            title={questions.length === 0 ? gt`Ask a side question` : gt`Ask another`}
            onPress={() => close(() => props.onInsertFirst("/side "))}
          />
        </>
      ) : null}
    </>
  );
}

function useCanAskSideQuestion(thread: EnvironmentThreadShell): boolean {
  const supported =
    useEnvironmentServerConfig(thread.environmentId)?.environment.capabilities.sideChats === true;
  return (
    supported &&
    thread.lineage.sideChat !== true &&
    thread.lineage.relationshipToParent !== "subagent" &&
    // A message then answers the request, and a command in it is only its text.
    !thread.hasPendingApprovals
  );
}

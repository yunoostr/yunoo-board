import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import type { EnvironmentId, ThreadId, ThreadIssueLink } from "@yunoo/contracts";
import { part, plural, select, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { issueTarget } from "../../features/issues/issueParams";
import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../../features/pull-requests/pullRequestStatus";
import { useWaitRequests } from "../../features/threads/BotWaitPanel";
import { linkedPullRequestKey } from "../../features/threads/LinkedPullRequestList";
import { compactMenuStatus } from "../../features/threads/ThreadGitControls.logic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { isHiddenInDemo } from "../../state/demo.logic";
import { useEnvironmentServerConfig } from "../../state/entities";
import { issueEnvironment } from "../../state/issues";
import { useThreadServerBrowserTabCount } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { useThreadSelection } from "../../state/use-thread-selection";
import { vcsEnvironment } from "../../state/vcs";
import { useEnvironmentPresentation } from "../../state/presentation";
import { ChatWaitSheet } from "../chat/ChatWait";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { changedFiles, conversationFill, taskProgress } from "./thread-details";
import { pullRequestTerm, useThreadPullRequests } from "./useThreadPullRequests";

type ThreadDetailsScreenProps = StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}>;

/** What a thread works on, how far it is and where it runs, one line each. */
export function ThreadDetailsScreen(_props: ThreadDetailsScreenProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { selectedThread } = useThreadSelection();
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={gt`Details`}
        subtitle={selectedThread?.title}
        onBack={() => navigation.goBack()}
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1 bg-nd-canvas"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: 8,
          paddingBottom: Math.max(insets.bottom, 10) + 8,
        }}
      >
        {selectedThread === null ? (
          <NdEmptyState>{gt`Thread unavailable`}</NdEmptyState>
        ) : (
          <>
            <CodeRows thread={selectedThread} />
            <ThreadRows thread={selectedThread} />
            <PlaceRows thread={selectedThread} />
          </>
        )}
      </ScreenScrollView>
    </View>
  );
}

const PULL_REQUEST_TINT = {
  open: "accent-nd-positive",
  merged: "accent-nd-merged",
  closed: "accent-nd-negative",
} as const;

function CodeRows(props: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { thread } = props;
  const route = { environmentId: thread.environmentId, threadId: thread.id };
  const { lines, openOne } = useThreadPullRequests(thread);
  const { selectedThreadCwd: cwd } = useSelectedThreadWorktree();
  const git = useEnvironmentQuery(
    cwd === null
      ? null
      : vcsEnvironment.status({ environmentId: thread.environmentId, input: { cwd } }),
  ).data;
  const branch = git?.refName ?? thread.branch;
  const only = lines.length === 1 ? lines[0] : undefined;
  const changed = changedFiles(git, only?.link.snapshot ?? null);
  if (lines.length === 0 && branch === null && changed === null) return null;
  return (
    <>
      <NdSectionTitle first>{gt`The code`}</NdSectionTitle>
      {lines.map((line) => {
        const { url, number, snapshot } = line.link;
        const status = snapshot === null ? null : pullRequestStatus(snapshot, messages);
        return (
          <NdRow
            key={linkedPullRequestKey(line)}
            icon={status?.icon ?? PullRequestGlyph.pullRequest}
            iconColorClassName={
              snapshot === null || (snapshot.isDraft && snapshot.state === "open")
                ? "accent-nd-muted"
                : PULL_REQUEST_TINT[snapshot.state]
            }
            title={gt`${select(
              { term: pullRequestTerm(url) },
              {
                mr: part`Merge request ${{ number }}`,
                cr: part`Change request ${{ number }}`,
                other: part`Pull request ${{ number }}`,
              },
            )}`}
            trailing={status?.label}
            onPress={() => void openOne(url)}
          />
        );
      })}
      {branch === null ? null : (
        <NdRow
          icon="arrow.triangle.branch"
          title={branch}
          trailing={
            git === null
              ? undefined
              : git.aheadCount === 0 && git.behindCount === 0
                ? // A branch that is only here has nothing to be up to date with.
                  git.hasUpstream
                  ? gt`Up to date`
                  : undefined
                : // The files and the pull request have a line of their own.
                  compactMenuStatus({ ...git, hasWorkingTreeChanges: false, pr: null }, messages)
          }
          onPress={
            isHiddenInDemo(thread.environmentId, "GitOverview")
              ? undefined
              : () => navigation.navigate("GitOverview", route)
          }
        />
      )}
      {changed === null ? null : (
        <NdRow
          icon="file.diff"
          title={
            changed.files === null
              ? gt`Changes`
              : gt`${plural(
                  { count: changed.files },
                  {
                    one: part`${{ count: changed.files }} file`,
                    other: part`${{ count: changed.files }} files`,
                  },
                )}`
          }
          trailing={<ChangedLines additions={changed.additions} deletions={changed.deletions} />}
          onPress={
            isHiddenInDemo(thread.environmentId, "ThreadReview")
              ? undefined
              : () => navigation.navigate("ThreadReview", route)
          }
        />
      )}
    </>
  );
}

function ChangedLines(props: { readonly additions: number; readonly deletions: number }) {
  return (
    <View className="shrink-0 flex-row gap-2">
      <NdText size="secondary" className="tabular-nums text-nd-positive">
        {`+${props.additions}`}
      </NdText>
      <NdText size="secondary" className="tabular-nums text-nd-negative">
        {`−${props.deletions}`}
      </NdText>
    </View>
  );
}

function ThreadRows(props: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const { thread } = props;
  const threadRef = { environmentId: thread.environmentId, threadId: thread.id };
  const structure = useQuietThreadStructure(threadRef)?.projection ?? null;
  const steps = taskProgress(structure);
  const filled = conversationFill(structure);
  const requests = useWaitRequests(threadRef);
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const [requestsOpen, setRequestsOpen] = useState(false);
  const issues = thread.issues ?? [];
  if (issues.length === 0 && steps === null && filled === null && requests.length === 0) {
    return null;
  }
  return (
    <>
      <NdSectionTitle>{gt`The thread`}</NdSectionTitle>
      {issues.map((issue) => (
        <IssueRow key={issue.url} environmentId={thread.environmentId} issue={issue} />
      ))}
      {steps === null ? null : (
        <NdRow
          icon="checkmark"
          title={gt({ context: "the list of steps a bot works through" })`Steps`}
          trailing={gt`${{ done: steps.done }} of ${{ total: steps.total }}`}
        />
      )}
      {requests.length === 0 ? null : (
        <NdRow
          icon="person.2"
          title={gt`Requests to bots`}
          trailing={requests.length}
          onPress={() => setRequestsOpen(true)}
        />
      )}
      {filled === null ? null : (
        <NdRow
          icon="text.bubble"
          title={gt({ context: "noun, how full a thread's context is" })`Conversation`}
          trailing={gt`${{ percent: filled }}% full`}
        />
      )}
      {requestsOpen ? (
        <ChatWaitSheet
          threadRef={threadRef}
          workspaceRoot={selectedThreadCwd}
          onClosed={() => setRequestsOpen(false)}
        />
      ) : null}
    </>
  );
}

function IssueRow(props: {
  readonly environmentId: EnvironmentId;
  readonly issue: ThreadIssueLink;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, issue } = props;
  const hasIssues =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.issues === true;
  const params = {
    environmentId: String(environmentId),
    projectId: String(issue.projectId),
    tracker: issue.tracker,
    host: issue.host,
    scope: issue.scope,
    issueKey: issue.key,
  };
  // The link only keeps the title: its state is the tracker's to tell.
  const state = useEnvironmentQuery(hasIssues ? issueEnvironment.detail(issueTarget(params)) : null)
    .data?.state;
  const open = state === undefined || state.category === "open";
  const icon: AppSymbolName = open
    ? "git.issue"
    : state.closeReason === undefined || state.closeReason === "completed"
      ? "checkmark.circle"
      : "slash.circle";
  return (
    <NdRow
      icon={icon}
      title={gt`Issue ${{ key: issue.displayKey }}`}
      trailing={state?.name}
      onPress={() => {
        if (hasIssues) navigation.navigate("Issue", params);
        else void tryOpenExternalUrl(issue.url);
      }}
    />
  );
}

function PlaceRows(props: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, id: threadId } = props.thread;
  const machine = useEnvironmentPresentation(environmentId).presentation?.entry.target.label;
  const { selectedThreadWorktreePath, selectedThreadCwd } = useSelectedThreadWorktree();
  const tabs = useThreadServerBrowserTabCount({
    environmentId,
    threadId,
    enabled:
      useEnvironmentServerConfig(environmentId)?.environment.capabilities.serverBrowser === true,
  });
  const rows: ReactNode[] = [];
  if (machine !== undefined) {
    rows.push(
      <NdRow
        key="machine"
        icon="server.rack"
        title={machine}
        trailing={
          selectedThreadCwd === null
            ? undefined
            : selectedThreadWorktreePath === null
              ? gt`Project folder`
              : gt`Worktree`
        }
      />,
    );
  }
  if (tabs > 0) {
    rows.push(
      <NdRow
        key="preview"
        icon="globe"
        title={gt`Site preview`}
        trailing={gt({ context: "a site's preview is running" })`Running`}
        onPress={() => navigation.navigate("ThreadBrowserPreview", { environmentId, threadId })}
      />,
    );
  }
  return rows.length === 0 ? null : (
    <>
      <NdSectionTitle>{gt`Where it runs`}</NdSectionTitle>
      {rows}
    </>
  );
}

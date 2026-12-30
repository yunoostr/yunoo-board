import { trackerIssueStatus } from "@yunoo/client-runtime/list-groups";
import { threadIssueKeyOf, type IssueDetail, type IssueSummary } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { useIssueLinkedThreads, useOpenLinkedPullRequest } from "../../features/issues/issueLinks";
import type { IssueParams } from "../../features/issues/issueParams";
import type { useIssueAccess } from "../../features/issues/issuePresentation";
import { PullRequestDescription } from "../../features/pull-requests/PullRequestDescription";
import { pullRequestStatus } from "../../features/pull-requests/pullRequestStatus";
import { useOpenThread } from "../../features/threads/thread-inspector-navigation";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdPill } from "../NdPill";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { NdText } from "../NdText";
import { IssueStatusIcon, WhoFace } from "./IssueParts";
import { pullRequestIcon } from "./PullRequestsPage";
import { useLinkedBots } from "./useLinkedBots";

type IssueAccess = NonNullable<ReturnType<typeof useIssueAccess>>;

function Gutter(props: { readonly children: ReactNode }) {
  return <View style={{ paddingHorizontal: ND.gutter }}>{props.children}</View>;
}

function TimeRow(props: {
  readonly icon: AppSymbolName;
  readonly title: string;
  readonly at: string;
}) {
  return (
    <NdRow
      icon={props.icon}
      title={props.title}
      trailing={
        <NdText size="secondary" className="shrink-0 text-nd-faint">
          <RelativeTime timestamp={props.at} />
        </NdText>
      }
    />
  );
}

function StateRow(props: {
  readonly issue: IssueSummary;
  readonly states: IssueAccess["states"];
  readonly moving: boolean;
  readonly onMove: (state: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { issue, states } = props;
  const title = gt({ context: "issue state" })`State`;
  return (
    <>
      <NdRow
        leading={<IssueStatusIcon status={trackerIssueStatus(issue.state)} />}
        title={title}
        trailing={issue.state.name}
        disabled={props.moving}
        onPress={states.length > 0 ? () => setOpen(true) : undefined}
      />
      <NdSheet open={open} onClose={() => setOpen(false)} title={title}>
        {states.map((state) => (
          <NdRow
            key={state.name}
            leading={<IssueStatusIcon status={trackerIssueStatus(state)} />}
            title={state.name}
            selected={state.name === issue.state.name}
            trailing={state.name === issue.state.name ? <NdIcon name="checkmark" /> : undefined}
            onPress={() => {
              setOpen(false);
              if (state.name !== issue.state.name) props.onMove(state.name);
            }}
          />
        ))}
      </NdSheet>
    </>
  );
}

/** The bot at work on the issue, its pull requests and its threads. */
function LinkedWork(props: { readonly params: IssueParams; readonly detail: IssueDetail }) {
  const gt = useGT();
  const { params, detail } = props;
  const threads = useIssueLinkedThreads(params, detail.host);
  const openPullRequest = useOpenLinkedPullRequest(params);
  const openThread = useOpenThread();
  const linked = useLinkedBots().issues.get(threadIssueKeyOf(detail));
  const [latest] = threads;
  const open = (threadId: string) => openThread({ environmentId: params.environmentId, threadId });
  return (
    <>
      {linked ? (
        <NdRow
          leading={<WhoFace linked={linked} actor={null} size={28} />}
          title={gt`Bot at work`}
          trailing={linked.bot.name}
        />
      ) : null}
      {detail.linkedPullRequests.map((link) => {
        const { icon, tint } = pullRequestIcon(link);
        const status = pullRequestStatus(link).label;
        const state = link.closesIssue
          ? `${status} · ${gt({ context: "the pull request closes this issue" })`closes`}`
          : status;
        return (
          <NdRow
            key={`${link.repository}#${link.number}`}
            icon={icon}
            iconColorClassName={tint}
            title={gt`Pull request ${{ number: String(link.number) }}`}
            trailing={state}
            accessibilityLabel={`${link.repository}#${link.number}, ${link.title}, ${state}`}
            onPress={() => openPullRequest(link)}
          />
        );
      })}
      {threads.length > 1 ? (
        <>
          <NdSectionTitle>{gt`Linked threads`}</NdSectionTitle>
          {threads.map((thread) => (
            <NdRow
              key={thread.id}
              icon="bubble.left"
              title={thread.title || gt`Untitled thread`}
              subtitle={thread.archivedAt === null ? undefined : gt`Archived thread`}
              chevron
              onPress={() => open(thread.id)}
            />
          ))}
        </>
      ) : latest ? (
        <View
          className="flex-row"
          style={{ paddingHorizontal: ND.bubbleGutter, paddingTop: 12, paddingBottom: 4 }}
        >
          <NdPill
            className="flex-1"
            label={gt`Open the conversation`}
            onPress={() => open(latest.id)}
          />
        </View>
      ) : null}
    </>
  );
}

/** An issue: its title and its text, then what it is about, one row each, then what was said. */
export function IssueBody(props: {
  readonly params: IssueParams;
  readonly issue: IssueSummary;
  readonly detail: IssueDetail | null;
  readonly access: IssueAccess | null;
  readonly moving: boolean;
  readonly onMove: (state: string) => void;
  readonly onEditLabels: () => void;
  readonly onEditAssignees: () => void;
  readonly reactions: ReactNode;
  /** A change that was refused, or a read that failed over what is already shown. */
  readonly error: string | null;
  readonly loadFailure: string | null;
  /** The workflow runs, the comments and the events. */
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { issue, detail, access, error, loadFailure } = props;
  const [assignee] = issue.assignees;
  const nobody = gt({ context: "no assignees" })`Nobody`;
  return (
    <View style={{ gap: 14 }}>
      <Gutter>
        <NdText selectable size="title" accessibilityRole="header">
          {issue.title}
        </NdText>
      </Gutter>
      {error === null ? null : (
        <Gutter>
          <NdText selectable size="secondary" className="text-nd-negative">
            {error}
          </NdText>
        </Gutter>
      )}
      {detail ? (
        <Gutter>
          <PullRequestDescription bare markdown={detail.body} footer={props.reactions} />
        </Gutter>
      ) : null}
      <View>
        <StateRow
          issue={issue}
          states={access?.states ?? []}
          moving={props.moving}
          onMove={props.onMove}
        />
        <NdRow
          leading={<WhoFace linked={undefined} actor={assignee} size={28} />}
          title={gt({ context: "who works on an issue" })`Assigned to`}
          trailing={issue.assignees.map((actor) => actor.name ?? actor.login).join(", ") || nobody}
          onPress={access?.assignees ? props.onEditAssignees : undefined}
        />
        {issue.labels.length > 0 || access?.labels ? (
          <NdRow
            icon="tag"
            title={gt`Labels`}
            trailing={
              issue.labels.map((label) => label.name).join(", ") ||
              gt({ context: "no labels" })`None`
            }
            onPress={access?.labels ? props.onEditLabels : undefined}
          />
        ) : null}
        <TimeRow
          icon="person.crop.circle"
          title={gt`Opened by ${{ name: issue.author?.login ?? gt`Unknown author` }}`}
          at={issue.createdAt}
        />
        {issue.closedAt ? (
          <TimeRow
            icon="checkmark"
            title={gt({ context: "issue row, when it was closed" })`Closed`}
            at={issue.closedAt}
          />
        ) : null}
        {detail ? <LinkedWork params={props.params} detail={detail} /> : null}
      </View>
      {detail ? (
        <View style={{ gap: 20, paddingHorizontal: ND.gutter }}>{props.children}</View>
      ) : loadFailure === null ? (
        <View className="items-center py-8">
          <AppActivityIndicator colorClassName="accent-nd-muted" />
        </View>
      ) : (
        <Gutter>
          <NdText weight="semibold">{gt`Couldn't load this issue`}</NdText>
          <NdText size="secondary" className="text-nd-muted">
            {loadFailure}
          </NdText>
        </Gutter>
      )}
    </View>
  );
}

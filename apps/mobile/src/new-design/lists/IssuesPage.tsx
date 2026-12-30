import { issueOrder, type EnvironmentIssueEntry } from "@yunoo/client-runtime/issue-list";
import {
  issueGroupLines,
  trackerIssueStatus,
  type LinkedBot,
} from "@yunoo/client-runtime/list-groups";
import {
  issuesForListFilters,
  type EnvironmentYunooIssue,
} from "@yunoo/client-runtime/yunoo-issues";
import { threadIssueKeyOf } from "@yunoo/contracts";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { memo, useDeferredValue } from "react";
import { Keyboard } from "react-native";

import { issueParamsKey } from "../../features/issues/issueParams";
import type { IssueSavedViewScope } from "../../features/issues/issueSavedViews";
import type { IssueListView } from "../../features/issues/IssuesScreen";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useEnvironmentYunooIssues } from "../../state/yunooIssues";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { IssueStatusIcon, useIssueStatusLabels, WhoFace } from "./IssueParts";
import { ListNotice, PagedList } from "./PagedList";
import { useLinkedBots } from "./useLinkedBots";

type Line =
  | { readonly kind: "tracker"; readonly issue: EnvironmentIssueEntry }
  | { readonly kind: "yunoo"; readonly issue: EnvironmentYunooIssue };

const lineKey = ({ kind, issue }: Line) =>
  kind === "yunoo"
    ? `yunoo:${issue.environmentId}:${issue.id}`
    : issueParamsKey({
        environmentId: issue.environmentId,
        projectId: issue.projectId,
        host: issue.host,
        scope: issue.scope,
        issueKey: issue.key,
      });

const statusOf = ({ kind, issue }: Line) =>
  kind === "yunoo" ? issue.status : trackerIssueStatus(issue.state);

/** The issues Yunoo keeps that the filters of the list leave in, by the trackers' own rules. */
function yunooIssuesInScope(
  issues: ReadonlyArray<EnvironmentYunooIssue>,
  scope: IssueSavedViewScope,
): ReadonlyArray<EnvironmentYunooIssue> {
  // An assignee is a login of a tracker, which nobody has in Yunoo.
  if (scope.assignee !== null) return [];
  return issuesForListFilters(issues, { ...scope, order: scope.sort }).filter((issue) =>
    scope.labels.every((name) =>
      issue.labels.some((label) => label.toLowerCase() === name.toLowerCase()),
    ),
  );
}

const IssueRow = memo(function IssueRow(props: {
  readonly item: EnvironmentIssueEntry;
  readonly linked: LinkedBot | undefined;
  readonly onSelect: (item: EnvironmentIssueEntry) => void;
}) {
  const gt = useGT();
  const { item, linked } = props;
  const assignee = item.assignees[0];
  const who = linked?.bot.name ?? assignee?.name ?? assignee?.login;
  return (
    <NdRow
      tall
      leading={<IssueStatusIcon status={trackerIssueStatus(item.state)} />}
      title={item.title}
      trailing={<WhoFace linked={linked} actor={assignee} />}
      accessibilityLabel={[
        gt`Issue ${{ key: item.displayKey }}`,
        item.title,
        item.state.name,
        who ?? gt`Unassigned`,
        ...item.labels.map((label) => label.name),
      ].join(", ")}
      onPress={() => props.onSelect(item)}
    />
  );
});

const YunooIssueRow = memo(function YunooIssueRow(props: {
  readonly issue: EnvironmentYunooIssue;
  readonly onSelect: (issue: EnvironmentYunooIssue) => void;
}) {
  const gt = useGT();
  const { issue } = props;
  const { environmentId, assignee } = issue;
  const statuses = useIssueStatusLabels();
  const bots = useEnvironmentBots(environmentId);
  const bot =
    assignee?.type === "bot" ? bots.find((entry) => entry.id === assignee.botId) : undefined;
  return (
    <NdRow
      tall
      leading={<IssueStatusIcon status={issue.status} />}
      title={issue.title}
      trailing={
        assignee?.type === "owner" ? (
          <NdText size="secondary" className="text-nd-faint">
            {gt({ context: "the person using the app, as the one who works on an issue" })`Me`}
          </NdText>
        ) : (
          <WhoFace linked={bot && { environmentId, bot }} actor={null} />
        )
      }
      accessibilityLabel={[
        gt`Issue ${{ key: issue.identifier }}`,
        issue.title,
        statuses[issue.status],
        assignee?.type === "owner" ? gt`Assigned to you` : (bot?.name ?? gt`Unassigned`),
        ...issue.labels,
      ].join(", ")}
      onPress={() => props.onSelect(issue)}
    />
  );
});

/** The issues, Yunoo's own and the trackers', under what they wait for. */
export function IssuesPageList(props: { readonly view: IssueListView }) {
  const gt = useGT();
  const { view } = props;
  const labels = useIssueStatusLabels();
  const { issues: linked } = useLinkedBots();
  const navigation = useNavigation();
  const { scope } = view.savedViews;
  // The trackers wait for the typing to stop; Yunoo's own are here, and only wait for the keys.
  const query = useDeferredValue(scope.query);
  const { issues } = useEnvironmentYunooIssues();
  const byDate = issueOrder(scope.sort);
  const lines: ReadonlyArray<Line> = [
    ...view.entries.map((issue) => ({ kind: "tracker" as const, issue })),
    ...yunooIssuesInScope(issues, { ...scope, query }).map((issue) => ({
      kind: "yunoo" as const,
      issue,
    })),
  ].sort((left, right) => byDate(left.issue, right.issue));
  const openYunoo = (issue: EnvironmentYunooIssue) => {
    Keyboard.dismiss();
    navigation.navigate("YunooIssue", { environmentId: issue.environmentId, issueId: issue.id });
  };
  return (
    <PagedList
      view={view}
      lines={issueGroupLines(lines, statusOf)}
      extraData={linked}
      itemKey={lineKey}
      groupTitle={(status) => labels[status]}
      more={gt`Load more issues`}
      notices={view.notices.map((notice) => (
        <ListNotice key={notice}>{notice}</ListNotice>
      ))}
      renderItem={({ kind, issue }) =>
        kind === "yunoo" ? (
          <YunooIssueRow issue={issue} onSelect={openYunoo} />
        ) : (
          <IssueRow
            item={issue}
            linked={linked.get(threadIssueKeyOf(issue))}
            onSelect={view.onSelect}
          />
        )
      }
    />
  );
}

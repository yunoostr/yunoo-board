import type { EnvironmentIssueEntry } from "@yunoo/client-runtime/issue-list";
import {
  issueGroupLines,
  trackerIssueStatus,
  type LinkedBot,
} from "@yunoo/client-runtime/list-groups";
import { threadIssueKeyOf } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { memo } from "react";

import { issueParamsKey } from "../../features/issues/issueParams";
import type { IssueListView } from "../../features/issues/IssuesScreen";
import { NdRow } from "../NdRow";
import { IssueStatusIcon, useIssueStatusLabels, WhoFace } from "./IssueParts";
import { ListNotice, PagedList } from "./PagedList";
import { useLinkedBots } from "./useLinkedBots";

const itemKey = (item: EnvironmentIssueEntry) =>
  issueParamsKey({
    environmentId: item.environmentId,
    projectId: item.projectId,
    host: item.host,
    scope: item.scope,
    issueKey: item.key,
  });

const statusOf = (item: EnvironmentIssueEntry) => trackerIssueStatus(item.state);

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
      leading={<IssueStatusIcon status={statusOf(item)} />}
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

/** The issues, under what they wait for. */
export function IssuesPageList(props: { readonly view: IssueListView }) {
  const gt = useGT();
  const { view } = props;
  const labels = useIssueStatusLabels();
  const { issues: linked } = useLinkedBots();
  return (
    <PagedList
      view={view}
      lines={issueGroupLines(view.entries, statusOf)}
      extraData={linked}
      itemKey={itemKey}
      groupTitle={(status) => labels[status]}
      more={gt`Load more issues`}
      notices={view.notices.map((notice) => (
        <ListNotice key={notice}>{notice}</ListNotice>
      ))}
      renderItem={(item) => (
        <IssueRow
          item={item}
          linked={linked.get(threadIssueKeyOf(item))}
          onSelect={view.onSelect}
        />
      )}
    />
  );
}

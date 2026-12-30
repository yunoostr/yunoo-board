import type { PullRequestListLine } from "@yunoo/client-runtime/thread-pull-requests";
import { part, plural, useGT } from "gt-react-native";
import { memo } from "react";
import { View } from "react-native";

import { Menu } from "../../components/ui/Menu";
import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { useLinkedPullRequest } from "../../features/threads/LinkedPullRequestList";
import type { LinkedPullRequestActions } from "../../features/threads/useLinkedPullRequestActions";
import { NdRow } from "../NdRow";
import { LineCounts } from "../review/CodeFile";
import { pullRequestIcon } from "../lists/PullRequestsPage";

/** A pull request of a thread: its title, its number and what it still needs. */
export const NdLinkedPullRequestRow = memo(function NdLinkedPullRequestRow(props: {
  readonly line: PullRequestListLine;
  readonly openPullRequest: (url: string) => Promise<boolean>;
  readonly actions: LinkedPullRequestActions;
}) {
  const gt = useGT();
  const { actions, line } = props;
  const { link, depth, stack } = line;
  const pr = useLinkedPullRequest(line, props.openPullRequest);
  const { snapshot } = pr;
  const drawn =
    snapshot === null
      ? { icon: PullRequestGlyph.pullRequest, tint: "accent-nd-muted" }
      : pullRequestIcon(snapshot);
  const checks =
    pr.checks === null
      ? null
      : snapshot?.checksState === "passing"
        ? gt`Checks passing`
        : snapshot?.checksState === "failing"
          ? gt`Checks failing`
          : gt`Checks running`;
  const said = [
    `#${link.number}`,
    pr.status?.label,
    pr.conflict?.label,
    checks,
    pr.review?.accessibleLabel,
    stack
      ? gt`${plural(
          { size: stack.size },
          {
            one: part`stack of ${{ size: stack.size }}`,
            other: part`stack of ${{ size: stack.size }}`,
          },
        )}`
      : null,
    pr.watching ? gt`watching` : null,
    link.repository,
  ].filter(Boolean);
  return (
    <Menu
      shouldOpenOnLongPress
      title={`#${link.number} · ${link.repository}`}
      actions={actions.menuActions(link)}
      onPressAction={({ nativeEvent }) => actions.onMenuAction(link, nativeEvent.event)}
    >
      <View style={{ paddingLeft: Math.min(depth, 3) * 16 }}>
        <NdRow
          icon={drawn.icon}
          iconColorClassName={drawn.tint}
          title={snapshot?.title ?? gt`Waiting for host state`}
          subtitle={said.join(" · ")}
          trailing={
            pr.additions + pr.deletions > 0 ? (
              <LineCounts additions={pr.additions} deletions={pr.deletions} />
            ) : undefined
          }
          accessibilityLabel={pr.accessibilityLabel}
          onPress={pr.open}
        />
      </View>
    </Menu>
  );
});

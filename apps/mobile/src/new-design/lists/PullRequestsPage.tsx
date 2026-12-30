import {
  pullRequestGroupLines,
  pullRequestMissing,
  pullRequestPageGroup,
  type LinkedBot,
  type PullRequestPageGroup,
} from "@yunoo/client-runtime/list-groups";
import { threadPullRequestKeyOf } from "@yunoo/client-runtime/thread-pull-requests";
import { useGT } from "gt-react-native";
import { memo, useMemo } from "react";

import { RelativeTime } from "../../components/RelativeTime";
import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";
import {
  scopedPullRequestListKey,
  type EnvironmentPullRequestListEntry,
} from "../../features/pull-requests/pullRequestList";
import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import type { PullRequestListView } from "../../features/pull-requests/PullRequestsScreen";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { WhoFace } from "./IssueParts";
import { ListNotice, PagedList } from "./PagedList";
import { useLinkedBots } from "./useLinkedBots";

type Entry = EnvironmentPullRequestListEntry;

const PULL_REQUEST_ICON = {
  open: { icon: PullRequestGlyph.pullRequest, tint: "accent-nd-positive" },
  draft: { icon: PullRequestGlyph.draft, tint: "accent-nd-faint" },
  merged: { icon: PullRequestGlyph.merged, tint: "accent-nd-merged" },
  closed: { icon: PullRequestGlyph.closed, tint: "accent-nd-negative" },
} as const satisfies Record<string, { icon: AppSymbolName; tint: string }>;

export const pullRequestIcon = (entry: Pick<Entry, "state" | "isDraft">) =>
  PULL_REQUEST_ICON[entry.isDraft && entry.state === "open" ? "draft" : entry.state];

/** What an open pull request still needs, in a few words. */
function useMissingLabel() {
  const gt = useGT();
  return (entry: Entry): string | null => {
    switch (pullRequestMissing(entry)) {
      case "draft":
        return gt({ context: "pull request state" })`Draft`;
      case "conflicts":
        return gt`Conflicts with ${{ branch: entry.baseBranch }}`;
      case "checksFailed":
        return gt`Checks failing`;
      case "checksRunning":
        return gt`Checks running`;
      case "changesRequested":
        return gt`Changes requested`;
      case "reviewNeeded":
        return entry.viewerReviewRequested ? gt`Your review requested` : gt`Review required`;
      case "ready":
        return gt({ context: "pull request that can be merged" })`Ready`;
      case null:
        return entry.state === "open" && entry.viewerReviewRequested
          ? gt`Your review requested`
          : null;
    }
  };
}

const PullRequestRow = memo(function PullRequestRow(props: {
  readonly item: Entry;
  readonly linked: LinkedBot | undefined;
  readonly busy: boolean;
  readonly onSelect: (item: Entry) => void;
  readonly getActions: (item: Entry) => MenuProps["actions"];
  readonly onAction: (item: Entry, action: string) => void;
}) {
  const gt = useGT();
  const { item, linked } = props;
  const missing = useMissingLabel()(item);
  const { icon, tint } = pullRequestIcon(item);
  const state =
    item.state === "merged"
      ? gt({ context: "pull request state" })`Merged`
      : item.state === "closed"
        ? gt({ context: "pull request state" })`Closed`
        : missing;
  return (
    <Menu
      shouldOpenOnLongPress
      title={`#${item.number} · ${item.repository}`}
      actions={props.getActions(item)}
      onPressAction={({ nativeEvent }) => props.onAction(item, nativeEvent.event)}
    >
      <NdRow
        icon={icon}
        iconColorClassName={tint}
        title={item.title}
        subtitle={
          <NdText size="secondary" className="mt-px text-nd-muted">
            {missing ?? <RelativeTime timestamp={item.updatedAt} />}
          </NdText>
        }
        trailing={<WhoFace linked={linked} actor={item.author} />}
        disabled={props.busy}
        accessibilityLabel={[
          `#${item.number}`,
          item.title,
          item.repository,
          ...(state === null ? [] : [state]),
          linked?.bot.name ?? item.author?.login ?? gt`unknown author`,
          ...item.labels.map((label) => label.name),
        ].join(", ")}
        onPress={() => props.onSelect(item)}
      />
    </Menu>
  );
});

/** The pull requests, those that wait for the owner first. */
export function PullRequestsPageList(props: { readonly view: PullRequestListView }) {
  const gt = useGT();
  const { view } = props;
  const { pullRequests: linked } = useLinkedBots();
  const { busyKey } = view;
  const drawnWith = useMemo(() => ({ linked, busyKey }), [linked, busyKey]);
  const titles: Record<PullRequestPageGroup, string> = {
    waiting: gt({ context: "group of pull requests" })`Waiting for you`,
    inProgress: gt({ context: "group of pull requests" })`In progress`,
    merged: gt({ context: "group of pull requests" })`Merged`,
    closed: gt({ context: "group of pull requests" })`Closed`,
  };
  return (
    <PagedList
      view={view}
      lines={pullRequestGroupLines(view.entries, (entry) =>
        pullRequestPageGroup(entry, view.viewers[`${entry.environmentId} ${entry.host}`]),
      )}
      extraData={drawnWith}
      itemKey={scopedPullRequestListKey}
      groupTitle={(group) => titles[group]}
      more={gt`Load more pull requests`}
      keepPosition
      notices={view.notices.map((notice) => (
        <ListNotice key={notice.key}>{notice.message}</ListNotice>
      ))}
      renderItem={(item) => (
        <PullRequestRow
          item={item}
          linked={linked.get(threadPullRequestKeyOf(item))}
          busy={busyKey === scopedPullRequestListKey(item)}
          onSelect={view.onSelect}
          getActions={view.actions}
          onAction={view.onAction}
        />
      )}
    />
  );
}

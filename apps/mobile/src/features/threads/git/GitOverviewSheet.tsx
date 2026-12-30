import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, select } from "gt-react-native";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";

import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../../components/ui/AppBar";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { groupedListInsets } from "../../../components/ui/listMetrics";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SheetPane } from "../../../components/ui/SheetPane";
import { AppText as Text } from "../../../components/ui/AppText";
import { menuItemIconName } from "./gitSheetComponents";
import { ThreadRepositoryRows } from "./ThreadRepositoryRows";
import { LinkedPullRequestRow, linkedPullRequestKey } from "../LinkedPullRequestList";
import { useClosesOnBlankLink, useGitOverview, type GitOverviewParams } from "./useGitOverview";

type GitOverviewSheetProps = StaticScreenProps<GitOverviewParams> & {
  readonly presentation?: "sheet" | "inspector";
};

export function GitOverviewSheet(props: GitOverviewSheetProps) {
  return useClosesOnBlankLink(props.route.params) ? null : <GitOverviewSheetContent {...props} />;
}

function GitOverviewSheetContent(props: GitOverviewSheetProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const presentation = props.presentation ?? "sheet";
  const isInspector = presentation === "inspector";
  const git = useGitOverview(props.route.params, presentation);

  const content = (
    <NativeScrollView
      nestedScrollEnabled
      alwaysBounceVertical
      className="flex-1 bg-screen"
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        ...groupedListInsets(isInspector),
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 18) + 18,
      }}
      refreshControl={<RefreshControl refreshing={git.isRefreshing} onRefresh={git.refresh} />}
    >
      {git.linkedPrLines.length > 0 ? (
        <ListSection
          title={gt`${select(
            { term: git.linkedPrTerm },
            {
              mr: "Linked merge requests",
              cr: "Linked change requests",
              other: "Linked pull requests",
            },
          )}`}
        >
          {git.linkedPrLines.map((line, index) => (
            <LinkedPullRequestRow
              key={linkedPullRequestKey(line)}
              line={line}
              separator={index < git.linkedPrLines.length - 1}
              surfaceClassName="text-grouped-card"
              openPullRequest={git.openPullRequest}
              actions={git.linkedPrActions}
            />
          ))}
        </ListSection>
      ) : null}

      {git.actions.length > 0 || git.pull !== null ? (
        <ListSection>
          {git.actions.map((action) => (
            <ListRow
              key={action.key}
              icon={menuItemIconName(action.icon)}
              label={action.label}
              description={action.description}
              disabled={action.disabled}
              onPress={action.onPress}
            />
          ))}
          {git.pull !== null ? (
            <ListRow icon="arrow.down.circle" label={gt`Pull latest`} {...git.pull} />
          ) : null}
        </ListSection>
      ) : null}

      {git.repositories !== null ? <ThreadRepositoryRows {...git.repositories} /> : null}

      {git.threadRows !== null || git.unpin !== null ? (
        <ListSection>
          {git.threadRows !== null ? (
            <>
              <ListRow icon="text.bubble" label={gt`Review changes`} {...git.threadRows.review} />
              <ListRow
                icon="point.topleft.down.curvedto.point.bottomright.up"
                label={gt`Branches & worktrees`}
                {...git.threadRows.branches}
              />
              {git.linkedPrActions.canLink ? (
                <ListRow
                  icon="link"
                  label={gt`${select(
                    { term: git.linkedPrTerm },
                    {
                      mr: "Link merge request",
                      cr: "Link change request",
                      other: "Link pull request",
                    },
                  )}`}
                  description={gt`${select(
                    { term: git.linkedPrTerm },
                    {
                      mr: "Attach a merge request by URL or number",
                      cr: "Attach a change request by URL or number",
                      other: "Attach a pull request by URL or number",
                    },
                  )}`}
                  onPress={git.linkedPrActions.promptLink}
                />
              ) : null}
            </>
          ) : git.unpin !== null ? (
            <ListRow
              icon="pin.slash"
              label={gt`Remove from this thread`}
              description={gt`The repository stays tracked by the project`}
              {...git.unpin}
            />
          ) : null}
        </ListSection>
      ) : null}

      {git.worktreePath ? (
        <ListSection title={gt`Worktree`}>
          <Text selectable textRole="footnote" className="p-4 text-foreground-muted">
            {git.worktreePath}
          </Text>
        </ListSection>
      ) : null}
    </NativeScrollView>
  );

  const refresh = {
    accessibilityLabel: gt`Refresh repository status`,
    disabled: git.refreshDisabled,
    onPress: git.refresh,
  };

  return (
    <SheetPane surface={isInspector ? "screen" : "sheet"}>
      <AppBar
        title={git.title}
        subtitle={git.summary}
        hideBottomBorder={!isInspector}
        onClose={isInspector ? undefined : () => navigation.goBack()}
        refresh={refresh}
      />
      <ScreenContent insetHorizontal={isInspector ? true : undefined}>{content}</ScreenContent>
    </SheetPane>
  );
}

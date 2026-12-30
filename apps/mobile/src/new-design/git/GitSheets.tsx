import { useNavigation } from "@react-navigation/native";
import { formatDiffCount } from "@yunoo/client-runtime/diff-count";
import { select, useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { linkedPullRequestKey } from "../../features/threads/LinkedPullRequestList";
import { useGitBranches } from "../../features/threads/git/useGitBranches";
import {
  useGitCommitForm,
  type GitCommitParams,
} from "../../features/threads/git/useGitCommitForm";
import { useGitConfirm, type GitConfirmParams } from "../../features/threads/git/useGitConfirm";
import {
  useClosesOnBlankLink,
  useGitOverview,
  type GitOverviewParams,
} from "../../features/threads/git/useGitOverview";
import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdIconButton } from "../NdHeader";
import { NdIcon } from "../NdIcon";
import { NdPill } from "../NdPill";
import { NdRow, NdRowIcon, NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { LineCounts } from "../review/CodeFile";
import { NdLinkedPullRequestRow } from "./LinkedPullRequestRow";
import { NdField, NdFormSheet, NdRouteSheet, SheetNote } from "./NdRouteSheet";
import { RepositoryRows } from "./RepositoryRows";

const ACTION_ICON = {
  commit: "checkmark",
  push: "arrow.up",
  pr: PullRequestGlyph.pullRequest,
} as const satisfies Record<string, AppSymbolName>;

export function NdGitOverviewSheet(props: { readonly params: GitOverviewParams }) {
  return useClosesOnBlankLink(props.params) ? null : <GitOverview params={props.params} />;
}

/** The branch of a thread, and everything that can be done with it. */
function GitOverview(props: { readonly params: GitOverviewParams }) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const git = useGitOverview(props.params, "sheet");
  const { linkedPrActions, linkedPrTerm: term, pull, threadRows, unpin } = git;
  return (
    <NdRouteSheet
      title={git.title}
      subtitle={git.summary}
      trailing={
        <NdIconButton
          icon="arrow.clockwise"
          label={gt`Refresh repository status`}
          disabled={git.refreshDisabled}
          onPress={git.refresh}
        />
      }
      onClose={() => navigation.goBack()}
    >
      <NativeScrollView
        nestedScrollEnabled
        alwaysBounceVertical
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        refreshControl={<RefreshControl refreshing={git.isRefreshing} onRefresh={git.refresh} />}
      >
        {git.linkedPrLines.length === 0 ? null : (
          <>
            <NdSectionTitle first>
              {gt`${select(
                { term },
                {
                  mr: "Linked merge requests",
                  cr: "Linked change requests",
                  other: "Linked pull requests",
                },
              )}`}
            </NdSectionTitle>
            {git.linkedPrLines.map((line) => (
              <NdLinkedPullRequestRow
                key={linkedPullRequestKey(line)}
                line={line}
                openPullRequest={git.openPullRequest}
                actions={linkedPrActions}
              />
            ))}
            <View style={{ height: 14 }} />
          </>
        )}
        {git.actions.map((action) => (
          <NdRow
            key={action.key}
            icon={ACTION_ICON[action.icon]}
            title={action.label}
            subtitle={action.description}
            disabled={action.disabled}
            onPress={action.onPress}
          />
        ))}
        {pull === null ? null : (
          <NdRow
            icon="arrow.down"
            title={gt`Pull latest`}
            subtitle={pull.description}
            disabled={pull.disabled}
            onPress={pull.onPress}
          />
        )}
        {git.repositories === null ? null : <RepositoryRows {...git.repositories} />}
        {threadRows === null ? null : (
          <>
            <NdSectionTitle>{gt`The thread`}</NdSectionTitle>
            <NdRow
              icon="file.diff"
              title={gt`Review changes`}
              subtitle={threadRows.review.description}
              disabled={threadRows.review.disabled}
              chevron
              onPress={threadRows.review.onPress}
            />
            <NdRow
              icon="arrow.triangle.branch"
              title={gt`Branches & worktrees`}
              subtitle={threadRows.branches.description}
              disabled={threadRows.branches.disabled}
              chevron
              onPress={threadRows.branches.onPress}
            />
            {linkedPrActions.canLink ? (
              <NdRow
                icon="link"
                title={gt`${select(
                  { term },
                  {
                    mr: "Link merge request",
                    cr: "Link change request",
                    other: "Link pull request",
                  },
                )}`}
                subtitle={gt`${select(
                  { term },
                  {
                    mr: "Attach a merge request by URL or number",
                    cr: "Attach a change request by URL or number",
                    other: "Attach a pull request by URL or number",
                  },
                )}`}
                onPress={linkedPrActions.promptLink}
              />
            ) : null}
          </>
        )}
        {unpin === null ? null : (
          <NdRow
            icon="pin.slash"
            title={gt`Remove from this thread`}
            subtitle={gt`The repository stays tracked by the project`}
            disabled={unpin.disabled}
            onPress={unpin.onPress}
          />
        )}
        {git.worktreePath ? (
          <>
            <NdSectionTitle>{gt`Worktree`}</NdSectionTitle>
            <SheetNote selectable>{git.worktreePath}</SheetNote>
          </>
        ) : null}
      </NativeScrollView>
    </NdRouteSheet>
  );
}

/** What a commit takes and says. */
export function NdGitCommitSheet(props: { readonly params: GitCommitParams }) {
  const gt = useGT();
  const navigation = useNavigation();
  const form = useGitCommitForm(props.params);
  const { allFiles, filesError, hasCurrentFiles } = form;
  return (
    <NdFormSheet
      title={gt`Commit changes`}
      subtitle={form.subtitle}
      closeLabel={gt`Cancel commit`}
      onClose={() => navigation.goBack()}
      footer={
        <>
          <NdPill
            label={gt`Commit on a new branch`}
            disabled={!form.canCommitOnNewBranch}
            onPress={() => void form.runCommitAction(true)}
          />
          <NdPill
            strong
            label={gt`Commit changes`}
            disabled={!form.canCommit}
            onPress={() => void form.runCommitAction(false)}
          />
        </>
      }
    >
      {form.isDefaultRef ? (
        <SheetNote>
          {gt`You’re on the default branch. You can create a new branch when committing.`}
        </SheetNote>
      ) : null}
      <View style={{ paddingHorizontal: ND.bubbleGutter, paddingTop: 4 }}>
        <NdField
          multiline
          accessibilityLabel={gt`Commit message`}
          placeholder={gt`Describe your changes…`}
          value={form.commitMessage}
          onChangeText={form.setCommitMessage}
        />
      </View>
      <SheetNote>{gt`Leave empty to generate a message automatically.`}</SheetNote>
      <NdSectionTitle>{gt`Changed files`}</NdSectionTitle>
      {allFiles.length === 0 ? null : (
        <NdRow
          title={
            form.allSelected
              ? gt`Deselect all`
              : gt({ context: "selects every changed file to commit" })`Select all`
          }
          subtitle={gt`${{ selected: form.selectedCount }} of ${{ total: allFiles.length }} selected · +${{ insertions: formatDiffCount(form.selectedInsertions) }} −${{ deletions: formatDiffCount(form.selectedDeletions) }}`}
          leading={<Tick on={form.allSelected} />}
          onPress={form.toggleAll}
        />
      )}
      {form.isFilesLoading ? (
        <AppActivityIndicator className="my-6" colorClassName="accent-nd-muted" />
      ) : filesError !== null ? (
        <View style={{ gap: 12, paddingHorizontal: ND.bubbleGutter, paddingVertical: 8 }}>
          <NdText accessibilityRole="alert" size="secondary" className="text-nd-negative">
            {filesError}
          </NdText>
          <NdPill label={gt`Try again`} onPress={form.retryFiles} />
        </View>
      ) : !hasCurrentFiles || allFiles.length === 0 ? (
        <SheetNote>{gt`No changed files to commit.`}</SheetNote>
      ) : (
        allFiles.map((file) => {
          const slash = file.path.lastIndexOf("/");
          const included = form.isIncluded(file.path);
          return (
            <NdRow
              key={file.path}
              leading={<Tick on={included} />}
              title={file.path.slice(slash + 1)}
              subtitle={slash > 0 ? file.path.slice(0, slash) : undefined}
              trailing={<LineCounts additions={file.insertions} deletions={file.deletions} />}
              checked={included}
              accessibilityLabel={file.path}
              onPress={() => form.toggleFile(file.path)}
            />
          );
        })
      )}
    </NdFormSheet>
  );
}

function Tick(props: { readonly on: boolean }) {
  return (
    <NdRowIcon>
      <View
        className={cn(
          "items-center justify-center rounded-full",
          props.on ? "bg-nd-strong" : "border border-nd-faint",
        )}
        style={{ width: 22, height: 22 }}
      >
        {props.on ? (
          <NdIcon name="checkmark" size={14} tintColorClassName="accent-nd-strong-text" />
        ) : null}
      </View>
    </NdRowIcon>
  );
}

/** Makes a branch or a worktree, or checks out a branch that exists. */
export function NdGitBranchesSheet() {
  const gt = useGT();
  const navigation = useNavigation();
  const git = useGitBranches();
  const group = { gap: 10, paddingHorizontal: ND.bubbleGutter };
  return (
    <NdFormSheet title={gt`Branches & worktrees`} onClose={() => navigation.goBack()}>
      <NdSectionTitle first>{gt`New branch`}</NdSectionTitle>
      <View style={group}>
        <NdField
          value={git.newBranchName}
          onChangeText={git.setNewBranchName}
          placeholder="feature/mobile-polish"
          accessibilityLabel={gt`New branch name`}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <NdPill
          strong
          label={gt`Create & checkout`}
          disabled={!git.canCreateBranch}
          onPress={git.createBranch}
        />
      </View>
      <NdSectionTitle>{gt`New worktree`}</NdSectionTitle>
      <View style={group}>
        <FieldLabel>{gt`Base branch`}</FieldLabel>
        <NdField
          value={git.worktreeBaseBranch}
          onChangeText={git.setWorktreeBaseBranch}
          placeholder="main"
          accessibilityLabel={gt`Worktree base branch`}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <FieldLabel>{gt`New branch`}</FieldLabel>
        <NdField
          value={git.worktreeBranchName}
          onChangeText={git.setWorktreeBranchName}
          placeholder="feature/mobile-thread"
          accessibilityLabel={gt`Worktree branch name`}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <NdPill
          strong
          label={gt`Create worktree`}
          disabled={!git.canCreateWorktree}
          onPress={git.createWorktree}
        />
      </View>
      <NdSectionTitle>{gt`Existing branches`}</NdSectionTitle>
      {git.branches.map((branch) => (
        <NdRow
          key={branch.name}
          icon="arrow.triangle.branch"
          title={branch.name}
          subtitle={branch.description}
          selected={branch.current}
          trailing={branch.current ? <NdIcon name="checkmark" /> : undefined}
          disabled={branch.disabled}
          onPress={branch.checkout}
        />
      ))}
      {git.emptyNote === undefined ? null : <SheetNote>{git.emptyNote}</SheetNote>}
      {git.hasMore ? (
        <View style={{ paddingHorizontal: ND.bubbleGutter, paddingTop: 10 }}>
          <NdPill label={gt`Load more`} busy={git.isLoadingMore} onPress={git.loadMore} />
        </View>
      ) : null}
    </NdFormSheet>
  );
}

function FieldLabel(props: { readonly children: string }) {
  return (
    // The field says it too, so a screen reader hears it once.
    <NdText
      size="caption"
      className="text-nd-muted"
      style={{ paddingHorizontal: ND.gutter - ND.bubbleGutter }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {props.children}
    </NdText>
  );
}

/** Asks before something reaches the default branch. */
export function NdGitConfirmSheet(props: { readonly params: GitConfirmParams }) {
  const gt = useGT();
  const navigation = useNavigation();
  const confirm = useGitConfirm(props.params);
  const { copy } = confirm;
  return (
    <NdFormSheet
      title={copy?.title ?? gt`Run action on default branch?`}
      onClose={() => navigation.goBack()}
      footer={
        <>
          <NdPill
            label={copy?.continueLabel ?? gt`Continue`}
            disabled={!confirm.canContinue}
            onPress={() => void confirm.continuePendingAction()}
          />
          <NdPill
            strong
            label={gt`Feature branch & continue`}
            disabled={!confirm.canMoveToFeatureBranch}
            onPress={() => void confirm.movePendingActionToFeatureBranch()}
          />
        </>
      }
    >
      <NdText className="text-nd-muted" style={{ paddingHorizontal: ND.gutter, paddingTop: 4 }}>
        {copy?.description ?? gt`Choose how to continue.`}
      </NdText>
    </NdFormSheet>
  );
}

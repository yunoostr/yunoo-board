import { useNavigation } from "@react-navigation/native";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import type { PullRequestDetail } from "@yunoo/contracts";
import { select, useGT, useMessages } from "gt-react-native";

import type { AppBarMenu } from "../../components/ui/AppBar";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import {
  canPerformPullRequestAction,
  openOnProviderLabel,
  PR_ACTION_ICONS,
  pullRequestActionLabel,
} from "./pullRequestActions";
import { copyPullRequestLink, sharePullRequestLink } from "./pullRequestLink";
import { usePullRequestAction } from "./usePullRequestAction";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { usePullRequestDescription } from "./usePullRequestDescription";
import type { PullRequestParams } from "./usePullRequestDiff";
import { usePullRequestMaintainerEdits } from "./usePullRequestMaintainerEdits";
import { usePullRequestPermissions } from "./usePullRequestPermissions";

/** Everything the menu of a pull request offers, and what those actions share with its page. */
export function usePullRequestMenu(params: PullRequestParams, pr: PullRequestDetail | null) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const connected = usePullRequestConnected(params.environmentId);
  const identity = pr ?? params.initialSummary;
  const terminology = sourceControlClients.get(identity?.provider).changeRequest;
  const permissions = usePullRequestPermissions(params, pr);
  const description = usePullRequestDescription(params, pr, permissions.canEditChangeRequest);
  const action = usePullRequestAction(params, pr);
  const maintainerEdits = usePullRequestMaintainerEdits(
    params,
    pr,
    permissions.canEditMaintainerEdits,
  );
  const showsDeleteBranch = pr !== null && canPerformPullRequestAction(pr, "delete-branch");
  const stateAction = action.available("close")
    ? "close"
    : action.available("reopen")
      ? "reopen"
      : null;
  const runStateAction = () =>
    stateAction === "close" ? action.confirmClose() : void action.perform("reopen");
  const confirmDeleteBranch = () =>
    pr &&
    action.confirm(
      "delete-branch",
      pullRequestActionLabel("delete-branch", terminology, messages),
      gt`Delete ${{ branch: pr.headBranch }} from ${{ repository: pr.headRepositoryNameWithOwner ?? pr.repository }}? Local branches and worktrees are not changed.`,
    );
  const menu: AppBarMenu = {
    title: gt`${select(
      { term: changeRequestTermKind(terminology) },
      {
        mr: "Merge request",
        cr: "Change request",
        other: "Pull request",
      },
    )} actions`,
    icon: "ellipsis",
    items: [
      ...(permissions.verdicts.length
        ? [
            {
              id: "submit-review",
              title: gt`Submit review`,
              icon: "text.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", {
                  ...params,
                  mode: "review",
                  reviewedHeadSha: pr?.headSha,
                }),
            },
          ]
        : []),
      ...(permissions.canComment
        ? [
            {
              id: "add-comment",
              title: gt`Add comment`,
              icon: "plus.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", { ...params, mode: "comment" }),
            },
          ]
        : []),
      ...(permissions.canEditChangeRequest
        ? [
            {
              id: "edit-title",
              title: gt`Edit title`,
              icon: "pencil",
              onPress: () => navigation.navigate("PullRequestEdit", { ...params, field: "title" }),
            },
            {
              id: "edit-description",
              title: gt`Edit description`,
              icon: "doc.text",
              disabled: description.pending,
              subtitle: description.pending ? gt`Saving…` : undefined,
              onPress: () => navigation.navigate("PullRequestEdit", { ...params, field: "body" }),
            },
          ]
        : []),
      ...(maintainerEdits.visible
        ? [
            {
              id: "maintainer-edits",
              title: gt`Allow edits from maintainers`,
              icon: "pencil",
              selected: maintainerEdits.value,
              disabled: maintainerEdits.saving,
              subtitle: maintainerEdits.subtitle,
              onPress: maintainerEdits.toggle,
            },
          ]
        : []),
      ...(identity
        ? [
            {
              id: "open-on-provider",
              title: openOnProviderLabel(identity.provider, messages),
              icon: "arrow.up.right",
              onPress: () => void tryOpenExternalUrl(identity.url, "pull-request"),
            },
            {
              id: "copy-link",
              title: gt`Copy link`,
              icon: "link",
              onPress: () => copyPullRequestLink(identity),
            },
            {
              id: "share",
              title: gt`Share…`,
              icon: "square.and.arrow.up",
              onPress: () => sharePullRequestLink(identity),
            },
          ]
        : []),
      ...(stateAction
        ? [
            {
              id: "state",
              title: pullRequestActionLabel(stateAction, terminology, messages),
              icon: PR_ACTION_ICONS[stateAction],
              destructive: stateAction === "close",
              onPress: runStateAction,
            },
          ]
        : []),
      ...(showsDeleteBranch
        ? [
            {
              id: "delete-branch",
              title: pullRequestActionLabel("delete-branch", terminology, messages),
              icon: PR_ACTION_ICONS["delete-branch"],
              destructive: true,
              disabled: !action.available("delete-branch"),
              subtitle: action.busy
                ? gt`Deleting…`
                : connected
                  ? pr.headBranch
                  : gt`Reconnect to delete this branch.`,
              onPress: confirmDeleteBranch,
            },
          ]
        : []),
    ],
  };
  return { menu, permissions, description, action };
}

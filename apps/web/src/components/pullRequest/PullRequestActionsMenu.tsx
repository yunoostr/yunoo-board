import { useAtomValue } from "@effect/atom-react";
import {
  canEditPullRequestMaintainerEdits,
  maintainerEditsChoiceInForce,
  type MaintainerEditsChoice,
} from "@yunoo/client-runtime/pull-request-editing";
import type { ChangeRequestTerminology } from "@yunoo/client-runtime/source-control-clients";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type {
  EnvironmentId,
  PullRequestAction,
  PullRequestChecksState,
  PullRequestDetail,
  PullRequestMergeMethod,
  PullRequestRef,
  PullRequestUpdateMethod,
  ScopedThreadRef,
} from "@yunoo/contracts";
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  CopyIcon,
  GitBranchIcon,
  HammerIcon,
  LinkIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  ScrollTextIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { Select, msg, T, useGT, useMessages, select } from "gt-react";
import { useId, useState } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";

import { shortcutLabelForCommand } from "~/keybindings";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useReviewRowWithout } from "../new-design/review/reviewRowFit";
import { useHideTestFiles } from "../diffs/useHideTestFiles";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { toastManager } from "../ui/toast";
import { ActOnEnvironmentPicker, type PerformPullRequestAction } from "./PullRequestDetailActions";
import {
  PULL_REQUEST_MERGE_METHOD_LABELS,
  pullRequestActionMenuHasGroup,
  readableFailure,
} from "./pullRequestDetail.logic";
import { PullRequestGlyph } from "./pullRequestIcons";
import type { PickableEnvironment } from "./pullRequestProjectAssignment.logic";
import { pullRequestChecksStatePresentation } from "./pullRequestPresentation";
import { PullRequestThreadLinks } from "./PullRequestThreadLinks";
import { useInlineActionConfirm } from "./useInlineActionConfirm";

import { changeRequestTermKind } from "./changeRequestTerm";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ReviewMenu {
  /** Null where the host takes no reviewers from here. */
  readonly onChooseReviewers: (() => void) | null;
  /** Null outside a stack. */
  readonly onSeeStack: (() => void) | null;
  readonly onRetryStack: (() => void) | null;
  /** Null where the reader can say nothing. */
  readonly opinion: { readonly label: string; readonly onGive: () => void } | null;
  readonly checks: {
    readonly state: PullRequestChecksState;
    readonly label: string | null;
    readonly onSee: () => void;
  } | null;
  readonly baseBranch: string;
  /** Empty while the branch is up to date. */
  readonly updateMethods: ReadonlyArray<PullRequestUpdateMethod>;
}

/** Everything else the reader can do with the pull request, behind the header's overflow button. */
export function PullRequestActionsMenu({
  environmentId,
  reference,
  pullRequestKey,
  detail,
  observedAt,
  terminology,
  threadRef,
  linkThreadRef,
  onThreadPickerOpenChange,
  refreshing,
  refreshFromHost,
  handoff,
  attachesToComposer,
  askAboutPullRequest,
  explainPullRequest,
  canFixFindings,
  startFixFindings,
  handoffLabels,
  canWriteGuide,
  guideRunning,
  guideWritten,
  writeGuide,
  pickableEnvironments,
  actingEnvironmentId,
  onActingEnvironmentChange,
  can,
  autoMergeArmed,
  showsDraftToggle,
  showsMergeNow,
  showsAutoMerge,
  showsMergeMethods,
  allowedMergeMethods,
  selectedMergeMethod,
  onSelectMergeMethod,
  showsDeleteBranch,
  environmentConnected,
  canWriteSourceControl,
  onMaintainerEditsSaved,
  confirmDeleteBranch,
  pendingAction,
  perform,
  openOnHostText,
  copyReference,
  review = null,
}: {
  /** The new design: the menu starts with what a reviewer does most, the rest is one step in. */
  review?: ReviewMenu | null;
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  pullRequestKey: string;
  detail: Pick<
    PullRequestDetail,
    | "url"
    | "state"
    | "isDraft"
    | "headBranch"
    | "capabilities"
    | "viewerPermissions"
    | "maintainerCanModify"
  >;
  /** When the detail was last read; the detail itself keeps its older stamp across refreshes. */
  observedAt: number | undefined;
  terminology: ChangeRequestTerminology;
  threadRef: ScopedThreadRef | null;
  linkThreadRef: ScopedThreadRef | null;
  onThreadPickerOpenChange: (open: boolean) => void;
  refreshing: boolean;
  refreshFromHost: () => Promise<void>;
  handoff: string | null;
  attachesToComposer: boolean;
  askAboutPullRequest: () => void;
  explainPullRequest: () => void;
  canFixFindings: boolean;
  startFixFindings: () => void;
  handoffLabels: { readonly fixFindings: string };
  canWriteGuide: boolean;
  guideRunning: boolean;
  guideWritten: boolean;
  writeGuide: () => void;
  pickableEnvironments: ReadonlyArray<PickableEnvironment>;
  actingEnvironmentId: EnvironmentId;
  onActingEnvironmentChange: (environmentId: EnvironmentId) => void;
  can: (action: PullRequestAction) => boolean;
  autoMergeArmed: boolean;
  showsDraftToggle: boolean;
  showsMergeNow: boolean;
  showsAutoMerge: boolean;
  showsMergeMethods: boolean;
  allowedMergeMethods: ReadonlyArray<PullRequestMergeMethod>;
  selectedMergeMethod: PullRequestMergeMethod;
  onSelectMergeMethod: (method: PullRequestMergeMethod) => void;
  showsDeleteBranch: boolean;
  environmentConnected: boolean;
  canWriteSourceControl: boolean;
  onMaintainerEditsSaved: () => void;
  confirmDeleteBranch: () => Promise<void>;
  pendingAction: PullRequestAction | null;
  perform: PerformPullRequestAction;
  openOnHostText: string;
  copyReference: (value: string, failureTitle: string) => void;
}) {
  const gt = useGT();
  const openLink = useOpenLink(threadRef);
  const resolve = useMessages();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const diffLayout = useClientSettings((settings) => settings.diffLayout);
  const [hideTestFiles, setHideTestFiles] = useHideTestFiles();
  const inlineConfirm = useInlineActionConfirm(pullRequestKey);
  const actionPending = pendingAction !== null;
  const maintainerEditsHintId = useId();
  const updatePullRequest = useAtomCommand(pullRequestEnvironment.update, {
    reportFailure: false,
  });
  const [maintainerEditsChoice, setMaintainerEditsChoice] = useState<MaintainerEditsChoice | null>(
    null,
  );
  const [maintainerEditsSaving, setMaintainerEditsSaving] = useState(false);
  const maintainerEditsChoiceKept = maintainerEditsChoiceInForce(
    maintainerEditsChoice,
    pullRequestKey,
    observedAt,
    maintainerEditsSaving,
  );
  if (maintainerEditsChoiceKept !== maintainerEditsChoice) {
    setMaintainerEditsChoice(maintainerEditsChoiceKept);
  }
  const maintainerCanModify = maintainerEditsChoiceKept?.value ?? detail.maintainerCanModify;
  const canSaveMaintainerEdits =
    canWriteSourceControl && environmentConnected && !maintainerEditsSaving;
  const saveMaintainerEdits = async (value: boolean) => {
    if (!canSaveMaintainerEdits) return;
    const previousChoice = maintainerEditsChoice;
    setMaintainerEditsChoice({ key: pullRequestKey, observedAt, value });
    setMaintainerEditsSaving(true);
    const result = await updatePullRequest({
      environmentId,
      input: { ...reference, maintainerCanModify: value },
    });
    setMaintainerEditsSaving(false);
    if (result._tag === "Failure") {
      setMaintainerEditsChoice(previousChoice);
      toastManager.add({
        type: "error",
        title: m(msg("Could not save maintainer access")),
        description: readableFailure(squashAtomCommandFailure(result), m(msg("Try again."))),
      });
      return;
    }
    onMaintainerEditsSaved();
  };
  const threadLinkItem = (
    <PullRequestThreadLinks
      display="menu-item"
      environmentId={environmentId}
      reference={reference}
      url={detail.url}
      threadRef={linkThreadRef}
      onPickerOpenChange={onThreadPickerOpenChange}
    />
  );
  const refreshItem = (
    <MenuItem disabled={refreshing} onClick={() => void refreshFromHost()}>
      <RefreshIcon size="sm" refreshing={refreshing} />
      <T context="verb, menu item">Refresh</T>
    </MenuItem>
  );
  const askItem = (
    <MenuItem disabled={handoff !== null} onClick={askAboutPullRequest}>
      <MessageCircleQuestionIcon className="mt-1 size-3.5 shrink-0 self-start" />
      <span className="flex min-w-0 flex-col">
        <span>
          {handoff === "ask" ? gt`Opening...` : review ? gt`Ask a bot` : gt`Ask a question`}
        </span>
        <span className="text-xs text-muted-foreground">
          {attachesToComposer
            ? gt`Adds the ${select(
                { term: changeRequestTermKind(terminology) },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )} to this thread's composer.`
            : gt`Opens a thread that knows which ${select(
                { term: changeRequestTermKind(terminology) },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )} you mean.`}
        </span>
      </span>
    </MenuItem>
  );
  const explainItem = (
    <MenuItem disabled={handoff !== null} onClick={explainPullRequest}>
      <BookOpenIcon className="mt-1 size-3.5 shrink-0 self-start" />
      <span className="flex min-w-0 flex-col">
        <span>
          {handoff === "explain"
            ? gt`Opening...`
            : gt`Explain this ${select(
                { term: changeRequestTermKind(terminology) },
                {
                  mr: "MR",
                  cr: "change request",
                  other: "PR",
                },
              )}`}
        </span>
        <span className="text-xs text-muted-foreground">
          <T>A walk through the diff and what to read closely.</T>
        </span>
      </span>
    </MenuItem>
  );
  const fixFindingsItem = (
    <MenuItem disabled={handoff !== null || !canFixFindings} onClick={startFixFindings}>
      <HammerIcon className="size-3.5" />
      {handoff === "findings" ? gt`Preparing...` : handoffLabels.fixFindings}
    </MenuItem>
  );
  const guideItem = canWriteGuide ? (
    <MenuItem disabled={guideRunning} onClick={writeGuide}>
      <ScrollTextIcon className="size-3.5" />
      {guideRunning ? gt`Writing guide...` : !guideWritten ? gt`Write guide` : gt`Rewrite guide`}
    </MenuItem>
  ) : null;
  const environmentPicker =
    pickableEnvironments.length > 0 ? (
      <ActOnEnvironmentPicker
        environments={pickableEnvironments}
        value={actingEnvironmentId}
        onChange={onActingEnvironmentChange}
        disabled={handoff !== null}
      />
    ) : null;
  const maintainerEditsItem = canEditPullRequestMaintainerEdits(detail) ? (
    <MenuCheckboxItem
      variant="icon"
      checked={maintainerCanModify === true}
      disabled={!canSaveMaintainerEdits}
      closeOnClick={false}
      aria-label={gt`Allow edits from maintainers`}
      aria-describedby={maintainerEditsHintId}
      onCheckedChange={(value) => void saveMaintainerEdits(value)}
    >
      <span className="flex max-w-xs flex-col gap-0.5">
        <span>
          <T>Allow edits from maintainers</T>
        </span>
        <span id={maintainerEditsHintId} className="text-xs text-muted-foreground">
          <T>
            Maintainers can push to this branch. If your fork has workflows, this can also give
            access to its secrets.
          </T>
        </span>
        {maintainerEditsSaving ? (
          <span role="status" className="text-xs text-muted-foreground">
            <T>Saving…</T>
          </span>
        ) : null}
      </span>
    </MenuCheckboxItem>
  ) : null;
  const draftItem = showsDraftToggle ? (
    <MenuItem
      disabled={actionPending}
      onClick={() => void perform(detail.isDraft ? "ready" : "draft")}
    >
      {detail.isDraft ? (
        <PullRequestGlyph.pullRequest className="size-3.5" />
      ) : (
        <PullRequestGlyph.draft className="size-3.5" />
      )}
      {detail.isDraft ? gt`Ready for review` : gt`Convert to draft`}
    </MenuItem>
  ) : null;
  const mergeNowItem = showsMergeNow ? (
    <MenuItem
      closeOnClick={inlineConfirm.isArmed("merge")}
      aria-label={inlineConfirm.isArmed("merge") ? gt`Confirm merge?` : gt`Merge now`}
      disabled={actionPending}
      {...inlineConfirm.props("merge", () => void perform("merge", selectedMergeMethod))}
    >
      <PullRequestGlyph.merged className="size-3.5" />
      {inlineConfirm.isArmed("merge") ? gt`Confirm merge?` : gt`Merge now`}
    </MenuItem>
  ) : null;
  const enableAutoMergeLabel = review ? gt`Merge once everything is green` : gt`Enable auto-merge`;
  const autoMergeItem =
    autoMergeArmed && can("disable-auto-merge") ? (
      <MenuItem disabled={actionPending} onClick={() => void perform("disable-auto-merge")}>
        <PullRequestGlyph.merged className="size-3.5" />
        <T>Disable auto-merge</T>
      </MenuItem>
    ) : showsAutoMerge ? (
      <MenuItem
        closeOnClick={inlineConfirm.isArmed("enable-auto-merge")}
        aria-label={
          inlineConfirm.isArmed("enable-auto-merge")
            ? gt`Confirm auto-merge?`
            : enableAutoMergeLabel
        }
        disabled={actionPending}
        {...inlineConfirm.props(
          "enable-auto-merge",
          () => void perform("enable-auto-merge", selectedMergeMethod),
        )}
      >
        <PullRequestGlyph.merged className="size-3.5" />
        {inlineConfirm.isArmed("enable-auto-merge")
          ? gt`Confirm auto-merge?`
          : enableAutoMergeLabel}
      </MenuItem>
    ) : null;
  const mergeMethodItems = (
    <MenuRadioGroup
      value={selectedMergeMethod}
      onValueChange={(method) => onSelectMergeMethod(method as PullRequestMergeMethod)}
    >
      {allowedMergeMethods.map((method) => (
        <MenuRadioItem key={method} value={method} disabled={actionPending} closeOnClick>
          <span className="flex min-w-0 items-center gap-2">
            <PullRequestGlyph.merged className="size-3.5" />
            <span>{resolve(PULL_REQUEST_MERGE_METHOD_LABELS[method])}</span>
          </span>
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
  const openOnHostItem = (
    <MenuItem onClick={(event) => void openLink(detail.url, { event }).catch(console.error)}>
      <ArrowUpRightIcon className="size-3.5" />
      {openOnHostText}
    </MenuItem>
  );
  const copyLinkItem = (
    <MenuItem
      onClick={() =>
        copyReference(
          detail.url,
          resolve(
            msg`Failed to copy ${select(
              { term: changeRequestTermKind(terminology) },
              {
                mr: "MR",
                cr: "change request",
                other: "PR",
              },
            )} link`,
          ),
        )
      }
    >
      <LinkIcon className="size-3.5" />
      <T>Copy link</T>
      <MenuShortcut>{shortcutLabelForCommand(keybindings, "thread.copyReference")}</MenuShortcut>
    </MenuItem>
  );
  const copyNumberItem = (
    <MenuItem
      onClick={() =>
        copyReference(
          `#${reference.number}`,
          resolve(
            msg`Failed to copy ${select(
              { term: changeRequestTermKind(terminology) },
              {
                mr: "MR",
                cr: "change request",
                other: "PR",
              },
            )} number`,
          ),
        )
      }
    >
      <CopyIcon className="size-3.5" />
      <T>
        Copy{" "}
        <Select value={changeRequestTermKind(terminology)} mr="MR" cr="change request">
          PR
        </Select>{" "}
        number
      </T>
      <MenuShortcut>{shortcutLabelForCommand(keybindings, "pullRequest.copyNumber")}</MenuShortcut>
    </MenuItem>
  );
  const endingItems =
    detail.state === "open" && can("close") ? (
      <>
        <MenuSeparator />
        <MenuItem
          closeOnClick={inlineConfirm.isArmed("close")}
          aria-label={
            inlineConfirm.isArmed("close")
              ? gt`Confirm close?`
              : gt`Close ${select(
                  { term: changeRequestTermKind(terminology) },
                  {
                    mr: "merge request",
                    cr: "change request",
                    other: "pull request",
                  },
                )}`
          }
          variant="destructive"
          disabled={actionPending}
          {...inlineConfirm.props("close", () => void perform("close"))}
        >
          <PullRequestGlyph.closed className="size-3.5" />
          {inlineConfirm.isArmed("close")
            ? gt`Confirm close?`
            : gt`Close ${select(
                { term: changeRequestTermKind(terminology) },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )}`}
        </MenuItem>
      </>
    ) : detail.state === "closed" && can("reopen") ? (
      <>
        <MenuSeparator />
        <MenuItem disabled={actionPending} onClick={() => void perform("reopen")}>
          <PullRequestGlyph.reopen className="size-3.5" />
          <T>
            Reopen{" "}
            <Select
              value={changeRequestTermKind(terminology)}
              mr="merge request"
              cr="change request"
            >
              pull request
            </Select>
          </T>
        </MenuItem>
      </>
    ) : detail.state === "merged" && can("revert") ? (
      <>
        <MenuSeparator />
        <MenuItem
          closeOnClick={inlineConfirm.isArmed("revert")}
          aria-label={inlineConfirm.isArmed("revert") ? gt`Confirm revert?` : gt`Revert changes`}
          variant={inlineConfirm.isArmed("revert") ? "destructive" : "default"}
          disabled={actionPending}
          {...inlineConfirm.props("revert", () => void perform("revert"))}
        >
          <RotateCcwIcon className="size-3.5" />
          {inlineConfirm.isArmed("revert") ? gt`Confirm revert?` : gt`Revert changes`}
        </MenuItem>
      </>
    ) : null;
  const deleteBranchItem = showsDeleteBranch ? (
    <>
      <MenuSeparator />
      <MenuItem
        variant="destructive"
        disabled={actionPending || !environmentConnected}
        onClick={() => void confirmDeleteBranch()}
      >
        <Trash2Icon className="mt-1 size-3.5 shrink-0 self-start" />
        <span className="flex min-w-0 flex-col">
          <span>
            {pendingAction === "delete-branch" ? gt`Deleting branch...` : gt`Delete branch`}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {environmentConnected ? detail.headBranch : gt`Reconnect to delete this branch`}
          </span>
        </span>
      </MenuItem>
    </>
  ) : null;
  const without = useReviewRowWithout();
  const checksPresentation = review?.checks
    ? pullRequestChecksStatePresentation(review.checks.state, resolve)
    : null;
  // What the row above has no room for.
  const rowItems = review ? (
    <>
      {review.opinion && without.includes("opinion") ? (
        <MenuItem onClick={review.opinion.onGive}>
          <MessageSquareIcon className="size-3.5" />
          {review.opinion.label}
        </MenuItem>
      ) : null}
      {review.checks && checksPresentation && without.includes("checks") ? (
        <MenuItem onClick={review.checks.onSee}>
          <checksPresentation.Icon className={cn("size-3.5", checksPresentation.toneClassName)} />
          {review.checks.label ?? checksPresentation.label}
        </MenuItem>
      ) : null}
      {review.onRetryStack && without.includes("stack") ? (
        <MenuItem onClick={review.onRetryStack}>
          <PullRequestGlyph.stack className="size-3.5" />
          <T>Retry stack lookup</T>
        </MenuItem>
      ) : null}
    </>
  ) : null;
  return (
    <Menu>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <Button
                aria-label={
                  refreshing
                    ? gt`Refreshing ${select(
                        { term: changeRequestTermKind(terminology) },
                        {
                          mr: "merge request",
                          cr: "change request",
                          other: "pull request",
                        },
                      )}`
                    : gt`More ${select(
                        { term: changeRequestTermKind(terminology) },
                        {
                          mr: "merge request",
                          cr: "change request",
                          other: "pull request",
                        },
                      )} actions`
                }
                size="icon-xs"
                variant="ghost-muted"
              />
            }
          >
            {refreshing ? (
              <RefreshIcon refreshing size="md" />
            ) : (
              <MoreHorizontalIcon className="size-4" />
            )}
          </MenuTrigger>
        }
        label={
          refreshing
            ? gt`Refreshing ${select(
                { term: changeRequestTermKind(terminology) },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )}`
            : gt`More ${select(
                { term: changeRequestTermKind(terminology) },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )} actions`
        }
      />
      <MenuPopup align="end" side="bottom">
        {review ? (
          <>
            {rowItems}
            {askItem}
            {review.onChooseReviewers ? (
              <MenuItem onClick={review.onChooseReviewers}>
                <UsersIcon className="size-3.5" />
                <T>Choose who reviews</T>
              </MenuItem>
            ) : null}
            {detail.state === "open" ? (
              <>
                {autoMergeItem}
                {mergeNowItem}
              </>
            ) : null}
            {review.updateMethods.map((method) => (
              <MenuItem
                key={method}
                disabled={actionPending}
                onClick={() => void perform("update-branch", undefined, method)}
              >
                <GitBranchIcon className="size-3.5" />
                {method === "rebase"
                  ? gt`Take ${{ branch: review.baseBranch }} again with a rebase`
                  : gt`Take ${{ branch: review.baseBranch }} again`}
              </MenuItem>
            ))}
            {review.onSeeStack ? (
              <MenuItem onClick={review.onSeeStack}>
                <PullRequestGlyph.stack className="size-3.5" />
                <T>See the stack</T>
              </MenuItem>
            ) : null}
            <MenuSeparator />
            <MenuCheckboxItem
              checked={diffLayout === "split"}
              onCheckedChange={(checked) =>
                updateClientSettings({ diffLayout: checked ? "split" : "stacked" })
              }
            >
              <T>Two-column view</T>
            </MenuCheckboxItem>
            <MenuCheckboxItem
              checked={hideTestFiles}
              onCheckedChange={(checked) => setHideTestFiles(checked)}
            >
              <T>Hide test files</T>
            </MenuCheckboxItem>
            <MenuSeparator />
            <MenuSub>
              <MenuSubTrigger>
                <MoreHorizontalIcon />
                <T>More actions</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {explainItem}
                {fixFindingsItem}
                {guideItem}
                {threadLinkItem}
                {refreshItem}
                {copyLinkItem}
                {copyNumberItem}
                {environmentPicker}
                {showsMergeMethods ? (
                  <>
                    <MenuSeparator />
                    {mergeMethodItems}
                  </>
                ) : null}
                {maintainerEditsItem === null ? null : (
                  <>
                    <MenuSeparator />
                    {maintainerEditsItem}
                  </>
                )}
              </MenuSubPopup>
            </MenuSub>
            {detail.state === "open" ? draftItem : null}
            {openOnHostItem}
            {endingItems}
            {deleteBranchItem}
          </>
        ) : (
          <>
            {threadLinkItem}
            {refreshItem}
            {askItem}
            {explainItem}
            {fixFindingsItem}
            {guideItem}
            {environmentPicker}
            <MenuSeparator />
            {maintainerEditsItem}
            {maintainerEditsItem === null ? null : <MenuSeparator />}
            {detail.state === "open" ? (
              <>
                {draftItem}
                {mergeNowItem}
                {autoMergeItem}
                {showsMergeMethods ? (
                  <>
                    {showsDraftToggle || showsMergeNow || showsAutoMerge ? <MenuSeparator /> : null}
                    {mergeMethodItems}
                  </>
                ) : null}
                {pullRequestActionMenuHasGroup(
                  showsDraftToggle,
                  showsAutoMerge || showsMergeNow,
                  showsMergeMethods,
                ) ? (
                  <MenuSeparator />
                ) : null}
              </>
            ) : null}

            {openOnHostItem}
            {copyLinkItem}
            {copyNumberItem}
            {endingItems}
            {deleteBranchItem}
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

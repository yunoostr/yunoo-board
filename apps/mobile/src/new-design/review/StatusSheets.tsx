import { StackActions, useNavigation } from "@react-navigation/native";
import type { PullRequestAgentTask } from "@yunoo/client-runtime/pull-request-agent-tasks";
import { pullRequestLayerParams } from "@yunoo/client-runtime/pull-request-stack";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import type { PullRequestActivity, PullRequestDetail } from "@yunoo/contracts";
import { part, plural, select, useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { allowedUpdateMethods } from "../../features/pull-requests/pullRequestActions";
import {
  checkStatus,
  isFailingCheck,
  pullRequestBranchSummary,
  pullRequestReviewSummary,
} from "../../features/pull-requests/pullRequestStatus";
import { CHECK_PRIORITY } from "../../features/pull-requests/PullRequestStatusRows";
import type { usePullRequestAction } from "../../features/pull-requests/usePullRequestAction";
import type { usePullRequestAgentActions } from "../../features/pull-requests/usePullRequestAgentActions";
import type { PullRequestParams } from "../../features/pull-requests/usePullRequestDiff";
import type { PullRequestStackState } from "../../features/pull-requests/usePullRequestStack";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { withKnownPullRequestSummary } from "../../state/use-thread-pr";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { NdText } from "../NdText";
import { WhoFace } from "../lists/IssueParts";
import { pullRequestIcon } from "../lists/PullRequestsPage";

type Agent = ReturnType<typeof usePullRequestAgentActions>;
type Action = ReturnType<typeof usePullRequestAction>;

export interface PullRequestSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onClosed: () => void;
  /** Closes the sheet, then runs `then`: another page, a question or a command. */
  readonly onLeave: (then: () => void) => void;
}

/** The current status colors, in the ones of the new design. */
export function statusTint(tint: string): string {
  if (tint.includes("emerald")) return "accent-nd-positive";
  if (tint.includes("danger")) return "accent-nd-negative";
  if (tint.includes("warning")) return "accent-nd-attention";
  return "accent-nd-muted";
}

function Note(props: { readonly children: string }) {
  return (
    <NdText
      size="note"
      className="text-nd-muted"
      style={{ paddingHorizontal: ND.gutter, paddingVertical: 10 }}
    >
      {props.children}
    </NdText>
  );
}

/** Every check, those to look at first, and what can be done about them. */
export function ChecksSheet(
  props: PullRequestSheetProps & {
    readonly pr: PullRequestDetail;
    readonly title: string;
    readonly agent: Agent;
    readonly action: Action;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { pr, agent, action, onLeave } = props;
  const definition = sourceControlClients.get(pr.provider);
  const term = changeRequestTermKind(definition.changeRequest);
  const waiting = pr.workflowApprovalsRequired ?? 0;
  const open = (url: string) => onLeave(() => void tryOpenExternalUrl(url, "pull-request"));
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={props.onClosed}
      title={props.title}
    >
      {[...pr.checks]
        .sort((a, b) => CHECK_PRIORITY[a.status] - CHECK_PRIORITY[b.status])
        .map((check) => {
          const status = checkStatus(check, m);
          const { url } = check;
          return (
            <NdRow
              key={`${check.name}:${url}`}
              icon={status.icon}
              iconColorClassName={statusTint(status.tint)}
              title={check.name}
              subtitle={check.description ?? undefined}
              trailing={status.label}
              onPress={url ? () => open(url) : undefined}
            />
          );
        })}
      {pr.state === "open" && pr.checks.some(isFailingCheck) && agent.canAsk ? (
        <NdRow
          icon="hammer"
          title={gt`Fix failing checks`}
          chevron
          disabled={agent.disabled}
          onPress={() => onLeave(() => agent.start("feedback"))}
        />
      ) : null}
      {action.available("approve-workflows") ? (
        <NdRow
          icon="checkmark"
          title={gt`Approve workflows`}
          subtitle={gt`${plural(
            { count: waiting },
            {
              one: part`${{ count: waiting }} waiting for approval`,
              other: part`${{ count: waiting }} waiting for approval`,
            },
          )}`}
          onPress={() =>
            onLeave(() =>
              action.confirm(
                "approve-workflows",
                gt`Approve workflows`,
                gt`Allow this ${select(
                  { term },
                  {
                    mr: "merge request",
                    cr: "change request",
                    other: "pull request",
                  },
                )}'s workflows to run? Review the workflow changes first.`,
              ),
            )
          }
        />
      ) : null}
      <NdRow
        icon="arrow.up.right"
        title={gt`Open checks on provider`}
        onPress={() => open(definition.changeRequestChecksUrl?.(pr.url) ?? pr.url)}
      />
    </NdSheet>
  );
}

/** Who reviewed, who still has to, and the way to ask someone else. */
export function ReviewersSheet(
  props: PullRequestSheetProps & {
    readonly pr: PullRequestDetail;
    readonly activity: PullRequestActivity | null;
    /** Absent when nobody can be asked from here. */
    readonly onRequest: (() => void) | undefined;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { pr, onRequest, onLeave } = props;
  const { reviews } = pullRequestReviewSummary(pr, props.activity, m);
  const awaited = pr.reviewers.filter(
    (reviewer) => !reviews.some((review) => review.author?.login === reviewer.login),
  );
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={props.onClosed}
      title={gt({ context: "people who review a pull request" })`Reviewers`}
    >
      {reviews.map((review) => (
        <NdRow
          key={review.id}
          leading={<WhoFace linked={undefined} actor={review.author} size={28} />}
          title={review.author?.login ?? gt`Unknown reviewer`}
          trailing={
            review.reviewState === "APPROVED"
              ? review.outdated
                ? gt`Approved before the latest commit`
                : gt({ context: "review state" })`Approved`
              : review.reviewState === "CHANGES_REQUESTED"
                ? gt`Changes requested`
                : gt({ context: "review state" })`Commented`
          }
        />
      ))}
      {awaited.map((reviewer) => (
        <NdRow
          key={reviewer.login}
          leading={<WhoFace linked={undefined} actor={reviewer} size={28} />}
          title={reviewer.login}
          trailing={gt({ context: "a reviewer who has not answered yet" })`Awaited`}
        />
      ))}
      {onRequest ? (
        <NdRow
          icon="person.badge.plus"
          title={gt`Request review`}
          chevron
          onPress={() => onLeave(onRequest)}
        />
      ) : (
        <NdRow
          icon="arrow.up.right"
          title={gt`View reviewers on provider`}
          onPress={() => onLeave(() => void tryOpenExternalUrl(pr.url, "pull-request"))}
        />
      )}
    </NdSheet>
  );
}

/** How the branch stands against the one it goes into, and the ways to bring it up to date. */
export function BranchSheet(
  props: PullRequestSheetProps & {
    readonly pr: PullRequestDetail;
    readonly agent: Agent;
    readonly action: Action;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { pr, agent, action, onLeave } = props;
  const methods = action.available("update-branch") ? allowedUpdateMethods(pr) : [];
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={props.onClosed}
      title={gt`Update from ${{ branch: pr.baseBranch }}`}
    >
      <Note>{`${pr.headBranch} · ${pullRequestBranchSummary(pr, m)}`}</Note>
      {agent.canAsk && pr.state === "open" && pr.mergeability === "conflicting" ? (
        <NdRow
          icon="arrow.triangle.branch"
          title={gt`Resolve conflicts`}
          chevron
          disabled={agent.disabled}
          onPress={() => onLeave(() => agent.start("conflicts"))}
        />
      ) : null}
      {methods.map((method) => (
        <NdRow
          key={method}
          icon="arrow.up.circle"
          title={gt`Update with ${select(
            { method },
            {
              merge: "merge",
              rebase: "rebase",
              other: part`${{ method }}`,
            },
          )}`}
          onPress={() => onLeave(() => void action.perform("update-branch", method))}
        />
      ))}
    </NdSheet>
  );
}

/** The pull requests this one stands on, and those that stand on it. */
export function StackSheet(
  props: PullRequestSheetProps & {
    readonly params: PullRequestParams;
    readonly state: PullRequestStackState;
  },
) {
  const gt = useGT();
  const navigation = useNavigation();
  const { params, state, onLeave } = props;
  const { stack } = state;
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={props.onClosed}
      title={gt({ context: "stacked pull requests" })`Stack`}
    >
      {stack?.layers.map((layer, index) => {
        const { icon, tint } = pullRequestIcon({
          state: layer.state,
          isDraft: layer.isDraft === true,
        });
        const selected = layer.number === params.number;
        return (
          <NdRow
            key={layer.number}
            icon={icon}
            iconColorClassName={tint}
            title={layer.title ?? layer.headBranch}
            subtitle={`#${layer.number} · ${gt`${{ position: index + 1 }} of ${{ total: stack.layers.length }}`}`}
            selected={selected}
            trailing={selected ? <NdIcon name="checkmark" /> : undefined}
            onPress={
              selected
                ? undefined
                : () =>
                    onLeave(() =>
                      navigation.dispatch(
                        StackActions.push(
                          "PullRequest",
                          withKnownPullRequestSummary(pullRequestLayerParams(params, layer.number)),
                        ),
                      ),
                    )
            }
          />
        );
      })}
      {stack ? (
        <Note>
          {gt`Base: ${{ base: stack.base }}. Open a layer to review it or merge the stack through that layer.`}
        </Note>
      ) : null}
      {state.error ? (
        <>
          <Note>{state.error}</Note>
          <NdRow icon="arrow.clockwise" title={gt`Retry stack lookup`} onPress={state.refresh} />
        </>
      ) : null}
    </NdSheet>
  );
}

const TASK_ICONS: Record<PullRequestAgentTask, AppSymbolName> = {
  ask: "bubble.left.and.bubble.right",
  explain: "doc.text",
  feedback: "wrench.and.screwdriver",
  conflicts: "arrow.triangle.branch",
  watch: "eye",
};

/** What a bot can do about the pull request, and in which thread when there is a choice. */
export function AskSheet(
  props: PullRequestSheetProps & {
    readonly agent: Agent;
    /** What it is about, when only the thread is left to choose. */
    readonly only?: PullRequestAgentTask;
  },
) {
  const gt = useGT();
  const { agent, open, onLeave } = props;
  const [session, setSession] = useState<{ open: boolean; task: PullRequestAgentTask | null }>({
    open,
    task: props.only ?? null,
  });
  if (open !== session.open)
    setSession((current) => ({ open, task: open ? (props.only ?? null) : current.task }));
  const { task } = session;
  const choose = (next: PullRequestAgentTask | null) =>
    setSession((current) => ({ ...current, task: next }));
  const chosen = agent.actions.find((action) => action.task === task);
  return (
    <NdSheet
      open={open}
      onClose={props.onClose}
      onClosed={props.onClosed}
      title={chosen ? chosen.title : gt`Ask a bot`}
      onBack={chosen && !props.only ? () => choose(null) : undefined}
    >
      {chosen ? (
        <>
          <NdRow
            icon="plus"
            title={gt`Start a new thread`}
            onPress={() => onLeave(() => agent.start(chosen.task, "new"))}
          />
          {agent.threads.map((thread) => (
            <NdRow
              key={thread.id}
              icon="bubble.left"
              title={thread.title || gt`Untitled thread`}
              subtitle={
                thread.archivedAt
                  ? gt`Archived thread`
                  : thread.settled
                    ? gt`Settled thread`
                    : undefined
              }
              // An archived thread can be read again, not given more work.
              disabled={chosen.task !== "ask" && Boolean(thread.archivedAt)}
              onPress={() => onLeave(() => agent.start(chosen.task, thread.id))}
            />
          ))}
        </>
      ) : (
        <>
          {agent.actions.map((action) => (
            <NdRow
              key={action.task}
              icon={TASK_ICONS[action.task]}
              title={action.title}
              disabled={agent.disabled || !agent.canAsk || action.disabled}
              chevron={agent.chooseThread}
              onPress={() =>
                agent.chooseThread ? choose(action.task) : onLeave(() => agent.start(action.task))
              }
            />
          ))}
          {agent.threads.length > 0 ? <NdSectionTitle>{gt`Linked threads`}</NdSectionTitle> : null}
          {agent.threads.map((thread) => (
            <NdRow
              key={thread.id}
              icon="bubble.left"
              title={thread.title || gt`Untitled thread`}
              chevron
              onPress={() => onLeave(() => agent.openThread(thread))}
            />
          ))}
        </>
      )}
    </NdSheet>
  );
}

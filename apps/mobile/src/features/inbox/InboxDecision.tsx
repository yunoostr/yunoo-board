import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  type EnvironmentInboxItem,
  type InboxBotName,
  type InboxDraft,
  type SentInboxDecision,
  inboxAskText,
  inboxQuestionContext,
  inboxReadyContext,
  inboxReplyPlaceholder,
  isRecommendedOption,
  optionTitle,
  recommendedUserInputDrafts,
  userInputQuestionParts,
} from "@yunoo/client-runtime/state/inbox";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import { seedUserInputDraftAnswers } from "@yunoo/client-runtime/state/thread-requests";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  type EnvironmentId,
  type InboxApprovalItem,
  type InboxBetweenBotsItem,
  type InboxIssuePlanItem,
  type InboxPullRequestReadyItem,
  type InboxQuestionItem,
  type ProviderApprovalDecision,
} from "@yunoo/contracts";
import { resolveProjectSettings } from "@yunoo/shared/projectSettings";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useEnvironmentServerConfig } from "../../state/entities";
import {
  inboxDecision,
  inboxEnvironment,
  useInboxBotName,
  useInboxEnvironmentOffline,
} from "../../state/inbox";
import { ANSWER_SETTLE_MS } from "../../new-design/requests/answerGuard";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useEnvironmentPresentation } from "../../state/presentation";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentScopeDenied } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveMergeMethod } from "../pull-requests/pullRequestActions";
import { AppCallCard } from "../threads/AppCallCard";
import {
  type InboxDecisionAction,
  type InboxDecisionLayout,
  type InboxDecisionQuestion,
  type InboxDecisionReply,
  InboxDecisionView,
} from "./InboxDecisionView";

// The server wants a text to plan again; a failed run has no change to ask for.
const PLAN_AGAIN = "Plan again.";

interface Decision {
  readonly primary: InboxDecisionAction | null;
  readonly secondary?: InboxDecisionAction | null;
  readonly stop?: InboxDecisionAction | null;
  readonly reply?: Pick<InboxDecisionReply, "onSend"> | null;
  /** Why the owner cannot answer here, whatever the machine does. */
  readonly blocked?: string | null;
}

/** What the owner answered, once the server took it. */
export interface SentAnswer {
  readonly outcome: SentInboxDecision["outcome"];
  readonly text: string | undefined;
}
type OnSent = (answer: SentAnswer) => void;

type Send = <A, E>(
  outcome: SentInboxDecision["outcome"],
  draft: InboxDraft | undefined,
  run: () => Promise<AtomCommandResult<A, E>>,
) => Promise<boolean>;

function useQuestionDecision(
  environmentId: EnvironmentId,
  item: InboxQuestionItem,
  primaryLabel: string | null,
  send: Send,
  fail: (message: string) => void,
  /** The picks of a send that failed, as the web keeps them. */
  restoredEdits: Record<string, PendingUserInputDraftAnswer> | undefined,
): Decision & {
  readonly questions: ReadonlyArray<InboxDecisionQuestion>;
  readonly context: string | null;
} {
  const gt = useGT();
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const [edits, setEdits] = useState<Record<string, PendingUserInputDraftAnswer>>(
    restoredEdits ?? {},
  );
  const drafts = seedUserInputDraftAnswers(item.questions, edits);
  const recommended = recommendedUserInputDrafts(
    item.questions,
    item.ask?.type === "answer" ? item.ask.recommended : undefined,
  );
  // Picks, completed by the recommended option of each question left untouched.
  const withRecommended = { ...recommended, ...drafts };
  const recommendedAnswers = buildPendingUserInputAnswers(item.questions, recommended);
  const pickedAnswers = buildPendingUserInputAnswers(item.questions, withRecommended);
  const touched = Object.keys(edits).length > 0;
  const [first] = item.questions;
  const parts = userInputQuestionParts(item.questions);
  const answer = (answers: NonNullable<typeof recommendedAnswers>, text?: string) =>
    send("answered", text === undefined ? { edits } : { edits, text }, () =>
      respond({
        environmentId,
        input: { threadId: item.threadId, requestId: item.requestId, answers },
      }),
    );
  return {
    context: inboxQuestionContext(item, parts),
    questions: item.questions.map((question, index) => ({
      id: question.id,
      title: parts.questions[index]?.title ?? question.question,
      context: parts.questions[index]?.context ?? null,
      multiSelect: question.multiSelect === true,
      options: question.options.map((option) => ({
        label: optionTitle(option.label),
        description: option.description === option.label ? "" : option.description,
        recommended: isRecommendedOption(option.label),
        selected: isPendingUserInputOptionSelected(
          question,
          drafts[question.id],
          option.value ?? option.label,
        ),
      })),
      onSelect: (optionIndex: number) => {
        const option = question.options[optionIndex];
        if (option === undefined) return;
        setEdits({
          ...edits,
          [question.id]: togglePendingUserInputOptionSelection(
            question,
            drafts[question.id],
            option.value ?? option.label,
          ),
        });
      },
    })),
    primary: touched
      ? pickedAnswers === null
        ? null
        : { label: gt`Send answer`, onPress: () => void answer(pickedAnswers) }
      : recommendedAnswers === null || primaryLabel === null
        ? null
        : { label: primaryLabel, onPress: () => void answer(recommendedAnswers) },
    // The text answers the first question; the others keep what is picked or recommended.
    reply:
      first === undefined || first.allowCustomAnswer === false
        ? null
        : {
            onSend: (text) => {
              const answers = buildPendingUserInputAnswers(item.questions, {
                ...withRecommended,
                [first.id]: setPendingUserInputCustomAnswer(first, undefined, text),
              });
              if (answers !== null) return answer(answers, text);
              fail(gt`Answer the other questions too.`);
              return Promise.resolve(false);
            },
          },
    stop: {
      label: gt`Stop`,
      onPress: () =>
        void send("stopped", { edits }, () =>
          interrupt({ environmentId, input: { threadId: item.threadId } }),
        ),
    },
    blocked:
      item.responseCapability === "not_resumable"
        ? gt`This question can no longer be answered here. Open the thread to continue.`
        : null,
  };
}

function useApprovalDecision(
  environmentId: EnvironmentId,
  item: InboxApprovalItem,
  primaryLabel: string | null,
  send: Send,
): Decision & { readonly answer: (decision: ProviderApprovalDecision) => Promise<boolean> } {
  const gt = useGT();
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const shown = JSON.stringify([
    item.command,
    item.reason,
    item.appCall,
    item.options,
    item.projectRules,
  ]);
  const onScreen = useRef({ shown, since: Number.NEGATIVE_INFINITY });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- times when the text changed on the screen, which only a commit tells
  useLayoutEffect(() => {
    if (onScreen.current.shown !== shown) onScreen.current = { shown, since: performance.now() };
  }, [shown]);
  const answer = (decision: ProviderApprovalDecision) => {
    // The buttons come or move as the text arrives: a yes is for what was there when it was given.
    const { current } = onScreen;
    const isMeant = current.shown === shown && performance.now() - current.since > ANSWER_SETTLE_MS;
    if (decision !== "decline" && !isMeant) return Promise.resolve(false);
    return send(
      decision === "accept" || decision === "acceptAlways" ? "approved" : "denied",
      undefined,
      () =>
        respond({
          environmentId,
          input: { threadId: item.threadId, requestId: item.requestId, decision },
        }),
    );
  };
  // Nobody allows what they cannot read yet.
  const pending = item.detailPending === true;
  const rules = pending ? null : item.projectRules;
  return {
    answer,
    primary:
      primaryLabel === null || pending
        ? null
        : { label: primaryLabel, onPress: () => void answer("accept") },
    secondary:
      rules === null
        ? null
        : {
            label: gt`Always allow in this project`,
            onPress: () =>
              Dialog.confirm({
                title: gt`Always allow in this project?`,
                message: `${gt`This approves the request and saves the rules below to Claude Code's local settings for this project. What they match will no longer ask in any thread of this project.`}\n\n${rules.rules.join("\n")}\n\n${gt`Saved in ${{ file: rules.file }}. To take a rule back, remove it from that file.`}`,
                confirmText: gt`Save and approve`,
                onConfirm: () => void answer("acceptAlways"),
              }),
          },
    stop: { label: gt`Deny`, onPress: () => void answer("decline") },
  };
}

function usePullRequestDecision(
  environmentId: EnvironmentId,
  item: InboxPullRequestReadyItem,
  primaryLabel: string | null,
  send: Send,
): Decision {
  const runAction = useAtomCommand(composerPullRequests.runAction, { reportFailure: false });
  const preferences = useAtomValue(mobilePreferencesAtom);
  const serverSettings = useEnvironmentServerConfig(environmentId)?.settings;
  const { pullRequest } = item;
  const projectDefault = serverSettings
    ? resolveProjectSettings(serverSettings, item.projectId).settings.pullRequestMergeMethod
    : null;
  const lastUsed = AsyncResult.isSuccess(preferences)
    ? preferences.value.pullRequestMergeMethod
    : undefined;
  return {
    primary:
      primaryLabel === null
        ? null
        : {
            label: primaryLabel,
            onPress: () =>
              void send("merged", undefined, () =>
                runAction({
                  environmentId,
                  input: {
                    projectId: item.projectId,
                    host: pullRequest.host,
                    repository: pullRequest.repository,
                    number: pullRequest.number,
                    action: "merge",
                    // The head the ready rule was checked on: a merge refuses one that moved.
                    ...(pullRequest.headSha === undefined
                      ? {}
                      : { expectedHeadSha: pullRequest.headSha }),
                    resolveMergeMethod: (detail) =>
                      resolveMergeMethod(detail, null, projectDefault, lastUsed) ?? "merge",
                  },
                }),
              ),
          },
  };
}

function useBetweenBotsDecision(
  environmentId: EnvironmentId,
  item: InboxBetweenBotsItem,
  primaryLabel: string | null,
  send: Send,
): Decision {
  const gt = useGT();
  const decide = useAtomCommand(inboxEnvironment.decideBetweenBots, { reportFailure: false });
  const { exchangeId } = item;
  return {
    primary:
      primaryLabel === null
        ? null
        : {
            label: primaryLabel,
            onPress: () =>
              void send("continued", undefined, () =>
                decide({ environmentId, input: { exchangeId, decision: "continue" } }),
              ),
          },
    reply: {
      onSend: (text) =>
        send("answered", { text }, () =>
          decide({ environmentId, input: { exchangeId, decision: "answer", text } }),
        ),
    },
    stop: {
      label: gt({ context: "verb, ends an exchange between two bots" })`Stop`,
      onPress: () =>
        void send("stopped", undefined, () =>
          decide({ environmentId, input: { exchangeId, decision: "stop" } }),
        ),
    },
  };
}

function useIssuePlanDecision(
  environmentId: EnvironmentId,
  item: InboxIssuePlanItem,
  primaryLabel: string | null,
  send: Send,
): Decision {
  const decide = useAtomCommand(inboxEnvironment.decideIssuePlan, { reportFailure: false });
  const failed = item.failed === true;
  const requestChanges = (text: string) =>
    send("changes-requested", { text }, () =>
      decide({ environmentId, input: { id: item.issueId, decision: "request-changes", text } }),
    );
  return {
    primary:
      primaryLabel === null
        ? null
        : {
            label: primaryLabel,
            onPress: () =>
              void (failed
                ? requestChanges(PLAN_AGAIN)
                : send("approved", undefined, () =>
                    decide({ environmentId, input: { id: item.issueId, decision: "approve" } }),
                  )),
          },
    reply: { onSend: requestChanges },
  };
}

/** What every kind shares: the words, the send with its optimistic "done", and the state around it. */
function useDecisionFrame(
  entry: EnvironmentInboxItem,
  botNameOverride: InboxBotName | undefined,
  onSent: OnSent | undefined,
) {
  const { environmentId, item } = entry;
  const gt = useGT();
  const m = useMessages();
  const environmentBotName = useInboxBotName(environmentId);
  const botName = botNameOverride ?? environmentBotName;
  const openLink = useOpenPullRequest({
    context: { environmentId: String(environmentId), projectId: String(item.projectId) },
  });
  const { presentation } = useEnvironmentPresentation(environmentId);
  const machineAway =
    useInboxEnvironmentOffline(environmentId) ||
    (presentation !== null && presentation.connection.phase !== "connected");
  const deniedOperate = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const deniedSourceControl = useEnvironmentScopeDenied(environmentId, AuthSourceControlWriteScope);
  const denied = item.kind === "pr-ready" ? deniedSourceControl : deniedOperate;
  const decision$ = inboxDecision(environmentId, item);
  const failed = decision$.failed();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(failed?.error ?? null);

  // The store refuses a second answer for this item until the first settles, which a press
  // before the next render would otherwise slip past.
  const send: Send = async (outcome, draft, run) => {
    if (!decision$.begin(outcome, draft)) return false;
    setSending(true);
    setError(null);
    const abandon = (message: string | null) => {
      decision$.rollback(message);
      setError(message);
      return false;
    };
    const settle = () => {
      setSending(false);
      decision$.settle();
    };
    let result: Awaited<ReturnType<typeof run>>;
    try {
      result = await run();
    } catch (cause) {
      settle();
      return abandon(thrownErrorMessage(cause, m) ?? gt`The answer was not sent`);
    }
    settle();
    if (result._tag === "Success") {
      onSent?.({ outcome, text: draft?.text });
      return true;
    }
    return abandon(
      isAtomCommandInterrupted(result)
        ? null
        : (thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`The answer was not sent`),
    );
  };

  const ask = inboxAskText(item, botName, m);
  const machine = presentation?.entry.target.label ?? environmentId;
  const context =
    item.kind === "pr-ready" && item.ask?.type === "merge"
      ? `${inboxReadyContext(item.pullRequest.number, item.pullRequest.mergeFailure, m)} [PR #${item.pullRequest.number}](${item.pullRequest.url})`
      : item.summary;
  return {
    ask,
    context: context.trim() === "" || context.trim() === ask.question.trim() ? null : context,
    placeholder: inboxReplyPlaceholder(item, botName, m),
    restored: failed?.draft?.text,
    restoredEdits: failed?.draft?.edits,
    send,
    openLink,
    error,
    disabled: sending || denied,
    fail: setError,
    notice: machineAway
      ? gt`${{ machine }} is offline.`
      : denied
        ? gt`You are not allowed to answer on ${{ machine }}.`
        : null,
  };
}

type Frame = ReturnType<typeof useDecisionFrame>;

function DecisionBody(props: {
  readonly frame: Frame;
  readonly decision: Decision;
  readonly layout: InboxDecisionLayout;
  /** A bot's questions: they title the decision and carry their options. */
  readonly questions?: ReadonlyArray<InboxDecisionQuestion>;
}) {
  const { frame, decision } = props;
  return (
    <InboxDecisionView
      layout={props.layout}
      question={frame.ask.question}
      questions={props.questions ?? null}
      context={frame.context}
      onOpenLink={(href) => void frame.openLink(href)}
      primary={decision.primary}
      secondary={decision.secondary ?? null}
      stop={decision.stop ?? null}
      reply={
        decision.reply
          ? {
              placeholder: frame.placeholder,
              restored: frame.restored,
              onSend: decision.reply.onSend,
            }
          : null
      }
      disabled={frame.disabled}
      notice={decision.blocked ?? frame.notice}
      error={frame.error}
    />
  );
}

interface KindProps<I> {
  readonly entry: EnvironmentInboxItem;
  readonly item: I;
  readonly layout: InboxDecisionLayout;
  readonly botName: InboxBotName | undefined;
  readonly onSent: OnSent | undefined;
}

function QuestionDecision({ entry, item, layout, botName, onSent }: KindProps<InboxQuestionItem>) {
  const frame = useDecisionFrame(entry, botName, onSent);
  const decision = useQuestionDecision(
    entry.environmentId,
    item,
    frame.ask.primaryLabel,
    frame.send,
    frame.fail,
    frame.restoredEdits,
  );
  return (
    <DecisionBody
      frame={{ ...frame, context: decision.context }}
      decision={decision}
      layout={layout}
      questions={decision.questions}
    />
  );
}

function ApprovalDecision({ entry, item, layout, botName, onSent }: KindProps<InboxApprovalItem>) {
  const gt = useGT();
  const frame = useDecisionFrame(entry, botName, onSent);
  const decision = useApprovalDecision(
    entry.environmentId,
    item,
    frame.ask.primaryLabel,
    frame.send,
  );
  if (item.appCall !== undefined) {
    return (
      <View className={layout === "stack" ? "px-5" : "px-4"}>
        <AppCallCard
          key={item.requestId}
          appCall={item.appCall}
          environmentId={entry.environmentId}
          disabled={frame.disabled || frame.notice !== null}
          onAnswer={decision.answer}
          notice={frame.notice}
          error={frame.error}
        />
      </View>
    );
  }
  const context = item.detailPending
    ? gt`The text of this request has not arrived yet.`
    : frame.context;
  return <DecisionBody frame={{ ...frame, context }} decision={decision} layout={layout} />;
}

function PullRequestDecision({
  entry,
  item,
  layout,
  botName,
  onSent,
}: KindProps<InboxPullRequestReadyItem>) {
  const frame = useDecisionFrame(entry, botName, onSent);
  const decision = usePullRequestDecision(
    entry.environmentId,
    item,
    frame.ask.primaryLabel,
    frame.send,
  );
  return <DecisionBody frame={frame} decision={decision} layout={layout} />;
}

function BetweenBotsDecision({
  entry,
  item,
  layout,
  botName,
  onSent,
}: KindProps<InboxBetweenBotsItem>) {
  const frame = useDecisionFrame(entry, botName, onSent);
  const decision = useBetweenBotsDecision(
    entry.environmentId,
    item,
    frame.ask.primaryLabel,
    frame.send,
  );
  return <DecisionBody frame={frame} decision={decision} layout={layout} />;
}

function IssuePlanDecision({
  entry,
  item,
  layout,
  botName,
  onSent,
}: KindProps<InboxIssuePlanItem>) {
  const frame = useDecisionFrame(entry, botName, onSent);
  const decision = useIssuePlanDecision(
    entry.environmentId,
    item,
    frame.ask.primaryLabel,
    frame.send,
  );
  return <DecisionBody frame={frame} decision={decision} layout={layout} />;
}

/**
 * The decision an item waits for, with the buttons and commands of the desktop. Nothing for an
 * update, or for a decision already taken.
 */
export function InboxDecision(props: {
  readonly entry: EnvironmentInboxItem;
  readonly layout: InboxDecisionLayout;
  /** The names of the bots, when the caller already holds them; else those of the environment. */
  readonly botName?: InboxBotName;
  /** Called once an answer is sent; the item then reads as done and this block renders nothing. */
  readonly onSent?: OnSent;
}) {
  const { entry, layout, botName, onSent } = props;
  const { item } = entry;
  if (item.doneAt !== null) return null;
  switch (item.kind) {
    case "question":
      return (
        <QuestionDecision
          entry={entry}
          item={item}
          layout={layout}
          botName={botName}
          onSent={onSent}
        />
      );
    case "approval":
      return (
        <ApprovalDecision
          entry={entry}
          item={item}
          layout={layout}
          botName={botName}
          onSent={onSent}
        />
      );
    case "pr-ready":
      return (
        <PullRequestDecision
          entry={entry}
          item={item}
          layout={layout}
          botName={botName}
          onSent={onSent}
        />
      );
    case "between-bots":
      return (
        <BetweenBotsDecision
          entry={entry}
          item={item}
          layout={layout}
          botName={botName}
          onSent={onSent}
        />
      );
    case "issue-plan":
      return (
        <IssuePlanDecision
          entry={entry}
          item={item}
          layout={layout}
          botName={botName}
          onSent={onSent}
        />
      );
    case "task-done":
    case "preview-ready":
      return null;
  }
}

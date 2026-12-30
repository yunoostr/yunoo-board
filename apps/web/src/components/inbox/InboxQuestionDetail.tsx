import { toastManager } from "../ui/toast";
import { isClosedQuestionError, thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { seedUserInputDraftAnswers } from "@yunoo/client-runtime/state/thread-requests";
import {
  isRecommendedOption,
  optionTitle,
  recommendedUserInputDrafts,
  inboxQuestionContext,
  userInputQuestionParts,
} from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentId, InboxQuestionItem } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { T, useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import ChatMarkdown from "../ChatMarkdown";
import { inboxDecision } from "~/state/inbox";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { InboxActions } from "./InboxActions";

type Question = InboxQuestionItem["questions"][number];
type Drafts = Record<string, PendingUserInputDraftAnswer>;

function OptionCard(props: {
  selected: boolean;
  disabled: boolean;
  title: string;
  description: string;
  recommended: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.selected}
      disabled={props.disabled}
      onClick={props.onSelect}
      className={cn(
        "flex w-full cursor-pointer items-start gap-3 rounded-xl border bg-card px-4 py-3 text-left text-sm transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:cursor-default disabled:opacity-64",
        props.selected && "border-primary bg-accent",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
          props.selected && "border-primary bg-primary text-primary-foreground",
        )}
      >
        {props.selected ? <CheckIcon className="size-3" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 font-medium">
          {props.title}
          {props.recommended ? (
            <span className="rounded-sm bg-success/8 px-1.5 py-0.5 text-xs font-medium text-success-foreground dark:bg-success/16">
              <T>Recommended</T>
            </span>
          ) : null}
        </span>
        {props.description === "" ? null : (
          <span className="block text-muted-foreground">{props.description}</span>
        )}
      </span>
    </button>
  );
}

/** What the bot wrote around its question: small, under the ticket line, as the thread renders it. */
function QuestionContext(props: { text: string; environmentId: EnvironmentId }) {
  return (
    <ChatMarkdown
      text={props.text}
      cwd={undefined}
      environmentId={props.environmentId}
      parseRawHtml={false}
      className="text-muted-foreground"
    />
  );
}

function QuestionBlock(props: {
  question: Question;
  title: string;
  context: string | null;
  environmentId: EnvironmentId;
  draft: PendingUserInputDraftAnswer | undefined;
  disabled: boolean;
  onChange: (draft: PendingUserInputDraftAnswer) => void;
}) {
  const { question, draft } = props;
  return (
    <section className="flex flex-col gap-3">
      {props.context === null ? null : (
        <QuestionContext text={props.context} environmentId={props.environmentId} />
      )}
      <h2 className="text-lg font-semibold">{markdownExcerpt(props.title)}</h2>
      <div className="flex flex-col gap-2">
        {question.options.map((option) => (
          <OptionCard
            key={option.value ?? option.label}
            selected={isPendingUserInputOptionSelected(
              question,
              draft,
              option.value ?? option.label,
            )}
            disabled={props.disabled}
            title={optionTitle(option.label)}
            description={option.description === option.label ? "" : option.description}
            recommended={isRecommendedOption(option.label)}
            onSelect={() =>
              props.onChange(
                togglePendingUserInputOptionSelection(
                  question,
                  draft,
                  option.value ?? option.label,
                ),
              )
            }
          />
        ))}
      </div>
    </section>
  );
}

/** A question's draft, what each button would send, and the ways to send it. Both designs use it. */
export function useInboxQuestion(props: {
  readonly item: InboxQuestionItem;
  readonly environmentId: EnvironmentId;
  readonly onSent: () => void;
}) {
  const { item } = props;
  const gt = useGT();
  const decision$ = inboxDecision(props.environmentId, item);
  const [edits, setEdits] = useState<Drafts>(decision$.restored()?.edits ?? {});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const drafts = seedUserInputDraftAnswers(item.questions, edits);

  const resumable = item.responseCapability !== "not_resumable";
  const submit = async (
    given: ReturnType<typeof buildPendingUserInputAnswers>,
    reply: string | undefined,
    /** The answers as picked, which come back if this does not go through. */
    kept: Drafts = edits,
  ) => {
    if (given === null || sending || !resumable) return false;
    setSending(true);
    setError(null);
    decision$.begin(
      "answered",
      reply === undefined ? { edits: kept } : { edits: kept, text: reply },
    );
    props.onSent();
    const result = await respond({
      environmentId: props.environmentId,
      input: { threadId: item.threadId, requestId: item.requestId, answers: given },
    });
    return settle(result);
  };

  // A send that did not go through brings the item back with its draft.
  const settle = <A, E>(result: AtomCommandResult<A, E>) => {
    if (result._tag === "Success") return true;
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    const message = failure === null ? null : (thrownErrorMessage(failure, m) ?? null);
    // Answered from another window: nothing failed, and the item belongs in "Done".
    if (isClosedQuestionError(failure)) {
      toastManager.add({ type: "info", title: message });
      return true;
    }
    decision$.rollback(gt`The answer was not sent`, message);
    setError(message);
    setSending(false);
    return false;
  };

  // Untouched, the main button and Y send the recommended option of each question; once the
  // owner picks, they send the picks, completed by the recommended option. Reply does the same.
  const recommended = item.ask?.type === "answer" ? item.ask.recommended : undefined;
  const onlyRecommended = recommendedUserInputDrafts(item.questions, recommended);
  const withRecommended: Drafts = { ...onlyRecommended, ...drafts };
  const recommendedAnswers = buildPendingUserInputAnswers(item.questions, onlyRecommended);
  const touched = Object.keys(edits).length > 0;
  const pickedAnswers = buildPendingUserInputAnswers(item.questions, withRecommended);
  const [first] = item.questions;
  const parts = userInputQuestionParts(item.questions);
  const context = inboxQuestionContext(item, parts);

  const stop = async () => {
    if (sending) return;
    setSending(true);
    setError(null);
    decision$.begin("stopped", { edits });
    props.onSent();
    settle(
      await interrupt({ environmentId: props.environmentId, input: { threadId: item.threadId } }),
    );
  };

  /** The text answers the first question; the others keep what is picked or recommended. */
  const sendText = (text: string) =>
    first === undefined
      ? Promise.resolve(false)
      : submit(
          buildPendingUserInputAnswers(item.questions, {
            ...withRecommended,
            [first.id]: setPendingUserInputCustomAnswer(first, undefined, text),
          }),
          text,
        );

  return {
    context,
    drafts,
    edits,
    error,
    first,
    parts,
    pickedAnswers,
    recommendedAnswers,
    restoredText: decision$.restored()?.text,
    resumable,
    sendText,
    sending,
    setEdits,
    stop,
    submit,
    touched,
  };
}

export function InboxQuestionDetail(props: {
  item: InboxQuestionItem;
  environmentId: EnvironmentId;
  answered: boolean;
  primaryLabel: string | null;
  replyPlaceholder: string;
  onSent: () => void;
}) {
  const { item } = props;
  const gt = useGT();
  const {
    context,
    drafts,
    edits,
    error,
    first,
    parts,
    pickedAnswers,
    recommendedAnswers,
    restoredText,
    resumable,
    sendText,
    sending,
    setEdits,
    stop,
    submit,
    touched,
  } = useInboxQuestion(props);

  if (props.answered) {
    return (
      <p className="rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">
        <T>No longer waiting</T>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {context === null ? null : (
        <QuestionContext text={context} environmentId={props.environmentId} />
      )}
      {item.questions.map((question, index) => (
        <QuestionBlock
          key={question.id}
          question={question}
          title={parts.questions[index]?.title ?? question.question}
          context={parts.questions[index]?.context ?? null}
          environmentId={props.environmentId}
          draft={drafts[question.id]}
          disabled={sending || !resumable}
          onChange={(draft) => setEdits({ ...edits, [question.id]: draft })}
        />
      ))}
      {resumable ? (
        <InboxActions
          primary={
            touched
              ? // The owner picked: send those picks, the recommended option for the rest.
                pickedAnswers === null
                ? null
                : {
                    label: gt`Send answer`,
                    onPress: () => void submit(pickedAnswers, undefined),
                  }
              : recommendedAnswers !== null && props.primaryLabel !== null
                ? {
                    label: props.primaryLabel,
                    onPress: () => void submit(recommendedAnswers, undefined),
                  }
                : null
          }
          reply={
            first === undefined || first.allowCustomAnswer === false
              ? null
              : {
                  placeholder: props.replyPlaceholder,
                  restored: restoredText,
                  onSend: sendText,
                }
          }
          stop={{ label: gt`Stop`, onPress: () => void stop() }}
          disabled={sending}
          error={error}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>This question can no longer be answered here. Open the thread to continue.</T>
        </p>
      )}
    </div>
  );
}

import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { seedUserInputDraftAnswers } from "@yunoo/client-runtime/state/thread-requests";
import type { EnvironmentId, InboxQuestionItem } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { inboxDecision } from "~/state/inbox";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { isRecommendedOption, optionTitle } from "./inbox.logic";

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

function QuestionBlock(props: {
  question: Question;
  draft: PendingUserInputDraftAnswer | undefined;
  disabled: boolean;
  onChange: (draft: PendingUserInputDraftAnswer) => void;
}) {
  const gt = useGT();
  const { question, draft } = props;
  const customAnswer = draft?.customAnswer ?? "";
  const otherSelected = customAnswer.trim() !== "";
  return (
    <section className="flex flex-col gap-3">
      <div>
        <p className="text-xs font-medium text-muted-foreground">{question.header}</p>
        <p className="text-base font-medium">{question.question}</p>
      </div>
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
        {question.allowCustomAnswer === false ? null : (
          <div
            className={cn(
              "flex flex-col gap-2 rounded-xl border bg-card px-4 py-3 text-sm",
              otherSelected && "border-primary bg-accent",
            )}
          >
            <span className="font-medium">
              <T>Other</T>
            </span>
            <Textarea
              aria-label={gt`Other answer`}
              placeholder={gt`Type your own answer`}
              value={customAnswer}
              disabled={props.disabled}
              onChange={(event) =>
                props.onChange(setPendingUserInputCustomAnswer(question, draft, event.target.value))
              }
            />
          </div>
        )}
      </div>
    </section>
  );
}

export function InboxQuestionDetail(props: {
  item: InboxQuestionItem;
  environmentId: EnvironmentId;
  answered: boolean;
  onSent: () => void;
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
  const drafts = seedUserInputDraftAnswers(item.questions, edits);
  const answers = buildPendingUserInputAnswers(item.questions, drafts);

  if (props.answered) {
    return (
      <p className="rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">
        <T>No longer waiting</T>
      </p>
    );
  }

  const resumable = item.responseCapability !== "not_resumable";
  const send = async () => {
    if (answers === null || sending || !resumable) return;
    setSending(true);
    setError(null);
    decision$.begin("answered", { edits });
    props.onSent();
    const result = await respond({
      environmentId: props.environmentId,
      input: { threadId: item.threadId, requestId: item.requestId, answers },
    });
    if (result._tag === "Failure") {
      const message = isAtomCommandInterrupted(result)
        ? null
        : (thrownErrorMessage(squashAtomCommandFailure(result), m) ?? null);
      decision$.rollback(gt`The answer was not sent`, message);
      setError(message);
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {item.questions.map((question) => (
        <QuestionBlock
          key={question.id}
          question={question}
          draft={drafts[question.id]}
          disabled={sending || !resumable}
          onChange={(draft) => setEdits({ ...edits, [question.id]: draft })}
        />
      ))}
      {error === null ? null : <p className="text-sm text-destructive-foreground">{error}</p>}
      {resumable ? null : (
        <p className="text-sm text-muted-foreground">
          <T>This question can no longer be answered here. Open the thread to continue.</T>
        </p>
      )}
      <div>
        <Button disabled={answers === null || sending || !resumable} onClick={send}>
          <T>Send answer</T>
        </Button>
      </div>
    </div>
  );
}

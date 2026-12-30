import { isClosedQuestionError, thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { seedUserInputDraftAnswers } from "@yunoo/client-runtime/state/thread-requests";
import type { InboxQuestionItem, ScopedThreadRef } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { useGT } from "gt-react";
import { ArrowUpIcon, XIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { create } from "zustand";

import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { markdownProseDirection } from "~/textDirection";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { QuestionOptions, QuestionText } from "./PendingUserInputQuestion";

type Question = InboxQuestionItem["questions"][number];
type Drafts = Readonly<Record<string, PendingUserInputDraftAnswer>>;

interface AnswerDraft {
  readonly answers: Drafts;
  readonly index: number;
  /** The person writes their own answer instead of picking one. */
  readonly writing: boolean;
}

/** What was begun here, by request: the panel can close, or the person look at another thread. */
const useAnswerDrafts = create<Record<string, AnswerDraft>>(() => ({}));

const forgetDraft = (requestId: string) =>
  useAnswerDrafts.setState(({ [requestId]: _, ...others }) => others, true);

/** An answer that fits on a button: it says nothing more than its label. */
const CHIP_LENGTH = 32;
const isShort = ({ label, description, preview }: Question["options"][number]) =>
  label.length <= CHIP_LENGTH && (description === "" || description === label) && !preview;

/** Under the question, and under the name too where the panel is narrow. */
const ANSWERS_CLASS_NAME = "col-start-3 col-end-4 min-w-0 @max-[560px]:col-start-2";

/**
 * A bot's question with its answers, in the last column of its row's grid. It has everything the bot asks: nothing is cut,
 * so nobody says yes to what they did not see.
 */
export function BotQuestion(props: {
  readonly item: InboxQuestionItem;
  /** The bot's task, which asks. */
  readonly threadRef: ScopedThreadRef;
  readonly name: string;
  readonly cwd: string | undefined;
  readonly mayAnswer: boolean;
  /** False for a click made for what stood there a moment ago. */
  readonly claimClick: () => boolean;
  /** Leads to the bot's task. */
  readonly link: ReactNode;
}) {
  const { item, threadRef, name, mayAnswer, claimClick } = props;
  const gt = useGT();
  const { requestId, questions } = item;
  const draft = useAnswerDrafts((state) => state[requestId]);
  const [state, setState] = useState<"open" | "sending" | "sent">("open");
  const [error, setError] = useState<string | null>(null);
  const sent = useRef(false);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });

  const index = Math.min(draft?.index ?? 0, questions.length - 1);
  const question = questions[index];
  if (question === undefined) return null;
  const drafts = seedUserInputDraftAnswers(questions, { ...draft?.answers });
  const answer = drafts[question.id];
  const written = answer?.customAnswer ?? "";
  const mayWrite = question.allowCustomAnswer !== false;
  const writing = mayWrite && (draft?.writing ?? question.options.length === 0);
  const isLast = index === questions.length - 1;
  const locked = state !== "open" || !mayAnswer;

  const parts = userInputQuestionParts(questions);
  const part = parts.questions[index];
  const title = part?.title ?? question.question;
  const context = [parts.context, part?.context ?? null]
    .filter((text) => text !== null)
    .join("\n\n");
  const direction = markdownProseDirection(`${context} ${title}`);
  const align = direction === "rtl" ? "text-right" : "text-left";

  const keep = (change: Partial<AnswerDraft>) =>
    useAnswerDrafts.setState((existing) => ({
      ...existing,
      [requestId]: { answers: {}, index, writing, ...existing[requestId], ...change },
    }));

  const send = async (answers: Drafts) => {
    const complete = buildPendingUserInputAnswers(questions, answers);
    if (complete === null) {
      const missing = questions.findIndex(
        (entry) =>
          entry.required !== false &&
          resolvePendingUserInputAnswer(entry, answers[entry.id]) === null,
      );
      if (missing >= 0) keep({ answers, index: missing, writing: false });
      return;
    }
    if (sent.current) return;
    sent.current = true;
    setState("sending");
    setError(null);
    const result = await respond({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, requestId, answers: complete },
    });
    const failure =
      result._tag === "Success" || isAtomCommandInterrupted(result)
        ? null
        : squashAtomCommandFailure(result);
    // Answered elsewhere, or no longer asked: nothing left, and nothing failed.
    const closed = isClosedQuestionError(failure);
    if (closed) toastManager.add({ type: "info", title: thrownErrorMessage(failure, m) });
    if (result._tag === "Success" || closed) {
      // Stays locked: the row can outlive the answer by a moment.
      setState("sent");
      forgetDraft(requestId);
      return;
    }
    sent.current = false;
    setState("open");
    if (failure !== null) setError(thrownErrorMessage(failure, m) ?? gt`The answer was not sent`);
  };

  /** Keeps this answer, then goes to the next question or sends them all. */
  const goOn = (next: PendingUserInputDraftAnswer) => {
    const answers = { ...drafts, [question.id]: next };
    if (isLast) void send(answers);
    else keep({ answers, index: index + 1, writing: false });
  };
  const pick = (value: string) => {
    if (locked || !claimClick()) return;
    const next = togglePendingUserInputOptionSelection(question, answer, value);
    if (question.multiSelect) keep({ answers: { ...drafts, [question.id]: next } });
    else goOn(next);
  };
  const submitWritten = () => {
    if (locked || written.trim() === "" || !claimClick()) return;
    goOn(setPendingUserInputCustomAnswer(question, answer, written));
  };

  const values = question.options.map((option) => option.value ?? option.label);
  const selected = values.map((value) => isPendingUserInputOptionSelected(question, answer, value));
  const chips = !question.multiSelect && question.options.every(isShort);
  const inTurn = questions.length > 1;

  return (
    <>
      <div className="col-start-3 min-w-0 wrap-anywhere pt-1" dir={direction}>
        <QuestionText
          context={context}
          title={title}
          titleClassName="text-sm"
          align={align}
          cwd={props.cwd}
          threadRef={threadRef}
        />
      </div>
      {mayAnswer ? (
        <div
          role="group"
          aria-label={gt`Answers for ${{ name }}: ${{ question: markdownExcerpt(title) }}`}
          aria-busy={state === "sending"}
          dir={direction}
          className={cn(ANSWERS_CLASS_NAME, "flex flex-col gap-2")}
        >
          {chips || question.options.length === 0 ? null : (
            <QuestionOptions
              question={question}
              selected={selected}
              disabled={locked}
              align={align}
              cwd={props.cwd}
              threadRef={threadRef}
              onSelect={pick}
            />
          )}
          <div className="flex min-h-8 flex-wrap items-center gap-1.5 sm:min-h-7">
            {writing ? (
              <>
                <Input
                  size="sm"
                  className="min-w-0 flex-1 basis-40"
                  aria-label={gt`Your answer for ${{ name }}`}
                  placeholder={gt`Your answer`}
                  value={written}
                  disabled={locked}
                  autoFocus={draft?.writing === true}
                  onChange={(event) =>
                    keep({
                      answers: {
                        ...drafts,
                        [question.id]: setPendingUserInputCustomAnswer(
                          question,
                          answer,
                          event.target.value,
                        ),
                      },
                    })
                  }
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter") {
                      // The panel stands in the message's form, which Enter would send.
                      event.preventDefault();
                      submitWritten();
                    } else if (event.key === "Escape" && question.options.length > 0) {
                      event.preventDefault();
                      event.stopPropagation();
                      keep({ writing: false });
                    }
                  }}
                />
                <Button
                  size="icon-sm"
                  aria-label={isLast ? gt`Send the answer to ${{ name }}` : gt`Next question`}
                  disabled={locked || written.trim() === ""}
                  onClick={submitWritten}
                >
                  <ArrowUpIcon />
                </Button>
                {question.options.length === 0 ? null : (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Back to the offered answers`}
                    disabled={locked}
                    onClick={() => keep({ writing: false })}
                  >
                    <XIcon />
                  </Button>
                )}
              </>
            ) : (
              <>
                {chips
                  ? question.options.map((option, at) => (
                      <Button
                        key={values[at]}
                        size="sm"
                        variant={selected[at] ? "secondary" : "outline"}
                        aria-pressed={selected[at] === true}
                        disabled={locked}
                        onClick={() => pick(values[at]!)}
                      >
                        {option.label}
                      </Button>
                    ))
                  : null}
                {question.multiSelect ? (
                  <Button
                    size="sm"
                    disabled={locked || resolvePendingUserInputAnswer(question, answer) === null}
                    onClick={() => {
                      if (claimClick()) goOn(answer ?? {});
                    }}
                  >
                    {isLast ? gt`Send answer` : gt`Next question`}
                  </Button>
                ) : null}
                {mayWrite ? (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    disabled={locked}
                    onClick={() => keep({ writing: true })}
                  >
                    {gt`Another answer`}
                  </Button>
                ) : null}
              </>
            )}
            <span className="ms-auto flex items-center gap-3 text-muted-foreground text-xs tabular-nums">
              {index > 0 ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={locked}
                  onClick={() => keep({ index: index - 1, writing: false })}
                >
                  {gt`Previous question`}
                </Button>
              ) : null}
              {inTurn ? (
                <span>
                  {index + 1}/{questions.length}
                </span>
              ) : null}
              {props.link}
            </span>
          </div>
          {error === null ? null : (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className={ANSWERS_CLASS_NAME}>{props.link}</div>
      )}
    </>
  );
}

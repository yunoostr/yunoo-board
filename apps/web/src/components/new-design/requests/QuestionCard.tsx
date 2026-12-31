import type { WaitedQuestion } from "@yunoo/client-runtime/state/questionAnswer";
import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import { isClosedQuestionError, thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { T, useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, PlusIcon, XIcon } from "~/icons";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { PendingUserInput } from "~/session-logic";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { TextFieldSpeechControls, useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import {
  dismissedHere,
  forgetUnsentText,
  placeQuestion,
  useUnsentAnswerText,
} from "~/questionAnswers";
import ChatMarkdown from "../../ChatMarkdown";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { AnswerFileList, useAnswerFiles } from "./AnswerFiles";
import { CardLine, ConversationCard, UNDER_TITLE, WaitsForYou } from "./ConversationCard";
import { leaveCursor, takeCursor } from "./movingCursor";
import { usePressGuard } from "./pressGuard";
import { questionChoices, RequestChoices } from "./RequestChoices";
import { REQUEST_LINK_CLASS } from "./RequestCard";
import { UnsentText } from "./UnsentText";
import { useQuestionAnswer } from "./useQuestionAnswer";

/** The keys 1 to 9 pick a choice. */
const DIGITS = 9;

/**
 * A question put to the person, open where it came in the conversation. It is the one place that
 * writes it, in the thread that asks as in the one that waits for its bot.
 */
export function QuestionCard(props: {
  readonly question: PendingUserInput;
  /** The thread that asks, which the answer goes to. */
  readonly threadRef: ScopedThreadRef;
  readonly bot: Bot | null;
  /** The name to show; null for a thread without a bot. */
  readonly name: string | null;
  /** The conversation that shows it, when it waits for the thread that asks. */
  readonly waitedIn: WaitedQuestion["waiting"] | null;
  readonly time: ReactNode;
  readonly cwd: string | undefined;
  /** Set when "See the question" led here: the cursor goes to the answer. */
  readonly takesFocus: boolean;
  readonly onFocusTaken: () => void;
}) {
  const { question, threadRef, bot, name, takesFocus, onFocusTaken } = props;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const mayAnswer = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const answer = useQuestionAnswer({ threadRef, question });
  const { active, index, send, text } = answer;
  const card = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const stopped = question.responseCapability === "not_resumable";
  const sending = send?.status === "sending";
  const closed = send?.status === "closed";
  const [dismissing, setDismissing] = useState(false);
  const locked = sending || closed || dismissing;
  const takesText = active !== null && active.allowCustomAnswer !== false;
  const files = useAnswerFiles({
    environmentId,
    target: takesText && mayAnswer && !stopped ? answer.target : null,
    targets: answer.targets,
  });
  const isMeant = usePressGuard(`${question.requestId}:${index}`);
  const unsent = useUnsentAnswerText((state) => state[answer.key]);

  const { requestId } = question;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the browser's cursor goes with the question to the card that is drawn elsewhere, before the next key
  useLayoutEffect(() => {
    const element = card.current;
    takeCursor(requestId, element, field.current);
    return () => leaveCursor(requestId, element);
  }, [requestId]);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- moves the browser's focus once the card asked for is on the page
  useEffect(() => {
    if (!takesFocus) return;
    const first =
      field.current ?? card.current?.querySelector<HTMLElement>("[data-choices] button");
    (first ?? card.current)?.focus({ preventScroll: true });
    onFocusTaken();
  }, [takesFocus, onFocusTaken]);

  const { waitedIn } = props;
  const { key } = answer;
  const botId = bot?.id ?? null;
  const begun = text !== "" || files.list.length > 0 || sending;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- remembers, in the browser's storage, the conversation that shows what was begun
  useEffect(() => {
    if (!begun) return;
    const { requestId, createdAt, questions } = question;
    placeQuestion(
      key,
      waitedIn === null
        ? null
        : { waiting: waitedIn, threadId, botId, requestId, createdAt, questions },
    );
  }, [begun, key, waitedIn, threadId, botId, question]);

  if (active === null) return null;
  const parts = userInputQuestionParts(question.questions);
  const title = parts.questions[index]?.title ?? active.question;
  const detail = [parts.context, parts.questions[index]?.context ?? null]
    .filter((part) => part !== null && part !== "")
    .join("\n\n");
  const count = question.questions.length;
  const open = mayAnswer && !stopped;
  const choices = questionChoices(active, answer.draft);
  const sendingChoice =
    sending && send.option !== null
      ? active.options.findIndex((option) => optionValue(option) === send.option)
      : null;
  const pick = (at: number) => {
    const option = active.options[at];
    if (option !== undefined && open && !locked) answer.pick(optionValue(option));
  };
  const submit = () => {
    if (open && !locked && answer.ready && isMeant()) answer.advance();
  };
  /** The digits answer only from the card itself: anywhere else they are typed. */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey || !/^[1-9]$/.test(event.key)) return;
    if (event.target instanceof Element && event.target.closest("textarea, input") !== null) return;
    if (Number(event.key) > active.options.length) return;
    event.preventDefault();
    if (isMeant()) pick(Number(event.key) - 1);
  };
  const markdown = (said: string) => (
    <ChatMarkdown
      text={said}
      cwd={props.cwd}
      threadRef={threadRef}
      lineBreaks
      className="text-inherit"
    />
  );
  // The button also stands alone, for a question that takes no text but several choices.
  const hasButton = takesText || !answer.picksAtOnce;

  return (
    <ConversationCard
      ref={card}
      bot={bot}
      environmentId={environmentId}
      who={<WaitsForYou name={name} />}
      time={
        <>
          {count > 1 ? (
            <span className="me-2.5">{gt`${{ step: index + 1 }} of ${{ total: count }}`}</span>
          ) : null}
          {props.time}
        </>
      }
      title={markdown(title)}
      detail={detail === "" ? null : markdown(detail)}
      corner={
        question.dismissible && mayAnswer ? (
          <DismissButton
            threadRef={threadRef}
            question={question}
            disabled={locked}
            onBusy={setDismissing}
          />
        ) : undefined
      }
      aria-label={
        name === null
          ? gt`The agent asks: ${{ question: markdownExcerpt(title) }}`
          : gt`${{ name }} asks: ${{ question: markdownExcerpt(title) }}`
      }
      aria-busy={sending}
      // A click on the card gives it the focus, and with it the digits.
      tabIndex={-1}
      data-question-card={question.requestId}
      // A file, or an answer on its way, holds the message box over a design as a text does.
      data-answer-begun={begun ? "" : undefined}
      aria-keyshortcuts={
        open && active.options.length > 0
          ? active.options
              .slice(0, DIGITS)
              .map((_, at) => at + 1)
              .join(" ")
          : undefined
      }
      onKeyDown={onKeyDown}
      onDragOver={(event) => {
        if (open && !locked && event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!open || locked || event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        files.add([...event.dataTransfer.files]);
      }}
    >
      {choices.length === 0 ? null : open ? (
        <div data-choices="" className="border-t border-nd-line">
          <RequestChoices
            // Its press guard starts anew with each question.
            key={active.id}
            label={markdownExcerpt(title)}
            choices={choices}
            multiple={active.multiSelect}
            disabled={locked}
            shortcuts={{ count: DIGITS, prefix: "" }}
            sending={sendingChoice}
            underTitle={bot !== null}
            onPick={pick}
          />
        </div>
      ) : (
        <ul className="divide-y divide-nd-line border-t border-nd-line">
          {choices.map((choice) => (
            <li
              key={choice.key}
              className={`py-2.5 pe-3.5 ${bot === null ? "ps-3.5" : UNDER_TITLE}`}
            >
              <span className="font-medium">{choice.label}</span>
              {choice.description ? (
                <span className="ms-3 text-nd-text-muted">{choice.description}</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {open && hasButton ? (
        <AnswerLine
          key={active.id}
          ownerKey={`question:${answer.key}:${active.id}`}
          environmentId={environmentId}
          fieldRef={field}
          text={text}
          takesText={takesText}
          multiple={active.multiSelect}
          indented={bot !== null && active.options.length > 0}
          label={
            active.options.length > 0
              ? gt({ context: "field for an answer that is not among the choices" })`Another answer`
              : gt`Your answer`
          }
          forWhom={name}
          locked={locked}
          sending={sending && send.option === null}
          ready={answer.ready}
          isLast={answer.isLast}
          files={files}
          onType={answer.type}
          onSubmit={submit}
          onPrevious={index > 0 ? answer.previous : undefined}
        />
      ) : null}
      {send?.status === "failed" ? (
        <p role="alert" className={`pt-1.5 pe-3.5 pb-2.5 ${bot === null ? "ps-3.5" : UNDER_TITLE}`}>
          {send.message}
        </p>
      ) : null}
      {unsent === undefined ? null : (
        <div
          className={`border-t border-nd-line py-2.5 pe-3.5 ${bot === null ? "ps-3.5" : UNDER_TITLE}`}
        >
          <UnsentText
            text={Object.values(unsent).flat().join("\n\n")}
            onErase={() => forgetUnsentText(answer.key)}
          />
        </div>
      )}
      {stopped ? (
        <CardLine className={`text-nd-text-muted ${bot === null ? "" : UNDER_TITLE}`}>
          <T>The agent has stopped: this request can no longer be answered.</T>
        </CardLine>
      ) : mayAnswer ? null : (
        <CardLine className={`text-nd-text-muted ${bot === null ? "" : UNDER_TITLE}`}>
          <T>This device can read the question, not answer it.</T>
        </CardLine>
      )}
    </ConversationCard>
  );
}

const optionValue = (
  option: { readonly label: string; readonly value?: string | undefined } | undefined,
) => option?.value ?? option?.label ?? "";

/** The last line of an open question: the person's own words, then the button that sends. */
export function AnswerLine(props: {
  readonly ownerKey: string;
  readonly environmentId: EnvironmentId;
  readonly fieldRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly text: string;
  readonly takesText: boolean;
  readonly multiple: boolean;
  readonly indented: boolean;
  readonly label: string;
  readonly forWhom: string | null;
  readonly locked: boolean;
  readonly sending: boolean;
  readonly ready: boolean;
  readonly isLast: boolean;
  /** Undefined for an answer that is only text. */
  readonly files?: ReturnType<typeof useAnswerFiles>;
  readonly onType: (text: string) => void;
  readonly onSubmit: () => void;
  readonly onPrevious: (() => void) | undefined;
}) {
  const { fieldRef, files, label, locked, takesText, text } = props;
  const gt = useGT();
  const picker = useRef<HTMLInputElement>(null);
  const speech = useTextFieldSpeech({
    environmentId: props.environmentId,
    ownerKey: props.ownerKey,
    text,
    textareaRef: fieldRef,
    onTextChange: props.onType,
    disabled: locked || !takesText,
  });
  return (
    <div
      className={`flex flex-col gap-1.5 border-t border-nd-line py-1.75 pe-1.75 focus-within:bg-nd-raised ${props.indented ? UNDER_TITLE : "ps-3.5"}`}
    >
      <div className="flex flex-wrap items-end gap-2">
        {props.onPrevious === undefined ? null : (
          <button
            type="button"
            className={`${REQUEST_LINK_CLASS} h-7.5`}
            disabled={locked}
            onClick={props.onPrevious}
          >
            <ChevronLeftIcon aria-hidden />
            <T>Previous question</T>
          </button>
        )}
        {takesText ? (
          <textarea
            ref={fieldRef}
            rows={1}
            value={text}
            // Turned off, it would lose the cursor that a failed answer needs back.
            readOnly={locked}
            placeholder={props.multiple ? gt`Choose several, or write your answer` : label}
            aria-label={
              props.forWhom === null ? label : gt`${{ label }}, for ${{ name: props.forWhom }}`
            }
            dir="auto"
            onChange={(event) => props.onType(event.currentTarget.value)}
            onPaste={(event) => {
              if (files === undefined || event.clipboardData.files.length === 0) return;
              event.preventDefault();
              files.add([...event.clipboardData.files]);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (!event.repeat) props.onSubmit();
            }}
            className="scroll-mb-[calc(var(--timeline-end-inset,0px)+3rem)] field-sizing-content max-h-32 min-h-7.5 min-w-32 flex-1 resize-none bg-transparent py-1.25 text-nd-text outline-none placeholder:text-nd-text-muted read-only:text-nd-text-muted"
          />
        ) : (
          <p className="min-h-7.5 flex-1 py-1.25 text-nd-text-muted">
            {props.multiple ? <T>You can choose several.</T> : null}
          </p>
        )}
        {takesText ? <TextFieldSpeechControls speech={speech} disabled={locked} /> : null}
        {takesText && files !== undefined ? (
          <>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                files.add([...(event.currentTarget.files ?? [])]);
                event.currentTarget.value = "";
              }}
            />
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Attach files`}
              title={gt`Attach files`}
              disabled={locked}
              onClick={() => picker.current?.click()}
            >
              <PlusIcon aria-hidden />
            </Button>
          </>
        ) : null}
        <Button
          size="sm"
          className="h-7.5 sm:h-7.5"
          variant={props.ready ? "default" : "secondary"}
          disabled={locked || !props.ready}
          onClick={(event) => {
            if (event.detail <= 1) props.onSubmit();
          }}
        >
          {props.sending ? <Spinner aria-hidden /> : null}
          {props.sending ? (
            <T>Sending</T>
          ) : props.isLast ? (
            <T context="button that sends an answer">Send</T>
          ) : (
            <T>Next question</T>
          )}
        </Button>
      </div>
      {files === undefined ? null : <AnswerFileList files={files} disabled={locked} />}
      {files === undefined || files.problem === null ? null : (
        <p role="alert" className="pb-1 text-nd-removed wrap-anywhere">
          {files.problem}
        </p>
      )}
    </div>
  );
}

function DismissButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly question: PendingUserInput;
  readonly disabled: boolean;
  readonly onBusy: (busy: boolean) => void;
}) {
  const { threadRef, question } = props;
  const gt = useGT();
  const m = useMessages();
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [error, setError] = useState<string | null>(null);
  const { environmentId, threadId } = threadRef;
  const key = userInputDraftKey(environmentId, threadId, question.requestId);
  const run = async () => {
    dismissedHere.add(key);
    props.onBusy(true);
    setError(null);
    const result = await dismiss({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, requestId: question.requestId },
    });
    if (result._tag === "Success") return;
    dismissedHere.delete(key);
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    // Closed meanwhile: the card is about to say so.
    if (isClosedQuestionError(failure)) return;
    props.onBusy(false);
    if (failure !== null) {
      setError(thrownErrorMessage(failure, m) ?? gt`Failed to dismiss the question.`);
    }
  };
  return (
    <>
      {error === null ? null : (
        <span role="alert" className="text-nd-removed">
          {error}
        </span>
      )}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        className="-my-0.5 -me-1.5"
        aria-label={gt`Dismiss question without answering`}
        title={gt`Dismiss question without answering`}
        disabled={props.disabled}
        onClick={() => void run()}
      >
        <XIcon aria-hidden />
      </Button>
    </>
  );
}

import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { threadRuntimeIsActive } from "@yunoo/client-runtime/state/models";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { Bot, EnvironmentId, MessageId, ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { SendHorizontalIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { newMessageId } from "~/lib/utils";
import { derivePendingUserInputProgress } from "~/pendingUserInput";
import { derivePendingUserInputs } from "~/session-logic";
import { useThreadShell, useThreadVisibleTurnItems } from "~/state/entities";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { StillBotAvatar } from "../bots/BotAvatar";
import ChatMarkdown from "../ChatMarkdown";
import { ChildApproval } from "../chat/ChildThreadApprovals";
import { ComposerPendingUserInputPanel } from "../chat/ComposerPendingUserInputPanel";
import { ThreadErrorBanner } from "../chat/ThreadErrorBanner";
import { Button } from "../ui/button";
import { InputGroup, InputGroupInput } from "../ui/input-group";
import { Spinner } from "../ui/spinner";

/** The line that asks the bot for a change, which the window's Send button submits too. */
export const SKILL_CHAT_FORM = "skill-chat";

type Answers = {
  readonly requestId: string;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly index: number;
};

/**
 * A bot's thread as a short conversation: its messages beside its face, the user's in bubbles, the
 * approvals and questions it waits on, and what stopped it. The thread itself is the real one;
 * only what shows is less. With `reply`, a line to ask the bot for a change; a trial takes no
 * message, only the answers to its questions.
 */
export function SimpleThread(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly bot: Bot | undefined;
  readonly reply: boolean;
  /** Runs before a message goes, as the bot's turn starts with it; false keeps the message. */
  readonly beforeSend?: () => Promise<boolean>;
  /** The first message is Yunoo's, written for the bot (the versions it brings together). */
  readonly hideFirstRequest?: boolean;
  /** The bot has made nothing yet: what is written answers it, and asks for no change. */
  readonly nothingMade?: boolean;
  /** Said beside the bot's face while it works, until it writes. */
  readonly working?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const items = useThreadVisibleTurnItems(props.threadRef);
  const shell = useThreadShell(props.threadRef);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(props.threadRef));
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // Sent while the bot works: shown at once, until the thread carries them.
  const [queued, setQueued] = useState<ReadonlyArray<{ id: MessageId; text: string }>>([]);
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [responding, setResponding] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const { threadId } = props.threadRef;
  const turnItems = items.map((entry) => entry.item);
  const firstRequest = turnItems.find((item) => item.type === "user_message");
  const messages = turnItems.filter(
    (item) =>
      item.type === "assistant_message" ||
      (props.reply &&
        item.type === "user_message" &&
        !(props.hideFirstRequest === true && item === firstRequest)),
  );
  const carried = new Set(
    turnItems.flatMap((item) => (item.type === "user_message" ? [item.messageId] : [])),
  );
  const waiting = queued.filter((message) => !carried.has(message.id));
  const approvals = pending?.approvals ?? [];
  const question = derivePendingUserInputs(pending?.userInputs ?? [])[0] ?? null;
  const drafts =
    question !== null && answers?.requestId === question.requestId ? answers.drafts : {};
  const index = question !== null && answers?.requestId === question.requestId ? answers.index : 0;
  const runtime = shell?.runtime ?? null;
  const running = threadRuntimeIsActive(runtime);
  const failure =
    !running && runtime?.status === "failed" && runtime.lastError !== null
      ? runtime.lastError
      : null;
  const last = messages.at(-1);
  // Grows as messages come, as the last one streams, and as a question or a failure shows.
  const tail = `${messages.length}:${last?.type === "assistant_message" ? last.text.length : 0}:${waiting.length}:${question?.requestId ?? ""}:${failure ?? ""}`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the newest message in view as the bot writes
  useEffect(() => {
    if (tail !== "") end.current?.scrollIntoView({ block: "end" });
  }, [tail]);
  const failed = (result: Parameters<typeof squashAtomCommandFailure>[0]) =>
    setProblem(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`It did not go.`);

  const turn = async (text: string) => {
    if (shell === null) return false;
    if (props.beforeSend !== undefined && !(await props.beforeSend())) return false;
    const messageId = newMessageId();
    setQueued((now) => [...now, { id: messageId, text }]);
    const result = await startTurn({
      environmentId: props.environmentId,
      input: {
        threadId,
        message: { messageId, role: "user", text, attachments: [] },
        modelSelection: shell.modelSelection,
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        createdAt: new Date().toISOString(),
      },
    });
    if (result._tag === "Success") return true;
    setQueued((now) => now.filter((message) => message.id !== messageId));
    failed(result);
    return false;
  };
  const answer = async (next: Record<string, PendingUserInputDraftAnswer>) => {
    if (question === null) return false;
    const given = buildPendingUserInputAnswers(question.questions, next);
    if (given === null) return false;
    setResponding(true);
    const result = await respond({
      environmentId: props.environmentId,
      input: { threadId, requestId: question.requestId, answers: given },
    });
    setResponding(false);
    if (result._tag === "Success") return true;
    failed(result);
    return false;
  };
  /** The last question takes the answers; an earlier one leads to the next. */
  const advance = (next: Record<string, PendingUserInputDraftAnswer>) => {
    if (question === null) return Promise.resolve(false);
    const progress = derivePendingUserInputProgress(question.questions, next, index);
    if (progress.isLastQuestion) return answer(next);
    if (progress.canAdvance) {
      setAnswers({ requestId: question.requestId, drafts: next, index: index + 1 });
    }
    return Promise.resolve(progress.canAdvance);
  };
  const send = async () => {
    const text = draft.trim();
    if (text === "") return;
    setProblem(null);
    let sent: boolean;
    const asked = question === null ? null : question.questions[index];
    if (question !== null && asked !== undefined && asked !== null) {
      const next = {
        ...drafts,
        [asked.id]: setPendingUserInputCustomAnswer(asked, drafts[asked.id], text),
      };
      setAnswers({ requestId: question.requestId, drafts: next, index });
      sent = await advance(next);
    } else {
      sent = await turn(text);
    }
    // What was typed stays when it did not go.
    if (sent) setDraft("");
  };
  const lastRequest = turnItems.findLast((item) => item.type === "user_message");
  // A trial takes answers only; writing takes a message or an answer.
  const canType = props.reply || question !== null;
  const isAnswer = question !== null || props.nothingMade === true;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-4">
        {messages.map((item) =>
          item.type === "user_message" ? (
            <div
              key={item.id}
              className="ms-16 self-end rounded-2xl bg-muted px-4 py-3 text-sm whitespace-pre-wrap"
            >
              {item.text}
            </div>
          ) : item.type === "assistant_message" ? (
            <div key={item.id} className="flex items-start gap-3">
              {props.bot === undefined ? null : (
                <StillBotAvatar environmentId={props.environmentId} bot={props.bot} size={28} />
              )}
              <div className="min-w-0 flex-1 text-sm">
                <ChatMarkdown text={item.text} cwd={undefined} />
              </div>
            </div>
          ) : null,
        )}
        {waiting.map((message) => (
          <div key={message.id} className="ms-16 flex flex-col items-end gap-1 self-end">
            <div className="rounded-2xl bg-muted px-4 py-3 text-sm whitespace-pre-wrap opacity-70">
              {message.text}
            </div>
            <span className="text-xs text-muted-foreground">
              <T>Waiting</T>
            </span>
          </div>
        ))}
        {props.working === undefined ||
        !running ||
        approvals.length > 0 ||
        question !== null ||
        (last?.type === "assistant_message" && last.streaming) ? null : (
          <div role="status" className="flex items-center gap-3">
            {props.bot === undefined ? null : (
              <StillBotAvatar environmentId={props.environmentId} bot={props.bot} size={28} />
            )}
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner aria-hidden size="sm" />
              {props.working}
            </span>
          </div>
        )}
        {approvals.map((approval) => (
          <ChildApproval
            key={approval.requestId}
            entry={{ thread: props.threadRef, title: props.bot?.name ?? "", approval }}
          />
        ))}
        {question === null ? null : (
          <ComposerPendingUserInputPanel
            pendingUserInputs={[question]}
            cwd={undefined}
            threadRef={props.threadRef}
            respondingRequestIds={responding ? [question.requestId] : []}
            answers={drafts}
            questionIndex={index}
            onToggleOption={(questionId, value) => {
              const asked = question.questions.find((entry) => entry.id === questionId);
              if (asked === undefined) return false;
              setAnswers({
                requestId: question.requestId,
                drafts: {
                  ...drafts,
                  [questionId]: togglePendingUserInputOptionSelection(
                    asked,
                    drafts[questionId],
                    value,
                  ),
                },
                index,
              });
              return true;
            }}
            onAdvance={() => void advance(drafts)}
            onDismiss={(requestId) =>
              void dismiss({ environmentId: props.environmentId, input: { threadId, requestId } })
            }
          />
        )}
        {failure === null ? null : (
          <div className="flex flex-col items-center gap-2">
            <ThreadErrorBanner
              error={failure}
              errorClass={runtime?.lastErrorClass ?? null}
              errorCode={runtime?.lastErrorCode ?? null}
            />
            {lastRequest === undefined ? null : (
              <Button size="sm" variant="outline" onClick={() => void turn(lastRequest.text)}>
                <T>Try again</T>
              </Button>
            )}
          </div>
        )}
        <div ref={end} />
      </div>
      {problem === null ? null : (
        <p role="alert" className="pb-2 text-sm text-destructive-foreground">
          {problem}
        </p>
      )}
      {!props.reply && running ? (
        <div className="flex justify-end pb-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void interrupt({ environmentId: props.environmentId, input: { threadId } })
            }
          >
            <T>Stop</T>
          </Button>
        </div>
      ) : null}
      {canType ? (
        <form
          id={props.reply ? SKILL_CHAT_FORM : undefined}
          className="pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <InputGroup variant="filled" size="xl">
            <InputGroupInput
              value={draft}
              aria-label={isAnswer ? gt`Answer` : gt`Ask for a change`}
              placeholder={
                isAnswer
                  ? gt`Answer ${{ name: props.bot?.name ?? "" }}`
                  : gt`Ask ${{ name: props.bot?.name ?? "" }} for a change`
              }
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
            <Button
              type="submit"
              size="icon-sm"
              variant="ghost"
              className="me-1"
              disabled={draft.trim() === "" || responding}
              aria-label={gt`Send`}
            >
              <SendHorizontalIcon />
            </Button>
          </InputGroup>
        </form>
      ) : messages.length === 0 && approvals.length === 0 && failure === null ? (
        <p role="status" className="m-auto text-sm text-muted-foreground">
          <T>
            <Var>{props.bot?.name ?? ""}</Var> is trying it.
          </T>
        </p>
      ) : null}
    </div>
  );
}

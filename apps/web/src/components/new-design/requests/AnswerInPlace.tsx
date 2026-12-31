import { botTaskState } from "@yunoo/client-runtime/state/botRequests";
import type { Bot, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import { useEffect, useRef } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useThreadShell } from "~/state/entities";
import { BotFace } from "../../bots/BotFace";
import { Button } from "../../ui/button";
import { CardLine, UNDER_TITLE } from "./ConversationCard";
import { usePressGuard } from "./pressGuard";
import { AnswerLine } from "./QuestionCard";
import { useAnswerInPlace } from "./useAnswerInPlace";

export const WillAnswer = ({ name }: { readonly name: string }) => (
  <T>
    <Var>
      <bdi>{name}</bdi>
    </Var>{" "}
    will answer. There is nothing for you to do.
  </T>
);

/** Whether the bot asked is at work on its answer, or its last words are about to be one. */
export function useBotWillAnswer(taskRef: ScopedThreadRef | null, askedAt: string): boolean {
  const now = Date.parse(useNowMinute());
  const shell = useThreadShell(taskRef);
  const task = shell === null ? null : botTaskState({ createdAt: askedAt }, shell, true, now).kind;
  // The reply arrives a moment after the turn that wrote it.
  return (
    task === "working" ||
    task === "queued" ||
    (task === "ending" && shell?.latestRun?.status === "completed")
  );
}

/**
 * The last lines of a question from one bot to another while it waits: who will answer, and the
 * person's way to answer first. In the task that has the question as in the thread that asked.
 */
export function AnswerInPlace(props: {
  readonly environmentId: EnvironmentId;
  readonly questionId: string;
  /** The task of the bot that has to answer. */
  readonly taskRef: ScopedThreadRef | null;
  readonly askedAt: string;
  readonly askerName: string;
  /** Null for a bot that is gone. */
  readonly to: Bot | null;
  readonly toName: string;
  /** Whether the lines stand under a face as wide as the card's. */
  readonly underFace: boolean;
  /** Told before the field opens or closes, to keep the button where it was pressed. */
  readonly onToggle: () => void;
}) {
  const { askerName, environmentId, questionId, taskRef, to, toName, underFace } = props;
  const gt = useGT();
  const answer = useAnswerInPlace(environmentId, questionId);
  const willAnswer = useBotWillAnswer(taskRef, props.askedAt);
  const { open, send } = answer;
  const field = useRef<HTMLTextAreaElement>(null);
  const asksFocus = useRef(false);
  const isMeant = usePressGuard(String(open));
  const sending = send?.status === "sending";
  const locked = sending || send?.status === "closed";
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- moves the browser's focus once the field that was asked for is on the page
  useEffect(() => {
    if (open && asksFocus.current) {
      field.current?.focus({ preventScroll: true });
      // Out from under the message field, when the button was right above it.
      field.current?.scrollIntoView({ block: "nearest" });
    }
    asksFocus.current = false;
  }, [open]);
  const asker = <bdi>{askerName}</bdi>;
  const replaced = <bdi>{toName}</bdi>;
  return (
    <>
      <CardLine className="text-nd-text-muted first:border-t-0">
        {to === null ? null : (
          <span className={underFace ? "mx-1.75" : undefined}>
            <BotFace environmentId={environmentId} bot={to} size={18} state="idle" />
          </span>
        )}
        <p className="min-w-0 flex-1 wrap-anywhere">
          {open ? (
            <T>
              <Var>{asker}</Var> will get your answer instead of the one from <Var>{replaced}</Var>.
            </T>
          ) : willAnswer ? (
            <WillAnswer name={toName} />
          ) : (
            <T>
              <Var>{replaced}</Var> has not answered yet.
            </T>
          )}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="h-7.5 max-w-3/5 sm:h-7.5"
          disabled={locked}
          onClick={(event) => {
            // The second press of a pair is not for the button that took the first one's place, and
            // it took the focus.
            if (event.detail > 1) return field.current?.focus();
            props.onToggle();
            answer.setOpen(!open);
            asksFocus.current = !open;
          }}
        >
          <span className="truncate">
            {open ? gt`Let ${{ name: toName }} answer` : gt`Answer in its place`}
          </span>
        </Button>
      </CardLine>
      {open ? (
        <AnswerLine
          ownerKey={answer.key}
          environmentId={environmentId}
          fieldRef={field}
          text={answer.text}
          takesText
          multiple={false}
          indented={underFace}
          label={gt`Your answer`}
          forWhom={askerName}
          locked={locked}
          sending={locked}
          ready={answer.ready}
          isLast
          onType={answer.type}
          onSubmit={() => {
            if (isMeant()) void answer.submit();
          }}
          onPrevious={undefined}
        />
      ) : null}
      {send?.status === "failed" || (open && answer.tooLong) ? (
        <p role="alert" className={`pt-1.5 pe-3.5 pb-2.5 ${underFace ? UNDER_TITLE : "ps-3.5"}`}>
          {send?.status === "failed" ? (
            send.message
          ) : (
            <T>This answer is too long to send. Shorten it.</T>
          )}
        </p>
      ) : null}
    </>
  );
}

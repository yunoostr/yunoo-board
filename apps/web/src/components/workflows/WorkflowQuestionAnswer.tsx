import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  isWorkflowRefusal,
  isWorkflowRequestError,
  workflowAnswerHeldText,
  readWorkflowQuestion,
  workflowAnswerNotTakenText,
  workflowPausedQuestionText,
  type WorkflowQuestionChoice,
} from "@yunoo/client-runtime/workflows";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type WorkflowQuestion,
  workflowQuestionKey,
} from "@yunoo/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { workflowReasonsAtom } from "../../state/workflowAnswers";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** A workflow's question, its answers and what became of the one given. Both designs use it. */
export function useWorkflowAnswer(
  props: Pick<
    Parameters<typeof WorkflowQuestionAnswer>[0],
    "environmentId" | "question" | "outlivesQuestion" | "isClosed" | "onAnswered"
  >,
) {
  const { environmentId, question } = props;
  const gt = useGT();
  const m = useMessages();
  const view = readWorkflowQuestion(question);
  const key = workflowQuestionKey(question);
  const [reasons, setReasons] = useAtom(workflowReasonsAtom(environmentId));
  const reason = reasons.get(key) ?? null;
  const setReason = (next: string | null) =>
    setReasons((current) => {
      const kept = new Map(current);
      if (next === null) kept.delete(key);
      else kept.set(key, next);
      return kept;
    });
  const [busy, setBusy] = useState(false);
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{
    readonly text: string;
    /** The question took another answer or was closed: it takes no other. */
    readonly isFinal: boolean;
  } | null>(null);
  const canAnswer = useAtomValue(
    serverEnvironment.answerWorkflowQuestion.permissionAtom(environmentId),
  );
  const isDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const answer = useAtomCommand(serverEnvironment.answerWorkflowQuestion, {
    label: "workflow answer",
    reportFailure: false,
  });
  const mounted = useRef(true);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- an answer's reply has to know whether the person is still on its question
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refused = (failure: ReturnType<typeof squashAtomCommandFailure>, isLost: boolean) => {
    const isAnswered = isWorkflowRequestError(failure) && failure.isAnswered === true;
    const isFinal = isAnswered || (isWorkflowRequestError(failure) && failure.isClosed === true);
    const held = workflowAnswerHeldText(failure, m);
    const text = isFinal
      ? workflowAnswerNotTakenText({ title: view.title, isAnswered }, m)
      : isLost
        ? gt`No answer came. Look at where the run is before you try again.`
        : (held ?? (failure instanceof Error ? failure.message : String(failure)));
    // Held, the question stays open: said here, all of what to do is read.
    if ((props.outlivesQuestion === true || held !== null) && mounted.current) {
      return setRefusal({ text, isFinal });
    }
    toastManager.add(
      stackedThreadToast(
        isFinal || isLost
          ? { type: "warning", title: text }
          : { type: "error", title: gt`Could not answer the question`, description: text },
      ),
    );
  };
  const choose = async (choice: WorkflowQuestionChoice) => {
    if (busy) return;
    const given = reason?.trim() ?? "";
    // The server refuses it without a reason, so the field opens and says so instead.
    if (choice.requireReason && given === "") {
      setReasonFor(choice.value);
      if (reason === null) setReason("");
      return;
    }
    setBusy(true);
    setRefusal(null);
    const result = await answer({
      environmentId,
      input: {
        runId: question.runId,
        name: question.name,
        choice: choice.value,
        ...(given === "" ? {} : { reason: given }),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      // Sent and never answered, it may have been taken: another one is then refused.
      return refused(failure, isAtomCommandInterrupted(result) || !isWorkflowRefusal(failure));
    }
    setReason(null);
    if (mounted.current) props.onAnswered?.();
  };

  // The question can close before the reply to its answer is here: that reply says what happened.
  const isOver = refusal?.isFinal === true || (props.isClosed === true && !busy);
  const canChoose = !isOver && !isDenied;
  return {
    busy,
    canAnswer,
    canChoose,
    choose,
    isDenied,
    isOver,
    reason,
    reasonFor,
    refusal,
    setReason,
    view,
  };
}

/** What a workflow's question says, and the ways to answer it, wherever it is shown. */
export function WorkflowQuestionAnswer(props: {
  readonly environmentId: EnvironmentId;
  readonly question: WorkflowQuestion;
  readonly size?: "sm" | "default";
  /**
   * The view stays once the question has closed, and says here what became of an answer. Else a
   * message over the page says it, except when the question stays open.
   */
  readonly outlivesQuestion?: boolean;
  /** Its run is paused, so an answer is not all it needs to go on. */
  readonly isPaused: boolean;
  /** The question no longer waits: what it said stays, with no choice left to make. */
  readonly isClosed?: boolean;
  /** The server took the answer, and the person is still here. */
  readonly onAnswered?: () => void;
  /** Another way on, beside the reason. */
  readonly aside?: ReactNode;
}) {
  const { size = "sm" } = props;
  const gt = useGT();
  const m = useMessages();
  const {
    busy,
    canAnswer,
    canChoose,
    choose,
    isDenied,
    isOver,
    reason,
    reasonFor,
    refusal,
    setReason,
    view,
  } = useWorkflowAnswer(props);
  return (
    <>
      {view.body ? (
        <ChatMarkdown text={view.body} cwd={undefined} className="mt-1 text-sm" />
      ) : null}
      {view.links.length === 0 ? null : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {view.links.map((link) => (
            <Button
              key={`${link.label}:${link.url}`}
              size="sm"
              variant="outline"
              render={<a href={link.url} target="_blank" rel="noreferrer" />}
            >
              {link.label}
              <ExternalLinkIcon aria-hidden />
            </Button>
          ))}
        </div>
      )}
      {props.isPaused && !isOver ? (
        <p className="mt-2 text-sm text-muted-foreground">{workflowPausedQuestionText(m)}</p>
      ) : null}
      {canChoose ? (
        <div className="mt-2.5 flex flex-wrap items-start gap-2">
          {view.choices.map((choice, index) => (
            <div key={choice.value} className="flex flex-col items-start gap-1">
              <Button
                size={size}
                variant={index === 0 ? "default" : "outline"}
                disabled={busy || !canAnswer}
                onClick={() => void choose(choice)}
              >
                {choice.value}
              </Button>
              {choice.description === null ? null : (
                <span className="max-w-60 text-xs text-muted-foreground">{choice.description}</span>
              )}
            </div>
          ))}
        </div>
      ) : null}
      {!isOver && isDenied ? (
        <p className="mt-2.5 text-sm text-muted-foreground">
          <T>This connection can read the question, not answer it.</T>
        </p>
      ) : null}
      {(canChoose && reason === null) || props.aside != null ? (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {canChoose && reason === null ? (
            <button
              type="button"
              disabled={busy}
              className="cursor-pointer hover:text-foreground disabled:cursor-default"
              onClick={() => setReason("")}
            >
              <T>Add a reason</T>
            </button>
          ) : null}
          {props.aside}
        </div>
      ) : null}
      {reason === null || (!canChoose && reason.trim() === "") ? null : (
        <div className="mt-2">
          <Input
            size="sm"
            autoFocus={canChoose && reason === ""}
            value={reason}
            disabled={busy || (canChoose && !canAnswer)}
            // What was typed can still be read and copied once the question is over.
            readOnly={!canChoose}
            aria-label={gt`Reason for ${{ title: view.title }}`}
            placeholder={gt`Why, in a sentence. It goes with whichever answer you pick.`}
            onChange={(event) => setReason(event.currentTarget.value)}
          />
          {!canChoose || reasonFor === null || reason.trim() !== "" ? null : (
            <p className="mt-1 text-xs text-muted-foreground">
              <T>
                <Var>{reasonFor}</Var> needs a reason.
              </T>
            </p>
          )}
        </div>
      )}
      {refusal !== null ? (
        <p role="alert" className="mt-2 text-sm text-destructive-foreground wrap-anywhere">
          {refusal.text}
        </p>
      ) : isOver ? (
        <p role="status" className="mt-2.5 text-sm text-muted-foreground">
          <T>This question no longer waits for you.</T>
        </p>
      ) : null}
    </>
  );
}

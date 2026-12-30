import type { EnvironmentWorkflowQuestion } from "@yunoo/client-runtime/state/codeWorkflows";
import { workflowPausedQuestionText } from "@yunoo/client-runtime/workflows";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronRightIcon, CodeIcon, ExternalLinkIcon } from "lucide-react";
import { useContext } from "react";

import { InboxActionsHeld } from "../../inbox/InboxActions";
import { Input } from "../../ui/input";
import { useWorkflowAnswer } from "../../workflows/WorkflowQuestionAnswer";
import {
  REQUEST_LINK_CLASS,
  RequestButton,
  RequestCard,
  RequestError,
  RequestFooter,
  RequestOutcome,
} from "../requests/RequestCard";
import { RequestChoices } from "../requests/RequestChoices";
import { RequestIcon } from "./RequestIcon";
import {
  REQUEST_FROM_LINK_CLASS,
  RequestContext,
  RequestFrom,
  RequestPage,
  RequestTitle,
} from "./RequestPage";

/** A question of a workflow written in code, with its numbered answers. */
export function WorkflowRequest(props: {
  readonly entry: EnvironmentWorkflowQuestion;
  readonly showEnvironment: boolean;
  readonly closed: boolean;
  readonly onSent: () => void;
}) {
  const { environmentId, item } = props.entry;
  const gt = useGT();
  const m = useMessages();
  const held = useContext(InboxActionsHeld);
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
  } = useWorkflowAnswer({
    environmentId,
    question: item.question,
    outlivesQuestion: true,
    isClosed: props.closed,
    onAnswered: props.onSent,
  });
  const disabled = busy || !canAnswer || held;
  return (
    <RequestPage>
      <RequestFrom
        picture={<RequestIcon icon={CodeIcon} size="large" />}
        name={item.run.workflow}
        environmentId={props.showEnvironment ? environmentId : null}
      >
        <Link
          to="/automations/$environmentId/code"
          params={{ environmentId }}
          search={{ workflow: item.run.workflow, run: item.run.runId }}
          className={REQUEST_FROM_LINK_CLASS}
        >
          {gt`See the run`}
          <ChevronRightIcon aria-hidden />
        </Link>
      </RequestFrom>
      <RequestTitle>{view.title}</RequestTitle>
      {view.body ? <RequestContext text={view.body} environmentId={environmentId} /> : null}
      {view.links.length === 0 ? null : (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {view.links.map((link) => (
            <RequestButton
              key={`${link.label}:${link.url}`}
              render={<a href={link.url} target="_blank" rel="noreferrer" />}
            >
              {link.label}
              <ExternalLinkIcon aria-hidden />
            </RequestButton>
          ))}
        </div>
      )}
      {item.run.status === "paused" && !isOver ? (
        <p className="mt-3 text-nd-text-muted">{workflowPausedQuestionText(m)}</p>
      ) : null}
      {canChoose ? (
        <RequestCard className="mt-4">
          <RequestChoices
            choices={view.choices.map((choice) => ({
              key: choice.value,
              label: choice.value,
              description: choice.description,
              ...(choice.requireReason ? { note: gt`Needs a reason` } : {}),
              selected: false,
            }))}
            disabled={disabled}
            label={view.title}
            onPick={(index) => {
              const choice = view.choices[index];
              if (choice !== undefined) void choose(choice);
            }}
          />
        </RequestCard>
      ) : null}
      {!isOver && isDenied ? (
        <p className="mt-4 text-nd-text-muted">
          <T>This connection can read the question, not answer it.</T>
        </p>
      ) : null}
      {canChoose && reason === null ? (
        <RequestFooter>
          <button
            type="button"
            disabled={disabled}
            className={REQUEST_LINK_CLASS}
            onClick={() => setReason("")}
          >
            <T>Add a reason</T>
          </button>
        </RequestFooter>
      ) : null}
      {reason === null || (!canChoose && reason.trim() === "") ? null : (
        <div className="mt-2">
          <Input
            autoFocus={canChoose && reason === ""}
            value={reason}
            disabled={canChoose && disabled}
            // What was typed can still be read and copied once the question is over.
            readOnly={!canChoose}
            aria-label={gt`Reason for ${{ title: view.title }}`}
            placeholder={gt`Why, in a sentence. It goes with whichever answer you pick.`}
            onChange={(event) => setReason(event.currentTarget.value)}
          />
          {!canChoose || reasonFor === null || reason.trim() !== "" ? null : (
            <p className="mt-1 text-xs text-nd-text-muted">
              <T>
                <Var>{reasonFor}</Var> needs a reason.
              </T>
            </p>
          )}
        </div>
      )}
      {refusal !== null ? (
        <RequestError>{refusal.text}</RequestError>
      ) : isOver ? (
        <RequestOutcome>
          <T>This question no longer waits for you.</T>
        </RequestOutcome>
      ) : null}
    </RequestPage>
  );
}

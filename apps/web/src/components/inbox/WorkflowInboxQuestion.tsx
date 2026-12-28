import { readWorkflowQuestion } from "@yunoo/client-runtime/workflows";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowRightIcon, CodeIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import type { EnvironmentWorkflowQuestion } from "@yunoo/client-runtime/state/codeWorkflows";
import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { WorkflowQuestionAnswer } from "../workflows/WorkflowQuestionAnswer";
import { InboxAge } from "./InboxItemParts";

function WorkflowIcon(props: { readonly className: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
        props.className,
      )}
    >
      <CodeIcon className="size-1/2" />
    </span>
  );
}

/** A question of a workflow written in code, in the list. */
export function WorkflowInboxRow(props: {
  readonly entry: EnvironmentWorkflowQuestion;
  readonly showEnvironment: boolean;
  readonly selected: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { environmentId, item } = props.entry;
  return (
    <li>
      <button
        type="button"
        data-testid={`inbox-workflow-${item.question.runId}`}
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onOpen}
        className={cn(
          "flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          props.selected && "bg-accent",
        )}
      >
        <span aria-hidden className="flex h-6 w-2 shrink-0 items-center justify-center">
          <span className="size-2 rounded-full bg-info" />
        </span>
        <WorkflowIcon className="size-6" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate font-mono">{item.run.workflow}</span>
            <span className="shrink-0">
              <InboxAge createdAt={item.createdAt} />
            </span>
          </span>
          <span className="line-clamp-2 font-semibold wrap-anywhere">
            {readWorkflowQuestion(item.question).title}
          </span>
          <span className="line-clamp-2 text-xs text-muted-foreground">
            {gt`The workflow waits for your answer to go on.`}
          </span>
          {props.showEnvironment ? (
            <span className="flex items-center gap-2 text-xs">
              <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** The question, with its answers and the way to the run that asks it. */
export function WorkflowInboxDetail(props: {
  readonly entry: EnvironmentWorkflowQuestion;
  readonly showEnvironment: boolean;
  /** It left the list while on screen: it takes no answer any more. */
  readonly closed: boolean;
  /** The owner answered: the next request opens. */
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const { environmentId, item } = props.entry;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 scrollbar-gutter-both md:p-6">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-3">
        <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <WorkflowIcon className="size-5" />
          <span className="truncate font-mono">{item.run.workflow}</span>
          {props.showEnvironment ? (
            <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
          ) : null}
        </p>
        <h2 className="text-lg font-semibold wrap-anywhere">
          {readWorkflowQuestion(item.question).title}
        </h2>
        <div>
          <WorkflowQuestionAnswer
            environmentId={environmentId}
            question={item.question}
            isPaused={item.run.status === "paused"}
            size="default"
            outlivesQuestion
            isClosed={props.closed}
            onAnswered={props.onSent}
          />
        </div>
        <Link
          to="/automations/$environmentId/code"
          params={{ environmentId }}
          search={{ workflow: item.run.workflow, run: item.run.runId }}
          className="inline-flex items-center gap-1 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {gt`See the run`}
          <ArrowRightIcon aria-hidden className="size-3.5" />
        </Link>
      </div>
    </div>
  );
}

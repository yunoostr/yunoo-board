import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, WorkflowIcon } from "lucide-react";
import { useContext } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { workflowRunLink } from "~/lib/workflowRunLink";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { useFailureText } from "../../automations/automationRunText";
import { AnswersAhead, givenAnswer } from "../../inbox/AnswersAhead";
import {
  FailureBody,
  QuestionBody,
  useAutomationRequest,
  useItemTitle,
  useOriginText,
  useOutcomeText,
  useRequestBot,
  useRequestRun,
} from "../../inbox/AutomationInbox";
import { InboxActionsHeld } from "../../inbox/InboxActions";
import { InboxItemAvatar } from "../../inbox/InboxItemParts";
import { askedIn } from "../../inbox/questionBlocks";
import { issueTrackerPresentation } from "../../issue/issuePresentation";
import {
  AnswerButton,
  REQUEST_LINK_CLASS,
  RequestButton,
  RequestError,
  RequestFooter,
  RequestFooterSpace,
  RequestOutcome,
} from "../requests/RequestCard";
import { ChangesAhead } from "./ChangesAhead";
import { RequestIcon } from "./RequestIcon";
import { REQUEST_FROM_LINK_CLASS, RequestFrom, RequestPage, RequestTitle } from "./RequestPage";

/** What an automation asks or says, all it leads to, and the ways to answer it. */
export function AutomationRequest(props: {
  readonly entry: EnvironmentAutomationItem;
  readonly showEnvironment: boolean;
  /** It left the list while on screen: shown as it ended, with no choice left to make. */
  readonly closed: boolean;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const { environmentId, item } = props.entry;
  const held = useContext(InboxActionsHeld);
  const outcome = useOutcomeText(item);
  const run = useRequestRun(props.entry, item.kind === "approval" && givenAnswer(item) !== null);
  const stepFailure = useFailureText();
  const title = useItemTitle(item);
  const originText = useOriginText();
  const asked = item.kind === "approval" ? askedIn(item) : null;
  const asker = useRequestBot(props.entry);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const request = useAutomationRequest(props.entry, props.onSent);
  const { close, decide, error, isStuck } = request;
  const disabled = request.disabled || held;
  const isOver = item.doneAt !== null || props.closed;
  const isWaiting = item.kind === "approval" && item.outcome === null && !props.closed;
  const approve = item.kind === "approval" ? item.approveLabel || gt`Approve` : "";
  const refuse = item.kind === "approval" ? item.refuseLabel || gt`Refuse` : "";
  const mayStillWork = item.kind === "message" ? item.mayStillWork : undefined;
  const workflowRunId =
    item.kind === "message"
      ? (item.pausedWorkflow?.runId ?? mayStillWork?.workflow?.runId)
      : undefined;
  const itsRun = (
    <RequestButton
      render={
        <Link
          to="/automations/$environmentId/$automationId/runs/$runId"
          params={{ environmentId, automationId: item.automationId, runId: item.runId }}
        />
      }
    >
      {gt`See the run`}
    </RequestButton>
  );
  const workflowRun =
    workflowRunId === undefined ? null : (
      <RequestButton
        variant={isOver ? "outline" : "default"}
        render={<Link {...workflowRunLink(environmentId, { runId: workflowRunId })} />}
      >
        {gt`Open the workflow's run`}
      </RequestButton>
    );
  const automation = { env: environmentId, id: item.automationId };

  return (
    <RequestPage>
      <RequestFrom
        picture={
          asker === null ? (
            <RequestIcon icon={WorkflowIcon} size="large" />
          ) : (
            <InboxItemAvatar
              environmentId={asker.environmentId}
              bot={asker.bot}
              state={isWaiting ? "waiting" : "idle"}
              size={36}
              className="size-9"
            />
          )
        }
        name={asker?.bot.name ?? gt`Automation`}
        environmentId={props.showEnvironment ? environmentId : null}
      >
        <Link to="/automations" search={automation} className={REQUEST_FROM_LINK_CLASS}>
          <span className="truncate">{item.automationName}</span>
          <ChevronRightIcon aria-hidden />
        </Link>
      </RequestFrom>
      <RequestTitle>{title}</RequestTitle>
      {asked?.titleFrom === undefined ? null : (
        <p className="mt-1 text-xs text-nd-text-muted">{originText(asked.titleFrom, true)}</p>
      )}
      <div className="mt-1 flex flex-col gap-2 text-nd-body text-nd-text-muted empty:hidden [&_p]:text-nd-body [&_blockquote]:text-nd-body [&_blockquote]:text-nd-text">
        <QuestionBody parts={asked?.body ?? []} />
        {/* Two requests of one automation say which issue or pull request each is about. */}
        {item.kind === "failure" || item.about === undefined ? null : (
          <a
            href={item.about.url}
            target="_blank"
            rel="noreferrer"
            className="self-start underline underline-offset-2 hover:text-nd-text"
          >
            {gt`Started by ${{ item: item.about.name }}`}
          </a>
        )}
        {item.kind === "failure" ? <FailureBody item={item} /> : null}
        {mayStillWork === undefined ? null : (
          <p className="wrap-anywhere">
            {stepFailure.long({
              code: "mayStillWork",
              name: mayStillWork.machine,
              notAsked: mayStillWork.notAsked,
            })}
          </p>
        )}
        {item.kind === "runFailed" && stepFailure.isExplained(item.failure) ? (
          <p className="wrap-anywhere">{stepFailure.long(item.failure)}</p>
        ) : null}
        {item.kind === "runFailed" && item.passes !== undefined && !isOver ? (
          <p>
            {gt`They stopped for the same reason, and each one waits for you. This is about the latest.`}
          </p>
        ) : null}
      </div>
      {item.kind !== "approval" ? null : givenAnswer(item) === null ? (
        item.outcome === null ? (
          <ChangesAhead
            environmentId={environmentId}
            item={item}
            approve={approve}
            refuse={refuse}
          />
        ) : null
      ) : (
        <div className="mt-4">
          <AnswersAhead environmentId={environmentId} item={item} run={run} />
        </div>
      )}
      {outcome !== null ? (
        <RequestOutcome refused={item.kind !== "approval" || item.outcome !== "approved"}>
          {outcome}
        </RequestOutcome>
      ) : props.closed ? (
        <RequestOutcome>{gt`This request no longer waits for you.`}</RequestOutcome>
      ) : null}
      {item.kind === "approval" && isWaiting ? (
        <>
          <RequestFooter>
            <Link to="/automations" search={automation} className={REQUEST_LINK_CLASS}>
              {gt`See the automation`}
            </Link>
            <RequestFooterSpace />
            <AnswerButton
              className="h-auto min-h-(--nd-control-height) max-w-full whitespace-normal"
              disabled={disabled}
              onAnswer={() => void decide(false)}
            >
              {refuse}
            </AnswerButton>
            <AnswerButton
              variant="default"
              className="h-auto min-h-(--nd-control-height) max-w-full whitespace-normal"
              disabled={disabled}
              onAnswer={() => void decide(true)}
            >
              {approve}
            </AnswerButton>
          </RequestFooter>
          {item.deadline === null ? null : (
            <p className="mt-3 text-xs text-nd-text-muted">
              {gt`Without an answer by ${{ deadline: formatDateTimeTimestamp(item.deadline, timestampFormat) }}, the automation decides by itself.`}
            </p>
          )}
        </>
      ) : null}
      {isOver && workflowRun !== null ? (
        <RequestFooter>
          <RequestFooterSpace />
          {workflowRun}
        </RequestFooter>
      ) : null}
      {item.kind !== "approval" && !isOver ? (
        <RequestFooter>
          <RequestFooterSpace />
          <AnswerButton disabled={disabled} onAnswer={() => void close()}>
            {mayStillWork === undefined ? gt`Put away` : gt`The bot has stopped, close the step`}
          </AnswerButton>
          {item.kind === "failure" &&
          (item.trouble === "disconnected" || item.trouble === "missingTool") ? (
            <RequestButton
              variant="default"
              render={<Link to="/settings/source-control" search={{ machine: environmentId }} />}
            >
              {item.trouble === "missingTool"
                ? gt`See how to install it`
                : gt`Reconnect ${{ service: issueTrackerPresentation(item.service).providerName }}`}
            </RequestButton>
          ) : null}
          {item.kind === "failure" &&
          (item.trouble === "missingState" || item.trouble === "missingLabel") ? (
            <RequestButton
              variant="default"
              render={<Link to="/automations" search={automation} />}
            >
              {gt`Edit the automation`}
            </RequestButton>
          ) : null}
          {workflowRun}
          {item.kind === "runFailed" ||
          (mayStillWork !== undefined && mayStillWork.workflow === undefined)
            ? itsRun
            : null}
        </RequestFooter>
      ) : null}
      <RequestError>{error}</RequestError>
      {isStuck && !isOver ? <RequestFooter>{itsRun}</RequestFooter> : null}
    </RequestPage>
  );
}

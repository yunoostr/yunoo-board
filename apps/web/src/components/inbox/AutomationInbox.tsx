import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import { workflowRunLink } from "~/lib/workflowRunLink";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  answerToStuckRunText,
  isAnswerToStuckRun,
  workflowAnswerHeldText,
  workflowNotDoneText,
} from "@yunoo/client-runtime/workflows";
import {
  AuthOrchestrationOperateScope,
  type AutomationInboxItem,
  type AutomationQuestionPart,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { plural, part as gtPart, useGT, useLocale, useMessages } from "gt-react";
import { ArrowRightIcon, WorkflowIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { useProjects } from "~/state/entities";
import { automationInbox } from "~/state/inbox";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { StillBotAvatar } from "../bots/BotAvatar";
import { issueTrackerPresentation } from "../issue/issuePresentation";
import { Button } from "../ui/button";
import { useFailureText as useStepFailureText } from "../automations/automationRunText";
import { useWithheldText } from "../automations/withheldText";
import { AnswersAhead, givenAnswer, useNamedBot } from "./AnswersAhead";
import { InboxAge, InboxItemAvatar } from "./InboxItemParts";
import { askedIn, questionBlocks } from "./questionBlocks";

function AutomationIcon(props: { readonly className: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
        props.className,
      )}
    >
      <WorkflowIcon className="size-1/2" />
    </span>
  );
}

/** The sentence a request ended on, or null while it still waits. */
export function useOutcomeText(item: AutomationInboxItem) {
  const gt = useGT();
  if (item.kind === "runFailed") {
    return item.doneAt === null
      ? null
      : (item.passes ?? 1) > 1
        ? gt`This message is put away: its runs went on or were stopped, or you put it away.`
        : gt`This message is put away: its run went on or was stopped, or you put it away.`;
  }
  if (item.kind === "message" && item.mayStillWork !== undefined) {
    return item.doneAt === null
      ? null
      : gt`The step is closed: the bot has stopped, or you said it has.`;
  }
  // Its run went on or ended: nobody put it away.
  if (
    item.kind === "message" &&
    (item.pausedWorkflow !== undefined || item.waitsFor !== undefined)
  ) {
    return item.doneAt === null ? null : gt`This message is put away.`;
  }
  if (item.kind !== "approval") {
    return item.doneAt === null ? null : gt`You put this message away.`;
  }
  switch (item.outcome) {
    case null:
      return null;
    // The choice in its own words, such as "Close VEL-48", when it had some.
    case "approved":
      return item.approveLabel === ""
        ? gt`You approved. The automation went on.`
        : gt`You chose “${{ choice: item.approveLabel }}”. The automation went on.`;
    case "refused":
      return item.refuseLabel === ""
        ? gt`You refused. The automation took the other path.`
        : gt`You chose “${{ choice: item.refuseLabel }}”. The automation took the other path.`;
    case "expired": {
      const given = givenAnswer(item);
      if (given === null) return gt`No answer came in time. The automation went on without it.`;
      const choice =
        given === "approve" ? item.approveLabel || gt`Approve` : item.refuseLabel || gt`Refuse`;
      return gt`No answer came in time. The automation chose “${{ choice }}” by itself.`;
    }
    case "cancelled":
      return gt`The run ended before anyone answered.`;
  }
}

/** The bot that worked before a request. */
export function useRequestBot({ environmentId, item }: EnvironmentAutomationItem) {
  return useNamedBot(environmentId, item.kind === "approval" ? item.bot : undefined);
}

/** The run a request belongs to, read only when `needed`. */
export function useRequestRun({ environmentId, item }: EnvironmentAutomationItem, needed: boolean) {
  return useEnvironmentQuery(
    needed ? serverEnvironment.workflowRun({ environmentId, input: { runId: item.runId } }) : null,
  ).data;
}

/** The line that names a request. */
export function useItemTitle(item: AutomationInboxItem) {
  const gt = useGT();
  const failure = useFailureText();
  const withheld = useWithheldText();
  switch (item.kind) {
    case "approval":
      return withheld(askedIn(item).title);
    case "message":
      if (item.mayStillWork !== undefined) {
        const { machine, stepTitle, workflow } = item.mayStillWork;
        if (workflow !== undefined) {
          return withheld(
            gt`The bot of the step “${{ step: stepTitle }}” of the workflow “${{ workflow: workflow.name }}” may still be at work on ${{ machine }}`,
          );
        }
        return withheld(
          stepTitle === ""
            ? gt`A bot may still be at work on ${{ machine }}`
            : gt`The bot of the step “${{ step: stepTitle }}” may still be at work on ${{ machine }}`,
        );
      }
      if (item.waitsFor !== undefined) {
        const { machine } = item.waitsFor;
        return withheld(
          item.doneAt === null
            ? gt`Waiting for ${{ machine }}, which is off. The run goes on by itself once it is back.`
            : gt`A run waited for ${{ machine }}, which was off.`,
        );
      }
      if (item.pausedWorkflow === undefined) return withheld(item.text);
      return withheld(
        item.pausedWorkflow.stepTitle === ""
          ? gt`The workflow “${{ workflow: item.pausedWorkflow.workflow }}” is paused. The automation goes on once it is resumed.`
          : gt`The workflow “${{ workflow: item.pausedWorkflow.workflow }}”, started by the step “${{ step: item.pausedWorkflow.stepTitle }}”, is paused. The automation goes on once it is resumed.`,
      );
    case "failure":
      return failure(item).title;
    case "runFailed":
      if (item.onTrigger === true && item.about !== undefined) {
        return gt`It is on, but its last run stopped: the description of ${{ item: item.about.name }} could not be read.`;
      }
      if (item.passes !== undefined) {
        const { passes: count, stepTitle: step } = item;
        return step === ""
          ? gt`${plural(
              { count },
              {
                one: gtPart`${{ count }} run stopped at a step that failed.`,
                other: gtPart`${{ count }} runs stopped at a step that failed.`,
              },
            )}`
          : gt`${plural(
              { count },
              {
                one: gtPart`${{ count }} run stopped: the step “${{ step }}” failed.`,
                other: gtPart`${{ count }} runs stopped: the step “${{ step }}” failed.`,
              },
            )}`;
      }
      return item.stepTitle === ""
        ? gt`A run stopped: a step failed.`
        : gt`A run stopped: the step “${{ step: item.stepTitle }}” failed.`;
  }
}

/** Says who wrote what the owner did not, a title or a part of a question. */
export function useOriginText() {
  const gt = useGT();
  return (from: string, title: boolean) => {
    switch (from) {
      case "bot":
        return title ? gt`A bot wrote this title` : gt`Written by a bot`;
      case "issue":
        return title ? gt`This title comes from the issue` : gt`From the issue`;
      case "pullRequest":
        return title ? gt`This title comes from the pull request` : gt`From the pull request`;
      default:
        return title
          ? gt`This title comes from what the automation read`
          : gt`From what the automation read`;
    }
  };
}

/** The rest of a question. What the owner did not write is set apart and says where it is from. */
export function QuestionBody(props: { readonly parts: ReadonlyArray<AutomationQuestionPart> }) {
  const originText = useOriginText();
  const withheld = useWithheldText();
  return questionBlocks(props.parts).map(({ parts, from }, at) =>
    from === undefined ? (
      // oxlint-disable-next-line react/no-array-index-key -- the parts of a question never move
      <p key={at} className="text-sm whitespace-pre-line wrap-anywhere">
        {/* A value whose letters run the other way does not turn the owner's words round. */}
        {parts.map((part, index) =>
          part.from === undefined ? (
            withheld(part.text)
          ) : (
            // oxlint-disable-next-line react/no-array-index-key -- the parts of a question never move
            <bdi key={index}>{withheld(part.text)}</bdi>
          ),
        )}
      </p>
    ) : (
      // oxlint-disable-next-line react/no-array-index-key -- the parts of a question never move
      <blockquote key={at} className="flex flex-col gap-1 border-s-2 ps-3 text-sm">
        {from === "" ? null : (
          <span className="text-xs text-muted-foreground">{originText(from, false)}</span>
        )}
        <bdi className="whitespace-pre-line wrap-anywhere">
          {withheld(parts.map((part) => part.text).join(""))}
        </bdi>
      </blockquote>
    ),
  );
}

type AutomationInboxFailure = Extract<AutomationInboxItem, { kind: "failure" }>;

/** What a watch that cannot read says: a title by trouble, and who waits on it. */
function failureText(
  gt: ReturnType<typeof useGT>,
  locale: string,
  item: AutomationInboxFailure,
  projectNames: ReadonlyArray<string>,
) {
  const service = issueTrackerPresentation(item.service).providerName;
  const list = (names: ReadonlyArray<string>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
  const names = list(item.automations.map((name) => gt`“${{ name }}”`));
  const projects = list(projectNames);
  const count = item.automations.length;
  const pullRequests = item.items === "pullRequests";
  switch (item.trouble) {
    case "disconnected":
      return {
        title: gt`${{ service }} is disconnected`,
        body: pullRequests
          ? gt`${plural(
              { count },
              {
                one: gtPart`${{ names }} can no longer see the pull requests in ${{ projects }}. It starts again by itself once ${{ service }} is connected again.`,
                other: gtPart`${{ names }} can no longer see the pull requests in ${{ projects }}. They start again by themselves once ${{ service }} is connected again.`,
              },
            )}`
          : gt`${plural(
              { count },
              {
                one: gtPart`${{ names }} can no longer see the issues in ${{ projects }}. It starts again by itself once ${{ service }} is connected again.`,
                other: gtPart`${{ names }} can no longer see the issues in ${{ projects }}. They start again by themselves once ${{ service }} is connected again.`,
              },
            )}`,
      };
    case "missingTool":
      return {
        title: gt`The tool for ${{ service }} is not installed`,
        body: pullRequests
          ? gt`${plural(
              { count },
              {
                one: gtPart`${{ names }} can no longer see the pull requests in ${{ projects }}. It starts again by itself once the tool is installed.`,
                other: gtPart`${{ names }} can no longer see the pull requests in ${{ projects }}. They start again by themselves once the tool is installed.`,
              },
            )}`
          : gt`${plural(
              { count },
              {
                one: gtPart`${{ names }} can no longer see the issues in ${{ projects }}. It starts again by itself once the tool is installed.`,
                other: gtPart`${{ names }} can no longer see the issues in ${{ projects }}. They start again by themselves once the tool is installed.`,
              },
            )}`,
      };
    case "missingState":
      return {
        title: gt`The state “${{ state: item.gone ?? "" }}” no longer exists in ${{ projects }}`,
        body: gt`${plural(
          { count },
          {
            one: gtPart`${{ names }} starts nothing until it names a state that exists.`,
            other: gtPart`${{ names }} start nothing until they name a state that exists.`,
          },
        )}`,
      };
    case "missingLabel":
      return {
        title: gt`The label “${{ label: item.gone ?? "" }}” no longer exists in ${{ projects }}`,
        body: gt`${plural(
          { count },
          {
            one: gtPart`${{ names }} starts nothing until it names a label that exists.`,
            other: gtPart`${{ names }} start nothing until they name a label that exists.`,
          },
        )}`,
      };
    default: {
      const title =
        item.trouble === "waiting"
          ? gt`${{ service }} asks to wait`
          : gt`${{ service }} is not answering`;
      return {
        title,
        body: pullRequests
          ? gt`${plural(
              { count },
              {
                one: gtPart`${{ names }} cannot see the pull requests in ${{ projects }} for now. Yunoo tries again by itself.`,
                other: gtPart`${{ names }} cannot see the pull requests in ${{ projects }} for now. Yunoo tries again by itself.`,
              },
            )}`
          : gt`${plural(
              { count },
              {
                one: gtPart`${{ names }} cannot see the issues in ${{ projects }} for now. Yunoo tries again by itself.`,
                other: gtPart`${{ names }} cannot see the issues in ${{ projects }} for now. Yunoo tries again by itself.`,
              },
            )}`,
      };
    }
  }
}

/** What a failure says, its projects by their titles: the server may only know their ids. */
export function useFailureText() {
  const gt = useGT();
  const locale = useLocale();
  const projects = useProjects();
  return (item: AutomationInboxFailure) => {
    const titles = item.projects.map(
      (project) => projects.find((each) => each.id === project)?.title ?? project,
    );
    return failureText(gt, locale, item, [...new Set(titles)]);
  };
}

export function FailureBody(props: { readonly item: AutomationInboxFailure }) {
  const failure = useFailureText();
  return <p className="text-sm text-muted-foreground">{failure(props.item).body}</p>;
}

export function AutomationInboxRow(props: {
  readonly entry: EnvironmentAutomationItem;
  readonly done: boolean;
  readonly showEnvironment: boolean;
  readonly selected: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { environmentId, item } = props.entry;
  const outcome = useOutcomeText(item);
  const waiting = item.kind === "approval" && item.outcome === null;
  const title = useItemTitle(item);
  const originText = useOriginText();
  const titleFrom = item.kind === "approval" ? askedIn(item).titleFrom : undefined;
  const asker = useRequestBot(props.entry);
  const excerpt = props.done
    ? (outcome ?? "")
    : !waiting
      ? ""
      : asker === null
        ? gt`The automation waits for your approval to go on.`
        : gt`${{ name: asker.bot.name }} waits for your approval to go on.`;
  return (
    <li>
      <button
        type="button"
        data-testid={`inbox-automation-${item.id}`}
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onOpen}
        className={cn(
          "flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          props.selected && "bg-accent",
        )}
      >
        <span aria-hidden className="flex h-6 w-2 shrink-0 items-center justify-center">
          {!props.done && waiting ? <span className="size-2 rounded-full bg-info" /> : null}
        </span>
        {asker === null ? (
          <AutomationIcon className="size-6" />
        ) : (
          <InboxItemAvatar
            environmentId={asker.environmentId}
            bot={asker.bot}
            state={waiting && !props.done ? "waiting" : "done"}
            size={24}
            className="size-6"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">
              {item.kind === "failure" || item.about === undefined
                ? item.automationName
                : `${item.automationName} · ${item.about.name}`}
            </span>
            <span className="shrink-0">
              <InboxAge createdAt={item.createdAt} />
            </span>
          </span>
          <span
            className={cn("line-clamp-2 wrap-anywhere", !props.done && waiting && "font-semibold")}
          >
            {title}
          </span>
          {titleFrom === undefined ? null : (
            <span className="text-xs text-muted-foreground">{originText(titleFrom, true)}</span>
          )}
          {excerpt === "" ? null : (
            <span className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">
              {excerpt}
            </span>
          )}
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

/** The owner's answer to a request, or the message put away. Both designs use it. */
export function useAutomationRequest(
  { environmentId, item }: EnvironmentAutomationItem,
  onSent: () => void,
) {
  const gt = useGT();
  const canRespond = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const answer = useAtomCommand(automationInbox.answer, { reportFailure: false });
  const putAway = useAtomCommand(automationInbox.done, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** No answer can make its run go on: it is there to be stopped. */
  const [isStuck, setIsStuck] = useState(false);
  const m = useMessages();

  const send = async (run: () => ReturnType<typeof answer>) => {
    if (!canRespond || sending) return;
    setSending(true);
    setError(null);
    setIsStuck(false);
    const result = await run();
    setSending(false);
    if (result._tag === "Success") return onSent();
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    if (failure !== null) {
      const cannotGoOn = isAnswerToStuckRun(failure);
      setIsStuck(cannotGoOn);
      if (cannotGoOn) return setError(answerToStuckRunText(m));
      setError(
        workflowNotDoneText("close", failure, m) ??
          workflowAnswerHeldText(failure, m) ??
          (failure instanceof Error ? failure.message : gt`The answer was not sent`),
      );
    }
  };
  const decide = (approve: boolean) =>
    send(() => answer({ environmentId, input: { id: item.id, approve } }));
  const close = () =>
    send(() => putAway({ environmentId, input: { ids: [item.id], putAway: true } }));

  return { close, decide, disabled: !canRespond || sending, error, isStuck };
}

export function AutomationInboxDetail(props: {
  readonly entry: EnvironmentAutomationItem;
  readonly showEnvironment: boolean;
  /** It left the list while on screen: shown as it ended, with no choice left to make. */
  readonly closed: boolean;
  /** The owner answered or put it away: the next request opens. */
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const { environmentId, item } = props.entry;
  const outcome = useOutcomeText(item);
  const run = useRequestRun(props.entry, item.kind === "approval" && givenAnswer(item) !== null);
  const stepFailure = useStepFailureText();
  const title = useItemTitle(item);
  const originText = useOriginText();
  const asked = item.kind === "approval" ? askedIn(item) : null;
  const asker = useRequestBot(props.entry);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { close, decide, disabled, error, isStuck } = useAutomationRequest(
    props.entry,
    props.onSent,
  );
  const isOver = item.doneAt !== null || props.closed;
  const itsRun = (
    <Button
      render={
        <Link
          to="/automations/$environmentId/$automationId/runs/$runId"
          params={{ environmentId, automationId: item.automationId, runId: item.runId }}
        />
      }
    >
      {gt`See the run`}
    </Button>
  );
  const workflowRunId =
    item.kind === "message"
      ? (item.pausedWorkflow?.runId ?? item.mayStillWork?.workflow?.runId)
      : undefined;
  const workflowRun =
    workflowRunId !== undefined ? (
      <Button
        variant={isOver ? "outline" : "default"}
        render={<Link {...workflowRunLink(environmentId, { runId: workflowRunId })} />}
      >
        {gt`Open the workflow's run`}
      </Button>
    ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 scrollbar-gutter-both md:p-6">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5">
        <header className="flex flex-col gap-3">
          <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <AutomationIcon className="size-5" />
            <span className="truncate">{item.automationName}</span>
            {asker === null ? null : (
              <span className="ms-2 flex min-w-0 items-center gap-2">
                <StillBotAvatar environmentId={asker.environmentId} bot={asker.bot} size={20} />
                <span className="truncate">{asker.bot.name}</span>
              </span>
            )}
            {props.showEnvironment ? (
              <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
            ) : null}
          </p>
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold wrap-anywhere">{title}</h2>
            {asked?.titleFrom === undefined ? null : (
              <p className="text-xs text-muted-foreground">{originText(asked.titleFrom, true)}</p>
            )}
          </div>
          <QuestionBody parts={asked?.body ?? []} />
          {/* Two requests of one automation say which issue or pull request each is about. */}
          {item.kind === "failure" || item.about === undefined ? null : (
            <a
              href={item.about.url}
              target="_blank"
              rel="noreferrer"
              className="self-start text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              {gt`Started by ${{ item: item.about.name }}`}
            </a>
          )}
          {item.kind === "failure" ? <FailureBody item={item} /> : null}
          {item.kind === "message" && item.mayStillWork !== undefined ? (
            <p className="text-sm wrap-anywhere">
              {stepFailure.long({
                code: "mayStillWork",
                name: item.mayStillWork.machine,
                notAsked: item.mayStillWork.notAsked,
              })}
            </p>
          ) : null}
          {item.kind === "runFailed" && stepFailure.isExplained(item.failure) ? (
            <p className="text-sm wrap-anywhere">{stepFailure.long(item.failure)}</p>
          ) : null}
          {item.kind === "runFailed" && item.passes !== undefined && !isOver ? (
            <p className="text-sm text-muted-foreground">
              {gt`They stopped for the same reason, and each one waits for you. This is about the latest.`}
            </p>
          ) : null}
          {item.kind === "approval" && item.outcome === null && item.deadline !== null ? (
            <p className="text-sm text-muted-foreground">
              {gt`Without an answer by ${{ deadline: formatDateTimeTimestamp(item.deadline, timestampFormat) }}, the automation decides by itself.`}
            </p>
          ) : null}
          {outcome === null ? (
            props.closed ? (
              <p className="text-sm text-muted-foreground">
                {gt`This request no longer waits for you.`}
              </p>
            ) : null
          ) : (
            <p className="text-sm text-muted-foreground wrap-anywhere">{outcome}</p>
          )}
        </header>
        {item.kind === "approval" ? (
          <AnswersAhead environmentId={environmentId} item={item} run={run} />
        ) : null}
        {item.kind === "approval" && item.outcome === null && !props.closed ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={disabled} onClick={() => void decide(true)}>
              {item.approveLabel === "" ? gt`Approve` : item.approveLabel}
            </Button>
            <Button variant="outline" disabled={disabled} onClick={() => void decide(false)}>
              {item.refuseLabel === "" ? gt`Refuse` : item.refuseLabel}
            </Button>
            <Link
              to="/automations"
              search={{ env: environmentId, id: item.automationId }}
              className="ms-2 inline-flex items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {gt`See the automation`}
              <ArrowRightIcon aria-hidden className="size-3.5" />
            </Link>
          </div>
        ) : null}
        {isOver && workflowRun !== null ? <div className="flex">{workflowRun}</div> : null}
        {item.kind !== "approval" && !isOver ? (
          <div className="flex flex-wrap items-center gap-2">
            {item.kind === "failure" &&
            (item.trouble === "disconnected" || item.trouble === "missingTool") ? (
              <Button
                render={<Link to="/settings/source-control" search={{ machine: environmentId }} />}
              >
                {item.trouble === "missingTool"
                  ? gt`See how to install it`
                  : gt`Reconnect ${{ service: issueTrackerPresentation(item.service).providerName }}`}
              </Button>
            ) : null}
            {item.kind === "failure" &&
            (item.trouble === "missingState" || item.trouble === "missingLabel") ? (
              <Button
                render={
                  <Link to="/automations" search={{ env: environmentId, id: item.automationId }} />
                }
              >
                {gt`Edit the automation`}
              </Button>
            ) : null}
            {workflowRun}
            {item.kind === "runFailed" ||
            (item.kind === "message" &&
              item.mayStillWork !== undefined &&
              item.mayStillWork.workflow === undefined)
              ? itsRun
              : null}
            <Button
              variant={item.kind === "message" ? "outline" : "ghost"}
              disabled={disabled}
              onClick={() => void close()}
            >
              {item.kind === "message" && item.mayStillWork !== undefined
                ? gt`The bot has stopped, close the step`
                : gt`Put away`}
            </Button>
          </div>
        ) : null}
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive-foreground">
            {error}
          </p>
        )}
        {isStuck && !isOver ? <div className="flex">{itsRun}</div> : null}
      </div>
    </div>
  );
}

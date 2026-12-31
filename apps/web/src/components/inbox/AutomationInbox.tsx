import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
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
import { plural, part as gtPart, useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { useProjects } from "~/state/entities";
import { automationInbox } from "~/state/inbox";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { issueTrackerPresentation } from "../issue/issuePresentation";
import { useWithheldText } from "../automations/withheldText";
import { givenAnswer, useNamedBot } from "./AnswersAhead";
import { askedIn, questionBlocks } from "./questionBlocks";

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
function useFailureText() {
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

/** The owner's answer to a request, or the message put away. */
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

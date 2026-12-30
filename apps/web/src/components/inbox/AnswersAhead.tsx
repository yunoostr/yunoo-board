// What each answer to an approval leads to, said beside the question. What is not known is said to
// be: silence would read as "nothing happens".
import {
  type AutomationInboxAhead,
  type AutomationInboxApproval,
  type AutomationInboxBot,
  type AutomationMergePin,
  EnvironmentId,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { plural, part as gtPart, useGT, useLocale } from "gt-react";
import { ArrowRightIcon, TicketIcon } from "lucide-react";
import { useId } from "react";

import { useBotsOf } from "~/state/bots";
import { hasEnded } from "../automations/automationRun.logic";
import { useDidText, useFailureText } from "../automations/automationRunText";
import { usePriorityName } from "../automations/automationStepText";
import { useWithheldText } from "../automations/withheldText";
import { issueTrackerPresentation } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { type StoodChange, type StoodTarget, stoodTargets } from "./answersAhead.logic";

type Approval = typeof AutomationInboxApproval.Type;

/** A bot an approval names, with its machine; null once it is deleted or out of reach. */
export function useNamedBot(environmentId: EnvironmentId, named: AutomationInboxBot | undefined) {
  const home =
    named?.environment === undefined ? environmentId : EnvironmentId.make(named.environment);
  const { bots } = useBotsOf(named === undefined ? null : home);
  const bot = bots.find((each) => each.id === named?.id);
  return bot === undefined ? null : { environmentId: home, bot };
}

interface CountedChange extends StoodChange {
  readonly count: number;
}

/** What an answer does to an item, or did once it is made, in a few words. */
function useChangeText() {
  const gt = useGT();
  const didText = useDidText();
  const priorityName = usePriorityName();
  const nameOf = useChangeName();
  const textOf = (change: CountedChange) => {
    const { action, value = "", unsure, blocked, standing, count } = change;
    if (standing === "saidDone") {
      return action === "comment"
        ? (didText({ type: "issue", action, count, isSaidDone: true }) ?? "")
        : gt`marked as already done: ${{ change: nameOf(change) }}`;
    }
    const made = standing === "made";
    if (blocked !== undefined) {
      switch (blocked) {
        case "missingState":
          return gt`cannot move to ${{ state: value }}: this state is gone`;
        case "missingItem":
          return gt`cannot be found`;
        case "notApproved":
          return gt`cannot be merged: its commit is not known`;
        case "newCommits":
          return gt`cannot be merged: it has newer commits than the one you approved`;
        case "closed":
          return gt`cannot be merged: it is closed`;
        default:
          return gt`cannot be changed as things are`;
      }
    }
    switch (action) {
      case "comment":
        return unsure
          ? gt`${plural(
              { count },
              { one: gtPart`may get a comment`, other: gtPart`may get ${{ count }} comments` },
            )}`
          : made
            ? gt`${plural(
                { count },
                { one: gtPart`got a comment`, other: gtPart`got ${{ count }} comments` },
              )}`
            : gt`${plural(
                { count },
                { one: gtPart`gets a comment`, other: gtPart`gets ${{ count }} comments` },
              )}`;
      case "replaceAssignees":
        return unsure
          ? gt`may be assigned`
          : made
            ? gt`was assigned to ${{ name: value }}`
            : gt`will be assigned to ${{ name: value }}`;
      case "setState":
        return made ? gt`moved to ${{ state: value }}` : gt`moves to ${{ state: value }}`;
      case "setPriority": {
        const priority = priorityName(value);
        return made
          ? gt`priority was set to ${{ priority }}`
          : gt`priority will be set to ${{ priority }}`;
      }
      case "replaceLabels":
        if (value === "") return made ? gt`lost its labels` : gt`loses its labels`;
        return made
          ? gt`labels were replaced with: ${{ labels: value }}`
          : gt`labels will be replaced with: ${{ labels: value }}`;
      case "label":
        return made
          ? gt`got these labels: ${{ labels: value }}`
          : gt`gets these labels: ${{ labels: value }}`;
      case "create":
        return unsure ? gt`may be created` : made ? gt`was created` : gt`will be created`;
      case "merge":
        return made
          ? gt`was merged at commit ${{ commit: value.slice(0, 7) }}`
          : gt`will be merged at commit ${{ commit: value.slice(0, 7) }}, and no later one`;
      default:
        return made ? gt`changed` : gt`changes`;
    }
  };
  return textOf;
}

const isMade = ({ standing }: StoodChange) => standing === "made" || standing === "saidDone";

const isSameChange = (left: StoodChange, right: StoodChange) =>
  left.value === right.value &&
  left.unsure === right.unsure &&
  left.standing === right.standing &&
  left.blocked === right.blocked &&
  (left.already === right.already || right.already === undefined);

/** The line tells what is made from what is not; the notes tell why. */
const toldChanges = (all: ReadonlyArray<StoodChange>) =>
  countedChanges(
    all.map((change): StoodChange => (isMade(change) ? change : { ...change, standing: "ahead" })),
  );

/** What a run does to an item, one change at a time and in order; its comments are told once. */
export function useChangeSteps() {
  const textOf = useChangeText();
  return (all: ReadonlyArray<StoodChange>) =>
    toldChanges(all).map((change) => ({
      text: textOf(change),
      isAlready: change.already === true,
    }));
}

/** What a run does to an item, in order: changes that were already so are told apart, once. */
function useChangeLines() {
  const gt = useGT();
  const locale = useLocale();
  const textOf = useChangeText();
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  return (all: ReadonlyArray<StoodChange>) => {
    const lines: Array<Array<CountedChange>> = [];
    for (const change of toldChanges(all)) {
      const line = lines.at(-1);
      if (line !== undefined && line[0]?.already === change.already) line.push(change);
      else lines.push([change]);
    }
    return lines.map((line) => {
      const changes = list.format(line.map(textOf));
      return line[0]?.already === true
        ? gt`${plural(
            { count: line.length },
            {
              one: gtPart`${{ changes }} (already so when you were asked)`,
              other: gtPart`${{ changes }} (all of this was already so when you were asked)`,
            },
          )}`
        : changes;
    });
  };
}

/**
 * The changes of one item, its comments told once with their number. A change made again, with
 * nothing else set in between, is told once.
 */
const countedChanges = (changes: ReadonlyArray<StoodChange>) => {
  const counted: Array<CountedChange> = [];
  for (const change of changes) {
    const isComment = change.action === "comment";
    const at = counted.findLastIndex(
      (each) =>
        each.action === change.action &&
        (!isComment ||
          (each.unsure === change.unsure &&
            each.standing === change.standing &&
            each.blocked === change.blocked)),
    );
    const same = counted[at];
    if (same !== undefined && isComment) counted[at] = { ...same, count: same.count + 1 };
    else if (same === undefined || !isSameChange(same, change)) {
      counted.push({ ...change, count: 1 });
    }
  }
  return counted;
};

/** Why an item could not be read, or null when it was. */
function useUnreadText() {
  const gt = useGT();
  return ({ unread, service: kind }: StoodTarget) => {
    if (unread === undefined) return null;
    if (kind === undefined) return gt`Yunoo could not check it.`;
    const service = issueTrackerPresentation(kind).providerName;
    switch (unread) {
      case "disconnected":
        return gt`Yunoo could not check it: ${{ service }} is not connected.`;
      case "waiting":
        return gt`Yunoo could not check it: ${{ service }} asks to wait.`;
      case "unavailable":
        return gt`Yunoo could not check it: ${{ service }} is not answering.`;
      default:
        return gt`Yunoo could not check it on ${{ service }}.`;
    }
  };
}

/** A change by its name, to tell it from the others of its item. */
function useChangeName() {
  const gt = useGT();
  const priorityName = usePriorityName();
  return ({ action, value = "", count }: CountedChange) => {
    switch (action) {
      case "comment":
        return gt`${plural({ count }, { one: gtPart`a comment`, other: gtPart`${{ count }} comments` })}`;
      case "replaceAssignees":
        return value === "" ? gt`the assignment` : gt`the assignment to ${{ name: value }}`;
      case "setState":
        return gt`the move to ${{ state: value }}`;
      case "setPriority":
        return gt`the priority (${{ priority: priorityName(value) }})`;
      case "replaceLabels":
      case "label":
        return action === "replaceLabels" && value === ""
          ? gt`the removal of its labels`
          : gt`the labels (${{ labels: value }})`;
      case "create":
        return gt`the creation`;
      case "merge":
        return gt`the merge`;
      default:
        return gt`a change`;
    }
  };
}

/** What kept a change from being made, or from being known to be: which one, among several. */
function useNotes() {
  const gt = useGT();
  const locale = useLocale();
  const failureText = useFailureText();
  const nameOf = useChangeName();
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  return ({ service: kind, changes }: StoodTarget) => {
    const service =
      kind === undefined ? gt`The service` : issueTrackerPresentation(kind).providerName;
    const counted = countedChanges(changes);
    const isAlone = counted.length === 1;
    const namesOf = (standing: StoodChange["standing"]) =>
      list.format(new Set(counted.filter((each) => each.standing === standing).map(nameOf)));
    const notes = counted.flatMap(({ standing, failure, blocked }) => {
      if (standing === "unknown") {
        return isAlone
          ? [gt`${{ service }} may have done this step already.`]
          : [gt`${{ service }} may have done this already: ${{ changes: namesOf(standing) }}.`];
      }
      if (standing === "unmade") {
        return isAlone
          ? [gt`The run ended before this was done.`]
          : [gt`Not done before the run ended: ${{ changes: namesOf(standing) }}.`];
      }
      return failure === undefined || blocked !== undefined ? [] : [failureText.long(failure)];
    });
    return [...new Set(notes)];
  };
}

/** What a target is called, what happens to it line by line, and what kept some of it away. */
export function useTargetText(target: StoodTarget) {
  const gt = useGT();
  const changeLines = useChangeLines();
  const unreadText = useUnreadText();
  const notesOf = useNotes();
  const isPullRequest = target.kind === "pullRequest";
  const [first] = target.changes;
  const isNew = first?.action === "create";
  const told = notesOf(target);
  const unread = target.changes.every(isMade) ? null : unreadText(target);
  const notes = told.length > 0 ? told : unread === null ? [] : [unread];
  const title = isNew
    ? first.value === undefined
      ? gt`New issue`
      : gt`New issue: ${{ title: first.value }}`
    : (target.title ??
      target.name ??
      (isPullRequest ? gt`A pull request not known yet` : gt`An issue not known yet`));
  return { title, lines: changeLines(target.changes), notes };
}

function Target(props: { readonly target: StoodTarget }) {
  const withheld = useWithheldText();
  const { target } = props;
  const { title, lines, notes } = useTargetText(target);
  const Icon =
    target.service !== undefined
      ? issueTrackerPresentation(target.service).Icon
      : target.kind === "pullRequest"
        ? PullRequestGlyph.pullRequest
        : TicketIcon;
  return (
    <li className="flex items-baseline gap-3 px-4 py-3">
      <Icon aria-hidden className="size-4 shrink-0 self-center" />
      {target.title === undefined || target.name === undefined ? null : (
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{target.name}</span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          {target.url === undefined ? (
            <span className="min-w-0 wrap-anywhere">{withheld(title)}</span>
          ) : (
            <a
              href={target.url}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 wrap-anywhere underline-offset-2 hover:underline"
            >
              {withheld(title)}
            </a>
          )}
          <span className="flex flex-col gap-1 text-muted-foreground wrap-anywhere">
            {lines.map((line) => (
              <span key={line}>{withheld(line)}</span>
            ))}
          </span>
        </span>
        {notes.map((note) => (
          <span key={note} className="text-xs text-muted-foreground wrap-anywhere">
            {withheld(note)}
          </span>
        ))}
      </span>
    </li>
  );
}

function Targets(props: { readonly targets: ReadonlyArray<StoodTarget> }) {
  const gt = useGT();
  if (props.targets.length === 0) return null;
  return (
    <ul
      aria-label={gt`What this changes`}
      className="divide-y divide-border overflow-hidden rounded-xl border text-sm"
    >
      {props.targets.map((target, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- told once, never reordered; two new issues share every field
        <Target key={index} target={target} />
      ))}
    </ul>
  );
}

/** Says a bot may work after an answer: what it changes is its own choice. */
function BotAfter(props: {
  readonly environmentId: EnvironmentId;
  readonly named: AutomationInboxBot;
}) {
  const gt = useGT();
  const found = useNamedBot(props.environmentId, props.named);
  return (
    <p>
      {found === null
        ? gt`After that, a bot may get to work and change other things.`
        : gt`After that, ${{ name: found.bot.name }} may get to work and change other things.`}
    </p>
  );
}

/** Pull requests a "yes" lets merge further on, by what is not known yet: never told as sure. */
function MayMerge(props: { readonly merges: ReadonlyArray<AutomationMergePin> }) {
  const gt = useGT();
  return props.merges.map((merge) => (
    <p key={merge.url}>
      {gt`${{ name: merge.name }} may be merged at commit ${{ commit: merge.headSha.slice(0, 7) }}, and no later one.`}
    </p>
  ));
}

/** What an answer leads to, as told by a server that may not know all of it. */
export interface Told extends AutomationInboxAhead {
  /** An older server told only some of it. */
  readonly partial?: true;
}

/** What comes after the changes an answer is known to make, a line each. */
export function WhatFollows(props: {
  readonly environmentId: EnvironmentId;
  readonly told: Told;
  /** Pull requests that may be merged further on. */
  readonly merges: ReadonlyArray<AutomationMergePin>;
}) {
  const gt = useGT();
  const { merges } = props;
  const { bots = [], workflows = [], more, asksAgain, mayAskAgain, tells, partial } = props.told;
  return (
    <>
      {bots.map((named) => (
        <BotAfter
          key={`${named.environment ?? ""} ${named.id}`}
          environmentId={props.environmentId}
          named={named}
        />
      ))}
      {workflows.map((name) => (
        <p key={name}>
          {gt`After that, the workflow ${{ name }} may run and change other things.`}
        </p>
      ))}
      <MayMerge merges={merges} />
      {tells ? <p>{gt`A message may reach your inbox.`}</p> : null}
      {asksAgain ? <p>{gt`The automation asks you again before it goes on.`}</p> : null}
      {mayAskAgain ? <p>{gt`The automation may ask you again further on.`}</p> : null}
      {more ? <p>{gt`More may change, depending on what comes next.`}</p> : null}
      {partial ? <p>{gt`Other things may change, and Yunoo cannot tell which.`}</p> : null}
    </>
  );
}

const LINES = "flex flex-col gap-1 text-sm text-muted-foreground wrap-anywhere empty:hidden";

/** An answer the automation ends on, with nothing changed and nothing left unsaid. */
export const changesNothing = (told: Told, merges: ReadonlyArray<AutomationMergePin>) => {
  const { targets, bots = [], workflows = [], more, asksAgain, mayAskAgain } = told;
  const { tells, stops, partial } = told;
  return (
    targets.length + bots.length + workflows.length + merges.length === 0 &&
    [more, asksAgain, mayAskAgain, tells, stops, partial].every((each) => each !== true)
  );
};

function Answer(props: {
  readonly environmentId: EnvironmentId;
  readonly choice: string;
  readonly told: Told;
  readonly merges: ReadonlyArray<AutomationMergePin>;
}) {
  const gt = useGT();
  const heading = useId();
  const { told, merges } = props;
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h3 id={heading} className="text-sm font-medium wrap-anywhere">
        {gt`If you choose “${{ choice: props.choice }}”`}
      </h3>
      <Targets targets={stoodTargets(told, null)} />
      <div className={LINES}>
        {changesNothing(told, merges) ? (
          <p>{gt`Nothing changes: the automation ends there.`}</p>
        ) : null}
        {told.stops ? (
          <p>{gt`As things are, the automation stops there: a step cannot be done.`}</p>
        ) : null}
        <WhatFollows environmentId={props.environmentId} told={told} merges={merges} />
      </div>
    </section>
  );
}

/**
 * A "yes" as a server told it before it told both answers: a part of it. The merges it named may
 * all depend on a condition, so none is told as a change.
 */
const olderYes = (item: Approval): Told => ({
  targets: (item.issues ?? []).map(({ tracker: service, ...issue }) => ({
    ...issue,
    kind: "issue",
    service,
  })),
  ...(item.botsAfter === undefined ? {} : { bots: item.botsAfter }),
  ...(item.workflowsAfter === undefined ? {} : { workflows: item.workflowsAfter }),
  partial: true,
});

/** What the answer given changed, by what its run did, and what may still come while it goes on. */
function Given(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Approval;
  readonly told: Told;
  readonly merges: ReadonlyArray<AutomationMergePin>;
  /** Null until it is read, or once the server no longer has it. */
  readonly run: WorkflowRunDetail | null;
}) {
  const gt = useGT();
  const { environmentId, item, told, merges, run } = props;
  const isOver = run !== null && hasEnded(run.run.status);
  return (
    <div className="flex flex-col gap-2">
      <Targets targets={stoodTargets(told, run)} />
      <div className={LINES}>
        {run === null || isOver ? null : (
          <WhatFollows environmentId={environmentId} told={told} merges={[]} />
        )}
        {isOver ? null : <MayMerge merges={merges} />}
      </div>
      {run === null ? null : (
        <Link
          to="/automations/$environmentId/$automationId/runs/$runId"
          params={{ environmentId, automationId: item.automationId, runId: item.runId }}
          className="inline-flex items-center gap-1 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {gt`See the run`}
          <ArrowRightIcon aria-hidden className="size-3.5" />
        </Link>
      )}
    </div>
  );
}

/** The answer a request went on with, the owner's or the one it took by itself; null for none. */
export const givenAnswer = ({ outcome, onTimeout }: Approval) => {
  switch (outcome) {
    case "approved":
      return "approve";
    case "refused":
      return "refuse";
    case "expired":
      return onTimeout ?? null;
    default:
      return null;
  }
};

/** What each answer leads to, and the pull requests a "yes" may merge further on. */
export const answersTold = (item: Approval) => {
  const yes: Told = item.ifApproved ?? olderYes(item);
  const no: Told = item.ifRefused ?? { targets: [], partial: true };
  const told = new Set(
    yes.targets.flatMap(({ url, changes }) =>
      changes.some((change) => change.action === "merge") ? [url] : [],
    ),
  );
  const merges = (item.merges ?? []).filter((merge) => !told.has(merge.url));
  return { yes, no, merges };
};

/** What both answers lead to while a request waits, then what the one given changed. */
export function AnswersAhead(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Approval;
  readonly run: WorkflowRunDetail | null;
}) {
  const gt = useGT();
  const { environmentId, item, run } = props;
  const { yes, no, merges } = answersTold(item);
  const given = givenAnswer(item);
  if (given !== null) {
    return (
      <Given
        environmentId={environmentId}
        item={item}
        told={given === "approve" ? yes : no}
        merges={given === "approve" ? merges : []}
        run={run}
      />
    );
  }
  if (item.outcome !== null) return null;
  return (
    <div className="flex flex-col gap-5">
      <Answer
        environmentId={environmentId}
        choice={item.approveLabel === "" ? gt`Approve` : item.approveLabel}
        told={yes}
        merges={merges}
      />
      <Answer
        environmentId={environmentId}
        choice={item.refuseLabel === "" ? gt`Refuse` : item.refuseLabel}
        told={no}
        merges={[]}
      />
    </div>
  );
}

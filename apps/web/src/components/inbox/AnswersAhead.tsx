// What each answer to an approval leads to, said beside the question. What is not known is said to
// be: silence would read as "nothing happens".
import {
  type AutomationInboxAhead,
  type AutomationInboxApproval,
  type AutomationInboxBot,
  type AutomationInboxChange,
  type AutomationInboxTarget,
  type AutomationMergePin,
  EnvironmentId,
} from "@yunoo/contracts";
import { plural, part as gtPart, useGT, useLocale } from "gt-react";
import { TicketIcon } from "lucide-react";
import { useId } from "react";

import { useBotsOf } from "~/state/bots";
import { issueTrackerPresentation } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

type Approval = typeof AutomationInboxApproval.Type;

/** A bot an approval names, with its machine; null once it is deleted or out of reach. */
export function useNamedBot(environmentId: EnvironmentId, named: AutomationInboxBot | undefined) {
  const home =
    named?.environment === undefined ? environmentId : EnvironmentId.make(named.environment);
  const { bots } = useBotsOf(named === undefined ? null : home);
  const bot = bots.find((each) => each.id === named?.id);
  return bot === undefined ? null : { environmentId: home, bot };
}

interface CountedChange extends AutomationInboxChange {
  readonly count: number;
}

/** What an answer does to an item, or did once `made`, in a few words. */
function useChangeText(made: boolean) {
  const gt = useGT();
  const textOf = ({ action, value = "", unsure, blocked, count }: CountedChange) => {
    if (blocked !== undefined && !made) {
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
            : gt`assigned to ${{ name: value }}`;
      case "setState":
        return made ? gt`moved to ${{ state: value }}` : gt`moves to ${{ state: value }}`;
      case "setPriority": {
        const priority =
          { urgent: gt`Urgent`, high: gt`High`, medium: gt`Medium`, low: gt`Low`, none: gt`None` }[
            value
          ] ?? value;
        return gt`priority: ${{ priority }}`;
      }
      case "replaceLabels":
        return value !== ""
          ? gt`labels: ${{ labels: value }}`
          : made
            ? gt`lost its labels`
            : gt`loses its labels`;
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
  return (change: CountedChange) =>
    change.already === true
      ? gt`${{ change: textOf(change) }} (already so when you were asked)`
      : textOf(change);
}

/** The changes of one item, its comments told once with their number. */
const countedChanges = (changes: ReadonlyArray<AutomationInboxChange>) => {
  const counted: Array<CountedChange> = [];
  for (const change of changes) {
    const at = counted.findIndex(
      (each) =>
        change.action === "comment" &&
        each.action === "comment" &&
        each.unsure === change.unsure &&
        each.blocked === change.blocked,
    );
    const same = counted[at];
    if (same === undefined) counted.push({ ...change, count: 1 });
    else counted[at] = { ...same, count: same.count + 1 };
  }
  return counted;
};

/** Why an item could not be read, or null when it was. */
function useUnreadText() {
  const gt = useGT();
  return ({ unread, service: kind }: AutomationInboxTarget) => {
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

function Target(props: { readonly target: AutomationInboxTarget; readonly made: boolean }) {
  const gt = useGT();
  const locale = useLocale();
  const changeText = useChangeText(props.made);
  const unreadText = useUnreadText();
  const { target, made } = props;
  const isPullRequest = target.kind === "pullRequest";
  const Icon =
    target.service !== undefined
      ? issueTrackerPresentation(target.service).Icon
      : isPullRequest
        ? PullRequestGlyph.pullRequest
        : TicketIcon;
  const [first] = target.changes;
  const isNew = first?.action === "create";
  const unread = made ? null : unreadText(target);
  const title = isNew
    ? first.value === undefined
      ? gt`New issue`
      : gt`New issue: ${{ title: first.value }}`
    : (target.title ??
      target.name ??
      (isPullRequest ? gt`A pull request not known yet` : gt`An issue not known yet`));
  return (
    <li className="flex items-baseline gap-3 px-4 py-3">
      <Icon aria-hidden className="size-4 shrink-0 self-center" />
      {target.title === undefined || target.name === undefined ? null : (
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{target.name}</span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          {target.url === undefined ? (
            <span className="min-w-0 wrap-anywhere">{title}</span>
          ) : (
            <a
              href={target.url}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 wrap-anywhere underline-offset-2 hover:underline"
            >
              {title}
            </a>
          )}
          <span className="text-muted-foreground wrap-anywhere">
            {new Intl.ListFormat(locale, { type: "conjunction" }).format(
              countedChanges(target.changes).map(changeText),
            )}
          </span>
        </span>
        {unread === null ? null : (
          <span className="text-xs text-muted-foreground wrap-anywhere">{unread}</span>
        )}
      </span>
    </li>
  );
}

function Targets(props: {
  readonly targets: ReadonlyArray<AutomationInboxTarget>;
  readonly made: boolean;
}) {
  const gt = useGT();
  if (props.targets.length === 0) return null;
  return (
    <ul
      aria-label={gt`What this changes`}
      className="divide-y divide-border overflow-hidden rounded-xl border text-sm"
    >
      {props.targets.map((target, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- told once, never reordered; two new issues share every field
        <Target key={index} target={target} made={props.made} />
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
interface Told extends AutomationInboxAhead {
  /** An older server told only some of it. */
  readonly partial?: true;
}

const LINES = "flex flex-col gap-1 text-sm text-muted-foreground wrap-anywhere empty:hidden";

function Answer(props: {
  readonly environmentId: EnvironmentId;
  readonly choice: string;
  readonly told: Told;
  /** Pull requests that may be merged further on. */
  readonly merges: ReadonlyArray<AutomationMergePin>;
}) {
  const gt = useGT();
  const heading = useId();
  const { told, merges } = props;
  const { targets, bots = [], workflows = [], more, asksAgain, mayAskAgain } = told;
  const { tells, stops, partial } = told;
  const isNothing =
    targets.length + bots.length + workflows.length + merges.length === 0 &&
    [more, asksAgain, mayAskAgain, tells, stops, partial].every((each) => each !== true);
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h3 id={heading} className="text-sm font-medium wrap-anywhere">
        {gt`If you choose “${{ choice: props.choice }}”`}
      </h3>
      <Targets targets={targets} made={false} />
      <div className={LINES}>
        {isNothing ? <p>{gt`Nothing changes: the automation ends there.`}</p> : null}
        {stops ? (
          <p>{gt`As things are, the automation stops there: a step cannot be done.`}</p>
        ) : null}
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

/** What both answers lead to while a request waits, then what the one given changed. */
export function AnswersAhead(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Approval;
  /** The run ended well: what it was sure to change is told as done. */
  readonly made: boolean;
}) {
  const gt = useGT();
  const { environmentId, item, made } = props;
  const yes: Told = item.ifApproved ?? olderYes(item);
  const no: Told = item.ifRefused ?? { targets: [], partial: true };
  const told = new Set(
    yes.targets.flatMap(({ url, changes }) =>
      changes.some((change) => change.action === "merge") ? [url] : [],
    ),
  );
  const merges = (item.merges ?? []).filter((merge) => !told.has(merge.url));
  if (item.outcome === "approved") {
    return (
      <div className="flex flex-col gap-2">
        <Targets targets={yes.targets} made={made} />
        <div className={LINES}>
          <MayMerge merges={merges} />
        </div>
      </div>
    );
  }
  if (item.outcome === "refused") return <Targets targets={no.targets} made={made} />;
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

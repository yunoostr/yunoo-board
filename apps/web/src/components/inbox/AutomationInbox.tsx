import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type AutomationInboxBot,
  type AutomationInboxChange,
  type AutomationInboxIssue,
  type AutomationInboxItem,
  type AutomationQuestionPart,
  EnvironmentId,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { plural, part as gtPart, useGT, useLocale } from "gt-react";
import { ArrowRightIcon, WorkflowIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { useBotsOf } from "~/state/bots";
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
function useOutcomeText(item: AutomationInboxItem) {
  const gt = useGT();
  if (item.kind === "runFailed") {
    return item.doneAt === null
      ? null
      : gt`This message is put away: its run went on or was stopped, or you put it away.`;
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
    case "expired":
      return gt`No answer came in time. The automation went on without it.`;
    case "cancelled":
      return gt`The run ended before anyone answered.`;
  }
}

/** A bot an approval names, with its machine; null once it is deleted or out of reach. */
function useNamedBot(environmentId: EnvironmentId, named: AutomationInboxBot | undefined) {
  const home =
    named?.environment === undefined ? environmentId : EnvironmentId.make(named.environment);
  const { bots } = useBotsOf(named === undefined ? null : home);
  const bot = bots.find((each) => each.id === named?.id);
  return bot === undefined ? null : { environmentId: home, bot };
}

/** The bot that worked before a request. */
function useRequestBot({ environmentId, item }: EnvironmentAutomationItem) {
  return useNamedBot(environmentId, item.kind === "approval" ? item.bot : undefined);
}

/** The run a request belongs to, read only when `needed`. */
function useRequestRun({ environmentId, item }: EnvironmentAutomationItem, needed: boolean) {
  return useEnvironmentQuery(
    needed ? serverEnvironment.workflowRun({ environmentId, input: { runId: item.runId } }) : null,
  ).data;
}

/** The line that names a request. */
function useItemTitle(item: AutomationInboxItem) {
  const gt = useGT();
  const failure = useFailureText();
  switch (item.kind) {
    case "approval":
      return askedIn(item).title;
    case "message":
      return item.text;
    case "failure":
      return failure(item).title;
    case "runFailed":
      return item.stepTitle === ""
        ? gt`It is on, but its last run stopped: a step failed.`
        : gt`It is on, but its last run stopped: the step “${{ step: item.stepTitle }}” failed.`;
  }
}

/** Says who wrote what the owner did not, a title or a part of a question. */
function useOriginText() {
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
function QuestionBody(props: { readonly parts: ReadonlyArray<AutomationQuestionPart> }) {
  const originText = useOriginText();
  return questionBlocks(props.parts).map(({ parts, from }, at) =>
    from === undefined ? (
      // oxlint-disable-next-line react/no-array-index-key -- the parts of a question never move
      <p key={at} className="text-sm whitespace-pre-line wrap-anywhere">
        {/* A value whose letters run the other way does not turn the owner's words round. */}
        {parts.map((part, index) =>
          part.from === undefined ? (
            part.text
          ) : (
            // oxlint-disable-next-line react/no-array-index-key -- the parts of a question never move
            <bdi key={index}>{part.text}</bdi>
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
          {parts.map((part) => part.text).join("")}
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

function FailureBody(props: { readonly item: AutomationInboxFailure }) {
  const failure = useFailureText();
  return <p className="text-sm text-muted-foreground">{failure(props.item).body}</p>;
}

/** What an approval does to an issue, or did once `made`, in a few words. */
function useChangeText(made: boolean) {
  const gt = useGT();
  return ({ action, value = "", unsure, count }: CountedChange) => {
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
      default:
        return made ? gt`changed` : gt`changes`;
    }
  };
}

interface CountedChange extends AutomationInboxChange {
  readonly count: number;
}

/** The changes of one issue, its comments told once with their number. */
const countedChanges = (changes: ReadonlyArray<AutomationInboxChange>) => {
  const counted: Array<CountedChange> = [];
  for (const change of changes) {
    const at = counted.findIndex(
      (each) =>
        change.action === "comment" && each.action === "comment" && each.unsure === change.unsure,
    );
    const same = counted[at];
    if (same === undefined) counted.push({ ...change, count: 1 });
    else counted[at] = { ...same, count: same.count + 1 };
  }
  return counted;
};

/** The issues an approval changes, with what it does to each. */
function ChangedIssues(props: {
  readonly issues: ReadonlyArray<AutomationInboxIssue>;
  /** More may change, by what comes after. */
  readonly more: boolean;
  /** The run made them all: they are told as done. */
  readonly made: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const changeText = useChangeText(props.made);
  if (props.issues.length === 0 && !props.more) return null;
  return (
    <div className="flex flex-col gap-2">
      {props.issues.length === 0 ? null : (
        <ul
          aria-label={gt`Issues this changes`}
          className="divide-y divide-border overflow-hidden rounded-xl border text-sm"
        >
          {props.issues.map((issue) => {
            const { Icon } = issueTrackerPresentation(issue.tracker);
            return (
              <li key={issue.url} className="flex items-baseline gap-3 px-4 py-3">
                <Icon aria-hidden className="size-4 shrink-0 self-center" />
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {issue.name}
                </span>
                <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <a
                    href={issue.url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 wrap-anywhere underline-offset-2 hover:underline"
                  >
                    {issue.title}
                  </a>
                  <span className="text-muted-foreground wrap-anywhere">
                    {new Intl.ListFormat(locale, { type: "conjunction" }).format(
                      countedChanges(issue.changes).map(changeText),
                    )}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {props.more ? (
        <p className="text-sm text-muted-foreground">
          {gt`More changes to issues may follow, depending on what comes next.`}
        </p>
      ) : null}
    </div>
  );
}

/** Says a bot may work after an approval: what it changes is its own choice. */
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

/** The bots and the workflows that may run once an approval is given. */
function WorkersAfter(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<AutomationInboxBot>;
  readonly workflows: ReadonlyArray<string>;
}) {
  const gt = useGT();
  if (props.bots.length === 0 && props.workflows.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-sm text-muted-foreground wrap-anywhere">
      {props.bots.map((named) => (
        <BotAfter
          key={`${named.environment ?? ""} ${named.id}`}
          environmentId={props.environmentId}
          named={named}
        />
      ))}
      {props.workflows.map((name) => (
        <p key={name}>
          {gt`After that, the workflow ${{ name }} may run and change other things.`}
        </p>
      ))}
    </div>
  );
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
  const approved = item.kind === "approval" && item.outcome === "approved";
  const run = useRequestRun(props.entry, approved);
  const title = useItemTitle(item);
  const originText = useOriginText();
  const asked = item.kind === "approval" ? askedIn(item) : null;
  const asker = useRequestBot(props.entry);
  // A run that ended well did every step it was sure to do; one still going, stopped or gone from
  // the server does not say so.
  const made = approved && run?.run.status === "completed";
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canRespond = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const answer = useAtomCommand(automationInbox.answer, { reportFailure: false });
  const putAway = useAtomCommand(automationInbox.done, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (run: () => ReturnType<typeof answer>) => {
    if (!canRespond || sending) return;
    setSending(true);
    setError(null);
    const result = await run();
    setSending(false);
    if (result._tag === "Success") return props.onSent();
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    if (failure !== null) {
      setError(failure instanceof Error ? failure.message : gt`The answer was not sent`);
    }
  };
  const decide = (approve: boolean) =>
    send(() => answer({ environmentId, input: { id: item.id, approve } }));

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
          {item.kind === "approval"
            ? (item.merges ?? []).map((merge) => (
                <p key={merge.url} className="text-sm text-muted-foreground wrap-anywhere">
                  {gt`Merges ${{ name: merge.name }} at commit ${{ commit: merge.headSha.slice(0, 7) }}, and no later one.`}
                </p>
              ))
            : null}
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
        {/* One refused or left without an answer changed none of them. */}
        {item.kind === "approval" && (item.outcome === null || item.outcome === "approved") ? (
          <ChangedIssues
            issues={item.issues ?? []}
            more={item.outcome === null && item.mayChangeMore === true}
            made={made}
          />
        ) : null}
        {item.kind === "approval" && item.outcome === null ? (
          <WorkersAfter
            environmentId={environmentId}
            bots={item.botsAfter ?? []}
            workflows={item.workflowsAfter ?? []}
          />
        ) : null}
        {item.kind === "approval" && item.outcome === null && !props.closed ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!canRespond || sending} onClick={() => void decide(true)}>
              {item.approveLabel === "" ? gt`Approve` : item.approveLabel}
            </Button>
            <Button
              variant="outline"
              disabled={!canRespond || sending}
              onClick={() => void decide(false)}
            >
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
        {item.kind !== "approval" && item.doneAt === null && !props.closed ? (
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
            {item.kind === "runFailed" ? (
              <Button
                render={
                  <Link
                    to="/automations/$environmentId/$automationId/runs/$runId"
                    params={{
                      environmentId,
                      automationId: item.automationId,
                      runId: item.runId,
                    }}
                  />
                }
              >
                {gt`See the run`}
              </Button>
            ) : null}
            <Button
              variant={item.kind === "message" ? "outline" : "ghost"}
              disabled={!canRespond || sending}
              onClick={() =>
                void send(() =>
                  putAway({ environmentId, input: { ids: [item.id], putAway: true } }),
                )
              }
            >
              {gt`Put away`}
            </Button>
          </div>
        ) : null}
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive-foreground">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

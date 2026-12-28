import { Link } from "@tanstack/react-router";
import {
  type AutomationGraph,
  AutomationId,
  type AutomationStep,
  EnvironmentId,
  ThreadId,
  type WorkflowRunSubject,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale } from "gt-react";
import {
  CheckIcon,
  LoaderCircleIcon,
  MinusIcon,
  TriangleAlertIcon,
  UserCheckIcon,
  XIcon,
} from "lucide-react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useThreadShell } from "~/state/entities";
import { automationEnvironment } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { addressOf } from "./automationInfos";
import {
  botNameOf,
  botStepRun,
  BotThreadLink,
  promptThread,
  type StepBots,
} from "./AutomationBotStep";
import {
  commentUrl,
  ranResults,
  ranTrigger,
  touchedBy,
  waitsForPerson,
} from "./automationRun.logic";
import { isSaidDone, useFailureText } from "./automationRunText";
import {
  isWorkflowRunCutOff,
  type WorkflowRunFollowed,
  withAsksBelow,
  workflowWaitsFor,
} from "@yunoo/client-runtime/workflows";
import { useStepAction, useStepDone } from "./automationStepText";

const issueKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String])),
);
const pullRequestKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.Number])),
);

/** What a step that had nothing to write gives. */
const isEmptyWrite = Schema.decodeUnknownOption(Schema.Struct({ empty: Schema.Literal(true) }));

/** How people name an issue or a pull request a run touched: "YB-498", "me/app#7". */
export const itemName = (subject: Pick<WorkflowRunSubject, "kind" | "key" | "title">) => {
  if (subject.kind === "pullRequest") {
    return Option.match(pullRequestKey(subject.key), {
      onNone: () => subject.title,
      onSome: ([, repository, number]) => `${repository}#${number}`,
    });
  }
  return Option.match(issueKey(subject.key), {
    onNone: () => subject.title,
    // A repository's issue is a number in it; a tracker's has its own key, such as "YB-498".
    onSome: ([, , scope, key]) => (/^\d+$/.test(key) ? `${scope}#${key}` : key),
  });
};

const ranAs = (step: AutomationStep, name: string) =>
  name === step.id || name.startsWith(`${step.id}/`);

/** The automation's newest run with its steps, as it happens; `started` is one the live list may not have yet. */
export function useNewestRun(
  environmentId: EnvironmentId,
  automationId: string,
  started: string | null,
) {
  const live = useEnvironmentQuery(
    serverEnvironment.workflowsLive({ environmentId: environmentId, input: {} }),
  ).data;
  const runs = (live?.runs ?? []).filter(
    (run) => run.workflow === `automation:${automationId}` && run.status !== "skipped",
  );
  // One cancelled, as when a pause comes before its turn, says nothing of what the last one did.
  const newest = runs
    .filter((run) => run.status !== "cancelled")
    .reduce<(typeof runs)[number] | undefined>(
      (latest, run) => (latest === undefined || run.startedAt > latest.startedAt ? run : latest),
      undefined,
    );
  const runId =
    started !== null && !runs.some((run) => run.runId === started)
      ? started
      : (newest?.runId ?? null);
  return useRunDetail(environmentId, runId);
}

/** A run with its steps, as it happens. */
export function useRunDetail(environmentId: EnvironmentId, runId: string | null) {
  const read = useEnvironmentQuery(
    runId === null
      ? null
      : serverEnvironment.workflowRun({ environmentId: environmentId, input: { runId } }),
  ).data;
  const live = useEnvironmentQuery(
    runId === null ? null : serverEnvironment.workflowsLive({ environmentId, input: {} }),
  ).data;
  const detail = read === null ? null : withAsksBelow(read, live);
  // The server looks once a minute whether a bot at work asks something: its thread says so at once.
  const working = detail?.steps.find((step) => step.kind === "agent" && step.status === "running");
  const thread = useThreadShell(
    working === undefined || working.threadId === null
      ? null
      : {
          environmentId: EnvironmentId.make(working.environmentId ?? environmentId),
          threadId: ThreadId.make(working.threadId),
        },
  );
  // Its machine is off: what the thread was last known to do is from before.
  if (detail === null || workflowWaitsFor(detail.run) !== null) return detail;
  if (working === undefined || thread === null) return detail;
  const asks = thread.hasPendingUserInput || thread.hasPendingApprovals;
  return {
    ...detail,
    run: { ...detail.run, detail: `${asks ? "asks" : "agent"} ${working.name}` },
  };
}

/**
 * What the automation's newest run did, at the top of its editor and as it happens: where it ran,
 * then each step that wrote, with a link to what it wrote. A stopped run has its own banner.
 */
export function AutomationLastRun(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  /** The graph that runs. */
  readonly graph: AutomationGraph;
  readonly bots: StepBots;
  readonly detail: WorkflowRunFollowed | null | undefined;
}) {
  const source = useEnvironmentQuery(
    props.detail === undefined || props.detail === null
      ? null
      : automationEnvironment.run({
          environmentId: props.environmentId,
          input: { id: AutomationId.make(props.automationId), runId: props.detail.run.runId },
        }),
  ).data;
  // A step corrected in the run did not do what the graph says.
  const graph = source?.fixed === undefined ? props.graph : source.graph;
  const gt = useGT();
  const locale = useLocale();
  const stepAction = useStepAction(props.bots);
  const stepDone = useStepDone();
  const failureText = useFailureText();
  // "2026-12-24T11:57", in UTC: the minute it is now, which draws it again each minute.
  const now = Date.parse(`${useNowMinute()}Z`);
  const listed = useEnvironmentQuery(
    automationEnvironment.list({ environmentId: props.environmentId, input: {} }),
  ).data;
  const { detail } = props;
  if (detail === undefined || detail === null || detail.run.status === "stopped") return null;
  const { run } = detail;
  const asking = graph.steps.find((step) => run.detail === `asks ${step.id}`);
  const asker = asking?.type === "bot" ? botNameOf(props.bots, asking) : undefined;
  const going = run.endedAt === null;
  const away = workflowWaitsFor(run);
  const last = listed?.automations.find((each) => each.id === props.automationId)?.lastRun;
  // The run is over once the prompt is sent: how the agent's turn went is told with the automation.
  const unfinished = last?.status === "unfinished" && last.runId === run.runId;
  // What started it: the subject a run declares, else the item its trigger brought.
  const started = run.subject ?? detail.references.find((each) => each.origin === "trigger");
  const on = started === undefined ? null : itemName(started);
  const current = graph.steps.find((step) =>
    detail.steps.some((each) => each.status === "running" && ranAs(step, each.name)),
  );
  const waiting =
    going &&
    (detail.asksBelow !== undefined || waitsForPerson(run.status, run.detail, current?.type));
  // A step that failed holds the run until someone resumes or stops it.
  const stuck = run.status === "paused";
  const isCutOff = isWorkflowRunCutOff(run);
  const failed = graph.steps.find((step) =>
    detail.steps.some((each) => each.name === step.id && each.status === "failed"),
  );
  const unable = failed?.type === "bot" ? (botNameOf(props.bots, failed) ?? gt`A bot`) : null;
  const ago = (() => {
    const minutes = Math.max(
      0,
      Math.floor((now - Date.parse(run.endedAt ?? run.startedAt)) / 60_000),
    );
    const say = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    if (minutes < 1) return gt`just now`;
    if (minutes < 60) return say.format(-minutes, "minute");
    if (minutes < 24 * 60) return say.format(-Math.round(minutes / 60), "hour");
    return say.format(-Math.round(minutes / (24 * 60)), "day");
  })();
  const results = ranResults(graph, detail, source?.trigger ?? null);
  const all = graph.steps.flatMap((step) => {
    const ran = detail.steps.filter((each) => ranAs(step, each.name));
    // The first line says it waits: it is not at work.
    if (ran.length === 0 || away?.step === step.id) return [];
    const touched = touchedBy(step, detail, addressOf(step, results));
    const item = touched === undefined ? on : itemName(touched);
    const status = ran.some((each) => each.status === "failed")
      ? ("failed" as const)
      : ran.some((each) => each.status === "running")
        ? ("running" as const)
        : ("done" as const);
    const name = step.type === "bot" ? (botNameOf(props.bots, step) ?? gt`A bot`) : null;
    const result = ran.find((each) => each.name === step.id)?.result;
    const wroteNothing = Option.isSome(isEmptyWrite(result));
    const action =
      name === null && status === "done"
        ? wroteNothing
          ? gt`Nothing to write: its text was empty`
          : isSaidDone(result) && item !== null
            ? gt`Comment on ${{ item }} marked as already posted`
            : stepDone(step, item)
        : name === null || status === "running"
          ? stepAction(step, item)
          : status === "failed"
            ? gt`${{ name }} could not finish`
            : gt`${{ name }} has finished`;
    if (action === null) return [];
    const inbox = step.type === "notify" || step.type === "approval";
    const thread =
      step.type === "bot"
        ? (botStepRun(detail, step.id, props.environmentId)?.thread ?? null)
        : step.type === "prompt"
          ? promptThread(result, props.environmentId)
          : null;
    const url = step.type === "bot" ? null : (commentUrl(detail, step) ?? touched?.url ?? null);
    return [{ id: step.id, type: step.type, action, status, inbox, thread, url }];
  });
  // The first line says the prompt was sent, and opens the thread to see why it stopped there.
  const lines = unfinished ? all.filter((line) => line.type !== "prompt") : all;
  const unanswered = unfinished ? all.find((line) => line.type === "prompt")?.thread : undefined;
  return (
    <div role="status" className="flex flex-col gap-1.5 border-b px-6 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {stuck || unfinished ? (
          <TriangleAlertIcon aria-hidden className="size-4 shrink-0 text-warning-foreground" />
        ) : waiting ? (
          <UserCheckIcon aria-hidden className="size-4 shrink-0 text-info-foreground" />
        ) : going ? (
          <LoaderCircleIcon aria-hidden className="size-4 shrink-0 animate-spin" />
        ) : (
          <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
        )}
        <span className="min-w-0 flex-1 basis-56 font-medium">
          {stuck
            ? ranTrigger(detail).state === "failed"
              ? failureText.unreadTrigger(on)
              : unable === null
                ? gt`A step could not finish`
                : gt`${{ name: unable }} could not finish`
            : waiting
              ? asker !== undefined
                ? on === null
                  ? gt`${{ name: asker }} is waiting for your answer`
                  : gt`${{ name: asker }} is waiting for your answer about ${{ item: on }}`
                : on === null
                  ? gt`Waiting for your answer`
                  : gt`Waiting for your answer about ${{ item: on }}`
              : away !== null
                ? gt`Waiting for ${{ machine: away.machine }}, which is off`
                : going
                  ? on === null
                    ? gt`Running…`
                    : gt`Running on ${{ item: on }}…`
                  : unfinished
                    ? gt`Prompt sent ${{ when: ago }}, but the agent did not finish`
                    : on === null
                      ? gt`Ran ${{ when: ago }}`
                      : gt`Ran ${{ when: ago }} on ${{ item: on }}`}
        </span>
        {unanswered === undefined || unanswered === null ? null : (
          <BotThreadLink
            thread={unanswered}
            className="shrink-0 text-xs text-muted-foreground underline underline-offset-2"
          >
            {gt`Open the thread`}
          </BotThreadLink>
        )}
        <Link
          to="/automations/$environmentId/$automationId/runs/$runId"
          params={{
            environmentId: props.environmentId,
            automationId: props.automationId,
            runId: run.runId,
          }}
          className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          <T>See the run</T>
        </Link>
      </div>
      {lines.length === 0 ? null : (
        <ul className="flex flex-col gap-1 ps-6">
          {lines.map((line) => (
            <li key={line.id} className="flex items-center gap-2 text-muted-foreground">
              {line.status === "failed" ? (
                <XIcon aria-hidden className="size-3.5 shrink-0 text-destructive-foreground" />
              ) : line.status === "running" && isCutOff ? (
                <MinusIcon aria-hidden className="size-3.5 shrink-0" />
              ) : line.status === "running" ? (
                <LoaderCircleIcon aria-hidden className="size-3.5 shrink-0 animate-spin" />
              ) : (
                <CheckIcon aria-hidden className="size-3.5 shrink-0" />
              )}
              <span className="min-w-0 truncate">{line.action}</span>
              {line.thread !== null ? (
                <BotThreadLink
                  thread={line.thread}
                  className="shrink-0 text-xs underline underline-offset-2"
                >
                  {gt`Open the thread`}
                </BotThreadLink>
              ) : line.inbox ? (
                <Link
                  to="/inbox"
                  search={{ env: props.environmentId }}
                  className="shrink-0 text-xs underline underline-offset-2 hover:text-foreground"
                >
                  {gt`Open the inbox`}
                </Link>
              ) : line.url === null ? null : (
                <a
                  href={line.url}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-xs underline underline-offset-2 hover:text-foreground"
                >
                  {gt`Open`}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

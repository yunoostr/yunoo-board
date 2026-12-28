import { Link } from "@tanstack/react-router";
import { workflowRunLink } from "~/lib/workflowRunLink";
import {
  AUTOMATION_TRIGGER_ID,
  type AutomationId,
  type AutomationGraph,
  type AutomationStep,
  type AutomationTryItem,
  type EnvironmentId,
  ProjectId,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import {
  stepAsksLines,
  stepPausedLines,
  type WorkflowRunFollowed,
  isMachineInDoubt,
  workflowPauseNote,
} from "@yunoo/client-runtime/workflows";
import { part, plural, useGT, useLocale, useMessages } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  botOf,
  BotStepResult,
  botStepRun,
  promptThread,
  BotThreadLink,
  type StepBots,
  botNameOf,
} from "./AutomationBotStep";
import { SIDE_PANEL } from "./HistoryPages";
import { itemName } from "./AutomationLastRun";
import { RunActions, useServiceName } from "./AutomationRunActions";
import {
  branchTaken,
  commentUrl,
  doneSteps,
  ranStep,
  ranStopped,
  ranTrigger,
  touchedBy,
} from "./automationRun.logic";
import {
  isSaidDone,
  useDidText,
  useFailureText,
  useMoments,
  useOpening,
} from "./automationRunText";
import {
  addressOf,
  exampleOf,
  infoPaths,
  type Results,
  useInfoNames,
  written,
} from "./automationInfos";
import { type ChangeDraft, type StepDraft, useStepFix } from "./AutomationStepFix";
import type { StepText } from "./automationStepText";
import type { ServiceConnection } from "./serviceConnection";
import { useWithheldText } from "./withheldText";

/** Whether what stopped the run is fixed: it goes on once its owner says so. */
export const awaitsResume = (detail: WorkflowRunDetail, connection: ServiceConnection) =>
  detail.run.status === "paused" && connection === "connected";

/** What came of a step in a few words, for its card; null where what it does says it. */
export function useRanLine() {
  const gt = useGT();
  const did = useDidText();
  const failure = useFailureText();
  const { moment } = useMoments();
  const opening = useOpening();
  const withheld = useWithheldText();
  const lineOf = (step: AutomationStep | null, detail: WorkflowRunFollowed): string | null => {
    const ran = step === null ? ranTrigger(detail) : ranStep(detail, step);
    const result = ran.main?.result ?? null;
    switch (ran.state) {
      case "none":
        return null;
      case "failed":
        return step === null
          ? failure.shortOfTrigger(ran.failed?.failure)
          : failure.short(ran.failed?.failure);
      case "cut":
        return gt`stopped here`;
      case "running":
        return step?.type === "bot" ? null : gt`running…`;
      case "waiting":
        if (step?.type === "bot") return null;
        if (step?.type === "workflow") {
          return detail.asksBelow?.some((each) => each.step === step.id) === true
            ? gt`its workflow is waiting for your answer`
            : gt`its workflow is paused`;
        }
        if (step?.type !== "wait") return gt`waiting for your answer`;
        return ran.until === null
          ? gt`waiting before it goes on`
          : gt`goes on ${{ when: moment(ran.until) }}`;
      case "done":
        break;
    }
    if (step === null) return null;
    switch (step.type) {
      case "condition":
        return branchTaken(step, ran) === "yes" ? gt`Yes` : gt`No`;
      case "approval":
        return typeof result !== "object" || result === null
          ? gt`no answer in time`
          : branchTaken(step, ran) === "yes"
            ? gt`approved`
            : gt`refused`;
      case "wait":
        return gt`the wait is over`;
      case "issue":
      case "pullRequest": {
        const fields =
          typeof result === "object" && result !== null && !Array.isArray(result) ? result : {};
        if ("empty" in fields) return gt`nothing to write`;
        const to =
          step.action === "setState"
            ? step.state
            : step.action === "setPriority"
              ? step.priority
              : undefined;
        return did({
          type: step.type,
          ...(step.action === undefined ? {} : { action: step.action }),
          count: 1,
          ...(typeof to === "string" ? { to } : {}),
          ...(isSaidDone(result) ? { isSaidDone: true } : {}),
        });
      }
      default:
        return ranStopped(step, result)
          ? gt`its workflow was stopped`
          : did({ type: step.type, count: 1 });
    }
  };
  /** Null, the step is what started the run. */
  return (step: AutomationStep | null, detail: WorkflowRunFollowed): string | null => {
    const line = lineOf(step, detail);
    if (line !== null) return opening(withheld(line));
    if (step === null) return null;
    const { main, state } = ranStep(detail, step);
    // What it read is told by its own title, as it is written.
    if (state !== "done" || !("action" in step) || step.action !== "read") return null;
    const title = exampleOf({ [step.id]: main?.result ?? null }, titleOf(step.id));
    return title === null ? null : withheld(title);
  };
}

/** Causes Yunoo found by itself: nothing answered more than its sentence says. */
const SAID_IN_FULL: ReadonlySet<string> = new Set([
  "notConnected",
  "missingProject",
  "missingState",
  "missingWorkflow",
  "badPayload",
  "notANumber",
  "notApproved",
  "newCommits",
  "unverified",
  "unsupported",
  "maybeStarted",
  "mayStillWork",
  "agentCut",
  "agentMachineOff",
  "agentThreadGone",
  "agentThreadMoved",
]);

const HERE = { correctsHere: true };
const titleOf = (step: string) => ({ step, path: ["title"] });

const webAddress = (text: string | undefined) => (/^https?:\/\//i.test(text ?? "") ? text : "");

/** The text a step wrote; empty for one that writes none. */
const wrote = (step: AutomationStep, results: Results): string => {
  switch (step.type) {
    case "notify":
      return written(step.message, results);
    case "approval":
      return written(step.question, results);
    case "prompt":
      return step.prompt ?? "";
    case "issue":
      return step.action === "comment"
        ? written(step.body, results)
        : step.action === "create"
          ? [written(step.issueTitle, results), written(step.body, results)]
              .filter((text) => text.trim() !== "")
              .join("\n\n")
          : "";
    case "pullRequest":
      return step.action === "comment" ? written(step.body, results) : "";
    default:
      return "";
  }
};

function Part(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={props.title} className="flex flex-col gap-2 text-sm">
      <span className="text-muted-foreground">{props.title}</span>
      {props.children}
    </section>
  );
}

function Words(props: { readonly text: string }) {
  const withheld = useWithheldText();
  return (
    <p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 px-3.5 py-3">
      {withheld(props.text)}
    </p>
  );
}

const LINK =
  "inline-flex items-center gap-1.5 self-start rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** What a run did with one step: its result, or why it stopped there. Nothing is changed here. */
export function AutomationRunStep(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: AutomationId;
  readonly graph: AutomationGraph;
  readonly detail: WorkflowRunFollowed;
  /** The issue or the pull request that started the run. */
  readonly item: AutomationTryItem | undefined;
  readonly results: Results;
  readonly bots: StepBots;
  /** The step, or null for what started the run. */
  readonly step: AutomationStep | null;
  readonly text: StepText;
  /** A person corrected the step in this run. */
  readonly fixed: boolean;
  /** Of the account the failed step was turned down for. */
  readonly connection: ServiceConnection;
  /** What the person changed of the step so far: kept while the panel is closed. */
  readonly draft: StepDraft | undefined;
  readonly onDraft: ChangeDraft;
  /** The run went on from its failure. */
  readonly onResumed: () => void;
  readonly onMovedOn: (asked: "resume" | "stop") => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { moment } = useMoments();
  const failureText = useFailureText();
  const withheld = useWithheldText();
  const m = useMessages();
  const infoName = useInfoNames();
  const locale = useLocale();
  const names = (all: ReadonlyArray<string>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(new Set(all));
  const { connection, detail, graph, results, step, text } = props;
  const ran = step === null ? ranTrigger(detail) : ranStep(detail, step);
  const { failed, main, state } = ran;
  const bot = step?.type === "bot" ? botOf(props.bots, step) : undefined;
  const run = step?.type === "bot" ? botStepRun(detail, step.id, props.environmentId) : null;

  const touched = step === null ? undefined : touchedBy(step, detail, addressOf(step, results));
  const name = touched === undefined ? (props.item?.name ?? null) : itemName(touched);
  // A failed step noted nothing: it was on what started the run only if its address says so.
  const isOn =
    step !== null &&
    !(step.type === "issue" && step.action === "create") &&
    (touched !== undefined || addressOf(step, results) === props.item?.url);
  /** What the step wrote on; null when it is not known, and for a new issue. */
  const on = isOn ? name : null;
  const link =
    step === null
      ? props.item?.url
      : step.type === "issue" || step.type === "pullRequest"
        ? (commentUrl(detail, step) ??
          touched?.url ??
          (webAddress(addressOf(step, results)) || undefined))
        : undefined;
  const linked = step === null || touched !== undefined ? name : on;
  /** A new issue whose filing is not known to have worked is looked for among the project's. */
  const looksIn =
    step?.type === "issue" &&
    step.action === "create" &&
    failed?.failure?.unsure === true &&
    step.project !== undefined
      ? {
          who: "all" as const,
          selectedEnvironmentId: props.environmentId,
          selectedProjectId: ProjectId.make(step.project),
          status: "all" as const,
          order: "created" as const,
        }
      : null;

  const endedAt = failed?.endedAt ?? main?.endedAt ?? null;
  const when = moment(
    step === null && state === "done"
      ? detail.run.startedAt
      : (endedAt ?? main?.startedAt ?? failed?.startedAt ?? detail.run.startedAt),
  );
  const saidDone = state === "done" && isSaidDone(main?.result);
  const status = (() => {
    switch (state) {
      case "none":
        return gt`This run did not go through this step`;
      case "failed":
        return gt`${plural(
          { count: Math.max(1, failed?.attempts ?? 1) },
          {
            one: part`Failed ${{ when }}`,
            other: part`Failed ${{ when }}, after ${{ count: failed?.attempts ?? 1 }} tries`,
          },
        )}`;
      case "cut":
        return gt`The run was stopped during this step`;
      case "running":
      case "waiting":
        return gt`Started ${{ when }}`;
      case "done":
        return step === null
          ? gt`Started the run ${{ when }}`
          : saidDone
            ? gt`Marked as already done ${{ when }}`
            : props.fixed
              ? gt`Done ${{ when }}, after a correction`
              : gt`Done ${{ when }}`;
    }
  })();

  const done = doneSteps(graph, detail);
  const before = done.length;
  const failure = failed?.failure;
  const service = useServiceName(failure);
  const note = detail.run.status === "paused" ? workflowPauseNote(failure, m, HERE) : null;
  /** Its account works again: what is left is to resume it. */
  const ready = state === "failed" && awaitsResume(detail, connection);
  const restingBots = done.flatMap((each) =>
    each.type === "bot" ? (botNameOf(props.bots, each) ?? []) : [],
  );
  /** What the app or the bot answered, to look for the cause. */
  const raw =
    !ready && state === "failed" && !SAID_IN_FULL.has(failure?.code ?? "")
      ? (failed?.detail ?? "").trim()
      : "";
  const said =
    state === "failed"
      ? (failure?.writes ?? "").trim()
      : state === "done" && step !== null
        ? wrote(step, results).trim()
        : state === "waiting" && step?.type === "approval"
          ? wrote(step, results).trim()
          : "";
  const resumable = state === "failed" && detail.run.status === "paused";
  const fix = useStepFix({
    environmentId: props.environmentId,
    automationId: props.automationId,
    run: detail.run,
    step: resumable && failure?.fixable === true ? step : null,
    draft: props.draft,
    onDraft: props.onDraft,
  });
  const thread =
    run?.thread ??
    (step?.type === "prompt" ? promptThread(main?.result, props.environmentId) : null);
  const asks = step !== null && state === "waiting" ? stepAsksLines(detail, step.id, m) : [];
  const paused = step !== null && state === "waiting" ? stepPausedLines(detail, step.id, m) : [];
  /** The run of the workflow the step started. */
  const started = detail.children?.find((child) => child.parentStep === step?.id);
  const runLink = (runId: string, label: string) => (
    <Link {...workflowRunLink(props.environmentId, { runId })} className={LINK}>
      {label}
      <ArrowUpRightIcon aria-hidden className="size-3.5" />
    </Link>
  );
  const facts =
    step === null
      ? infoPaths(graph.trigger).flatMap((path) => {
          const value = exampleOf(results, { step: AUTOMATION_TRIGGER_ID, path });
          const shown = path[0] === "title" || path[0] === "url" || path[0] === "displayKey";
          return value === null || value === "" || (shown && props.item !== undefined)
            ? []
            : [{ label: infoName(path, graph.trigger), value }];
        })
      : [];

  return (
    <aside aria-label={gt`What the run did here`} className={SIDE_PANEL}>
      <header className="flex items-start gap-3 px-5 pt-4 pb-2">
        <span
          aria-hidden
          className={cn(
            "flex size-10 shrink-0 items-center justify-center ",
            step?.type !== "bot" && "rounded-lg border [&_svg]:size-5",
            !text.logo && "text-muted-foreground",
          )}
        >
          {bot === undefined ? (
            <text.Icon />
          ) : (
            <StillBotAvatar environmentId={props.bots.environmentId} bot={bot} size={40} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold break-words">{text.name}</h2>
          <p
            className={cn(
              "flex items-start gap-1.5 text-sm text-muted-foreground",
              state === "failed" && !ready && "text-destructive-foreground",
            )}
          >
            {state === "failed" && !ready ? (
              <XIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
            ) : state === "done" || ready ? (
              <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />
            ) : null}
            <span className="min-w-0">{ready ? gt`${{ service }} is reconnected` : status}</span>
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={gt`Close`} onClick={props.onClose}>
          <XIcon />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-4">
        {state !== "failed" ? null : (
          <Part title={gt`What happened`}>
            <p>
              {(ready
                ? [
                    gt`The connection works again.`,
                    before === 0
                      ? gt`You can resume here.`
                      : gt`${plural(
                          { count: before },
                          {
                            one: "You can resume here: the step before it will not be done again.",
                            other: part`You can resume here: the ${{ count: before }} steps before it will not be done again.`,
                          },
                        )}`,
                    ...(restingBots.length === 0
                      ? []
                      : [
                          gt`${plural(
                            { count: restingBots.length },
                            {
                              one: part`${{ bots: names(restingBots) }} will not be started again.`,
                              other: part`${{ bots: names(restingBots) }} will not be started again.`,
                            },
                          )}`,
                        ]),
                  ]
                : [
                    ...(step === null ? [failureText.unreadTrigger(props.item?.name ?? null)] : []),
                    ...(step === null && !failureText.isExplained(failure)
                      ? []
                      : [failureText.long(failure)]),
                    ...(before === 0
                      ? []
                      : [
                          gt`${plural(
                            { count: before },
                            {
                              one: "The step before it worked.",
                              other: part`The ${{ count: before }} steps before it worked.`,
                            },
                          )}`,
                        ]),
                    ...(detail.run.resumesAt === null
                      ? []
                      : [gt`It tries again by itself ${{ when: moment(detail.run.resumesAt) }}.`]),
                  ]
              ).join(" ")}
            </p>
            {note === null || failure?.code === "refused" ? null : <p>{note.text}</p>}
            {note === null || note.said === null ? null : (
              <p className="break-words whitespace-pre-wrap">{withheld(note.said)}</p>
            )}
            {raw === "" ? null : (
              <Collapsible>
                <CollapsibleTrigger className="group flex items-center gap-2 rounded-md text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <ChevronDownIcon
                    aria-hidden
                    className="size-3.5 shrink-0 -rotate-90 transition-transform group-data-panel-open:rotate-0"
                  />
                  {gt`Technical details`}
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <div className="pt-2">
                    <Words text={raw} />
                  </div>
                </CollapsiblePanel>
              </Collapsible>
            )}
          </Part>
        )}
        {step !== null || props.item === undefined ? null : (
          <Part title={gt`What started it`}>
            <p>{withheld(gt`${{ item: props.item.name }}: ${{ title: props.item.title }}`)}</p>
          </Part>
        )}
        {facts.length === 0 ? null : (
          <dl className="grid grid-cols-[fit-content(50%)_minmax(0,1fr)] text-sm">
            {facts.map(({ label, value }) => (
              <div key={label} className="col-span-2 grid grid-cols-subgrid border-b py-2.5">
                <dt className="pe-4 text-muted-foreground">{label}</dt>
                <dd className="break-words">{withheld(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        {run === null || run.awayOn === null || state !== "running" ? null : (
          <Part title={gt`What it waits for`}>
            <p>{gt`${{ machine: run.awayOn }} is off. The run goes on by itself once it is back.`}</p>
          </Part>
        )}
        {step?.type === "bot" && run !== null && state !== "failed" && state !== "cut" ? (
          <BotStepResult bots={props.bots} step={step} run={run} />
        ) : null}
        {asks.length + paused.length === 0 ? null : (
          <Part title={gt`What it waits for`}>
            {asks.map(({ text, runId }) => (
              <Fragment key={runId}>
                <p>{withheld(text)}</p>
                {runLink(runId, gt`Reply`)}
              </Fragment>
            ))}
            {paused.map(({ text, runId }) => (
              <Fragment key={runId ?? ""}>
                <p>{withheld(text)}</p>
                {runId === undefined ? null : runLink(runId, gt`Open the workflow's run`)}
              </Fragment>
            ))}
          </Part>
        )}
        {step?.type === "workflow" && state === "done" && ranStopped(step, main?.result ?? null) ? (
          <div className="flex flex-col gap-2 text-sm">
            <p>
              {withheld(
                gt`The workflow “${{ workflow: step.workflow ?? "" }}” was stopped before the end. The automation went on without its result.`,
              )}
            </p>
            {started === undefined ? null : runLink(started.runId, gt`Open the workflow's run`)}
          </div>
        ) : null}
        {step?.type === "condition" && state === "done" ? (
          <p className="text-sm">
            {branchTaken(step, ran) === "yes"
              ? gt`The run went on with the “Yes” path.`
              : gt`The run went on with the “No” path.`}
          </p>
        ) : null}
        {fix === null ? null : (
          <section aria-label={gt`Correct the step`} className="flex flex-col gap-4 text-sm">
            <h3 className="font-medium">{gt`Correct the step`}</h3>
            {fix.fields}
          </section>
        )}
        {said === "" || fix !== null ? null : (
          <Part
            title={
              state === "failed" || saidDone
                ? on === null
                  ? gt`What the step was going to write`
                  : gt`What the step was going to write on ${{ item: on }}`
                : step?.type === "approval"
                  ? gt`Its question`
                  : on === null
                    ? gt`What it wrote`
                    : gt`What it wrote on ${{ item: on }}`
            }
          >
            <Words text={said} />
          </Part>
        )}
        {link === undefined ? null : (
          <a href={link} target="_blank" rel="noreferrer" className={LINK}>
            {linked === null ? gt`Open` : gt`Open ${{ item: linked }}`}
            <ArrowUpRightIcon aria-hidden className="size-3.5" />
          </a>
        )}
        {looksIn === null ? null : (
          <Link to="/issues" search={looksIn} className={LINK}>
            {gt`Open the issues of the project`}
            <ArrowUpRightIcon aria-hidden className="size-3.5" />
          </Link>
        )}
      </div>
      {resumable || thread !== null ? (
        <footer className="flex flex-col gap-3 border-t px-5 py-4">
          {resumable ? (
            <RunActions
              environmentId={props.environmentId}
              run={detail.run}
              failure={failure}
              note={note}
              connection={connection}
              fix={fix?.send ?? null}
              isChoosing={fix?.isChoosing === true}
              lost={
                isMachineInDoubt(failure)
                  ? (note?.outcome ?? null)
                  : failure?.unsure === true
                    ? gt`${{ service }} may have done this step already, and Yunoo will not check.`
                    : said !== ""
                      ? on === null
                        ? gt`The text it was going to write is not written.`
                        : gt`What it was going to write on ${{ item: on }} is not written.`
                      : restingBots.length > 0
                        ? gt`The steps after it do not use what ${{ bots: names(restingBots) }} answered.`
                        : null
              }
              onResumed={props.onResumed}
              onMovedOn={props.onMovedOn}
            />
          ) : null}
          {thread === null ? null : (
            <BotThreadLink thread={thread} className="self-start text-muted-foreground">
              {run?.status === "waiting" ? gt`Answer in its thread` : gt`Open its thread`}
            </BotThreadLink>
          )}
        </footer>
      ) : state === "waiting" && step?.type === "approval" ? (
        <footer className="border-t px-5 py-4">
          <Link to="/inbox" search={{ env: props.environmentId }} className={LINK}>
            {gt`Answer in the inbox`}
            <ArrowUpRightIcon aria-hidden className="size-3.5" />
          </Link>
        </footer>
      ) : null}
    </aside>
  );
}

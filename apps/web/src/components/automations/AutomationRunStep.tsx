import { Link } from "@tanstack/react-router";
import {
  AUTOMATION_TRIGGER_ID,
  type AutomationGraph,
  type AutomationStep,
  type AutomationTryItem,
  type AutomationValue,
  type EnvironmentId,
  isAutomationTextPart,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import type * as Schema from "effect/Schema";
import { part, plural, useGT } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import {
  botOf,
  BotStepResult,
  botStepRun,
  BotThreadLink,
  type StepBots,
} from "./AutomationBotStep";
import { SIDE_PANEL } from "./AutomationHistory";
import { itemName } from "./AutomationLastRun";
import { branchTaken, commentUrl, doneSteps, ranStep } from "./automationRun.logic";
import { useDidText, useFailureText, useMoments } from "./automationRunText";
import { exampleOf, infoPaths, useInfoNames } from "./automationInfos";
import type { StepText } from "./automationStepText";

type Results = Readonly<Record<string, Schema.Json>>;

/** What came of a step in a few words, for its card; null where what it does says it. */
export function useRanLine() {
  const gt = useGT();
  const did = useDidText();
  const failure = useFailureText();
  const { moment } = useMoments();
  return (step: AutomationStep, detail: WorkflowRunDetail): string | null => {
    const ran = ranStep(detail, step);
    const result = ran.main?.result ?? null;
    switch (ran.state) {
      case "none":
        return null;
      case "failed":
        return failure.short(ran.failed?.failure);
      case "cut":
        return gt`stopped here`;
      case "running":
        return step.type === "bot" ? null : gt`running…`;
      case "waiting":
        if (step.type === "bot") return null;
        if (step.type !== "wait") return gt`waiting for your answer`;
        return ran.until === null
          ? gt`waiting before it goes on`
          : gt`goes on ${{ when: moment(ran.until) }}`;
      case "done":
        break;
    }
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
        if (step.action === "read") return exampleOf({ [step.id]: result }, titleOf(step.id));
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
        });
      }
      default:
        return did({ type: step.type, count: 1 });
    }
  };
}

const titleOf = (step: string) => ({ step, path: ["title"] });

/** A setting as the run wrote it, with what the steps before it gave. */
const written = (value: AutomationValue | undefined, results: Results) =>
  (value ?? [])
    .map((each) => (isAutomationTextPart(each) ? each.text : (exampleOf(results, each.ref) ?? "")))
    .join("");

/** The address of what a step acts on, as the run read it. */
const addressOf = (step: AutomationStep, results: Results): string | undefined =>
  step.type === "issue"
    ? written(step.issue, results).trim()
    : step.type === "pullRequest"
      ? written(step.pullRequest, results).trim()
      : undefined;

/** The text a step wrote; empty for one that writes none. */
const wrote = (step: AutomationStep, results: Results): string => {
  switch (step.type) {
    case "notify":
      return written(step.message, results);
    case "approval":
      return written(step.question, results);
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

const Words = (props: { readonly text: string }) => (
  <p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 px-3.5 py-3">
    {props.text}
  </p>
);

const LINK =
  "inline-flex items-center gap-1.5 self-start rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** What a run did with one step: its result, or why it stopped there. Nothing is changed here. */
export function AutomationRunStep(props: {
  readonly environmentId: EnvironmentId;
  readonly graph: AutomationGraph;
  readonly detail: WorkflowRunDetail;
  /** The issue or the pull request that started the run. */
  readonly item: AutomationTryItem | undefined;
  readonly results: Results;
  readonly bots: StepBots;
  /** The step, or null for what started the run. */
  readonly step: AutomationStep | null;
  readonly text: StepText;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { moment } = useMoments();
  const failureText = useFailureText();
  const infoName = useInfoNames();
  const { detail, graph, results, step, text } = props;
  const ran = step === null ? null : ranStep(detail, step);
  const state = ran?.state ?? "done";
  const { failed, main } = ran ?? {};
  const bot = step?.type === "bot" ? botOf(props.bots, step) : undefined;
  const run = step?.type === "bot" ? botStepRun(detail, step.id, props.environmentId) : null;

  const touched =
    step === null
      ? undefined
      : detail.references.find(
          (each) =>
            each.kind !== "url" &&
            each.kind !== "thread" &&
            each.steps.some((name) => name === step.id || name.startsWith(`${step.id}/`)),
        );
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
        ? (commentUrl(detail, step) ?? touched?.url ?? undefined)
        : undefined;

  const endedAt = failed?.endedAt ?? main?.endedAt ?? null;
  const when = moment(
    step === null
      ? detail.run.startedAt
      : (endedAt ?? main?.startedAt ?? failed?.startedAt ?? detail.run.startedAt),
  );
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
        return step === null ? gt`Started the run ${{ when }}` : gt`Done ${{ when }}`;
    }
  })();

  const before = doneSteps(graph, detail);
  const failure = failed?.failure;
  // A cause this version has no words for still says what the app or the bot answered.
  const raw =
    state === "failed" && (failure === undefined || failure.code === "failed")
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
              state === "failed" && "text-destructive-foreground",
            )}
          >
            {state === "failed" ? (
              <XIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
            ) : state === "done" ? (
              <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />
            ) : null}
            <span className="min-w-0">{status}</span>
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
              {[
                failureText.long(failure),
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
              ].join(" ")}
            </p>
            {raw === "" ? null : <Words text={raw} />}
          </Part>
        )}
        {step !== null || props.item === undefined ? null : (
          <Part title={gt`What started it`}>
            <p>{gt`${{ item: props.item.name }}: ${{ title: props.item.title }}`}</p>
          </Part>
        )}
        {facts.length === 0 ? null : (
          <dl className="grid grid-cols-[fit-content(50%)_minmax(0,1fr)] text-sm">
            {facts.map(({ label, value }) => (
              <div key={label} className="col-span-2 grid grid-cols-subgrid border-b py-2.5">
                <dt className="pe-4 text-muted-foreground">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {step?.type === "bot" && run !== null && state !== "failed" && state !== "cut" ? (
          <BotStepResult bots={props.bots} step={step} run={run} />
        ) : null}
        {step?.type === "condition" && ran !== null && state === "done" ? (
          <p className="text-sm">
            {branchTaken(step, ran) === "yes"
              ? gt`The run went on with the “Yes” path.`
              : gt`The run went on with the “No” path.`}
          </p>
        ) : null}
        {said === "" ? null : (
          <Part
            title={
              state === "failed"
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
            {name === null ? gt`Open` : gt`Open ${{ item: name }}`}
            <ArrowUpRightIcon aria-hidden className="size-3.5" />
          </a>
        )}
      </div>
      {run?.thread === null || run === null ? (
        detail.run.status === "paused" && state === "failed" ? (
          <footer className="border-t px-5 py-4">
            <WorkflowsLink environmentId={props.environmentId} runId={detail.run.runId} />
          </footer>
        ) : state === "waiting" && step?.type === "approval" ? (
          <footer className="border-t px-5 py-4">
            <Link to="/inbox" search={{ env: props.environmentId }} className={LINK}>
              {gt`Answer in the inbox`}
              <ArrowUpRightIcon aria-hidden className="size-3.5" />
            </Link>
          </footer>
        ) : null
      ) : (
        <footer className="flex flex-wrap gap-x-5 gap-y-2 border-t px-5 py-4">
          <BotThreadLink thread={run.thread} className="text-muted-foreground">
            {run.status === "waiting" ? gt`Answer in its thread` : gt`Open its thread`}
          </BotThreadLink>
          {detail.run.status === "paused" && state === "failed" ? (
            <WorkflowsLink environmentId={props.environmentId} runId={detail.run.runId} />
          ) : null}
        </footer>
      )}
    </aside>
  );
}

/** Where a run that stopped on a step is resumed or stopped for good. */
export function WorkflowsLink(props: {
  readonly environmentId: EnvironmentId;
  readonly runId: string;
}) {
  const gt = useGT();
  return (
    <Link to="/workflows" search={{ env: props.environmentId, run: props.runId }} className={LINK}>
      {gt`Resume or stop it in Workflows`}
      <ArrowUpRightIcon aria-hidden className="size-3.5" />
    </Link>
  );
}

import { Link } from "@tanstack/react-router";
import {
  AUTOMATION_TRIGGER_ID,
  AutomationId,
  AutomationNotFoundError,
  AutomationRunError,
  type AutomationRunSource,
  type AutomationStep,
  type EnvironmentId,
  isAutomationUnreadable,
} from "@yunoo/contracts";
import {
  isWorkflowAtWork,
  isWorkflowRunCutOff,
  workflowMovedOnText,
  workflowPausedDetail,
  type WorkflowRunFollowed,
  workflowWaitsFor,
} from "@yunoo/client-runtime/workflows";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, HistoryIcon, WorkflowIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "~/env";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { automationEnvironment } from "~/state/automations";
import { workflowRunLink } from "~/lib/workflowRunLink";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { botStepRun, useAnswerText, useStepBots } from "./AutomationBotStep";
import { useAppFrame } from "../new-design/appFrameSlots";
import { NodeView } from "../new-design/automations/AutomationGraph";
import { AutomationPanels } from "../new-design/automations/AutomationPanels";
import { CanvasView, type RanCard } from "./AutomationCanvas";
import { type CanvasNode, canvasTree, drawnOrder, type Place } from "./automationCanvas.logic";
import { AutomationHistory } from "./AutomationHistory";
import { useRunDetail } from "./AutomationLastRun";
import {
  doneSteps,
  ranPath,
  ranResults,
  ranStep,
  ranTrigger,
  stoppedOn,
  waitsForPerson,
} from "./automationRun.logic";
import {
  type Outcome,
  ResumeRun,
  StopAgain,
  StopRun,
  useNoAnswerText,
} from "./AutomationRunActions";
import type { StepDraft } from "./AutomationStepFix";
import { AutomationRunStep, awaitsResume, useRanLine } from "./AutomationRunStep";
import { PHRASE, useMoments, useNotBegunText, useOpening } from "./automationRunText";
import { useStepText } from "./automationStepText";
import { StopStuckRun } from "./AutomationStuckRuns";
import { useServiceConnection } from "./serviceConnection";
import { useWithheldText } from "./withheldText";

interface RunPageProps {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  readonly runId: string;
  /** The history beside the canvas, which the page's address keeps. */
  readonly showHistory: boolean;
  readonly onHistory: (open: boolean) => void;
}

const ANSWERS_SHOWN = 2;
const isGone = Schema.is(AutomationRunError);
const isDeleted = Schema.is(AutomationNotFoundError);

/** The steps of a run on the version that ran, coloured by what it did, and the one opened. */
function RunCanvas(
  props: RunPageProps & {
    readonly source: AutomationRunSource;
    readonly detail: WorkflowRunFollowed;
    /** Reads the run again. */
    readonly onRefresh: () => void;
    /** On top of the steps, in the new design. */
    readonly header: ReactNode;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { detail, environmentId, showHistory, source } = props;
  const framed = useAppFrame() !== null;
  const { graph } = source;
  const services = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }))
    .data?.services;
  const bots = useStepBots(environmentId, graph.steps);
  const text = useStepText(services === undefined ? {} : { services }, graph, bots);
  const ranLine = useRanLine();
  const opening = useOpening();
  const withheld = useWithheldText();
  const { moment } = useMoments();
  const answerText = useAnswerText();
  /** The step chosen; undefined before a choice, when the one that failed opens by itself. */
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const failed = stoppedOn(graph, detail);
  const selected = chosen === undefined ? (failed?.id ?? null) : chosen;
  const connection = useServiceConnection(environmentId, failed?.failure, detail.run.pauses);
  const ready = failed !== null && awaitsResume(detail, connection);
  const [resumed, setResumed] = useState<Resumed | null>(null);
  const noAnswer = useNoAnswerText();
  const [movedOn, setMovedOn] = useState<MovedOn | null>(null);
  /** What was changed of a step and not sent, by step: a run tried again by itself keeps it. */
  const [drafts, setDrafts] = useState<Readonly<Record<string, StepDraft>>>({});
  const wasStopped = detail.run.status === "cancelled" || detail.run.status === "stopped";
  const notBegun = useNotBegunText()({ ...source, status: detail.run.status });
  const hasFailedAgain = detail.run.status === "paused" && detail.run.pauses !== resumed?.pauses;
  /** What the server found is on screen: not the pause it was asked about any more. */
  const isNow = movedOn !== null && detail.run.updatedAt !== movedOn.from;
  const { root } = canvasTree(graph);
  const item = source.item;
  const away = workflowWaitsFor(detail.run);
  const current = graph.steps.find((step) => {
    const { state } = ranStep(detail, step);
    return state === "running" || state === "waiting";
  });
  const isAtWork = isWorkflowAtWork(
    detail.run,
    current?.type === "workflow" && ranStep(detail, current).state !== "waiting",
  );
  /** The first run below that waits for an answer: where to give it. */
  const asking = detail.asksBelow?.[0];
  const latest = useRef(detail.run);
  /** Which button was pressed last: its result is the one to show. */
  const askedLast = useRef<"resume" | "stop" | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a question asked before a change reads the run as it is once answered
  useEffect(() => {
    latest.current = detail.run;
  }, [detail.run]);
  const onAskedToStop = () => {
    askedLast.current = "stop";
  };
  const onStopped = (outcome: Outcome | "paused") => {
    setResumed(null);
    props.onRefresh();
    if (outcome === "failed" || outcome === "lost" || outcome === "paused") {
      setMovedOn({ asked: outcome, from: "" });
    }
    // A run that had already ended answers the same as one just stopped: its status tells which.
    if (outcome === "done") setMovedOn({ asked: "stopped", from: "" });
    if (outcome === "movedOn") setMovedOn({ asked: "stop", from: detail.run.updatedAt });
  };

  const onResumed = (outcome: Outcome) => {
    props.onRefresh();
    const { pauses, updatedAt } = detail.run;
    const isStopLast = askedLast.current === "stop";
    const next: MovedOn | null =
      outcome === "done"
        ? // Resumed, the page itself says that the run goes on.
          null
        : outcome === "movedOn"
          ? { asked: "resume", from: updatedAt }
          : { asked: outcome === "lost" ? "resumeLost" : "notResumed", from: "", pauses };
    setMovedOn((shown) =>
      // A question about Stop waits for its answer, whatever was pressed since.
      shown?.asked === "stop" || (isStopLast && shown !== null && !ASKED_TO_RESUME.has(shown.asked))
        ? shown
        : next,
    );
  };

  const answersOf = (step: AutomationStep): ReadonlyArray<string> => {
    if (step.type !== "bot") return [];
    const result = botStepRun(detail, step.id, environmentId)?.result ?? null;
    if (result === null) return [];
    return (step.answers ?? [])
      .flatMap((answer) => {
        const given = answerText.given(result.answers[answer.key]);
        return given === null ? [] : [gt`${{ item: answer.label }}: ${{ result: given }}`];
      })
      .slice(0, ANSWERS_SHOWN);
  };
  const started =
    item === undefined ? null : withheld(gt`${{ item: item.name }}: ${{ title: item.title }}`);
  const card = ({ id, step }: CanvasNode): RanCard =>
    ready && id === failed.id
      ? { state: "waiting", line: opening(gt`ready to resume`), answers: [] }
      : step === null
        ? {
            state: ranTrigger(detail).state,
            line: ranLine(null, detail) ?? started,
            answers: [],
          }
        : {
            state: ranStep(detail, step).state,
            line: ranLine(step, detail),
            answers: answersOf(step),
          };
  const link = (place: Place) => {
    const state = ranPath(graph, detail, place);
    return ready && state === "failed" ? "waiting" : state;
  };
  const select = (id: string) => {
    setChosen(id);
    if (showHistory) props.onHistory(false);
  };

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the window's Escape closes the panel
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setChosen(null);
      if (showHistory) props.onHistory(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const open =
    selected === AUTOMATION_TRIGGER_ID ? null : graph.steps.find((step) => step.id === selected);
  const openText =
    open === null || open === undefined ? text.trigger(graph.trigger) : text.step(open);
  const shown = selected !== null && open !== undefined && !showHistory;
  const notices = (
    <>
      {source.publishedVersion === source.version ? null : (
        <p role="status" className="border-b px-6 py-2 text-sm text-muted-foreground">
          <T>The automation has changed since this run. These are its steps as they were then.</T>
        </p>
      )}
      {notBegun !== null ? (
        <p role="status" className="border-b px-6 py-2 text-sm">
          {item === undefined
            ? opening(notBegun)
            : gt`${{ item: item.name }}: ${{ result: notBegun }}`}
        </p>
      ) : wasStopped ? (
        <p role="status" className="border-b px-6 py-2 text-sm">
          <T>This run was stopped before the end. What came next was not done.</T>
        </p>
      ) : detail.run.status === "paused" && failed === null ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-6 py-2 text-sm"
        >
          <p>
            {[
              isWorkflowRunCutOff(detail.run)
                ? workflowPausedDetail(detail.run.detail ?? "", m)
                : gt`This run has stopped before the end.`,
              ...(detail.run.resumesAt === null
                ? []
                : [gt`It tries again by itself ${{ when: moment(detail.run.resumesAt) }}.`]),
              ...(detail.run.retired
                ? [
                    gt`This run cannot be resumed: the version of the automation it follows is not loaded.`,
                  ]
                : []),
            ].join(" ")}
          </p>
          <div className="ms-auto flex items-center gap-2">
            <ResumeRun
              environmentId={environmentId}
              run={detail.run}
              onAsk={() => {
                askedLast.current = "resume";
              }}
              onOver={onResumed}
            />
            <StopRun
              environmentId={environmentId}
              run={detail.run}
              isAtWork={isAtWork}
              latest={latest}
              onAsk={onAskedToStop}
              onOver={onStopped}
            />
          </div>
        </div>
      ) : detail.run.endedAt === null && failed === null ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-6 py-2 text-sm"
        >
          <p>
            {away !== null
              ? gt`Waiting for ${{ machine: away.machine }}, which is off. The run goes on by itself once it is back.`
              : asking !== undefined ||
                  waitsForPerson(detail.run.status, detail.run.detail, current?.type)
                ? gt`Waiting for your answer`
                : gt`Running…`}
          </p>
          {asking === undefined || away !== null ? null : (
            <Link
              {...workflowRunLink(environmentId, { runId: asking.runId })}
              className="underline underline-offset-2"
            >
              {gt`Reply`}
            </Link>
          )}
          <StopRun
            environmentId={environmentId}
            run={detail.run}
            isAtWork={isAtWork}
            latest={latest}
            onAsk={onAskedToStop}
            onOver={onStopped}
          />
        </div>
      ) : null}
    </>
  );
  const steps = (
    <>
      <CanvasView tools={null}>
        <NodeView
          node={root}
          selected={shown ? selected : null}
          problems={NO_PROBLEMS}
          readOnly
          afterName={() => ""}
          ran={{ card, link }}
          choices={[]}
          bots={bots}
          runOf={(id) => botStepRun(detail, id, environmentId)}
          textOf={({ step }) => (step === null ? text.trigger(graph.trigger) : text.step(step))}
          nameOf={(step) => text.step(step).name}
          onSelect={select}
          onAdd={() => {}}
        />
      </CanvasView>
      {movedOn !== null && isNow ? (
        movedOn.asked === "stop" && detail.run.endedAt === null ? (
          <StopAgain
            key={movedOn.from}
            environmentId={environmentId}
            run={detail.run}
            failure={failed?.failure}
            isAtWork={isAtWork}
            latest={latest}
            onOver={(outcome) => {
              props.onRefresh();
              const from = detail.run.updatedAt;
              setMovedOn(
                outcome === "kept"
                  ? null
                  : {
                      asked: OVER[outcome],
                      from: outcome === "failed" || outcome === "lost" ? "" : from,
                    },
              );
            }}
          />
        ) : (movedOn.asked === "stopped" && (detail.run.endedAt === null || wasStopped)) ||
          (movedOn.asked === "lost" && wasStopped) ||
          (movedOn.asked === "resumeLost" &&
            (detail.run.status !== "paused" || detail.run.pauses !== movedOn.pauses)) ? null : (
          <Note key={movedOn.asked} onOver={() => setMovedOn(null)}>
            {movedOn.asked === "failed"
              ? gt`The run could not be stopped. Try again.`
              : movedOn.asked === "notResumed"
                ? gt`The run could not be resumed. Try again.`
                : movedOn.asked === "lost" || movedOn.asked === "resumeLost"
                  ? noAnswer
                  : movedOn.asked === "resume"
                    ? workflowMovedOnText("resume", m)
                    : movedOn.asked === "paused"
                      ? workflowMovedOnText("stop", m)
                      : gt`The run had already ended: there was nothing left to stop.`}
          </Note>
        )
      ) : resumed === null || wasStopped || hasFailedAgain ? null : (
        <Note key={resumed.at} done onOver={() => setResumed(null)}>
          {resumed.before === 0
            ? gt`Resumed at “${{ step: resumed.step }}”.`
            : gt`Resumed at “${{ step: resumed.step }}”. The steps before it were not done again.`}
        </Note>
      )}
    </>
  );
  const stepPanel =
    !shown || open === undefined ? null : (
      <AutomationRunStep
        key={`${selected}@${detail.run.pauses}`}
        environmentId={environmentId}
        automationId={AutomationId.make(props.automationId)}
        graph={graph}
        detail={detail}
        item={item}
        results={ranResults(graph, detail, source.trigger)}
        bots={bots}
        step={open}
        fixed={open !== null && (source.fixed ?? []).includes(open.id)}
        text={openText}
        connection={connection}
        draft={open === null ? undefined : drafts[open.id]}
        onDraft={(change) => {
          if (open === null) return;
          setDrafts((before) => ({ ...before, [open.id]: change(before[open.id]) }));
        }}
        onResumed={() => {
          setDrafts({});
          setResumed({
            at: Date.now(),
            step: openText.name,
            before: doneSteps(graph, detail).length,
            pauses: detail.run.pauses,
          });
          // The panel closes, and opens by itself if the run fails again.
          setChosen(undefined);
        }}
        onMovedOn={(asked) => {
          setResumed(null);
          setMovedOn({ asked, from: detail.run.updatedAt });
          props.onRefresh();
        }}
        onClose={() => setChosen(null)}
      />
    );
  const history = (
    <AutomationHistory
      environmentId={environmentId}
      automationId={props.automationId}
      current={props.runId}
      onClose={() => props.onHistory(false)}
    />
  );
  if (framed) {
    return (
      <AutomationPanels
        tab={stepPanel === null ? "runs" : "step"}
        tabs={["step", "runs"]}
        onTab={(tab) => {
          if (tab === "step" && selected === null) {
            setChosen(drawnOrder(graph)[1] ?? AUTOMATION_TRIGGER_ID);
          }
          props.onHistory(tab === "runs");
        }}
        isSideOpen={showHistory || stepPanel !== null}
        header={props.header}
        side={stepPanel ?? history}
      >
        {notices}
        <div className="relative flex min-h-0 flex-1">{steps}</div>
      </AutomationPanels>
    );
  }
  return (
    <>
      {notices}
      <div className="relative flex min-h-0 flex-1">
        {steps}
        {stepPanel}
        {showHistory ? history : null}
      </div>
    </>
  );
}

interface Resumed {
  readonly at: number;
  readonly step: string;
  /** How many steps the run had finished before it. */
  readonly before: number;
  /** How often the run had paused by then. */
  readonly pauses: number;
}

/** A click that came after the run had left the pause it was about. */
interface MovedOn {
  readonly asked:
    | "resume"
    | "notResumed"
    | "resumeLost"
    | "stop"
    | "stopped"
    | "failed"
    | "lost"
    | "paused";
  /** The `updatedAt` it was asked about. */
  readonly from: string;
  /** The pause that Resume was asked about: what is said of it does not come back on another. */
  readonly pauses?: number;
}

/** What is said about Resume, the rest being about Stop. */
const ASKED_TO_RESUME: ReadonlySet<MovedOn["asked"]> = new Set([
  "resume",
  "notResumed",
  "resumeLost",
]);

/** What to look at next, by what came of stopping the run as it went on. */
const OVER = { done: "stopped", movedOn: "stop", failed: "failed", lost: "lost" } as const;

const NOTE_SHOWN_MS = 6_000;

function Note(props: {
  readonly done?: boolean;
  readonly children: ReactNode;
  readonly onOver: () => void;
}) {
  const over = useEffectEvent(props.onOver);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer puts the note away
  useEffect(() => {
    const timer = setTimeout(over, NOTE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p
      role="status"
      className="absolute inset-x-4 bottom-6 z-10 mx-auto flex w-fit items-center gap-2.5 rounded-lg border bg-popover px-4 py-2.5 text-sm text-popover-foreground shadow-lg"
    >
      {props.done === true ? (
        <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
      ) : null}
      <span>{props.children}</span>
    </p>
  );
}

const NO_PROBLEMS: ReadonlySet<string> = new Set();

/** One run of an automation, drawn on its canvas as it went, or as it goes. */
export function AutomationRunPage(props: RunPageProps) {
  const gt = useGT();
  const { moment } = useMoments();
  const { environmentId, automationId, runId } = props;
  const id = AutomationId.make(automationId);
  const source = useEnvironmentQuery(
    automationEnvironment.run({ environmentId, input: { id, runId } }),
  );
  const detail = useRunDetail(environmentId, runId);
  const steps = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  );
  const unread = [source, steps].filter((query) => query.error !== null);
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const name = listed.data?.automations.find((each) => each.id === automationId)?.name;
  const framed = useAppFrame() !== null;
  const wide = useMediaQuery("md");
  const startedAt =
    detail === null ? null : (
      <WorkspaceBreadcrumbText className={PHRASE}>
        {moment(detail.run.startedAt)}
      </WorkspaceBreadcrumbText>
    );
  const toAutomation = (
    <Link
      to="/automations/$environmentId/$automationId"
      params={{ environmentId, automationId }}
      className="min-w-0 hover:text-foreground"
    >
      <WorkspaceBreadcrumbText>{name ?? gt`The automation`}</WorkspaceBreadcrumbText>
    </Link>
  );
  const historyButton = (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={props.showHistory}
      onClick={() => props.onHistory(!props.showHistory)}
    >
      <HistoryIcon />
      <span className="max-md:sr-only">
        <T>History</T>
      </span>
    </Button>
  );
  const header = (
    <>
      <h2 className="flex min-w-0 font-semibold">{toAutomation}</h2>
      <span className="shrink-0 text-nd-text-muted">{startedAt}</span>
      <div className="ms-auto flex shrink-0 items-center gap-2">
        {wide ? null : historyButton}
        <Button
          variant="outline"
          size="sm"
          render={
            <Link
              to="/automations/$environmentId/$automationId"
              params={{ environmentId, automationId }}
            />
          }
        >
          <T>Back to the steps</T>
        </Button>
      </div>
    </>
  );

  const body = ((): ReactNode => {
    const wasDeleted = isDeleted(source.failure);
    const cannotBeRead = isAutomationUnreadable(source.failure);
    const isOver = wasDeleted || isGone(source.failure) || cannotBeRead;
    if (!wasDeleted && source.data !== null && detail !== null) {
      return (
        <RunCanvas
          key={runId}
          {...props}
          source={source.data}
          detail={detail}
          onRefresh={steps.refresh}
          header={header}
        />
      );
    }
    const history = (
      <AutomationHistory
        environmentId={environmentId}
        automationId={automationId}
        current={runId}
        onClose={() => props.onHistory(false)}
      />
    );
    const said = (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        {unread.length === 0 && !wasDeleted ? (
          <Spinner size="lg" tone="muted" />
        ) : (
          <>
            <p className="max-w-lg px-6 text-center text-sm text-muted-foreground">
              {wasDeleted
                ? gt`This automation was deleted.`
                : cannotBeRead
                  ? [
                      gt`The version of the automation this run follows can no longer be read, so its steps cannot be shown.`,
                      // It went on by those steps: with none to read, nothing does it.
                      ...(detail?.run.endedAt === null
                        ? [
                            gt`The run cannot go on.`,
                            gt`If the Yunoo it runs on is not up to date, update it first: that may be enough.`,
                          ]
                        : []),
                    ].join(" ")
                  : isOver
                    ? gt`This run is no longer kept.`
                    : gt`This run could not be read.`}
            </p>
            {cannotBeRead && detail?.run.endedAt === null ? (
              <StopStuckRun
                key={runId}
                environmentId={environmentId}
                run={detail.run}
                onOver={steps.refresh}
              />
            ) : null}
            {isOver ? null : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => unread.forEach((query) => query.refresh())}
              >
                <T>Try again</T>
              </Button>
            )}
          </>
        )}
      </div>
    );
    return framed ? (
      <AutomationPanels
        tab="runs"
        tabs={["runs"]}
        onTab={() => {}}
        isSideOpen={props.showHistory}
        header={header}
        side={history}
      >
        {said}
      </AutomationPanels>
    ) : (
      <div className="relative flex min-h-0 flex-1">
        {said}
        {props.showHistory ? history : null}
      </div>
    );
  })();

  return (
    <SidebarInset
      {...workspaceAreaProps("automation-run", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      panels
    >
      {framed ? (
        body
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          <WorkspacePageHeader electron={isElectron} className="relative bg-background">
            <WorkspaceBreadcrumb ariaLabel={gt`Automation breadcrumb`}>
              <WorkspaceBreadcrumbItem className="max-md:shrink-0">
                <Link
                  to="/automations"
                  className="flex min-w-0 items-center gap-1.5 hover:text-foreground"
                >
                  <WorkflowIcon aria-hidden className="size-4 shrink-0" />
                  <WorkspaceBreadcrumbText className="max-md:sr-only">
                    <T>Automations</T>
                  </WorkspaceBreadcrumbText>
                </Link>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator />
              <WorkspaceBreadcrumbItem className="shrink">{toAutomation}</WorkspaceBreadcrumbItem>
              {detail === null ? null : (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem current className="shrink-0">
                    {startedAt}
                  </WorkspaceBreadcrumbItem>
                </>
              )}
            </WorkspaceBreadcrumb>
            <div className="ms-auto flex shrink-0 items-center">{historyButton}</div>
          </WorkspacePageHeader>
          {body}
        </div>
      )}
    </SidebarInset>
  );
}

import { Link } from "@tanstack/react-router";
import {
  AUTOMATION_TRIGGER_ID,
  AutomationId,
  AutomationRunError,
  type AutomationRunSource,
  type AutomationStep,
  type EnvironmentId,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { HistoryIcon, WorkflowIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { automationEnvironment } from "~/state/automations";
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
import { CanvasView, NodeView, type RanCard } from "./AutomationCanvas";
import { type CanvasNode, canvasTree } from "./automationCanvas.logic";
import { AutomationHistory } from "./AutomationHistory";
import { useRunDetail } from "./AutomationLastRun";
import { failedStep, ranPath, ranResults, ranStep } from "./automationRun.logic";
import { AutomationRunStep, useRanLine, WorkflowsLink } from "./AutomationRunStep";
import { PHRASE, useMoments } from "./automationRunText";
import { useStepText } from "./automationStepText";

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

/** The steps of a run on the version that ran, coloured by what it did, and the one opened. */
function RunCanvas(
  props: RunPageProps & {
    readonly source: AutomationRunSource;
    readonly detail: WorkflowRunDetail;
  },
) {
  const gt = useGT();
  const { detail, environmentId, showHistory, source } = props;
  const { graph } = source;
  const services = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }))
    .data?.services;
  const bots = useStepBots(
    environmentId,
    graph.steps.some((step) => step.type === "bot"),
  );
  const text = useStepText(services === undefined ? {} : { services }, graph, bots);
  const ranLine = useRanLine();
  const answerText = useAnswerText();
  /** The step chosen; undefined before a choice, when the one that failed opens by itself. */
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const selected = chosen === undefined ? (failedStep(graph, detail)?.id ?? null) : chosen;
  const { root } = canvasTree(graph);
  const item = source.item;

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
  const card = ({ step }: CanvasNode): RanCard =>
    step === null
      ? {
          state: "done",
          line: item === undefined ? null : gt`${{ item: item.name }}: ${{ title: item.title }}`,
          answers: [],
        }
      : {
          state: ranStep(detail, step).state,
          line: ranLine(step, detail),
          answers: answersOf(step),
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
  const shown = selected !== null && open !== undefined && !showHistory;
  return (
    <>
      {source.publishedVersion === source.version ? null : (
        <p role="status" className="border-b px-6 py-2 text-sm text-muted-foreground">
          <T>The automation has changed since this run. These are its steps as they were then.</T>
        </p>
      )}
      {detail.run.status === "cancelled" || detail.run.status === "stopped" ? (
        <p role="status" className="border-b px-6 py-2 text-sm">
          <T>This run was stopped before the end. What came next was not done.</T>
        </p>
      ) : detail.run.status === "paused" && failedStep(graph, detail) === null ? (
        <div role="status" className="flex flex-wrap gap-x-4 gap-y-1 border-b px-6 py-2 text-sm">
          <p>
            <T>This run has stopped before the end.</T>
          </p>
          <WorkflowsLink environmentId={environmentId} runId={detail.run.runId} />
        </div>
      ) : null}
      <div className="relative flex min-h-0 flex-1">
        <CanvasView tools={null}>
          <NodeView
            node={root}
            selected={shown ? selected : null}
            problems={NO_PROBLEMS}
            readOnly
            afterName={() => ""}
            ran={{ card, link: (place) => ranPath(graph, detail, place) }}
            choices={[]}
            bots={bots}
            runOf={(id) => botStepRun(detail, id, environmentId)}
            textOf={({ step }) => (step === null ? text.trigger(graph.trigger) : text.step(step))}
            nameOf={(step) => text.step(step).name}
            onSelect={select}
            onAdd={() => {}}
          />
        </CanvasView>
        {!shown || open === undefined ? null : (
          <AutomationRunStep
            environmentId={environmentId}
            graph={graph}
            detail={detail}
            item={item}
            results={ranResults(graph, detail, source.trigger)}
            bots={bots}
            step={open}
            text={open === null ? text.trigger(graph.trigger) : text.step(open)}
            onClose={() => setChosen(null)}
          />
        )}
        {showHistory ? (
          <AutomationHistory
            environmentId={environmentId}
            automationId={props.automationId}
            current={props.runId}
            onClose={() => props.onHistory(false)}
          />
        ) : null}
      </div>
    </>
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
  const unread = source.error !== null ? source : steps;
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const name = listed.data?.automations.find((each) => each.id === automationId)?.name;

  const body = ((): ReactNode => {
    if (source.data !== null && detail !== null) {
      return <RunCanvas key={runId} {...props} source={source.data} detail={detail} />;
    }
    return (
      <div className="relative flex min-h-0 flex-1">
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          {unread.error === null ? (
            <Spinner size="lg" tone="muted" />
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {isGone(source.failure)
                  ? gt`This run is no longer kept.`
                  : gt`This run could not be read.`}
              </p>
              {isGone(source.failure) ? null : (
                <Button size="sm" variant="outline" onClick={unread.refresh}>
                  <T>Try again</T>
                </Button>
              )}
            </>
          )}
        </div>
        {props.showHistory ? (
          <AutomationHistory
            environmentId={environmentId}
            automationId={automationId}
            current={runId}
            onClose={() => props.onHistory(false)}
          />
        ) : null}
      </div>
    );
  })();

  return (
    <SidebarInset
      {...workspaceAreaProps("automation-run", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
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
            <WorkspaceBreadcrumbItem className="shrink">
              <Link
                to="/automations/$environmentId/$automationId"
                params={{ environmentId, automationId }}
                className="min-w-0 hover:text-foreground"
              >
                <WorkspaceBreadcrumbText>{name ?? gt`The automation`}</WorkspaceBreadcrumbText>
              </Link>
            </WorkspaceBreadcrumbItem>
            {detail === null ? null : (
              <>
                <WorkspaceBreadcrumbSeparator />
                <WorkspaceBreadcrumbItem current className="shrink-0">
                  <WorkspaceBreadcrumbText className={PHRASE}>
                    {moment(detail.run.startedAt)}
                  </WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbItem>
              </>
            )}
          </WorkspaceBreadcrumb>
          <div className="ms-auto flex shrink-0 items-center">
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
          </div>
        </WorkspacePageHeader>
        {body}
      </div>
    </SidebarInset>
  );
}

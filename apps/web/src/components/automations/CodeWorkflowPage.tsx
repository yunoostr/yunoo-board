import { Link, linkOptions, Navigate } from "@tanstack/react-router";
import { historyRun } from "@yunoo/client-runtime/historyPages";
import {
  allWorkflowRunNodes,
  type CodeWorkflow,
  codeWorkflows,
  groupWorkflowRuns,
  isAutomationWorkflow,
  isWorkflowRequestError,
  listedWorkflowRuns,
  withWorkflowRun,
  workflowReferenceThreadId,
  type WorkflowRunNode,
} from "@yunoo/client-runtime/workflows";
import {
  AuthFilesystemReadScope,
  type EnvironmentId,
  type WorkflowRun,
  type WorkflowRunSubject,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { HistoryIcon, WorkflowIcon } from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "~/env";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { isEditableFocused } from "~/lib/editableFocus";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useConnectedEnvironmentIds, useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScopeDenied } from "~/state/session";
import { AppFrameContext } from "../new-design/appFrameSlots";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  useWorkflowEnvironmentIds,
  useWorkflowsStarting,
} from "../workflows/useWorkflowEnvironmentIds";
import { WorkflowFilesConsent } from "../workflows/WorkflowFilesConsent";
import { WorkflowFilesStop } from "../workflows/WorkflowFilesStop";
import { LinkedViewer, showsReference } from "../workflows/WorkflowLinkedViewer";
import {
  activeWorkflowPaneTab,
  toggleWorkflowPaneTab,
  type WorkflowPaneTab,
} from "../workflows/workflowPane.logic";
import { WorkflowRunFeed } from "../workflows/WorkflowRunFeed";
import { WorkflowsEmpty } from "../workflows/WorkflowsEmpty";
import { PHRASE, useMoments } from "./automationRunText";
import { type CodeWorkflowSearch, fileDefining } from "./codeWorkflow.logic";
import { useCodeRunLine, useCodeWorkflowLine } from "./codeWorkflowText";
import { HistoryLines, HistoryPages, HistoryPanel } from "./HistoryPages";
import { WorkflowFileName, WorkflowFilesMachine } from "./WorkflowFilesHeader";

// The editor brings the code view's highlighter with it, which the runs have no use for.
const WorkflowDefinitionEditor = lazy(() => import("../workflows/WorkflowDefinitionEditor"));

interface PageProps {
  readonly environmentId: EnvironmentId;
  readonly search: CodeWorkflowSearch;
  readonly onGo: (search: CodeWorkflowSearch, replace?: boolean) => void;
}

/** Every run of a workflow, latest first; from an older server, those of its live list. */
function CodeWorkflowHistory(props: {
  readonly environmentId: EnvironmentId;
  readonly workflow: string;
  readonly current: string | null;
  /** The runs of the live list, which know what waits on a person. */
  readonly nodes: ReadonlyMap<string, WorkflowRunNode>;
  readonly keepsAll: boolean;
  readonly onOpen: (runId: string) => CodeWorkflowSearch;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const lineText = useCodeRunLine();
  const { environmentId, nodes, workflow } = props;
  const [withSkipped, setWithSkipped] = useState(false);
  const lineOf = ({ run }: ReturnType<typeof historyRun>) => ({
    ...lineText(nodes.get(run.runId) ?? { run, children: [], questions: [] }),
    isCurrent: run.runId === props.current,
    link: linkOptions({
      to: "/automations/$environmentId/code",
      params: { environmentId },
      search: props.onOpen(run.runId),
    }),
  });
  const skippedToggle = (count: number) =>
    count === 0 ? null : (
      <Button
        variant="ghost-muted"
        size="sm"
        className="self-start"
        onClick={() => setWithSkipped(!withSkipped)}
      >
        {withSkipped ? gt`Hide skipped` : gt`Show ${{ count }} skipped`}
      </Button>
    );
  const empty = <T>It has not started yet. Each time it does, it shows here with what it did.</T>;
  if (!props.keepsAll) {
    const own = [...nodes.values()]
      .map(({ run }) => run)
      .filter((run) => run.workflow === workflow)
      .toSorted((left, right) => right.startedAt.localeCompare(left.startedAt));
    const { runs, skipped } = listedWorkflowRuns(own, withSkipped);
    return (
      <HistoryPanel onClose={props.onClose}>
        {skippedToggle(skipped)}
        <HistoryLines entries={runs.map(historyRun)} lineOf={lineOf} />
        <p role="status" className="px-2 pt-5 text-xs text-muted-foreground">
          <T>
            Older runs may be missing here. Update Yunoo on the machine they ran on to see them all.
          </T>
        </p>
      </HistoryPanel>
    );
  }
  return (
    <HistoryPanel onClose={props.onClose}>
      <HistoryPages
        key={`${workflow} ${withSkipped}`}
        pageOf={({ before, until }) =>
          serverEnvironment.workflowHistory({
            environmentId,
            input: {
              workflow,
              ...(before === undefined ? {} : { before }),
              ...(until === undefined ? {} : { until }),
              ...(withSkipped ? { withSkipped } : {}),
            },
          })
        }
        resultOf={({ entries, next }) => ({ entries: entries.map(historyRun), next })}
        lineOf={lineOf}
        top={({ skipped }) => skippedToggle(skipped)}
        empty={empty}
      />
    </HistoryPanel>
  );
}

/** The workflows no file defines any more: what is left of each is its history. */
function WorkflowsWithoutFile(props: {
  readonly environmentId: EnvironmentId;
  readonly workflows: ReadonlyArray<CodeWorkflow>;
}) {
  const line = useCodeWorkflowLine();
  if (props.workflows.length === 0) return null;
  return (
    <section aria-labelledby="workflows-without-file" className="space-y-2 pt-3">
      <h2 id="workflows-without-file" className="text-sm font-medium">
        <T context="workflows whose file is gone">Without a file</T>
      </h2>
      <p className="text-xs text-muted-foreground">
        <T>Nothing starts these workflows any more. Their history stays.</T>
      </p>
      <ul className="divide-y rounded-lg border">
        {props.workflows.map((code) => (
          <li key={code.workflow.name}>
            <Link
              to="/automations/$environmentId/code"
              params={{ environmentId: props.environmentId }}
              search={{ workflow: code.workflow.name, history: true }}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <HistoryIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-sm">{code.workflow.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {line(code, false).text}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The run the page is about: from the live list, or read on its own when that leaves it out. When
 * the address names none, the one it opened on stays: a run that starts or asks later would take
 * the place of what is being read, and of an answer being typed.
 */
function useShownRun(environmentId: EnvironmentId, search: CodeWorkflowSearch, isOn: boolean) {
  const live = useEnvironmentQuery(
    isOn ? serverEnvironment.workflowsLive({ environmentId, input: {} }) : null,
  );
  const code =
    live.data === null || search.workflow === undefined
      ? undefined
      : codeWorkflows(live.data).find(({ workflow }) => workflow.name === search.workflow);
  const [held, setHeld] = useState<{ readonly of: string; readonly runId: string } | null>(null);
  const of = `${environmentId} ${search.workflow ?? ""}`;
  const first = held?.of === of ? held.runId : (code?.needsYou ?? code?.latest)?.run.runId;
  if (search.run === undefined && first !== undefined && held?.of !== of) {
    setHeld({ of, runId: first });
  }
  const runId = search.run ?? first ?? null;
  const unlisted = useEnvironmentQuery(
    runId === null || live.data === null || live.data.runs.some((run) => run.runId === runId)
      ? null
      : serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  );
  const nodes = new Map<string, WorkflowRunNode>();
  if (live.data !== null) {
    const { questions, runs } = withWorkflowRun(live.data, unlisted.data);
    for (const node of allWorkflowRunNodes(groupWorkflowRuns([], runs, questions))) {
      nodes.set(node.run.runId, node);
    }
  }
  return { live, unlisted, runId, nodes, node: runId === null ? undefined : nodes.get(runId) };
}

/** A run, and over it the thread, issue or pull request opened from it. */
function RunView(props: {
  readonly environmentId: EnvironmentId;
  readonly node: WorkflowRunNode;
  readonly parent: WorkflowRun | null;
  readonly shownTab: WorkflowPaneTab | null;
  readonly onTab: (tab: WorkflowPaneTab) => void;
  readonly onOpenRun: (runId: string) => void;
}) {
  const gt = useGT();
  const { environmentId, node, shownTab } = props;
  const { run } = node;
  const detail = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId: run.runId } }),
  );
  const viewer = useRef<HTMLDivElement | null>(null);
  const openedFrom = useRef<HTMLElement | null>(null);
  const references: ReadonlyArray<WorkflowRunSubject> = [
    ...(run.subject === undefined ? [] : [run.subject]),
    ...(detail.data?.references ?? []),
  ];
  const isCovered = shownTab !== null;
  const reference = references.find((each) => showsReference(shownTab, each)) ?? null;
  const open = (tab: WorkflowPaneTab) => {
    const focused = document.activeElement;
    openedFrom.current = focused instanceof HTMLElement ? focused : null;
    props.onTab(tab);
  };
  const close = () => {
    if (shownTab !== null) props.onTab(shownTab);
  };
  // The run is inert under the item until it closes: what opened it takes focus back after that.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- moves focus with the panel over the run
  useEffect(() => {
    if (isCovered) {
      viewer.current?.focus({ preventScroll: true });
      return;
    }
    const opener = openedFrom.current;
    openedFrom.current = null;
    if (opener?.isConnected === true) opener.focus({ preventScroll: true });
  }, [isCovered]);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || shownTab === null) return;
    if (isEditableFocused(event.target)) return;
    if (event.target instanceof Element && event.target.closest('[role$="dialog"]') !== null) {
      return;
    }
    close();
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the window's Escape closes the panel
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  return (
    <>
      <div inert={isCovered} className="isolate flex min-h-0 flex-1 flex-col">
        <div
          role="region"
          aria-label={gt`The run`}
          tabIndex={-1}
          className="@container/feed min-h-0 flex-1 overflow-y-auto outline-none"
        >
          <WorkflowRunFeed
            environmentId={environmentId}
            node={node}
            parent={props.parent}
            shownTab={shownTab}
            embedded
            onSelect={(runId) => {
              if (runId !== null) props.onOpenRun(runId);
            }}
            onOpenThread={({ threadId, environmentId: env }) =>
              open({ thread: threadId, ...(env === null ? {} : { env }) })
            }
            onOpenReference={(opened) => {
              // A thread opens as an agent's does, as its transcript.
              const threadId = workflowReferenceThreadId(opened);
              open(
                threadId === null ? { kind: opened.kind, key: opened.key } : { thread: threadId },
              );
            }}
          />
        </div>
      </div>
      {shownTab === null ? null : (
        <LinkedViewer
          environmentId={environmentId}
          tab={shownTab}
          reference={reference}
          problem={detail.error ?? (detail.data === null ? null : gt`This run no longer lists it.`)}
          runProblem={null}
          boxRef={NO_REF}
          scrollRef={(element) => {
            viewer.current = element;
          }}
          backTo="run"
          onBack={close}
        />
      )}
    </>
  );
}

const NO_REF = { current: null };

function Centered(props: { readonly children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      {props.children}
    </div>
  );
}

function Said(props: { readonly text: string; readonly onRetry?: (() => void) | undefined }) {
  return (
    <Centered>
      <p role="status" className="text-sm text-muted-foreground">
        {props.text}
      </p>
      {props.onRetry === undefined ? null : (
        <Button size="sm" variant="outline" onClick={props.onRetry}>
          <T>Try again</T>
        </Button>
      )}
    </Centered>
  );
}

/** A workflow written in code: one of its runs with its history, or its file. */
export function CodeWorkflowPage({ environmentId, search, onGo }: PageProps) {
  const gt = useGT();
  const wide = useMediaQuery("md");
  const { moment } = useMoments();
  const line = useCodeWorkflowLine();
  const environment = useEnvironment(environmentId);
  const label = environment?.label ?? environmentId;
  const capabilities = environment?.serverConfig?.environment.capabilities;
  const isConnected = useConnectedEnvironmentIds().includes(environmentId);
  const isOn = useWorkflowEnvironmentIds().includes(environmentId);
  const isStarting = useWorkflowsStarting(environmentId);
  const cannotRead = useEnvironmentScopeDenied(environmentId, AuthFilesystemReadScope);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const { live, node, nodes, runId, unlisted } = useShownRun(environmentId, search, isOn);
  const name = node?.run.workflow ?? search.workflow;
  const codes = live.data === null ? [] : codeWorkflows(live.data);
  const code = codes.find(({ isLoaded, workflow }) => isLoaded && workflow.name === name);
  const withoutFile = (
    <WorkflowsWithoutFile
      environmentId={environmentId}
      workflows={codes.filter(({ isLoaded }) => !isLoaded)}
    />
  );
  const isEditing = search.file !== undefined || search.files === true;
  // An older server does not say which file a workflow is in; its files do.
  const definitions = useEnvironmentQuery(
    !isOn ||
      cannotRead ||
      code === undefined ||
      code.workflow.file !== undefined ||
      code.workflow.isFileGone === true
      ? null
      : serverEnvironment.workflowDefinition({ environmentId, input: {} }),
  );
  const file =
    code?.workflow.file ??
    (name === undefined ? undefined : fileDefining(definitions.data?.files ?? [], name));
  const shownTab = isEditing ? null : activeWorkflowPaneTab(search);
  const showHistory = search.history === true && !isEditing && name !== undefined;
  /** The run on screen, without what is open over it. */
  const runView: CodeWorkflowSearch = {
    workflow: name,
    run: search.run,
    history: search.history,
  };

  if (node !== undefined && isAutomationWorkflow(node.run.workflow)) {
    return (
      <Navigate
        to="/automations/$environmentId/$automationId/runs/$runId"
        params={{
          environmentId,
          automationId: node.run.workflow.slice("automation:".length),
          runId: node.run.runId,
        }}
        replace
      />
    );
  }

  const run = (): ReactNode => {
    if (live.data === null) {
      return live.error === null ? (
        <Centered>
          <Spinner size="lg" tone="muted" />
        </Centered>
      ) : (
        <Said text={gt`The workflows could not be read.`} onRetry={live.refresh} />
      );
    }
    if (node !== undefined) {
      return (
        <RunView
          key={node.run.runId}
          environmentId={environmentId}
          node={node}
          parent={nodes.get(node.run.parentRunId ?? "")?.run ?? null}
          shownTab={shownTab}
          onTab={(tab) =>
            onGo({ ...runView, run: node.run.runId, ...toggleWorkflowPaneTab(search, tab) }, true)
          }
          onOpenRun={(opened) => onGo({ run: opened, history: search.history })}
        />
      );
    }
    if (runId === null) {
      return code === undefined ? (
        <Said text={gt`This workflow is not loaded now: nothing starts it.`} />
      ) : (
        <Said text={line(code, capabilities?.workflowHistory === true).text} />
      );
    }
    if (unlisted.error === null) {
      return (
        <Centered>
          <Spinner size="lg" tone="muted" />
        </Centered>
      );
    }
    return isWorkflowRequestError(unlisted.failure) ? (
      <Said text={gt`This run is no longer kept.`} />
    ) : (
      <Said text={gt`This run could not be read.`} onRetry={unlisted.refresh} />
    );
  };

  const body = ((): ReactNode => {
    if (isEditing && isOn && cannotRead) {
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto scrollbar-gutter-both">
          <WorkflowsEmpty
            title={gt`The code cannot be shown`}
            description={<T>This connection cannot read the files of this machine.</T>}
          />
          {search.file !== undefined ? null : (
            <div className="mx-auto w-full max-w-3xl p-4 sm:p-6">{withoutFile}</div>
          )}
        </div>
      );
    }
    // An open file stays open while its machine is away, so a draft in it is not lost.
    if (isEditing && (isOn || !isConnected)) {
      return (
        <Suspense
          fallback={
            <p className="p-6 text-sm text-muted-foreground" role="status">
              <T>Loading the editor…</T>
            </p>
          }
        >
          <WorkflowDefinitionEditor
            environmentId={environmentId}
            file={search.file ?? null}
            away={isConnected ? null : label}
            isExisting={search.files !== true}
            onOpen={(opened) =>
              onGo(
                opened !== null
                  ? { files: true, file: opened }
                  : search.files === true
                    ? { files: true }
                    : runView,
              )
            }
            actions={actions}
            below={withoutFile}
          />
        </Suspense>
      );
    }
    if (isStarting) {
      return (
        <Centered>
          <Spinner size="lg" tone="muted" />
        </Centered>
      );
    }
    if (!isConnected) {
      return (
        <WorkflowsEmpty
          title={gt`${{ name: label }} is not connected`}
          description={gt`Its workflows show again when it reconnects.`}
        />
      );
    }
    if (!isOn) {
      return capabilities?.workflowFilesConsent === true ? (
        <WorkflowFilesConsent environmentId={environmentId} label={label} />
      ) : (
        <WorkflowsEmpty
          title={gt`Workflows are off`}
          description={
            <T>Update Yunoo on this machine to read its workflow files and allow them.</T>
          }
        />
      );
    }
    return (
      <>
        {live.data !== null && name !== undefined && code === undefined && node !== undefined ? (
          <p role="status" className="border-b px-6 py-2 text-sm text-muted-foreground">
            {gt`This workflow is not loaded now: nothing starts it.`}
          </p>
        ) : code?.workflow.isFileGone === true ? (
          <p role="status" className="border-b px-6 py-2 text-sm text-warning-foreground">
            {gt`Its file was deleted: its last version runs until its runs are over`}
          </p>
        ) : code?.workflow.hasProblem === true ? (
          <p role="status" className="border-b px-6 py-2 text-sm text-warning-foreground">
            {gt`Its file has a problem: its last change does not run`}
          </p>
        ) : null}
        <div className="relative flex min-h-0 flex-1">
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">{run()}</div>
          {showHistory ? (
            <CodeWorkflowHistory
              key={name}
              environmentId={environmentId}
              workflow={name}
              current={runId}
              nodes={nodes}
              keepsAll={capabilities?.workflowHistory === true}
              // Over the run in a narrow window, it makes way for the one picked.
              onOpen={(opened) => ({
                workflow: name,
                run: opened,
                ...(wide ? { history: true } : {}),
              })}
              onClose={() => onGo({ ...runView, history: undefined }, true)}
            />
          ) : null}
        </div>
      </>
    );
  })();

  const isRunning = isOn && !isStarting;
  return (
    <SidebarInset
      {...workspaceAreaProps("code-workflow", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {/* Its trail stays on top of its own panel: the frame's top row is the list's. */}
      <AppFrameContext value={null}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          <WorkspacePageHeader electron={isElectron} className="relative border-b bg-background">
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
              {search.files === true ? (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem current={search.file === undefined} className="shrink">
                    <Link
                      to="/automations/$environmentId/code"
                      params={{ environmentId }}
                      search={{ files: true }}
                      className="min-w-0 hover:text-foreground"
                    >
                      <WorkspaceBreadcrumbText>
                        <T>Workflow files</T>
                      </WorkspaceBreadcrumbText>
                    </Link>
                  </WorkspaceBreadcrumbItem>
                </>
              ) : name === undefined ? null : (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem
                    current={node === undefined && !isEditing}
                    className="shrink"
                  >
                    <Link
                      to="/automations/$environmentId/code"
                      params={{ environmentId }}
                      search={runView}
                      className="min-w-0 hover:text-foreground"
                    >
                      <WorkspaceBreadcrumbText className="font-mono">
                        {name}
                      </WorkspaceBreadcrumbText>
                    </Link>
                  </WorkspaceBreadcrumbItem>
                </>
              )}
              {search.file !== undefined ? (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem current className="shrink">
                    <WorkflowFileName
                      environmentId={environmentId}
                      file={search.file}
                      canRead={isOn && !cannotRead}
                    />
                  </WorkspaceBreadcrumbItem>
                </>
              ) : node === undefined || isEditing ? null : (
                <>
                  <WorkspaceBreadcrumbSeparator className="max-md:hidden" />
                  <WorkspaceBreadcrumbItem current className="shrink-0 max-md:hidden">
                    <WorkspaceBreadcrumbText className={PHRASE}>
                      {moment(node.run.startedAt)}
                    </WorkspaceBreadcrumbText>
                  </WorkspaceBreadcrumbItem>
                </>
              )}
            </WorkspaceBreadcrumb>
            <div className="ms-auto flex shrink-0 items-center gap-2">
              {search.files !== true || search.file !== undefined ? null : (
                <>
                  <WorkflowFilesMachine environmentId={environmentId} />
                  {isRunning ? <WorkflowFilesStop environmentId={environmentId} /> : null}
                </>
              )}
              {search.file === undefined ? null : (
                <div ref={setActions} className="flex shrink-0 items-center gap-2" />
              )}
              {!isRunning || name === undefined || isEditing ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-pressed={showHistory}
                  onClick={() =>
                    onGo({ ...runView, history: showHistory ? undefined : true }, true)
                  }
                >
                  <HistoryIcon />
                  <span className="max-md:sr-only">
                    <T>History</T>
                  </span>
                </Button>
              )}
              {!isRunning ||
              name === undefined ||
              search.files === true ||
              file === undefined ? null : (
                // The editor's own buttons take its place in a narrow window: the name leads back.
                <ToggleGroup
                  className={isEditing ? "max-md:hidden" : undefined}
                  aria-label={gt`What to show of this workflow`}
                  size="sm"
                  value={[isEditing ? "code" : "runs"]}
                  onValueChange={(next) => {
                    if (next[0] === "runs") onGo(runView);
                    if (next[0] === "code") onGo({ ...runView, file });
                  }}
                >
                  <Toggle value="runs">
                    <T context="the runs of a workflow">Runs</T>
                  </Toggle>
                  <Toggle value="code">
                    <T>Code</T>
                  </Toggle>
                </ToggleGroup>
              )}
            </div>
          </WorkspacePageHeader>
          {body}
        </div>
      </AppFrameContext>
    </SidebarInset>
  );
}

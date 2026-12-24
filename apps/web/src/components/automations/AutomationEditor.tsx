import { Link } from "@tanstack/react-router";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AUTOMATION_TRIGGER_ID,
  type Automation,
  AutomationConflictError,
  type AutomationGraph,
  AutomationGraphError,
  type AutomationProblem,
  type AutomationStep,
  AutomationId,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  MaximizeIcon,
  MinusIcon,
  PlayIcon,
  PlusIcon,
  WorkflowIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { automationEnvironment } from "~/state/automations";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { NodeView, type StepChoice, useFlowChoices } from "./AutomationCanvas";
import {
  type CanvasNode,
  canvasTree,
  freshStepId,
  insertStep,
  type Place,
  removeStep,
  updateStep,
} from "./automationCanvas.logic";
import { AutomationStepPanel } from "./AutomationStepPanel";
import { servicePresentation, useStepText } from "./automationStepText";

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25] as const;
const SAVE_AFTER_MS = 500;
const isConflict = Schema.is(AutomationConflictError);
const isRefusedGraph = Schema.is(AutomationGraphError);
const HISTORY_KEPT = 100;

/** What started the run, to name the issue or the pull request a new step acts on. */
const FROM_TRIGGER = [{ ref: { step: AUTOMATION_TRIGGER_ID, path: ["url"] } }];

/** The steps of the apps the automation's project uses: its issues, its pull requests. */
function useAppChoices(automation: Automation, graph: AutomationGraph): ReadonlyArray<StepChoice> {
  const gt = useGT();
  const trigger = graph.trigger;
  const triggerProject =
    trigger !== null && "project" in trigger && typeof trigger.project === "string"
      ? trigger.project
      : undefined;
  const onIssue = trigger?.type === "issueOpened" || trigger?.type === "issueChanged";
  const projects = Object.entries(automation.services ?? {});
  // The trigger's project first, so a new step acts where the automation already looks.
  const projectFor = (kind: "issues" | "pullRequests", service: string) =>
    (triggerProject !== undefined && automation.services?.[triggerProject]?.[kind] === service
      ? triggerProject
      : projects.find(([, services]) => services[kind] === service)?.[0]) ?? "";
  const kinds = [
    ...new Set(
      projects.flatMap(([, services]) =>
        [services.issues, services.pullRequests].flatMap((kind) => (kind === null ? [] : [kind])),
      ),
    ),
  ];
  // One entry per connected service, with its logo; the project is chosen in the step's settings.
  return kinds.map((service): StepChoice => {
    const issues = projects.some(([, services]) => services.issues === service);
    const pullRequests = projects.some(([, services]) => services.pullRequests === service);
    const { providerName, Icon } = servicePresentation(service);
    const asIssue = issues && (onIssue || !pullRequests);
    return {
      key: asIssue ? `issue-${service}` : `pullRequest-${service}`,
      label: providerName,
      detail:
        issues && pullRequests
          ? gt`Pull requests, issues`
          : issues
            ? gt`Issues, comments`
            : gt`Pull requests`,
      Icon,
      section: "apps",
      make: (id) =>
        asIssue
          ? {
              id,
              title: "",
              type: "issue",
              action: "comment",
              project: projectFor("issues", service),
              ...(onIssue ? { issue: FROM_TRIGGER } : {}),
            }
          : {
              id,
              title: "",
              type: "pullRequest",
              action: "comment",
              project: projectFor("pullRequests", service),
              ...(trigger?.type === "pullRequestOpened" ? { pullRequest: FROM_TRIGGER } : {}),
            },
    };
  });
}

/** Undo and redo over the graphs it was, newest last. */
interface History {
  readonly past: ReadonlyArray<AutomationGraph>;
  readonly future: ReadonlyArray<AutomationGraph>;
}

function Editor(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: Automation;
  readonly onReload: () => void;
}) {
  const gt = useGT();
  const { environmentId, automation } = props;
  const updateDraft = useAtomCommand(automationEnvironment.updateDraft, { reportFailure: false });
  const publish = useAtomCommand(automationEnvironment.publish, { reportFailure: false });
  const setEnabled = useAtomCommand(automationEnvironment.setEnabled, { reportFailure: false });
  const runNow = useAtomCommand(automationEnvironment.runNow);
  const [graph, setGraph] = useState(automation.draft.graph);
  const [saved, setSaved] = useState(automation.draft.graph);
  const [revision, setRevision] = useState(automation.draft.revision);
  const [problems, setProblems] = useState<ReadonlyArray<AutomationProblem>>(
    automation.draft.problems,
  );
  const [published, setPublished] = useState({
    version: automation.publishedVersion,
    graph: automation.published,
    enabled: automation.enabled,
  });
  const [history, setHistory] = useState<History>({ past: [], future: [] });
  const [selected, setSelected] = useState<string | null>(
    automation.draft.graph.trigger === null ? AUTOMATION_TRIGGER_ID : null,
  );
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const text = useStepText(automation);
  const flowChoices = useFlowChoices();
  const appChoices = useAppChoices(automation, graph);
  const id = AutomationId.make(automation.id);

  const change = (next: AutomationGraph) => {
    setHistory({ past: [...history.past, graph].slice(-HISTORY_KEPT), future: [] });
    setGraph(next);
  };
  const undo = () => {
    const previous = history.past.at(-1);
    if (previous === undefined) return;
    setHistory({ past: history.past.slice(0, -1), future: [graph, ...history.future] });
    setGraph(previous);
  };
  const redo = () => {
    const [next, ...rest] = history.future;
    if (next === undefined) return;
    setHistory({ past: [...history.past, graph], future: rest });
    setGraph(next);
  };

  const failed = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const failure = squashAtomCommandFailure(result);
    // Changed elsewhere meanwhile: it starts again from what the server has.
    if (isConflict(failure)) return props.onReload();
    setError(
      isRefusedGraph(failure)
        ? gt`It cannot run like this yet: the steps marked with a warning still need settings.`
        : gt`The change was not saved. Try again.`,
    );
  };

  // The draft saves itself, a moment after the last change.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer that saves the draft to the server
  useEffect(() => {
    if (graph === saved) return;
    const timer = setTimeout(() => {
      void updateDraft({ environmentId, input: { id, revision, graph } }).then((result) => {
        if (result._tag !== "Success") return failed(result);
        setError(null);
        setSaved(graph);
        setRevision(result.value.draft.revision);
        setProblems(result.value.draft.problems);
      });
    }, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  });

  const add = (place: Place, choice: StepChoice) => {
    const step = choice.make(freshStepId(graph, choice.key));
    change(insertStep(graph, place, step));
    setSelected(step.id);
  };
  const remove = (stepId: string) => {
    change(removeStep(graph, stepId));
    setSelected(null);
  };

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the window's keys: undo, redo, close the panel
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable || ["INPUT", "TEXTAREA"].includes(event.target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && !typing) {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (event.key === "Escape" && !typing) {
        setSelected(null);
      } else if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !typing &&
        selected !== null &&
        selected !== AUTOMATION_TRIGGER_ID
      ) {
        event.preventDefault();
        remove(selected);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const pending = graph !== saved;
  const differs =
    published.graph !== null && JSON.stringify(published.graph) !== JSON.stringify(graph);
  const apply = async (enable: boolean) => {
    if (busy) return;
    setBusy(true);
    let at = revision;
    if (pending) {
      const savedNow = await updateDraft({ environmentId, input: { id, revision, graph } });
      if (savedNow._tag !== "Success") {
        setBusy(false);
        return failed(savedNow);
      }
      setSaved(graph);
      at = savedNow.value.draft.revision;
      setRevision(at);
      setProblems(savedNow.value.draft.problems);
    }
    const done = await publish({
      environmentId,
      input: { id, baseVersion: published.version, revision: at },
    });
    if (done._tag !== "Success") {
      setBusy(false);
      return failed(done);
    }
    let enabled = done.value.enabled;
    if (enable && !enabled) {
      const on = await setEnabled({ environmentId, input: { id, enabled: true } });
      if (on._tag === "Success") enabled = on.value.enabled;
    }
    setPublished({ version: done.value.publishedVersion, graph, enabled });
    setError(null);
    setBusy(false);
  };
  // A try runs what is turned on, for real: what it would write in a tracker is said first.
  const tryIt = async () => {
    const writes = (published.graph ?? graph).steps.flatMap((step) =>
      (step.type === "issue" || step.type === "pullRequest") && (step.action ?? "read") !== "read"
        ? [text.step(step)]
        : [],
    );
    if (writes.length > 0) {
      const confirmed = await (requestConfirmDialog(
        [
          gt`Try it for real?`,
          gt`A try does what the automation does. It will really write:`,
          ...writes.map((write) => `• ${write.name} (${write.line})`),
        ].join("\n"),
      ) ?? Promise.resolve(false));
      if (!confirmed) return;
    }
    void runNow({ environmentId, input: { id } });
  };
  const toggle = async () => {
    const result = await setEnabled({ environmentId, input: { id, enabled: !published.enabled } });
    if (result._tag !== "Success") return failed(result);
    setPublished({ ...published, enabled: result.value.enabled });
  };

  const fit = () => {
    const box = canvas.current;
    const inner = content.current;
    if (box === null || inner === null) return;
    const scale = Math.min(
      1,
      box.clientWidth / (inner.scrollWidth / zoom),
      box.clientHeight / (inner.scrollHeight / zoom),
    );
    setZoom(Math.max(ZOOMS[0], Math.round(scale * 100) / 100));
  };
  const zoomBy = (by: 1 | -1) => {
    const at = ZOOMS.findIndex((each) => each >= zoom - 0.001);
    const next = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (at === -1 ? 4 : at) + by))];
    if (next !== undefined) setZoom(next);
  };

  // A step undone or taken out closes its panel.
  const open =
    selected === AUTOMATION_TRIGGER_ID || graph.steps.some((step) => step.id === selected)
      ? selected
      : null;
  const { root, loose } = canvasTree(graph);
  const textOf = (node: CanvasNode) =>
    node.step === null ? text.trigger(graph.trigger) : text.step(node.step);
  const nameOf = (step: AutomationStep) => text.step(step).name;
  const flagged = new Set(problems.map((problem) => problem.step));
  const canvasProps = {
    selected: open,
    problems: flagged,
    choices: [...appChoices, ...flowChoices],
    textOf,
    nameOf,
    onSelect: setSelected,
    onAdd: add,
  };
  const openStep = graph.steps.find((step) => step.id === open);
  const selectedTitle =
    open === AUTOMATION_TRIGGER_ID
      ? text.trigger(graph.trigger).name
      : openStep === undefined
        ? ""
        : nameOf(openStep);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <WorkspacePageHeader electron={isElectron} className="relative bg-background">
        <WorkspaceBreadcrumb ariaLabel={gt`Automation breadcrumb`}>
          <WorkspaceBreadcrumbItem className="gap-1.5">
            <WorkflowIcon aria-hidden className="size-4 shrink-0" />
            <Link to="/automations" className="hover:text-foreground">
              <WorkspaceBreadcrumbText>
                <T>Automations</T>
              </WorkspaceBreadcrumbText>
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem current>
            <WorkspaceBreadcrumbText>{automation.name}</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex items-center gap-2">
          {published.version === null ? null : (
            <Button variant="outline" size="sm" onClick={() => void tryIt()}>
              <PlayIcon />
              <T>Try</T>
            </Button>
          )}
          {published.version === null ? (
            <Button size="sm" disabled={busy} onClick={() => void apply(true)}>
              <T>Turn on</T>
            </Button>
          ) : differs ? (
            <>
              <span className="text-sm text-muted-foreground">
                <T>Your changes do not run yet</T>
              </span>
              <Button size="sm" disabled={busy} onClick={() => void apply(false)}>
                <T>Apply the changes</T>
              </Button>
            </>
          ) : (
            <Menu>
              <MenuTrigger render={<Button variant="ghost" size="sm" />}>
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 rounded-full",
                    published.enabled ? "bg-success" : "border border-muted-foreground",
                  )}
                />
                {published.enabled ? <T>Active</T> : <T>Paused</T>}
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => void toggle()}>
                  {published.enabled ? <T>Pause it</T> : <T>Turn it back on</T>}
                </MenuItem>
              </MenuPopup>
            </Menu>
          )}
        </div>
      </WorkspacePageHeader>
      {error === null ? null : (
        <p role="alert" className="border-b px-6 py-2 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <div
            ref={canvas}
            aria-label={gt`The automation's steps`}
            role="region"
            className="absolute inset-0 overflow-auto"
            style={{
              backgroundImage: "radial-gradient(var(--color-border) 1px, transparent 1px)",
              backgroundSize: "20px 20px",
            }}
          >
            <div
              ref={content}
              className="flex min-w-full flex-col items-center gap-12 p-16"
              style={{ zoom }}
            >
              <NodeView {...canvasProps} node={root} />
              {loose.length === 0 ? null : (
                <div className="flex flex-col items-center gap-6">
                  <p className="text-sm text-muted-foreground">
                    <T>Nothing leads to these steps yet</T>
                  </p>
                  {loose.map((node) => (
                    <NodeView key={node.id} {...canvasProps} node={node} />
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="absolute bottom-4 left-4 inline-flex items-center gap-1 rounded-lg border bg-background p-1 shadow-xs/5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Zoom out`}
              onClick={() => zoomBy(-1)}
            >
              <MinusIcon />
            </Button>
            <span className="w-12 text-center text-sm tabular-nums">
              {Math.round(zoom * 100)} %
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Zoom in`}
              onClick={() => zoomBy(1)}
            >
              <PlusIcon />
            </Button>
            <span aria-hidden className="mx-1 h-4 w-px bg-border" />
            <Button variant="ghost" size="icon-sm" aria-label={gt`Fit it all`} onClick={fit}>
              <MaximizeIcon />
            </Button>
          </div>
        </div>
        {open === null ? null : (
          <AutomationStepPanel
            environmentId={environmentId}
            services={automation.services}
            graph={graph}
            selected={open}
            title={selectedTitle}
            problems={problems}
            onChangeTrigger={(trigger) => change({ ...graph, trigger })}
            onChangeStep={(step) => change(updateStep(graph, step))}
            onRemove={remove}
            onClose={() => setSelected(null)}
          />
        )}
      </div>
    </div>
  );
}

/** The canvas of one automation of one machine. */
export function AutomationEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    automationEnvironment.get({
      environmentId: props.environmentId,
      input: { id: AutomationId.make(props.automationId) },
    }),
  );
  // A conflict reloads the draft: the editor starts again from what the server has.
  const [generation, setGeneration] = useState(0);
  return (
    <SidebarInset
      {...workspaceAreaProps("automation", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {query.data === null ? (
        <div className="flex flex-1 items-center justify-center">
          {query.error === null ? (
            <Spinner size="lg" tone="muted" />
          ) : (
            <p className="text-sm text-muted-foreground">{gt`This automation could not be read.`}</p>
          )}
        </div>
      ) : (
        <Editor
          key={generation}
          environmentId={props.environmentId}
          automation={query.data}
          onReload={() => {
            query.refresh();
            setGeneration(generation + 1);
          }}
        />
      )}
    </SidebarInset>
  );
}

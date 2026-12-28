import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  EnvironmentId,
  ThreadId,
  type WorkflowRunReference,
  type WorkflowRunSubject,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ExternalLinkIcon, Maximize2Icon } from "lucide-react";

import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import type { WorkflowPaneTab } from "./workflowPane.logic";
import { useOpenReferencePage, WorkflowReferencePanel } from "./WorkflowReferences";
import WorkflowThreadPane from "./WorkflowThreadPane";

/** Whether `tab` in the pane beside a run shows `reference`. */
export const showsReference = (tab: WorkflowPaneTab | null, reference: WorkflowRunSubject) => {
  if (tab === null) return false;
  if ("thread" in tab) {
    const address = reference.address as { readonly threadId?: unknown } | null;
    return reference.kind === "thread" && address?.threadId === tab.thread;
  }
  return tab.kind === reference.kind && tab.key === reference.key;
};

/**
 * A linked item in the Issues, Pull requests or chat view's own panel, over the question it
 * belongs to, with the way back above it.
 */
export function LinkedViewer({
  environmentId,
  tab,
  reference,
  problem,
  runProblem,
  boxRef,
  scrollRef,
  backTo,
  onBack,
}: {
  readonly environmentId: EnvironmentId;
  readonly tab: WorkflowPaneTab;
  /** What lies under the item, which Back returns to. */
  readonly backTo: "run" | "question";
  /** Null until the run's references load, or when the run has no such item. */
  readonly reference: WorkflowRunSubject | null;
  /** Why the item cannot show, once known: no run named, the run not loading, or no such item. */
  readonly problem: string | null;
  /** The link names no run, or one that is not here: nothing it opens belongs to anything. */
  readonly runProblem: string | null;
  readonly boxRef: React.RefObject<HTMLDivElement | null>;
  /** The scrolling body, which takes focus so the item can be read and tabbed through. */
  readonly scrollRef: (element: HTMLDivElement | null) => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const openReferencePage = useOpenReferencePage(environmentId);
  // A subject read from the run list says nothing of its state; the panel only shows one it has.
  const full: WorkflowRunReference | null =
    reference === null ? null : { state: null, steps: [], origin: "step", ...reference };
  const openPage = full === null ? null : openReferencePage(full);
  return (
    <div ref={boxRef} className="absolute inset-0 isolate z-20 flex flex-col bg-background">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
        <Button size="compact" variant="ghost" onClick={onBack}>
          <ArrowLeftIcon aria-hidden />
          {backTo === "run" ? <T>Back to run</T> : <T>Back to question</T>}
          <Kbd>Esc</Kbd>
        </Button>
        <span className="flex-1" />
        {openPage === null ? null : (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Open on its own page`}
            onClick={openPage}
          >
            <Maximize2Icon />
          </Button>
        )}
        {reference?.url == null ? null : (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Open on the web`}
            render={<a href={reference.url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon />
          </Button>
        )}
      </div>
      <div
        ref={scrollRef}
        role="region"
        tabIndex={-1}
        aria-label={gt`Linked item`}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto outline-none"
      >
        {"thread" in tab && runProblem === null ? (
          <WorkflowThreadPane
            key={tab.thread}
            viaEnvironmentId={environmentId}
            threadRef={scopeThreadRef(
              tab.env === undefined ? environmentId : EnvironmentId.make(tab.env),
              ThreadId.make(tab.thread),
            )}
          />
        ) : full === null ? (
          <p className="p-4 text-xs text-muted-foreground" role="status">
            {problem ?? <T>Loading…</T>}
          </p>
        ) : (
          <WorkflowReferencePanel
            key={`${full.kind}:${full.key}`}
            environmentId={environmentId}
            reference={full}
          />
        )}
      </div>
    </div>
  );
}

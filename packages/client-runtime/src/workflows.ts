import { mFallback, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";
import {
  AutomationRpcError,
  AutomationRunError,
  type AutomationSummary,
  EnvironmentAuthorizationError,
  type IssueRef,
  type PullRequestRef,
  WorkflowIssueAddress,
  type WorkflowPausedBelow,
  WorkflowDoubtError,
  WorkflowMovedOnError,
  WorkflowStepStartingError,
  WorkflowPullRequestAddress,
  WorkflowReferenceKind,
  WORKFLOW_RUN_CUT_OFF,
  WorkflowRequestError,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowRunDetail,
  type WorkflowRunReference,
  type WorkflowRunsSnapshot,
  type WorkflowRunSubject,
  type WorkflowStep,
  type WorkflowStepFailure,
  type WorkflowSummary,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { markdownLinkDestinationScanner } from "@yunoo/shared/markdownLinks";
import { formatDuration } from "@yunoo/shared/orchestrationTimingCopy";
import { graphemeCutIndex } from "@yunoo/shared/String";
import { parseUrl } from "@yunoo/shared/url";

import { sourceControlClients } from "./sourceControlClients.ts";

export interface WorkflowQuestionChoice {
  readonly value: string;
  /** What picking it does. */
  readonly description: string | null;
  /** The server refuses it without a reason. */
  readonly requireReason: boolean;
}

export interface WorkflowQuestionLink {
  readonly label: string;
  readonly url: string;
}

export interface WorkflowQuestionView {
  readonly title: string;
  readonly choices: ReadonlyArray<WorkflowQuestionChoice>;
  readonly body: string | null;
  readonly links: ReadonlyArray<WorkflowQuestionLink>;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const isWebUrl = (url: string) => {
  const protocol = parseUrl(url)?.protocol;
  return protocol === "https:" || protocol === "http:";
};

/**
 * What a question shows. `request` is whatever the workflow handed `ask`, so a part that is
 * missing or of another shape is left out instead of failing the whole list.
 */
export function readWorkflowQuestion(question: WorkflowQuestion): WorkflowQuestionView {
  const choices = field(question.request, "choices");
  const details = field(question.request, "choiceDetails");
  const links = field(question.request, "links");
  const detailOf = (value: string) =>
    Array.isArray(details) ? details.find((detail) => field(detail, "value") === value) : undefined;
  return {
    title: text(field(question.request, "title")) ?? question.name,
    choices: Array.isArray(choices)
      ? choices
          .filter((choice): choice is string => typeof choice === "string")
          .map((value) => {
            const detail = detailOf(value);
            return {
              value,
              description: text(field(detail, "description")),
              requireReason: field(detail, "requireReason") === true,
            };
          })
      : [],
    body: text(field(field(question.request, "data"), "body")),
    links: Array.isArray(links)
      ? links.flatMap((link) => {
          const label = text(field(link, "label"));
          const url = field(link, "url");
          return label !== null && typeof url === "string" && isWebUrl(url) ? [{ label, url }] : [];
        })
      : [],
  };
}

/**
 * What a run's detail is read again on, out of the live list: the run's last change once it has
 * ended. Before that, steps do not move its `updatedAt`, so it is read again on any change.
 */
export function workflowRunRefreshKey(
  snapshot: WorkflowRunsSnapshot | undefined,
  runId: string,
): unknown {
  const run = snapshot?.runs.find((candidate) => candidate.runId === runId);
  return run === undefined || run.endedAt === null ? snapshot : run.updatedAt;
}

/** The runs of one workflow and when each last moved, as text: it changes when one does. */
export const workflowRunsKey = (
  snapshot: Pick<WorkflowRunsSnapshot, "runs"> | undefined,
  workflow: string,
): string =>
  (snapshot?.runs ?? [])
    .filter((run) => run.workflow === workflow)
    .map((run) => `${run.runId}@${run.updatedAt}`)
    .join(" ");

/**
 * Whether a run's detail needs no other read, `key` being what `workflowRunRefreshKey` gives now. A
 * step can change once its run has ended, as a linked machine confirms a stop: the run then moves
 * in the list, or, for a run the list leaves out, its steps say that they are not settled.
 */
export function isWorkflowRunFinal(
  { run, steps }: Pick<WorkflowRunDetail, "run" | "steps">,
  key?: unknown,
): boolean {
  if (run.endedAt === null) return false;
  if (typeof key === "string") return key === run.updatedAt;
  return steps.every(
    ({ failure, status }) =>
      status !== "running" &&
      failure?.code !== "mayStillWork" &&
      // Cancelled, it closes once its machine confirms, or then says that its agent may be at work.
      (failure?.code !== "maybeStarted" || run.status !== "cancelled"),
  );
}

/**
 * The list with a run it leaves out, as read on its own, so a link to an old run still opens on
 * it and its questions can be answered.
 */
export function withWorkflowRun(
  snapshot: WorkflowRunsSnapshot,
  detail: WorkflowRunDetail | null,
): WorkflowRunsSnapshot {
  if (detail === null || snapshot.runs.some((run) => run.runId === detail.run.runId)) {
    return snapshot;
  }
  return {
    ...snapshot,
    runs: [...snapshot.runs, detail.run],
    questions: [...snapshot.questions, ...(detail.questions ?? [])],
  };
}

/** The runs `node` invoked: the detail reaches past the list's window, and the list's copies are live. */
export function workflowRunChildren(
  node: WorkflowRunNode,
  detail: Pick<WorkflowRunDetail, "children"> | null | undefined,
): ReadonlyArray<WorkflowRun> {
  const children = new Map((detail?.children ?? []).map((child) => [child.runId, child]));
  for (const { run } of node.children) children.set(run.runId, run);
  return [...children.values()];
}

export interface WorkflowRunNode {
  readonly run: WorkflowRun;
  /** The runs it invoked, in the order they started. */
  readonly children: ReadonlyArray<WorkflowRunNode>;
  /** Questions open on this run. */
  readonly questions: ReadonlyArray<WorkflowQuestion>;
}

/** One workflow and the runs of it that nobody has to act on. */
export interface WorkflowSection {
  readonly name: string;
  /** What starts it, in words. Null for a workflow this server no longer has registered. */
  readonly triggers: ReadonlyArray<string> | null;
  readonly active: ReadonlyArray<WorkflowRunNode>;
  readonly finished: ReadonlyArray<WorkflowRunNode>;
  /** It has runs, and every one was invoked by a run of another workflow. */
  readonly invokedOnly: boolean;
  /** It has never run here, as far as the list goes back. */
  readonly neverRan: boolean;
}

export interface WorkflowRunGroups {
  /** Runs a person has to act on: one has a question open or is paused, itself or below it. */
  readonly needsYou: ReadonlyArray<WorkflowRunNode>;
  /** Every workflow there is, busiest first, each with its other runs. */
  readonly workflows: ReadonlyArray<WorkflowSection>;
}

// An agent of the run that waits for an answer in its thread.
export const asksInThread = (run: { readonly status: string; readonly detail: string | null }) =>
  run.status === "waiting" && (run.detail?.startsWith("asks ") ?? false);

/** Whether a step that failed holds the run until a person acts: it does not try again by itself. */
export const isWorkflowRunBlocked = (run: Pick<WorkflowRun, "status" | "resumesAt">) =>
  run.status === "paused" && run.resumesAt === null;

const needsPerson = (node: WorkflowRunNode): boolean =>
  node.questions.length > 0 ||
  node.run.status === "paused" ||
  asksInThread(node.run) ||
  node.children.some(needsPerson);

/**
 * The list a person reads: what waits on them first, then each workflow with its runs. A run
 * that another invoked sits under that one, so a piece of work is one entry, and a workflow that
 * has not run yet is still listed, since the list is also how one learns what exists. `runs` is
 * newest first and that order is kept.
 */
/**
 * The runs a list shows: without those a workflow skipped as not its to do, unless asked for
 * them. A skipped run that another run invoked stays, as a step of that one.
 */
export function listedWorkflowRuns(
  runs: ReadonlyArray<WorkflowRun>,
  showSkipped: boolean,
): { readonly runs: ReadonlyArray<WorkflowRun>; readonly skipped: number } {
  const hidden = (run: WorkflowRun) => run.status === "skipped" && run.parentRunId === null;
  const skipped = runs.filter(hidden).length;
  return { runs: showSkipped ? runs : runs.filter((run) => !hidden(run)), skipped };
}

export function groupWorkflowRuns(
  workflows: ReadonlyArray<WorkflowSummary>,
  runs: ReadonlyArray<WorkflowRun>,
  questions: ReadonlyArray<WorkflowQuestion>,
): WorkflowRunGroups {
  const listed = new Set(runs.map((run) => run.runId));
  const childrenOf = new Map<string, WorkflowRun[]>();
  const roots: WorkflowRun[] = [];
  for (const run of runs) {
    if (run.parentRunId === null || !listed.has(run.parentRunId)) {
      roots.push(run);
      continue;
    }
    const siblings = childrenOf.get(run.parentRunId);
    if (siblings) siblings.push(run);
    else childrenOf.set(run.parentRunId, [run]);
  }
  const node = (run: WorkflowRun): WorkflowRunNode => ({
    run,
    questions: questions.filter((question) => question.runId === run.runId),
    children: (childrenOf.get(run.runId) ?? [])
      .slice()
      .sort((left, right) => left.startedAt.localeCompare(right.startedAt))
      .map(node),
  });
  const needsYou: WorkflowRunNode[] = [];
  const sections = new Map<string, { active: WorkflowRunNode[]; finished: WorkflowRunNode[] }>();
  const sectionOf = (name: string) => {
    const known = sections.get(name);
    if (known) return known;
    const made = { active: [], finished: [] };
    sections.set(name, made);
    return made;
  };
  for (const root of roots.map(node)) {
    if (needsPerson(root)) needsYou.push(root);
    else if (root.run.endedAt === null) sectionOf(root.run.workflow).active.push(root);
    else sectionOf(root.run.workflow).finished.push(root);
  }
  const registered = new Map(workflows.map((workflow) => [workflow.name, workflow] as const));
  const hasRuns = new Set(runs.map((run) => run.workflow));
  const hasRootRuns = new Set(roots.map((run) => run.workflow));
  const names = [...new Set([...sections.keys(), ...registered.keys(), ...hasRuns])];
  const rank = (name: string) => {
    const section = sections.get(name);
    if (section !== undefined && section.active.length > 0) return 0;
    return section !== undefined && section.finished.length > 0 ? 1 : 2;
  };
  return {
    needsYou,
    workflows: names
      .map((name) => ({
        name,
        triggers: registered.get(name)?.triggers ?? null,
        active: sections.get(name)?.active ?? [],
        finished: sections.get(name)?.finished ?? [],
        invokedOnly: hasRuns.has(name) && !hasRootRuns.has(name),
        neverRan: !hasRuns.has(name),
      }))
      .slice()
      .sort(
        (left, right) => rank(left.name) - rank(right.name) || left.name.localeCompare(right.name),
      ),
  };
}

/** Every run of these, parents before the runs they invoked. */
function flattenWorkflowRunNodes(
  nodes: ReadonlyArray<WorkflowRunNode>,
): ReadonlyArray<WorkflowRunNode> {
  return nodes.flatMap((node) => [node, ...flattenWorkflowRunNodes(node.children)]);
}

/** Every run in the list, in the order it is listed. */
export function allWorkflowRunNodes(groups: WorkflowRunGroups): ReadonlyArray<WorkflowRunNode> {
  return flattenWorkflowRunNodes([
    ...groups.needsYou,
    ...groups.workflows.flatMap((section) => [...section.active, ...section.finished]),
  ]);
}

/** The run to show when none was picked: the first that waits on a person, else one under way. */
export function defaultWorkflowRunId(groups: WorkflowRunGroups): string | null {
  const waiting = flattenWorkflowRunNodes(groups.needsYou).find(
    (node) => node.questions.length > 0 || node.run.status === "paused",
  );
  const rest = groups.workflows;
  return (
    waiting?.run.runId ??
    rest.find((section) => section.active.length > 0)?.active[0]?.run.runId ??
    rest
      .flatMap((section) => section.finished)
      .slice()
      .sort((left, right) => right.run.updatedAt.localeCompare(left.run.updatedAt))[0]?.run.runId ??
    null
  );
}

/** What the workflow the server makes of an automation is named by, before the automation's id. */
export const AUTOMATION_WORKFLOW_PREFIX = "automation:";
/** Whether the server made this workflow of an automation: every other one is written in code. */
export const isAutomationWorkflow = (name: string) => name.startsWith(AUTOMATION_WORKFLOW_PREFIX);

/** What a run is about, when its title says it: a trigger's own only names the trigger. */
export const workflowRunAbout = ({ subject, title, workflow }: WorkflowRun): string | null => {
  const isNamed =
    title !== workflow &&
    !["trigger", "hook"].some((from) => title.startsWith(`${workflow} ${from}:`));
  if (isNamed) return title;
  return subject === undefined || subject.title === "" ? null : subject.title;
};

const callOf = ({ questions, run }: WorkflowRunNode) =>
  questions.length > 0 || asksInThread(run) ? "input" : isWorkflowRunBlocked(run) ? "failed" : null;

/** A workflow written in code, as one line among the automations. */
export interface CodeWorkflow {
  readonly workflow: WorkflowSummary;
  /** Its latest run that was not skipped. Null when the list has none. */
  readonly latest: WorkflowRunNode | null;
  /** The latest of its runs that a person has to act on, itself or a run below it. */
  readonly needsYou: WorkflowRunNode | null;
  /**
   * What its runs, or those below them, call a person for: an answer, or a step that failed. Not
   * for a run that tries again by itself.
   */
  readonly calls: ReadonlyArray<"input" | "failed">;
  /** The list has runs of it, skipped ones alone included. */
  readonly hasRun: boolean;
  /** False once no file defines it: nothing starts it, and what is left are its runs. */
  readonly isLoaded: boolean;
}

/**
 * The workflows written in code that `snapshot` has, by name: those the files define, and those
 * that no file defines any more but whose runs are still there.
 */
export function codeWorkflows(snapshot: WorkflowRunsSnapshot): ReadonlyArray<CodeWorkflow> {
  const { needsYou, workflows } = groupWorkflowRuns(
    snapshot.workflows,
    snapshot.runs,
    snapshot.questions,
  );
  const nodes = allWorkflowRunNodes({ needsYou, workflows });
  const newest = (found: ReadonlyArray<WorkflowRunNode>) =>
    found.reduce<WorkflowRunNode | null>(
      (best, node) => (best === null || node.run.startedAt > best.run.startedAt ? node : best),
      null,
    );
  const loaded = new Set(snapshot.workflows.map(({ name }) => name));
  const ran = new Set(snapshot.runs.map(({ workflow }) => workflow));
  return [
    ...snapshot.workflows,
    ...[...ran]
      .filter((name) => !loaded.has(name))
      .map((name): WorkflowSummary => ({ name, version: 0, triggers: [] })),
  ]
    .filter(({ name }) => !isAutomationWorkflow(name))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((workflow) => {
      const own = nodes.filter(({ run }) => run.workflow === workflow.name);
      return {
        workflow,
        latest: newest(
          own.filter(({ run }) => run.status !== "skipped" || run.parentRunId !== null),
        ),
        needsYou: newest(own.filter(needsPerson)),
        calls: flattenWorkflowRunNodes(own).flatMap((node) => callOf(node) ?? []),
        hasRun: own.length > 0,
        isLoaded: loaded.has(workflow.name),
      };
    });
}

/** A question that waits for a person, with the run that asks it. */
export interface CodeWorkflowQuestion {
  readonly question: WorkflowQuestion;
  readonly run: WorkflowRun;
}

/** What the workflows written in code ask. An automation's requests have an inbox of their own. */
export function codeWorkflowQuestions({
  questions,
  runs,
}: Pick<WorkflowRunsSnapshot, "questions" | "runs">): ReadonlyArray<CodeWorkflowQuestion> {
  const byId = new Map(runs.map((run) => [run.runId, run]));
  return questions.flatMap((question) => {
    const run = byId.get(question.runId);
    return run === undefined || isAutomationWorkflow(run.workflow) ? [] : [{ question, run }];
  });
}

/** The run of `node`, itself or one below it, that asks a question; none when it asks nothing. */
export const workflowRunAsking = (node: WorkflowRunNode): WorkflowRunNode | undefined =>
  flattenWorkflowRunNodes([node]).find(({ questions }) => questions.length > 0);

/** What starts a workflow, in words. */
export function workflowTriggerLine(section: WorkflowSection, resolve: M = mFallback): string {
  if (section.triggers === null) return resolve(msg("No longer registered on this server"));
  if (section.invokedOnly) return resolve(msg("Runs as part of other workflows"));
  return section.triggers.length === 0
    ? resolve(msg("Started by hand"))
    : resolve(msg`Starts on ${{ triggers: section.triggers.join(", ") }}`);
}

export type WorkflowListTab = "needs-you" | "running" | "all";

/**
 * The three lists a person switches between. Each is whole pieces of work, newest change first: a
 * run that another invoked is reached through that one.
 */
export function workflowRunLists(
  groups: WorkflowRunGroups,
): Readonly<Record<WorkflowListTab, ReadonlyArray<WorkflowRunNode>>> {
  const byChange = (nodes: ReadonlyArray<WorkflowRunNode>) =>
    [...nodes].sort((left, right) => right.run.updatedAt.localeCompare(left.run.updatedAt));
  const running = groups.workflows.flatMap((section) => section.active);
  const finished = groups.workflows.flatMap((section) => section.finished);
  return {
    "needs-you": byChange(groups.needsYou),
    running: byChange(running),
    all: [...byChange(groups.needsYou), ...byChange(running), ...byChange(finished)],
  };
}

/** Whether a run is of this workflow or invoked one, so a workflow that only runs inside others is found. */
export function workflowRunInvolves(node: WorkflowRunNode, workflow: string): boolean {
  return (
    node.run.workflow === workflow ||
    node.children.some((child) => workflowRunInvolves(child, workflow))
  );
}

/**
 * The filter value for the questions listed as Other: asked with no kind, or with one their
 * workflow does not declare. A workflow cannot declare a blank kind.
 */
const WORKFLOW_OTHER_KIND = "";

export interface WorkflowQuestionKind {
  /** The kind as its workflow declares it, or `WORKFLOW_OTHER_KIND`. */
  readonly kind: string;
  /** What its workflow calls it. Null for Other, which the caller words. */
  readonly label: string | null;
  /** How many open questions in these runs are listed under it. */
  readonly count: number;
}

/**
 * The kind a question of this run is listed under: its own when the run's workflow declares it,
 * else `WORKFLOW_OTHER_KIND`. The question keeps the kind it was asked with either way.
 */
function workflowListedKind(
  workflows: ReadonlyArray<WorkflowSummary>,
  node: WorkflowRunNode,
  question: WorkflowQuestion,
): string {
  const declared = workflows.find((workflow) => workflow.name === node.run.workflow)?.asks ?? [];
  return question.kind !== undefined && declared.some(({ kind }) => kind === question.kind)
    ? question.kind
    : WORKFLOW_OTHER_KIND;
}

/** The first run among these, or the runs they invoked, that itself asks a question listed under this kind. */
function workflowRunAskingKind(
  workflows: ReadonlyArray<WorkflowSummary>,
  nodes: ReadonlyArray<WorkflowRunNode>,
  kind: string,
): WorkflowRunNode | null {
  return (
    flattenWorkflowRunNodes(nodes).find((node) =>
      node.questions.some((question) => workflowListedKind(workflows, node, question) === kind),
    ) ?? null
  );
}

/**
 * The declared kinds of the open questions, in declared order, then Other. `sources` is one per
 * environment, counted together. `picked` stays listed at zero, so a filter with nothing left
 * can be undone. Empty when no question is of a declared kind and none is picked.
 */
export function workflowQuestionKinds(
  sources: ReadonlyArray<{
    readonly workflows: ReadonlyArray<WorkflowSummary>;
    readonly nodes: ReadonlyArray<WorkflowRunNode>;
  }>,
  picked: string | null = null,
): ReadonlyArray<WorkflowQuestionKind> {
  const counts = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const { workflows, nodes } of sources) {
    for (const node of flattenWorkflowRunNodes(nodes)) {
      for (const question of node.questions) {
        const kind = workflowListedKind(workflows, node, question);
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
      }
    }
    for (const workflow of workflows) {
      for (const { kind, label } of workflow.asks ?? []) {
        if (!labels.has(kind)) labels.set(kind, label);
      }
    }
  }
  if (picked !== null && !counts.has(picked)) counts.set(picked, 0);
  const other = counts.get(WORKFLOW_OTHER_KIND);
  counts.delete(WORKFLOW_OTHER_KIND);
  if (counts.size === 0 && picked === null) return [];
  const order = [...new Set([...labels.keys(), ...counts.keys()])];
  return [
    ...order.flatMap((kind) => {
      const count = counts.get(kind);
      return count === undefined ? [] : [{ kind, label: labels.get(kind) ?? kind, count }];
    }),
    ...(other === undefined ? [] : [{ kind: WORKFLOW_OTHER_KIND, label: null, count: other }]),
  ];
}

/** Whether a run, or one it invoked, has an open question listed under this kind. */
export function workflowRunAsksKind(
  workflows: ReadonlyArray<WorkflowSummary>,
  node: WorkflowRunNode,
  kind: string,
): boolean {
  return workflowRunAskingKind(workflows, [node], kind) !== null;
}

/** The list to open on: what waits on a person, else what is under way, else everything. */
export function defaultWorkflowListTab(groups: WorkflowRunGroups): WorkflowListTab {
  if (groups.needsYou.length > 0) return "needs-you";
  return groups.workflows.some((section) => section.active.length > 0) ? "running" : "all";
}

const CHIP_TONES = 5;
const CHIP_WORDS = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu;

// graphemeCutIndex walks back over a cluster on every call, so scan a bounded prefix: a chip shows at
// most two graphemes, and real ones (ZWJ families with skin tones) stay well under this many code points.
const CHIP_SCAN_CODE_POINTS = 32;

function firstGraphemes(value: string, count: number): string {
  const characters = [...value].slice(0, CHIP_SCAN_CODE_POINTS);
  let end = 0;
  for (let taken = 0; taken < count && end < characters.length; taken += 1) {
    end += 1;
    while (end < characters.length && graphemeCutIndex(characters, end) !== end) {
      end += 1;
    }
  }
  return characters.slice(0, end).join("");
}

/** A workflow's mark in the list: two letters and one of a few colours, the same every time. */
export function workflowChip(name: string): { readonly letters: string; readonly tone: number } {
  const parts = name.match(CHIP_WORDS) ?? [];
  const letters =
    parts.length > 1
      ? `${firstGraphemes(parts[0]!, 1)}${firstGraphemes(parts[1]!, 1)}`
      : firstGraphemes(parts[0] ?? name, 2);
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) % 9973;
  return { letters: letters.toUpperCase(), tone: hash % CHIP_TONES };
}

export type WorkflowRunTone = "input" | "failed" | "working" | "quiet" | "done";

/** A run's state as the one word the thread list would use for it. */
export function workflowRunState(
  node: WorkflowRunNode,
  resolve: M = mFallback,
): {
  readonly word: string;
  readonly tone: WorkflowRunTone;
} {
  const { run } = node;
  const input = {
    word: resolve(msg({ context: "workflow run status: it waits on a person" })`Needs you`),
    tone: "input",
  } as const;
  const working = {
    word: resolve(msg({ context: "workflow run status" })`Working`),
    tone: "working",
  } as const;
  if (node.questions.length > 0) return input;
  switch (run.status) {
    case "paused":
      return {
        word: resolve(msg({ context: "workflow run status" })`Paused`),
        tone: "failed",
      };
    case "running":
    case "waiting": {
      // Something below it holds it up; say that over what it does meanwhile.
      if (node.children.some(needsPerson)) return input;
      if (run.status === "running") return working;
      const detail = run.detail ?? "";
      if (detail.startsWith("asks ")) return input;
      if (detail.startsWith("agent ")) return working;
      if (detail.startsWith("sleep ")) {
        return {
          word: resolve(msg({ context: "workflow run status" })`Sleeping`),
          tone: "quiet",
        };
      }
      if (detail.startsWith("queue ")) {
        return {
          word: resolve(msg({ context: "workflow run status: it waits for a free place" })`Queued`),
          tone: "quiet",
        };
      }
      return { word: resolve(msg({ context: "workflow run status" })`Waiting`), tone: "quiet" };
    }
    case "completed":
      return { word: resolve(msg({ context: "workflow run status" })`Done`), tone: "done" };
    case "stopped":
      return { word: resolve(msg({ context: "workflow run status" })`Stopped`), tone: "quiet" };
    case "skipped":
      return { word: resolve(msg({ context: "workflow run status" })`Skipped`), tone: "quiet" };
    case "cancelled":
      return {
        word: resolve(msg({ context: "workflow run status" })`Cancelled`),
        tone: "quiet",
      };
  }
}

const firstLine = (text: string) => text.trim().split("\n", 1)[0]!.trim();

/** The linked machine a run waits for, which is off, and the step that needs it; null for no wait. */
export function workflowWaitsFor(run: {
  readonly status: string;
  readonly detail: string | null;
}): { readonly step: string; readonly machine: string } | null {
  if (run.status !== "waiting" || run.detail?.startsWith("away ") !== true) return null;
  const [step = "", machine = ""] = run.detail.slice("away ".length).split("\n");
  return { step, machine };
}

/**
 * Whether something of a run is at work: not while it waits for a person, a delay, its turn or a
 * machine. `startsWorkflow` when the step it is on runs a workflow, which goes on by itself.
 */
export const isWorkflowAtWork = (
  { status, detail }: { readonly status: string; readonly detail: string | null },
  startsWorkflow: boolean,
) =>
  status === "running" ||
  (status === "waiting" &&
    (detail?.startsWith("agent ") === true ||
      (startsWorkflow && !/^(asks|away|sleep|queue) /.test(detail ?? ""))));

/** What a run is at right now, as the line under its title. */
export function workflowRunNow(node: WorkflowRunNode, resolve: M = mFallback): string {
  const { run } = node;
  const detail = run.detail?.trim() ?? "";
  const asked = node.questions[0];
  if (asked !== undefined) {
    const more = node.questions.length - 1;
    const question = readWorkflowQuestion(asked).title;
    return more > 0
      ? resolve(msg`Asks: ${{ question }} and ${{ more }} more`)
      : resolve(msg`Asks: ${{ question }}`);
  }
  const below = flattenWorkflowRunNodes(node.children);
  const holding = below.find(
    (child) => child.questions.length > 0 || child.run.status === "paused",
  );
  const away = workflowWaitsFor(run);
  switch (run.status) {
    case "paused":
      return (
        workflowPauseNote(run.progress?.failure, resolve)?.outcome ??
        (detail === ""
          ? resolve(msg("A step failed"))
          : firstLine(workflowPausedDetail(detail, resolve)))
      );
    case "running":
    case "waiting":
      if (holding !== undefined) {
        return `${holding.run.title}: ${workflowRunNow(holding, resolve)}`;
      }
      if (run.status === "running") return resolve(msg("Running its own steps"));
      if (detail.startsWith("agent ")) {
        return resolve(msg`${{ step: detail.slice(6) }} is working`);
      }
      if (detail.startsWith("asks ")) {
        return resolve(msg`${{ step: detail.slice(5) }} waits for your answer`);
      }
      if (away !== null) {
        return resolve(
          msg`${{ step: away.step }} waits for ${{ machine: away.machine }} to be back online`,
        );
      }
      if (detail.startsWith("sleep ")) {
        return resolve(msg`Sleeping at ${{ step: detail.slice(6) }}`);
      }
      if (detail.startsWith("queue ")) {
        return resolve(msg`Queued for ${{ pool: detail.slice(6) }}`);
      }
      if (below.some((child) => child.run.endedAt === null)) {
        const open = below.filter((child) => child.run.endedAt === null);
        return open.length === 1
          ? resolve(msg`Runs ${{ run: open[0]!.run.title }}`)
          : resolve(msg`${{ count: open.length }} runs under way`);
      }
      return detail === ""
        ? resolve(msg({ context: "what a workflow run is doing now" })`Waiting`)
        : resolve(msg`Waiting for ${{ step: detail }}`);
    case "completed": {
      const line = workflowResultLines(run.result)[0];
      if (line === undefined) {
        return resolve(msg({ context: "what a workflow run is doing now" })`Finished`);
      }
      return firstLine(line.label === null ? line.value : `${line.label}: ${line.value}`);
    }
    case "stopped":
    case "skipped":
    case "cancelled":
      return detail === "" ? resolve(msg("Ended early")) : firstLine(detail);
  }
}

/** A run's result as lines a person can read: a sentence, or the fields of an object. */
export function workflowResultLines(
  result: WorkflowRun["result"],
): ReadonlyArray<{ readonly label: string | null; readonly value: string }> {
  if (result === null) return [];
  if (typeof result !== "object") return [{ label: null, value: String(result) }];
  if (Array.isArray(result)) return [{ label: null, value: JSON.stringify(result) }];
  return Object.entries(result).map(([label, value]) => ({
    label,
    value: typeof value === "string" ? value : JSON.stringify(value),
  }));
}

// A step this short is bookkeeping between the parts of a run that take time.
const QUICK_STEP_MS = 1_000;

export interface WorkflowBeat {
  readonly kind: WorkflowStep["kind"] | "run";
  readonly name: string;
  /** `cut` for a step its run was cut off in: it is no longer under way, and did not fail. */
  readonly status: WorkflowStep["status"] | "cut";
  readonly attempts: number;
  /** A failure's reason, or when a sleep wakes. */
  readonly detail: string | null;
  /** Why it failed, for a step that says it as data. */
  readonly failure: WorkflowStepFailure | undefined;
  /** What it produced: a value, an agent's data or reply, the answer to a question. */
  readonly result: WorkflowStep["result"];
  /** What an agent said in closing, when its result is data. */
  readonly said: string | null;
  /** For a step queued for a place in a pool, how many are ahead of it. */
  readonly ahead: number | undefined;
  readonly startMs: number;
  /** When it ended, or `nowMs` while it is under way. */
  readonly endMs: number;
  readonly thread: { readonly threadId: string; readonly environmentId: string | null } | null;
  /** The run this step invoked and waited for. */
  readonly childRun: WorkflowRun | null;
  /** Another beat was under way at the same time. */
  readonly parallel: boolean;
}

export interface WorkflowQuickSteps {
  readonly kind: "quick";
  readonly steps: ReadonlyArray<WorkflowStep>;
  readonly startMs: number;
  readonly endMs: number;
}

export type WorkflowTimelineRow = WorkflowBeat | WorkflowQuickSteps;

export interface WorkflowTimeline {
  readonly rows: ReadonlyArray<WorkflowTimelineRow>;
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * A run's steps as the story of the run: what took time or involved someone is a beat, and the
 * quick steps between two beats fold into one row, since a journal of them hides where the run
 * is. An invoked run takes the place of the two steps that started and awaited it.
 */
export function buildWorkflowTimeline(input: {
  readonly run: Pick<
    WorkflowRun,
    "runId" | "startedAt" | "endedAt" | "status" | "detail" | "updatedAt"
  >;
  readonly steps: ReadonlyArray<WorkflowStep>;
  readonly children: ReadonlyArray<WorkflowRun>;
  /** The run's open questions: one asked and no longer open was answered. */
  readonly questions: ReadonlyArray<Pick<WorkflowQuestion, "name">>;
  readonly nowMs: number;
}): WorkflowTimeline {
  const childByStep = new Map(
    input.children
      .filter((child) => child.parentRunId === input.run.runId && child.parentStep !== null)
      .map((child) => [child.parentStep, child] as const),
  );
  const startMs = Date.parse(input.run.startedAt);
  // A caller's clock can be a minute old. Now is never before anything the run has done.
  const nowMs = Math.max(
    input.nowMs,
    startMs,
    ...input.steps.map((step) => Date.parse(step.endedAt ?? step.startedAt)),
  );
  const endMs = input.run.endedAt === null ? nowMs : Date.parse(input.run.endedAt);
  const rows: WorkflowTimelineRow[] = [];
  const beats: WorkflowBeat[] = [];
  let quick: WorkflowStep[] = [];
  const flush = () => {
    if (quick.length === 0) return;
    rows.push({
      kind: "quick",
      steps: quick,
      startMs: Date.parse(quick[0]!.startedAt),
      endMs: Date.parse(quick.at(-1)!.endedAt ?? quick.at(-1)!.startedAt),
    });
    quick = [];
  };
  for (const step of input.steps) {
    // The step that started an invoked run is told by the wait that follows it.
    if (step.kind === "step" && step.name.endsWith("/start")) {
      if (childByStep.has(step.name.slice(0, -"/start".length))) continue;
    }
    const stepStart = Date.parse(step.startedAt);
    const isCut = isStepCutOff(step, input);
    const stepEnd =
      step.endedAt !== null
        ? Date.parse(step.endedAt)
        : isCut
          ? Date.parse(input.run.updatedAt)
          : nowMs;
    const childRun = step.kind === "wait" ? (childByStep.get(step.name) ?? null) : null;
    // A place given at once is bookkeeping too; a wait for one is a beat.
    const isBeat =
      (step.kind !== "step" && step.kind !== "queue") ||
      step.status !== "completed" ||
      step.attempts > 1 ||
      stepEnd - stepStart >= QUICK_STEP_MS;
    if (!isBeat) {
      quick.push(step);
      continue;
    }
    flush();
    const beat: WorkflowBeat = {
      kind: childRun === null ? step.kind : "run",
      name: step.name,
      status: isCut ? "cut" : step.status,
      attempts: step.attempts,
      detail: step.detail,
      failure: step.failure,
      result: step.result,
      said: step.said,
      ahead: step.ahead,
      startMs: stepStart,
      endMs: Math.max(stepStart, stepEnd),
      thread:
        step.threadId === null
          ? null
          : { threadId: step.threadId, environmentId: step.environmentId },
      childRun,
      parallel: false,
    };
    beats.push(beat);
    rows.push(beat);
  }
  flush();
  const overlaps = (left: WorkflowBeat, right: WorkflowBeat) =>
    left !== right && left.startMs < openEnd(right) && right.startMs < openEnd(left);
  return {
    rows: rows.map((row) =>
      row.kind === "quick"
        ? row
        : { ...row, parallel: beats.some((other) => overlaps(row, other)) },
    ),
    startMs,
    endMs: Math.max(endMs, ...beats.map((beat) => beat.endMs), startMs + 1),
  };
}

/**
 * Whether its run was cut off in this step. One that waits still does, unless what it waited for
 * came: its question was answered, or its sleep was over before the run was paused.
 */
const isStepCutOff = (
  step: WorkflowStep,
  { run, questions }: Pick<Parameters<typeof buildWorkflowTimeline>[0], "run" | "questions">,
) => {
  if (step.status !== "running" || !isWorkflowRunCutOff(run)) return false;
  switch (step.kind) {
    case "step":
    case "agent":
      return true;
    case "ask":
      return !questions.some((question) => question.name === step.name);
    case "sleep":
      return step.detail !== null && Date.parse(step.detail) <= Date.parse(run.updatedAt);
    case "wait":
    case "queue":
      return false;
  }
};

/** When a beat stops overlapping what starts after it: one still under way never does. */
const openEnd = (beat: WorkflowBeat) =>
  beat.status === "running" ? Number.POSITIVE_INFINITY : beat.endMs;

/** What a person answered a question with, when a step's result is such an answer. */
export function workflowAnswer(result: WorkflowStep["result"]): {
  readonly choice: string;
  readonly reason: string | null;
  /** The client, tool or agent thread that answered, by name; null on an answer kept before this. */
  readonly answeredBy: string | null;
  /** The client session that answered; null for a tool, an agent, or an answer kept before this. */
  readonly answeredBySession: string | null;
  readonly answeredAt: string | null;
} | null {
  const choice = field(result, "choice");
  return typeof choice === "string"
    ? {
        choice,
        reason: text(field(result, "reason")),
        answeredBy: text(field(result, "answeredBy")),
        answeredBySession: text(field(result, "answeredBySession")),
        answeredAt: text(field(result, "answeredAt")),
      }
    : null;
}

/** Who withdrew a question unanswered, and why, when a step's result says so. */
export function workflowWithdrawal(
  result: WorkflowStep["result"],
): { readonly by: string; readonly reason: string | null } | null {
  const withdrawn = field(result, "withdrawn");
  const by = field(withdrawn, "by");
  const reason = field(withdrawn, "reason");
  return typeof by === "string"
    ? { by, reason: typeof reason === "string" && reason.trim() !== "" ? reason : null }
    : null;
}

/**
 * Whether the client whose session on the run's environment is `sessionId` gave `answer`. Decided
 * by session, never by name: two browsers share "Chrome on Linux" and every phone its app's name.
 */
export const isOwnWorkflowAnswer = (
  answer: { readonly answeredBySession: string | null },
  sessionId: string | null | undefined,
): boolean => answer.answeredBySession !== null && answer.answeredBySession === sessionId;

/** Steps that were under way at the same time, shown side by side. */
export interface WorkflowTogether {
  readonly kind: "together";
  readonly beats: ReadonlyArray<WorkflowBeat>;
}

export type WorkflowFeedRow = WorkflowTimelineRow | WorkflowTogether;

/**
 * The timeline as it is read: beats that overlapped become one row, so two reviewers at once look
 * like two reviewers at once and not like one after the other.
 */
export function buildWorkflowFeed(timeline: WorkflowTimeline): ReadonlyArray<WorkflowFeedRow> {
  const rows: WorkflowFeedRow[] = [];
  let together: WorkflowBeat[] = [];
  let until = 0;
  const flush = () => {
    if (together.length === 1) rows.push(together[0]!);
    else if (together.length > 1) rows.push({ kind: "together", beats: together });
    together = [];
  };
  for (const row of timeline.rows) {
    if (row.kind === "quick") {
      flush();
      rows.push(row);
      continue;
    }
    if (together.length > 0 && row.parallel && row.startMs < until) {
      together.push(row);
      until = Math.max(until, openEnd(row));
      continue;
    }
    flush();
    together = [row];
    until = openEnd(row);
  }
  flush();
  return rows;
}

/** The steps of a feed that take a place in the run's flow: every beat, in order. */
const beatsOf = (rows: ReadonlyArray<WorkflowFeedRow>) =>
  rows.flatMap((row) => (row.kind === "quick" ? [] : row.kind === "together" ? row.beats : [row]));

/**
 * The step a paused run stopped at: the last that failed, unless the run went on after it, since
 * then the workflow caught that failure. Null when the run is not paused at a step.
 */
export function workflowPausedBeat(
  rows: ReadonlyArray<WorkflowFeedRow>,
  status: WorkflowRun["status"],
): WorkflowBeat | null {
  if (status !== "paused") return null;
  const failed = beatsOf(rows).findLast((beat) => beat.status === "failed");
  if (failed === undefined) return null;
  const wentOn = rows.some((row) =>
    row.kind === "together"
      ? row.beats.some((beat) => beat !== failed && beat.startMs >= failed.endMs)
      : row !== failed && row.startMs >= failed.endMs,
  );
  return wentOn ? null : failed;
}

/** A run with the runs below it that wait for a person's answer, as the live list tells them. */
export interface WorkflowRunFollowed extends WorkflowRunDetail {
  /** Each with the step of this run that waits for it. Absent when there are none. */
  readonly asksBelow?: ReadonlyArray<WorkflowPausedBelow>;
}

/**
 * `detail` with the runs below it, at any depth, that wait for an answer: with a question open, or
 * asked by their agent in its thread. One the live list leaves out is not told.
 */
export function withAsksBelow(
  detail: WorkflowRunDetail,
  live: Pick<WorkflowRunsSnapshot, "runs" | "questions"> | null | undefined,
): WorkflowRunFollowed {
  if (live === null || live === undefined || detail.run.endedAt !== null) return detail;
  const { runId } = detail.run;
  const byId = new Map(live.runs.map((run) => [run.runId, run]));
  const asking = new Set(live.questions.map((question) => question.runId));
  const asksBelow = live.runs.flatMap((run) => {
    if (run.endedAt !== null || !(asking.has(run.runId) || asksInThread(run))) return [];
    let top: WorkflowRun | undefined = run;
    for (const seen = new Set<string>(); top !== undefined && !seen.has(top.runId);) {
      seen.add(top.runId);
      if (top.parentRunId === runId) {
        return top.parentStep === null
          ? []
          : [{ step: top.parentStep, workflow: run.workflow, runId: run.runId }];
      }
      top = top.parentRunId === null ? undefined : byId.get(top.parentRunId);
    }
    return [];
  });
  return asksBelow.length === 0 ? detail : { ...detail, asksBelow };
}

/** Which workflows below a step of an automation's run wait for an answer, one line for each. */
export const stepAsksLines = (
  detail: WorkflowRunFollowed,
  step: string,
  resolve: M = mFallback,
): ReadonlyArray<{ readonly text: string; readonly runId: string }> =>
  (detail.asksBelow ?? []).flatMap((each) =>
    each.step === step
      ? [
          {
            runId: each.runId,
            text: resolve(
              msg`The workflow “${{ workflow: each.workflow }}”, started by this step, is waiting for your answer.`,
            ),
          },
        ]
      : [],
  );

/**
 * Which paused workflows hold up a step of an automation's run, one line for each, and when it
 * goes on; none when nothing does.
 */
export function stepPausedLines(
  detail: Pick<WorkflowRunDetail, "run" | "pausedBelow"> | null | undefined,
  step: string,
  resolve: M = mFallback,
): ReadonlyArray<{ readonly text: string; readonly runId?: string }> {
  if (detail?.run.workflow.startsWith("automation:") !== true) return [];
  const paused = (detail.pausedBelow ?? []).filter((each) => each.step === step);
  if (paused.length < 2) {
    return paused.map(({ workflow, runId }) => ({
      runId,
      text: resolve(
        msg`The workflow “${{ workflow }}”, started by this step, is paused. The automation goes on once it is resumed.`,
      ),
    }));
  }
  return [
    ...paused.map(({ workflow, runId }) => ({
      runId,
      text: resolve(msg`The workflow “${{ workflow }}”, started by this step, is paused.`),
    })),
    { text: resolve(msg`The automation goes on once they are resumed.`) },
  ];
}

/** The same as one text, a line under the other; null when nothing holds up the step. */
export const stepPausedText = (...input: Parameters<typeof stepPausedLines>): string | null =>
  stepPausedLines(...input)
    .map((line) => line.text)
    .join("\n") || null;

/** Trackers that are no git host, by kind. */
export const STANDALONE_TRACKER_NAMES: Partial<Record<string, string>> = {
  linear: "Linear",
  jira: "Jira",
};

/** What its service made of a paused run's step, to know before the run is resumed. */
export interface WorkflowPauseNote {
  /** What became of the write, in a line; null when its error says more. */
  readonly outcome: string | null;
  /** What to know before resuming. */
  readonly text: string;
  /** What the service said as it refused, in its own language. */
  readonly said: string | null;
  /** It says that the step may be done already. */
  readonly isDoubt: boolean;
  /** Its two ways on, when a person may say the step is done: neither is the usual one. */
  readonly choices: { readonly done: string; readonly again: string } | null;
}

const MACHINE_DOUBTS = new Set(["maybeStarted", "agentThreadGone", "agentThreadMoved"]);
/** Whether it is the linked machine `failure.name`, and no service, that may have done the step. */
export const isMachineInDoubt = (failure: WorkflowStepFailure | undefined) =>
  failure?.name !== undefined && MACHINE_DOUBTS.has(failure.code);

/** Null when nothing about the failed write has to be known before resuming. */
export function workflowPauseNote(
  failure: WorkflowStepFailure | undefined,
  resolve: M = mFallback,
  /** Its screen offers to correct the step; the others say where that is done. */
  { correctsHere = false }: { readonly correctsHere?: boolean } = {},
): WorkflowPauseNote | null {
  const elsewhere =
    failure?.fixable === true && !correctsHere
      ? resolve(
          msg(
            "To change what this step does this time, open this run from its automation, on a computer.",
          ),
        )
      : null;
  const kind = failure?.service ?? "";
  const name = sourceControlClients.find(kind)?.label ?? STANDALONE_TRACKER_NAMES[kind];
  const service = name ?? resolve(msg("The service"));
  if (failure?.code === "refused") {
    const outcome = resolve(msg`${{ service }} refused this step, and nothing was written.`);
    const refused =
      failure.fixable === true && correctsHere
        ? outcome
        : resolve(
            msg`${{ service }} refused this step, and nothing was written. Resuming asks for the same thing again.`,
          );
    return {
      outcome,
      text: elsewhere === null ? refused : `${refused} ${elsewhere}`,
      said:
        failure.said === undefined
          ? null
          : resolve(msg`${{ service }} says: “${{ reason: failure.said }}”`),
      isDoubt: false,
      choices: null,
    };
  }
  if (failure?.code === "maybeStarted") {
    const machine = failure.name ?? resolve(msg("the other machine"));
    return {
      outcome: resolve(msg`This step may already be running on ${{ machine }}.`),
      text: resolve(
        msg`Look on ${{ machine }} before you resume, and stop the work there if it is under way: resuming can start it a second time.`,
      ),
      said: null,
      isDoubt: true,
      choices: null,
    };
  }
  if (failure?.code === "agentCut") {
    const machine = failure.name ?? resolve(msg("the other machine"));
    return {
      outcome: resolve(msg`${{ machine }} restarted and cut this step short.`),
      text: resolve(
        msg(
          "Resuming goes on in the same thread: the agent is asked to check what is already done, and to ask its question again if one was left without an answer.",
        ),
      ),
      said: null,
      isDoubt: false,
      choices: null,
    };
  }
  if (failure?.code === "agentMachineOff") {
    const machine = failure.name ?? resolve(msg("the other machine"));
    return {
      outcome: resolve(
        failure.notConfirmed === true
          ? msg`${{ machine }} could not be reached for more than 7 days in all, and has not confirmed that the agent got its instructions.`
          : msg`${{ machine }} could not be reached for more than 7 days in all, and this step may still be running there.`,
      ),
      text: resolve(
        failure.notConfirmed === true
          ? msg`Resuming waits for ${{ machine }} again.`
          : msg`Look on ${{ machine }} before you resume. Resuming then waits for ${{ machine }} again.`,
      ),
      said: null,
      isDoubt: false,
      choices: null,
    };
  }
  if (failure?.code === "agentThreadGone" || failure?.code === "agentThreadMoved") {
    const machine = failure.name ?? resolve(msg("the other machine"));
    return {
      outcome: resolve(
        failure.code === "agentThreadGone"
          ? msg`The thread of this step is no longer on ${{ machine }}, so it cannot go on there.`
          : msg`The thread of this step on ${{ machine }} has had another turn since the restart, so Yunoo added nothing to it.`,
      ),
      text: resolve(
        msg`Look on ${{ machine }} at what is already done before you resume: resuming starts this step over in a new thread, and can do the same work a second time.`,
      ),
      said: null,
      isDoubt: true,
      choices: null,
    };
  }
  if (failure?.code === "mayStillWork") {
    const machine = failure.name ?? resolve(msg("the other machine"));
    const outcome = resolve(
      failure.notAsked === true
        ? msg`This step may still be running on ${{ machine }}. Yunoo does not stop it, because someone may have written in the same thread. Open that thread on ${{ machine }}, and stop the work there if needed.`
        : msg`${{ machine }} has not confirmed that this step stopped, so it may still be running there. Yunoo asks again by itself. A read-only link to ${{ machine }} cannot stop it: make the link again with more access, or stop the work there.`,
    );
    return { outcome, text: outcome, said: null, isDoubt: true, choices: null };
  }
  if (failure?.unsure !== true) {
    return elsewhere === null
      ? null
      : { outcome: null, text: elsewhere, said: null, isDoubt: false, choices: null };
  }
  const at = name ?? resolve(msg("the service"));
  const outcome = resolve(msg`${{ service }} did not say whether this went through.`);
  if (failure.checkable !== true && failure.skippable === true) {
    return {
      outcome,
      text: resolve(
        msg`${{ service }} did not say whether this was done, and Yunoo cannot check it. Look in ${{ at }}: if it is already done, go on without doing it again. If not, do the step again.`,
      ),
      said: null,
      isDoubt: true,
      choices: {
        done: resolve(msg("It is already done, go on")),
        again: resolve(msg("Do the step again")),
      },
    };
  }
  return {
    outcome,
    text:
      failure.checkable !== true
        ? resolve(
            msg`${{ service }} did not say whether this went through, and Yunoo cannot check it. Look in ${{ at }} before you resume: if it is already there, resuming does it a second time.`,
          )
        : failure.repeats === true
          ? resolve(
              msg`${{ service }} did not say whether this went through. When the run resumes, the same change is made again, which does nothing if it is already there.`,
            )
          : resolve(
              msg`${{ service }} did not say whether this went through. When the run resumes, Yunoo checks first, so it is not done twice.`,
            ),
    said: null,
    isDoubt: true,
    choices: null,
  };
}

const quotedNames = (names: ReadonlyArray<string>) => names.map((name) => `“${name}”`).join(", ");

/**
 * Why a step could not start its workflow on what it gives it, for a `badPayload`, and what to do.
 * It names the workflow's own fields, never what they were given.
 */
export function workflowMisfitText(failure: WorkflowStepFailure, resolve: M = mFallback): string {
  const { missing = [], wrong = [], takes = [] } = failure.misfit ?? {};
  const workflow = failure.name ?? "…";
  return [
    resolve(
      msg`The workflow “${{ workflow }}” was not started: it does not take what this step gives it.`,
    ),
    ...(missing.length === 0
      ? []
      : [resolve(msg`It gets nothing for ${{ fields: quotedNames(missing) }}.`)]),
    ...(wrong.length === 0
      ? []
      : [resolve(msg`It cannot use what it gets for ${{ fields: quotedNames(wrong) }}.`)]),
    ...(takes.length === 0
      ? []
      : [resolve(msg`It needs JSON with its own fields: ${{ fields: quotedNames(takes) }}.`)]),
    resolve(
      msg(
        "To go on with this run, change the workflow, then resume. For the next runs, correct the step and apply the change.",
      ),
    ),
  ].join(" ");
}

/** Why a step failed, in a line: what became of its write where that is known, else its error. */
export const workflowBeatProblem = (beat: WorkflowBeat, resolve: M = mFallback): string | null =>
  workflowPauseNote(beat.failure, resolve)?.outcome ??
  // The server's word for a step that ended with its cancelled run.
  (beat.detail === "cancelled"
    ? resolve(msg({ context: "workflow run status" })`Cancelled`)
    : beat.detail);

/** Whether a run went to its end: a stop asked after that is answered like one that was done. */
export const isWorkflowFinished = (run: Pick<WorkflowRun, "status">) =>
  run.status === "completed" || run.status === "skipped";

/**
 * The run as its screen shows it, to resume or stop: the server does nothing once a paused one has
 * left that pause.
 */
export const workflowRunShown = ({ runId, status, updatedAt }: WorkflowRun) => ({
  runId,
  ...(status === "paused" ? { pausedAt: updatedAt } : {}),
});

/**
 * What a screen that lists a run and reads its steps apart acts on: the newer of the two. The pause
 * is known once the steps are its own: before that, nothing says what to warn of.
 */
export const workflowRunToAct = (listed: WorkflowRun, read: WorkflowRun | null) => {
  const run = read === null || read.updatedAt < listed.updatedAt ? listed : read;
  return { run, isPauseKnown: run === read && run.status === "paused" };
};

/**
 * The runs of an automation that cannot go on, and what they do to new ones; null when there are
 * none. While it is paused nothing new starts, whatever they do.
 */
export function stuckRunsText(
  { enabled, stuckRuns }: Pick<AutomationSummary, "enabled" | "stuckRuns">,
  resolve: M = mFallback,
) {
  const count = stuckRuns?.runIds.length ?? 0;
  if (count === 0) return null;
  const stuck = resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} run is stuck: the older version it follows can no longer run.`,
        other: part`${{ count }} runs are stuck: the older version they follow can no longer run.`,
      },
    )}`,
  );
  const holds = !enabled
    ? null
    : stuckRuns?.holds === "queue"
      ? resolve(msg("Meanwhile, new runs wait."))
      : stuckRuns?.holds === "skip"
        ? resolve(msg("Meanwhile, new starts are skipped."))
        : null;
  return holds === null ? stuck : `${stuck} ${holds}`;
}

/** How to resume the pause on screen, with the `note` the person has read beside the button. */
export const workflowResumeInput = (
  run: WorkflowRun,
  note: WorkflowPauseNote | null,
  isStepDone: boolean,
) => ({
  ...workflowRunShown(run),
  isDoubtShown: note?.isDoubt === true,
  ...(isStepDone ? { isStepDone } : {}),
});

/** Whether the server did nothing, since the run had left the pause it was asked about. */
export const isWorkflowMovedOn = Schema.is(WorkflowMovedOnError);
const isWorkflowInDoubt = Schema.is(WorkflowDoubtError);
const isStarting = Schema.is(WorkflowStepStartingError);
const isRunError = Schema.is(AutomationRunError);

/** The server answered no. After any other failure, what was asked of a run may have been done. */
export const isWorkflowRefusal = Schema.is(
  Schema.Union([
    AutomationRpcError,
    WorkflowRequestError,
    WorkflowDoubtError,
    WorkflowStepStartingError,
    EnvironmentAuthorizationError,
  ]),
);

/** Whether a step of the run may still be at work elsewhere, which its owner can end by saying no. */
export const isWorkflowStepInDoubt = (
  { status }: Pick<WorkflowRun, "status">,
  { failure }: Pick<WorkflowBeat, "failure">,
) => status === "cancelled" && failure?.code === "mayStillWork";

/** Whether a run came to a pause since it was asked about: that pause is shown before a stop. */
export const hasWorkflowPausedSince = (
  asked: Pick<WorkflowRun, "status">,
  now: Pick<WorkflowRun, "status">,
) => asked.status !== "paused" && now.status === "paused";

/** Why the server did nothing, for a screen that reads the run again; null for another failure. */
export const workflowNotDoneText = (
  asked: "resume" | "stop" | "close",
  error: Parameters<typeof isWorkflowMovedOn>[0],
  resolve: M = mFallback,
): string | null =>
  isWorkflowMovedOn(error)
    ? workflowMovedOnText(asked, resolve)
    : isWorkflowInDoubt(error)
      ? resolve(
          msg(
            "This step may already be done, so the run was not resumed. Read what is said about it, then choose.",
          ),
        )
      : isStarting(error) || (isRunError(error) && error.code === "stepStarting")
        ? resolve(
            msg(
              "The bot of this step may be starting there right now, so the step was not closed. Try again in a minute.",
            ),
          )
        : null;

/** An answer was not taken because its run is on a version that cannot run: it can be stopped. */
export const isAnswerToStuckRun = (error: Parameters<typeof isRunError>[0]) =>
  isRunError(error) && error.code === "cannotGoOn";

/** Said of that answer, over the way to its run. */
export const answerToStuckRunText = (resolve: M = mFallback): string =>
  resolve(
    msg(
      "Your answer was not taken: this run cannot go on, because the version of the automation it follows cannot run. If the Yunoo it runs on is not up to date, update it first: that may be enough. Otherwise, open the run to stop it.",
    ),
  );

export const isWorkflowRequestError = Schema.is(WorkflowRequestError);

/** Said of an answer not taken because its run cannot go on now; null for any other refusal. */
export function workflowAnswerHeldText(
  error: Parameters<typeof isRunError>[0],
  resolve: M = mFallback,
): string | null {
  const refused = isWorkflowRequestError(error) ? error : null;
  if (refused?.isLoading === true || (isRunError(error) && error.code === "notLoadedYet")) {
    return resolve(
      msg(
        "Your answer was not taken: the version this run follows is not loaded yet. Answer again in a moment.",
      ),
    );
  }
  if (refused?.isStuck !== true) return null;
  return resolve(
    msg(
      "Your answer was not taken: this run cannot go on, because the version of the workflow it follows is not loaded. Its file may be broken or gone, or workflow files may be turned off. The question stays open: answer it once the workflow is back, or stop the run.",
    ),
  );
}

/** Why a run is paused, said by the server in English: what it says of every run is translated. */
export const workflowPausedDetail = (detail: string, resolve: M = mFallback): string =>
  detail === WORKFLOW_RUN_CUT_OFF
    ? resolve(
        msg(
          "The version this run follows could not be loaded for a while, and the run was cut off. It does not go on by itself. If you resume it, it goes on from where it was, and a step that was cut off is done again from its beginning. You can also stop it.",
        ),
      )
    : detail;
/** Whether that is why it is paused. */
export const isWorkflowRunCutOff = (run: Pick<WorkflowRun, "status" | "detail">) =>
  run.status === "paused" && run.detail === WORKFLOW_RUN_CUT_OFF;

/**
 * Said of the step a run was cut off in, in place of how long it took. What only waited is not done
 * again: an answer is kept.
 */
export const workflowStepCutText = (
  { kind }: Pick<WorkflowBeat, "kind">,
  resolve: M = mFallback,
): string =>
  kind === "step" || kind === "agent"
    ? resolve(msg({ context: "a workflow step stopped before its end" })`cut off`)
    : resolve(msg({ context: "a workflow step, of a run that is paused" })`goes on once resumed`);

/** Said beside a question of a paused run, whose answer alone does not make it go on. */
export const workflowPausedQuestionText = (resolve: M = mFallback): string =>
  resolve(
    msg("This run is paused: your answer is kept, and the run goes on once it is resumed too."),
  );

/** Said of an answer the server did not take, once its question `title` takes no other. */
export const workflowAnswerNotTakenText = (
  { title, isAnswered }: { readonly title: string; readonly isAnswered: boolean },
  resolve: M = mFallback,
): string =>
  resolve(
    isAnswered
      ? msg`Another answer to “${{ title }}” was already taken, so yours was not.`
      : msg`The question “${{ title }}” is closed now, and your answer was not taken.`,
  );

/** Said in place of a pause whose steps are not read yet, beside a button that reads them. */
export const workflowPauseUnreadText = (resolve: M = mFallback): string =>
  resolve(msg("What stopped this run could not be read yet. Read it before you resume."));

/** Said when a run had left the pause a person was shown before they acted on it. */
export function workflowMovedOnText(
  asked: "resume" | "stop" | "close",
  resolve: M = mFallback,
): string {
  if (asked === "close") {
    return resolve(msg("This step was closed already. This is where the run is now."));
  }
  return resolve(
    asked === "resume"
      ? msg(
          "The run had already moved on, so it was not resumed from here. This is where it is now.",
        )
      : msg("The run had already moved on, so it was not stopped. This is where it is now."),
  );
}

/**
 * Which part of a run's flow to open on: what waits on a person, then where it failed, then how
 * it ended, then what is under way. Keys are `step:<name>`, `question:<name>`, `pause` and `end`.
 */
export function workflowFlowFocus(input: {
  readonly rows: ReadonlyArray<WorkflowFeedRow>;
  readonly status: WorkflowRun["status"];
  readonly ended: boolean;
  /** The names of the questions that wait on a person. */
  readonly questions: ReadonlyArray<string>;
}): string | null {
  const beats = beatsOf(input.rows);
  const asked = input.questions[0];
  if (asked !== undefined) {
    const at = beats.find(
      (beat) =>
        beat.kind === "ask" && beat.status === "running" && input.questions.includes(beat.name),
    );
    return at === undefined ? `question:${asked}` : `step:${at.name}`;
  }
  if (input.status === "paused") {
    const failed = workflowPausedBeat(input.rows, input.status);
    return failed === null ? "pause" : `step:${failed.name}`;
  }
  if (input.ended) return "end";
  const last = beats.findLast((beat) => beat.status === "running") ?? beats.at(-1);
  return last === undefined ? null : `step:${last.name}`;
}

const FACT_LENGTH = 48;
const FACTS_SHOWN = 6;
// A string this long is the agent talking, not a fact about its work.
const PROSE_LENGTH = 80;

const words = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();

function factValue(value: unknown): string | null {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    const text = value.trim();
    return text !== "" && text.length <= FACT_LENGTH && !text.includes("\n") ? text : null;
  }
  if (Array.isArray(value) && value.length > 0 && value.length <= 4) {
    const parts = value.map(factValue);
    const joined = parts.join(", ");
    return parts.every((part) => part !== null) && joined.length <= FACT_LENGTH ? joined : null;
  }
  return null;
}

/**
 * What an agent step has to say for itself: its words, and the short facts of its result. With no
 * closing words kept, the longest piece of prose in the result stands in for them.
 */
export function workflowAgentSummary(beat: Pick<WorkflowBeat, "result" | "said">): {
  readonly said: string | null;
  readonly facts: ReadonlyArray<{ readonly label: string; readonly value: string }>;
} {
  const { result } = beat;
  const kept = beat.said?.trim() ?? "";
  if (typeof result === "string") {
    return { said: kept !== "" ? kept : result.trim() === "" ? null : result.trim(), facts: [] };
  }
  if (result === null || typeof result !== "object" || Array.isArray(result)) {
    return { said: kept === "" ? null : kept, facts: [] };
  }
  const entries = Object.entries(result);
  const prose =
    kept !== ""
      ? null
      : (entries
          .filter(
            (entry): entry is [string, string] =>
              typeof entry[1] === "string" && entry[1].trim().length >= PROSE_LENGTH,
          )
          .slice()
          .sort((left, right) => right[1].length - left[1].length)[0] ?? null);
  return {
    said: kept !== "" ? kept : (prose?.[1].trim() ?? null),
    facts: entries
      .flatMap(([key, value]) => {
        const text = factValue(value);
        return text === null ? [] : [{ label: words(key), value: text }];
      })
      .slice(0, FACTS_SHOWN),
  };
}

/**
 * The start of what an agent said, cut where a paragraph ends so no markup is left half open.
 * Null when all of it fits.
 */
export function workflowSaidStart(said: string, limit: number): string | null {
  const normalized = said.replace(/\r\n?/g, "\n");
  if (normalized.length <= limit) return null;
  // A blank line inside a fenced code block does not end a paragraph.
  const parts = normalized.split(/(\n{2,})/);
  const paragraphs: string[] = [];
  let fence: string | null = null;
  for (let index = 0; index < parts.length; index += 2) {
    const part = parts[index]!;
    if (fence === null) paragraphs.push(part);
    else paragraphs[paragraphs.length - 1] += `${parts[index - 1]}${part}`;
    for (const line of part.split("\n")) {
      const [, marker, rest = ""] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
      if (marker === undefined) continue;
      if (fence === null) {
        if (!(marker[0] === "`" && rest.includes("`"))) fence = marker;
      } else if (marker.startsWith(fence) && rest.trim() === "") {
        fence = null;
      }
    }
  }
  let kept = paragraphs[0]!;
  for (const paragraph of paragraphs.slice(1)) {
    if (kept.length + paragraph.length + 2 > limit) break;
    kept = `${kept}\n\n${paragraph}`;
  }
  // One paragraph that runs on is cut at a word, which can still split markup but not a word.
  // Text with no space before the limit, such as Chinese, is cut at the limit, never inside a
  // character such as a flag or joined emoji.
  if (kept.length > limit * 2) {
    const space = kept.lastIndexOf(" ", limit);
    if (space > 0) {
      kept = `${kept.slice(0, space)}…`;
    } else {
      const characters = Array.from(kept);
      let end = 0;
      for (let units = 0; units + characters[end]!.length <= limit; end++) {
        units += characters[end]!.length;
      }
      kept = `${characters.slice(0, graphemeCutIndex(characters, end)).join("")}…`;
    }
  }
  return kept === normalized ? null : kept;
}

const decodeIssueAddress = Schema.decodeUnknownOption(WorkflowIssueAddress);
const decodePullRequestAddress = Schema.decodeUnknownOption(WorkflowPullRequestAddress);

/** A reference's issue, when it is one and its address reads as one. */
export function workflowReferenceIssue(reference: WorkflowRunSubject): IssueRef | null {
  return reference.kind === WorkflowReferenceKind.issue
    ? Option.getOrNull(decodeIssueAddress(reference.address))
    : null;
}

/** A reference's pull request, when it is one and its address reads as one. */
export function workflowReferencePullRequest(reference: WorkflowRunSubject): PullRequestRef | null {
  return reference.kind === WorkflowReferenceKind.pullRequest
    ? Option.getOrNull(decodePullRequestAddress(reference.address))
    : null;
}

/** A reference's thread, when it is one, in the run's own environment. */
export function workflowReferenceThreadId(reference: WorkflowRunSubject): string | null {
  const threadId = field(reference.address, "threadId");
  return reference.kind === WorkflowReferenceKind.thread && typeof threadId === "string"
    ? threadId
    : null;
}

/**
 * What a reference is called in a chip: `#412` for an issue or pull request on a git host, a
 * tracker's own key such as `ENG-12`, and otherwise the title, or the host of its web address.
 */
export function workflowReferenceLabel(reference: WorkflowRunSubject): string {
  const pullRequest = workflowReferencePullRequest(reference);
  if (pullRequest !== null) return `#${pullRequest.number}`;
  const issue = workflowReferenceIssue(reference);
  if (issue !== null) return /^\d+$/.test(issue.key) ? `#${issue.key}` : issue.key;
  if (reference.title !== "") return reference.title;
  const url = reference.url === null ? null : parseUrl(reference.url);
  return url?.host ?? reference.kind;
}

/** The references a step touched, in the order the run first touched them. */
export function workflowStepReferences(
  references: ReadonlyArray<WorkflowRunReference>,
  step: string,
): ReadonlyArray<WorkflowRunReference> {
  return references.filter((reference) => reference.steps.includes(step));
}

const tenthFormats = new Map<string | undefined, Intl.NumberFormat>();

/**
 * A step's time in one shape down a column: 0.3s, 9.7s, 12s, then minutes. `locale` is the app's
 * formatting locale; `undefined` follows the host's, like `Intl`.
 */
export function workflowStepTime(
  ms: number,
  resolve: M = mFallback,
  locale: string | undefined,
): string {
  if (ms < 9_950 && ms % 1000 !== 0) {
    let format = tenthFormats.get(locale);
    if (!format) {
      format = new Intl.NumberFormat(locale, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });
      tenthFormats.set(locale, format);
    }
    // Round with toFixed first: Intl rounds 1.45 up to 1.5, where the column has always read 1.4.
    const seconds = format.format(Number((Math.max(ms, 100) / 1000).toFixed(1)));
    return resolve(msg`${{ seconds }}s`);
  }
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return resolve(msg`${{ seconds }}s`);
  return formatDuration(ms, resolve);
}

function stripMarkdownLinks(text: string): string {
  const scan = markdownLinkDestinationScanner(text);
  const brackets = /\\[!\\[\]]|!\[|[[\]]/g;
  const openers: Array<{ index: number; image: boolean; linkGeneration: number }> = [];
  const matchedOpeners = new Set<number>();
  const destinationEnds = new Map<number, number>();
  let linkGeneration = 0;
  for (let match = brackets.exec(text); match; match = brackets.exec(text)) {
    if (match[0].endsWith("[") && !match[0].startsWith("\\")) {
      const image = match[0] === "![";
      openers.push({ index: match.index, image, linkGeneration });
      continue;
    }
    if (match[0] !== "]") continue;
    const opener = openers.pop();
    if (opener === undefined) continue;
    if (!opener.image && opener.linkGeneration !== linkGeneration) continue;
    const dest = scan(match.index + 1);
    if (dest === null) continue;
    // A link deactivates all earlier link openers, even across image boundaries.
    if (!opener.image) linkGeneration += 1;
    matchedOpeners.add(opener.index);
    destinationEnds.set(match.index, dest.end);
    brackets.lastIndex = dest.end;
  }
  if (matchedOpeners.size === 0) return text;

  let out = "";
  let cursor = 0;
  let labelDepth = 0;
  for (let match = brackets.exec(text); match; match = brackets.exec(text)) {
    const index = match.index;
    const end = destinationEnds.get(index);
    if (matchedOpeners.has(index)) {
      out += text.slice(cursor, index);
      cursor = brackets.lastIndex;
      labelDepth += 1;
    } else if (end !== undefined) {
      out += text.slice(cursor, index);
      cursor = end;
      brackets.lastIndex = end;
      labelDepth -= 1;
    } else if (labelDepth > 0 && match[0].startsWith("\\")) {
      out += text.slice(cursor, index) + match[0][1];
      cursor = brackets.lastIndex;
    }
  }
  return out + text.slice(cursor);
}

/**
 * The first prose sentence of a reply, as one line of plain text: headings, tables, and fenced
 * code blocks are skipped; indented text is a fallback. List marks, code, emphasis, and links read as words.
 * Code keeps its text, and an underscore inside a word, as in snake_case, is not emphasis.
 */
export function workflowOneLine(text: string): string {
  let fence: string | null = null;
  let fenceQuoteDepth = 0;
  let indented: string | undefined;
  const line =
    text
      .split(/\r\n?|\n/)
      .find((candidate) => {
        const quote = /^(?: {0,3}>[ \t]?)+/.exec(candidate)?.[0] ?? "";
        const quoteDepth = quote.replace(/[^>]/g, "").length;
        const content = candidate.slice(quote.length);
        const [, marker, rest] = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(content) ?? [];
        if (quoteDepth < fenceQuoteDepth) fence = null;
        if (fence !== null) {
          if (
            quoteDepth === fenceQuoteDepth &&
            marker?.startsWith(fence) &&
            /^[ \t]*$/.test(rest ?? "")
          ) {
            fence = null;
          }
          return false;
        }
        if (marker !== undefined && !(marker[0] === "`" && rest?.includes("`"))) {
          fence = marker;
          fenceQuoteDepth = quoteDepth;
          return false;
        }
        if (
          /^\s*$/.test(content) ||
          /^ {0,3}#{1,6}(?:[ \t]|$)/.test(content) ||
          /^[ \t]*\|/.test(candidate)
        )
          return false;
        if (!/^(?: {4}| {0,3}\t)/.test(content)) return true;
        indented ??= candidate;
        return false;
      })
      ?.trim() ??
    indented?.trim() ??
    "";
  const code: string[] = [];
  const stripped = line
    .replace(/^(?:>\s*)+/, "")
    .replace(/^([-*]|\d+\.)\s+/, "")
    .replace(/(`+)(.+?)\1(?!`)/g, (_, _ticks, inner: string) => `\0${code.push(inner) - 1}\0`);
  const plain = stripMarkdownLinks(stripped)
    .replace(/(?<![\p{L}\p{M}\p{N}_/])(__|_)(\S(?:.*?\S)?)\1(?![\p{L}\p{M}\p{N}_/])/gu, "$2")
    // A glob star is not an emphasis delimiter: none opens beside a path separator or as `*.ext`,
    // and none closes after a separator, so `src/**/*.ts` and `*.ts,*.tsx` stay as written.
    .replace(
      /(?<![/\\*])(?!\*\.[\p{L}\p{N}_{*])(\*{1,3})(?![*/])(\S(?:.*?\S)??)(?<![/\\*])\1(?!\*)/gu,
      "$2",
    );
  // CJK sentences end in full-width marks with no space after them, before any closing quote.
  // Code is still a placeholder here, so its punctuation never ends the sentence.
  const end = /[.!?]["'”’]?(?=\s|$)|[。！？]["'”’）」』]?/.exec(plain);
  const sentence = end === null ? plain : plain.slice(0, end.index + end[0].length);
  return sentence.replace(/\0(\d+)\0/g, (match, index: string) => code[Number(index)] ?? match);
}

import { useAtomValue } from "@effect/atom-react";
import { createAutomationEnvironmentAtoms } from "@yunoo/client-runtime/state/automations";
import {
  type AutomationWaits,
  heldAutomationRuns,
  isSameHeldRuns,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import {
  defaultSpaceRef,
  isInOpenSpace,
  isServerInOpenSpace,
  spaceRefsOfAutomation,
  type SpaceView,
} from "@yunoo/client-runtime/state/open-space";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@yunoo/client-runtime/state/runtime";
import {
  type AutomationListResult,
  type AutomationProposalSummary,
  type AutomationSummary,
  type EnvironmentId,
  WS_METHODS,
} from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { useNewFrame } from "../new-design/frame/new-frame-context";
import { useAutomationInbox } from "./automation-inbox";
import { codeWorkflowCountAtom, machineCodeWorkflowCountAtom } from "./code-workflows";
import { environmentIdsAtom, environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { spaceViewAtom, useSpaceView } from "./spaces";

export const automationEnvironment = createAutomationEnvironmentAtoms(
  connectionAtomRuntime,
  serverEnvironment.workflowsLive,
);

/**
 * The list as the server has it now, asked for just before a write. Only the list tells of the
 * starts an automation keeps and of what keeps it from starting: reading one alone does not.
 */
export const readAutomationList = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile-environment-command:automations:list",
  tag: WS_METHODS.automationsList,
});

/** What pausing them all would do as the server has it now, asked for just before it is offered. */
export const readAutomationsHeld = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile-environment-command:automations:held",
  tag: WS_METHODS.automationsHeld,
});

/** The automations of one machine, or why they cannot be shown. */
export type EnvironmentAutomations = {
  readonly environmentId: EnvironmentId;
  readonly label: string;
} & (
  | { readonly kind: "loading" }
  /** It is not connected and sent no list since the app opened. */
  | { readonly kind: "unanswered" }
  | { readonly kind: "failed" }
  /** Too old to show them here. `isOn` once it said that they run. */
  | { readonly kind: "outdated"; readonly isOn: boolean }
  /** Turned off in its settings: nothing runs. */
  | { readonly kind: "off" }
  | {
      readonly kind: "listed";
      readonly list: AutomationListResult;
      /** Its last list, which may no longer be true. */
      readonly isAway: boolean;
      /** It is connected, and that list could not be read again. */
      readonly isStale: boolean;
    }
);

type Presentation = Atom.Type<ReturnType<typeof environmentPresentations.presentationAtom>>;

/** What is known of one machine without asking for its list; null when the list is worth asking for. */
export function automationsWithoutList(
  presentation: NonNullable<Presentation>,
): "outdated" | "unanswered" | "loading" | "off" | null {
  if (presentation.entry.serverUpdateRequired === true) return "outdated";
  const config = presentation.serverConfig;
  if (config === null) {
    return isEnvironmentAway(presentation.connection.phase) ? "unanswered" : "loading";
  }
  // Came after all this screen reads: a server without it may not have the history.
  if (config.environment.capabilities.automationProposals !== true) return "outdated";
  return config.settings.automationsEnabled ? null : "off";
}

const environmentAutomationsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): EnvironmentAutomations | null => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    if (presentation === null || !presentation.entry.enabled) return null;
    const about = { environmentId, label: presentation.entry.target.label };
    const without = automationsWithoutList(presentation);
    if (without === "outdated") {
      return {
        ...about,
        kind: without,
        isOn: presentation.serverConfig?.settings.automationsEnabled === true,
      };
    }
    if (without !== null) return { ...about, kind: without };
    const result = get(automationEnvironment.list({ environmentId, input: {} }));
    const list = AsyncResult.getOrElse(result, () => null);
    const isAway = isEnvironmentAway(presentation.connection.phase);
    if (list !== null) {
      const isStale = !isAway && AsyncResult.isFailure(result);
      return { ...about, kind: "listed", list, isAway, isStale };
    }
    return {
      ...about,
      kind: isAway ? "unanswered" : AsyncResult.isFailure(result) ? "failed" : "loading",
    };
  }).pipe(Atom.withLabel(`mobile-automations:${environmentId}`)),
);

export const automationsAtom = Atom.make((get) =>
  get(environmentIdsAtom).flatMap((id) => get(environmentAutomationsAtom(id)) ?? []),
).pipe(Atom.withLabel("mobile-automations"));

/** The machines the open space is on, each with only the automations that show there. */
function inOpenSpace(
  view: SpaceView,
  machines: ReadonlyArray<EnvironmentAutomations>,
): ReadonlyArray<EnvironmentAutomations> {
  if (view.open === null) return machines;
  return machines
    .filter(({ environmentId }) => isServerInOpenSpace(view, environmentId))
    .map((machine) =>
      machine.kind === "listed"
        ? {
            ...machine,
            list: {
              ...machine.list,
              automations: machine.list.automations.filter((automation) =>
                isInOpenSpace(view, spaceRefsOfAutomation(view, machine.environmentId, automation)),
              ),
            },
          }
        : machine,
    );
}

/** The automations of the open space, or of every machine that is turned on, machine by machine. */
export function useAutomations(): ReadonlyArray<EnvironmentAutomations> {
  const view = useSpaceView();
  return inOpenSpace(view, useAtomValue(automationsAtom));
}

/** The runs that wait for their owner, on the machines whose live list is read. */
const heldRunsAtom = Atom.make((get): AutomationWaits["runs"] => {
  return new Map(
    get(automationsAtom).flatMap(({ environmentId, kind }) => {
      if (kind !== "listed") return [];
      const live = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
      // A list that failed still has its last value, which misses what asks since.
      if (!AsyncResult.isSuccess(live)) return [];
      return [[environmentId, heldAutomationRuns(live.value.runs)] as const];
    }),
  );
}).pipe(
  Atom.withEquality<AutomationWaits["runs"]>(isSameHeldRuns),
  Atom.withLabel("mobile-automations-held-runs"),
);

/** What the automations of every machine wait for their owner on. */
export function useAutomationWaits(): AutomationWaits {
  return { inbox: useAutomationInbox().waiting, runs: useAtomValue(heldRunsAtom) };
}

export interface EnvironmentAutomationProposal {
  readonly environmentId: EnvironmentId;
  readonly proposal: AutomationProposalSummary;
}

const proposalsAtom = Atom.make((get): ReadonlyArray<EnvironmentAutomationProposal> =>
  get(automationsAtom).flatMap(({ environmentId, kind }) => {
    if (kind !== "listed") return [];
    const list = get(automationEnvironment.proposals({ environmentId, input: {} }));
    return (AsyncResult.getOrElse(list, () => null)?.proposals ?? []).map((proposal) => ({
      environmentId,
      proposal,
    }));
  }),
).pipe(Atom.withLabel("mobile-automation-proposals"));

/** What bots prepared for their owner to decide on, over every machine. */
export const useAutomationProposals = () => useAtomValue(proposalsAtom);

/** The automations of one machine; null when this phone does not know it, or has it turned off. */
export const useEnvironmentAutomations = (environmentId: EnvironmentId) =>
  useAtomValue(environmentAutomationsAtom(environmentId));

/**
 * What is active over every connected machine, automations that are on and workflows written in
 * code, as the list says it; null until each has answered.
 */
function activeCount(
  machines: ReadonlyArray<EnvironmentAutomations>,
  workflows: number | null,
): number | null {
  if (workflows === null || machines.some((each) => each.kind === "loading")) return null;
  const listed = machines.flatMap((each) =>
    each.kind === "listed" && !each.isAway ? each.list.automations : [],
  );
  return listed.filter((automation) => automation.enabled).length + workflows;
}

const activeEverywhereAtom = Atom.make((get) =>
  activeCount(get(automationsAtom), get(codeWorkflowCountAtom)),
).pipe(Atom.withLabel("mobile-automations-active-count"));

const activeInSpaceAtom = Atom.make((get) => {
  const view = get(spaceViewAtom);
  if (view.open === null) return get(activeEverywhereAtom);
  // The workflows written in code show in the default space of their machine.
  const workflows = view.open.parts
    .filter((part) => isInOpenSpace(view, defaultSpaceRef(view, part)))
    .map((part) => get(machineCodeWorkflowCountAtom(part)));
  return activeCount(
    inOpenSpace(view, get(automationsAtom)),
    workflows.reduce<number | null>(
      (total, count) => (total === null || count === null ? null : total + count),
      0,
    ),
  );
}).pipe(Atom.withLabel("mobile-automations-active-in-space"));

export const useActiveAutomationCount = () =>
  useAtomValue(useNewFrame() ? activeInSpaceAtom : activeEverywhereAtom);

const summaryOf = (machine: EnvironmentAutomations | null, id: string) =>
  machine?.kind === "listed"
    ? machine.list.automations.find((automation) => automation.id === id)
    : undefined;

/**
 * The automation that holds a scheduled task: none while its machine has automations off, or does
 * not say which one.
 */
export const automationOfTask = (machine: EnvironmentAutomations | null, taskId: string) =>
  machine?.kind === "listed"
    ? machine.list.automations.find((automation) => automation.task === taskId)
    : undefined;

/** One automation with its graph, read again each time the list says that it changed. */
export const automationDetail = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile-environment-data:automations:detail",
  tag: WS_METHODS.automationsGet,
  staleTimeMs: 0,
  refreshTrigger: ({ environmentId, input }) =>
    Atom.make(
      (get) => summaryOf(get(environmentAutomationsAtom(environmentId)), input.id)?.updatedAt,
    ),
});

/** Whether it was put on pause: a draft that never ran is not. */
export const isPausedAutomation = (automation: AutomationSummary) =>
  !automation.enabled && automation.publishedVersion !== null;
